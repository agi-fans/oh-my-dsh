/** Live MCP server management over dsh-mcp-manager and dsh-settings. */

import type { Context } from '@deepseek-ai/cordis'
import type { McpOAuthAttemptView, McpProbeResult } from '@deepseek-ai/dsh-mcp-client'
import type {
  McpManagedServerEntry,
  McpManagedServerStatus,
  McpManagedServerView,
} from '@deepseek-ai/dsh-mcp-manager'
import type { SettingsDescriptor } from '@deepseek-ai/dsh-settings'
import { openExternal } from '../commands/open-external.ts'
import type { PromptSummaryRow, TuiPrompt } from '../definition.ts'
import type { PluginSettingsEntry } from '../views/settings-list.ts'
import { askPrompt, choosePrompt, confirmPrompt } from '../prompt-intents.ts'
import { resolveUiLanguage, uiText } from '../locale/index.ts'

export const MCP_MANAGER_NS = 'mcp-manager'
export const MCP_SETTINGS_ID = 'mcp:servers'

export type TranslateFn = (source: string, values?: Record<string, string | number>) => string

export interface McpPromptSurface {
  prompt(request: TuiPrompt): Promise<string | null>
  notice?(text: string, options?: { level?: 'info' | 'warning' | 'error'; transient?: boolean }): void
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

function describeManager(ctx: Context): SettingsDescriptor | undefined {
  return ctx.get('settings')?.describe({ redactSecrets: true }).find(section => section.ns === MCP_MANAGER_NS)
}

function configuredServerMap(value: unknown): Record<string, Partial<McpManagedServerEntry>> {
  if (!isRecord(value) || !isRecord(value.servers)) return {}
  const result: Record<string, Partial<McpManagedServerEntry>> = {}
  for (const [name, entry] of Object.entries(value.servers)) {
    if (isRecord(entry)) result[name] = entry as Partial<McpManagedServerEntry>
  }
  return result
}

/** Matches `dsh-mcp-client`'s serverName constraint before submitting a settings write. */
const SERVER_NAME_PATTERN = /^[A-Za-z0-9_-]{1,32}$/

const CREDENTIAL_TOKEN_EXACT = /^\$\{credential:[A-Za-z_][A-Za-z0-9_]*\}$/
const SUSPECT_TEMPLATE = /\$\{[^}]*\}/g

function assertTemplateSyntax(value: string, where: string): void {
  for (const occurrence of value.matchAll(SUSPECT_TEMPLATE)) {
    if (!CREDENTIAL_TOKEN_EXACT.test(occurrence[0])) {
      throw new Error(`${where}: "${occurrence[0]}" is not a template token — use \${credential:REF}`)
    }
  }
}

/** Format any managed or client MCP status for single-line summaries and diagnostics. */
export function formatMcpStatus(
  status: McpManagedServerStatus | undefined,
  t: TranslateFn = (source, values) => uiText('en', source, values),
): string {
  if (status === undefined) return t('not mounted')
  switch (status.state) {
    case 'connected':
      return t('connected · {count} tools', { count: status.toolCount })
    case 'connecting':
      return status.attempt > 0
        ? t('connecting (attempt {attempt})', { attempt: status.attempt + 1 })
        : t('connecting')
    case 'waiting-credentials':
      return status.lastError
        ? `${t('waiting for credentials')} · ${status.lastError}`
        : t('waiting for credentials')
    case 'waiting-authorization':
      return status.lastError
        ? `${t('waiting for authorization')} · ${status.lastError}`
        : t('waiting for authorization')
    case 'reconnecting':
      return `${t('reconnecting ({attempt}/{max})', { attempt: status.attempt, max: status.maxAttempts })}${status.lastError ? ` · ${status.lastError}` : ''}`
    case 'disabled':
      return t('disabled')
    case 'closed':
      return status.result.cleanupError
        ? `${t('closed')} · ${status.result.cleanupError}`
        : t('closed')
    case 'failed': {
      if (status.reason === 'cleanup') {
        const detail = status.result.cleanupError ?? (status.result.closeConfirmed ? '' : t('transport closure unconfirmed'))
        return detail ? `${t('failed (cleanup)')} · ${detail}` : t('failed (cleanup)')
      }
      return status.lastError
        ? `${t('failed ({reason})', { reason: status.reason })} · ${status.lastError}`
        : t('failed ({reason})', { reason: status.reason })
    }
  }
}

/** Render a stage-classified MCP probe outcome without leaking credentials. */
export function formatMcpProbeResult(
  name: string,
  result: McpProbeResult,
  t: TranslateFn = (source, values) => uiText('en', source, values),
): string {
  const lines: string[] = []
  if (result.ok) {
    const serverLabel = result.serverInfo ? `${result.serverInfo.name} ${result.serverInfo.version}`.trim() : name
    lines.push(t('Probe succeeded ({duration}ms) · {server} · Tools: {count}', {
      duration: Math.round(result.durationMs),
      server: serverLabel,
      count: result.toolNames.length,
    }))
    if (result.toolNames.length > 0) {
      const preview = result.toolNames.map(tool => `\`${tool}\``).join(', ')
      lines.push(result.truncated ? `${preview} …` : preview)
    }
  } else {
    lines.push(t('Probe failed during {stage} ({duration}ms): {message}', {
      stage: result.stage,
      duration: Math.round(result.durationMs),
      message: result.message,
    }))
  }
  if (!result.closeConfirmed || result.cleanupError !== undefined) {
    lines.push(t('Probe cleanup warning: {detail}', {
      detail: result.cleanupError ?? t('transport closure was not confirmed'),
    }))
  }
  return lines.join('\n')
}

/** Parse optional command arguments from either a JSON string array or shell-like tokens. */
export function parseMcpArgs(raw: string): string[] {
  const trimmed = raw.trim()
  if (trimmed === '') return []
  if (trimmed.startsWith('[')) {
    const parsed: unknown = JSON.parse(trimmed)
    if (!Array.isArray(parsed) || parsed.some(item => typeof item !== 'string')) {
      throw new Error('Arguments JSON must be an array of strings.')
    }
    return parsed
  }
  const tokens: string[] = []
  let current = ''
  let quote: '"' | "'" | null = null
  let escaped = false
  for (const ch of trimmed) {
    if (escaped) { current += ch; escaped = false; continue }
    if (ch === '\\' && quote !== "'") { escaped = true; continue }
    if (quote !== null) {
      if (ch === quote) quote = null
      else current += ch
      continue
    }
    if (ch === '"' || ch === "'") { quote = ch; continue }
    if (/\s/u.test(ch)) {
      if (current !== '') { tokens.push(current); current = '' }
      continue
    }
    current += ch
  }
  if (escaped || quote !== null) throw new Error('Unterminated quote or escape in arguments.')
  if (current !== '') tokens.push(current)
  return tokens
}

/** Parse newline- or semicolon-separated `KEY=VALUE` pairs for env or headers. */
export function parseMcpKeyValues(raw: string, kind: 'env' | 'headers'): Record<string, string> {
  const trimmed = raw.trim()
  if (trimmed === '') return {}
  if (trimmed.startsWith('{')) {
    const parsed: unknown = JSON.parse(trimmed)
    if (!isRecord(parsed) || Object.values(parsed).some(item => typeof item !== 'string')) {
      throw new Error(`${kind === 'env' ? 'Environment variables' : 'Headers'} JSON must be a string map.`)
    }
    return Object.fromEntries(Object.entries(parsed).map(([k, v]) => [k, String(v)]))
  }
  const result: Record<string, string> = {}
  for (const segment of trimmed.split(/\r?\n|;/u)) {
    const line = segment.trim()
    if (line === '') continue
    const eq = line.indexOf('=')
    const colon = kind === 'headers' && (eq === -1 || (line.indexOf(':') !== -1 && line.indexOf(':') < eq))
      ? line.indexOf(':')
      : -1
    const sep = colon !== -1 ? colon : eq
    if (sep <= 0) {
      throw new Error(`Invalid ${kind === 'env' ? 'KEY=VALUE' : 'Header=Value'} entry: ${line}`)
    }
    const key = line.slice(0, sep).trim()
    const value = line.slice(sep + 1).trim()
    if (key === '') throw new Error(`Empty key in ${line}`)
    result[key] = value
  }
  return result
}

function entrySummaryRows(entry: Partial<McpManagedServerEntry> | undefined, t: TranslateFn): PromptSummaryRow[] {
  if (entry === undefined) return []
  if (entry.transport === 'streamable-http') {
    const headerKeys = isRecord(entry.headers) ? Object.keys(entry.headers) : []
    return [
      { label: t('Transport'), value: 'streamable-http' },
      ...(entry.url ? [{ label: 'URL', value: entry.url }] : []),
      ...(headerKeys.length > 0 ? [{ label: t('Headers'), value: headerKeys.join(', ') }] : []),
    ]
  }
  if (entry.transport === 'stdio') {
    const args = Array.isArray(entry.args) && entry.args.length > 0 ? ` ${entry.args.join(' ')}` : ''
    const envKeys = isRecord(entry.env) ? Object.keys(entry.env) : []
    return [
      { label: t('Transport'), value: 'stdio' },
      ...(entry.command ? [{ label: t('Command'), value: `${entry.command}${args}` }] : []),
      ...(entry.cwd ? [{ label: 'cwd', value: entry.cwd }] : []),
      ...(envKeys.length > 0 ? [{ label: 'env', value: envKeys.join(', ') }] : []),
    ]
  }
  return []
}

function statusTone(status: McpManagedServerStatus | undefined): NonNullable<PromptSummaryRow['tone']> {
  if (status === undefined) return 'muted'
  switch (status.state) {
    case 'connected': return 'success'
    case 'failed': return 'error'
    case 'disabled': return 'muted'
    default: return 'warning'
  }
}

function statusBadge(status: McpManagedServerStatus | undefined, t: TranslateFn): { label: string; tone: 'success' | 'warning' | 'error' | 'muted' } {
  if (status === undefined) return { label: t('Not loaded'), tone: 'muted' }
  switch (status.state) {
    case 'connected': return { label: `${t('Connected')} · ${status.toolCount}`, tone: 'success' }
    case 'connecting': return { label: t('Connecting'), tone: 'warning' }
    case 'reconnecting': return { label: t('Reconnecting'), tone: 'warning' }
    case 'waiting-credentials': return { label: t('Needs credentials'), tone: 'warning' }
    case 'waiting-authorization': return { label: t('Needs authorization'), tone: 'warning' }
    case 'disabled': return { label: t('Disabled'), tone: 'muted' }
    case 'closed': return { label: t('Closed'), tone: 'muted' }
    case 'failed': return { label: t('Failed'), tone: 'error' }
  }
}

function managerSummary(ctx: Context): string {
  const views = ctx.get('mcpManager')?.list()
  if (views === undefined) return 'Configure'
  if (views.length === 0) return 'None configured'
  const connected = views.filter(view => view.status.state === 'connected').length
  return connected > 0 ? `${connected}/${views.length} connected` : `${views.length} configured`
}

export function mcpSettingsEntry(ctx: Context, sections?: readonly SettingsDescriptor[]): PluginSettingsEntry[] {
  const views = ctx.get('mcpManager')?.list()
  const managerSection = sections === undefined
    ? describeManager(ctx)
    : sections.find(section => section.ns === MCP_MANAGER_NS)
  if (views === undefined && managerSection === undefined) return []
  const writable = ctx.get('settings')?.writable === true
  const summaryTone = views === undefined ? 'muted' : views.length === 0 ? 'muted'
    : views.some(view => view.status.state === 'connected') ? 'success' : 'warning'
  return [{
    id: MCP_SETTINGS_ID,
    label: 'MCP servers',
    section: 'integrations',
    subgroup: 'MCP',
    fields: [],
    resettable: true,
    behavior: writable ? 'Profile · Saves immediately · Live' : 'Profile · Read only',
    summary: managerSummary(ctx),
    summaryTone,
    keywords: ['mcp', 'servers', 'stdio', 'streamable-http', 'tools'],
    description: 'Add, enable, probe, restart, or remove live MCP servers. Static mcp.json servers continue to mount alongside them.',
  }]
}

/** Interactive wizard to add a stdio or streamable-http MCP server to `mcp-manager`. */
export async function promptAddMcpServer(
  ctx: Context,
  tui: McpPromptSurface,
  signal: AbortSignal,
): Promise<string | null> {
  const language = resolveUiLanguage(ctx.get('tui')?.prefs?.().uiLanguage)
  const t: TranslateFn = (source, values) => uiText(language, source, values)
  const settings = ctx.get('settings')
  if (settings === undefined || !settings.writable) {
    tui.notice?.(t('This profile is read-only.'), { level: 'error' })
    return null
  }
  const section = describeManager(ctx)
  if (section === undefined) {
    tui.notice?.(t('MCP manager configuration is unavailable in this host.'), { level: 'error' })
    return null
  }
  const readField = async <T>(
    request: Parameters<typeof askPrompt>[0],
    parse: (raw: string) => T,
    optional = false,
  ): Promise<T | null> => {
    let initialInput: string | undefined
    let detail = request.detail ?? ''
    while (!signal.aborted) {
      const input = await tui.prompt({ ...askPrompt({
        ...request, detail, signal, ...(initialInput === undefined ? {} : { initialInput }),
      }), ...(optional ? { skippable: true } : {}) })
      if (input === null || signal.aborted) return null
      initialInput = input
      try { return parse(input) }
      catch (error) { detail = [request.detail, t(error instanceof Error ? error.message : String(error))].filter(Boolean).join('\n') }
    }
    return null
  }
  const name = await readField({
    title: t('Add MCP server'),
    question: t('Server name'),
    detail: t('Use 1–32 letters, digits, hyphens, or underscores (for example: docs). Tools register as mcp__<name>__<tool>.'),
  }, raw => {
    const candidate = raw.trim()
    if (!SERVER_NAME_PATTERN.test(candidate)) throw new Error(t('Server name must match [A-Za-z0-9_-]{1,32}.'))
    const existing = ctx.get('mcpManager')?.list().some(view => view.name === candidate && view.configured)
      || Object.hasOwn(configuredServerMap(section.value), candidate)
    if (existing) throw new Error(t('Server "{name}" already exists.', { name: candidate }))
    return candidate
  })
  if (name === null) return null

  const transport = await tui.prompt(choosePrompt({
    title: t('Add MCP server'),
    question: t('Choose transport for {name}', { name }),
    options: [
      { label: t('Local process (stdio)'), value: 'stdio', preview: t('Spawn a local command over stdin/stdout.') },
      { label: t('Remote endpoint (Streamable HTTP)'), value: 'streamable-http', preview: t('Connect to an HTTP/SSE MCP endpoint.') },
    ],
    signal,
  }))
  if (transport === null || signal.aborted) return null

  let entry: Record<string, unknown>
  if (transport === 'stdio') {
    const command = await readField({
      title: name,
      question: t('Executable command'),
      detail: t('Executable started without a shell (for example: npx, uvx, or node).'),
    }, raw => {
      const value = raw.trim()
      assertTemplateSyntax(value, `servers.${name}.command`)
      return value
    })
    if (!command) return null

    const args = await readField({
      title: name,
      question: t('Arguments (optional)'),
      detail: t('Space-separated arguments or a JSON array (for example: -y @modelcontextprotocol/server-memory).'),
    }, raw => {
      const values = parseMcpArgs(raw)
      values.forEach((arg, index) => assertTemplateSyntax(arg, `servers.${name}.args[${index}]`))
      return values
    }, true)
    if (args === null) return null

    const env = await readField({
      title: name,
      question: t('Environment variables (optional)'),
      detail: t('Enter KEY=VALUE pairs (separated by ";" or newlines). Use ${credential:NAME} to reference stored secrets.'),
    }, raw => {
      const values = parseMcpKeyValues(raw, 'env')
      for (const [key, value] of Object.entries(values)) assertTemplateSyntax(value, `servers.${name}.env.${key}`)
      return values
    }, true)
    if (env === null) return null

    entry = {
      transport: 'stdio',
      command,
      ...(args.length > 0 ? { args } : {}),
      ...(Object.keys(env).length > 0 ? { env } : {}),
      enabled: true,
    }
  } else {
    const url = await readField({
      title: name,
      question: t('MCP endpoint URL'),
      detail: t('HTTP or HTTPS Streamable HTTP endpoint (for example: https://example.com/mcp).'),
    }, raw => {
      const value = raw.trim()
      assertTemplateSyntax(value, `servers.${name}.url`)
      return value
    })
    if (!url) return null

    const headers = await readField({
      title: name,
      question: t('Request headers (optional)'),
      detail: t('Enter Header=Value pairs (separated by ";" or newlines). Use ${credential:NAME} to reference stored secrets.'),
    }, raw => {
      const values = parseMcpKeyValues(raw, 'headers')
      for (const [key, value] of Object.entries(values)) assertTemplateSyntax(value, `servers.${name}.headers.${key}`)
      return values
    }, true)
    if (headers === null) return null

    entry = {
      transport: 'streamable-http',
      url,
      ...(Object.keys(headers).length > 0 ? { headers } : {}),
      enabled: true,
    }
  }

  const latest = describeManager(ctx)
  if (latest === undefined) throw new Error(t('MCP manager configuration is no longer available.'))
  await settings.mutate(MCP_MANAGER_NS, [{ op: 'set', path: ['servers', name], value: entry }], latest.revision)
  tui.notice?.(t('MCP server "{name}" saved.', { name }), { transient: true })
  return name
}

const OAUTH_ACTIVE_PHASES = new Set<McpOAuthAttemptView['phase']>(['starting', 'waiting-browser', 'exchanging', 'committing'])

function mcpAuthorizationOutcome(
  name: string,
  attempt: McpOAuthAttemptView | undefined,
  t: TranslateFn,
): string | undefined {
  if (attempt === undefined) return undefined
  if (attempt.phase === 'authorized') return t('Authorized MCP server "{name}".', { name })
  if (attempt.phase === 'cancelled') return t('Authorization cancelled.')
  if (attempt.phase === 'failed') {
    return t('Authorization failed: {message}', { message: attempt.lastError ?? t('unknown error') })
  }
  return undefined
}

async function cancelMcpAuthorization(
  manager: Context['mcpManager'],
  name: string,
  attemptId: McpOAuthAttemptView['id'],
  t: TranslateFn,
): Promise<string> {
  if (typeof manager.cancelAuthorization !== 'function') {
    return t('Authorization cancelled.')
  }
  try {
    await manager.cancelAuthorization(name, attemptId)
  } catch (error) {
    return t('Failed to cancel authorization: {message}', {
      message: error instanceof Error ? error.message : String(error),
    })
  }
  const view = manager.list().find(item => item.name === name)
  const latest = view?.authorization
  if (latest !== undefined && latest.id === attemptId) {
    return mcpAuthorizationOutcome(name, latest, t) ?? t('Authorization cancelled.')
  }
  return view?.status.state === 'connected'
    ? t('Authorized MCP server "{name}".', { name })
    : t('Authorization cancelled.')
}

async function pollMcpAttempt(
  manager: Context['mcpManager'],
  name: string,
  signal: AbortSignal,
  onSnapshot: (view: McpManagedServerView | undefined) => boolean,
): Promise<void> {
  while (!signal.aborted) {
    await new Promise<void>((resolve) => {
      const timer = setTimeout(() => { signal.removeEventListener('abort', onAbort); resolve() }, 250)
      const onAbort = () => { clearTimeout(timer); resolve() }
      signal.addEventListener('abort', onAbort, { once: true })
    })
    if (signal.aborted) return
    if (onSnapshot(manager.list().find(item => item.name === name))) return
  }
}

function observeMcpAttempt(
  manager: Context['mcpManager'],
  name: string,
  signal: AbortSignal,
  onSnapshot: (view: McpManagedServerView | undefined) => boolean,
): void {
  if (onSnapshot(manager.list().find(item => item.name === name))) return
  if (typeof manager.watch === 'function') {
    void (async () => {
      try {
        for await (const views of manager.watch(signal)) {
          if (signal.aborted) return
          if (onSnapshot(views.find(item => item.name === name))) return
        }
      } catch {
        // Fall through to list() polling so a broken or early-ending watch
        // stream never leaves the authorization prompt stuck.
      }
      if (!signal.aborted) {
        if (onSnapshot(manager.list().find(item => item.name === name))) return
        await pollMcpAttempt(manager, name, signal, onSnapshot)
      }
    })()
    return
  }
  void pollMcpAttempt(manager, name, signal, onSnapshot)
}

async function authorizeMcpServer(
  tui: McpPromptSurface,
  manager: Context['mcpManager'],
  name: string,
  signal: AbortSignal,
  t: TranslateFn,
  openBrowser: boolean,
): Promise<string> {
  const initial = await manager.startAuthorization(name)
  if (signal.aborted) {
    return cancelMcpAuthorization(manager, name, initial.id, t)
  }
  const immediate = mcpAuthorizationOutcome(name, initial, t)
  if (immediate !== undefined) return immediate

  let attempt: McpOAuthAttemptView = initial
  let url = attempt.authorizationUrl

  if (url === undefined) {
    const discovery = new AbortController()
    const discoverySignal = AbortSignal.any([signal, discovery.signal])
    let discoveryOutcome: string | undefined
    const inspectDiscovery = (view: McpManagedServerView | undefined): boolean => {
      const next = view?.authorization
      if (next === undefined || next.id !== attempt.id) {
        discoveryOutcome = view?.status.state === 'connected'
          ? t('Authorized MCP server "{name}".', { name })
          : t('Authorization cancelled.')
        discovery.abort()
        return true
      }
      attempt = next
      const settled = mcpAuthorizationOutcome(name, attempt, t)
      if (settled !== undefined) {
        discoveryOutcome = settled
        discovery.abort()
        return true
      }
      if (attempt.authorizationUrl !== undefined) {
        url = attempt.authorizationUrl
        discovery.abort()
        return true
      }
      return false
    }

    observeMcpAttempt(manager, name, discoverySignal, inspectDiscovery)
    if (!discoverySignal.aborted) {
      try {
        await tui.prompt({
          title: name,
          question: t('Discovering OAuth authorization server...'),
          detail: t('Waiting for the MCP server to return a browser authorization URL.'),
          options: [
            { label: t('Cancel'), value: 'cancel', description: t('Withdraw the in-progress browser authorization attempt.') },
          ],
          initialValue: 'cancel',
          allowCustom: false,
          notify: false,
          signal: discoverySignal,
        })
      } finally {
        discovery.abort()
      }
    }

    if (discoveryOutcome !== undefined && !signal.aborted) return discoveryOutcome
    if (url === undefined || signal.aborted) {
      return cancelMcpAuthorization(manager, name, attempt.id, t)
    }
  }

  if (openBrowser) openExternal(url)
  const browser = new AbortController()
  const browserSignal = AbortSignal.any([signal, browser.signal])
  let settledOutcome: string | undefined
  const inspectAttempt = (view: McpManagedServerView | undefined, controller: AbortController): boolean => {
    const next = view?.authorization
    if (next === undefined || next.id !== attempt.id) {
      settledOutcome = view?.status.state === 'connected'
        ? t('Authorized MCP server "{name}".', { name })
        : t('Authorization cancelled.')
      controller.abort()
      return true
    }
    attempt = next
    const outcome = mcpAuthorizationOutcome(name, next, t)
    if (outcome !== undefined) {
      settledOutcome = outcome
      controller.abort()
      return true
    }
    return false
  }

  observeMcpAttempt(manager, name, browserSignal, view => inspectAttempt(view, browser))

  let answer: string | null = null
  if (!browserSignal.aborted) {
    try {
      answer = await tui.prompt({
        title: name,
        question: t('Complete authorization in your browser, then return here.'),
        detail: url,
        options: [
          { label: t('I completed authorization'), value: 'done' },
          { label: t('Cancel'), value: 'cancel', description: t('Withdraw the in-progress browser authorization attempt.') },
        ],
        initialValue: 'done',
        allowCustom: false,
        notify: false,
        signal: browserSignal,
      })
    } finally {
      browser.abort()
    }
  }

  if (settledOutcome !== undefined && !signal.aborted) return settledOutcome
  if (answer !== 'done' || signal.aborted) {
    return cancelMcpAuthorization(manager, name, attempt.id, t)
  }

  const settle = new AbortController()
  const settleSignal = AbortSignal.any([signal, settle.signal])
  observeMcpAttempt(manager, name, settleSignal, view => inspectAttempt(view, settle))
  if (!settleSignal.aborted) {
    try {
      await tui.prompt({
        title: name,
        question: t('Waiting for OAuth completion...'),
        detail: url,
        options: [
          { label: t('Cancel'), value: 'cancel', description: t('Withdraw the in-progress browser authorization attempt.') },
        ],
        initialValue: 'cancel',
        allowCustom: false,
        notify: false,
        signal: settleSignal,
      })
    } finally {
      settle.abort()
    }
  }

  if (settledOutcome !== undefined && !signal.aborted) return settledOutcome
  return cancelMcpAuthorization(manager, name, attempt.id, t)
}

/** Manage one runtime MCP server: inspect status, enable/disable, probe, restart, OAuth, or remove. */
export async function manageMcpServer(
  ctx: Context,
  tui: McpPromptSurface,
  name: string,
  signal: AbortSignal,
  extraDetail?: () => string,
  optionsConfig: { openBrowser?: boolean } = {},
): Promise<void> {
  const language = resolveUiLanguage(ctx.get('tui')?.prefs?.().uiLanguage)
  const t: TranslateFn = (source, values) => uiText(language, source, values)
  let diagnostic = ''
  let initialValue: string | undefined

  while (!signal.aborted) {
    const manager = ctx.get('mcpManager')
    const section = describeManager(ctx)
    const configured = configuredServerMap(section?.value)
    const baseServers = configuredServerMap(section?.base)
    const userServers = configuredServerMap(section?.user)
    const entry = configured[name]
    const hasConfig = entry !== undefined
    const hasOverride = Object.hasOwn(userServers, name)
    const hasInherited = Object.hasOwn(baseServers, name)
    const view: McpManagedServerView | undefined = manager?.list().find(item => item.name === name)

    if (view === undefined && !hasConfig) return

    const origin = hasConfig
      ? (hasOverride ? t('Profile override') : t('Inherited'))
      : view?.configured
        ? t('Registered by plugin')
        : t('Removed (cleanup pending)')
    const enabled = entry?.enabled ?? (view?.status.state !== 'disabled')
    const writable = ctx.get('settings')?.writable === true && section !== undefined
    const authAttempt = view?.authorization
    const authRunning = authAttempt !== undefined && OAUTH_ACTIVE_PHASES.has(authAttempt.phase)
    const hasOAuth = entry?.oauth !== undefined || authAttempt !== undefined || view?.status.state === 'waiting-authorization'
    const summary: PromptSummaryRow[] = [
      { label: t('Status'), value: `${formatMcpStatus(view?.status, t)} · ${origin}`, tone: statusTone(view?.status) },
      ...(authAttempt === undefined ? [] : [{
        label: t('Authorization'),
        value: `${t(authAttempt.phase)}${authAttempt.lastError ? ` · ${authAttempt.lastError}` : ''}`,
        tone: authAttempt.phase === 'authorized' ? 'success' as const
          : authAttempt.phase === 'failed' ? 'error' as const
            : authAttempt.phase === 'cancelled' ? 'muted' as const : 'warning' as const,
      }]),
      ...(authAttempt?.authorizationUrl ? [{ label: 'URL', value: authAttempt.authorizationUrl }] : []),
      ...entrySummaryRows(entry, t),
    ]
    const detail = [
      diagnostic,
      extraDetail?.() ?? '',
    ].filter(Boolean).join('\n\n')

    const authGroup = t('Authorization')
    const serverGroup = t('Server')
    const options: NonNullable<TuiPrompt['options']> = [
      ...(hasOAuth && manager !== undefined && authRunning && typeof manager.cancelAuthorization === 'function' ? [{
        label: t('Cancel authorization'),
        value: 'cancel-auth',
        group: authGroup,
        preview: t('Withdraw the in-progress browser authorization attempt.'),
      }] : []),
      ...(hasOAuth && manager !== undefined && !authRunning && typeof manager.startAuthorization === 'function' ? [{
        label: t(view?.status.state === 'waiting-authorization' ? 'Authorize in browser' : 'Re-authorize in browser'),
        value: 'authorize',
        group: authGroup,
        preview: t('Start browser OAuth authorization for this MCP server.'),
      }] : []),
      ...(hasOAuth && manager !== undefined && !authRunning && view?.status.state !== 'waiting-authorization' && typeof manager.signOut === 'function' ? [{
        label: t('Sign out'),
        value: 'sign-out',
        group: authGroup,
        preview: t('Remove the stored OAuth grant for this MCP server.'),
        tone: 'danger' as const,
      }] : []),
      ...(hasConfig && writable ? [{
        label: t(enabled ? 'Disable server' : 'Enable server'),
        value: 'toggle',
        group: serverGroup,
        preview: t(enabled ? 'Disable this server in the profile without removing its configuration.' : 'Enable this server in the profile.'),
        submitLabel: t(enabled ? 'Disable' : 'Enable'),
      }] : []),
      ...(manager !== undefined && (view?.configured ?? hasConfig) ? [
        { label: t('Probe connection'), value: 'probe', group: serverGroup, preview: t('Connect once, list tools, and close without touching the live instance.') },
        { label: t('Restart server'), value: 'restart', group: serverGroup, preview: t('Reconnect from scratch with a fresh retry budget.') },
      ] : []),
      { label: t('Refresh'), value: 'refresh', group: serverGroup, preview: t('Re-read the server status and configuration.') },
      ...(hasOverride && writable ? [{
        label: t(hasInherited ? 'Restore inherited configuration' : 'Remove server'),
        value: 'unset',
        group: serverGroup,
        preview: hasInherited
          ? t('Removes your profile override for "{name}" and restores the inherited server definition.', { name })
          : t('Removes "{name}" from your profile and unmounts its tools.', { name }),
        tone: 'danger' as const,
        submitLabel: t(hasInherited ? 'Restore' : 'Remove'),
      }] : []),
      { label: t('Back'), value: 'back', tone: 'muted' },
    ]

    const action = await tui.prompt({
      title: name,
      question: t('Manage MCP server'),
      summary,
      detail,
      options,
      dismissLabel: t('Back'),
      allowCustom: false,
      notify: false,
      ...(initialValue === undefined ? {} : { initialValue }),
      signal,
    })
    if (action === null || action === 'back' || signal.aborted) return
    initialValue = action
    if (action === 'refresh') { diagnostic = ''; continue }

    try {
      if (action === 'authorize' && manager !== undefined) {
        diagnostic = await authorizeMcpServer(tui, manager, name, signal, t, optionsConfig.openBrowser !== false)
      } else if (action === 'cancel-auth' && manager !== undefined && authAttempt !== undefined) {
        diagnostic = await cancelMcpAuthorization(manager, name, authAttempt.id, t)
      } else if (action === 'sign-out' && manager !== undefined) {
        const confirmed = await confirmPrompt(tui.prompt, {
          title: name,
          question: `${t('Sign out')}?`,
          detail: t('Removes the stored OAuth grant for "{name}".', { name }),
          acceptLabel: t('Sign out'),
          cancelLabel: t('Cancel'),
          signal,
        })
        if (!confirmed || signal.aborted) continue
        await manager.signOut(name)
        diagnostic = t('Signed out of MCP server "{name}".', { name })
      } else if (action === 'toggle') {
        const current = describeManager(ctx)
        if (current === undefined) throw new Error(t('MCP manager configuration is unavailable.'))
        const latestEnabled = configuredServerMap(current.value)[name]?.enabled ?? true
        await ctx.settings.update(MCP_MANAGER_NS, { servers: { [name]: { enabled: !latestEnabled } } }, current.revision)
        diagnostic = t(!latestEnabled ? 'Server enabled.' : 'Server disabled.')
      } else if (action === 'probe' && manager !== undefined) {
        const result = await manager.probe(name, { signal })
        diagnostic = formatMcpProbeResult(name, result, t)
      } else if (action === 'restart' && manager !== undefined) {
        await manager.restart(name)
        diagnostic = t('Server restarted.')
      } else if (action === 'unset') {
        const confirmLabel = hasInherited ? t('Restore inherited configuration') : t('Remove server')
        const confirmed = await confirmPrompt(tui.prompt, {
          title: name,
          question: `${confirmLabel}?`,
          detail: hasInherited
            ? t('Removes your profile override for "{name}" and restores the inherited server definition.', { name })
            : t('Removes "{name}" from your profile and unmounts its tools.', { name }),
          acceptLabel: confirmLabel,
          cancelLabel: t('Cancel'),
          signal,
        })
        if (!confirmed || signal.aborted) continue
        const current = describeManager(ctx)
        if (current === undefined) throw new Error(t('MCP manager configuration is unavailable.'))
        await ctx.settings.mutate(MCP_MANAGER_NS, [{ op: 'unset', path: ['servers', name] }], current.revision)
        tui.notice?.(t(hasInherited ? 'Restored inherited configuration for "{name}".' : 'Removed MCP server "{name}".', { name }), { transient: true })
        if (!hasInherited) return
        diagnostic = ''
      }
    } catch (error) {
      if (signal.aborted) return
      diagnostic = error instanceof Error ? error.message : String(error)
    }
  }
}

/** Settings → Integrations → MCP servers page with live watch updates. */
export async function openMcpSettings(ctx: Context, signal: AbortSignal, resetOnly = false): Promise<void> {
  const manager = ctx.get('mcpManager')
  if (manager === undefined && describeManager(ctx) === undefined) return
  const lifetime = new AbortController()
  const live = AbortSignal.any([signal, lifetime.signal])
  const language = resolveUiLanguage(ctx.tui.prefs?.().uiLanguage)
  const t: TranslateFn = (source, values) => uiText(language, source, values)
  let views: McpManagedServerView[] = manager?.list() ?? []
  let diagnostic = ''

  if (manager !== undefined) {
    void (async () => {
      try {
        for await (const next of manager.watch(live)) {
          if (live.aborted) break
          views = next
        }
      } catch {
        /* Surface reads fall back to direct list() calls. */
      }
    })()
  }

  const readRows = () => {
    views = manager?.list() ?? views
    const section = describeManager(ctx)
    const configured = configuredServerMap(section?.value)
    const userServers = configuredServerMap(section?.user)
    const names = [...new Set([...views.map(view => view.name), ...Object.keys(configured)])]
    return { section, configured, userServers, names }
  }

  const details = (): string => {
    const { names } = readRows()
    return [
      diagnostic,
      names.length === 0
        ? t('No runtime MCP servers are configured. Static servers in `.dsh/mcp.json` or `$OMDSH_HOME/mcp.json` remain active alongside this list.')
        : t('Runtime MCP servers reconcile live without restarting omdsh.'),
    ].filter(Boolean).join('\n\n')
  }

  const options = (): NonNullable<TuiPrompt['options']> => {
    const { userServers, names } = readRows()
    const writable = ctx.get('settings')?.writable === true
    const visible = resetOnly ? names.filter(name => Object.hasOwn(userServers, name)) : names
    return [
      ...visible.map(name => {
        const view = views.find(item => item.name === name)
        return {
          label: name,
          value: `server:${name}`,
          group: t('Servers'),
          badge: statusBadge(view?.status, t),
          preview: formatMcpStatus(view?.status, t),
        }
      }),
      ...(!resetOnly && writable ? [{ label: t('Add server…'), value: 'add', group: t('Manage'), preview: t('Configure a stdio or Streamable HTTP server.') }] : []),
      { label: t('Refresh'), value: 'refresh', group: t('Manage'), preview: t('Re-read live server status and configuration.') },
      { label: t('Back'), value: 'back', tone: 'muted' },
    ]
  }

  try {
    while (!live.aborted) {
      const action = await ctx.tui.prompt({
        title: t('MCP servers'),
        question: t(resetOnly ? 'Choose a server override to restore' : 'Manage live MCP servers'),
        detail: details(),
        refreshDocument: details,
        options: options(),
        refreshOptions: options,
        dismissLabel: t('Back'),
        filterable: true,
        allowCustom: false,
        notify: false,
        signal: live,
      })
      if (action === null || action === 'back' || live.aborted) return
      if (action === 'refresh') { diagnostic = ''; continue }
      if (action === 'add') {
        try {
          diagnostic = ''
          await promptAddMcpServer(ctx, ctx.tui, live)
        } catch (error) {
          if (!live.aborted) diagnostic = error instanceof Error ? error.message : String(error)
        }
        continue
      }
      if (action.startsWith('server:')) {
        await manageMcpServer(ctx, ctx.tui, action.slice(7), live)
      }
    }
  } finally {
    lifetime.abort()
  }
}
