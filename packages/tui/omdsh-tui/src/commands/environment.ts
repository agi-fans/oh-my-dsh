/** Switch the execution environment for model tools between local and discovered SSH hosts. */

import type { Context } from '@deepseek-ai/cordis'
import type { Agent } from '@deepseek-ai/dsh-agent'
import type { CommandInvocation, CommandResult } from '@deepseek-ai/dsh-commands'
import type {
  EnvironmentConfirmation,
  EnvironmentContext,
  EnvironmentRegistry,
  EnvironmentRunner,
} from '@deepseek-ai/dsh-environment'
import type { ToolEnvironmentHost, ToolEnvironmentService } from '@deepseek-ai/dsh-tool-environment'
import { z } from 'zod'
import { askPrompt, choosePrompt, confirmPrompt } from '../prompt-intents.ts'
import { resolveUiLanguage, uiText } from '../locale/index.ts'
import { currentWorkingDirectory } from '../session/working-directory.ts'
import { registerCommands } from './registration.ts'

export const name = 'omdsh-command-env'
export const inject = ['commands', 'tui', 'omdshSession']

type TranslateFn = (source: string, values?: Record<string, string | number>) => string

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
 * Resolve one remote directory and its subdirectories inside the environment daemon.
 * Self-contained because `@deepseek-ai/dsh-environment` transmits only the function source.
 */
async function probeRemoteDirectory(
  args: ProbeRequest,
  env: Pick<EnvironmentContext, 'fs' | 'path' | 'cwd'>,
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

const probeRunners = new WeakMap<EnvironmentRegistry, EnvironmentRunner<ProbeRequest, ProbeResult>>()

function directoryProbeRunner(environments: EnvironmentRegistry): EnvironmentRunner<ProbeRequest, ProbeResult> {
  let runner = probeRunners.get(environments)
  if (runner === undefined) {
    runner = environments.define(probeRemoteDirectory, { result: probeResultSchema })
    probeRunners.set(environments, runner)
  }
  return runner
}

function translator(ctx: Context): TranslateFn {
  const language = resolveUiLanguage(ctx.tui.prefs?.()?.uiLanguage)
  return (source, values) => uiText(language, source, values)
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

/** Prompt the human to verify an unknown SSH server host key fingerprint before connecting. */
async function confirmHostKey(
  ctx: Context,
  question: EnvironmentConfirmation,
  signal: AbortSignal,
): Promise<boolean> {
  if (ctx.tui.interactive !== true) return false
  const t = translator(ctx)
  const keys = question.keys.map(entry => `- ${entry.type}: ${entry.fingerprint}`).join('\n')
  const detail = [
    t('Host: {hostname}:{port}', { hostname: question.hostname, port: question.port }),
    keys,
    t('Confirm the SHA256 fingerprint on the remote machine. Accepting writes only to the DSH known_hosts file and keeps ~/.ssh/known_hosts untouched.'),
  ].filter(Boolean).join('\n')
  return confirmPrompt(request => ctx.tui.prompt(request), {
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

function resolveRequestedHost(
  hosts: readonly ToolEnvironmentHost[],
  token: string,
  t: TranslateFn,
): ToolEnvironmentHost {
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
  const available = hosts.map(host => host.local ? 'local' : `${host.displayName} (${host.handle})`).join(', ')
  throw new Error(t('Unknown host "{host}". Discovered hosts: {available}.', { host: token, available }))
}

function formatStatusMarkdown(
  ctx: Context,
  toolEnvs: ToolEnvironmentService,
  agent: Agent,
): string {
  const selected = toolEnvs.selectionOf(agent.session)
  const localCwd = currentWorkingDirectory(ctx, agent.session)
  const hosts = toolEnvs.hosts()
  const activeHost = selected === undefined ? undefined : hosts.find(host => host.handle === selected.host)
  const lines = [
    '## Execution environment',
    '',
    `- **Active host:** ${selected === undefined ? 'local (Local machine)' : `\`${activeHost?.displayName ?? selected.host}\` (\`${selected.host}\`)`}`,
    `- **Tool directory:** \`${selected === undefined ? localCwd : selected.cwd}\``,
    `- **Local workspace:** \`${localCwd}\``,
    '',
    '| Handle | Name | Location |',
    '|---|---|---|',
    ...hosts.map(host => `| \`${host.handle}\` | ${host.displayName} | ${host.local ? 'local' : 'remote'} |`),
  ]
  return lines.join('\n')
}

async function applyLocalEnvironment(
  ctx: Context,
  toolEnvs: ToolEnvironmentService,
  agent: Agent,
  t: TranslateFn,
): Promise<string> {
  await toolEnvs.set(agent.session, undefined)
  return t('Tool calls now run on the local machine ({cwd}).', { cwd: currentWorkingDirectory(ctx, agent.session) })
}

async function applyRemoteEnvironment(
  ctx: Context,
  toolEnvs: ToolEnvironmentService,
  agent: Agent,
  host: ToolEnvironmentHost,
  requestedPath: string | undefined,
  signal: AbortSignal,
  t: TranslateFn,
): Promise<string> {
  let targetPath = requestedPath
  const environments = ctx.get('environments')
  if (environments !== undefined) {
    const current = toolEnvs.selectionOf(agent.session)
    const runner = directoryProbeRunner(environments)
    const probed = await runner(
      environments.handle(host.handle),
      { base: current?.host === host.handle ? current.cwd : null, path: requestedPath ?? null },
      { signal, confirm: question => confirmHostKey(ctx, question, signal) },
    )
    if (probed.kind !== 'directory') {
      throw new Error(t('Remote path is not a directory: {path}', { path: probed.path }))
    }
    targetPath = probed.path
  }
  if (targetPath === undefined) {
    throw new Error(t('Usage: /env [host [path]|local|status]'))
  }
  const committed = await toolEnvs.set(agent.session, { host: host.handle, cwd: targetPath })
  const cwd = committed?.cwd ?? targetPath
  return t('Tool calls now run on {host} in {cwd}. (@ completions, /diff and ! commands remain local.)', {
    host: host.displayName,
    cwd,
  })
}

async function browseRemoteDirectory(
  ctx: Context,
  toolEnvs: ToolEnvironmentService,
  environments: EnvironmentRegistry,
  agent: Agent,
  host: ToolEnvironmentHost,
  initialBase: string | null,
  signal: AbortSignal,
  t: TranslateFn,
): Promise<{ ok: true; message: string } | { ok: false; back: boolean; error?: string }> {
  let base: string | null = initialBase
  let path: string | null = null
  let diagnostic = ''
  const runner = directoryProbeRunner(environments)
  while (!signal.aborted) {
    let probed: ProbeResult
    try {
      probed = await runner(
        environments.handle(host.handle),
        { base, path },
        { signal, confirm: question => confirmHostKey(ctx, question, signal) },
      )
    } catch (error) {
      if (signal.aborted) return { ok: false, back: false }
      return { ok: false, back: true, error: errorMessage(error) }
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
        { label: t('Use this directory'), value: '@use', description: probed.path },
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
    if (answer === '@use') {
      try {
        const committed = await toolEnvs.set(agent.session, { host: host.handle, cwd: probed.path })
        const message = t('Tool calls now run on {host} in {cwd}. (@ completions, /diff and ! commands remain local.)', {
          host: host.displayName,
          cwd: committed?.cwd ?? probed.path,
        })
        return { ok: true, message }
      } catch (error) {
        return { ok: false, back: true, error: errorMessage(error) }
      }
    }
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

async function interactiveSwitch(
  ctx: Context,
  toolEnvs: ToolEnvironmentService,
  invocation: CommandInvocation,
  t: TranslateFn,
): Promise<CommandResult> {
  const signal = invocation.signal
  const agent = invocation.agent
  let diagnostic = ''
  while (!signal.aborted) {
    const hosts = toolEnvs.hosts()
    const current = toolEnvs.selectionOf(agent.session)
    const localCwd = currentWorkingDirectory(ctx, agent.session)
    const hasRemote = hosts.some(host => !host.local)
    const hint = hasRemote
      ? t('Remote tools use the chosen machine; @ file mentions, /diff, ! commands and file recovery stay on your local workspace.')
      : t('No remote SSH hosts discovered in ~/.ssh/config. Add a concrete Host entry or stay on Local machine.')
    const selectedValue = current === undefined ? '@local' : `host:${current.host}`
    const choice = await ctx.tui.prompt(choosePrompt({
      localize: ['actions'],
      title: t('Execution environment'),
      question: t('Choose where model file, search and shell tools run'),
      detail: [diagnostic, hint].filter(Boolean).join('\n'),
      initialValue: selectedValue,
      options: [
        ...hosts.map(host => {
          const active = host.local ? current === undefined : current?.host === host.handle
          const description = host.local
            ? localCwd
            : [host.handle !== host.displayName ? host.handle : '', current?.host === host.handle ? current.cwd : ''].filter(Boolean).join(' · ')
          return {
            label: host.local ? t('Local machine') : host.displayName,
            value: host.local ? '@local' : `host:${host.handle}`,
            ...(description === '' ? {} : { description }),
            ...(active ? { badge: { label: 'current', tone: 'muted' as const } } : {}),
          }
        }),
        { label: t('Cancel'), value: '@cancel' },
      ],
      signal,
    }))
    if (signal.aborted || choice === null || choice === '@cancel') return { kind: 'success' }
    if (choice === '@local') {
      try {
        const message = await applyLocalEnvironment(ctx, toolEnvs, agent, t)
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
    const environments = ctx.get('environments')
    if (environments === undefined) {
      const typed = await ctx.tui.prompt(askPrompt({
        localize: ['actions'],
        title: host.displayName,
        question: t('Enter a directory path on {host}', { host: host.displayName }),
        detail: t('Directory path on remote host'),
        initialInput: current?.host === host.handle ? current.cwd : '/',
        signal,
      }))
      if (signal.aborted) return { kind: 'success' }
      if (typed === null || typed.trim() === '') continue
      try {
        const committed = await toolEnvs.set(agent.session, { host: host.handle, cwd: typed.trim() })
        ctx.tui.notice(t('Tool calls now run on {host} in {cwd}. (@ completions, /diff and ! commands remain local.)', {
          host: host.displayName,
          cwd: committed?.cwd ?? typed.trim(),
        }))
        return { kind: 'success' }
      } catch (error) {
        diagnostic = errorMessage(error)
        continue
      }
    }
    const outcome = await browseRemoteDirectory(
      ctx,
      toolEnvs,
      environments,
      agent,
      host,
      current?.host === host.handle ? current.cwd : null,
      signal,
      t,
    )
    if (outcome.ok) {
      ctx.tui.notice(outcome.message)
      return { kind: 'success' }
    }
    if (!outcome.back) return { kind: 'success' }
    diagnostic = outcome.error ?? ''
  }
  return { kind: 'success' }
}

export async function handleEnvCommand(ctx: Context, invocation: CommandInvocation): Promise<CommandResult> {
  const t = translator(ctx)
  const toolEnvs = ctx.get('toolEnvironments')
  if (toolEnvs === undefined) {
    return {
      kind: 'error',
      text: t('Remote SSH environments are not enabled. Turn on "Remote SSH environments (experimental)" under /settings → Plugins → Optional features and restart or reload.'),
    }
  }
  const raw = invocation.rawInput.trim()
  if (raw.toLowerCase() === 'status' || (raw === '' && ctx.tui.interactive !== true)) {
    return { kind: 'success', text: formatStatusMarkdown(ctx, toolEnvs, invocation.agent) }
  }
  if (invocation.agent.status === 'running') {
    return { kind: 'error', text: t('Finish or interrupt the active turn before switching execution environments.') }
  }
  if (raw === '') return interactiveSwitch(ctx, toolEnvs, invocation, t)
  const space = raw.search(/\s/u)
  const hostToken = space < 0 ? raw : raw.slice(0, space)
  const pathArg = space < 0 ? undefined : raw.slice(space).trim()
  try {
    const matched = resolveRequestedHost(toolEnvs.hosts(), hostToken, t)
    if (matched.local) {
      if (pathArg !== undefined && pathArg !== '') {
        return { kind: 'error', text: t('Usage: /env [host [path]|local|status]') }
      }
      return { kind: 'success', text: await applyLocalEnvironment(ctx, toolEnvs, invocation.agent, t) }
    }
    const message = await applyRemoteEnvironment(ctx, toolEnvs, invocation.agent, matched, pathArg, invocation.signal, t)
    return { kind: 'success', text: message }
  } catch (error) {
    if (invocation.signal.aborted) return { kind: 'success' }
    return { kind: 'error', text: errorMessage(error) }
  }
}

export function apply(ctx: Context): void {
  registerCommands(ctx, [
    {
      name: 'env',
      description: 'Switch the execution environment for model tools (local or remote SSH)',
      input: { hint: '[host [path]|local|status]' },
      handler: invocation => handleEnvCommand(ctx, invocation),
    },
  ], 'omdsh environment command')
}
