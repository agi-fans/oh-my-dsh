/**
 * Generic terminal multiplexer location context for tmux, Herdr, and Zellij.
 * Injects changed location/layout metadata on the first step of a turn,
 * verified conservatively for the actual pane; query failures leave the turn running.
 */

import type { Context, LoggerService } from '@deepseek-ai/cordis'
import z from '@deepseek-ai/schemastery'
import { z as zod } from 'zod'
import type { PreStepDecision } from '@deepseek-ai/dsh-agent'
import type {} from '@deepseek-ai/dsh-session-projection'
import type { ShellExecutor, ShellRunResult } from '@deepseek-ai/dsh-shell'
import { createUserMessage } from '@deepseek-ai/dsh-llm'
import type { ContextFormed } from '@deepseek-ai/dsh-llm'

declare module '@deepseek-ai/dsh-llm/types' {
  interface MessageSourceMap {
    /** Multiplexer location attribution; readers preserve the content without this producer. */
    'multiplexer-context': { kind: 'multiplexer-context' } & ContextFormed
  }
}

export const name = 'multiplexer-context'
export const inject = ['agents', 'sessionProjections']

export interface Config {
  /** Minimum milliseconds between durable injections in one session. Omit or set to 0 to inject on every eligible change. */
  refreshIntervalMs?: number
}

export const Config: z<Config> = z.object({
  refreshIntervalMs: z.number(),
})

const FIELD_SEP = '\\t'
const TMUX_FIELDS = [
  '#{session_name}',
  '#{window_index}',
  '#{window_name}',
  '#{pane_index}',
  '#{pane_id}',
  '#{window_active}',
  '#{pane_active}',
  '#{window_layout}',
] as const
const READING_PREFIX = 'multiplexer location (turn '
const HERDR_APP_LS_MARKER = '@@OMDSH_HERDR_APP_LS@@'
const HERDR_APP_STATUS_MARKER = '@@OMDSH_HERDR_APP_STATUS@@'
const QUERY_TIMEOUT_MS = 3000
const MAX_ENV_VALUE_CHARS = 512

function warn(logger: Pick<LoggerService, 'warn'> | undefined, message: string): void {
  logger?.warn(message)
}

function record(value: unknown): Record<string, unknown> | undefined {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    ? value as Record<string, unknown> : undefined
}

function stringValue(value: unknown): string | undefined {
  return typeof value === 'string' && value !== '' ? value : undefined
}

/** Accept only a bounded single-line target value, and never a command option. */
function safeEnvValue(env: NodeJS.ProcessEnv, key: string): string | undefined {
  const raw = env[key]
  if (typeof raw !== 'string') return undefined
  const value = raw.trim()
  if (value === '' || value.length > MAX_ENV_VALUE_CHARS || value.startsWith('-')) return undefined
  return /[\u0000-\u001f\u007f]/u.test(value) ? undefined : value
}

function numberValue(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isFinite(value) ? value : undefined
}

function rectText(value: unknown): string {
  const rect = record(value)
  if (rect === undefined) return '?'
  const x = numberValue(rect.x), y = numberValue(rect.y)
  const width = numberValue(rect.width), height = numberValue(rect.height)
  return x === undefined || y === undefined || width === undefined || height === undefined
    ? '?' : x + ',' + y + ' ' + width + 'x' + height
}

/** Whether the environment claims a supported multiplexer pane on POSIX. */
export function hasMultiplexerEnvironment(
  env: NodeJS.ProcessEnv = process.env,
  platform: NodeJS.Platform = process.platform,
): boolean {
  if (platform === 'win32') return false
  if (safeEnvValue(env, 'TMUX_PANE') !== undefined) return true
  if (safeEnvValue(env, 'HC_TERMINAL_ID') !== undefined) return true
  if (env.HERDR_ENV === '1' && safeEnvValue(env, 'HERDR_PANE_ID') !== undefined) return true
  return safeEnvValue(env, 'ZELLIJ_PANE_ID') !== undefined
}

/** Parse one tmux display-message reading into its stable state block. */
export function parseTmuxLocation(stdout: string): string | undefined {
  const line = stdout.split('\n', 1)[0] ?? ''
  const parts = line.split(FIELD_SEP)
  if (parts.length !== TMUX_FIELDS.length) return undefined
  const [sessionName, windowIndex, windowName, paneIndex, paneId, windowActive, paneActive, windowLayout] = parts as [
    string, string, string, string, string, string, string, string,
  ]
  if (paneId === '') return undefined
  return 'terminal multiplexer: tmux\n'
    + 'session ' + sessionName + ', window ' + windowIndex + ' ' + JSON.stringify(windowName)
    + ', pane ' + paneIndex + ' ' + paneId + '\n'
    + 'window active=' + windowActive + ', pane active=' + paneActive + ', layout ' + windowLayout
}

/** Parse one Herdr pane.layout CLI response into its stable state block. */
export function parseHerdrLocation(stdout: string, paneId: string): string | undefined {
  const targetPane = stringValue(paneId.trim())
  if (targetPane === undefined) return undefined
  const start = stdout.indexOf('{')
  if (start < 0) return undefined
  let response: unknown
  try { response = JSON.parse(stdout.slice(start)) } catch { return undefined }
  const body = record(response)
  const result = record(body?.result) ?? body
  const layout = record(result?.layout)
  if (layout === undefined) return undefined
  const workspace = stringValue(layout.workspace_id)
  const tab = stringValue(layout.tab_id)
  const focused = stringValue(layout.focused_pane_id)
  const panes = Array.isArray(layout.panes) ? layout.panes.map(record).filter((pane): pane is Record<string, unknown> => pane !== undefined) : []
  if (workspace === undefined || tab === undefined || focused === undefined || panes.length === 0) return undefined
  if (!panes.some(pane => stringValue(pane.pane_id) === targetPane)) return undefined
  const zoomed = layout.zoomed === true
  const splits = Array.isArray(layout.splits) ? layout.splits.map(record).filter((split): split is Record<string, unknown> => split !== undefined) : []
  const lines = [
    'terminal multiplexer: herdr',
    'workspace ' + workspace + ', tab ' + tab + ', pane ' + targetPane + ', focused ' + focused + ', zoomed ' + (zoomed ? 'yes' : 'no'),
  ]
  for (const pane of panes) {
    const id = stringValue(pane.pane_id)
    if (id === undefined) continue
    lines.push('pane ' + id + (pane.focused === true ? ' focused' : '') + ' ' + rectText(pane.rect))
  }
  for (const split of splits) {
    const direction = stringValue(split.direction) ?? '?'
    const ratio = numberValue(split.ratio)
    lines.push('split ' + direction + ' ' + (ratio === undefined ? '?' : ratio.toFixed(2)) + ' ' + rectText(split.rect))
  }
  return lines.join('\n')
}

function parseJsonFrom(text: string): unknown {
  const start = text.search(/[\[{]/u)
  if (start < 0) return undefined
  try { return JSON.parse(text.slice(start)) } catch { return undefined }
}

/**
 * Parse the current Herdr (herdr-core/hc + herdr-app) location response.
 * The authoritative part is \`hc get $HC_TERMINAL_ID --json\`; when the app CLI is
 * available the response also carries its space/tab/pane listing and status.
 */
export function parseHerdrHcLocation(stdout: string, terminalId: string): string | undefined {
  const lsMarker = stdout.indexOf(HERDR_APP_LS_MARKER)
  const statusMarker = stdout.indexOf(HERDR_APP_STATUS_MARKER)
  const getEnd = [lsMarker, statusMarker].filter(index => index >= 0).reduce((min, index) => Math.min(min, index), stdout.length)
  const info = record(parseJsonFrom(stdout.slice(0, getEnd)))
  if (info === undefined) return undefined
  const address = stringValue(info.address)
  if (address === undefined || address !== terminalId.trim()) return undefined
  const labels = record(info.labels)
  const spaceId = stringValue(labels?.['herdr.space'])
  const tabId = stringValue(labels?.['herdr.tab'])
  const where = stringValue(labels?.where)
  const ls = lsMarker >= 0
    ? record(parseJsonFrom(stdout.slice(lsMarker + HERDR_APP_LS_MARKER.length, statusMarker > lsMarker ? statusMarker : undefined)))
    : undefined
  const status = statusMarker >= 0
    ? record(parseJsonFrom(stdout.slice(statusMarker + HERDR_APP_STATUS_MARKER.length)))
    : undefined
  const focusedPane = stringValue(status?.focused_pane)
  const spaces = Array.isArray(ls?.spaces) ? ls.spaces.map(record).filter((space): space is Record<string, unknown> => space !== undefined) : []
  let matchedSpace: Record<string, unknown> | undefined
  let matchedTab: Record<string, unknown> | undefined
  let matchedPane: Record<string, unknown> | undefined
  for (const space of spaces) {
    const tabs = Array.isArray(space.tabs) ? space.tabs.map(record).filter((tab): tab is Record<string, unknown> => tab !== undefined) : []
    for (const tab of tabs) {
      const terminals = Array.isArray(tab.terminals)
        ? tab.terminals.map(record).filter((terminal): terminal is Record<string, unknown> => terminal !== undefined) : []
      const target = terminals.find(terminal => stringValue(terminal.terminal) === address)
      if (target === undefined) continue
      matchedSpace = space
      matchedTab = tab
      matchedPane = target
      break
    }
    if (matchedPane !== undefined) break
  }
  const lines = ['terminal multiplexer: herdr']
  if (matchedSpace !== undefined && matchedTab !== undefined && matchedPane !== undefined) {
    const spaceName = stringValue(matchedSpace.name) ?? spaceId ?? '?'
    const folder = stringValue(matchedSpace.folder)
    lines.push('space ' + spaceName + (matchedSpace.id !== undefined ? ' (' + String(matchedSpace.id) + ')' : '')
      + (folder === undefined ? '' : ', folder ' + folder)
      + ', active=' + (matchedSpace.active === true ? 'yes' : 'no'))
    const tabName = stringValue(matchedTab.name) ?? tabId ?? '?'
    lines.push('tab ' + tabName + (matchedTab.id !== undefined ? ' (' + String(matchedTab.id) + ')' : '')
      + ', active=' + (matchedTab.active === true ? 'yes' : 'no'))
    const pane = stringValue(matchedPane.pane) ?? '?'
    lines.push('pane ' + pane + ', terminal ' + address
      + (focusedPane === undefined ? '' : ', focused=' + (focusedPane === pane ? 'yes' : 'no')))
    const terminals = Array.isArray(matchedTab.terminals)
      ? matchedTab.terminals.map(record).filter((terminal): terminal is Record<string, unknown> => terminal !== undefined) : []
    for (const terminal of terminals) {
      const siblingPane = stringValue(terminal.pane) ?? '?'
      const siblingTerminal = stringValue(terminal.terminal) ?? '?'
      if (siblingTerminal === address) continue
      lines.push('pane ' + siblingPane + ' terminal ' + siblingTerminal
        + (focusedPane === siblingPane ? ' focused' : ''))
    }
  } else {
    lines.push('terminal ' + address
      + (where === undefined ? '' : ', where ' + JSON.stringify(where))
      + (spaceId === undefined ? '' : ', space ' + spaceId)
      + (tabId === undefined ? '' : ', tab ' + tabId))
  }
  const details: string[] = []
  if (typeof info.cols === 'number' && typeof info.rows === 'number') details.push('size ' + info.cols + 'x' + info.rows)
  const cwd = stringValue(info.cwd)
  if (cwd !== undefined) details.push('cwd ' + cwd)
  if (details.length > 0) lines.push(details.join(', '))
  return lines.join('\n')
}

function zellijPaneLabel(paneId: string): string {
  const raw = paneId.trim()
  return /^\d+$/.test(raw) ? 'terminal_' + raw : raw
}

/** Parse Zellij list-panes JSON around the calling pane into its stable state block. */
export function parseZellijLocation(stdout: string, paneId: string, sessionName?: string): string | undefined {
  const start = stdout.indexOf('[')
  if (start < 0) return undefined
  let parsed: unknown
  try { parsed = JSON.parse(stdout.slice(start)) } catch { return undefined }
  if (!Array.isArray(parsed)) return undefined
  const panes = parsed.map(record).filter((pane): pane is Record<string, unknown> => pane !== undefined)
  const rawId = paneId.trim()
  const numeric = /^terminal_(\d+)$/.exec(rawId)?.[1] ?? (/^\d+$/.test(rawId) ? rawId : undefined)
  const current = panes.find(pane => pane.is_plugin !== true && (
    String(pane.id) === rawId
    || (numeric !== undefined && String(pane.id) === numeric)
    || 'terminal_' + String(pane.id) === rawId
  ))
  if (current === undefined) return undefined
  const currentId = 'terminal_' + String(current.id)
  const tabId = current.tab_id
  const tabName = stringValue(current.tab_name)
  const sameTab = panes.filter(pane => pane.is_plugin !== true && (tabId === undefined || pane.tab_id === tabId))
  if (sameTab.length === 0) return undefined
  const flags = (pane: Record<string, unknown>): string => {
    const parts: string[] = []
    if (pane.is_focused === true) parts.push('focused')
    if (pane.is_floating === true) parts.push('floating')
    if (pane.is_fullscreen === true) parts.push('fullscreen')
    return parts.length === 0 ? '' : ' ' + parts.join(' ')
  }
  const lines = [
    'terminal multiplexer: zellij',
    'session ' + (sessionName === undefined || sessionName === '' ? 'unknown' : sessionName)
      + ', tab ' + String(tabId ?? '?') + (tabName === undefined ? '' : ' ' + JSON.stringify(tabName))
      + ', pane ' + currentId + ', focused=' + (current.is_focused === true ? 'yes' : 'no')
      + ', floating=' + (current.is_floating === true ? 'yes' : 'no')
      + ', fullscreen=' + (current.is_fullscreen === true ? 'yes' : 'no'),
  ]
  for (const pane of sameTab) {
    lines.push('pane ' + zellijPaneLabel(String(pane.id))
      + ' ' + (numberValue(pane.pane_x) ?? '?') + ',' + (numberValue(pane.pane_y) ?? '?')
      + ' ' + (numberValue(pane.pane_columns) ?? '?') + 'x' + (numberValue(pane.pane_rows) ?? '?')
      + flags(pane))
  }
  return lines.join('\n')
}

function tmuxCommand(processId: number): string {
  return [
    '[ -n "$TMUX_PANE" ] || exit 1',
    "self_tty=$(ps -o tty= -p " + processId + " | tr -d ' ')",
    '[ -n "$self_tty" ] || exit 1',
    'pane_tty=$(tmux display-message -t "$TMUX_PANE" -p \'#{pane_tty}\') || exit 1',
    '[ "$pane_tty" = "/dev/$self_tty" ] || exit 1',
    'exec tmux display-message -t "$TMUX_PANE" -p \'' + TMUX_FIELDS.join(FIELD_SEP) + '\'',
  ].join('\n')
}

function zellijCommand(allowSessionFallback: boolean): string {
  const lines = [
    '[ -n "${ZELLIJ_PANE_ID:-}" ] || exit 1',
    'if zellij action list-panes --json 2>/dev/null; then exit 0; fi',
  ]
  if (allowSessionFallback) {
    lines.push('[ -n "${ZELLIJ_SESSION_NAME:-}" ] || exit 1',
      'exec zellij -s "$ZELLIJ_SESSION_NAME" action list-panes --json')
  } else {
    lines.push('exit 1')
  }
  return lines.join('\n')
}

function herdrCommand(): string {
  return [
    '[ "${HERDR_ENV:-}" = "1" ] || exit 1',
    '[ -n "${HERDR_PANE_ID:-}" ] || exit 1',
    'exec herdr pane layout --current',
  ].join('\n')
}

function herdrHcCommand(): string {
  return [
    '[ -n "' + '${HC_TERMINAL_ID:-}' + '" ] || exit 1',
    'hc get "$HC_TERMINAL_ID" --json || exit 1',
    "printf '\\n" + HERDR_APP_LS_MARKER + "\\n'",
    'if command -v herdr-app >/dev/null 2>&1; then herdr-app ls 2>/dev/null || true; fi',
    "printf '\\n" + HERDR_APP_STATUS_MARKER + "\\n'",
    'if command -v herdr-app >/dev/null 2>&1; then herdr-app status 2>/dev/null || true; fi',
  ].join('\n')
}

async function runQuery(
  bash: ShellExecutor,
  logger: Pick<LoggerService, 'warn'> | undefined,
  command: string,
  signal: AbortSignal,
): Promise<ShellRunResult | undefined> {
  try {
    return await (await bash.execute(bash.resolve({ command, signal, timeoutMs: QUERY_TIMEOUT_MS }))).result()
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : String(error)
    warn(logger, 'multiplexer location query failed: ' + message + '; injecting no location this turn')
    return undefined
  }
}

/**
 * Query the current multiplexer location in provider order (tmux, Herdr, Zellij).
 * Only tmux verifies the process tty against the pane tty; the other providers
 * require the environment's live pane to exist in the provider's own listing.
 * Failure or an unrecognized reading falls through silently.
 */
export async function queryMultiplexerLocation(
  bash: ShellExecutor,
  logger: Pick<LoggerService, 'warn'> | undefined,
  processId: number,
  signal: AbortSignal,
  env: NodeJS.ProcessEnv = process.env,
): Promise<string | undefined> {
  if (process.platform === 'win32') return undefined
  const tmuxPane = safeEnvValue(env, 'TMUX_PANE')
  if (tmuxPane !== undefined && Number.isSafeInteger(processId) && processId > 0) {
    const result = await runQuery(bash, logger, tmuxCommand(processId), signal)
    if (result?.exitCode === 0) {
      const state = parseTmuxLocation(result.stdout.text)
      if (state !== undefined) return state
    }
  }
  const hcTerminalId = safeEnvValue(env, 'HC_TERMINAL_ID')
  if (hcTerminalId !== undefined) {
    const result = await runQuery(bash, logger, herdrHcCommand(), signal)
    if (result?.exitCode === 0) {
      const state = parseHerdrHcLocation(result.stdout.text, hcTerminalId)
      if (state !== undefined) return state
    }
  }
  const legacyHerdrPane = safeEnvValue(env, 'HERDR_PANE_ID')
  if (env.HERDR_ENV === '1' && legacyHerdrPane !== undefined) {
    const result = await runQuery(bash, logger, herdrCommand(), signal)
    if (result?.exitCode === 0) {
      const state = parseHerdrLocation(result.stdout.text, legacyHerdrPane)
      if (state !== undefined) return state
    }
  }
  const zellijPaneId = safeEnvValue(env, 'ZELLIJ_PANE_ID')
  if (zellijPaneId !== undefined) {
    const zellijSessionName = safeEnvValue(env, 'ZELLIJ_SESSION_NAME')
    const result = await runQuery(bash, logger, zellijCommand(zellijSessionName !== undefined), signal)
    if (result?.exitCode === 0) {
      const state = parseZellijLocation(
        result.stdout.text,
        zellijPaneId,
        zellijSessionName,
      )
      if (state !== undefined) return state
    }
  }
  return undefined
}

function validateRefreshInterval(refreshIntervalMs: number | undefined): void {
  if (refreshIntervalMs !== undefined && (
    !Number.isSafeInteger(refreshIntervalMs)
    || refreshIntervalMs < 0
  )) {
    throw new TypeError(
      'multiplexer-context: refreshIntervalMs must be a non-negative safe integer, got ' + String(refreshIntervalMs),
    )
  }
}

const multiplexerContextStateSchema = zod.object({
  state: zod.string(),
  time: zod.number(),
}).nullable()

export interface MultiplexerContextRuntime {
  readonly env?: NodeJS.ProcessEnv
  readonly processId?: number
}

/**
 * Register a prepended pre-step listener for the lifetime of ctx.
 * Steps admitted during activation await the projection registration; a
 * registration failure or owner disposal prevents the request from proceeding.
 */
export async function apply(
  ctx: Context,
  config: Config,
  runtime: MultiplexerContextRuntime = {},
): Promise<void> {
  const refreshIntervalMs = config.refreshIntervalMs
  validateRefreshInterval(refreshIntervalMs)

  const projectionReady = ctx.sessionProjections.register({
    key: 'multiplexerContext',
    stateVersion: 1,
    stateSchema: multiplexerContextStateSchema,
    init: () => null,
    apply: (state, event) => {
      if (event.type !== 'user/message') return state
      const sourceKind = String((event.data.source as { kind?: unknown } | undefined)?.kind)
      if (sourceKind !== name && sourceKind !== 'tmux-context') return state
      const [block] = event.data.content
      if (block?.type !== 'text') return state
      const newline = block.text.indexOf('\n')
      const stableState = newline === -1 ? '' : block.text.slice(newline + 1)
      return { state: stableState, time: event.time }
    },
  })

  ctx.on('agent/pre-step', async (
    { agent, turn, step, signal },
    next,
  ): Promise<PreStepDecision> => {
    const handle = await projectionReady
    ctx.fiber.assertActive()
    const decision = await next()
    if (decision.kind === 'reject' || signal.aborted || step !== 1) return decision
    const bash = ctx.get('shell')
    if (bash === undefined) return decision
    const previous = handle.stateOf(agent.session)
    if (refreshIntervalMs !== undefined && refreshIntervalMs > 0 && previous !== null) {
      const now = Date.now()
      if (now >= previous.time && now - previous.time < refreshIntervalMs) return decision
    }
    const state = await queryMultiplexerLocation(
      bash, ctx.logger, runtime.processId ?? process.pid, signal, runtime.env ?? process.env,
    )
    if (state === undefined) return decision
    if (previous !== null && previous.state === state) return decision
    const text = READING_PREFIX + String(turn) + '):\n' + state
    return {
      ...decision,
      messages: [
        createUserMessage({
          content: [{ type: 'text', text }],
          source: { kind: name, form: 'snapshot', sections: [{ name, text }] },
        }),
        ...decision.messages,
      ],
    }
  }, { prepend: true })
  await projectionReady
}
