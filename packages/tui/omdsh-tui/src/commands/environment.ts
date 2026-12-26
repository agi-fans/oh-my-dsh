/** Switch the execution environment for model tools between local and discovered SSH hosts. */

import { homedir } from 'node:os'
import { resolve } from 'node:path'
import type { Context } from '@deepseek-ai/cordis'
import type { Agent } from '@deepseek-ai/dsh-agent'
import type { CommandInvocation, CommandResult } from '@deepseek-ai/dsh-commands'
import type {
  ExecHostCapabilities,
  ExecHostConfirmation,
  ExecHostContext,
  ExecHostOpenLogLevel,
  ExecHostOpenStage,
  ExecHostRegistry,
  ExecHostRunner,
} from '@deepseek-ai/dsh-exec-host'
import type { AllowedHost, ExecHostPolicyService } from '@deepseek-ai/dsh-exec-host-policy'
import { z } from 'zod'
import { askPrompt, choosePrompt, confirmPrompt } from '../prompt-intents.ts'
import { resolveUiLanguage, uiText } from '../locale/index.ts'
import { currentWorkingDirectory, sessionEnvironmentId, workspaceDirectories } from '../session/working-directory.ts'
import { registerCommands } from './registration.ts'

export const name = 'omdsh-command-env'
export const inject = ['commands', 'tui', 'omdshSession']

type TranslateFn = (source: string, values?: Record<string, string | number>) => string

export interface EnvHost {
  readonly handle: string
  readonly displayName: string
  readonly local: boolean
}

const PROGRESS_SURFACE_DELAY_MS = 120
const MAX_PROGRESS_LOG_LINES = 8

const STAGE_LABELS: Readonly<Record<ExecHostOpenStage, string>> = {
  connect: 'Connecting over SSH…',
  platform: 'Checking remote platform…',
  node: 'Preparing remote Node.js runtime…',
  daemon: 'Preparing remote execution daemon…',
  ripgrep: 'Preparing remote ripgrep…',
  start: 'Starting remote daemon…',
}

function availableHosts(ctx: Context, policy?: ExecHostPolicyService): readonly EnvHost[] {
  const localAlias = policy?.localAlias ?? 'local'
  const remote = (ctx.get('execHosts')?.list() ?? [])
    .filter(host => String(host.handle) !== localAlias)
    .map(host => ({
      handle: String(host.handle),
      displayName: host.displayName,
      local: false,
    }))
  return [{ handle: localAlias, displayName: 'Local machine', local: true }, ...remote]
}

function sameAllowedHost(left: AllowedHost, right: AllowedHost): boolean {
  if (left.kind === 'local' && right.kind === 'local') return true
  if (left.kind === 'exec-host' && right.kind === 'exec-host') return left.id === right.id
  return false
}

function allowedHostKey(host: AllowedHost): string {
  return host.kind === 'local' ? '@local' : `host:${host.id}`
}

async function commitHostSelection(
  policy: ExecHostPolicyService,
  agent: Agent,
  target: AllowedHost,
  signal?: AbortSignal,
): Promise<void> {
  const previous = policy.allowedHosts(agent.session)
  policy.setAllowedHosts(agent.session, [target])
  try {
    await policy.setCurrentHost(agent, target, signal)
  } catch (error) {
    try {
      policy.setAllowedHosts(agent.session, previous)
    } catch {
      // Preserve the original failure when restoring the previous list fails.
    }
    throw error
  }
}

async function commitAllowedHosts(
  policy: ExecHostPolicyService,
  agent: Agent,
  nextAllowed: readonly AllowedHost[],
  signal?: AbortSignal,
): Promise<AllowedHost> {
  if (nextAllowed.length === 0) throw new Error('At least one execution host must remain allowed.')
  const previous = policy.allowedHosts(agent.session)
  const current = policy.currentHost(agent.session)
  const matchedCurrent = nextAllowed.find(entry => sameAllowedHost(entry, current))
  const nextCurrent = matchedCurrent ?? nextAllowed[0]!
  const needsSwitch = matchedCurrent === undefined
    || (current.kind === 'exec-host' && nextCurrent.kind === 'exec-host' && current.cwd !== nextCurrent.cwd)
  policy.setAllowedHosts(agent.session, nextAllowed)
  if (!needsSwitch) return nextCurrent
  try {
    await policy.setCurrentHost(agent, nextCurrent, signal)
    return nextCurrent
  } catch (error) {
    try {
      policy.setAllowedHosts(agent.session, previous)
    } catch {
      // Preserve the original failure when restoring the previous list fails.
    }
    throw error
  }
}

interface ProbeRequest {
  readonly base: string | null
  readonly path: string | null
}

const probeResultSchema = z.discriminatedUnion('kind', [
  z.object({
    kind: z.literal('directory'),
    path: z.string(),
    parent: z.string().nullable(),
    entries: z.array(z.object({ name: z.string(), path: z.string(), hidden: z.boolean() })),
  }),
  z.object({ kind: z.literal('missing'), path: z.string(), cwd: z.string() }),
  z.object({ kind: z.literal('not-directory'), path: z.string(), cwd: z.string() }),
])

type ProbeResult = z.infer<typeof probeResultSchema>

/**
 * Resolve one remote directory and its subdirectories inside the execution host daemon.
 * Self-contained because `@deepseek-ai/dsh-exec-host` transmits only the function source.
 */
async function probeRemoteDirectory(
  args: ProbeRequest,
  env: Pick<ExecHostContext, 'fs' | 'path' | 'cwd'>,
): Promise<ProbeResult> {
  const from = args.base ?? env.cwd
  const target = args.path === null ? from : env.path.resolve(from, args.path)
  let stats
  try {
    stats = await env.fs.stat(target)
  } catch (error) {
    if ((error as { code?: unknown }).code === 'ENOENT') return { kind: 'missing', path: target, cwd: env.cwd }
    throw error
  }
  if (!stats.isDirectory()) return { kind: 'not-directory', path: target, cwd: env.cwd }
  const resolved = await env.fs.realpath(target)
  const parent = env.path.dirname(resolved)
  let entries: { name: string; path: string; hidden: boolean }[] = []
  try {
    const raw = await env.fs.readdir(resolved, { withFileTypes: true })
    entries = raw
      .filter(entry => entry.isDirectory())
      .map(entry => ({
        name: entry.name,
        path: env.path.join(resolved, entry.name),
        hidden: entry.name.startsWith('.'),
      }))
      .sort((a, b) => Number(a.hidden) - Number(b.hidden) || a.name.localeCompare(b.name))
      .slice(0, 200)
  } catch {
    entries = []
  }
  return { kind: 'directory', path: resolved, parent: parent === resolved ? null : parent, entries }
}

const probeRunners = new WeakMap<ExecHostRegistry, ExecHostRunner<ProbeRequest, ProbeResult>>()

function directoryProbeRunner(environments: ExecHostRegistry): ExecHostRunner<ProbeRequest, ProbeResult> {
  let runner = probeRunners.get(environments)
  if (runner === undefined) {
    runner = environments.define(probeRemoteDirectory, { result: probeResultSchema })
    probeRunners.set(environments, runner)
  }
  return runner
}

function translator(ctx: Context): TranslateFn {
  const language = resolveUiLanguage(ctx.get('tui')?.prefs?.()?.uiLanguage)
  return (source, values) => uiText(language, source, values)
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

function errorCodeOf(error: unknown): string | undefined {
  const seen = new Set<unknown>()
  for (let current: unknown = error; current !== null && typeof current === 'object' && !seen.has(current); current = (current as { cause?: unknown }).cause) {
    seen.add(current)
    const code = (current as { code?: unknown }).code
    if (typeof code === 'string' && code !== '') return code
  }
  return undefined
}

/** Map known SSH/bootstrap error codes to actionable recovery guidance while preserving technical detail. */
export function formatExecHostError(
  error: unknown,
  hostName: string,
  t: TranslateFn,
  logs: readonly string[] = [],
): string {
  const raw = errorMessage(error)
  const code = errorCodeOf(error)
  let guidance: string | undefined
  switch (code) {
    case 'EXEC_HOST_UNREACHABLE':
      guidance = t('Could not reach SSH host {host}. Verify your network, ~/.ssh/config entry, and that `ssh {host}` connects.', { host: hostName })
      break
    case 'EXEC_HOST_SSH_NODE_NOT_FOUND':
      guidance = t('No compatible Node.js was found on the non-interactive SSH PATH of {host}. Install Node.js 24.22.3+ / 26.13.1+ there or set `ssh.node` on `exec-host-ssh-config` in /settings.', { host: hostName })
      break
    case 'EXEC_HOST_SSH_NODE_UNSUPPORTED':
      guidance = t('The Node.js binary on {host} does not meet the daemon version requirement. Upgrade it or set `ssh.node` on `exec-host-ssh-config` in /settings.', { host: hostName })
      break
    case 'EXEC_HOST_SSH_NODE_BOOTSTRAP_FAILED':
      guidance = t('Automatic Node.js setup failed on {host}. Check remote download access, or configure `ssh.node` / `ssh.bootstrap.node.file` on `exec-host-ssh-config` in /settings.', { host: hostName })
      break
    case 'EXEC_HOST_SSH_DEPENDENCY_MISSING':
      guidance = t('A remote prerequisite required for automatic setup (such as curl, tar, or sha256sum/shasum) is missing on {host}. Install it or configure `ssh.node` and `ssh.daemonPath`.', { host: hostName })
      break
    case 'EXEC_HOST_SSH_HOST_KEY_UNTRUSTED':
      guidance = t('The SSH host key for {host} is not trusted yet. Connect once with `ssh {host}` or pin its SHA256 fingerprint in `ssh.hostKeys`.', { host: hostName })
      break
    case 'EXEC_HOST_SSH_DAEMON_INCOMPATIBLE':
    case 'EXEC_HOST_DAEMON_UPGRADE_REQUIRED':
    case 'EXEC_HOST_PROTOCOL_UNSUPPORTED':
      guidance = t('The remote execution daemon on {host} is incompatible with this Harness version. Upgrade or remove the stale daemon under `~/.cache/dsh/daemon/` and reconnect.', { host: hostName })
      break
    case 'EXEC_HOST_SSH_BOOTSTRAP_FAILED':
      guidance = t('Remote daemon bootstrap failed on {host}. Check remote permissions, disk space, and SSH connectivity.', { host: hostName })
      break
    case 'SANDBOX_UNAVAILABLE':
      guidance = t('No supported sandbox runner (such as bwrap) is available on {host}. Install bwrap there or switch permission mode to Full access via /permission.', { host: hostName })
      break
    default:
      break
  }
  const tail = logs.slice(-4)
  const parts = [
    guidance,
    guidance === undefined ? raw : `${t('Details')}: ${raw}`,
    ...(tail.length === 0 ? [] : [`${t('Connection log')}:\n${tail.map(line => `- ${line}`).join('\n')}`]),
  ].filter((part): part is string => part !== undefined && part !== '')
  return parts.join('\n')
}

interface ConnectOutcome {
  readonly capabilities?: ExecHostCapabilities
  readonly untrusted?: boolean
  readonly logs: readonly string[]
}

/**
 * Open or reuse an SSH execution host connection with delayed live stage/log progress.
 * Fast connections never flash a progress modal; unknown host keys fall through to
 * `confirmHostKey` without competing prompts.
 */
async function connectWithProgress(
  ctx: Context,
  environments: ExecHostRegistry,
  host: EnvHost,
  signal: AbortSignal,
  t: TranslateFn,
  interactive: boolean,
): Promise<ConnectOutcome> {
  if (typeof environments.capabilities !== 'function') return { logs: [] }
  const logs: string[] = []
  let currentStage: ExecHostOpenStage | undefined
  const cancel = new AbortController()
  const finished = new AbortController()
  const combined = AbortSignal.any([signal, cancel.signal])
  const tui = ctx.get('tui')
  let promptDone: Promise<unknown> | undefined

  const renderProgressDetail = (): string => {
    const stageText = currentStage === undefined
      ? t('Opening SSH connection…')
      : t(STAGE_LABELS[currentStage])
    if (logs.length === 0) return stageText
    return [stageText, '', ...logs.slice(-MAX_PROGRESS_LOG_LINES)].join('\n')
  }

  const timer = interactive && tui !== undefined && tui.interactive === true
    ? setTimeout(() => {
      if (finished.signal.aborted || combined.aborted) return
      promptDone = tui.prompt({
        title: t('Connecting to {host}', { host: host.displayName }),
        question: t('Preparing remote SSH execution environment'),
        detail: renderProgressDetail(),
        refreshDocument: renderProgressDetail,
        presentation: 'progress',
        options: [{ label: t('Cancel'), value: 'cancel' }],
        allowCustom: false,
        notify: false,
        signal: AbortSignal.any([signal, finished.signal]),
        interrupt: () => { cancel.abort(new Error('SSH connection cancelled.')); return true },
        onSuperseded: () => { cancel.abort(new Error('SSH connection cancelled.')) },
      }).then(() => {
        if (!finished.signal.aborted) cancel.abort(new Error('SSH connection cancelled.'))
      }, () => {
        if (!finished.signal.aborted) cancel.abort(new Error('SSH connection cancelled.'))
      })
    }, PROGRESS_SURFACE_DELAY_MS)
    : undefined

  try {
    const capabilities = await environments.capabilities(environments.handle(host.handle), {
      signal: combined,
      progress: {
        stage: (stage: ExecHostOpenStage) => { currentStage = stage },
        log: (level: ExecHostOpenLogLevel, message: string) => {
          const line = level === 'info' ? message : `${level}: ${message}`
          logs.push(line)
          if (logs.length > 50) logs.shift()
        },
      },
    })
    return { capabilities, logs }
  } catch (error) {
    if (interactive && errorCodeOf(error) === 'EXEC_HOST_SSH_HOST_KEY_UNTRUSTED' && !combined.aborted) {
      return { untrusted: true, logs }
    }
    throw Object.assign(error instanceof Error ? error : new Error(String(error)), { __omdshLogs: logs })
  } finally {
    if (timer !== undefined) clearTimeout(timer)
    finished.abort()
    await promptDone
  }
}

function logsOf(error: unknown): readonly string[] {
  if (error !== null && typeof error === 'object' && Array.isArray((error as { __omdshLogs?: unknown }).__omdshLogs)) {
    return (error as { __omdshLogs: readonly string[] }).__omdshLogs
  }
  return []
}

/** Prompt the human to verify an unknown SSH server host key fingerprint before connecting. */
async function confirmHostKey(
  ctx: Context,
  question: ExecHostConfirmation,
  signal: AbortSignal,
): Promise<boolean> {
  const tui = ctx.get('tui')
  if (tui === undefined || tui.interactive !== true) return false
  const t = translator(ctx)
  const keys = question.keys.map(entry => `- ${entry.type}: ${entry.fingerprint}`).join('\n')
  const detail = [
    t('Host: {hostname}:{port}', { hostname: question.hostname, port: question.port }),
    keys,
    t('Confirm the SHA256 fingerprint on the remote machine. Accepting writes only to the DSH known_hosts file and keeps ~/.ssh/known_hosts untouched.'),
  ].filter(Boolean).join('\n')
  return confirmPrompt(request => tui.prompt(request), {
    localize: ['title', 'options', 'actions'],
    title: 'Trust SSH host key',
    question: t('Trust the SSH host key for {hostname}?', { hostname: question.hostname }),
    detail,
    acceptLabel: 'Trust and connect',
    acceptDescription: 'Save this fingerprint in DSH known_hosts and connect.',
    cancelLabel: 'Cancel',
    signal,
  })
}

/** Split `<host>` or `<host>:<path>` while preserving exact host names and Windows drive paths. */
export function parseEnvSpec(
  spec: string,
  hosts: readonly Pick<EnvHost, 'handle' | 'displayName' | 'local'>[] = [],
): { hostToken: string; path?: string } {
  const trimmed = spec.trim()
  if (trimmed === '') return { hostToken: '' }
  if (hosts.some(host => host.handle === trimmed || host.displayName === trimmed || (host.local && trimmed.toLowerCase() === 'local'))) {
    return { hostToken: trimmed }
  }
  const colon = trimmed.indexOf(':')
  if (colon > 0) {
    const hostToken = trimmed.slice(0, colon).trim()
    const path = trimmed.slice(colon + 1).trim()
    return path === '' ? { hostToken } : { hostToken, path }
  }
  return { hostToken: trimmed }
}

function resolveRequestedHost(
  hosts: readonly EnvHost[],
  token: string,
  t: TranslateFn,
): EnvHost {
  const byHandle = hosts.find(host => host.handle === token)
  if (byHandle !== undefined) return byHandle
  if (token.toLowerCase() === 'local') {
    const localHost = hosts.find(host => host.local)
    if (localHost !== undefined) return localHost
  }
  const byDisplay = hosts.filter(host => !host.local && host.displayName === token)
  if (byDisplay.length === 1) return byDisplay[0]!
  if (byDisplay.length > 1) {
    throw new Error(t('Multiple SSH entries match "{host}" ({handles}). Specify the exact handle.', {
      host: token,
      handles: byDisplay.map(entry => entry.handle).join(', '),
    }))
  }
  const available = hosts.map(host => host.local ? host.handle : `${host.displayName} (${host.handle})`).join(', ')
  throw new Error(t('Unknown host "{host}". Discovered hosts: {available}.', { host: token, available }))
}

function formatAllowedHostEntry(host: AllowedHost, hosts: readonly EnvHost[]): string {
  if (host.kind === 'local') return '`local` (Local machine)'
  const info = hosts.find(entry => !entry.local && entry.handle === host.id)
  return info === undefined
    ? `\`${host.id}\` (\`${host.cwd}\`)`
    : `\`${info.displayName}\` (\`${host.id}\`: \`${host.cwd}\`)`
}

function formatStatusMarkdown(
  ctx: Context,
  policy: ExecHostPolicyService,
  agent: Agent,
): string {
  const current = policy.currentHost(agent.session)
  const selected = current.kind === 'exec-host' ? current : undefined
  const allowed = policy.allowedHosts(agent.session)
  const canSwitch = policy.canSwitchHosts(agent.session)
  const localCwd = currentWorkingDirectory(ctx, agent.session)
  const dirs = workspaceDirectories(ctx, agent.session)
  const hosts = availableHosts(ctx, policy)
  const activeHost = selected === undefined ? undefined : hosts.find(host => host.handle === selected.id)
  const hostState = (host: EnvHost): string => {
    const isActive = host.local ? selected === undefined : selected?.id === host.handle
    if (isActive) return 'active'
    const isAllowed = allowed.some(entry => host.local ? entry.kind === 'local' : entry.kind === 'exec-host' && entry.id === host.handle)
    return isAllowed ? 'allowed' : '—'
  }
  const lines = [
    '## Execution environment',
    '',
    `- **Active host:** ${selected === undefined ? `${policy.localAlias} (Local machine)` : `\`${activeHost?.displayName ?? selected.id}\` (\`${selected.id}\`)`}`,
    `- **Tool directory:** \`${selected === undefined ? localCwd : selected.cwd}\``,
    `- **Model host switching:** ${canSwitch ? 'enabled (`list_host`, `change_host`)' : 'disabled (single host)'}`,
    `- **Allowed hosts (${allowed.length}):** ${allowed.map(entry => formatAllowedHostEntry(entry, hosts)).join(', ')}`,
    `- **Local workspace:** \`${localCwd}\``,
    ...(dirs.length > 1 ? [`- **Workspace directories:** ${dirs.map(dir => `\`${dir}\``).join(', ')}`] : []),
    '',
    '| Handle | Name | Location | Status |',
    '|---|---|---|---|',
    ...hosts.map(host => `| \`${host.handle}\` | ${host.displayName} | ${host.local ? 'local' : 'remote'} | ${hostState(host)} |`),
  ]
  return lines.join('\n')
}

async function resolveRemoteDirectoryTarget(
  ctx: Context,
  policy: ExecHostPolicyService,
  agent: Agent,
  host: EnvHost,
  requestedPath: string | undefined,
  signal: AbortSignal,
  t: TranslateFn,
  interactive: boolean,
): Promise<string> {
  const environments = ctx.get('execHosts')
  if (environments === undefined) {
    if (requestedPath === undefined) {
      throw new Error(t('Usage: /env [host [path]|local|allow ...|status]'))
    }
    return requestedPath
  }
  let logs: readonly string[] = []
  let capabilities: ExecHostCapabilities | undefined
  try {
    const opened = await connectWithProgress(ctx, environments, host, signal, t, interactive)
    capabilities = opened.capabilities
    logs = opened.logs
    const current = policy.currentHost(agent.session)
    const allowedMatch = policy.allowedHosts(agent.session).find(entry => entry.kind === 'exec-host' && entry.id === host.handle)
    const fallbackBase = current.kind === 'exec-host' && current.id === host.handle
      ? current.cwd
      : allowedMatch?.kind === 'exec-host'
        ? allowedMatch.cwd
        : capabilities?.home ?? null
    const runner = directoryProbeRunner(environments)
    const probed = await runner(
      environments.handle(host.handle),
      { base: fallbackBase, path: requestedPath ?? null },
      { signal, ...(interactive ? { confirm: question => confirmHostKey(ctx, question, signal) } : {}) },
    )
    if (probed.kind !== 'directory') {
      throw new Error(t('Remote path is not a directory: {path}', { path: probed.path }))
    }
    return probed.path
  } catch (error) {
    if (signal.aborted) throw error
    const combinedLogs = logs.length > 0 ? logs : logsOf(error)
    if (errorCodeOf(error) !== undefined || combinedLogs.length > 0) {
      throw new Error(formatExecHostError(error, host.displayName, t, combinedLogs), { cause: error })
    }
    throw error
  }
}

async function applyLocalEnvironment(
  ctx: Context,
  policy: ExecHostPolicyService,
  agent: Agent,
  signal: AbortSignal,
  t: TranslateFn,
): Promise<string> {
  await commitHostSelection(policy, agent, { kind: 'local' }, signal)
  return t('Tool calls now run on the local machine ({cwd}).', { cwd: currentWorkingDirectory(ctx, agent.session) })
}

async function applyRemoteEnvironment(
  ctx: Context,
  policy: ExecHostPolicyService,
  agent: Agent,
  host: EnvHost,
  requestedPath: string | undefined,
  signal: AbortSignal,
  t: TranslateFn,
  interactive: boolean,
): Promise<{ cwd: string; message: string }> {
  const targetPath = await resolveRemoteDirectoryTarget(ctx, policy, agent, host, requestedPath, signal, t, interactive)
  await commitHostSelection(policy, agent, { kind: 'exec-host', id: host.handle, cwd: targetPath }, signal)
  return {
    cwd: targetPath,
    message: t('Tool calls now run on {host} in {cwd}. (@ completions, /diff and ! commands remain local.)', {
      host: host.displayName,
      cwd: targetPath,
    }),
  }
}

/**
 * Apply one CLI or command environment spec (`local`, `<host>`, or `<host>:<path>`)
 * to an active Agent. Shared by interactive `/env`, startup `--env`, and `omdsh exec --env`.
 */
export async function applyEnvironmentSpec(
  ctx: Context,
  agent: Agent,
  spec: string,
  signal: AbortSignal,
  options: { interactive?: boolean } = {},
): Promise<{ host: AllowedHost; displayName: string; message: string }> {
  const t = translator(ctx)
  const policy = ctx.get('execHostPolicy')
  if (policy === undefined) {
    throw new Error(t('Remote SSH environments are not enabled. Turn on "Remote SSH environments (experimental)" under /settings → Plugins → Optional features and restart or reload.'))
  }
  const hosts = availableHosts(ctx, policy)
  const { hostToken, path } = parseEnvSpec(spec, hosts)
  if (hostToken === '') throw new Error(t('Usage: /env [host [path]|local|allow ...|status]'))
  const matched = resolveRequestedHost(hosts, hostToken, t)
  if (matched.local) {
    if (path !== undefined && path !== '') throw new Error(t('Usage: /env [host [path]|local|allow ...|status]'))
    const message = await applyLocalEnvironment(ctx, policy, agent, signal, t)
    return { host: { kind: 'local' }, displayName: matched.displayName, message }
  }
  const interactive = options.interactive ?? (ctx.get('tui')?.interactive === true)
  const applied = await applyRemoteEnvironment(ctx, policy, agent, matched, path, signal, t, interactive)
  return {
    host: { kind: 'exec-host', id: matched.handle, cwd: applied.cwd },
    displayName: matched.displayName,
    message: applied.message,
  }
}

async function applyAllowSpecs(
  ctx: Context,
  policy: ExecHostPolicyService,
  agent: Agent,
  rawSpecs: string,
  signal: AbortSignal,
  t: TranslateFn,
  interactive: boolean,
): Promise<string> {
  const tokens = rawSpecs.trim().split(/\s+/u).filter(Boolean)
  if (tokens.length === 0) {
    throw new Error(t('Usage: /env allow <host[:path]> [host[:path] ...]'))
  }
  const hosts = availableHosts(ctx, policy)
  const byKey = new Map<string, AllowedHost>()
  for (const token of tokens) {
    const { hostToken, path } = parseEnvSpec(token, hosts)
    const matched = resolveRequestedHost(hosts, hostToken, t)
    if (matched.local) {
      if (path !== undefined && path !== '') throw new Error(t('Usage: /env allow <host[:path]> [host[:path] ...]'))
      byKey.set('@local', { kind: 'local' })
      continue
    }
    const existing = policy.allowedHosts(agent.session).find(entry => entry.kind === 'exec-host' && entry.id === matched.handle)
    const cwd = path === undefined && existing?.kind === 'exec-host'
      ? existing.cwd
      : await resolveRemoteDirectoryTarget(ctx, policy, agent, matched, path, signal, t, interactive)
    byKey.set(`host:${matched.handle}`, { kind: 'exec-host', id: matched.handle, cwd })
  }
  const nextAllowed = [...byKey.values()]
  const active = await commitAllowedHosts(policy, agent, nextAllowed, signal)
  const list = nextAllowed.map(entry => formatAllowedHostEntry(entry, hosts)).join(', ')
  const activeLabel = formatAllowedHostEntry(active, hosts)
  return nextAllowed.length > 1
    ? t('Allowed hosts updated ({count}): {hosts}. Active: {active}. Model switching (list_host / change_host) is enabled.', {
      count: nextAllowed.length,
      hosts: list,
      active: activeLabel,
    })
    : t('Allowed hosts updated (1): {hosts}. Model host switching is disabled.', { hosts: list })
}

async function browseRemoteDirectory(
  ctx: Context,
  environments: ExecHostRegistry,
  host: EnvHost,
  initialBase: string | null,
  signal: AbortSignal,
  t: TranslateFn,
  actionLabel?: string,
): Promise<{ ok: true; path: string } | { ok: false; back: boolean; error?: string }> {
  let base: string | null = initialBase
  let path: string | null = null
  let diagnostic = ''
  let connected = false
  const runner = directoryProbeRunner(environments)
  while (!signal.aborted) {
    let probed: ProbeResult
    let logs: readonly string[] = []
    try {
      if (!connected) {
        const opened = await connectWithProgress(ctx, environments, host, signal, t, true)
        logs = opened.logs
        if (opened.capabilities !== undefined && base === null) base = opened.capabilities.home
        connected = !opened.untrusted
      }
      probed = await runner(
        environments.handle(host.handle),
        { base, path },
        { signal, confirm: question => confirmHostKey(ctx, question, signal) },
      )
      connected = true
    } catch (error) {
      if (signal.aborted) return { ok: false, back: false }
      const combinedLogs = logs.length > 0 ? logs : logsOf(error)
      return {
        ok: false,
        back: true,
        error: errorCodeOf(error) !== undefined || combinedLogs.length > 0
          ? formatExecHostError(error, host.displayName, t, combinedLogs)
          : errorMessage(error),
      }
    }
    if (probed.kind !== 'directory') {
      diagnostic = t('Remote path is not a directory: {path}', { path: probed.path })
      if (path !== null) {
        base = base ?? probed.cwd
        path = null
        continue
      }
      if (base !== null && base !== probed.cwd) {
        base = probed.cwd
        continue
      }
      return { ok: false, back: true, error: diagnostic }
    }
    const answer = await ctx.tui.prompt(choosePrompt({
      localize: ['actions'],
      title: `${host.displayName} · ${t('Remote directory')}`,
      question: t('Choose the remote directory where model tools will run'),
      detail: [diagnostic, t('Current path: {path}', { path: probed.path })].filter(Boolean).join('\n'),
      filterable: true,
      initialValue: '@use',
      options: [
        { label: actionLabel ?? t('Use this directory'), value: '@use', description: probed.path },
        { label: t('Enter path…'), value: '@input', description: t('Type an absolute or relative path on {host}', { host: host.displayName }) },
        ...(probed.parent === null ? [] : [{ label: '..', value: '@parent', description: probed.parent }]),
        ...probed.entries.map(entry => ({ label: `${entry.name}/`, value: `dir:${entry.path}`, description: entry.path })),
        { label: t('Back to hosts'), value: '@back' },
        { label: t('Cancel'), value: '@cancel' },
      ],
      signal,
    }))
    if (signal.aborted || answer === null || answer === '@cancel') return { ok: false, back: false }
    if (answer === '@back') return { ok: false, back: true }
    if (answer === '@use') return { ok: true, path: probed.path }
    if (answer === '@parent' && probed.parent !== null) {
      base = probed.parent
      path = null
      diagnostic = ''
      continue
    }
    if (answer === '@input') {
      const typed = await ctx.tui.prompt(askPrompt({
        localize: ['actions'],
        title: host.displayName,
        question: t('Enter a directory path on {host}', { host: host.displayName }),
        detail: t('Directory path on remote host'),
        initialInput: probed.path,
        signal,
      }))
      if (signal.aborted) return { ok: false, back: false }
      if (typed === null || typed.trim() === '') continue
      base = probed.path
      path = typed.trim()
      diagnostic = ''
      continue
    }
    if (answer.startsWith('dir:')) {
      base = answer.slice('dir:'.length)
      path = null
      diagnostic = ''
    }
  }
  return { ok: false, back: false }
}

async function pickRemoteDirectory(
  ctx: Context,
  host: EnvHost,
  initialBase: string | null,
  signal: AbortSignal,
  t: TranslateFn,
  actionLabel?: string,
): Promise<{ ok: true; path: string } | { ok: false; back: boolean; error?: string }> {
  const environments = ctx.get('execHosts')
  if (environments === undefined) {
    const typed = await ctx.tui.prompt(askPrompt({
      localize: ['actions'],
      title: host.displayName,
      question: t('Enter a directory path on {host}', { host: host.displayName }),
      detail: t('Directory path on remote host'),
      initialInput: initialBase ?? '/',
      signal,
    }))
    if (signal.aborted) return { ok: false, back: false }
    if (typed === null || typed.trim() === '') return { ok: false, back: true }
    return { ok: true, path: typed.trim() }
  }
  return browseRemoteDirectory(ctx, environments, host, initialBase, signal, t, actionLabel)
}

async function interactiveManageAllowedHosts(
  ctx: Context,
  policy: ExecHostPolicyService,
  agent: Agent,
  signal: AbortSignal,
  t: TranslateFn,
): Promise<{ applied: boolean; message?: string }> {
  const draft = new Map<string, AllowedHost>()
  for (const entry of policy.allowedHosts(agent.session)) {
    draft.set(allowedHostKey(entry), entry)
  }
  let diagnostic = ''
  while (!signal.aborted) {
    const hosts = availableHosts(ctx, policy)
    const count = draft.size
    const hint = count > 1
      ? t('{count} hosts selected. Saving enables model switching (list_host / change_host).', { count })
      : t('Select 2 or more hosts to let the model switch between them via list_host and change_host.')
    const choice = await ctx.tui.prompt(choosePrompt({
      localize: ['actions'],
      title: t('Allowed execution hosts'),
      question: t('Toggle which hosts this session may run tools on'),
      detail: [diagnostic, hint].filter(Boolean).join('\n'),
      initialValue: '@apply',
      options: [
        ...hosts.map(host => {
          const key = host.local ? '@local' : `host:${host.handle}`
          const selected = draft.get(key)
          const mark = selected === undefined ? '[ ]' : '[✓]'
          const description = host.local
            ? currentWorkingDirectory(ctx, agent.session)
            : selected?.kind === 'exec-host'
              ? selected.cwd
              : host.handle !== host.displayName ? host.handle : undefined
          return {
            label: `${mark} ${host.local ? t('Local machine') : host.displayName}`,
            value: key,
            ...(description === undefined ? {} : { description }),
            ...(selected === undefined ? {} : { badge: { label: 'allowed', tone: 'muted' as const } }),
          }
        }),
        {
          label: t('Apply allowed hosts ({count})', { count }),
          value: '@apply',
          description: count > 1 ? t('Enables list_host and change_host for this session') : t('Single host (model switching disabled)'),
        },
        { label: t('Back to hosts'), value: '@back' },
      ],
      signal,
    }))
    if (signal.aborted || choice === null || choice === '@back') return { applied: false }
    if (choice === '@apply') {
      if (draft.size === 0) {
        diagnostic = t('Select at least one host before applying.')
        continue
      }
      try {
        const nextAllowed = [...draft.values()]
        const active = await commitAllowedHosts(policy, agent, nextAllowed, signal)
        const list = nextAllowed.map(entry => formatAllowedHostEntry(entry, hosts)).join(', ')
        const activeLabel = formatAllowedHostEntry(active, hosts)
        const message = nextAllowed.length > 1
          ? t('Allowed hosts updated ({count}): {hosts}. Active: {active}. Model switching (list_host / change_host) is enabled.', {
            count: nextAllowed.length,
            hosts: list,
            active: activeLabel,
          })
          : t('Allowed hosts updated (1): {hosts}. Model host switching is disabled.', { hosts: list })
        return { applied: true, message }
      } catch (error) {
        diagnostic = errorMessage(error)
        continue
      }
    }
    if (choice === '@local') {
      if (draft.has('@local')) draft.delete('@local')
      else draft.set('@local', { kind: 'local' })
      diagnostic = ''
      continue
    }
    if (choice.startsWith('host:')) {
      if (draft.has(choice)) {
        draft.delete(choice)
        diagnostic = ''
        continue
      }
      const handle = choice.slice('host:'.length)
      const host = hosts.find(candidate => !candidate.local && candidate.handle === handle)
      if (host === undefined) continue
      const current = policy.currentHost(agent.session)
      const initialBase = current.kind === 'exec-host' && current.id === host.handle ? current.cwd : null
      const picked = await pickRemoteDirectory(ctx, host, initialBase, signal, t, t('Allow this directory'))
      if (picked.ok) {
        draft.set(choice, { kind: 'exec-host', id: host.handle, cwd: picked.path })
        diagnostic = ''
      } else if (!picked.back) {
        return { applied: false }
      } else {
        diagnostic = picked.error ?? ''
      }
    }
  }
  return { applied: false }
}

function expandLocalPath(cwd: string, raw: string): string {
  const trimmed = raw.trim().replace(/^["']|["']$/gu, '')
  const expanded = trimmed === '~'
    ? homedir()
    : trimmed.startsWith('~/')
      ? `${homedir()}/${trimmed.slice(2)}`
      : trimmed
  return resolve(cwd, expanded)
}

async function handleWorkspaceDirsCommand(
  ctx: Context,
  invocation: CommandInvocation,
  rest: string,
  t: TranslateFn,
): Promise<CommandResult> {
  const environments = ctx.get('workspaceRegistry')?.environments
  const envId = sessionEnvironmentId(ctx, invocation.agent.session)
  if (environments === undefined || envId === undefined) {
    return { kind: 'error', text: t('Workspace directory management is unavailable for this session.') }
  }
  const cwd = currentWorkingDirectory(ctx, invocation.agent.session)
  const readDirs = (): readonly string[] => workspaceDirectories(ctx, invocation.agent.session)
  const formatDirsMarkdown = (): string => {
    const dirs = readDirs()
    if (dirs.length === 0) return t('No workspace directories recorded.')
    return [
      '## ' + t('Workspace directories'),
      '',
      ...dirs.map((dir, index) => index === 0 ? `- \`${dir}\` (${t('main')})` : `- \`${dir}\``),
    ].join('\n')
  }
  const addDirectory = async (input: string): Promise<string> => {
    const current = environments.get(envId)
    if (current === undefined) throw new Error(t('Workspace environment was not found.'))
    const target = expandLocalPath(cwd, input)
    const next = await environments.setResources(envId, [...current.resources, { kind: 'dir', path: target }])
    const added = next.resources.at(-1)?.path ?? target
    return t('Added workspace directory `{path}` ({count} total). Writable on the next model turn.', {
      path: added,
      count: next.resources.length,
    })
  }
  const removeDirectory = async (input: string): Promise<string> => {
    const current = environments.get(envId)
    if (current === undefined) throw new Error(t('Workspace environment was not found.'))
    const resolved = expandLocalPath(cwd, input)
    const index = current.resources.findIndex(resource => resource.path === input.trim() || resource.path === resolved)
    if (index < 0) throw new Error(t('Directory is not part of this workspace environment: {path}', { path: input.trim() }))
    if (index === 0) throw new Error(t('Cannot remove the main workspace directory.'))
    const removed = current.resources[index]!.path
    const next = await environments.setResources(envId, current.resources.filter((_, at) => at !== index))
    return t('Removed workspace directory `{path}` ({count} remaining).', {
      path: removed,
      count: next.resources.length,
    })
  }

  const trimmed = rest.trim()
  if (trimmed !== '') {
    const space = trimmed.search(/\s/u)
    const action = (space < 0 ? trimmed : trimmed.slice(0, space)).toLowerCase()
    const pathArg = space < 0 ? '' : trimmed.slice(space).trim()
    if (action === 'list' || action === 'status') return { kind: 'success', text: formatDirsMarkdown() }
    if (action === 'add' && pathArg !== '') {
      return { kind: 'success', text: await addDirectory(pathArg) }
    }
    if ((action === 'remove' || action === 'rm') && pathArg !== '') {
      return { kind: 'success', text: await removeDirectory(pathArg) }
    }
    return { kind: 'error', text: t('Usage: /env dirs [add <path>|remove <path>]') }
  }
  if (ctx.tui.interactive !== true) return { kind: 'success', text: formatDirsMarkdown() }

  let diagnostic = ''
  while (!invocation.signal.aborted) {
    const dirs = readDirs()
    const choice = await ctx.tui.prompt(choosePrompt({
      localize: ['actions'],
      title: t('Workspace directories'),
      question: t('Manage directories exposed and writable in this workspace'),
      detail: [
        t('Additional directories become writable in Workspace write mode and visible to the model on the next turn.'),
        diagnostic,
      ].filter(Boolean).join('\n'),
      options: [
        { label: t('Add directory…'), value: '@add', description: t('Add another local folder to this workspace environment') },
        ...dirs.map((dir, index) => ({
          label: index === 0 ? `${dir} (${t('main')})` : dir,
          value: `dir:${index}`,
          description: index === 0 ? t('Main workspace directory (cannot be removed)') : t('Select to remove from this workspace'),
          ...(index === 0 ? { disabled: true } : {}),
        })),
        { label: t('Back'), value: '@back' },
      ],
      signal: invocation.signal,
    }))
    if (choice === null || choice === '@back' || invocation.signal.aborted) return { kind: 'success' }
    diagnostic = ''
    if (choice === '@add') {
      const entered = await ctx.tui.prompt(askPrompt({
        localize: ['actions'],
        title: t('Add workspace directory'),
        question: t('Enter an absolute or relative local directory path'),
        initialInput: cwd,
        signal: invocation.signal,
      }))
      if (entered === null || entered.trim() === '' || invocation.signal.aborted) continue
      try {
        diagnostic = await addDirectory(entered)
      } catch (error) {
        diagnostic = errorMessage(error)
      }
      continue
    }
    if (choice.startsWith('dir:')) {
      const index = Number(choice.slice('dir:'.length))
      const target = dirs[index]
      if (target === undefined || index === 0) continue
      const confirmed = await confirmPrompt(request => ctx.tui.prompt(request), {
        localize: ['title', 'options', 'actions'],
        title: 'Remove workspace directory',
        question: target,
        detail: t('Remove this additional directory from the workspace environment? Files on disk are untouched.'),
        acceptLabel: 'Remove',
        cancelLabel: 'Keep',
        signal: invocation.signal,
      })
      if (!confirmed || invocation.signal.aborted) continue
      try {
        diagnostic = await removeDirectory(target)
      } catch (error) {
        diagnostic = errorMessage(error)
      }
    }
  }
  return { kind: 'success' }
}

async function interactiveSwitch(
  ctx: Context,
  policy: ExecHostPolicyService,
  invocation: CommandInvocation,
  t: TranslateFn,
): Promise<CommandResult> {
  const signal = invocation.signal
  const agent = invocation.agent
  let diagnostic = ''
  while (!signal.aborted) {
    const hosts = availableHosts(ctx, policy)
    const active = policy.currentHost(agent.session)
    const allowed = policy.allowedHosts(agent.session)
    const canSwitch = policy.canSwitchHosts(agent.session)
    const current = active.kind === 'exec-host' ? active : undefined
    const localCwd = currentWorkingDirectory(ctx, agent.session)
    const hasRemote = hosts.some(host => !host.local)
    const hint = hasRemote
      ? t('Remote tools use the chosen machine; @ file mentions, /diff, ! commands and file recovery stay on your local workspace.')
      : t('No remote SSH hosts discovered in ~/.ssh/config. Add a concrete Host entry or stay on Local machine.')
    const selectedValue = current === undefined ? '@local' : `host:${current.id}`
    const choice = await ctx.tui.prompt(choosePrompt({
      localize: ['actions'],
      title: t('Execution environment'),
      question: t('Choose where model file, search and shell tools run'),
      detail: [diagnostic, hint].filter(Boolean).join('\n'),
      initialValue: selectedValue,
      options: [
        ...hosts.map(host => {
          const isActive = host.local ? current === undefined : current?.id === host.handle
          const allowedEntry = allowed.find(entry => host.local ? entry.kind === 'local' : entry.kind === 'exec-host' && entry.id === host.handle)
          const remoteCwd = current?.id === host.handle ? current.cwd : allowedEntry?.kind === 'exec-host' ? allowedEntry.cwd : ''
          const description = host.local
            ? localCwd
            : [host.handle !== host.displayName ? host.handle : '', remoteCwd].filter(Boolean).join(' · ')
          const badge = isActive
            ? { label: 'current', tone: 'muted' as const }
            : canSwitch && allowedEntry !== undefined
              ? { label: 'allowed', tone: 'muted' as const }
              : undefined
          return {
            label: host.local ? t('Local machine') : host.displayName,
            value: host.local ? '@local' : `host:${host.handle}`,
            ...(description === '' ? {} : { description }),
            ...(badge === undefined ? {} : { badge }),
          }
        }),
        ...(hasRemote ? [{
          label: t('Manage allowed hosts (model switching)…'),
          value: '@allow',
          description: canSwitch
            ? t('{count} hosts allowed · list_host / change_host enabled', { count: allowed.length })
            : t('Single host · allow multiple hosts so the model can switch'),
        }] : []),
        ...(sessionEnvironmentId(ctx, agent.session) !== undefined ? [{
          label: t('Workspace directories…'),
          value: '@dirs',
          description: t('{count} directories configured for this workspace', { count: workspaceDirectories(ctx, agent.session).length }),
        }] : []),
        { label: t('Cancel'), value: '@cancel' },
      ],
      signal,
    }))
    if (signal.aborted || choice === null || choice === '@cancel') return { kind: 'success' }
    if (choice === '@dirs') {
      await handleWorkspaceDirsCommand(ctx, invocation, '', t)
      continue
    }
    if (choice === '@allow') {
      const result = await interactiveManageAllowedHosts(ctx, policy, agent, signal, t)
      if (result.applied && result.message !== undefined) {
        ctx.tui.notice(result.message)
        return { kind: 'success' }
      }
      continue
    }
    if (choice === '@local') {
      try {
        const message = await applyLocalEnvironment(ctx, policy, agent, signal, t)
        ctx.tui.notice(message)
        return { kind: 'success' }
      } catch (error) {
        diagnostic = errorMessage(error)
        continue
      }
    }
    if (!choice.startsWith('host:')) continue
    const handle = choice.slice('host:'.length)
    const host = hosts.find(candidate => !candidate.local && candidate.handle === handle)
    if (host === undefined) continue
    const outcome = await pickRemoteDirectory(
      ctx,
      host,
      current?.id === host.handle ? current.cwd : null,
      signal,
      t,
    )
    if (outcome.ok) {
      try {
        await commitHostSelection(policy, agent, { kind: 'exec-host', id: host.handle, cwd: outcome.path }, signal)
        ctx.tui.notice(t('Tool calls now run on {host} in {cwd}. (@ completions, /diff and ! commands remain local.)', {
          host: host.displayName,
          cwd: outcome.path,
        }))
        return { kind: 'success' }
      } catch (error) {
        diagnostic = errorMessage(error)
        continue
      }
    }
    if (!outcome.back) return { kind: 'success' }
    diagnostic = outcome.error ?? ''
  }
  return { kind: 'success' }
}

export async function handleEnvCommand(ctx: Context, invocation: CommandInvocation): Promise<CommandResult> {
  const t = translator(ctx)
  const raw = invocation.rawInput.trim()
  const firstSpace = raw.search(/\s/u)
  const lead = (firstSpace < 0 ? raw : raw.slice(0, firstSpace)).toLowerCase()
  const leadRest = firstSpace < 0 ? '' : raw.slice(firstSpace).trim()
  if (lead === 'dirs') {
    try {
      return await handleWorkspaceDirsCommand(ctx, invocation, leadRest, t)
    } catch (error) {
      if (invocation.signal.aborted) return { kind: 'success' }
      return { kind: 'error', text: errorMessage(error) }
    }
  }
  const policy = ctx.get('execHostPolicy')
  if (policy === undefined) {
    return {
      kind: 'error',
      text: t('Remote SSH environments are not enabled. Turn on "Remote SSH environments (experimental)" under /settings → Plugins → Optional features and restart or reload.'),
    }
  }
  if (raw.toLowerCase() === 'status' || (raw === '' && ctx.tui.interactive !== true)) {
    return { kind: 'success', text: formatStatusMarkdown(ctx, policy, invocation.agent) }
  }
  if (invocation.agent.status === 'running') {
    return { kind: 'error', text: t('Finish or interrupt the active turn before switching execution environments.') }
  }
  if (raw === '') return interactiveSwitch(ctx, policy, invocation, t)
  const space = raw.search(/\s/u)
  const firstToken = space < 0 ? raw : raw.slice(0, space)
  const rest = space < 0 ? '' : raw.slice(space).trim()
  try {
    if (firstToken.toLowerCase() === 'allow') {
      const message = await applyAllowSpecs(ctx, policy, invocation.agent, rest, invocation.signal, t, ctx.tui.interactive === true)
      return { kind: 'success', text: message }
    }
    const hosts = availableHosts(ctx, policy)
    const parsed = rest === '' ? parseEnvSpec(firstToken, hosts) : { hostToken: firstToken, path: rest }
    const matched = resolveRequestedHost(hosts, parsed.hostToken, t)
    if (matched.local) {
      if (parsed.path !== undefined && parsed.path !== '') {
        return { kind: 'error', text: t('Usage: /env [host [path]|local|allow ...|status]') }
      }
      return { kind: 'success', text: await applyLocalEnvironment(ctx, policy, invocation.agent, invocation.signal, t) }
    }
    const applied = await applyRemoteEnvironment(
      ctx,
      policy,
      invocation.agent,
      matched,
      parsed.path,
      invocation.signal,
      t,
      ctx.tui.interactive === true,
    )
    return { kind: 'success', text: applied.message }
  } catch (error) {
    if (invocation.signal.aborted) return { kind: 'success' }
    return { kind: 'error', text: errorMessage(error) }
  }
}

export function apply(ctx: Context): void {
  registerCommands(ctx, [
    {
      name: 'env',
      description: 'Switch the execution environment for model tools (local or remote SSH) or manage workspace directories',
      input: { hint: '[host [path]|local|allow ...|dirs|status]' },
      handler: invocation => handleEnvCommand(ctx, invocation),
    },
  ], 'omdsh environment command')
}
