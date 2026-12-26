/** Provider-neutral Harness tool views mapped into terminal card content. */

import type { ContentBlock } from '@deepseek-ai/dsh-llm'
import { RUN_CODE_NAME } from '@deepseek-ai/dsh-tools'
import type { FileDiff, ToolCallView, ToolResultView, WebSource } from '@deepseek-ai/dsh-tools'
import { alignFileDiffs, countDiffStats, formatDiffRows, formatDiffStats, type DiffStats } from './diff-render.ts'
import {
  TOOL_ARG_FIELDS,
  TOOL_ARG_INTENT_FIELDS,
  TOOL_ARG_SCOPE_FIELDS,
  TOOL_PREVIEW_FIELDS,
  toolArgsObject,
} from './tool-args.ts'

export interface TuiToolPresentation {
  /** Directory when the invocation began; later directory changes cannot retarget file actions. */
  readonly cwd?: string
  /** Non-local execution environment handle when the call ran outside the local machine. */
  readonly remoteHost?: string
  readonly call?: ToolCallView
  readonly result?: ToolResultView
}

export interface ToolRenderInput {
  name: string
  arguments: string
  output: string
  status: 'running' | 'ok' | 'error'
  expanded: boolean
  presentation?: TuiToolPresentation
  /** Arguments are still streaming, so the text may be an unfinished JSON prefix. */
  partial?: boolean
}

export interface ToolPresentation {
  title?: string
  summary?: string
  diffStats?: DiffStats
  /** Human- or tool-authored call input, retained after the result settles. */
  input: readonly string[]
  /** Program text carried by the reserved PTC transport. */
  inputKind?: 'code'
  /** Result content, kept separate so the view can render an Output section. */
  output: readonly string[]
  /** Terminal output favors its most recent rows; other cards favor their start. */
  outputPreview: 'head' | 'tail'
}

function printable(value: unknown): string {
  if (typeof value === 'string') return value
  try {
    return JSON.stringify(value, undefined, 2)
  } catch {
    return String(value)
  }
}

function printableLines(value: unknown): string[] {
  return printable(value).split('\n')
}

function fallbackArgumentLines(raw: string): string[] {
  if (raw.trim() === '' || raw.trim() === '{}') return []
  try {
    return printableLines(JSON.parse(raw))
  } catch {
    return raw.split('\n')
  }
}

function parsedObject(raw: string): Record<string, unknown> | undefined {
  return toolArgsObject(raw)
}

function stringField(value: Record<string, unknown>, key: string): string {
  const field = value[key]
  return typeof field === 'string' ? field : ''
}

/**
 * Read declared fields through one accessor into displayable lines. A shell
 * command is the whole intent, so it stops the scan rather than letting the
 * remaining fields stack around it.
 */
function previewFieldLines(
  read: (field: string) => string | undefined,
  fields: readonly string[] = TOOL_ARG_FIELDS,
): string[] {
  const lines: string[] = []
  const seen = new Set<string>()
  for (const field of fields) {
    const value = read(field)
    if (value === undefined || value.trim() === '' || seen.has(value)) continue
    seen.add(value)
    for (const part of value.split('\n')) lines.push(part)
    if (field === 'command') break
  }
  return lines
}

/**
 * Close an unterminated string and any container left open, so a streamed
 * argument prefix parses as the object it is still becoming. Returns undefined
 * when the fragment does not even start a JSON object or array.
 */
function repairedJsonPrefix(raw: string): string | undefined {
  const text = raw.trim()
  if (text === '' || (text[0] !== '{' && text[0] !== '[')) return undefined
  const open: string[] = []
  const out: string[] = []
  let inString = false
  let escaped = false
  for (const char of text) {
    if (inString) {
      out.push(char)
      if (escaped) escaped = false
      else if (char === '\\') escaped = true
      else if (char === '"') inString = false
      continue
    }
    if (char === '"') inString = true
    else if (char === '{' || char === '[') open.push(char)
    else if (char === '}' || char === ']') open.pop()
    out.push(char)
  }
  if (inString) {
    // A lone trailing backslash cannot escape the quote added here.
    if (escaped) out.pop()
    out.push('"')
  }
  for (const opener of open.reverse()) out.push(opener === '{' ? '}' : ']')
  return out.join('')
}

/** Read one string field straight out of a fragment that is not valid JSON yet. */
function extractedStringField(raw: string, field: string): string | undefined {
  const match = new RegExp(`"${field}"\\s*:\\s*"((?:\\\\.|[^"\\\\])*)"?`, 'su').exec(raw)
  const captured = match?.[1]
  if (captured === undefined) return undefined
  try {
    const value: unknown = JSON.parse(`"${captured}"`)
    if (typeof value === 'string') return value
  } catch {
    // A value truncated inside an escape sequence still reads better than its source.
  }
  return captured
}

/**
 * Decode streamed argument fragments into the lines a card should show while the
 * call is still arriving. A prefix is parsed once its open string and containers
 * are closed; otherwise its known fields are read directly. Returns undefined for
 * an undecodable fragment so the caller keeps its raw-text fallback.
 */
function partialArgumentLines(raw: string): string[] | undefined {
  const repaired = repairedJsonPrefix(raw)
  const parsed = parsedObject(raw) ?? (repaired === undefined ? undefined : parsedObject(repaired))
  if (parsed !== undefined) {
    const lines = previewFieldLines((field) => {
      const value = parsed[field]
      return typeof value === 'string' ? value : undefined
    }, TOOL_PREVIEW_FIELDS)
    return lines.length === 0 ? undefined : lines
  }
  const lines = previewFieldLines(field => extractedStringField(raw, field), TOOL_PREVIEW_FIELDS)
  return lines.length === 0 ? undefined : lines
}

/**
 * One-line subject for a call whose card did not supply one.
 *
 * A raw argument object pretty-prints as an opening brace and one field per
 * line, which is wrong for a single-line row, so read the same fields the
 * preview reads and return the first one that carries the call's intent. An
 * undecodable fragment is repaired while the call is still arriving, and falls
 * back to the raw text once it has settled, because unparseable durable
 * arguments are still the only description of what the call was.
 */
export function toolArgSubject(raw: string, partial: boolean): string {
  if (raw.trim() === '') return ''
  const parsed = parsedObject(raw)
  if (parsed !== undefined) {
    const subject = previewFieldLines((field) => {
      const value = parsed[field]
      return typeof value === 'string' && value.trim() !== '' ? value : undefined
    })[0] ?? ''
    if (subject === '') return ''
    // A search names what it looked for and where. Showing only the first half
    // is a worse summary than either: `grep 0.2.0` without the tree it was
    // searched is ambiguous, and `grep packages` is the same row for every
    // search in the run.
    if (!TOOL_ARG_INTENT_FIELDS.includes(subjectField(parsed, subject))) return subject
    const scope = scopeOf(parsed)
    return scope === '' || subject === scope ? subject : `${subject} in ${scope}`
  }
  if (partial) return partialArgumentLines(raw)?.[0] ?? ''
  return raw.split('\n')[0] ?? ''
}

/** Which declared key produced this subject, so the scope can be read beside it. */
function subjectField(parsed: Record<string, unknown>, subject: string): string {
  for (const field of TOOL_ARG_FIELDS) {
    if (parsed[field] === subject) return field
  }
  return ''
}

function scopeOf(parsed: Record<string, unknown>): string {
  for (const field of TOOL_ARG_SCOPE_FIELDS) {
    const value = parsed[field]
    if (typeof value === 'string' && value.trim() !== '') return value
  }
  return ''
}

function isSubagentToolName(name: string): boolean {
  return name === 'subagent' || name.startsWith('subagent_')
}

interface PresentedArgument {
  path: string
  description?: string
}

/** Declared deliverables from a `present` call, ignoring malformed entries. */
function presentedFiles(raw: string): PresentedArgument[] {
  const files = parsedObject(raw)?.['files']
  if (!Array.isArray(files)) return []
  const declared: PresentedArgument[] = []
  for (const entry of files) {
    if (entry === null || typeof entry !== 'object' || Array.isArray(entry)) continue
    const record = entry as Record<string, unknown>
    const path = record['path']
    if (typeof path !== 'string' || path.trim() === '') continue
    const description = typeof record['description'] === 'string' ? record['description'].trim() : ''
    declared.push(description === '' ? { path } : { path, description })
  }
  return declared
}

/**
 * Presentation for the Harness `present` tool, which ships no presentCall: the
 * card lists the declared source paths instead of the raw JSON arguments. The
 * durable result only echoes those paths back, so it is hidden when it does.
 */
function presentFallback(name: string, raw: string, output: string): PartialToolPresentation | undefined {
  if (name !== 'present') return undefined
  const files = presentedFiles(raw)
  if (files.length === 0) return undefined
  const rendered = output.trim()
  const echoed = rendered === '' || rendered.split('\n').every(line => line.startsWith('Presented '))
  return {
    title: 'Deliverables',
    summary: files.length === 1 ? '1 file' : `${files.length} files`,
    lines: files.map(file => (file.description === undefined ? file.path : `${file.path} — ${file.description}`)),
    ...(echoed ? { hideOutput: true } : {}),
  }
}

/**
 * Cost of a call's own arguments, in cells, before the collapsed preview stops.
 *
 * The preview sits on the title line beside the tool label, so a long JSON
 * argument list would push the label out of the row. pi uses the same budget
 * (`COLLAPSED_ARGS_CHARS`); the value is a reading width, not a data limit.
 */
const MCP_ARGS_PREVIEW_CELLS = 100

/**
 * Split a bridged MCP tool name into its server and raw tool names.
 *
 * `@deepseek-ai/dsh-mcp-client` names every bridged tool `mcp__<server>__<raw>`
 * (index.js:97). A name that does not carry both parts is not a bridged tool.
 */
function mcpToolLabel(name: string): { server: string; tool: string } | undefined {
  const match = /^mcp__(.+?)__(.+)$/u.exec(name)
  if (match === null) return undefined
  return { server: match[1]!, tool: match[2]! }
}

/**
 * Presentation for a bridged MCP tool.
 *
 * MCP tools carry no `presentCall`, so a card for one used to read
 * `mcp__github__create_issue` above the raw argument JSON, one line per brace. That
 * is a degraded card for a tool the reader did use, and it is what a resumed or
 * replayed session shows whenever the server has not connected yet — the tool
 * definition is absent then, so no presentation exists to ask for.
 *
 * The bridge itself supplies only a name, a schema, and a text result, so this is
 * deliberately a generic presentation: `server/tool` as the title, the arguments
 * as one `key=value` line, and the result text as the output. It does not try to
 * understand what a particular MCP tool means — a tool that wants a richer card
 * ships its own `presentCall`, which still wins because this runs only when no
 * presentation exists.
 */
function mcpFallback(name: string, raw: string, output: string): PartialToolPresentation | undefined {
  const label = mcpToolLabel(name)
  if (label === undefined) return undefined
  const args = parsedObject(raw)
  const pairs = args === undefined
    ? []
    : Object.entries(args).map(([key, value]) => `${key}=${typeof value === 'string' ? value : JSON.stringify(value) ?? String(value)}`)
  const preview = pairs.join(' ')
  const line = preview.length > MCP_ARGS_PREVIEW_CELLS
    ? `${preview.slice(0, MCP_ARGS_PREVIEW_CELLS - 3)}...`
    : preview
  return {
    title: `${label.server}/${label.tool}`,
    // The arguments live on the summary line, so no `lines` are produced: the
    // raw-JSON fallback would print the same values again, one brace per row.
    ...(line === '' ? {} : { summary: line }),
    ...(output.trim() === '' ? {} : { outputPreview: 'head' as const }),
  }
}

function formatWaitTimeout(ms: number): string {
  return ms >= 1000 && ms % 1000 === 0 ? `${ms / 1000}s` : `${ms}ms`
}

/** Presentation for Harness delegation tools that do not ship presentCall. */
function subagentFallback(name: string, raw: string, output: string): PartialToolPresentation | undefined {
  const args = parsedObject(raw) ?? {}
  if (isSubagentToolName(name)) {
    const description = stringField(args, 'description')
    const agentName = stringField(args, 'name').trim()
    const prompt = stringField(args, 'prompt')
    const background = args.run_in_background === true
    const trimmed = output.trim()
    const startNotice = /^(?:started (?:subagent|background subagent task) )\S+$/u.test(trimmed)
    const summary = startNotice
      ? trimmed
      : output === '' ? (background ? 'background' : 'running') : ''
    const title = description === ''
      ? (agentName === '' ? 'Subagent' : agentName)
      : (agentName === '' || agentName === description ? description : `${agentName} · ${description}`)
    return {
      title,
      ...(summary === '' ? {} : { summary }),
      ...(prompt === '' ? {} : { lines: prompt.split('\n') }),
      ...(startNotice ? { hideOutput: true } : {}),
    }
  }
  if (name === 'send_message') {
    const message = stringField(args, 'message')
    const id = stringField(args, 'agent') || stringField(args, 'agent_id') || stringField(args, 'subagent_id')
    return {
      title: 'Message',
      ...(id === '' ? {} : { summary: id }),
      ...(message === '' ? {} : { lines: message.split('\n') }),
    }
  }
  if (name === 'interrupt_agent') {
    const id = stringField(args, 'agent') || stringField(args, 'agent_id')
    return {
      title: 'Interrupt',
      ...(id === '' ? {} : { summary: id }),
    }
  }
  if (name === 'wait_agent') {
    const timeoutMs = typeof args.timeout_ms === 'number' && Number.isFinite(args.timeout_ms)
      ? args.timeout_ms
      : undefined
    const settled = parsedObject(output)
    const timedOut = typeof settled?.timedOut === 'boolean' ? settled.timedOut : undefined
    const summary = timedOut === undefined
      ? (timeoutMs === undefined ? '' : formatWaitTimeout(timeoutMs))
      : (timedOut ? 'timed out' : 'ready')
    return {
      title: 'Wait',
      ...(summary === '' ? {} : { summary }),
      ...(timedOut === undefined ? {} : { hideOutput: true }),
    }
  }
  if (name === 'list_agents') return { title: 'Agents' }
  return undefined
}

function stringListField(record: Record<string, unknown>, key: string): string[] {
  const value = record[key]
  return Array.isArray(value) ? value.filter((item): item is string => typeof item === 'string' && item !== '') : []
}

function formatTeamTaskSummary(task: Record<string, unknown>): string {
  const status = stringField(task, 'status')
  const owner = stringField(task, 'owner')
  const revision = typeof task.revision === 'number' ? `rev ${task.revision}` : ''
  return [status, owner, revision].filter(Boolean).join(' · ')
}

/** Presentation for Agent Teams task-board tools (`team_task_*`), which ship JSON-only outputs without presentCall. */
function teamFallback(name: string, raw: string, output: string): PartialToolPresentation | undefined {
  if (!name.startsWith('team_task_')) return undefined
  const args = parsedObject(raw) ?? {}
  const result = parsedObject(output)

  if (name === 'team_task_create') {
    const subject = stringField(args, 'subject') || (result ? stringField(result, 'subject') : '')
    const description = stringField(args, 'description')
    const writeScopes = stringListField(args, 'write_scopes')
    const blockedBy = stringListField(args, 'blocked_by')
    const warnings = result ? stringListField(result, 'writeScopeWarnings') : []
    const taskId = result ? stringField(result, 'id') : ''
    const summary = taskId !== ''
      ? `#${taskId} · ${formatTeamTaskSummary(result!)}`
      : writeScopes.join(', ')
    const lines = [
      ...(description === '' ? [] : description.split('\n')),
      ...(blockedBy.length === 0 ? [] : [`Blocked by: ${blockedBy.map(id => `#${id}`).join(', ')}`]),
      ...(writeScopes.length === 0 ? [] : [`Write scopes: ${writeScopes.join(', ')}`]),
    ]
    return {
      title: subject === '' ? 'Create task' : `Create task · ${subject}`,
      ...(summary === '' ? {} : { summary }),
      lines,
      ...(warnings.length > 0 ? { outputLines: warnings } : {}),
      ...(result !== undefined && warnings.length === 0 ? { hideOutput: true } : {}),
    }
  }

  if (name === 'team_task_list') {
    const tasks = Array.isArray(result?.tasks)
      ? result.tasks.filter((item): item is Record<string, unknown> => item !== null && typeof item === 'object' && !Array.isArray(item))
      : undefined
    const filters = [
      stringField(args, 'status') ? `status=${stringField(args, 'status')}` : '',
      stringField(args, 'owner') ? `owner=${stringField(args, 'owner')}` : '',
      typeof args.unowned === 'boolean' ? `unowned=${String(args.unowned)}` : '',
      typeof args.ready === 'boolean' ? `ready=${String(args.ready)}` : '',
    ].filter(Boolean).join(' ')
    const summary = tasks !== undefined
      ? `${tasks.length} task${tasks.length === 1 ? '' : 's'}${typeof result?.nextCursor === 'number' ? ' · more' : ''}`
      : filters
    const outputLines = tasks?.map(task => {
      const id = stringField(task, 'id')
      const status = stringField(task, 'status')
      const owner = stringField(task, 'owner')
      const subject = stringField(task, 'subject')
      return `#${id} [${status}]${owner ? ` ${owner} ·` : ''} ${subject}`
    })
    return {
      title: 'Team tasks',
      ...(summary === '' ? {} : { summary }),
      lines: [],
      ...(outputLines === undefined ? {} : outputLines.length === 0 ? { hideOutput: true } : { outputLines }),
    }
  }

  if (name === 'team_task_get') {
    const id = stringField(args, 'task_id') || (result ? stringField(result, 'id') : '')
    const subject = result ? stringField(result, 'subject') : ''
    const summary = result ? formatTeamTaskSummary(result) : ''
    const outputLines = result === undefined ? undefined : [
      ...(stringField(result, 'description') ? stringField(result, 'description').split('\n') : []),
      ...(stringListField(result, 'blockedBy').length > 0 ? [`Blocked by: ${stringListField(result, 'blockedBy').map(item => `#${item}`).join(', ')}`] : []),
      ...(stringListField(result, 'writeScopes').length > 0 ? [`Write scopes: ${stringListField(result, 'writeScopes').join(', ')}`] : []),
      ...stringListField(result, 'writeScopeWarnings'),
    ]
    return {
      title: id === '' ? 'Task' : subject === '' ? `Task #${id}` : `Task #${id} · ${subject}`,
      ...(summary === '' ? {} : { summary }),
      lines: [],
      ...(outputLines === undefined ? {} : outputLines.length === 0 ? { hideOutput: true } : { outputLines }),
    }
  }

  if (name === 'team_task_update') {
    const id = stringField(args, 'task_id') || (result ? stringField(result, 'id') : '')
    const action = stringField(args, 'action')
    const verb: Record<string, string> = {
      claim: 'Claim task',
      release: 'Release task',
      edit: 'Edit task',
      set_dependencies: 'Set blockers for task',
      complete: 'Complete task',
      reopen: 'Reopen task',
      reassign: 'Reassign task',
      delete: 'Delete task',
    }
    const baseTitle = verb[action] ?? 'Update task'
    const ownerArg = stringField(args, 'owner')
    const summary = result !== undefined
      ? formatTeamTaskSummary(result)
      : [action, ownerArg ? `→ ${ownerArg}` : ''].filter(Boolean).join(' ')
    const description = stringField(args, 'description')
    const warnings = result ? stringListField(result, 'writeScopeWarnings') : []
    return {
      title: id === '' ? baseTitle : `${baseTitle} #${id}`,
      ...(summary === '' ? {} : { summary }),
      lines: description === '' ? [] : description.split('\n'),
      ...(warnings.length > 0 ? { outputLines: warnings } : {}),
      ...(result !== undefined && warnings.length === 0 ? { hideOutput: true } : {}),
    }
  }

  return undefined
}

function contentLines(content: readonly ContentBlock[] | undefined): string[] {
  if (content === undefined) return []
  const lines: string[] = []
  for (const block of content) {
    if (block.type === 'text' || block.type === 'reasoning') {
      for (const part of block.text.split('\n')) lines.push(part)
    }
    else if (block.type === 'image') lines.push(`[Image: ${block.attachment.mediaType}]`)
    else if (block.type === 'file') lines.push(`[File: ${block.attachment.name}]`)
    else if (block.type === 'tool-call') lines.push(`${block.name} ${block.arguments}`)
  }
  return lines
}

function presentDiffs(diffs: readonly FileDiff[]): { lines: string[]; summary?: string; diffStats: DiffStats } {
  const rows = alignFileDiffs(diffs)
  const stats = countDiffStats(rows)
  const summary = formatDiffStats(stats.added, stats.removed)
  return {
    lines: formatDiffRows(rows),
    diffStats: stats,
    ...(summary === undefined ? {} : { summary }),
  }
}

function sourceLine(source: WebSource): string {
  const label = source.title ?? source.url
  return `${label}${label === source.url ? '' : ` — ${source.url}`}${source.snippet === undefined ? '' : `\n  ${source.snippet}`}`
}

interface PartialToolPresentation {
  title?: string
  summary?: string
  diffStats?: DiffStats
  lines?: readonly string[]
  outputLines?: readonly string[]
  outputPreview?: 'head' | 'tail'
  /** When set, skip durable output text because the summary already carries it. */
  hideOutput?: boolean
}

function callPresentation(view: ToolCallView | undefined, fallbackTitle: string): PartialToolPresentation {
  if (view === undefined) return {}
  switch (view.card) {
    case 'generic':
      {
        const lines = [
          ...(view.rawInput === undefined ? [] : printableLines(view.rawInput)),
          ...contentLines(view.content),
        ]
        return {
          title: view.title,
          ...(lines.length === 0 ? {} : { lines }),
        }
      }
    case 'terminal':
      return {
        title: fallbackTitle,
        summary: [view.description, view.cwd].filter(Boolean).join(' · '),
        lines: view.title.split('\n'),
        outputPreview: 'tail',
      }
    case 'diff':
      {
        const presented = presentDiffs(view.diffs)
        return {
          title: view.title,
          diffStats: presented.diffStats,
          ...(presented.summary === undefined ? {} : { summary: presented.summary }),
          lines: presented.lines,
        }
      }
  }
}

function resultPresentation(view: ToolResultView | undefined): PartialToolPresentation {
  if (view === undefined) return {}
  switch (view.card) {
    case 'generic':
      {
        const lines = contentLines(view.content)
        return {
          ...(view.title === undefined ? {} : { title: view.title }),
          ...(lines.length === 0 ? {} : { lines }),
        }
      }
    case 'terminal':
      return {
        ...(view.title === undefined ? {} : { title: view.title }),
        ...(view.exitCode === undefined
          ? (view.signal === undefined ? {} : { summary: view.signal })
          : { summary: `exit ${view.exitCode}` }),
        ...(view.output === undefined ? {} : { lines: view.output.split('\n') }),
      }
    case 'diff':
      {
        const presented = presentDiffs(view.diffs)
        return {
          ...(view.title === undefined ? {} : { title: view.title }),
          ...(presented.summary === undefined ? {} : { summary: presented.summary }),
          diffStats: presented.diffStats,
          lines: presented.lines,
        }
      }
    case 'search':
      if (view.shape === 'paths') {
        return {
          ...(view.title === undefined ? {} : { title: view.title }),
          summary: `${view.total} path${view.total === 1 ? '' : 's'}${view.truncated ? ' · truncated' : ''}`,
          lines: [...view.paths],
        }
      }
      return {
        ...(view.title === undefined ? {} : { title: view.title }),
        summary: `${view.total} match${view.total === 1 ? '' : 'es'}${view.truncated ? ' · truncated' : ''}`,
        lines: view.files.flatMap(file => [file.path, ...file.matches.map(match => `  ${match.lineNumber}: ${match.line}`)]),
      }
    case 'read':
      return {
        title: view.title ?? `Read ${view.path}`,
        summary: `${view.lines.length}/${view.totalLines} lines`,
        lines: view.lines.map(line => `${String(line.number).padStart(4)}  ${line.text}`),
      }
    case 'web':
      if (view.kind === 'fetch') {
        return {
          ...(view.title === undefined ? {} : { title: view.title }),
          summary: `${view.statusCode} · ${view.url}${view.truncated ? ' · truncated' : ''}`,
        }
      }
      return {
        ...(view.title === undefined ? {} : { title: view.title }),
        summary: `${view.sources.length} source${view.sources.length === 1 ? '' : 's'}${view.truncated ? ' · truncated' : ''}`,
        lines: [...(view.answer === undefined ? [] : [view.answer, '']), ...view.sources.map(sourceLine)],
      }
  }
}

const CUA_RUN_CODE_NAME = 'cua_run_code'

function singleLineQuoted(raw: string, maxChars = 80): string {
  const first = raw.split(/\r?\n/u, 1)[0] ?? ''
  return first.length > maxChars ? `"${first.slice(0, maxChars - 1)}…"` : `"${first}"`
}

function cuaFallback(name: string, rawArgs: string): PartialToolPresentation | undefined {
  if (name === CUA_RUN_CODE_NAME) {
    const args = parsedObject(rawArgs)
    const description = args === undefined ? '' : stringField(args, 'description').trim()
    return {
      title: 'Computer use',
      ...(description === '' ? {} : { summary: description }),
    }
  }
  if (name !== 'cua') return undefined
  const args = parsedObject(rawArgs)
  if (args === undefined) return { title: 'Computer use' }
  const method = stringField(args, 'method').trim()
  if (method === '') return { title: 'Computer use' }
  const params = typeof args.params === 'object' && args.params !== null && !Array.isArray(args.params)
    ? args.params as Record<string, unknown>
    : undefined
  const labels: Record<string, string> = {
    getCapabilities: 'Check capabilities',
    listApps: 'List apps',
    launchApp: 'Launch app',
    activate: 'Activate app',
    show: 'Show window',
    listWindows: 'List windows',
    getWindows: 'List windows',
    screenshot: 'Take screenshot',
    click: 'Click',
    drag: 'Drag',
    mouseMove: 'Move pointer',
    toggleMouse: 'Toggle mouse button',
    scroll: 'Scroll',
    paste: 'Paste text',
    invoke: 'Perform action',
    performAction: 'Perform action',
  }
  let summary = labels[method] ?? method
  if (method === 'findApps') {
    const query = params === undefined ? '' : stringField(params, 'query').trim()
    summary = query === '' ? 'List all apps' : `Find apps · ${singleLineQuoted(query)}`
  } else if (method === 'getApp') {
    const selector = params === undefined ? '' : stringField(params, 'selector').trim()
    summary = selector === '' ? 'Select app' : `Select app · ${selector}`
  } else if (method === 'getState' || method === 'getAccessibilityTree') {
    summary = params?.showDiff === true ? 'Read window changes' : 'Read app content'
  } else if (method === 'typeText') {
    const typed = params === undefined ? '' : stringField(params, 'text')
    summary = typed === '' ? 'Type text' : `Type · ${singleLineQuoted(typed)}`
  } else if (method === 'mouseMove' && params?.moveBy === true) {
    summary = 'Move pointer (relative)'
  } else if (method === 'pressKey' || method === 'sendKeyEvent') {
    const key = params === undefined ? '' : stringField(params, 'key').trim()
    const base = method === 'pressKey' ? 'Press key' : 'Key event'
    summary = key === '' ? base : `${base} · ${key}`
  }
  return { title: 'Computer use', summary }
}

/** Render a Harness presentation intent, falling back to durable raw arguments/result text. */
export function renderTool(input: ToolRenderInput): ToolPresentation {
  const fallback = input.presentation === undefined
    ? presentFallback(input.name, input.arguments, input.output)
      ?? subagentFallback(input.name, input.arguments, input.output)
      ?? teamFallback(input.name, input.arguments, input.output)
      ?? cuaFallback(input.name, input.arguments)
      ?? mcpFallback(input.name, input.arguments, input.output)
    : undefined
  const call = callPresentation(input.presentation?.call, input.name)
  const result = resultPresentation(input.presentation?.result)
  // A tool that supplied a call card with a semantic title has already decided
  // how the invocation reads; raw argument JSON would only duplicate it. The
  // raw fallback stays for tools that ship no call presentation at all.
  const semanticCall = input.presentation?.call !== undefined && call.title !== undefined
  // A streamed prefix has no card yet, so a decoded preview replaces the raw
  // JSON fragment. Predicates such as `present` still own their richer fallback.
  const partialLines = input.partial === true ? partialArgumentLines(input.arguments) : undefined
  // The executor's reserved transport is outside the tool registry, so its
  // durable arguments are the source for this card on both live and replay.
  const code = input.name !== RUN_CODE_NAME && input.name !== CUA_RUN_CODE_NAME ? undefined
    : input.partial === true ? extractedStringField(input.arguments, 'code') : parsedObject(input.arguments)?.code
  const program = typeof code === 'string' ? code.split('\n') : undefined
  /**
   * A fallback that already put the arguments on its summary line has decided how
   * the call reads. Printing the raw JSON underneath would say the same thing
   * again in a worse shape — which is exactly what an MCP card did before it had
   * a fallback, one brace per row.
   */
  const fallbackCarriesArgs = fallback?.lines === undefined && fallback?.summary !== undefined
  const callLines = call.lines ?? program
    ?? (semanticCall || fallbackCarriesArgs
      ? []
      : fallback?.lines ?? partialLines ?? fallbackArgumentLines(input.arguments))
  const outputLines = result.lines ?? fallback?.outputLines ?? (
    fallback?.hideOutput === true || input.output === '' ? [] : input.output.split('\n')
  )
  const duplicateDiff = input.presentation?.call?.card === 'diff' && input.presentation.result?.card === 'diff'
  const summary = result.summary ?? call.summary ?? fallback?.summary
  const diffStats = input.presentation?.result === undefined ? call.diffStats : result.diffStats
  return {
    title: result.title ?? call.title ?? fallback?.title ?? input.name,
    ...(summary === undefined || summary === '' ? {} : { summary }),
    ...(diffStats === undefined ? {} : { diffStats }),
    input: duplicateDiff ? [] : callLines,
    ...(program === undefined ? {} : { inputKind: 'code' as const }),
    output: outputLines,
    outputPreview: call.outputPreview ?? 'head',
  }
}
