import { renderFileBrowser, type FileBrowserState } from './file-browser.ts'
/**
 * Transcript rendering: Block -> lines. Every function here is pure; the two
 * WeakMap caches key formatted rows on the immutable block objects the fold
 * half produces, so scrolling never reformats settled content.
 * @module @agi-fans/dsh-tui
 */

import { uiText } from '../locale/index.ts'
import { rosterItems, workflowStatus } from './workflow.ts'
import type {} from '@deepseek-ai/dsh-agent'
import type {} from '@deepseek-ai/dsh-commands'
import type {} from '@deepseek-ai/dsh-compaction'
import type {} from '@deepseek-ai/dsh-llm-retry/types'
import type {} from '@deepseek-ai/dsh-tool-todo'
import type { UserMessage } from '@deepseek-ai/dsh-llm'
import type { FileDiff, ToolResultView } from '@deepseek-ai/dsh-tools'
import type { AutocompleteItem, SlashCommand } from './autocomplete.ts'
import { autocompleteVisibleRange, leadingSlashCommandNameRange, renderAutocomplete, slashInlineHint } from './autocomplete.ts'
import { HISTORY_SEARCH_MAX_VISIBLE, type HistorySearchState, renderHistorySearch } from './history-search.ts'
import { DEEP_DRIVING_LABEL, renderEditor, renderFramedBlock, renderWelcome } from '../chrome/box.ts'
import { renderMarkdown, renderStreamingMarkdown, type MarkdownStyle } from '../chrome/markdown.ts'
import type { DocumentRows, FoldMark, Frame, TranscriptScroll } from '../chrome/renderer.ts'
import { renderSettings, settingsPanelHeight, type SettingsState } from './settings-list.ts'
import { renderTrajectory, type TrajectoryState } from './trajectory.ts'
import {
  filteredPromptOptions,
  renderImagePreviewPage,
  renderPlanReviewPage,
  renderPromptSelector,
  promptTreeHeight,
  renderPromptTreePage,
  type PromptSelectorState,
} from './prompt-selector.ts'
import { isStatusItemId, resolveStatusBarConfig, type ResolvedStatusBarConfig, type StatusBarConfig, type StatusPreset } from '../chrome/status-config.ts'
import { formatTokens, renderPermissionBadge, renderStatusFooter } from '../chrome/status-line.ts'
import { createTheme, paintSurface, SPINNER, SYMBOL, BOX, type Theme, type ThemeColor, type ThemeName } from '../chrome/theme.ts'
import { highlightToolText, toolPayloadLanguage } from '../chrome/code-highlight.ts'
import { renderGoalBar } from '../chrome/goal-bar.ts'
import { renderTimelineBar } from '../chrome/timeline-bar.ts'
import { padToWidth, sliceCells, stripAnsi, truncateToWidth, visibleWidth, wrapCode, wrapTextStable } from '../chrome/width.ts'
import type {
  TuiInspectedSubagent,
  TuiSessionControls,
  TuiSessionStats,
  TuiSubagentPhase,
  TuiSubagentRoster,
  TuiSubagentView,
  TuiSubmission,
} from '../definition.ts'
import {
  alignFileDiffs,
  paintDiffStats,
  wrapPaintedDiffRows,
} from '../chrome/diff-render.ts'
import { workspaceBlockLines, WORKSPACE_COLLAPSED_LINES } from './workspace-changes.ts'
import { blockFileAction } from './file-actions.ts'
import type { TranscriptDisclosure, TranscriptFileRegion } from '../chrome/renderer.ts'
import { renderTool, toolArgSubject, type TuiToolPresentation } from '../chrome/tool-renderers.ts'
import { toolArgsObject } from '../chrome/tool-args.ts'
import { renderCommandOutput, renderCommandSeparator, renderShell } from '../chrome/command-output.ts'
import { terminalColorsKey, type TerminalColors } from '../chrome/terminal-colors.ts'
import type { ColorDepth } from '../chrome/theme.ts'
import { renderPathMentionRows } from '../chrome/path-mentions.ts'
import { formatElapsed } from '../chrome/relative-time.ts'
import { maskSecrets } from '../chrome/secret-mask.ts'
import { formatOverlayHint } from './hotkey-format.ts'
import {
  searchIndex, transcriptSearchHint,
  type SearchableBlock, type TranscriptSearchMatch,
} from './transcript-search.ts'
export { formatElapsed }
import type { CollapseTiming, FoldedReplies, MotionMode, PerformanceUsageMode, TranscriptViewMode } from '../session/tui-settings.ts'
import {
  contentToText,
  prettyArgs,
  reasoningKey,
  type Block,
  type TodoItem,
  type ToolBlockStatus,
  type TranscriptState,
  type TurnUsageTotals,
  type WorkspaceBlock,
} from './transcript-types.ts'

function isBlockPending(block: Block): boolean {
  return (block.kind === 'user' && block.pending === true)
    || (block.kind === 'assistant' && block.streaming)
    || (block.kind === 'tool' && block.status === 'running')
}

export interface ViewOptions {
  language?: import('../locale/index.ts').UiLanguage
  /** Running composer delivery and its explicit shortcut hints. */
  busyEnter?: 'queue' | 'steer'
  alternateSendKey?: string
  queueKey?: string
  steerKey?: string
  /** Terminal width in columns. */
  width: number
  /** Terminal height in rows; the view keeps the frame inside it. */
  height: number
  /** Model name for the fixed footer. */
  model: string
  /** Effective reasoning effort for the selected model, including adapter defaults. */
  reasoningEffort?: string
  /** Folded session title; rendered only when the footer's `session` item is enabled. */
  sessionTitle?: string
  /** Current input buffer text. */
  input: string
  /** Cursor column inside the input buffer (0-based, before the prefix). */
  inputCursor: number
  literalInput?: boolean
  /** Number of client-owned image drafts represented by input markers. */
  inputImages?: number
  /** Local input awaiting Harness admission or recovery confirmation. */
  queuedSubmissions?: readonly (TuiSubmission & { recovered?: boolean })[]
  queuedSubmissionScope?: string
  /** Direct idle-send inbox ids hidden until claimed so no queue row flashes. */
  hiddenQueuedMessageIds?: ReadonlySet<string>
  /** The idle root can continue its latest failed generation without a new prompt. */
  canContinue?: boolean
  /** Whether to emit color SGR sequences. */
  colors: boolean
  /** Reported terminal cell height/width ratio (from CSI 16 t), when known. */
  cellAspect?: number
  /** Working directory shown in the footer. */
  pwd?: string
  /** Optional Markdown link resolver for local file paths. */
  resolveLink?: (href: string) => string | undefined
  /** Stable cache key for `resolveLink`. */
  linkScope?: string
  /** Git branch shown in the footer. */
  branch?: string
  /** Product version painted on the welcome title. */
  version?: string
  /** Product name painted on overlay titles; keep this the command a reader can type. */
  appName?: string
  /**
   * Product name painted on the startup header. Only the header uses the long
   * name; overlay titles keep {@link appName} so they still name the command.
   */
  displayName?: string
  /** Spinner phase while a turn or tool is running. */
  spinnerFrame?: number
  /** Animation policy for streaming, activity marks, and the working label. */
  motion?: MotionMode
  mathMode?: import('../chrome/math.ts').MathMode
  mermaidMode?: import('../chrome/mermaid.ts').MermaidMode
  /** Known terminal hyperlink support permits compact named web links. */
  compactLinks?: boolean
  /** Color depth; defaults to truecolor. */
  colorDepth?: ColorDepth
  /** Shipped palette; defaults to dark. */
  themeName?: ThemeName
  /** Slash-command or `@` completion popup sitting under the editor. */
  autocomplete?: { items: readonly AutocompleteItem[]; selected: number; query?: string; prefix?: string }
  /** Ctrl+R history-search overlay; replaces the editor while open. */
  historySearch?: HistorySearchState
  /** `/settings` overlay; replaces the editor while open. */
  settings?: SettingsState
  /** `/trajectory` full-screen event ledger. */
  trajectory?: TrajectoryState
  fileBrowser?: FileBrowserState
  /** Terminal-owned graphics capability and measured cell geometry. */
  imageProtocol?: import('../chrome/terminal-images.ts').ImageProtocol
  imageCellSize?: { width: number; height: number }
  /** Human-interaction selector; replaces the normal editor while active. */
  promptSelector?: PromptSelectorState
  /** Effective local + agent-scoped slash command catalog. */
  commands?: readonly SlashCommand[]
  /** False when no model route is visibly configured; the composer then points at /login. */
  modelReady?: boolean
  /** Whole-session figures rendered in the footer's telemetry row. */
  sessionStats?: TuiSessionStats
  /** Harness-owned collaboration and permission state. Permission paints on the composer cap. */
  sessionControls?: TuiSessionControls
  /** Live descendant-subagent roster rendered above the composer. */
  subagents?: TuiSubagentRoster
  /** Roster row the reader is pointing at, when the bar owns the keyboard. */
  subagentSelection?: number
  /** Whether the Timeline bar owns the keyboard highlight. */
  timelineSelected?: boolean
  /** Descendant whose transcript is currently filling the viewport. */
  inspected?: TuiInspectedSubagent
  /** Visible groups, order, and label style for the status line. */
  statusBar?: ResolvedStatusBarConfig | StatusBarConfig
  /** Legacy status preset accepted while direct render callers migrate. */
  statusPreset?: StatusPreset
  /**
   * First transcript row to show (0 = top). Omit or pass +Infinity to pin
   * the window to the latest lines — the OMP follow-tail default.
   */
  scrollStart?: number
  /** Focus one transcript block instead of following the tail. */
  focusBlock?: number
  /** Which edge of the focused block to show; searches default to its start. */
  focusBlockEdge?: 'start' | 'end'
  /** Restore a tool position within its currently painted detail span. */
  focusBlockOffset?: number
  /**
   * Active transcript search. Matching block rows containing the query paint
   * inverse; `matches` are block indexes in render order and `focus` selects
   * the one the caller has scrolled to.
   */
  /**
   * Search intent only.
   *
   * Occurrences are not passed in: they are derived here, from the same rows the
   * reader sees, so the painted span and the reported count cannot disagree.
   */
  transcriptSearch?: { query: string; focus: number; editing: boolean }
  /** Side-conversation pane docked above the composer. */
  aside?: AsidePanel
  /** Legacy full-output override for direct callers and the tool catalog. */
  toolsExpanded?: boolean
  /** Command outputs the reader expanded; the rest fold after the preview. */
  expandedOutputs?: ReadonlySet<Block>
  /** Tool calls whose readable content is expanded. */
  expandedTools?: ReadonlySet<string>
  /** Expanded calls whose raw parameters and results are also visible. */
  rawTools?: ReadonlySet<string>
  /** Effective application binding used in preview hints. */
  toolDetailsKey?: string
  /** Effective application binding used in completed-turn expansion hints. */
  turnDetailsKey?: string
  /** Thoughts opened individually, keyed by their Harness turn and step. */
  expandedReasoning?: ReadonlySet<string>
  /** Process row receiving keyboard navigation, independent of composer focus. */
  selectedProcess?: number
  /**
   * Collapse every thought to one line.
   *
   * A collapsed thought is still a fold a reader can open, so the identity of
   * what is open stays in `expandedReasoning`; this flag only decides the
   * default. Keeping the two apart is what lets Ctrl+T flip the whole
   * transcript without inventing a second notion of "open".
   */
  hideThinking?: boolean
  showFileChanges?: boolean
  foldedReplies?: FoldedReplies
  transcriptView?: TranscriptViewMode
  collapseTiming?: CollapseTiming
  performanceUsage?: PerformanceUsageMode
  /** Process groups the reader opened, keyed by {@link ProcessGroup.key}. */
  openedGroups?: ReadonlySet<string>
  /** Transient activity label that replaces the default working text. */
  workingLabel?: string
  /**
   * A confirmation or reading of the last action, drawn once and replaced.
   *
   * It sits on the composer's bottom border so it costs no transcript row: a
   * status that says what a key just did is not part of the conversation, and
   * appending it to history would make the immutable scrollback carry chatter.
   */
  selectionActions?: 'copy' | 'copy-quote'
  transientStatus?: string
  /**
   * What the terminal reported about itself. A `system` theme and 16-color
   * quantization both read it, so it also keys every formatted-row cache.
   */
  terminal?: TerminalColors
  /** Owner-scoped trailing-prefix cache; omitted uses the shared latest-frame cache. */
  renderCache?: TranscriptRenderCache
}

/** The depth a frame encodes with. */
function colorDepthOf(options: ViewOptions): ColorDepth {
  return options.colorDepth ?? 'truecolor'
}

/** Cache key for terminal styling and the language of rendered labels. */
function terminalKey(options: ViewOptions): string {
  return `${colorDepthOf(options)}|${terminalColorsKey(options.terminal)}|${options.language ?? 'en'}|${options.compactLinks === true ? 1 : 0}`
}

/** Append without spreading into function arguments (avoids V8 call-stack overflow on large transcripts). */
function appendAll<T>(target: T[], source: readonly T[]): void {
  for (let i = 0; i < source.length; i += 1) target.push(source[i]!)
}

const blockMetaCache = new WeakMap<readonly Block[], { hasRunningTool: boolean; firstPending: number }>()

function blockMeta(blocks: readonly Block[]): { hasRunningTool: boolean; firstPending: number } {
  let meta = blockMetaCache.get(blocks)
  if (meta !== undefined) return meta
  let hasRunningTool = false
  let firstPending = -1
  for (let i = 0; i < blocks.length; i += 1) {
    const block = blocks[i]!
    if (!hasRunningTool && block.kind === 'tool' && block.status === 'running') hasRunningTool = true
    if (firstPending < 0 && isBlockPending(block)) firstPending = i
    if (hasRunningTool && firstPending >= 0) break
  }
  meta = { hasRunningTool, firstPending }
  blockMetaCache.set(blocks, meta)
  return meta
}

function exclusiveDiffs(presentation: TuiToolPresentation | undefined): readonly FileDiff[] | undefined {
  if (presentation?.result?.card === 'diff') return presentation.result.diffs
  if (presentation?.result !== undefined) return undefined
  if (presentation?.call?.card === 'diff') return presentation.call.diffs
  return undefined
}

/** Replies and user text have a two-cell margin; process details align after the disclosure glyph. */
const ASSISTANT_PADDING_X = 2

/** Process summaries keep a readable measure even on wide terminals. */
const PROCESS_WIDTH = 80

function processRoom(width: number, head: string): number {
  return Math.max(1, Math.min(PROCESS_WIDTH, width - 2) - visibleWidth(head))
}

/** Strip a matching workspace root prefix so tool rows stay compact and scannable. */
function stripWorkspacePrefix(path: string, cwd?: string): string {
  if (cwd === undefined || cwd === '') return path
  const normalizedCwd = cwd.replace(/[/\\]+$/u, '')
  if (normalizedCwd === '') return path
  if (path.startsWith(normalizedCwd + '/') || path.startsWith(normalizedCwd + '\\')) {
    return path.slice(normalizedCwd.length + 1)
  }
  return path
}

/** Shorten directories before sacrificing the filename. Both separators occur in replayed sessions. */
function shortPath(path: string, width: number): string {
  if (visibleWidth(path) <= width) return path
  const parts = path.split(/[/\\]/u)
  if (parts.length < 2) return truncateToWidth(path, width)
  const separator = path.includes('\\') ? '\\' : '/'
  const file = parts.pop()!
  const tail = '…' + separator + file
  if (visibleWidth(tail) >= width) return truncateToWidth(file, width)
  let prefix = ''
  for (const part of parts) {
    const next = prefix + part + separator
    if (visibleWidth(next + tail) > width) break
    prefix = next
  }
  return prefix + tail
}

// Streaming reuses most painted rows even though the enclosing block changes.
// Bound both row count and retained text, including ANSI and hyperlink bytes.
const assistantRowCache = new Map<string, { row: string; size: number }>()
let assistantRowChars = 0
const ASSISTANT_ROW_CACHE_CHARS = 1024 * 1024
let lastStreamingPadded: {
  readonly width: number
  readonly paddingX: number
  readonly source: readonly string[]
  readonly padded: readonly string[]
} | undefined

function assistantContentLines(lines: readonly string[], width: number, paddingX: number, streaming = false): string[] {
  const margin = ' '.repeat(paddingX)
  if (!streaming) return lines.map(line => padToWidth(margin + line + margin, width))
  let shared = 0
  if (lastStreamingPadded !== undefined
    && lastStreamingPadded.width === width
    && lastStreamingPadded.paddingX === paddingX) {
    const limit = Math.min(lastStreamingPadded.source.length, lines.length)
    while (shared < limit && lastStreamingPadded.source[shared] === lines[shared]) shared += 1
  }
  const out: string[] = shared > 0 ? lastStreamingPadded!.padded.slice(0, shared) : []
  for (let i = shared; i < lines.length; i += 1) {
    const line = lines[i]!
    const key = `${width}:${paddingX}:${line}`
    const cached = assistantRowCache.get(key)
    if (cached !== undefined) {
      if (assistantRowCache.size >= 2048) {
        assistantRowCache.delete(key)
        assistantRowCache.set(key, cached)
      }
      out.push(cached.row)
      continue
    }
    const row = padToWidth(margin + line + margin, width)
    const size = key.length + row.length
    if (size <= ASSISTANT_ROW_CACHE_CHARS) {
      while (assistantRowCache.size >= 4096 || assistantRowChars + size > ASSISTANT_ROW_CACHE_CHARS) {
        const first = assistantRowCache.keys().next().value!
        assistantRowChars -= assistantRowCache.get(first)!.size
        assistantRowCache.delete(first)
      }
      assistantRowCache.set(key, { row, size })
      assistantRowChars += size
    }
    out.push(row)
  }
  lastStreamingPadded = { width, paddingX, source: lines, padded: out }
  return out
}

function lockThinkingLine(line: string, theme: Theme): string {
  if (line === '' || !theme.colors) return line
  return theme.italic(theme.fg('thinkingText', stripAnsi(line)))
}

function hasExplicitTextColor(theme: Theme): boolean {
  const ansi = theme.getFgAnsi('text')
  return ansi !== '' && ansi !== '\x1b[39m'
}

function assistantMarkdown(
  source: string,
  theme: Theme,
  width: number,
  style?: MarkdownStyle,
  streaming = false,
): string[] {
  const paddingX = width > ASSISTANT_PADDING_X * 2 ? ASSISTANT_PADDING_X : 0
  const contentWidth = Math.max(1, width - paddingX * 2)
  const rendered = (streaming ? renderStreamingMarkdown : renderMarkdown)(source, theme, contentWidth, style)
  if (style?.color !== 'thinkingText') return assistantContentLines(rendered, width, paddingX, streaming)
  return assistantContentLines(rendered.map(line => lockThinkingLine(line, theme)), width, paddingX, streaming)
}

/**
 * What the reader typed.
 *
 * No mark in front of it. The prompt is the one block whose author is already
 * known — the reader typed it, and it is the row that opens a turn — so it
 * carries its own tint as a slab and reads as a prompt without a glyph
 * claiming what the tint already says. Its words sit on the same column as
 * everything else, so nothing on the screen is held off by a gutter.
 */
function userBubble(text: string, theme: Theme, width: number): string[] {
  const gutter = width > ASSISTANT_PADDING_X * 2 ? ' '.repeat(ASSISTANT_PADDING_X) : ''
  // Drawn masked, stored plain: the key still reaches the model and the copy
  // action still returns what the reader sent, but a shared screen shows stars.
  const wrapped = renderPathMentionRows(maskSecrets(text), Math.max(1, width - gutter.length * 2), theme)
  const rows = ['', ...wrapped, '']
  // The padding rows share the prompt's tint, so the prompt is one slab that
  // opens the turn. Unpainted, they were two blank rows of their own on top of
  // the gap between blocks, and the prompt floated in twice the space of
  // anything else on the screen.
  return rows.map(row => {
    if (row === '') return paintSurface(theme, 'userMessageBg', 'userMessageText', padToWidth('', width))
    const content = padToWidth(gutter + row, width)
    return paintSurface(theme, 'userMessageBg', 'userMessageText', content)
  })
}

function toolIcon(status: ToolBlockStatus, theme: Theme, spinnerFrame: number): string {
  if (status === 'running') {
    if (spinnerFrame < 0) return theme.fg('accent', SYMBOL.running)
    return theme.fg('accent', SPINNER[spinnerFrame % SPINNER.length] ?? SYMBOL.running)
  }
  if (status === 'ok') return theme.fg('success', SYMBOL.success)
  return theme.fg('error', SYMBOL.error)
}

/**
 * The gutter mark for a call, or nothing at all.
 *
 * A settled successful call used to carry a checkmark, and a run of five calls
 * put five identical checkmarks in a column — a signal that says only "the row
 * above exists", which it always did. The gutter is for states a reader has to
 * act on: in flight, or wrong. A run of successes is legible by its shape, and
 * the marks that remain mean something.
 */
function toolStatusMark(status: ToolBlockStatus, theme: Theme, spinnerFrame: number): string {
  if (status === 'ok') return ''
  return toolIcon(status, theme, spinnerFrame)
}

/**
 * One-line fact for a failed call.
 *
 * The row has to answer "what failed" on its own, because that is the whole
 * reason the reader is looking at this line. A terminal echoing the command it
 * just ran is not the answer, so it is skipped along with blank lines; whatever
 * comes back is the first thing the tool itself complained about. Falls back to
 * the call's own summary when the output says nothing.
 */
function toolFailureFact(output: string, command: string | undefined, fact: string): string {
  for (const line of output.split('\n')) {
    const trimmed = line.trim()
    if (trimmed === '') continue
    if (command !== undefined
      && (trimmed === command || trimmed === `> ${command}` || trimmed === `$ ${command}`)) continue
    return trimmed
  }
  return fact
}

/**
 * A folded call shows its description once, or a kind and subject as fallback.
 * Errors reserve space for their reason; full commands and output stay in the
 * expanded block. Process rows share an 80-cell measure and right padding.
 */
interface PtcSubcallSummary {
  count: number
  failed: number
  running: number
  hasError: boolean
  text: string
}

/**
 * Summarize PTC sub-calls by parent `run_code` call ID for folded parent rows.
 * Counts are derived once per view pass so collapsed parent rows stay current without scanning inside row renderers.
 */
/** True when a changed trailing suffix references a PTC parent row that lives in the reused prefix. */
function ptcPrefixTouched(priorBlocks: readonly Block[], nextBlocks: readonly Block[], startBlock: number): boolean {
  const parents = new Set<string>()
  const collect = (blocks: readonly Block[]): void => {
    for (let index = startBlock; index < blocks.length; index += 1) {
      const block = blocks[index]!
      if (block.kind === 'tool' && block.parentCallId !== undefined) parents.add(block.parentCallId)
    }
  }
  collect(priorBlocks)
  collect(nextBlocks)
  if (parents.size === 0) return false
  for (let index = 0; index < startBlock && index < nextBlocks.length; index += 1) {
    const block = nextBlocks[index]!
    if (block.kind === 'tool' && parents.has(block.callId)) return true
  }
  return false
}

function ptcSubcallSummary(blocks: readonly Block[]): ReadonlyMap<string, PtcSubcallSummary> {
  const counts = new Map<string, { count: number; failed: number; running: number }>()
  for (const block of blocks) {
    if (block.kind !== 'tool' || block.parentCallId === undefined) continue
    const entry = counts.get(block.parentCallId) ?? { count: 0, failed: 0, running: 0 }
    entry.count += 1
    if (block.status === 'error') entry.failed += 1
    else if (block.status === 'running') entry.running += 1
    counts.set(block.parentCallId, entry)
  }
  const summaries = new Map<string, PtcSubcallSummary>()
  for (const [parentId, { count, failed, running }] of counts) {
    const parts = [count === 1 ? '1 sub-call' : `${count} sub-calls`]
    if (failed > 0) parts.push(`${failed} failed`)
    if (running > 0) parts.push(`${running} running`)
    summaries.set(parentId, { count, failed, running, hasError: failed > 0, text: parts.join(' · ') })
  }
  return summaries
}

/** Compact folded fact for the optional Timeline tools, derived from their JSON result text. */
function timelineToolFact(block: Extract<Block, { kind: 'tool' }>): string | undefined {
  if (block.status !== 'ok' || !block.name.startsWith('timeline_')) return undefined
  try {
    const parsed: unknown = JSON.parse(block.output)
    if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) return undefined
    const value = parsed as {
      progress?: { progress?: unknown; status?: unknown }
      trees?: unknown
      activeTree?: unknown
      next?: unknown
      total?: unknown
    }
    if (block.name === 'timeline_tasks' && typeof value.progress?.progress === 'number') {
      const status = typeof value.progress.status === 'string' ? ` · ${value.progress.status}` : ''
      const percent = value.progress.progress >= 1 ? 100 : Math.min(99, Math.floor(value.progress.progress * 100))
      return `${percent}%${status}`
    }
    if (block.name === 'timeline_tree' && Array.isArray(value.trees)) return `${value.trees.length} ${value.trees.length === 1 ? 'tree' : 'trees'}`
    if (block.name === 'timeline_pull' && typeof value.next === 'string') {
      return typeof value.total === 'number' ? `${value.next} · ${value.total}` : value.next
    }
    if (block.name === 'timeline_read') return 'read'
  } catch {
    // Non-JSON or partial output keeps the ordinary tool row.
  }
  return undefined
}

function toolRowLine(
  block: Extract<Block, { kind: 'tool' }>,
  theme: Theme,
  width: number,
  spinnerFrame: number,
  open = false,
  ptcSummary?: PtcSubcallSummary,
): string[] {
  const presentation = renderTool({
    name: block.name,
    arguments: prettyArgs(block.args),
    output: block.output,
    status: block.status,
    expanded: false,
    ...(block.partial === true ? { partial: true } : {}),
    ...(block.presentation === undefined ? {} : { presentation: block.presentation }),
  })
  // A PTC sub-call ran inside a program, not because the model asked for it
  // directly. Indenting says that without a second visual vocabulary, and the
  // width budget shrinks to match so the row still ends at the same column.
  const nest = block.parentCallId === undefined ? '' : '  '
  // No gutter column. A settled successful call carries no mark at all — a
  // column of identical bullets says only that the row above exists — and the
  // two that remain are the states a reader has to act on: motion while the
  // call is in flight, and the error mark.
  const mark = block.status === 'ok' ? '' : toolStatusMark(block.status, theme, spinnerFrame) + ' '
  const chevron = theme.fg('dim', open ? SYMBOL.unfolded : SYMBOL.folded)
  const head = '  ' + nest + chevron + ' ' + mark
  const room = processRoom(width, head)
  const label = theme.text(processLabel(block.name))
  const subject = toolRowSubject(block, presentation, label)
  const args = toolArgsObject(block.args)
  const call = block.presentation?.call
  const description = args?.['description'] ?? (call?.card === 'terminal' ? call.description : undefined)
  const descriptionLed = (COMMAND_TOOL.test(block.name) || call?.card === 'terminal')
    && typeof description === 'string' && description.trim() !== ''
  // The echo a failure skips is the command line, which a description-led row
  // no longer carries as its subject.
  const argCommand = args?.['command']
  const command = typeof argCommand === 'string'
    ? argCommand
    : block.presentation?.call?.card === 'terminal' ? presentation.input[0] ?? subject : subject
  const exclusiveDiff = exclusiveDiffs(block.presentation)
  const ptcFact = !open && ptcSummary !== undefined && block.status !== 'error' && exclusiveDiff === undefined
  const timelineFact = open || block.status === 'error' ? undefined : timelineToolFact(block)
  const fact = block.status === 'error'
    ? firstLineOf(block.job !== undefined && block.job.status !== 'completed'
      ? block.job.detail ?? block.job.status
      : toolFailureFact(block.output, command, presentation.summary ?? '')).replace(/^error:\s*/iu, '')
    : ptcFact ? ptcSummary.text
      : timelineFact !== undefined ? timelineFact
        : exclusiveDiff === undefined ? '' : presentation.summary ?? ''
  // The fact continues the sentence the row already is — `Read file · a.ts ·
  // no such file` — rather than sitting against the right edge, where it read
  // as a separate column that belonged to no row in particular. It is reserved
  // first so a long subject cannot push it off; a failure gets the larger
  // share, because its fact is the reason the reader stopped.
  const factShare = block.status === 'error' ? 0.5 : ptcFact ? (ptcSummary.hasError ? 0.5 : 0.45) : 1 / 3
  const factRoom = Math.min(visibleWidth(fact), Math.floor(Math.max(1, room) * factShare))
  const afterFact = Math.max(1, room - (factRoom === 0 ? 0 : factRoom + ROW_JOIN.length))
  const labelRoom = descriptionLed ? 0 : Math.min(visibleWidth(label), afterFact)
  const detailRoom = descriptionLed ? afterFact : afterFact - labelRoom - ROW_JOIN.length
  const labelText = descriptionLed ? '' : truncateToWidth(label, Math.max(1, labelRoom))
  const pathSubject = ['read', 'write', 'edit'].includes(block.name)
  const displaySubject = pathSubject ? stripWorkspacePrefix(subject, block.presentation?.cwd) : subject
  const detailText = displaySubject === '' || detailRoom < (descriptionLed ? 1 : 8) ? ''
    : pathSubject ? shortPath(displaySubject, detailRoom) : truncateToWidth(displaySubject, detailRoom)
  const tailText = fact === '' || factRoom === 0 ? '' : truncateToWidth(fact, factRoom)
  const styledLabel = labelText === '' ? '' : theme.fg('toolLabel', labelText)
  const joiner = theme.fg('dim', ROW_JOIN)
  const styledDetail = detailText === '' ? '' : (descriptionLed ? '' : joiner) + theme.fg('muted', detailText)
  const styledTailJoin = tailText === '' ? '' : joiner
  // A failure is the one line in a run that has to stay findable while scrolling
  // past, so its fact carries the error colour rather than the row's dim.
  const tail = tailText === '' ? '' : block.status === 'error' || (ptcFact && ptcSummary.hasError) ? theme.fg('error', tailText)
    : presentation.diffStats === undefined ? theme.dim(tailText)
      : truncateToWidth(paintDiffStats(presentation.diffStats.added, presentation.diffStats.removed, theme), factRoom)
  return [padToWidth(truncateToWidth(head + styledLabel + styledDetail + styledTailJoin + tail, Math.max(1, width - 2)), width)]
}

/** Separator between a process subject and its outcome. */
const ROW_JOIN = ' · '

/** Tools whose `description` argument says what a command was for. */
const COMMAND_TOOL = /^(bash|shell|pwsh|exec)$/

/**
 * What a call acted on, as one line.
 *
 * A shell call carries a `description` written for exactly this purpose, and it
 * reads as intent where the command reads as plumbing: `Show recent commits and
 * status` rather than `cd /long/path && git log --oneline -15 && echo ---`. The
 * command stays reachable by opening the row. Everything else reads its
 * argument fields in the shared order, then any string argument at all — a
 * skill call's only argument is `name` — and finally the card's own title when
 * it says something the label does not.
 */
function toolRowSubject(
  block: Extract<Block, { kind: 'tool' }>,
  presentation: { title?: string; input: readonly string[] },
  label: string,
): string {
  const args = toolArgsObject(block.args)
  const call = block.presentation?.call
  if (COMMAND_TOOL.test(block.name) || call?.card === 'terminal') {
    const description = args?.['description'] ?? (call?.card === 'terminal' ? call.description : undefined)
    if (typeof description === 'string' && description.trim() !== '') return firstLineOf(description)
  }
  const fromFields = toolArgSubject(block.args, block.partial === true)
  if (fromFields !== '') return firstLineOf(fromFields)
  if (args !== undefined) {
    for (const value of Object.values(args)) {
      if (typeof value === 'string' && value.trim() !== '') return firstLineOf(value)
    }
  }
  // A card's first input line is the tool's own idea of what the call was — a
  // terminal card puts the command there and its title is only the tool name.
  const fromCard = call === undefined ? '' : firstLineOf(presentation.input[0] ?? '')
  if (fromCard !== '') return fromCard
  const title = presentation.title
  if (title === undefined || title === block.name) return ''
  // `Read src/x.ts` under a `Read file` label would say the verb twice.
  const verb = label.split(' ')[0] ?? ''
  return firstLineOf(verb !== '' && title.startsWith(verb + ' ') ? title.slice(verb.length + 1) : title)
}

/** Keep file line numbers outside tokenization and wrapping, including continuation rows. */
function readContentLines(view: Extract<ToolResultView, { card: 'read' }>, theme: Theme, width: number, error: boolean): string[] {
  const language = toolPayloadLanguage('read', view.path)
  const source = view.lines.map(line => line.text)
  const painted = language === undefined
    ? source.map(line => theme.fg(error ? 'error' : 'toolOutput', line))
    : highlightedLines(source, language, theme, error ? 'error' : undefined)
  const digits = view.lines.reduce((max, line) => Math.max(max, String(line.number).length), 1)
  // Extremely narrow windows retain the file text rather than spending their
  // final cell on a gutter. Ordinary widths reserve the same column on every row.
  const gutter = width > digits + 2 ? digits + 2 : 0
  return view.lines.flatMap((line, index) => wrapCode(painted[index] ?? '', Math.max(1, width - gutter)).map((row, part) => {
    const number = part === 0 ? String(line.number).padStart(digits) + '  ' : ' '.repeat(gutter)
    return (gutter === 0 ? '' : theme.fg('dim', number)) + row
  }))
}

/** Results are plain output unless a read explicitly identifies source code. */
function toolOutputLines(block: Extract<Block, { kind: 'tool' }>, output: readonly string[], subject: string, theme: Theme, width: number): string[] {
  const result = block.presentation?.result
  if (result?.card === 'read') return readContentLines(result, theme, width, block.status === 'error')
  const language = block.name === 'read' && result === undefined ? toolPayloadLanguage('read', subject) : undefined
  const painted = language === undefined
    ? output.map(line => theme.fg(block.status === 'error' ? 'error' : 'toolOutput', line))
    : highlightedLines(output, language, theme, block.status === 'error' ? 'error' : undefined)
  return painted.flatMap(line => language === undefined ? wrapTextStable(line, width) : wrapCode(line, width))
}

/** Tool content shared by a running turn and a completed turn opened for reading. */
function toolBlockLines(
  block: Extract<Block, { kind: 'tool' }>,
  theme: Theme,
  width: number,
  mode: 'preview' | 'full' | 'details' = 'preview',
  detailsKey = 'Alt+O',
  showTitle = true,
): string[] {
  const full = mode !== 'preview'
  const presentation = renderTool({
    name: block.name, arguments: prettyArgs(block.args), output: block.output,
    status: block.status, expanded: full,
    ...(block.partial === true ? { partial: true } : {}),
    ...(block.presentation === undefined ? {} : { presentation: block.presentation }),
  })
  const args = toolArgsObject(block.args)
  const call = block.presentation?.call
  const result = block.presentation?.result
  const programInput = presentation.inputKind === 'code'
  const shell = COMMAND_TOOL.test(block.name) || call?.card === 'terminal'
  const read = block.name === 'read' || result?.card === 'read'
  const diffs = exclusiveDiffs(block.presentation)
  const padding = width > 8 && !showTitle ? 4 : width > 4 ? 2 : 0
  const nest = block.parentCallId === undefined || width < 10 ? 0 : 2
  const room = Math.max(1, width - padding - (width > 4 ? 2 : 0) - nest)
  const subject = toolArgSubject(block.args, block.partial === true)
    || (result?.card === 'read' ? result.path : '')
    || (args === undefined ? '' : Object.values(args).find(value => typeof value === 'string') as string | undefined) || ''
  const command = call?.card === 'terminal' ? call.title
    : typeof args?.['command'] === 'string' ? args['command'] : subject
  const title = shell ? `$ ${command}`
    : call?.card === 'generic' || call?.card === 'diff' ? call.title
    : !read && presentation.title !== undefined && presentation.title !== block.name ? presentation.title
    : `${block.name}${subject === '' ? '' : ` ${subject}`}`
  // Commands and their output use plain ink; only identified file content is tokenized.
  const titleInk = block.status === 'error' ? 'error' : 'toolTitle'
  const rows = showTitle || mode !== 'details' && shell && command !== ''
    ? wrapTextStable(theme.bold(theme.fg(titleInk, title)), room) : []
  if (!showTitle && mode !== 'details' && result?.card === 'read' && result.lines.length > 0) {
    rows.push(...wrapTextStable(theme.dim(`${result.path} · ${result.lines[0]!.number}–${result.lines.at(-1)!.number} / ${result.totalLines}`), room))
  }
  let body: string[] = []
  if (mode === 'details') {
    let input = block.args
    try { input = JSON.stringify(JSON.parse(input), undefined, 2) } catch { /* Partial arguments retain their received text. */ }
    const output = presentation.output.length > 0 ? presentation.output : block.output.split('\n')
    const outputRows = diffs !== undefined
      ? wrapPaintedDiffRows(alignFileDiffs(diffs), theme, room)
      : toolOutputLines(block, output, subject, theme, room)
    body = [
      ...wrapTextStable(theme.fg('dim', theme.text('Input')), room),
      ...(programInput
        ? highlightedLines(presentation.input, 'typescript', theme, undefined, room)
        : highlightedLines(input.split('\n'), 'json', theme, undefined, room)),
      '', ...wrapTextStable(theme.fg('dim', theme.text('Output')), room),
      ...outputRows,
    ]
    if (programInput) {
      body.push('')
      appendAll(body, wrapTextStable(theme.dim(theme.text('Raw arguments')), room))
      appendAll(body, highlightedLines(input.split('\n'), 'json', theme, undefined, room))
    }
    // Keep the tool's rich presentation, but expose received text it replaced.
    if (block.output !== '' && (diffs !== undefined || block.output !== output.join('\n'))) {
      body.push('')
      appendAll(body, wrapTextStable(theme.dim(theme.text('Raw result')), room))
      for (const line of block.output.split('\n')) {
        appendAll(body, wrapTextStable(theme.fg(block.status === 'error' ? 'error' : 'toolOutput', line), room))
      }
    }
  } else if (diffs !== undefined) {
    body = wrapPaintedDiffRows(alignFileDiffs(diffs), theme, room)
    if (block.status === 'error' && block.output !== '') appendAll(body, wrapTextStable(theme.fg('error', block.output), room))
  } else if (full || !read || block.status === 'error') {
    const output = toolOutputLines(block, presentation.output, subject, theme, room)
    const input = presentation.input.length > 0 && !shell && !read && (call?.card === 'generic' || (call === undefined && !/^(grep|glob|find|ls|search|write|edit)$/.test(block.name)))
      ? presentation.input.flatMap(line => wrapCode(theme.fg('toolOutput', line), room))
      : []
    if (programInput) {
      body = [
        ...wrapTextStable(theme.dim(theme.text('Input')), room),
        ...highlightedLines(presentation.input, 'typescript', theme, undefined, room),
        ...(output.length === 0 ? [] : ['', ...wrapTextStable(theme.dim(theme.text('Output')), room), ...output]),
      ]
    } else body = [...input, ...output]
    // Writes carry their content in arguments before the result arrives.
    if (body.length === 0 && block.name === 'write' && typeof args?.['content'] === 'string') {
      body = highlightedLines(args['content'].split('\n'), toolPayloadLanguage('write', subject) ?? 'text', theme, undefined, room)
    }
  }
  while (body.length > 0 && stripAnsi(body[body.length - 1]!).trim() === '') body.pop()
  const limit = full || diffs !== undefined ? body.length : shell ? 5
    : /^(grep|search)$/.test(block.name) ? 15 : /^(glob|find|ls)$/.test(block.name) ? 20 : 10
  const omitted = Math.max(0, body.length - limit)
  if (omitted > 0) {
    body = shell ? body.slice(-limit) : body.slice(0, limit)
    const shortcut = detailsKey === 'Disabled' ? '' : ` · ${detailsKey}: Expand`
    const hint = theme.fg('dim', `… ${omitted} ${shell ? 'earlier' : 'more'} lines${shortcut}`)
    if (shell) body.unshift(...wrapTextStable(hint, room))
    else body.push(...wrapTextStable(hint, room))
  }
  if (!full && read && block.status !== 'error' && block.output !== '' && detailsKey !== 'Disabled') {
    body.push(...wrapTextStable(theme.fg('dim', `${detailsKey}: Expand result`), room))
  }
  if (full && diffs === undefined && block.status === 'error' && call?.card === 'diff') {
    rows.push('')
    appendAll(rows, wrapPaintedDiffRows(alignFileDiffs(call.diffs), theme, room))
  }
  if (body.length > 0) {
    if (rows.length > 0) rows.push('')
    for (const row of body) rows.push(row)
  }
  const exitReportedByJob = result?.card === 'terminal' && result.exitCode !== undefined
    && block.job?.detail === `exit code: ${result.exitCode}`
  if (!showTitle && mode !== 'details' && presentation.summary && !exitReportedByJob && (result?.card === 'terminal' || result?.card === 'search')) {
    appendAll(rows, wrapTextStable(theme.dim(presentation.summary), room))
  }
  if (block.status === 'error') rows.push(...wrapTextStable(theme.fg('error', 'Tool failed'), room))
  if (block.job !== undefined) {
    // The settlement line belongs to the call, not to its output: without a gap
    // it reads as one more line of whatever the command printed.
    if (rows.length > 0) rows.push('')
    rows.push(...wrapTextStable(theme.fg(
      block.status === 'error' ? 'error' : 'muted',
      `Job ${block.job.id} · ${block.job.detail ?? block.job.status}`,
    ), room))
  }
  const bg = block.status === 'running' ? 'toolPendingBg' : block.status === 'error' ? 'toolErrorBg' : 'toolSuccessBg'
  return ['', ...rows, ''].map(row => paintSurface(theme, bg, 'toolOutput', padToWidth(' '.repeat(padding + nest) + row, width)))
}

function firstLineOf(text: string): string {
  for (const line of text.split('\n')) {
    const trimmed = line.trim()
    if (trimmed !== '') return trimmed
  }
  return ''
}

/** Latest stable paragraph heading; streaming fragments never flicker into the preview. */
function reasoningPreview(block: Extract<Block, { kind: 'assistant' }>): string {
  const paragraphs = block.reasoning.replace(/\r\n/g, '\n').split(/\n[ \t]*\n/)
  for (let index = paragraphs.length - 1; index >= 0; index--) {
    const paragraph = paragraphs[index]!
    if (block.streaming && index === paragraphs.length - 1 && !paragraph.includes('\n')) continue
    const first = firstLineOf(paragraph)
    if (first !== '') return first
  }
  return ''
}

function reasoningSummaryRow(block: Extract<Block, { kind: 'assistant' }>, theme: Theme, width: number, previewVisible = true): string {
  const paddingX = width > ASSISTANT_PADDING_X * 2 ? ASSISTANT_PADDING_X : 0
  const maxWidth = Math.max(1, width - paddingX * 2)
  const preview = previewVisible ? reasoningPreview(block) : ''
  const heading = theme.text('Thinking')
  const styledHead = theme.fg('dim', SYMBOL.folded) + ' ' + theme.italic(theme.fg('thinkingLabel', heading))
  const styled = preview === ''
    ? styledHead
    : styledHead + theme.fg('dim', ROW_JOIN) + theme.italic(theme.fg('thinkingText', preview))
  return assistantContentLines([truncateToWidth(styled, maxWidth)], width, paddingX)[0] ?? ''
}

// The header animates independently. A payload is immutable until a new tool
// block replaces it, so search and disclosure can share the same detail rows.
const toolDetailsCache = new WeakMap<Block, { key: string; lines: readonly string[] }>()

/** A disclosure header stays small; complete tool payloads are laid out only on demand. */
function toolDisclosureLines(block: Extract<Block, { kind: 'tool' }>, theme: Theme, width: number, open: boolean, detailsKey = 'Alt+O', spinnerFrame = 0, raw = false, ptcSummary?: PtcSubcallSummary): string[] {
  const rows = toolRowLine(block, theme, width, spinnerFrame, open, open ? undefined : ptcSummary)
  if (!open) return rows
  const key = [theme.key, width, raw, detailsKey].join('\0')
  let details = toolDetailsCache.get(block)
  if (details?.key !== key) {
    details = { key, lines: toolBlockLines(block, theme, width, raw ? 'details' : 'full', detailsKey, false) }
    toolDetailsCache.set(block, details)
  }
  appendAll(rows, details.lines)
  return rows
}

function reasoningDisclosureLines(block: Extract<Block, { kind: 'assistant' }>, theme: Theme, width: number, open: boolean, mathMode: import('../chrome/math.ts').MathMode = 'auto', previewVisible = true): string[] {
  if (!open) return [reasoningSummaryRow(block, theme, width, previewVisible)]
  const indent = width > 8 ? 2 : 0
  const header = `  ${theme.fg('dim', SYMBOL.unfolded)} ${theme.italic(theme.fg('thinkingLabel', theme.text('Thinking')))}`
  return [padToWidth(truncateToWidth(header, Math.max(1, width - 2)), width),
    ...openReasoningLines(block, theme, width - indent, mathMode).map(line => ' '.repeat(indent) + line)]
}

/** Thinking uses the same quiet Markdown style throughout the turn. */
function openReasoningLines(block: Extract<Block, { kind: 'assistant' }>, theme: Theme, width: number, mathMode: import('../chrome/math.ts').MathMode = 'auto'): string[] {
  return assistantMarkdown(block.reasoning, theme, width, { color: 'thinkingText', italic: true, mathMode }, block.streaming)
}

interface GroupRenderContext {
  blocks: readonly Block[]
  options: ViewOptions
  theme: Theme
  themeName: ThemeName
  depth: ColorDepth
  width: number
  matches: ReadonlyMap<number, readonly TranscriptSearchMatch[]>
  /** Thoughts the reader has opened past the transcript's folded default. */
  openedThoughts: ReadonlySet<string>
  /**
   * Only running tool rows use the current animation frame.
   */
  spinnerFrame: number
  /** Collapsed `run_code` sub-call counts keyed by parent call ID. */
  ptcSummaries: ReadonlyMap<string, PtcSubcallSummary>
}

/** The block indexes a run shows as rows, in order: its members, then the thought it took from its answer. */
function groupMembers(group: ProcessGroup): number[] {
  const members: number[] = []
  for (let at = group.start; at < (group.answer ?? group.until); at += 1) members.push(at)
  if (group.tookThought && group.answer !== undefined) members.push(group.answer)
  return members
}

/**
 * One member of a run, as a row or opened in place.
 *
 * `thoughtOnly` is the step that answered: the run took its thought as the
 * last row and its words are the answer painted below the run, so the run
 * paints the thought and nothing else.
 */
function groupMemberLines(
  index: number,
  context: GroupRenderContext,
  thoughtOnly = false,
): string[] {
  const { blocks, options, theme, width } = context
  const block = blocks[index]!
  // Search must reveal a match even when it falls outside a tool's normal preview.
  const full = block.kind === 'tool' && (options.toolsExpanded === true || context.matches.has(index) || options.expandedTools?.has(block.callId) === true)
  const raw = block.kind === 'tool' && (options.toolsExpanded === true || options.rawTools?.has(block.callId) === true || context.matches.has(index))
  const thinkingOpen = options.hideThinking === false
    || options.transcriptView === 'detailed'
    || (block.kind === 'assistant' && (context.openedThoughts.has(reasoningKey(block)) || context.matches.has(index)))
  const ptcSummary = block.kind === 'tool' && !full ? context.ptcSummaries.get(block.callId) : undefined
  const signature = [width, options.colors, context.depth, context.themeName, terminalKey(options), options.mathMode, options.mermaidMode, options.linkScope ?? '', thoughtOnly, full, raw, options.toolDetailsKey, thinkingOpen, options.hideThinking !== false, options.transcriptView ?? 'standard', ptcSummary?.text ?? '', ptcSummary?.hasError ?? false].join('\0')
  const cached = groupMemberCache.get(block)
  let lines: readonly string[]
  if (cached?.signature === signature) lines = cached.lines
  else {
    lines = block.kind === 'tool' ? toolDisclosureLines(block, theme, width, full, options.toolDetailsKey, -1, raw, ptcSummary)
      : block.kind === 'assistant' ? thoughtOnly
        ? reasoningDisclosureLines(block, theme, width, thinkingOpen, options.mathMode, options.transcriptView !== 'compact' || block.streaming)
        : blockLines(block, theme, width, {
          mathMode: options.mathMode ?? 'auto',
          mermaidMode: options.mermaidMode ?? 'auto',
          ...(options.resolveLink === undefined ? {} : { resolveLink: options.resolveLink }),
          ...(options.linkScope === undefined ? {} : { linkScope: options.linkScope }),
          hideThinking: options.hideThinking !== false,
          thinkingOpen,
          processDisclosure: true,
        })
      : block.kind === 'notice' ? blockLines(block, theme, width) : []
    groupMemberCache.set(block, { signature, lines })
  }
  const painted = [...lines]
  if (options.selectedProcess === index && painted.length > 0) {
    painted[0] = theme.fg('accent', '❯') + sliceCells(painted[0]!, 1, Math.max(0, width - 1))
  }
  return painted
}

/** Apply search ink to a fresh viewport, leaving the cached document untouched. */
function paintSearchWindow(
  lines: string[],
  transcript: TranscriptBody,
  first: number,
  end: number,
  frameStart: number,
  theme: Theme,
): void {
  for (const [block, hits] of transcript.matches) {
    const start = transcript.blockStarts[block]!
    const until = Math.min(end, transcript.blockStarts[block + 1] ?? transcript.lines.length)
    if (start >= end || until <= first) continue
    // A single expanded tool can contain thousands of matching rows.
    let lo = 0
    let hi = hits.length
    while (lo < hi) {
      const mid = (lo + hi) >>> 1
      if (start + hits[mid]!.row < first) lo = mid + 1
      else hi = mid
    }
    while (lo < hits.length) {
      const row = hits[lo]!.row
      if (start + row >= until) break
      const from = lo++
      while (lo < hits.length && hits[lo]!.row === row) lo++
      const at = frameStart + start + row - first
      lines[at] = inverseSpans(lines[at]!, hits.slice(from, lo), theme)
    }
  }
}

/**
 * Invert the given display-cell spans of one rendered row.
 *
 * `sliceCells` is what makes this safe for CJK, emoji, and combining marks: the
 * spans are in display cells, which is the only measure the reader's eye agrees
 * with. Offsets computed from string indexes land mid-glyph and shear the row.
 */
function inverseSpans(line: string, spans: readonly { start: number; width: number }[], theme: Theme): string {
  const plain = stripAnsi(line)
  const total = visibleWidth(plain)
  // Merge overlapping spans, then walk them left to right so no cell is painted
  // twice and the untouched gaps keep their original styling.
  const ordered = [...spans].sort((left, right) => left.start - right.start)
  const merged: { start: number; width: number }[] = []
  for (const span of ordered) {
    const last = merged.at(-1)
    const end = span.start + span.width
    if (last !== undefined && span.start <= last.start + last.width) {
      last.width = Math.max(last.width, end - last.start)
    } else merged.push({ start: span.start, width: span.width })
  }
  let out = ''
  let at = 0
  for (const span of merged) {
    const start = Math.max(at, Math.min(span.start, total))
    const end = Math.min(total, Math.max(start, span.start + span.width))
    if (start > at) out += sliceCells(line, at, start - at)
    if (end > start) out += theme.inverse(sliceCells(line, start, end - start))
    at = end
  }
  if (at < total) out += sliceCells(line, at, total - at)
  return out
}

/**
 * Highlight a payload once, then wrap it.
 *
 * Every caller goes through this so no tool view can quietly fall back to
 * per-line painting — the shape that produced a single highlighted row above a
 * block of plain ones.
 */
function highlightedLines(
  lines: readonly string[],
  language: string,
  theme: Theme,
  errorInk: ThemeColor | undefined,
  width?: number,
): string[] {
  const highlighted = highlightToolText(lines.join('\n'), language, theme)
  const rows = highlighted.map(line => errorInk === undefined ? line : theme.fg(errorInk, line))
  return width === undefined ? rows : rows.flatMap(line => wrapCode(line, width))
}

/** A notice that reports on the run's work, as one of its rows. */
function processNoticeLine(block: Extract<Block, { kind: 'notice' }>, theme: Theme, width: number, indent: string): string {
  const color = block.level === 'error' ? 'error' : 'muted'
  const head = indent + (block.level === 'error' ? theme.fg(color, SYMBOL.error) + ' ' : '')
  const room = processRoom(width, head)
  return padToWidth(truncateToWidth(head + theme.fg(color, truncateToWidth(block.text.split('\n')[0] ?? '', room)), Math.max(1, width - 2)), width)
}

/**
 * Rows of a run live across frames, so they are kept per block the same way a
 * top-level block's rows are: a streamed token re-lays the frame without
 * re-laying every call the run already made.
 */
const groupMemberCache = new WeakMap<Block, { signature: string; lines: readonly string[] }>()

/** Collapsed process rows share spacing before and after an assistant reply. */
function compactProcessRow(index: number, context: GroupRenderContext, thoughtOnly = false): boolean {
  const block = context.blocks[index]
  const { options } = context
  if (block?.kind === 'notice') return block.process !== undefined && block.framed !== true
  if (block?.kind === 'tool') {
    return options.toolsExpanded !== true && !options.expandedTools?.has(block.callId) && !context.matches.has(index)
  }
  return block?.kind === 'assistant' && block.interrupted !== true && (thoughtOnly || block.text === '')
    && options.hideThinking !== false && !context.openedThoughts.has(reasoningKey(block)) && !context.matches.has(index)
}

/** Flat chronological content, shared by live and opened turns. */
function processGroupBody(group: ProcessGroup, context: GroupRenderContext): { lines: string[]; offsets: Map<number, number>; spans: { index: number; start: number; end: number }[] } {
  const lines: string[] = []
  const offsets = new Map<number, number>()
  const spans: { index: number; start: number; end: number }[] = []
  for (const index of groupMembers(group)) {
    const thoughtOnly = index === group.answer && group.tookThought
    const rows = groupMemberLines(index, context, thoughtOnly)
    if (rows.length > 0 && lines.length > 0 && (!compactProcessRow(index, context, thoughtOnly) || !compactProcessRow(index - 1, context))) lines.push('')
    offsets.set(index, lines.length)
    if (context.blocks[index]?.kind === 'tool') spans.push({ index, start: lines.length, end: lines.length + rows.length })
    for (const row of rows) lines.push(row)
  }
  return { lines, offsets, spans }
}

/** A completed turn's duration and failure count remain visible when folded. */
function processGroupHeader(group: ProcessGroup, theme: Theme, width: number, elapsed?: string, expandKey = 'Ctrl+O'): string[] {
  const label = elapsed === undefined ? theme.text('Worked') : theme.text('Worked for {elapsed}', { elapsed })
  const failure = group.failures === 0 ? '' : theme.fg('error', ' · ' + theme.text('{count} failed', { count: group.failures }))
  const labelRoom = Math.max(1, width - 6 - visibleWidth(failure))
  const summary = `  ${theme.fg('dim', SYMBOL.folded)} ${theme.fg('muted', truncateToWidth(label, labelRoom))}${failure}`
  const hint = ' · ' + theme.text('{key} to expand', { key: expandKey })
  const suffix = expandKey !== 'Disabled' && visibleWidth(summary) + visibleWidth(hint) <= width - 2
    ? theme.fg('dim', hint) : ''
  return [padToWidth(truncateToWidth(summary + suffix, Math.max(1, width - 2)), width)]
}

/** Per-turn performance detail under the final run of a completed turn. */
function turnUsageLine(usage: TurnUsageTotals, theme: Theme, width: number): string {
  const prompt = usage.uncachedInputTokens + usage.cacheReadTokens + usage.cacheWriteTokens
  const cacheHit = prompt > 0 && usage.cacheReadTokens > 0
    ? Math.round(usage.cacheReadTokens / prompt * 100) : undefined
  const parts = [
    `${formatTokens(prompt)} in`,
    ...(cacheHit === undefined ? [] : [`${cacheHit}% cache`]),
    `${formatTokens(usage.outputTokens)} out`,
  ]
  const text = `${theme.text('Usage')} · ${parts.join(' · ')}`
  return padToWidth(truncateToWidth(`  ${theme.fg('dim', text)}`, Math.max(1, width - 2)), width)
}

/**
 * Render a block for the transcript or plain printer. Full output is available
 * to direct callers; turn inspection uses previews. omitReasoning excludes
 * thinking already drawn by a run.
 */
export function blockLines(
  block: Block,
  theme: Theme,
  width: number,
  { toolsExpanded = false, omitReasoning = false, toolDetailsKey = 'Alt+O', mathMode = 'auto', mermaidMode = 'auto',
    resolveLink, linkScope, spinnerFrame = 0,
    hideThinking = false, thinkingOpen = false, processDisclosure = false, rawTool = false, expandedOutput = false, outputExpandKey = 'Ctrl+O', settledReasoningPreview = true }: {
    expandedOutput?: boolean
    /** Key that opens a folded command result; it is not the per-call detail key. */
    outputExpandKey?: string
    toolsExpanded?: boolean
    omitReasoning?: boolean
    toolDetailsKey?: string
    mathMode?: import('../chrome/math.ts').MathMode
    mermaidMode?: import('../chrome/mermaid.ts').MermaidMode
    resolveLink?: (href: string) => string | undefined
    linkScope?: string
    spinnerFrame?: number
    hideThinking?: boolean
    thinkingOpen?: boolean
    processDisclosure?: boolean
    rawTool?: boolean
    /** Whether a settled folded thought shows its first-line preview. */
    settledReasoningPreview?: boolean
  } = {},
): string[] {
  if (block.kind === 'user') return userBubble(block.text, theme, width)
  if (block.kind === 'assistant') {
    const lines: string[] = []
    if (block.reasoning !== '' && !omitReasoning) {
      const collapsed = hideThinking && !thinkingOpen
      const preview = settledReasoningPreview || block.streaming
      appendAll(lines, processDisclosure ? reasoningDisclosureLines(block, theme, width, !collapsed, mathMode, preview) : collapsed
        ? [reasoningSummaryRow(block, theme, width, preview)]
        : openReasoningLines(block, theme, width, mathMode))
      if (block.text !== '') lines.push('')
    }
    if (block.text === '' && block.reasoning === '' && block.streaming) {
      const paddingX = width > ASSISTANT_PADDING_X * 2 ? ASSISTANT_PADDING_X : 0
      appendAll(lines, assistantContentLines([theme.fg('dim', '…')], width, paddingX))
    } else if (block.text !== '') {
      appendAll(lines, assistantMarkdown(block.text, theme, width, {
        ...(hasExplicitTextColor(theme) ? { color: 'text' as const } : {}),
        mathMode,
        mermaidMode,
        ...(resolveLink === undefined ? {} : { resolveLink }),
        ...(linkScope === undefined ? {} : { linkScope }),
      }, block.streaming))
    }
    if (block.interrupted === true) {
      const paddingX = width > ASSISTANT_PADDING_X * 2 ? ASSISTANT_PADDING_X : 0
      appendAll(lines, assistantContentLines([theme.fg('dim', '· ' + theme.text('interrupted'))], width, paddingX))
    }
    return lines
  }
  if (block.kind === 'tool') {
    return processDisclosure ? toolDisclosureLines(block, theme, width, toolsExpanded, toolDetailsKey, spinnerFrame, rawTool)
      : toolBlockLines(block, theme, width, toolsExpanded ? 'full' : 'preview', toolDetailsKey)
  }
  if (block.kind === 'workspace') return workspaceBlockLines(block, theme, width, toolsExpanded)
  if (block.kind === 'commandOutput') {
    return renderCommandOutput(block.command, block.text, theme, width, {
      ...(block.surface === undefined ? {} : { surface: block.surface }),
      expanded: expandedOutput,
      ...(expandedOutput ? {} : { expandKey: outputExpandKey }),
    })
  }
  if (block.kind === 'aside') {
    // One tinted strip when closed, one padded slab when opened — the same fold
    // a long command result uses, on its own mauve surface so a side answer
    // never blends into the main conversation's prose.
    const inset = width > 4 ? 2 : 0
    const room = Math.max(1, width - inset * 2)
    const pad = ' '.repeat(inset)
    const marker = expandedOutput ? SYMBOL.unfolded : SYMBOL.folded
    const label = theme.fg('dim', marker) + ' ' + theme.bold(theme.fg('customMessageLabel', '/btw')) + ' ' + theme.fg('toolTitle', block.question)
    const paint = (line: string): string =>
      paintSurface(theme, 'asideBg', 'toolOutput', padToWidth(line === '' ? '' : pad + line, width))
    if (expandedOutput) {
      const body = renderMarkdown(block.text, theme, room).map(line => truncateToWidth(line, room))
      return ['', truncateToWidth(label, room), '', ...body, ''].map(paint)
    }
    const hint = theme.fg('dim', ` · ${outputExpandKey}: Expand`)
    return [paint(truncateToWidth(label + hint, room))]
  }
  if (block.kind === 'shell') return renderShell(block, theme, width)
  if (block.boundary === true) return [renderTranscriptBoundary(block.text, theme, width)]
  if (block.process !== undefined && block.framed !== true) {
    return [processNoticeLine(block, theme, width, width > ASSISTANT_PADDING_X * 2 ? ' '.repeat(ASSISTANT_PADDING_X) : '')]
  }
  if (block.detail !== undefined) {
    const head = '  ' + theme.fg('dim', block.text)
    return expandedOutput
      ? [truncateToWidth(head, width), '', ...renderMarkdown(block.detail, theme, Math.max(1, width - 4)).map(line => '  ' + line)]
      : [truncateToWidth(head + theme.fg('dim', ' · ' + outputExpandKey + ': ' + theme.text('Expand')), width)]
  }
  if (block.framed !== true) {
    const prefix = '  '
    const continuation = ' '.repeat(visibleWidth(prefix))
    const tone = block.level === 'error' ? 'error' : block.level === 'warning' ? 'warning' : 'dim'
    const text = block.text === 'interrupted' ? theme.text(block.text) : block.text
    return wrapTextStable(text, Math.max(1, width - visibleWidth(prefix))).map((line, index) =>
      truncateToWidth((index === 0 ? prefix : continuation) + theme.fg(tone, line), width))
  }
  const state = block.level === 'error' ? 'error' : block.level === 'warning' ? 'warning' : 'info'
  const paint = (text: string): string => theme.fg(
    block.level === 'error' ? 'error' : block.level === 'warning' ? 'warning' : 'dim',
    text,
  )
  const wrapped = wrapTextStable(block.text, Math.max(1, width - 4))
  const title = paint(wrapped[0] ?? '')
  return renderFramedBlock({
    header: title,
    state,
    width,
    lines: wrapped.slice(1).map(paint),
    applyBg: false,
  }, theme)
}

/** Why the transcript was replaced. */
export type TranscriptSeam = 'session-opened' | 'cleared'

/** Source labels for the reasons a new transcript begins. */
const SEAM_LABELS: Record<TranscriptSeam, string> = {
  'session-opened': 'session opened · earlier output retained',
  cleared: 'transcript cleared · earlier output retained',
}

/** The row that separates two documents in the terminal's history. */
export function transcriptSeam(reason: TranscriptSeam): Block {
  return { kind: 'notice', level: 'info', text: SEAM_LABELS[reason], boundary: true }
}

/**
 * The seam where the transcript was replaced.
 *
 * This row exists because the earlier output is still in the terminal's own
 * scrollback and stays there. Without it, scrolling up walks into rows that
 * describe a document the live view no longer holds and nothing says why. The
 * label names the cause; the rules are chrome, not a message about anything.
 */
function renderTranscriptBoundary(label: string, theme: Theme, width: number): string {
  if (width <= 0) return ''
  const text = theme.text(label)
  const labelText = theme.fg('dim', text)
  const rule = theme.fg('border', BOX.horizontal)
  // A terminal too narrow for a rule on either side still gets the label, since
  // the label is the part that carries the fact.
  const room = width - visibleWidth(text) - 2
  if (room < 2) return truncateToWidth(labelText, Math.max(1, width))
  const left = Math.floor(room / 2)
  return rule.repeat(left) + ' ' + labelText + ' ' + rule.repeat(room - left)
}

/**
 * Rendered rows of every block, as the search index sees them.
 *
 * The searchable text used to be the block's source (`blockSearchText`), which is
 * not what the reader is looking at: Markdown source carries `**` and backticks,
 * a table is one source line but several rendered rows, and a folded run hides
 * rows that the source still contains. Matching rendered rows is the only way the
 * reported hit and the painted span agree.
 *
 * Plain text only — the caller strips SGR — and cached on the block array, which
 * is replaced rather than mutated whenever the transcript changes.
 */
const RENDERED_BLOCK_CACHE_MAX_KEYS = 8
const searchableRows = new WeakMap<Block, { key: string; source: SearchableBlock }>()
const renderedBlockCache = new WeakMap<readonly Block[], Map<string, readonly SearchableBlock[]>>()

interface SearchLayoutOptions {
  language?: import('../locale/index.ts').UiLanguage
  width: number
  colors?: boolean
  themeName?: ThemeName
  terminal?: TerminalColors
  compactLinks?: boolean
  colorDepth?: ColorDepth
  mathMode?: import('../chrome/math.ts').MathMode
  mermaidMode?: import('../chrome/mermaid.ts').MermaidMode
  toolsExpanded?: boolean
  hideThinking?: boolean
  showFileChanges?: boolean
  expandedTools?: ReadonlySet<string>
  /** Expanded calls whose raw parameters and results are also visible. */
  rawTools?: ReadonlySet<string>
  expandedReasoning?: ReadonlySet<string>
  openedGroups?: ReadonlySet<string>
}

function searchProjection(options: SearchLayoutOptions) {
  const theme = createTheme(
    options.colors === true,
    options.colorDepth ?? 'truecolor',
    options.themeName ?? 'dark',
    options.terminal,
    options.language,
    options.compactLinks,
  )
  const key = [options.width, options.colors, options.colorDepth ?? 'truecolor', options.themeName,
    options.language, options.compactLinks, terminalColorsKey(options.terminal), options.mathMode, options.mermaidMode, options.showFileChanges !== false].join('\0')
  // A streaming append copies the array but keeps all settled block identities.
  const project = (block: Block, index: number): SearchableBlock => {
    const prior = searchableRows.get(block)
    if (prior?.key === key && prior.source.block === index) return prior.source
    const source = {
      block: index,
      lines: block.kind === 'workspace' && options.showFileChanges === false ? [] : renderedRows(block, theme, options).map(stripAnsi),
    }
    searchableRows.set(block, { key, source })
    return source
  }
  return { key, project }
}

/**
 * Let the host prepare common rows between opening search and the first key.
 * Leave unusually large payloads for an actual query, as one block cannot yield.
 */
export function* prepareSearchRows(state: TranscriptState, options: SearchLayoutOptions): Generator<void> {
  const { key, project } = searchProjection(options)
  if (renderedBlockCache.get(state.blocks)?.has(key)) return
  for (const [index, block] of state.blocks.entries()) {
    const size = block.kind === 'tool' ? block.args.length + block.output.length
      : block.kind === 'assistant' ? block.text.length + block.reasoning.length : Infinity
    if (size <= 16 * 1024) project(block, index)
    yield
  }
}

export function renderedBlocks(state: TranscriptState, options: SearchLayoutOptions): readonly SearchableBlock[] {
  const { key, project } = searchProjection(options)
  const existing = renderedBlockCache.get(state.blocks)
  const cached = existing?.get(key)
  if (cached !== undefined) {
    existing!.delete(key)
    existing!.set(key, cached)
    return cached
  }
  const blocks = state.blocks.map(project)
  const byKey = existing ?? new Map<string, readonly SearchableBlock[]>()
  while (byKey.size >= RENDERED_BLOCK_CACHE_MAX_KEYS) {
    byKey.delete(byKey.keys().next().value!)
  }
  byKey.set(key, blocks)
  if (existing === undefined) renderedBlockCache.set(state.blocks, byKey)
  return blocks
}

/** Plain rows one block contributes, without the search highlighting applied. */
function renderedRows(block: Block, theme: Theme, options: { width: number; mathMode?: import('../chrome/math.ts').MathMode; mermaidMode?: import('../chrome/mermaid.ts').MermaidMode }): string[] {
  return blockLines(block, theme, options.width, {
    processDisclosure: true, toolsExpanded: true, rawTool: true, thinkingOpen: true,
    expandedOutput: true, mathMode: options.mathMode ?? 'auto', mermaidMode: options.mermaidMode ?? 'auto',
  })
}

/** Plain text of one block, used by transcript search and match painting. */
export function blockSearchText(block: Block): string {
  if (block.kind === 'assistant') {
    return block.reasoning === '' ? block.text : `${block.reasoning}\n${block.text}`
  }
  if (block.kind === 'tool') return `${block.args}\n${block.output}${block.job === undefined ? '' : `\n${block.job.id} ${block.job.status} ${block.job.detail ?? ''}`}`
  if (block.kind === 'workspace') {
    // Only the served file paths are searchable; a turn whose summary the
    // host no longer holds contributes no path text.
    return block.summary?.files.map(file => file.display).join('\n') ?? `turn ${block.turn}`
  }
  if (block.kind === 'shell') return `${block.command}\n${block.output}`
  if (block.kind === 'notice' && block.detail !== undefined) return `${block.text}\n${block.detail}`
  return block.text
}

const FIT_WIDTH_CACHE_MAX = 8192
const fitWidthCache = new Map<string, number>()

function cachedVisibleWidth(line: string): number {
  const cached = fitWidthCache.get(line)
  if (cached !== undefined) return cached
  const width = visibleWidth(line)
  if (line.length <= 4096) {
    if (fitWidthCache.size >= FIT_WIDTH_CACHE_MAX) {
      // Evict oldest quarter instead of clearing the whole cache at once.
      let evict = FIT_WIDTH_CACHE_MAX >> 2
      for (const key of fitWidthCache.keys()) {
        fitWidthCache.delete(key)
        if (--evict <= 0) break
      }
    }
    fitWidthCache.set(line, width)
  }
  return width
}

let lastFittedFrame: { readonly width: number; readonly lines: readonly string[] } | undefined

function fitFrame(lines: string[], width: number, stablePrefix = 0): string[] {
  let fitted: string[] | undefined
  let start = Math.max(0, Math.min(lines.length, stablePrefix))
  if (lastFittedFrame !== undefined && lastFittedFrame.width === width) {
    const prev = lastFittedFrame.lines
    const limit = Math.min(lines.length, prev.length)
    while (start < limit && lines[start] === prev[start]) start += 1
  }
  for (let index = start; index < lines.length; index += 1) {
    const line = lines[index]!
    if (cachedVisibleWidth(line) <= width) continue
    fitted ??= lines.slice()
    fitted[index] = truncateToWidth(line, width)
  }
  const result = fitted ?? lines
  lastFittedFrame = { width, lines: result }
  return result
}

interface StickyHeaderTemplate {
  /** Offset from `transcriptStart + topPad`. */
  readonly start: number
  /** Offset from `transcriptStart + topPad`, or `undefined` when it extends to `body.length`. */
  readonly end: number | undefined
  readonly text: string
}

interface TranscriptBodyCheckpoint {
  startBlock: number
  lines: number
  disclosures: number
  runningSpinnerRows: number
  fileRegions: number
  foldMarks: number
  foldShapePrefix: string
  groups: number
  userTemplates: number
  lastUserBlockIndex: number
  toolTemplates: number
  previousBlock: Block | undefined
  liveFrom: number | undefined
}

interface TranscriptBodyCache {
  /** Block snapshot and state this entry was built from, for trailing-stream reuse. */
  blocks: readonly Block[]
  state: TranscriptState
  /** Prefix state before the last rendered unit. */
  checkpoint: TranscriptBodyCheckpoint | undefined
  groups: readonly ProcessGroup[]
  ptcSummaries: ReadonlyMap<string, PtcSubcallSummary>
  userTemplates: readonly StickyHeaderTemplate[]
  lastUserBlockIndex: number
  toolTemplates: readonly StickyHeaderTemplate[]
  fileRegions: readonly TranscriptFileRegion[]
  disclosures: readonly TranscriptDisclosure[]
  runningSpinnerRows: readonly number[]
  shiftedDisclosuresCache?: { offset: number; items: readonly TranscriptDisclosure[] }
  shiftedFileRegionsCache?: { offset: number; items: readonly TranscriptFileRegion[] }
  mathMode: import('../chrome/math.ts').MathMode | undefined
  mermaidMode: import('../chrome/mermaid.ts').MermaidMode | undefined
  toolDetailsKey: string | undefined
  /** Command outputs the reader opened, in block order. */
  expandedOutputs: string
  turnDetailsKey: string | undefined
  width: number
  colors: boolean
  depth: ColorDepth
  themeName: ThemeName
  terminalKey: string
  linkScope: string | undefined
  toolsExpanded: boolean
  expandedTools: string
  rawTools: string
  expandedReasoning: string
  hideThinking: boolean
  showFileChanges: boolean
  foldedReplies: boolean
  transcriptView: TranscriptViewMode
  collapseTiming: CollapseTiming
  performanceUsage: PerformanceUsageMode
  turnUsage: TranscriptState['turnUsage']
  openedGroups: string
  /** Normalized query controlling which disclosures are open. */
  searchKey: string
  /** A settled turn's length lands on its run's header without touching a block. */
  turnSpans: TranscriptState['turnSpans']
  /**
   * Whether a turn is running. The run a running turn is still adding to is
   * rendered flat and ungrouped, and it becomes a group when the turn ends, so
   * this is part of the shape. `setStatus` changes only this field, leaving the
   * block array's identity untouched — without it in the key, the second of
   * two status changes reused the first one's rows, and a live turn came back
   * folded, or a finished one came back flat.
   */
  status: TranscriptState['status']
  /**
   * The block the reader is being moved to, which forces its run open and
   * positions the viewport. It lives outside the block array too.
   */
  focusBlock: number | undefined
  selectedProcess: number | undefined
  /** Open/closed signature of every foldable surface; see {@link TranscriptScroll.foldShape}. */
  foldShape: string
  foldMarks: readonly FoldMark[]
  liveFrom: number | undefined
  lines: readonly string[]
  blockStarts: readonly number[]
  blockDrawStarts: readonly number[]
  stickyTemplates: readonly StickyHeaderTemplate[]
  stickyCache?: {
    offset: number
    bodyLength: number
    headers: readonly { start: number; end: number; text: string }[]
  }
}

/**
 * Scroll, activity, inbox, and composer changes do not alter transcript blocks.
 * Cache the expensive Markdown/tool fold by immutable block-array identity so
 * those frames slice already-rendered rows instead of formatting the complete
 * session again. Spinner frames matter only while a visible tool block runs.
 */
const transcriptBodyCache = new WeakMap<readonly Block[], TranscriptBodyCache>()
let lastTranscriptBody: TranscriptBodyCache | undefined

/** Owner-scoped slot for the latest rendered body; clear() releases its strong references. */
export interface TranscriptRenderCache {
  clear(): void
}

/** How one render used its owned cache; exposed for diagnostics and cache regression tests. */
export type TranscriptRenderCacheEvent = 'hit' | 'resume' | 'full'

interface TranscriptRenderCacheSlot {
  entry: TranscriptBodyCache | undefined
  onEvent: ((event: TranscriptRenderCacheEvent) => void) | undefined
}

const transcriptRenderCacheSlots = new WeakMap<TranscriptRenderCache, TranscriptRenderCacheSlot>()

/** Create a cache owned by one renderer instance so hosts do not share the latest body slot. */
export function createTranscriptRenderCache(onEvent?: (event: TranscriptRenderCacheEvent) => void): TranscriptRenderCache {
  const slot: TranscriptRenderCacheSlot = { entry: undefined, onEvent }
  const cache: TranscriptRenderCache = { clear: () => { slot.entry = undefined } }
  transcriptRenderCacheSlots.set(cache, slot)
  return cache
}

interface BlockLinesCache {
  mathMode: import('../chrome/math.ts').MathMode | undefined
  mermaidMode: import('../chrome/mermaid.ts').MermaidMode | undefined
  linkScope: string | undefined
  toolDetailsKey: string | undefined
  turnDetailsKey: string | undefined
  toolDetails: boolean
  rawTool: boolean
  /** A command output the reader opened, so its own rows must be recomputed. */
  expandedOutput: boolean
  width: number
  colors: boolean
  depth: ColorDepth
  themeName: ThemeName
  terminalKey: string
  expanded: boolean
  /** The block's thought is painted by the run above it. */
  omitReasoning: boolean
  hideThinking: boolean
  thinkingOpen: boolean
  settledReasoningPreview: boolean
  lines: readonly string[]
}

/** Settled immutable blocks keep their expensive Markdown/tool layout. */
const blockLinesCache = new WeakMap<Block, BlockLinesCache>()

function cachedBlockLines(
  block: Block,
  options: ViewOptions,
  theme: Theme,
  themeName: ThemeName,
  depth: ColorDepth,
  expanded: boolean,
  omitReasoning = false,
): readonly string[] {
  const rawTool = block.kind === 'tool' && (options.toolsExpanded === true || options.rawTools?.has(block.callId) === true || options.transcriptSearch !== undefined && options.transcriptSearch.query.trim() !== '')
  const settledReasoningPreview = options.transcriptView !== 'compact'
  const cached = blockLinesCache.get(block)
  if (cached !== undefined
    && cached.width === options.width
    && cached.colors === options.colors
    && cached.depth === depth
    && cached.themeName === themeName
    && cached.terminalKey === terminalKey(options)
    && cached.expanded === expanded
    && cached.omitReasoning === omitReasoning
    && cached.hideThinking === (options.hideThinking !== false)
    && cached.thinkingOpen === (block.kind === 'assistant'
      && (options.expandedReasoning?.has(reasoningKey(block)) === true || options.transcriptView === 'detailed'))
    && cached.settledReasoningPreview === settledReasoningPreview
    && cached.mathMode === options.mathMode
    && cached.mermaidMode === options.mermaidMode
    && cached.linkScope === options.linkScope
    && cached.toolDetailsKey === options.toolDetailsKey
    && cached.turnDetailsKey === options.turnDetailsKey
    && cached.rawTool === rawTool
    && cached.toolDetails === (block.kind === 'tool' && options.expandedTools?.has(block.callId) === true)
    && cached.expandedOutput === (options.expandedOutputs?.has(block) === true)) return cached.lines
  const toolDetails = block.kind === 'tool' && options.expandedTools?.has(block.callId) === true
  const lines = block.kind === 'tool' && toolDetails
    ? toolDisclosureLines(block, theme, options.width, true, options.toolDetailsKey, -1, rawTool)
    : blockLines(
      block, theme, options.width, {
        toolsExpanded: expanded,
        rawTool,
        processDisclosure: true,
        omitReasoning,
        spinnerFrame: -1,
        toolDetailsKey: options.toolDetailsKey ?? 'Alt+O',
        mathMode: options.mathMode ?? 'auto',
        mermaidMode: options.mermaidMode ?? 'auto',
        ...(options.resolveLink === undefined ? {} : { resolveLink: options.resolveLink }),
        ...(options.linkScope === undefined ? {} : { linkScope: options.linkScope }),
        hideThinking: options.hideThinking !== false,
        thinkingOpen: block.kind === 'assistant'
          && (options.expandedReasoning?.has(reasoningKey(block)) === true || options.transcriptView === 'detailed'),
        settledReasoningPreview,
        expandedOutput: options.expandedOutputs?.has(block) === true || (block.kind === 'notice' && expanded),
        outputExpandKey: options.turnDetailsKey ?? 'Ctrl+O',
      },
    )
  blockLinesCache.set(block, {
    mathMode: options.mathMode,
    mermaidMode: options.mermaidMode,
    linkScope: options.linkScope,
    toolDetailsKey: options.toolDetailsKey,
    turnDetailsKey: options.turnDetailsKey,
    toolDetails,
    rawTool,
    expandedOutput: options.expandedOutputs?.has(block) === true,
    width: options.width,
    colors: options.colors,
    depth,
    themeName,
    terminalKey: terminalKey(options),
    expanded,
    omitReasoning,
    hideThinking: options.hideThinking !== false,
    thinkingOpen: block.kind === 'assistant' && options.expandedReasoning?.has(reasoningKey(block)) === true,
    settledReasoningPreview,
    lines,
  })
  return lines
}

/**
 * Localizable labels for tool families. Tools outside these families display
 * their registered name.
 */
const PROCESS_LABELS: readonly { match: RegExp; label: string }[] = [
  { match: /^read$/, label: 'Read file' },
  { match: /^(read_image|readImage)$/, label: 'View image' },
  { match: /^(write|notebook_edit|apply_patch)$/, label: 'Write file' },
  { match: /^(edit|multi_edit|str_replace_editor)$/, label: 'Edit file' },
  { match: /^(grep|glob|list_dir|search)$/, label: 'Search code' },
  { match: /^(bash|shell|pwsh|exec|write_stdin)$/, label: 'Run command' },
  { match: /^(run_code)$/, label: 'Run code' },
  { match: /^(web_search)$/, label: 'Search web' },
  { match: /^(web_fetch)$/, label: 'Fetch page' },
  {
    match: /^(subagent|subagent_fork|subagent_isolated|subagent_codex|subagent_claude_code|agent|ralph|workflow_run)$/, label: 'Run subagent',
  },
  {
    match: /^(session_search|session_trace|session_event_read|session_event_search|session_event_trace)$/,
    label: 'Search sessions',
  },
  {
    match: /^(todo_write|update_goal|create_goal|get_goal|team_task_create|team_task_list|team_task_get|team_task_update)$/, label: 'Update plan',
  },
  { match: /^timeline_(tree|tasks|pull|read|reply)$/, label: 'Timeline' },
  {
    match: /^(ask_user_question|ask_user|user_question)$/, label: 'Ask question',
  },
  { match: /^skill$/, label: 'Load skill' },
]

/**
 * The phrase for one tool, or the tool's own name when it belongs to no
 * category. An unknown tool still says what it is, which is honest; inventing a
 * category for it would not be.
 */
function processLabel(name: string): string {
  for (const category of PROCESS_LABELS) {
    if (category.match.test(name)) return category.label
  }
  return name
}

/** One collapsible stretch of process: the calls and thoughts between two answers. */
export interface ProcessGroup {
  /** Index of the first block in the group. */
  start: number
  /**
   * Exclusive end of the whole stretch, including the answer and any process
   * work that settled behind it. Those are the run's work too, so the header
   * counts them; they render as the run's rows around the answer, which keeps
   * the rows in the order the events arrived.
   *
   * The run's own members end at its {@link ProcessGroup.answer} when it had
   * one — that is where a reply enters — and at this boundary otherwise, so
   * there is no separate member end to keep in step.
   */
  until: number
  /**
   * The reply that closed the run, when the stretch had one.
   *
   * It is the turn's answer, not part of the run: the run's work sits above and
   * around it, and its words render as a row of their own. Naming it keeps the
   * run's members, the answer and the work behind it from overlapping, which is
   * how a run ended up painting its own header twice, or folding the reply it
   * was supposed to leave visible.
   */
  answer?: number
  /**
   * The run took the answer's step's thought as its last row, so those words
   * are painted without it. The step is always {@link ProcessGroup.answer}, so
   * this is a flag rather than a second index into the same block.
   */
  tookThought: boolean
  /** How many tool calls the run made. */
  calls: number
  /** Failed calls and independent process notices in this run. */
  failures: number
  /** True while the group still holds a call in flight or a thought still arriving. */
  live: boolean
  /** The turn the run belongs to, when any of its steps says. */
  turn?: number
  /**
   * Identity derived from the group's first block, so a group that grows as the
   * agent keeps working is still the same group to the reader who opened it.
   */
  key: string
}

/** A group has to stand for repetition; one row is not repetition. */
const MIN_GROUP_BLOCKS = 2

function blockIdentity(block: Block, index: number): string {
  if (block.kind === 'tool') return `tool:${block.callId}`
  if (block.kind === 'assistant') return `assistant:${reasoningKey(block)}`
  // A run is keyed by its first block, and a run may begin with a process
  // notice. Keying that by kind alone gave every such run in the document the
  // same key, so opening one opened all of them and the reader's opened-run
  // state bled across turns. The notice's durable source tells them apart; the
  // index is the last resort for one that carries none, which still cannot
  // collide with another notice's keyed run.
  if (block.kind === 'notice' && block.process?.source !== undefined) {
    return `notice:${block.process.source}`
  }
  return `${block.kind}@${index}`
}

/**
 * Does this block belong to a turn's run, or stand on its own?
 *
 * Everything a turn does between the prompt and its answer is the run: every
 * thought, every call, every reply the model wrote on the way, and the notices
 * that report on that work — a retry, a background job settling. A thought used
 * to close the run before it, which split a fifty-step turn into fifty runs;
 * then a reply written mid-turn did the same, and a job notice split it again.
 * The reference client folds the whole turn behind one line and leaves only the
 * answer outside, and that is the shape a reader scrolling back wants: one row
 * per turn, then what it concluded.
 *
 * An interrupted step is not work: it carries the notice that it stopped.
 */
function isProcessBlock(block: Block): boolean {
  if (block.kind === 'tool') return true
  if (block.kind === 'notice') return block.process !== undefined
  return block.kind === 'assistant' && block.interrupted !== true
}

function blockTurn(block: Block): number | undefined {
  if (block.kind === 'tool' || block.kind === 'assistant') return block.turn
  if (block.kind === 'notice') return block.process?.turn
  return undefined
}

function isLiveBlock(block: Block): boolean {
  return (block.kind === 'tool' && block.status === 'running')
    || (block.kind === 'assistant' && block.streaming && block.text === '')
}

/**
 * Project the transcript's turns into runs without touching the block list.
 *
 * A stretch of process blocks from one turn is one run. If the stretch ends on
 * a reply, that reply is the turn's answer and stays outside; any reply before
 * it was written on the way and is part of the run. A prompt, the per-turn
 * changed-file record, or any notice that speaks to the reader ends the stretch,
 * and so does a block from another turn — two turns with no prompt between
 * them, such as a goal continuing itself, still read as two runs.
 *
 * The block list is deliberately left alone: a group is a rendering decision, so
 * search, focus, and the row offsets keep addressing real blocks, and a group
 * that is still growing cannot invalidate anything a reader already saw.
 */
export function processGroups(blocks: readonly Block[], baseIndex = 0): ProcessGroup[] {
  const groups: ProcessGroup[] = []
  let start = -1
  let segmentTurn: number | undefined
  const flush = (end: number): void => {
    if (start < 0) return
    let answer: number | undefined
    for (let at = start; at < end; at += 1) {
      const block = blocks[at]
      if (block?.kind === 'assistant' && block.text !== '') answer = at
      else if (block !== undefined && !isProcessBlock(block)) break
    }
    const memberEnd = answer ?? end
    const last = blocks[answer ?? end - 1]
    const absorbs = answer !== undefined && last?.kind === 'assistant' && last.reasoning !== '' ? answer : undefined
    const size = memberEnd - start + (absorbs === undefined ? 0 : 1)
    const answerIndex = answer
    if (size >= MIN_GROUP_BLOCKS || (size > 0 && segmentTurn !== undefined)) {
      let calls = 0
      let failures = 0
      let live = false
      for (let at = start; at < end; at += 1) {
        const block = blocks[at]!
        if (isLiveBlock(block)) live = true
        if (block.kind === 'notice' && block.level === 'error') failures += 1
        if (block.kind !== 'tool') continue
        calls += 1
        if (block.status === 'error') failures += 1
      }
      const turn = segmentTurn ?? (blocks[end]?.kind === 'workspace' ? (blocks[end] as WorkspaceBlock).turn : undefined)
      groups.push({
        start: baseIndex + start,
        until: baseIndex + end,
        ...(answerIndex === undefined ? {} : { answer: baseIndex + answerIndex }),
        tookThought: absorbs !== undefined,
        calls,
        failures,
        live,
        ...(turn === undefined ? {} : { turn }),
        key: blockIdentity(blocks[start]!, baseIndex + start),
      })
    }
    start = -1
    segmentTurn = undefined
  }
  blocks.forEach((block, index) => {
    if (!isProcessBlock(block)) {
      flush(index)
      return
    }
    const turn = blockTurn(block)
    if (start >= 0 && turn !== undefined && segmentTurn !== undefined && turn !== segmentTurn) flush(index)
    if (start < 0) start = index
    segmentTurn ??= turn
  })
  flush(blocks.length)
  return groups
}

function applyLiveTurnGroupFlags(
  groups: ProcessGroup[],
  state: TranscriptState,
): ProcessGroup[] {
  if (state.status === 'idle') return groups
  const last = state.blocks.length
  return groups.map(group => {
    const trailing = group.until === last
      || (group.until === last - 1 && state.blocks[group.until]?.kind === 'assistant')
    const current = (group.turn === state.turn || (state.turn === 0 && trailing))
      && state.turnSpans?.[state.turn]?.end === undefined
    return (current || (group.turn === undefined && trailing)) && !group.live ? { ...group, live: true } : group
  })
}

const turnGroupsCache = new WeakMap<TranscriptState, ProcessGroup[]>()

/** A rendered transcript body and what the host needs to aim at and freeze it. */
interface TranscriptBody {
  disclosures: readonly TranscriptDisclosure[]
  runningSpinnerRows: readonly number[]
  fileRegions: readonly TranscriptFileRegion[]
  lines: readonly string[]
  blockStarts: readonly number[]
  /** See {@link TranscriptScroll.blockDrawStarts}. */
  blockDrawStarts: readonly number[]
  /** See {@link TranscriptScroll.foldShape}. */
  foldShape: string
  /** Every open surface and the body row it starts on; see {@link TranscriptScroll.foldMarks}. */
  foldMarks: readonly FoldMark[]
  /** Body row of the first run still at work, which must not freeze yet. */
  liveFrom: number | undefined
  /** Every query occurrence in this layout, for the composer hint's count. */
  occurrences: readonly TranscriptSearchMatch[]
  matches: ReadonlyMap<number, readonly TranscriptSearchMatch[]>
  resolveStickyHeaders: (offset: number, bodyLength: number) => readonly { start: number; end: number; text: string }[]
  shiftedDisclosures: (offset: number) => readonly TranscriptDisclosure[]
  shiftedFileRegions: (offset: number) => readonly TranscriptFileRegion[]
}

/**
 * The runs as the reader sees them now: {@link processGroups}, with the run a
 * running turn is still adding to marked live.
 *
 * That run is live even between two events, when nothing is in flight — the
 * model is choosing what to do next — and while the answer streams below it,
 * so it becomes a group once, when the turn ends, rather than folding and
 * unfolding at every pause. The host aims Ctrl+O with the same projection the
 * renderer paints, so the two cannot disagree about what is folded.
 */
export function turnGroups(state: TranscriptState): ProcessGroup[] {
  const cached = turnGroupsCache.get(state)
  if (cached !== undefined) return cached
  const result = applyLiveTurnGroupFlags(processGroups(state.blocks), state)
  turnGroupsCache.set(state, result)
  return result
}

function shiftedDisclosuresFor(entry: TranscriptBodyCache, offset: number): readonly TranscriptDisclosure[] {
  if (offset === 0) return entry.disclosures
  if (entry.shiftedDisclosuresCache?.offset === offset) return entry.shiftedDisclosuresCache.items
  const items = entry.disclosures.map(target => ({
    ...target,
    row: offset + target.row,
    ...(target.detailEnd === undefined ? {} : { detailEnd: offset + target.detailEnd }),
  }))
  entry.shiftedDisclosuresCache = { offset, items }
  return items
}

function shiftedFileRegionsFor(entry: TranscriptBodyCache, offset: number): readonly TranscriptFileRegion[] {
  if (offset === 0) return entry.fileRegions
  if (entry.shiftedFileRegionsCache?.offset === offset) return entry.shiftedFileRegionsCache.items
  const items = entry.fileRegions.map(region => ({
    ...region,
    start: offset + region.start,
    end: offset + region.end,
  }))
  entry.shiftedFileRegionsCache = { offset, items }
  return items
}

function renderTranscriptBody(
  state: TranscriptState,
  options: ViewOptions,
  theme: Theme,
): TranscriptBody {
  const toolsExpanded = options.toolsExpanded === true
  const expandedTools = [...(options.expandedTools ?? [])].sort().join('\0')
  const rawTools = [...(options.rawTools ?? [])].sort().join('\0')
  const expandedReasoning = [...(options.expandedReasoning ?? [])].sort().join('\0')
  const hideThinking = options.hideThinking !== false
  const showFileChanges = options.showFileChanges !== false
  const foldedReplies = options.foldedReplies === 'final'
  const transcriptView = options.transcriptView ?? 'standard'
  const collapseTiming = options.collapseTiming ?? 'completion'
  const performanceUsage = options.performanceUsage ?? 'compact'
  const openedGroups = [...(options.openedGroups ?? [])].sort().join('\0')
  // A command output the reader opened paints different rows, so the body cache
  // has to see it; without this the frame is reused and the key looks dead.
  const expandedOutputs = (options.expandedOutputs?.size ?? 0) === 0
    ? ''
    : state.blocks.flatMap((block, index) => options.expandedOutputs?.has(block) ? [index] : []).join(',')
  const themeName = options.themeName ?? 'dark'
  const depth = colorDepthOf(options)
  const search = options.transcriptSearch
  const searchResult = search === undefined || search.query.trim() === ''
    ? undefined : searchIndex(renderedBlocks(state, options), search.query)
  const occurrences = searchResult?.matches ?? []
  const matches = searchResult?.byBlock ?? new Map<number, readonly TranscriptSearchMatch[]>()
  const searchKey = searchResult?.needle ?? ''
  // A hit already opens its group. Moving between hits only changes the viewport.
  const focusBlock = options.focusBlock !== undefined && matches.has(options.focusBlock) ? undefined : options.focusBlock
  const cacheSlot = options.renderCache === undefined ? undefined : transcriptRenderCacheSlots.get(options.renderCache)
  const isolatedWithoutSlot = options.renderCache !== undefined && cacheSlot === undefined
  const emitCache = (event: TranscriptRenderCacheEvent): void => { cacheSlot?.onEvent?.(event) }
  const rememberCache = (entry: TranscriptBodyCache): void => {
    if (cacheSlot !== undefined) cacheSlot.entry = entry
    else if (!isolatedWithoutSlot) lastTranscriptBody = entry
  }
  const cacheMatches = (entry: TranscriptBodyCache): boolean =>
    entry.width === options.width
    && entry.colors === options.colors
    && entry.depth === depth
    && entry.themeName === themeName
    && entry.terminalKey === terminalKey(options)
    && entry.linkScope === options.linkScope
    && entry.mathMode === options.mathMode
    && entry.mermaidMode === options.mermaidMode
    && entry.toolsExpanded === toolsExpanded
    && entry.expandedTools === expandedTools
    && entry.rawTools === rawTools
    && entry.expandedReasoning === expandedReasoning
    && entry.hideThinking === hideThinking
    && entry.showFileChanges === showFileChanges
    && entry.foldedReplies === foldedReplies
    && entry.transcriptView === transcriptView
    && entry.collapseTiming === collapseTiming
    && entry.performanceUsage === performanceUsage
    && entry.turnUsage === state.turnUsage
    && entry.openedGroups === openedGroups
    && entry.expandedOutputs === expandedOutputs
    && entry.toolDetailsKey === options.toolDetailsKey
    && entry.turnSpans === state.turnSpans
    && entry.turnDetailsKey === options.turnDetailsKey
    && entry.searchKey === searchKey
    && entry.status === state.status
    && entry.focusBlock === focusBlock
    && entry.selectedProcess === options.selectedProcess
  const fromCache = (entry: TranscriptBodyCache): TranscriptBody => ({
    lines: entry.lines,
    disclosures: entry.disclosures,
    runningSpinnerRows: entry.runningSpinnerRows,
    fileRegions: entry.fileRegions,
    blockStarts: entry.blockStarts,
    blockDrawStarts: entry.blockDrawStarts,
    foldShape: entry.foldShape,
    foldMarks: entry.foldMarks,
    liveFrom: entry.liveFrom,
    matches,
    occurrences,
    resolveStickyHeaders: (offset, bodyLength) => resolveStickyHeaders(entry, offset, bodyLength),
    shiftedDisclosures: offset => shiftedDisclosuresFor(entry, offset),
    shiftedFileRegions: offset => shiftedFileRegionsFor(entry, offset),
  })
  const cached = transcriptBodyCache.get(state.blocks)
  if (cached !== undefined && cacheMatches(cached)) {
    rememberCache(cached)
    emitCache('hit')
    return fromCache(cached)
  }
  /*
   * Streaming appends or replaces the trailing live block by copying the block
   * array. That new identity misses the full-body cache above, so without a
   * continuation the whole document would be regrouped and every stable row
   * copied again on every frame. Reuse the prefix before the last rendered
   * unit when only a trailing suffix changed; the suffix is re-rendered.
   */
  const simpleOptions = search === undefined
    && options.focusBlock === undefined
    && options.selectedProcess === undefined
    && !toolsExpanded
    && (options.expandedTools?.size ?? 0) === 0
    && (options.rawTools?.size ?? 0) === 0
    && (options.expandedReasoning?.size ?? 0) === 0
    && (options.openedGroups?.size ?? 0) === 0
    && (options.expandedOutputs?.size ?? 0) === 0
  let resume: { entry: TranscriptBodyCache; checkpoint: TranscriptBodyCheckpoint } | undefined
  let resumeGroups: ProcessGroup[] | undefined
  let resumeTailGroupStart = 0
  const prior = cacheSlot !== undefined ? cacheSlot.entry : isolatedWithoutSlot ? undefined : lastTranscriptBody
  const sameStoppedTurns = prior !== undefined && (prior.state.stoppedTurns === state.stoppedTurns
    || (prior.state.stoppedTurns !== undefined && state.stoppedTurns !== undefined
      && prior.state.stoppedTurns.length === state.stoppedTurns.length
      && prior.state.stoppedTurns.every((turn, index) => turn === state.stoppedTurns![index])))
  if (simpleOptions && prior !== undefined && prior.checkpoint !== undefined && prior.blocks !== state.blocks
    && cacheMatches(prior) && prior.state.status === state.status && prior.state.turn === state.turn
    && prior.state.turnSpans === state.turnSpans && sameStoppedTurns && prior.state.turnUsage === state.turnUsage
    && state.status !== 'idle' && state.turnSpans?.[state.turn]?.end === undefined) {
    const checkpoint = prior.checkpoint
    const shared = Math.min(prior.blocks.length, state.blocks.length)
    // Fast boundary check before scanning the unchanged prefix.
    const prefixBoundaryMatches = checkpoint.startBlock === 0
      || (checkpoint.startBlock <= shared && prior.blocks[checkpoint.startBlock - 1] === state.blocks[checkpoint.startBlock - 1])
    let changedAt = 0
    if (prefixBoundaryMatches) {
      while (changedAt < shared && prior.blocks[changedAt] === state.blocks[changedAt]) changedAt += 1
    }
    if (prefixBoundaryMatches && changedAt === shared && prior.blocks.length === state.blocks.length) {
      rememberCache(prior)
      emitCache('hit')
      return fromCache(prior)
    }
    if (prefixBoundaryMatches && changedAt >= checkpoint.startBlock && state.blocks.length >= checkpoint.startBlock) {
      let endedTurn = false
      for (let at = checkpoint.startBlock; at < state.blocks.length; at += 1) {
        const turn = blockTurn(state.blocks[at]!)
        if (turn !== undefined && state.turnSpans?.[turn]?.end !== undefined) { endedTurn = true; break }
      }
      if (!endedTurn && !ptcPrefixTouched(prior.blocks, state.blocks, checkpoint.startBlock)) {
        // Compute only the trailing stretch of groups instead of re-grouping
        // the entire settled history on every streaming frame.
        let groupTailStart = checkpoint.startBlock
        while (groupTailStart > 0 && isProcessBlock(state.blocks[groupTailStart - 1]!)) groupTailStart -= 1
        const tailGroups = applyLiveTurnGroupFlags(
          processGroups(state.blocks.slice(groupTailStart), groupTailStart),
          state,
        )
        const crossesGroup = tailGroups.some(group => group.start < checkpoint.startBlock && group.until > checkpoint.startBlock)
        if (!crossesGroup) {
          let prefixGroupCount = checkpoint.groups
          while (prefixGroupCount > 0 && prior.groups[prefixGroupCount - 1]!.until > groupTailStart) prefixGroupCount -= 1
          const mergedGroups = prior.groups.slice(0, prefixGroupCount)
          appendAll(mergedGroups, tailGroups)
          resume = { entry: prior, checkpoint }
          resumeGroups = mergedGroups
          resumeTailGroupStart = prefixGroupCount
        }
      }
    }
  }

  let lines: string[] = []
  let fileRegions: TranscriptFileRegion[] = []
  let disclosures: TranscriptDisclosure[] = []
  let runningSpinnerRows: number[] = []
  const disclosureByBlock = new Map<number, TranscriptDisclosure>()
  const disclosureAt = (index: number, row: number): void => {
    const block = state.blocks[index]!
    if (block.kind === 'tool' && block.status === 'running') runningSpinnerRows.push(row)
    if (block.kind !== 'tool' && !(block.kind === 'assistant' && block.reasoning.trim() !== '')) return
    const column = block.kind === 'tool' && block.parentCallId !== undefined ? 4 : 2
    if (options.width < column + 4) return
    const target = { block: index, row, column: 0, width: column + 2,
      key: block.kind === 'tool' ? `call:${block.callId}` : `thought:${reasoningKey(block)}` }
    disclosures.push(target)
    disclosureByBlock.set(index, target)
  }
  const regionsAt = (index: number, start: number, length: number, expanded = false): void => {
    const block = state.blocks[index]!
    const target = disclosureByBlock.get(index)
    if (block.kind === 'tool' && target !== undefined && length > 1) target.detailEnd = start + length
    if (length === 0 || blockFileAction(block) === undefined) return
    if (block.kind === 'workspace') {
      fileRegions.push({ block: index, start, end: start + 1 })
      const visible = Math.min(block.summary!.files.length, expanded ? length - 1 : WORKSPACE_COLLAPSED_LINES)
      for (let file = 0; file < visible; file += 1) fileRegions.push({ block: index, start: start + file + 1, end: start + file + 2, file })
    } else fileRegions.push({ block: index, start, end: start + length })
  }
  let blockStarts: number[] = []
  // Where each block is drawn, apart from the offsets above: a search can aim a
  // block's offset at the thought it also carries, but its drawn span does not
  // move, and the boundary mapper needs the drawn one.
  let blockDrawStarts: number[] = []
  let previous: Block | undefined
  if (resume !== undefined) {
    const { entry, checkpoint } = resume
    lines = entry.lines.slice(0, checkpoint.lines)
    fileRegions = entry.fileRegions.slice(0, checkpoint.fileRegions)
    disclosures = entry.disclosures.slice(0, checkpoint.disclosures)
    runningSpinnerRows = entry.runningSpinnerRows.slice(0, checkpoint.runningSpinnerRows)
    blockStarts = entry.blockStarts.slice(0, checkpoint.startBlock)
    blockDrawStarts = entry.blockDrawStarts.slice(0, checkpoint.startBlock)
    previous = checkpoint.previousBlock
  }
  // A group is a rendering decision, so a block keeps its own identity and row
  // offset whether or not the group around it is open. A collapsed group
  // therefore owns the rows of its first block and nothing after it, which is
  // why anything a reader can address — a search match, the focused block — has
  // to force its own group open.
  const groups = resumeGroups ?? turnGroups(state)
  let latestCompletedTurn: number | undefined
  if (collapseTiming === 'next-input') {
    for (let index = groups.length - 1; index >= 0; index -= 1) {
      const group = groups[index]!
      if (!group.live && group.turn !== undefined) {
        latestCompletedTurn = group.turn
        break
      }
    }
  }
  let latestTurnEnd = 0
  if (latestCompletedTurn !== undefined) {
    for (const group of groups) {
      if (group.turn === latestCompletedTurn) latestTurnEnd = Math.max(latestTurnEnd, group.until)
    }
  }
  const latestTurnDeferred = latestCompletedTurn !== undefined
    && !(latestTurnEnd > 0 && state.blocks.slice(latestTurnEnd).some(block => block.kind === 'user'))
  const startBlock = resume?.checkpoint.startBlock ?? 0
  const groupOf = new Int32Array(Math.max(0, state.blocks.length - startBlock)).fill(-1)
  const openGroups = new Set<number>()
  const absorbed = new Set<number>()
  // Thoughts a search hit has to show in full, beyond what the reader opened.
  const openedThoughts = new Set<string>(options.expandedReasoning ?? [])
  const searchOutputs = new Set(options.expandedOutputs)
  for (const index of matches.keys()) {
    const block = state.blocks[index]
    if (block?.kind === 'assistant' && block.reasoning !== '') openedThoughts.add(reasoningKey(block))
    if (block?.kind === 'commandOutput' || block?.kind === 'aside') searchOutputs.add(block)
  }
  // Where each answer's thought is actually drawn, for its fold mark. The
  // navigation offset below may point elsewhere; the mark must not follow it.
  const drawnThoughts = new Map<number, number | undefined>()
  const lastOfTurn = new Map<number, number>()
  const lastBlockOfTurn = new Map<number, number>()
  for (let at = 0; at < state.blocks.length; at += 1) {
    const candidate = state.blocks[at]!
    if (candidate.kind === 'workspace' && !showFileChanges) continue
    const turn = candidate.kind === 'assistant' || candidate.kind === 'workspace'
      ? candidate.turn
      : candidate.kind === 'tool'
        ? candidate.turn
        : candidate.kind === 'notice' && candidate.process !== undefined
          ? candidate.process.turn
          : undefined
    if (turn !== undefined) lastBlockOfTurn.set(turn, at)
  }
  for (let index = resume === undefined ? 0 : resumeTailGroupStart; index < groups.length; index += 1) {
    const group = groups[index]!
    for (let at = Math.max(startBlock, group.start); at < group.until; at += 1) groupOf[at - startBlock] = index
    // The turn's answer is painted below the run, not inside it. Leaving it
    // claimed here would route the reply through the run's body and drop it
    // from a folded transcript, which is what a reader most needs to see.
    if (group.answer !== undefined && group.answer !== group.start && group.answer >= startBlock) {
      groupOf[group.answer - startBlock] = -1
    }
    if (group.tookThought && group.answer !== undefined) absorbed.add(group.answer)
    if (group.turn !== undefined) lastOfTurn.set(group.turn, index)
    if (resume !== undefined) continue
    let groupHasMatch = false
    if (matches.size > 0) {
      for (let at = group.start; at < group.until; at += 1) {
        if (matches.has(at)) { groupHasMatch = true; break }
      }
    }
    const asked = toolsExpanded
      || options.openedGroups?.has(group.key) === true
      || ((options.expandedTools?.size ?? 0) > 0 && state.blocks.slice(group.start, group.until).some(block => block.kind === 'tool' && options.expandedTools?.has(block.callId)))
      || groupHasMatch
      || options.focusBlock !== undefined
        && options.focusBlock >= group.start && options.focusBlock < group.until
    if (asked) openGroups.add(index)
  }
  // Every surface that is open, keyed and placed, so the host can tell where a
  // change of shape starts. Global switches reshape from the top.
  const foldMarks: FoldMark[] = resume === undefined ? [] : resume.entry.foldMarks.slice(0, resume.checkpoint.foldMarks)
  if (resume === undefined) {
    if (toolsExpanded) foldMarks.push({ key: 'all', row: 0 })
    // Collapsing or revealing every thought reshapes from the top, like the
    // global tool switch above, so it reports the same kind of mark.
    if (hideThinking) foldMarks.push({ key: 'thinking', row: 0 })
    if (!showFileChanges) foldMarks.push({ key: 'hide-file-changes', row: 0 })
    if (foldedReplies) foldMarks.push({ key: 'folded-replies', row: 0 })
    if (transcriptView !== 'standard') foldMarks.push({ key: `transcript-view:${transcriptView}`, row: 0 })
    if (collapseTiming !== 'completion') foldMarks.push({ key: `collapse-timing:${collapseTiming}`, row: 0 })
    if (performanceUsage === 'detailed') foldMarks.push({ key: 'performance-usage', row: 0 })
  }
  let liveFrom: number | undefined = resume?.checkpoint.liveFrom
  let ptcSummaries: ReadonlyMap<string, PtcSubcallSummary>
  if (resume !== undefined) {
    let tailHasSubcall = false
    for (let at = startBlock; at < state.blocks.length; at += 1) {
      const b = state.blocks[at]!
      if (b.kind === 'tool' && b.parentCallId !== undefined) { tailHasSubcall = true; break }
    }
    ptcSummaries = tailHasSubcall ? ptcSubcallSummary(state.blocks) : resume.entry.ptcSummaries
  } else {
    ptcSummaries = ptcSubcallSummary(state.blocks)
  }
  const context: GroupRenderContext = {
    blocks: state.blocks, theme, themeName, depth, width: options.width,
    matches, options: { ...options, expandedReasoning: openedThoughts, expandedOutputs: searchOutputs },
    openedThoughts,
    spinnerFrame: -1,
    ptcSummaries,
  }
  // Only a turn's last run is summarized by how long the turn took; an earlier
  // run in the same turn did not take all of it.
  const elapsedOf = (index: number): string | undefined => {
    const group = groups[index]!
    if (group.live || group.turn === undefined || lastOfTurn.get(group.turn) !== index) return undefined
    const span = state.turnSpans?.[group.turn]
    return span?.end === undefined ? undefined : formatElapsed(span.end - span.start)
  }
  let nextGroupCount = resume === undefined ? 0 : resumeTailGroupStart
  let foldShapeBuilt = resume === undefined ? '' : resume.checkpoint.foldShapePrefix
  let foldMarksJoined = resume === undefined ? 0 : resume.checkpoint.foldMarks
  const syncFoldShape = (): string => {
    while (foldMarksJoined < foldMarks.length) {
      const key = foldMarks[foldMarksJoined]!.key
      foldShapeBuilt = foldShapeBuilt === '' ? key : foldShapeBuilt + '\u0001' + key
      foldMarksJoined += 1
    }
    return foldShapeBuilt
  }
  let lastCheckpoint: TranscriptBodyCheckpoint | undefined
  for (let index = startBlock; index < state.blocks.length; index += 1) {
    while (nextGroupCount < groups.length && groups[nextGroupCount]!.until <= index) nextGroupCount += 1
    lastCheckpoint = {
      startBlock: index,
      lines: lines.length,
      disclosures: disclosures.length,
      runningSpinnerRows: runningSpinnerRows.length,
      fileRegions: fileRegions.length,
      foldMarks: foldMarks.length,
      foldShapePrefix: syncFoldShape(),
      groups: nextGroupCount,
      userTemplates: 0,
      lastUserBlockIndex: -1,
      toolTemplates: 0,
      previousBlock: previous,
      liveFrom,
    }
    const block = state.blocks[index]!
    if (block.kind === 'workspace' && !showFileChanges) {
      blockStarts[index] = lines.length
      blockDrawStarts[index] = lines.length
      continue
    }
    const groupIndex = groupOf[index - startBlock] ?? -1
    if (groupIndex >= 0) {
      // A run is painted whole by its first block: the header, then its rows
      // when open. A collapsed run keeps failed calls inside the fold — matching
      // DeepSeek Harness, where a failed call stays a member of its process
      // group — while the header's failure count and any independent error
      // notice keep the failure discoverable without opening every call.
      const group = groups[groupIndex]!
      if (lines.length > 0) lines.push('')
      const headerRow = lines.length
      const opened = openGroups.has(groupIndex)
      /**
       * A run the reader stopped keeps the rows it had while it ran.
       *
       * Folding it at the moment of the interrupt would take those rows out from
       * under the reader, and — because a fold shortens the document — leave the
       * viewport starting inside rows already committed to native history, which
       * cannot be repainted. It stays open until the next submission, which is
       * the point at which the reader has moved on.
       */
      const stopped = group.turn !== undefined && (state.stoppedTurns ?? []).includes(group.turn)
      const deferred = latestTurnDeferred && group.turn !== undefined && group.turn === latestCompletedTurn
      const shown = opened || stopped || deferred || transcriptView === 'verbose'
      const shape = group.live ? 'live' : shown ? 'open' : 'folded'
      foldMarks.push({ key: `run:${group.key}:${shape}`, row: headerRow })
      if (group.live) liveFrom ??= headerRow
      // A live run has no header: it becomes a group when its turn ends.
      if (!group.live && !shown) {
        if (options.width >= 6) disclosures.push({ row: headerRow, column: 0, width: 4, block: group.start, key: `run:${group.key}`, group: group.key })
        lines.push(...processGroupHeader(group, theme, options.width, elapsedOf(groupIndex), options.turnDetailsKey))
      }
      const bodyRow = lines.length
      let offsets = new Map<number, number>()
      if (group.live || shown) {
        const body = processGroupBody(group, context)
        for (const line of body.lines) lines.push(line)
        offsets = body.offsets
        for (const [index, offset] of offsets) disclosureAt(index, bodyRow + offset)
        for (const span of body.spans) regionsAt(span.index, bodyRow + span.start, span.end - span.start)
      } else {
        for (let at = group.start; at < (group.answer ?? group.until); at += 1) {
          const member = state.blocks[at]!
          const reply = member.kind === 'assistant' && member.text !== ''
          if (reply && foldedReplies) continue
          if (!reply && !(member.kind === 'notice' && member.level === 'error')) continue
          if (reply && lines.length > 0) lines.push('')
          offsets.set(at, lines.length - bodyRow)
          const rows = reply ? cachedBlockLines(member, options, theme, themeName, depth, toolsExpanded, true) : groupMemberLines(at, context)
          regionsAt(at, lines.length, rows.length)
          appendAll(lines, rows)
        }
      }
      // The turn's answer, painted as a row of its own between the run's work
      // and the work that settled behind it, in the order the events arrived.
      // Painting it last would read as though the run concluded after the
      // notice, and — worse — would give the answer and the notice each other's
      // row, so a reader aiming at one landed on the other.
      if (group.answer !== undefined) {
        if (lines.length > 0) lines.push('')
        // The run painted this step's thought above; keep its row. The thought's
        // row is where it is *drawn*, which is not the same as where a search
        // should put the reader: a query in the reply aims at the reply, a query
        // in the thought at the thought. The draw position is what a fold mark
        // has to report, so it is kept apart from the navigation offset below
        // rather than being overwritten by it.
        const thoughtHit = group.tookThought
          && search !== undefined && matches.has(group.answer)
        const thoughtRow = offsets.get(group.answer)
        drawnThoughts.set(group.answer, thoughtRow)
        // The answer's own drawn start is its words, never the thought above
        // them — a search aims `offsets` at the thought so the reader lands on
        // the match, and the boundary mapper must not mistake that for the
        // answer starting earlier.
        blockDrawStarts[group.answer] = lines.length
        offsets.set(group.answer, lines.length - bodyRow)
        const answer = state.blocks[group.answer]!
        const rendered = cachedBlockLines(
          answer, options, theme, themeName, depth, toolsExpanded,
          absorbed.has(group.answer),
        )
        // The thought is the final member of the run. Its separator and
        // answer are contiguous, just as in the searchable block's rows.
        appendAll(lines, rendered)
        if ((thoughtHit || options.selectedProcess === group.answer) && thoughtRow !== undefined) offsets.set(group.answer, thoughtRow)
        // One block, two rows: the run painted its thought above, this painted
        // its words below. A search hit can be in either, and the offset has to
        // lead to the one that matched — aiming at the reply left a long
        // thought's match above the viewport, found and not readable.

      }
      // Work that settled after the answer still belongs to the run, so it is
      // painted as the run's rows directly beneath the reply rather than as
      // loose paragraphs at the page's left margin.
      for (let at = group.answer === undefined ? group.until : group.answer + 1; at < group.until; at += 1) {
        // Appended one at a time: a long run's member can be a very large
        // array, and spreading it into a call overflows the argument limit.
        const trailing = state.blocks[at]
        const failed = trailing?.kind === 'notice' && trailing.level === 'error'
        if (group.live || shown || failed) {
          const rows = groupMemberLines(at, context)
          if (rows.length > 0 && lines.length > 0 && (!compactProcessRow(at, context) || !compactProcessRow(at - 1, context))) lines.push('')
          offsets.set(at, lines.length - bodyRow)
          disclosureAt(at, lines.length)
          regionsAt(at, lines.length, rows.length)
          for (const line of rows) lines.push(line)
        }
      }
      if (performanceUsage === 'detailed' && !group.live && group.turn !== undefined
        && lastOfTurn.get(group.turn) === groupIndex) {
        const usage = state.turnUsage?.[group.turn]
        if (usage !== undefined) {
          if (lines.length > 0) lines.push('')
          lines.push(turnUsageLine(usage, theme, options.width))
        }
      }
      // A member the body did not paint answers to the header, which is the row
      // a reader aiming at it would land on anyway. Offsets are assigned by
      // block index, never by the order the rows were painted: the two differ
      // once a run carries an answer with work behind it, and a shifted offset
      // aims a search hit or a Ctrl+O at the wrong row.
      for (let at = group.start; at < group.until; at += 1) {
        const offset = offsets.get(at)
        const row = offset === undefined ? headerRow : bodyRow + offset
        blockStarts[at] = row
        const member = state.blocks[at]!
        // Not `offsets`: a search may have aimed that at the thought, and this
        // array is the blocks' own drawn positions.
        if (blockDrawStarts[at] === undefined) {
          const drawn = offsets.get(at)
          blockDrawStarts[at] = drawn === undefined ? headerRow : bodyRow + drawn
        }
        if (member.kind === 'tool' && options.expandedTools?.has(member.callId) === true) {
          foldMarks.push({ key: `call:${member.callId}${options.rawTools?.has(member.callId) ? ':raw' : ''}`, row })
        }
        // The effective set, not the host's: a search can open a thought the
        // reader never asked for, and the rows that adds still reshaped. The
        // key is the same one the host already uses for a thought it opened, so
        // the two causes share one identity and neither is encoded in it.
        if (member.kind === 'assistant' && openedThoughts.has(reasoningKey(member))) {
          const drawn = drawnThoughts.get(at)
          foldMarks.push({ key: `thought:${reasoningKey(member)}`, row: drawn === undefined ? row : bodyRow + drawn })
        }
      }
      // Everything this run owned is painted, so the walk resumes past it.
      index = group.until - 1
      continue
    } else if (lines.length > 0) {
      const previousCommand = commandSurfaceName(previous)
      const currentCommand = commandSurfaceName(block)
      if (previousCommand !== undefined && currentCommand !== undefined && previousCommand !== currentCommand) {
        lines.push('', renderCommandSeparator(theme, options.width), '')
      } else if (!compactProcessRow(index, context) || !compactProcessRow(index - 1, context)) {
        lines.push('')
      }
    }
    blockStarts[index] = lines.length
    disclosureAt(index, lines.length)
    if (block.kind === 'tool' && options.expandedTools?.has(block.callId) === true) {
      foldMarks.push({ key: `call:${block.callId}${options.rawTools?.has(block.callId) ? ':raw' : ''}`, row: lines.length })
    }
    if (block.kind === 'assistant' && openedThoughts.has(reasoningKey(block))) {
      foldMarks.push({ key: `thought:${reasoningKey(block)}`, row: lines.length })
    }
    const liveBlock = state.status !== 'idle' && isProcessBlock(block)
      && (block.kind !== 'assistant' || block.reasoning !== '')
      && (blockTurn(block) === undefined || blockTurn(block) === state.turn)
    if (liveBlock) liveFrom ??= lines.length
    const expanded = (block.kind === 'workspace' && groups.some((group, at) => group.turn === block.turn && openGroups.has(at))) || matches.has(index) || toolsExpanded
      || (block.kind === 'tool' && options.expandedTools?.has(block.callId) === true)
    const rendered = cachedBlockLines(
      block, context.options, theme, themeName, depth, expanded,
      absorbed.has(index),
    )
    if (block.kind === 'commandOutput' || block.kind === 'aside' || block.kind === 'notice' && block.detail !== undefined) {
      const detailOpen = searchOutputs.has(block) || block.kind === 'notice' && expanded
      if (detailOpen && rendered.length > 1) foldMarks.push({ key: `output:${index}`, row: lines.length })
    }
    if (block.kind === 'commandOutput' && block.text.trimEnd().includes('\n')) {
      const foldable = /^ [▸▾] /u.test(stripAnsi(rendered[0] ?? ''))
      disclosures.push({ block: index, row: lines.length, column: 0, width: foldable ? Math.max(0, options.width - 8) : 0,
        key: `output:${index}`, detailEnd: lines.length + rendered.length,
        ...(options.width >= 30 ? { actionColumn: options.width - 7 } : {}),
      })
    }
    regionsAt(index, lines.length, rendered.length, expanded)
    appendAll(lines, rendered)
    blockDrawStarts[index] = blockStarts[index]!
    const usageTurn = block.kind === 'assistant' || block.kind === 'workspace'
      ? block.turn
      : block.kind === 'tool'
        ? block.turn
        : block.kind === 'notice' && block.process !== undefined
          ? block.process.turn
          : undefined
    if (performanceUsage === 'detailed' && usageTurn !== undefined
      && lastBlockOfTurn.get(usageTurn) === index
      && !lastOfTurn.has(usageTurn)
      && !(state.status === 'running' && state.turn === usageTurn && state.turnSpans?.[usageTurn]?.end === undefined)) {
      const usage = state.turnUsage?.[usageTurn]
      if (usage !== undefined) {
        if (lines.length > 0) lines.push('')
        lines.push(turnUsageLine(usage, theme, options.width))
      }
    }
    previous = block
  }
  // Streaming text and a call settling change rows in place without changing
  // this; opening, folding, or a run settling at turn end do.
  const selectedTool = disclosures.find(target => target.block === options.selectedProcess && target.group === undefined
    && state.blocks[target.block]?.kind === 'tool')
  if (selectedTool !== undefined && options.width >= 20) {
    selectedTool.actionColumn = options.width - 7
    const title = lines[selectedTool.row]!
    const content = sliceCells(title, 0, visibleWidth(stripAnsi(title).trimEnd()))
    lines[selectedTool.row] = padToWidth(truncateToWidth(content, selectedTool.actionColumn - 1), selectedTool.actionColumn)
      + theme.fg('accent', '[···]') + '  '
  }
  const stickyBuilt = buildStickyHeaderTemplates(
    state.blocks,
    blockStarts,
    lines,
    disclosures,
    theme,
    options.width,
    resume === undefined ? undefined : {
      startBlock,
      disclosureStart: resume.checkpoint.disclosures,
      userTemplates: resume.entry.userTemplates.slice(0, resume.checkpoint.userTemplates),
      lastUserBlockIndex: resume.checkpoint.lastUserBlockIndex,
      toolTemplates: resume.entry.toolTemplates.slice(0, resume.checkpoint.toolTemplates),
    },
    lastCheckpoint?.startBlock,
    lastCheckpoint?.disclosures,
  )
  if (lastCheckpoint !== undefined) {
    lastCheckpoint.userTemplates = stickyBuilt.checkpointUserTemplates
    lastCheckpoint.lastUserBlockIndex = stickyBuilt.checkpointLastUserBlockIndex
    lastCheckpoint.toolTemplates = stickyBuilt.checkpointToolTemplates
  }
  const stickyTemplates = stickyBuilt.templates
  const foldShape = syncFoldShape()
  const entry: TranscriptBodyCache = {
    blocks: state.blocks,
    state,
    checkpoint: lastCheckpoint,
    groups,
    ptcSummaries,
    userTemplates: stickyBuilt.userTemplates,
    lastUserBlockIndex: stickyBuilt.lastUserBlockIndex,
    toolTemplates: stickyBuilt.toolTemplates,
    fileRegions,
    disclosures,
    runningSpinnerRows,
    mathMode: options.mathMode,
    mermaidMode: options.mermaidMode,
    toolDetailsKey: options.toolDetailsKey,
    turnDetailsKey: options.turnDetailsKey,
    blockDrawStarts,
    width: options.width,
    colors: options.colors,
    depth,
    themeName,
    terminalKey: terminalKey(options),
    linkScope: options.linkScope,
    toolsExpanded,
    expandedTools,
    rawTools,
    expandedReasoning,
    hideThinking,
    showFileChanges,
    foldedReplies,
    transcriptView,
    collapseTiming,
    performanceUsage,
    turnUsage: state.turnUsage,
    openedGroups,
    expandedOutputs,
    searchKey,
    turnSpans: state.turnSpans,
    status: state.status,
    focusBlock,
    selectedProcess: options.selectedProcess,
    foldShape,
    foldMarks,
    liveFrom,
    lines,
    blockStarts,
    stickyTemplates,
  }
  transcriptBodyCache.set(state.blocks, entry)
  rememberCache(entry)
  emitCache(resume === undefined ? 'full' : 'resume')
  return {
    lines, blockStarts, blockDrawStarts, fileRegions, disclosures, runningSpinnerRows, foldShape, foldMarks, liveFrom, occurrences, matches,
    resolveStickyHeaders: (offset, bodyLength) => resolveStickyHeaders(entry, offset, bodyLength),
    shiftedDisclosures: offset => shiftedDisclosuresFor(entry, offset),
    shiftedFileRegions: offset => shiftedFileRegionsFor(entry, offset),
  }
}

const stickyLabelCache = new WeakMap<Block, { key: string; text: string }>()

function buildStickyHeaderTemplates(
  blocks: readonly Block[],
  blockStarts: readonly number[],
  lines: readonly string[],
  disclosures: readonly TranscriptDisclosure[],
  theme: Theme,
  width: number,
  prefix?: {
    startBlock: number
    disclosureStart: number
    userTemplates: StickyHeaderTemplate[]
    lastUserBlockIndex: number
    toolTemplates: StickyHeaderTemplate[]
  },
  checkpointBlock?: number,
  checkpointDisclosures?: number,
): {
  templates: StickyHeaderTemplate[]
  userTemplates: StickyHeaderTemplate[]
  lastUserBlockIndex: number
  toolTemplates: StickyHeaderTemplate[]
  checkpointUserTemplates: number
  checkpointLastUserBlockIndex: number
  checkpointToolTemplates: number
} {
  const userTemplates: StickyHeaderTemplate[] = prefix === undefined ? [] : prefix.userTemplates
  let lastUserBlockIndex = prefix === undefined ? -1 : prefix.lastUserBlockIndex
  const startBlock = prefix?.startBlock ?? 0
  if (prefix !== undefined && lastUserBlockIndex >= 0 && lastUserBlockIndex === startBlock - 1 && userTemplates.length > 0) {
    const prev = userTemplates[userTemplates.length - 1]!
    userTemplates[userTemplates.length - 1] = { ...prev, start: blockStarts[startBlock] ?? lines.length }
  }
  const padding = width > 4 ? 2 : 0
  const padStr = ' '.repeat(padding)
  const labelBudget = Math.max(1, width - padding * 2)
  const labelKey = `${width}\u0000${theme.key}`
  let checkpointUserTemplates = userTemplates.length
  let checkpointLastUserBlockIndex = lastUserBlockIndex
  for (let at = startBlock; at < blocks.length; at += 1) {
    if (at === checkpointBlock) {
      checkpointUserTemplates = userTemplates.length
      checkpointLastUserBlockIndex = lastUserBlockIndex
    }
    const block = blocks[at]!
    if (block.kind !== 'user') continue
    const previous = userTemplates.at(-1)
    if (previous !== undefined) {
      userTemplates[userTemplates.length - 1] = { ...previous, end: blockStarts[at]! }
    }
    const cachedLabel = stickyLabelCache.get(block)
    let labelText = cachedLabel?.text
    if (cachedLabel?.key !== labelKey) {
      const label = truncateToWidth(promptSummary(block), labelBudget)
      labelText = paintSurface(theme, 'userMessageBg', 'userMessageText', padToWidth(padStr + label, width))
      stickyLabelCache.set(block, { key: labelKey, text: labelText })
    }
    userTemplates.push({
      start: blockStarts[at + 1] ?? lines.length,
      end: undefined,
      text: labelText!,
    })
    lastUserBlockIndex = at
  }
  // Tool context takes precedence in the existing single pinned row. Only
  // painted detail spans participate; folded calls and following replies do not.
  const toolTemplates: StickyHeaderTemplate[] = prefix === undefined ? [] : prefix.toolTemplates
  const disclosureStart = prefix?.disclosureStart ?? 0
  let checkpointToolTemplates = toolTemplates.length
  for (let i = disclosureStart; i < disclosures.length; i += 1) {
    if (i === checkpointDisclosures) checkpointToolTemplates = toolTemplates.length
    const target = disclosures[i]!
    if (target.detailEnd === undefined) continue
    const block = blocks[target.block]
    if (block?.kind !== 'tool') continue
    const title = lines[target.row]!
    const titleStart = block.parentCallId === undefined ? 4 : 6
    const label = sliceCells(title, titleStart, (target.actionColumn ?? width) - titleStart).trimEnd()
    toolTemplates.push({
      start: target.row + 1,
      end: target.detailEnd,
      text: paintSurface(theme, 'toolAltBg', 'toolOutput', padToWidth(truncateToWidth('  ' + label, width), width)),
    })
  }
  const templates = toolTemplates.length === 0 ? userTemplates : [...userTemplates, ...toolTemplates]
  return {
    templates,
    userTemplates,
    lastUserBlockIndex,
    toolTemplates,
    checkpointUserTemplates,
    checkpointLastUserBlockIndex,
    checkpointToolTemplates,
  }
}

function resolveStickyHeaders(
  entry: TranscriptBodyCache,
  offset: number,
  bodyLength: number,
): readonly { start: number; end: number; text: string }[] {
  const cached = entry.stickyCache
  if (cached !== undefined && cached.offset === offset && cached.bodyLength === bodyLength) {
    return cached.headers
  }
  const headers = entry.stickyTemplates.map(item => ({
    start: offset + item.start,
    end: item.end === undefined ? bodyLength : offset + item.end,
    text: item.text,
  }))
  entry.stickyCache = { offset, bodyLength, headers }
  return headers
}

function commandSurfaceName(block: Block | undefined): string | undefined {
  if (block?.kind === 'commandOutput') return block.command
  return undefined
}

/** Rows moved per Shift+Arrow (OMP ScrollView `fastScrollLines`). */
export const TRANSCRIPT_FAST_SCROLL = 5

const promptSummaryCache = new WeakMap<Block, string>()

function promptSummary(block: Extract<Block, { kind: 'user' }>): string {
  const cached = promptSummaryCache.get(block)
  if (cached !== undefined) return cached
  const summary = maskSecrets(block.text).replace(/\s+/gu, ' ').trim()
  promptSummaryCache.set(block, summary)
  return summary
}

function earlierLabel(count: number): string {
  return '… ↑ ' + count + ' earlier line' + (count === 1 ? '' : 's') + ' ⟨Pg↑⟩'
}

function laterLabel(count: number): string {
  return '… ↓ ' + count + ' later line' + (count === 1 ? '' : 's') + ' ⟨Pg↓⟩'
}

/**
 * Window `body` into `budget` rows with ↑/↓ overflow markers.
 * `start` is the first body row to keep; non-finite values pin to the tail.
 *
 * `documentRows` says which of `body`'s rows the returned lines are, and where
 * in the returned lines they start. A window that is nothing but an overflow
 * marker carries none: `null`, because the frame drew no body rather than
 * because the caller forgot to say.
 */
export function windowTranscript(
  body: readonly string[],
  budget: number,
  start: number,
  theme: Theme,
): TranscriptScroll & { lines: string[] } {
  const len = body.length
  if (budget <= 0) {
    return { lines: [], start: 0, maxStart: 0, budget, hiddenAbove: len, hiddenBelow: 0, documentRows: null }
  }
  if (len <= budget) {
    return {
      lines: [...body], start: 0, maxStart: 0, budget, hiddenAbove: 0, hiddenBelow: 0,
      documentRows: { documentStart: 0, documentEnd: len, frameStart: 0 },
    }
  }

  const maxStart = Math.max(0, len - (budget - 1))
  const s = Number.isFinite(start) ? Math.max(0, Math.min(Math.trunc(start), maxStart)) : maxStart
  const atTail = s >= maxStart
  const atTop = s <= 0

  if (budget === 1) {
    const label = atTail
      ? earlierLabel(len)
      : atTop
        ? laterLabel(len)
        : '… ↑ ' + s + ' · ↓ ' + (len - s) + ' ⟨Pg↑/Pg↓⟩'
    return {
      lines: [theme.fg('dim', label)],
      start: s,
      maxStart,
      budget,
      hiddenAbove: atTail ? len : s,
      hiddenBelow: atTail ? 0 : len - s,
      documentRows: null,
    }
  }

  if (atTail) {
    const take = budget - 1
    const hiddenAbove = len - take
    return {
      lines: [theme.fg('dim', earlierLabel(hiddenAbove)), ...body.slice(hiddenAbove)],
      documentRows: { documentStart: hiddenAbove, documentEnd: len, frameStart: 1 },
      start: hiddenAbove,
      maxStart,
      budget,
      hiddenAbove,
      hiddenBelow: 0,
    }
  }

  if (atTop) {
    const take = budget - 1
    const hiddenBelow = len - take
    return {
      lines: [...body.slice(0, take), theme.fg('dim', laterLabel(hiddenBelow))],
      documentRows: { documentStart: 0, documentEnd: take, frameStart: 0 },
      start: 0,
      maxStart,
      budget,
      hiddenAbove: 0,
      hiddenBelow,
    }
  }

  if (budget === 2) {
    return {
      lines: [theme.fg('dim', earlierLabel(s)), body[s] ?? ''],
      documentRows: { documentStart: s, documentEnd: s + 1, frameStart: 1 },
      start: s,
      maxStart,
      budget,
      hiddenAbove: s,
      hiddenBelow: len - s - 1,
    }
  }

  const take = budget - 2
  const hiddenBelow = len - s - take
  return {
    lines: [
      theme.fg('dim', earlierLabel(s)),
      ...body.slice(s, s + take),
      theme.fg('dim', laterLabel(hiddenBelow)),
    ],
    documentRows: { documentStart: s, documentEnd: s + take, frameStart: 1 },
    start: s,
    maxStart,
    budget,
    hiddenAbove: s,
    hiddenBelow,
  }
}

const IMAGE_MARKER = /\[Image #\d+(?:, \d+x\d+)?\]/gu

function imageMarkerRanges(text: string): { start: number; end: number }[] {
  return [...text.matchAll(IMAGE_MARKER)].map(match => ({
    start: match.index,
    end: match.index + match[0].length,
  }))
}

function coveringRange(
  ranges: readonly { start: number; end: number }[],
  index: number,
): { start: number; end: number } | undefined {
  return ranges.find(range => range.start <= index && index < range.end)
}

function nextRangeStart(ranges: readonly { start: number; end: number }[], index: number): number {
  let next = Number.POSITIVE_INFINITY
  for (const range of ranges) {
    if (range.start > index && range.start < next) next = range.start
  }
  return next
}

/** Paint a wrapped composer slice: leading `/name` plus image markers. */
function paintComposerInputSlice(
  fullText: string,
  slice: string,
  sourceStart: number,
  theme: Theme,
  slashRanges: readonly { start: number; end: number }[],
  images: readonly { start: number; end: number }[],
): string {
  const sourceEnd = sourceStart + slice.length
  if (slashRanges.length === 0 && images.length === 0) return slice

  let output = ''
  let cursor = sourceStart
  while (cursor < sourceEnd) {
    const image = coveringRange(images, cursor)
    if (image !== undefined) {
      const end = Math.min(image.end, sourceEnd)
      output += theme.underline(theme.bold(theme.fg('accent', fullText.slice(cursor, end))))
      cursor = end
      continue
    }
    const command = coveringRange(slashRanges, cursor)
    if (command !== undefined) {
      const end = Math.min(command.end, sourceEnd, nextRangeStart(images, cursor))
      output += theme.bold(theme.fg('accent', fullText.slice(cursor, end)))
      cursor = end
      continue
    }
    const end = Math.min(sourceEnd, nextRangeStart(images, cursor), nextRangeStart(slashRanges, cursor))
    output += fullText.slice(cursor, end)
    cursor = end
  }
  return output
}

/** Maximum number of queued composer submissions kept visible above the editor. */
export const QUEUED_SUBMISSION_PREVIEW = 3

/** Maximum number of Todo items kept visible above the composer. */
export const TODO_PREVIEW = 5

/** Maximum number of descendant subagents kept visible above the composer. */
export const SUBAGENT_PREVIEW = 5

function todoPreviewStart(todos: readonly TodoItem[]): number {
  if (todos.length <= TODO_PREVIEW) return 0
  const active = todos.findIndex(todo => todo.status === 'in_progress')
  if (active >= 0) return active
  const pending = todos.findIndex(todo => todo.status === 'pending')
  return pending >= 0 ? pending : Math.max(0, todos.length - TODO_PREVIEW)
}

/** A side question's own pane, docked above the composer. */
export interface AsidePanel {
  question: string
  text: string
  status: 'running' | 'done' | 'error'
  detail?: string
  /** First wrapped row shown, so a long answer can be read back. */
  scroll: number
}

/** How many rows the pane may take before it starts scrolling. */
const ASIDE_MAX_ROWS = 12

/**
 * The side-conversation pane: a mauve surface with the question, the answer,
 * and how to leave.
 *
 * A pane rather than a transcript block because the exchange belongs to a
 * conversation that is not this one: the reader is working in the transcript, and
 * an answer from elsewhere should not become a row of it. Docked above the
 * composer, `Esc` closes it and the session looks exactly as it did.
 */
export function renderAside(panel: AsidePanel, theme: Theme, width: number, available = ASIDE_MAX_ROWS): string[] {
  if (width <= 0) return []
  const inset = width > 4 ? 2 : 0
  const room = Math.max(1, width - inset * 2)
  const pad = ' '.repeat(inset)
  const head = theme.bold(theme.fg('customMessageLabel', '/btw')) + ' ' + theme.fg('toolTitle', panel.question)
  const body = panel.text === ''
    ? [theme.fg('dim', panel.status === 'running' ? '…' : 'No answer.')]
    : renderMarkdown(panel.text, theme, room)
  const detail = panel.detail === undefined || panel.detail === ''
    ? []
    : ['', theme.fg('dim', panel.detail)]
  const hint = theme.fg('dim', formatOverlayHint([{ keys: '↑↓', action: 'scroll' }, { keys: '/copy', action: 'copy' }, { keys: 'Esc', action: 'close' }], 'lowercase', theme.language))
  // Two vertical padding rows (or rules without colour), the question, its blank
  // line, and the hint are always drawn. What is left is the answer's window, so
  // the pane never grows past its cap.
  const cap = Math.max(6, Math.min(ASIDE_MAX_ROWS, available))
  const windowRows = Math.max(1, cap - 5)
  const content = [...body, ...detail]
  const maxStart = Math.max(0, content.length - windowRows)
  const first = Math.max(0, Math.min(panel.scroll, maxStart))
  const inner = [
    truncateToWidth(head, room),
    '',
    ...content.slice(first, first + windowRows).map(line => truncateToWidth(line, room)),
    truncateToWidth(hint, room),
  ]
  if (theme.colors) {
    return ['', ...inner, ''].map(line =>
      paintSurface(theme, 'asideBg', 'toolOutput', padToWidth(line === '' ? '' : pad + line, width)))
  }
  const rule = '─'.repeat(width)
  return [rule, ...inner.map(line => truncateToWidth(line === '' ? '' : pad + line, width)), rule]
}

function compactTodos(todos: readonly TodoItem[], theme: Theme, width: number): string[] {
  if (todos.length === 0 || width <= 0) return []
  const completed = todos.filter(todo => todo.status === 'completed').length
  const active = todos.find(todo => todo.status === 'in_progress')
  const line = '  ' + theme.bold(theme.fg('accent', 'Todos'))
    + theme.fg('dim', ` · ${completed}/${todos.length}`)
    + (active === undefined ? '' : theme.fg('dim', ' · ') + theme.fg('accent', SYMBOL.running + ' ' + active.content))
  return [truncateToWidth(line, width)]
}

/** Compact, unframed Todo tree placed above queued messages. */
export function renderTodos(todos: readonly TodoItem[], theme: Theme, width: number): string[] {
  if (todos.length === 0 || width <= 0) return []
  const completed = todos.filter(todo => todo.status === 'completed').length
  const header = '  ' + theme.bold(theme.fg('accent', 'Todos'))
    + theme.fg('dim', ` · ${completed}/${todos.length}`)
  const start = todoPreviewStart(todos)
  const end = Math.min(todos.length, start + TODO_PREVIEW)
  const rows: Array<TodoItem | string> = [
    ...(start === 0 ? [] : [`… ${start} earlier`]),
    ...todos.slice(start, end),
    ...(end === todos.length ? [] : [`… ${todos.length - end} more`]),
  ]
  const lines = [header, ...rows.map((row, index) => {
    const branch = '  ' + theme.fg('dim', index === rows.length - 1 ? '└─' : '├─') + ' '
    if (typeof row === 'string') return branch + theme.fg('dim', row)
    const todo = row
    if (todo.status === 'completed') {
      return branch + theme.fg('success', SYMBOL.success + ' ' + theme.strikethrough(todo.content))
    }
    if (todo.status === 'in_progress') {
      return branch + theme.fg('accent', SYMBOL.running + ' ' + todo.content)
    }
    return branch + theme.fg('dim', SYMBOL.pending + ' ' + todo.content)
  })]
  return lines.map(line => truncateToWidth(line, width))
}

/** First row the bar shows; the provider starts its selection here. */
export function subagentPreviewStart(agents: readonly TuiSubagentView[]): number {
  if (agents.length <= SUBAGENT_PREVIEW) return 0
  const active = agents.findIndex(agent => agent.phase === 'running' || agent.phase === 'starting')
  if (active >= 0) return Math.max(0, Math.min(active, agents.length - SUBAGENT_PREVIEW))
  const waiting = agents.findIndex(agent => agent.phase === 'waiting')
  return waiting >= 0
    ? Math.max(0, Math.min(waiting, agents.length - SUBAGENT_PREVIEW))
    : Math.max(0, agents.length - SUBAGENT_PREVIEW)
}

function subagentPhaseGlyph(phase: TuiSubagentPhase, theme: Theme, spinnerFrame: number): string {
  if (phase === 'running' || phase === 'starting') {
    if (spinnerFrame < 0) return theme.fg('accent', SYMBOL.running)
    return theme.fg('accent', SPINNER[spinnerFrame % SPINNER.length] ?? SYMBOL.running)
  }
  if (phase === 'stopped') return theme.fg('warning', '■')
  if (phase === 'error') return theme.fg('error', SYMBOL.error)
  return theme.fg('success', SYMBOL.success)
}

const SUBAGENT_PHASE_LABELS: Record<TuiSubagentPhase, string> = {
  starting: 'Starting', running: 'Running', waiting: 'Ready', completed: 'Done', stopped: 'Stopped', error: 'Failed',
}

/** How long a child has been (or was) running, as one label. */
export function formatAgentElapsed(agent: TuiSubagentView, now = Date.now()): string {
  if (agent.startedAt === undefined) return '—'
  const live = agent.phase === 'running' || agent.phase === 'starting'
  const ms = Math.max(0, (live ? now : agent.updatedAt ?? now) - agent.startedAt)
  if (ms < 1_000) return `${Math.round(ms)}ms`
  if (ms < 60_000) return `${(ms / 1_000).toFixed(ms < 10_000 ? 1 : 0)}s`
  return `${Math.floor(ms / 60_000)}m${String(Math.floor((ms % 60_000) / 1_000)).padStart(2, '0')}s`
}

export function subagentDisplayTitle(agent: { readonly name?: string; readonly label: string }): string {
  return agent.name !== undefined && agent.name !== '' && agent.name !== agent.label
    ? `${agent.name} · ${agent.label}`
    : agent.label
}

function subagentRowText(agent: TuiSubagentView, theme: Theme): string {
  const indent = agent.depth > 1 ? '  '.repeat(agent.depth - 1) : ''
  return `${indent}${subagentDisplayTitle(agent)} · ${theme.text(agent.needsApproval ? 'Needs approval' : SUBAGENT_PHASE_LABELS[agent.phase])}`
}

/** Choose one viewport for workflows and agents so neither can crowd out the composer. */
export function rosterPreviewStart(roster: TuiSubagentRoster | undefined): number {
  const items = rosterItems(roster)
  const activeWorkflow = items.findIndex(item => item.kind === 'workflow' && item.run.status === 'open')
  if (activeWorkflow >= 0) return Math.max(0, Math.min(activeWorkflow, items.length - SUBAGENT_PREVIEW))
  return Math.max(0, Math.min((roster?.workflows?.length ?? 0) + subagentPreviewStart(roster?.agents ?? []), items.length - SUBAGENT_PREVIEW))
}

/** Compact, unframed descendant-subagent tree placed above Todos. */
export function renderSubagents(
  roster: TuiSubagentRoster | undefined,
  theme: Theme,
  width: number,
  spinnerFrame = 0,
  inspectedId?: string,
  selected?: number,
): string[] {
  const agents = roster?.agents ?? []
  const items = rosterItems(roster)
  if (items.length === 0 || width <= 0) return []
  const running = agents.filter(agent => agent.phase === 'running' || agent.phase === 'starting').length
  const failed = agents.filter(agent => agent.phase === 'error').length
  const waiting = agents.filter(agent => agent.phase === 'waiting').length
  const done = agents.filter(agent => agent.phase === 'completed').length
  const stopped = agents.filter(agent => agent.phase === 'stopped').length
  const attention = agents.filter(agent => agent.needsApproval).length
  const counts = [
    attention === 0 ? undefined : theme.text('{count} need approval', { count: attention }),
    stopped === 0 ? undefined : theme.text('{count} stopped', { count: stopped }),
    running === 0 ? undefined : theme.text('{count} running', { count: running }),
    waiting === 0 ? undefined : theme.text('{count} ready', { count: waiting }),
    done === 0 ? undefined : theme.text('{count} done', { count: done }),
    failed === 0 ? undefined : theme.text('{count} failed', { count: failed }),
  ].filter((part): part is string => part !== undefined)
  const pointing = selected !== undefined
  const headerBody = theme.bold(theme.fg('accent', theme.text('Agents')))
    + (counts.length === 0 ? '' : theme.fg('dim', ` · ${counts.join(' · ')}`))
    // Short enough to survive a narrow bar: the counts already use the width.
    + theme.fg('dim', pointing ? ' · ' + theme.text('↑↓ · Enter open · Esc') : ' · ' + theme.text('↑↓ select'))
  const header = '  ' + (pointing ? theme.inverse(headerBody) : headerBody)
  const start = selected === undefined ? rosterPreviewStart(roster) : Math.max(0, Math.min(selected, items.length - SUBAGENT_PREVIEW))
  const end = Math.min(items.length, start + SUBAGENT_PREVIEW)
  const rows = [
    ...(start === 0 ? [] : [`… ${start} earlier`]),
    ...items.slice(start, end),
    ...(end === items.length ? [] : [`… ${items.length - end} more`]),
  ]
  const lines = [header, ...rows.map((item, index) => {
    const branch = '  ' + theme.fg('dim', index === rows.length - 1 ? '└─' : '├─') + ' '
    if (typeof item === 'string') return branch + theme.fg('dim', item)
    const pointed = selected !== undefined && items[selected]?.key === item.key
    if (item.kind === 'workflow') {
      const run = item.run
      const body = (pointed ? SYMBOL.cursor + ' ' : '') + theme.text('Workflow') + ` · ${run.name} · ` + theme.text(workflowStatus(run.status))
        + (run.phase === undefined ? '' : ` · ${run.phase}`)
      return branch + theme.fg(run.status === 'completed' ? 'success' : run.status === 'open' ? 'accent' : 'warning', pointed ? theme.bold(body) : body)
    }
    const row = item.agent
    const current = inspectedId === row.id
    const paint = row.phase === 'completed'
      ? (text: string) => theme.fg('dim', theme.strikethrough(text))
      : row.phase === 'error'
        ? (text: string) => theme.fg('error', text)
        : row.phase === 'waiting'
          ? (text: string) => theme.fg('dim', text)
          : (text: string) => text
    const marker = current || pointed ? theme.fg('accent', SYMBOL.cursor) + ' ' : ''
    const body = marker + subagentPhaseGlyph(row.phase, theme, spinnerFrame) + ' ' + paint(subagentRowText(row, theme))
    return branch + (current || pointed ? theme.bold(body) : body)
  })]
  return lines.map(line => truncateToWidth(line, width))
}

/** Persistent inspect chrome: stays visible while the child transcript scrolls. */
export function renderInspectBanner(
  inspected: TuiInspectedSubagent | undefined,
  theme: Theme,
  width: number,
  spinnerFrame = 0,
): string[] {
  if (inspected === undefined || width <= 0) return []
  const guidance = inspected.phase === 'running' || inspected.phase === 'starting'
    ? theme.text('Ctrl+C stops this agent · Esc to return')
    : inspected.writable ? theme.text('Esc to return') : theme.text('Read-only · Esc to return')
  const line = '  ' + theme.fg('accent', '←') + ' ' + subagentPhaseGlyph(inspected.phase, theme, spinnerFrame)
    + ' ' + theme.bold(subagentDisplayTitle(inspected))
    + theme.fg('dim', ' · ' + theme.text(inspected.needsApproval ? 'Needs approval' : SUBAGENT_PHASE_LABELS[inspected.phase]))
    + theme.fg('dim', ` · ${guidance}`)
  return [truncateToWidth(line, width)]
}

function queuedSubmissionLabel(submission: TuiSubmission): string {
  const text = submission.text.replaceAll('\r\n', '\n').replaceAll('\r', '\n')
    .replaceAll('\n', ' ↵ ')
    .replace(/\s+/gu, ' ')
    .trim()
  if (text !== '') return text
  const count = submission.images.length
  return count === 0 ? '(empty message)' : `${count} image${count === 1 ? '' : 's'}`
}

function queuedMessageLabel(message: UserMessage): string {
  const text = contentToText(message.content).replaceAll('\r\n', '\n').replaceAll('\r', '\n')
    .replaceAll('\n', ' ↵ ')
    .replace(/\s+/gu, ' ')
    .trim()
  if (text !== '') return text
  const count = message.content.filter(block => block.type === 'image').length
  return count === 0 ? '(empty message)' : `${count} image${count === 1 ? '' : 's'}`
}

/**
 * One fixed row above the composer for a turn that ended in failure.
 *
 * The transcript keeps its own error notice, but transcript rows scroll into
 * native history while the composer stays put: without this row a turn that
 * failed while the user was reading elsewhere leaves an apparently idle screen.
 * The row is bounded to a single line so it cannot squeeze the transcript.
 */
export function renderTurnError(text: string, theme: Theme, width: number, canContinue = false): string[] {
  if (text === '' || width <= 0) return []
  const prefix = SYMBOL.error + ' '
  const hint = canContinue ? ' · ' + theme.text('Alt+R continue') : ''
  // Drop the retry hint before the message itself when the terminal is narrow.
  const suffix = width - 2 - visibleWidth(prefix) - visibleWidth(hint) >= 8 ? hint : ''
  const budget = Math.max(1, width - 2 - visibleWidth(prefix) - visibleWidth(suffix))
  const line = ' '
    + theme.fg('error', prefix)
    + theme.fg('error', truncateToWidth(text, budget))
    + (suffix === '' ? '' : theme.fg('dim', suffix))
  return [padToWidth(line, width)]
}

/** Human guidance remains visible until the Harness claims it for a model step. */
export function renderSteering(inbox: readonly UserMessage[], theme: Theme, width: number): string[] {
  const messages = inbox.filter(message => message.source.kind === 'user')
  if (messages.length === 0 || width <= 0) return []
  const latest = queuedMessageLabel(messages[0]!)
  const count = messages.length > 1 ? ` · ${messages.length}` : ''
  return [truncateToWidth('  ' + theme.fg('border', '│') + ' '
    + theme.bold(theme.fg('accent', theme.text('Steer · next step') + count))
    + theme.fg('dim', ' · ') + theme.fg('text', latest), width)]
}

/** Compact, unframed pending-message view placed immediately above the composer. */
export function renderQueuedSubmissions(
  submissions: readonly (TuiSubmission & { recovered?: boolean })[],
  theme: Theme,
  width: number,
  inbox: readonly UserMessage[] = [],
  editable = true,
): string[] {
  const labels = [
    ...inbox.filter(message => message.source.kind === 'user').map(queuedMessageLabel),
    ...submissions.map(submission => theme.text(submission.recovered ? 'Recovered' : 'Sending') + ' · ' + queuedSubmissionLabel(submission)),
  ]
  if (labels.length === 0 || width <= 0) return []
  const start = Math.max(0, labels.length - QUEUED_SUBMISSION_PREVIEW)
  const hidden = start
  const accepted = inbox.some(message => message.source.kind === 'user')
  const recovered = submissions.some(submission => submission.recovered)
  const queueLabel = theme.bold(theme.fg('accent', theme.text(accepted ? 'Queue' : recovered ? 'Recovered' : 'Sending')))
  const timing = theme.text(recovered ? 'review before sending' : accepted ? 'next turn' : 'not yet accepted')
  const rail = '  ' + theme.fg('border', '│') + ' '
  const alignAction = (left: string, action: string, preserveAction = true): string => {
    const leftWidth = visibleWidth(left)
    const actionWidth = visibleWidth(action)
    if (leftWidth + actionWidth + 2 <= width) {
      return left + ' '.repeat(width - leftWidth - actionWidth) + action
    }
    if (!preserveAction || actionWidth + 4 >= width) return truncateToWidth(left, width)
    const paintedLeft = truncateToWidth(left, width - actionWidth - 2)
    return paintedLeft + '  ' + action
  }
  const editSingleHint = !editable ? '' : width >= 72 ? theme.text('↑/Alt+Up recall · Alt+Q manage') : theme.text('Alt+Q manage')
  const editMultiHint = !editable ? '' : width >= 72 ? theme.text('↑ recall latest · Alt+Q manage') : theme.text('Alt+Q manage')
  if (labels.length === 1) {
    return [alignAction(
      rail + queueLabel + theme.fg('dim', ' · ') + theme.fg('dim', timing + ' · ') + theme.fg('text', accepted ? labels[0] ?? '' : queuedSubmissionLabel(submissions[0]!)),
      theme.fg('dim', editSingleHint),
    )]
  }
  const summary = ` · ${labels.length} · ${timing}${hidden === 0 ? '' : ' · ' + theme.text('{count} earlier', { count: hidden })}`
  const visibleLabels = labels.slice(start)
  const lines = [
    alignAction(rail + queueLabel + theme.fg('dim', summary), theme.fg('dim', editMultiHint), false),
    ...visibleLabels.map((label, index) =>
      rail + theme.fg(index === visibleLabels.length - 1 ? 'accent' : 'dim', String(start + index + 1))
        + '  ' + theme.fg('text', label)),
  ]
  return lines.map(line => truncateToWidth(line, width))
}

/**
 * Compose the startup header, transcript, working row, and ruled editor into
 * one frame — the oh-my-pi surface.
 * @param state - transcript state.
 * @param options - terminal geometry and input state.
 * @returns the frame to hand to a renderer.
 */
function windowBodyParts(
  welcome: readonly string[],
  hasSeparator: boolean,
  transcriptLines: readonly string[],
  budget: number,
  start: number,
  theme: Theme,
): TranscriptScroll & { lines: string[] } {
  const sep = hasSeparator ? 1 : 0
  const transcriptOffset = welcome.length + sep
  const len = transcriptOffset + transcriptLines.length
  const slice = (from: number, to: number): string[] => {
    const clampedFrom = Math.max(0, Math.min(len, from))
    const clampedTo = Math.max(clampedFrom, Math.min(len, to))
    const out: string[] = []
    if (clampedFrom < welcome.length) {
      const end = Math.min(welcome.length, clampedTo)
      for (let i = clampedFrom; i < end; i += 1) out.push(welcome[i]!)
    }
    if (hasSeparator && clampedFrom <= welcome.length && clampedTo > welcome.length) {
      out.push('')
    }
    if (clampedTo > transcriptOffset) {
      const tFrom = Math.max(0, clampedFrom - transcriptOffset)
      const tTo = clampedTo - transcriptOffset
      for (let i = tFrom; i < tTo; i += 1) out.push(transcriptLines[i]!)
    }
    return out
  }
  if (budget <= 0) {
    return { lines: [], start: 0, maxStart: 0, budget, hiddenAbove: len, hiddenBelow: 0, documentRows: null }
  }
  if (len <= budget) {
    return {
      lines: slice(0, len), start: 0, maxStart: 0, budget, hiddenAbove: 0, hiddenBelow: 0,
      documentRows: { documentStart: 0, documentEnd: len, frameStart: 0 },
    }
  }
  const maxStart = Math.max(0, len - (budget - 1))
  const s = Number.isFinite(start) ? Math.max(0, Math.min(Math.trunc(start), maxStart)) : maxStart
  const atTail = s >= maxStart
  const atTop = s <= 0
  if (budget === 1) {
    const label = atTail
      ? earlierLabel(len)
      : atTop
        ? laterLabel(len)
        : '… ↑ ' + s + ' · ↓ ' + (len - s) + ' ⟨Pg↑/Pg↓⟩'
    return {
      lines: [theme.fg('dim', label)],
      start: s,
      maxStart,
      budget,
      hiddenAbove: atTail ? len : s,
      hiddenBelow: atTail ? 0 : len - s,
      documentRows: null,
    }
  }
  if (atTail) {
    const take = budget - 1
    const hiddenAbove = len - take
    return {
      lines: [theme.fg('dim', earlierLabel(hiddenAbove)), ...slice(hiddenAbove, len)],
      documentRows: { documentStart: hiddenAbove, documentEnd: len, frameStart: 1 },
      start: hiddenAbove,
      maxStart,
      budget,
      hiddenAbove,
      hiddenBelow: 0,
    }
  }
  if (atTop) {
    const take = budget - 1
    const hiddenBelow = len - take
    return {
      lines: [...slice(0, take), theme.fg('dim', laterLabel(hiddenBelow))],
      documentRows: { documentStart: 0, documentEnd: take, frameStart: 0 },
      start: 0,
      maxStart,
      budget,
      hiddenAbove: 0,
      hiddenBelow,
    }
  }
  if (budget === 2) {
    return {
      lines: [theme.fg('dim', earlierLabel(s)), slice(s, s + 1)[0] ?? ''],
      documentRows: { documentStart: s, documentEnd: s + 1, frameStart: 1 },
      start: s,
      maxStart,
      budget,
      hiddenAbove: s,
      hiddenBelow: len - s - 1,
    }
  }
  const take = budget - 2
  const hiddenBelow = len - s - take
  return {
    lines: [
      theme.fg('dim', earlierLabel(s)),
      ...slice(s, s + take),
      theme.fg('dim', laterLabel(hiddenBelow)),
    ],
    documentRows: { documentStart: s, documentEnd: s + take, frameStart: 1 },
    start: s,
    maxStart,
    budget,
    hiddenAbove: s,
    hiddenBelow,
  }
}

export function renderView(state: TranscriptState, options: ViewOptions): Frame {
  const theme = createTheme(
    options.colors === true,
    options.colorDepth ?? 'truecolor',
    options.themeName ?? 'dark',
    options.terminal,
    options.language,
    options.compactLinks,
  )
  const width = options.width
  const height = options.height
  const appName = options.appName ?? 'omdsh'
  const version = options.version ?? '0.1.0'
  const pwd = options.pwd ?? ''
  const motion = options.motion ?? 'full'
  const spinnerFrame = motion === 'off' ? -1 : options.spinnerFrame ?? 0
  if (options.fileBrowser !== undefined) {
    const browser = renderFileBrowser(options.transientStatus === undefined ? options.fileBrowser
      : { ...options.fileBrowser, notice: options.transientStatus }, theme, width, height)
    return { ...browser, lines: fitFrame(browser.lines, width), documentRows: null }
  }
  if (options.trajectory !== undefined) {
    const trajectory = renderTrajectory(options.transientStatus === undefined ? options.trajectory
      : { ...options.trajectory, notice: options.transientStatus }, theme, width, height)
    return {
      lines: fitFrame(trajectory.lines, width),
      cursor: trajectory.cursor,
      cursorVisible: trajectory.cursorVisible,
      // A full-screen surface drew no transcript body.
      documentRows: null,
    }
  }
  if (options.promptSelector?.renderDocument === undefined && (options.promptSelector?.request.presentation === 'plan-review' || options.promptSelector?.request.presentation === 'document')) {
    const review = options.promptSelector.request.documentImage === undefined ? renderPlanReviewPage(
      options.transientStatus === undefined ? options.promptSelector : { ...options.promptSelector, notice: options.transientStatus },
      theme,
      width,
      height,
      options.input,
      options.inputCursor,
      appName,
    ) : renderImagePreviewPage(options.promptSelector, theme, width, height, appName, options.imageProtocol, options.imageCellSize)
    return {
      ...(review.image === undefined ? {} : { image: review.image }),
      lines: fitFrame(review.lines, width),
      cursor: review.cursor,
      cursorVisible: review.cursorVisible === true,
      // A full-screen surface drew no transcript body.
      documentRows: null,
      ...(review.document === undefined ? {} : { promptDocument: review.document }),
      ...(review.actions === undefined ? {} : { promptActions: review.actions }),
    }
  }
  const welcome = renderWelcome({
    width,
    version,
    appName: options.displayName ?? appName,
    ...(options.cellAspect === undefined ? {} : { cellAspect: options.cellAspect }),
  }, theme)

  const transcript = renderTranscriptBody(state, options, theme)
  const hasWelcomeSeparator = welcome.length > 0 && transcript.lines.length > 0
  const transcriptStart = welcome.length + (hasWelcomeSeparator ? 1 : 0)
  const bodyLength = transcriptStart + transcript.lines.length

  // The activity is drawn inside the composer frame rather than as its own row.
  // A separate row cost a line, read as another component, and moved when the
  // composer grew; the frame is where the reader is already looking.
  const activityLabelText = state.status === 'running'
    ? options.workingLabel ?? DEEP_DRIVING_LABEL
    : state.status === 'compacting'
      ? options.workingLabel ?? theme.text('Compacting')
      : undefined
  const working: string[] = []
  const statusBar = resolveStatusBarConfig(options.statusBar, options.statusPreset)
  const emptyDraft = options.input === '' && (options.inputImages ?? 0) === 0
  const placeholder = options.inspected === undefined && state.status === 'idle'
    && emptyDraft
    ? options.modelReady === false
      ? theme.text('Run /login to connect a model')
      : (options.sessionControls?.plan?.pending ? !options.sessionControls.plan.active : options.sessionControls?.plan?.active)
        ? theme.text('Describe your task to generate a plan')
        : theme.text('Ask anything')
    : null
  const inlineHint = options.transcriptSearch !== undefined
    ? transcriptSearchHint({
      query: options.transcriptSearch.query,
      editing: options.transcriptSearch.editing,
      focus: options.transcriptSearch.focus,
    }, transcript.occurrences.length)
    : options.inspected === undefined
      ? slashInlineHint(options.input, options.inputCursor, options.commands)
        ?? placeholder
        ?? (emptyDraft && state.status === 'running' && options.steerKey !== undefined
          ? options.busyEnter === 'steer'
            ? theme.text('Enter: Steer · {key}: Queue', { key: options.alternateSendKey ?? options.queueKey ?? 'Alt+Enter' })
            : theme.text('Enter: Queue · {key}: Steer', { key: options.alternateSendKey ?? options.steerKey })
          : null)
      : options.inspected.writable
        ? slashInlineHint(options.input, options.inputCursor, options.commands) ?? (emptyDraft
          ? state.status === 'running'
            ? options.busyEnter === 'steer'
              ? theme.text('Enter: Steer · {key}: Queue', { key: options.alternateSendKey ?? options.queueKey ?? 'Alt+Enter' })
              : theme.text('Enter: Queue · {key}: Steer', { key: options.alternateSendKey ?? options.steerKey ?? 'Alt+S' })
            : theme.text('Enter to send')
          : null)
        : theme.text('Read-only · Esc to return')
  const viewed = options.inspected
  const model = viewed === undefined ? options.model : viewed.model ?? '—'
  const reasoningEffort = viewed === undefined ? options.reasoningEffort : viewed.reasoningEffort
  const sessionTitle = viewed === undefined ? options.sessionTitle : viewed.label
  const controls = viewed === undefined ? options.sessionControls : viewed.controls
  const stats = viewed === undefined ? options.sessionStats : viewed.stats
  const promptOption = options.promptSelector === undefined
    ? undefined
    : filteredPromptOptions(options.promptSelector.request, options.input, options.promptSelector.collapsed)[options.promptSelector.selected]
  const promptFocus = promptOption?.value?.startsWith('item:') ? promptOption.value.slice('item:'.length) : undefined
  const settingsFocus = promptFocus !== undefined && isStatusItemId(promptFocus) ? promptFocus : undefined
  const statusFooter = renderStatusFooter({
    model,
    ...(reasoningEffort === undefined ? {} : { reasoningEffort }),
    ...(sessionTitle === undefined || sessionTitle === '' ? {} : { sessionTitle }),
    ...(controls === undefined ? {} : { controls }),
    ...(pwd === '' ? {} : { pwd }),
    ...(options.branch === undefined || options.branch === '' ? {} : { branch: options.branch }),
    ...(stats === undefined ? {} : { stats }),
    ...(settingsFocus === undefined ? {} : { focus: settingsFocus }),
    config: statusBar,
    width,
  }, theme)
  const permissionBadge = renderPermissionBadge(controls?.permission, theme)
  const selectionLabels = options.selectionActions === undefined ? [] : [
    { action: 'copy' as const, label: '[' + uiText(options.language ?? 'en', 'Copy') + ']' },
    ...(options.selectionActions === 'copy' ? [] : [{ action: 'quote' as const, label: '[' + uiText(options.language ?? 'en', 'Quote') + ']' }]),
  ]
  // Drop whole buttons on narrow terminals; never expose a clipped click target.
  while (selectionLabels.length > 0 && visibleWidth(selectionLabels.map(item => item.label).join(' ')) + 5 > width) selectionLabels.pop()
  const selectionNote = selectionLabels.map(item => item.label).join(' ')
  const selectionHint = selectionNote + ' · ' + (options.transientStatus ?? uiText(options.language ?? 'en', 'Esc cancel'))
  const editorNote = selectionNote === '' ? options.transientStatus
    : visibleWidth(selectionHint) + 5 <= width ? selectionHint : options.transientStatus ?? selectionNote
  const editorOpts: Parameters<typeof renderEditor>[0] = {
    width,
    input: options.input,
    inputCursor: options.inputCursor,
    status: ' ' + theme.fg('accent', '🐳') + ' ',
    ...(permissionBadge === '' ? {} : { statusRight: ' ' + permissionBadge + ' ' }),
    // A composer starting with `!` is not talking to the model, and the border
    // says so the moment the character is typed — before the reader commits to
    // running anything. Green is the one ink that means "this runs on your
    // machine", which is also what a successful tool card uses.
    border: options.inspected === undefined && !options.literalInput && options.input.startsWith('!')
      ? 'shellMode'
      : options.inspected !== undefined && options.inspected.writable !== true
        || state.status === 'idle'
        ? 'border'
        : 'accent',
    ...(() => {
      if (!theme.colors) return {}
      const slash = leadingSlashCommandNameRange(options.input)
      const hasImages = options.inputImages !== undefined && options.inputImages !== 0
      if (slash === null && !hasImages) return {}
      const slashRanges = slash === null ? [] : [slash]
      const images = hasImages ? imageMarkerRanges(options.input) : []
      return {
        paintInput: (text: string, start: number) => paintComposerInputSlice(options.input, text, start, theme, slashRanges, images),
      }
    })(),
    ...(inlineHint !== null ? { inlineHint } : {}),
    ...(editorNote === undefined ? {} : { note: truncateToWidth(editorNote, Math.max(0, width - 5)) }),
    ...(activityLabelText === undefined ? {} : {
      activity: {
        frame: motion === 'off' ? SYMBOL.running : SPINNER[Math.max(0, spinnerFrame) % SPINNER.length] ?? SYMBOL.running,
        label: activityLabelText,
        shimmer: activityLabelText === DEEP_DRIVING_LABEL && motion === 'full',
      },
      spinnerFrame: Math.max(0, spinnerFrame),
    }),
  }
  /**
   * A tree is not a page.
   *
   * It used to take the whole frame, which hid the conversation the reader was
   * about to rewind to — the one thing they need to see while choosing a point in
   * it. Bounded to a little over half the screen it sits above the composer with
   * the transcript still behind it, the way pi mounts its tree selector.
   */
  const treeRows = options.promptSelector === undefined || options.promptSelector.request.presentation !== 'tree'
    ? undefined
    : renderPromptTreePage(
      options.promptSelector,
      theme,
      width,
      promptTreeHeight(height),
      options.input,
      options.inputCursor,
      appName,
    )
  const spacer = 1
  // Keep a transcript row visible besides the scroll indicator and the gap.
  const promptHeight = Math.max(1, height - working.length - statusFooter.length - spacer - 2)
  const cardOptions = options.promptSelector === undefined || treeRows !== undefined ? 0
    : filteredPromptOptions(options.promptSelector.request, options.input, options.promptSelector.collapsed).length
  let promptVisibleRows = Math.max(1, Math.min(10, promptHeight, cardOptions))
  const documentPanel = options.promptSelector?.renderDocument === undefined ? undefined : renderPlanReviewPage(
    options.transientStatus === undefined ? options.promptSelector : { ...options.promptSelector, notice: options.transientStatus }, theme, width,
    Math.max(10, Math.min(height - working.length - 4, options.promptSelector.renderDocument(theme, Math.max(1, width - 6)).length + (options.promptSelector.request.question === '' ? 6 : 8))),
    options.input, options.inputCursor, appName,
  )
  let promptSelector = documentPanel ?? treeRows ?? (options.promptSelector === undefined
    ? undefined
    : renderPromptSelector(
      options.promptSelector,
      theme,
      width,
      options.input,
      options.inputCursor,
      promptVisibleRows,
      promptHeight,
    ))
  // Make room for the footer and for details that can fit by windowing choices.
  // A scrollable detail region must not keep shrinking the option window once
  // the card already fits: options stay usable while PgUp/PgDn pages the copy.
  while (documentPanel === undefined && treeRows === undefined && options.promptSelector !== undefined
    && promptSelector !== undefined && promptVisibleRows > 1) {
    const hiddenDetailRows = promptSelector.document?.maxStart ?? 0
    const structuredCard = (options.promptSelector.request.summary?.length ?? 0) > 0
      || (options.promptSelector.request.options?.some(option => option.group !== undefined && option.group !== '') ?? false)
    if (structuredCard ? promptSelector.lines.length <= promptHeight
      : promptSelector.lines.length <= promptHeight && (hiddenDetailRows === 0 || hiddenDetailRows >= promptVisibleRows)) break
    promptSelector = renderPromptSelector(options.promptSelector, theme, width, options.input, options.inputCursor, --promptVisibleRows, promptHeight)
  }
  const settings = promptSelector !== undefined || options.settings === undefined
    ? undefined
    : renderSettings(
      options.settings,
      theme,
      width,
      settingsPanelHeight(height, statusFooter.length),
      options.transientStatus,
    )
  const search = promptSelector !== undefined || settings !== undefined || options.historySearch === undefined
    ? undefined
    : renderHistorySearch(
      options.historySearch,
      theme,
      width,
      Math.max(1, Math.min(HISTORY_SEARCH_MAX_VISIBLE, height - working.length - 8)),
    )
  const editor = promptSelector === undefined && settings === undefined && search === undefined
    ? renderEditor(editorOpts, theme)
    : undefined
  const queuedInbox = options.hiddenQueuedMessageIds === undefined
    ? state.nextTurnInbox
    : state.nextTurnInbox.filter(message => !options.hiddenQueuedMessageIds!.has(message.id))
  const queuedSubmissions = editor === undefined
    ? []
    : [
      ...renderSteering(state.nextStepInbox, theme, width),
      ...renderQueuedSubmissions(options.inspected === undefined || options.queuedSubmissionScope === options.inspected.id ? options.queuedSubmissions ?? [] : [], theme, width, queuedInbox, options.inspected === undefined || options.inspected.writable === true),
    ]
  // Above the composer and below the queue: the failure explains why the queue
  // is not moving, and the row survives until the next submission.
  const turnError = editor === undefined || options.inspected !== undefined || state.turnError === undefined
    ? []
    : renderTurnError(state.turnError, theme, width, options.canContinue === true)
  let todos = editor === undefined || options.inspected !== undefined ? [] : renderTodos(state.todos, theme, width)
  const aside = editor === undefined || options.inspected !== undefined || options.aside === undefined
    ? []
    : renderAside(options.aside, theme, width, Math.max(4, Math.floor(height / 2)))
  const goal = editor === undefined || options.inspected !== undefined || options.sessionControls?.goal === undefined
    ? []
    : renderGoalBar(options.sessionControls.goal, theme, width)
  const timeline = editor === undefined || options.inspected !== undefined || options.sessionControls?.timeline === undefined
    ? []
    : renderTimelineBar(options.sessionControls.timeline, theme, width, options.timelineSelected === true)
  const pendingCount = options.sessionControls?.pendingQuestions ?? 0
  const questions = editor === undefined || options.inspected !== undefined || pendingCount === 0
    ? []
    : [truncateToWidth(theme.fg('warning', ` ${pendingCount} pending ${pendingCount === 1 ? 'question' : 'questions'} · /questions to answer`), width)]
  const inspect = editor === undefined ? [] : renderInspectBanner(options.inspected, theme, width, spinnerFrame)
  let subagents = editor === undefined
    ? []
    : renderSubagents(options.subagents, theme, width, spinnerFrame, options.inspected?.id, options.subagentSelection)
  const autocomplete = promptSelector !== undefined || settings !== undefined || search !== undefined
    || options.autocomplete === undefined
    ? []
    : renderAutocomplete(
      options.autocomplete.items,
      options.autocomplete.selected,
      theme,
      width,
      options.autocomplete.query ?? (options.autocomplete.prefix?.startsWith('@') ? options.autocomplete.prefix.slice(1).replace(/^["']|["']$/gu, '') : undefined),
    )
  const inputLines = promptSelector?.lines ?? settings?.lines ?? search?.lines
    ?? (editor === undefined ? [] : editor.lines)
  const countReserved = (): number => aside.length + inputLines.length + working.length + inspect.length + subagents.length + todos.length + goal.length + timeline.length + questions.length + queuedSubmissions.length + turnError.length + spacer + autocomplete.length + statusFooter.length
  // On cramped terminals where stacked docked bars would squeeze the transcript
  // below a few readable rows, collapse unfocused trees to their summary row.
  if (editor !== undefined && height - countReserved() < 6) {
    if (todos.length > 1) todos = compactTodos(state.todos, theme, width)
    if (height - countReserved() < 6 && subagents.length > 1 && options.subagentSelection === undefined) {
      subagents = subagents.slice(0, 1)
    }
  }
  const reserved = countReserved()
  const budget = Math.max(0, height - reserved)
  const focusIndex = options.focusBlock === undefined
    ? undefined
    // Clamp against the blocks, not the offsets: a collapsed run's members
    // share its header's row, so the offset list can be shorter than the block
    // list, and clamping to it would aim the reader at a different block.
    : Math.max(0, Math.min(options.focusBlock, state.blocks.length - 1))
  const focusRow = focusIndex === undefined ? undefined : transcript.blockStarts[focusIndex]
  const detailEnd = focusIndex === undefined ? undefined : transcript.disclosures.find(target => target.block === focusIndex)?.detailEnd
  const focusHit = options.transcriptSearch === undefined ? undefined : transcript.occurrences[options.transcriptSearch.focus]
  const focusOffset = Math.max(0, Math.min(options.focusBlockOffset ?? 0, (detailEnd ?? 0) - (focusRow ?? 0) - 1))
  const focusStart = focusIndex === undefined ? undefined : options.focusBlockEdge === 'end'
    ? Math.max(0, (transcript.blockStarts[focusIndex + 1] ?? transcript.lines.length) - Math.max(1, budget - 2))
    : focusRow === undefined ? undefined : focusHit !== undefined && focusHit.block === focusIndex
      ? focusRow + focusHit.row
      : focusRow + focusOffset
  const requestedStart = focusStart === undefined
    ? (options.scrollStart ?? Number.POSITIVE_INFINITY)
    : transcriptStart + focusStart
  const hasOverlay = promptSelector !== undefined || settings !== undefined || search !== undefined
  const isFollowing = requestedStart === Number.POSITIVE_INFINITY && !hasOverlay
  // A run still at work reshapes as it goes — its newest rows scroll, it folds
  // when the turn ends — so none of it may freeze into history until it
  // settles, the same way a running call's rows may not.
  const livePinned = transcript.liveFrom !== undefined
    || blockMeta(state.blocks).hasRunningTool
  const windowed = isFollowing
    ? undefined
    : windowBodyParts(welcome, hasWelcomeSeparator, transcript.lines, budget, requestedStart, theme)
  const lines: string[] = windowed === undefined
    ? (() => {
      const out: string[] = [...welcome]
      if (hasWelcomeSeparator) out.push('')
      appendAll(out, transcript.lines)
      return out
    })()
    : [...windowed.lines]
  const visibleLength = lines.length
  // Paint running-tool spinner glyphs onto the visible frame without putting
  // animation phase into the cached transcript body.
  if (transcript.runningSpinnerRows.length > 0 && spinnerFrame >= 0) {
    const glyph = SPINNER[spinnerFrame % SPINNER.length] ?? SYMBOL.running
    const from = theme.fg('accent', SYMBOL.running)
    const to = theme.fg('accent', glyph)
    if (from !== to) {
      const range = windowed === undefined
        ? { documentStart: 0, documentEnd: bodyLength, frameStart: 0 }
        : windowed.documentRows
      if (range != null) {
        for (const bodyRow of transcript.runningSpinnerRows) {
          const docRow = transcriptStart + bodyRow
          if (docRow < range.documentStart || docRow >= range.documentEnd) continue
          const frameRow = range.frameStart + (docRow - range.documentStart)
          const current = lines[frameRow]
          if (current !== undefined) lines[frameRow] = current.replace(from, to)
        }
      }
    }
  }
  if (transcript.matches.size > 0) {
    const range = windowed === undefined
      ? { documentStart: Math.max(0, bodyLength - budget), documentEnd: bodyLength, frameStart: Math.max(0, bodyLength - budget) }
      : windowed.documentRows
    if (range != null) paintSearchWindow(lines, transcript, range.documentStart - transcriptStart,
      range.documentEnd - transcriptStart, range.frameStart, theme)
  }
  const showJump = !hasOverlay && windowed !== undefined && budget >= 3
    && (windowed.hiddenBelow > 0 || (options.openedGroups?.size ?? 0) > 0 || options.toolsExpanded === true)
  const jumpText = truncateToWidth('↓ Latest · End', width)
  const jumpColumn = Math.max(0, Math.floor((width - visibleWidth(jumpText)) / 2))
  const jumpToLatest = showJump ? { row: lines.length, column: jumpColumn, width: visibleWidth(jumpText) } : undefined
  if (visibleLength > 0) lines.push(showJump
    ? ' '.repeat(jumpColumn) + theme.fg('muted', jumpText) : '')
  const bottomRows = aside.length + working.length + goal.length + timeline.length + questions.length + inspect.length + subagents.length + todos.length + queuedSubmissions.length + turnError.length + inputLines.length + autocomplete.length + statusFooter.length
  const fill = Math.max(0, height - lines.length - bottomRows)
  /**
   * Spare rows sit between the header and the conversation while at the tail.
   *
   * A short transcript used to leave its slack below the last row, so folding a
   * run — which shortens the transcript — widened a gap in the middle of the
   * screen while nothing the reader was looking at moved. Moving the slack to the
   * top of the *frame* fixed that but dragged the header down with it, and a
   * header that drops to the bottom the moment the first message arrives is worse
   * than the gap.
   *
   * Between the header and the transcript, both stay put: the header keeps the
   * row it is read on, the newest rows keep the row they are watched on, and the
   * slack absorbs whatever a fold removes.
   *
   * Not while scrolled: a window is already full, and padding a scrollback view
   * would shift the rows the reader deliberately positioned.
   */
  const tailUnclipped = windowed === undefined
    || (requestedStart === Number.POSITIVE_INFINITY && windowed.hiddenAbove === 0 && windowed.hiddenBelow === 0)
  const topPad = tailUnclipped && transcript.lines.length > 0 ? fill : 0
  if (topPad === 0) lines.push(...Array.from({ length: fill }, () => ''))
  lines.push(...aside)
  lines.push(...working)
  lines.push(...goal)
  lines.push(...timeline)
  lines.push(...questions)
  lines.push(...inspect)
  lines.push(...subagents)
  lines.push(...todos)
  lines.push(...queuedSubmissions)
  lines.push(...turnError)
  const editorStart = lines.length
  lines.push(...inputLines)
  lines.push(...autocomplete)
  lines.push(...statusFooter)

  let liveStart: number
  if (isFollowing) {
    const firstPending = blockMeta(state.blocks).firstPending
    const pendingRow = firstPending >= 0 ? transcript.blockStarts[firstPending]! : undefined
    const liveRow = transcript.liveFrom === undefined
      ? pendingRow
      : Math.min(pendingRow ?? transcript.liveFrom, transcript.liveFrom)
    if (liveRow !== undefined) {
      liveStart = transcriptStart + liveRow + topPad
    } else {
      liveStart = lines.length - bottomRows + topPad
    }
    // liveStart marks the first row that is still live/mutable. Rows above it
    // are committed. Off-screen live rows are bounded by the renderer: it only
    // ever writes the live viewport, so pending rows above the visible window
    // are not pushed into native scrollback until they become committed.
  } else {
    liveStart = 0
  }

  // Padding rows are not document rows: `frameStart` below tells the renderer
  // which frame row the document begins at, so they never map to content.
  const frameLines = topPad === 0
    ? lines
    : [...lines.slice(0, transcriptStart), ...Array.from({ length: topPad }, () => ''), ...lines.slice(transcriptStart)]
  // Every settled block was already rendered against this width. Mirroring
  // OMP's stable-prefix preparation, only validate the mutable suffix instead
  // of measuring the complete native-scrollback history on every frame.
  const trimmed = fitFrame(frameLines, width, isFollowing ? liveStart : 0)
  const caret = promptSelector?.cursor ?? settings?.cursor ?? search?.cursor ?? editor?.cursor ?? { row: 0, column: 0 }
  // Which document rows this frame's body came from. `body` already includes the
  // header, so a window's own range is already in document coordinates and must
  // not have the header added again. No window means the whole body was drawn —
  // that is a known range, not a frame that failed to report one, and treating
  // it as "no body" would clear the record on every ordinary follow frame.
  const windowRange: DocumentRows | null | undefined = windowed === undefined
    ? (bodyLength === 0 ? null : { documentStart: 0, documentEnd: bodyLength + topPad, frameStart: 0 })
    : topPad > 0 && windowed.documentRows !== null && windowed.documentRows !== undefined
      ? { ...windowed.documentRows, documentEnd: windowed.documentRows.documentEnd + topPad }
      : windowed.documentRows
  const bodySource: DocumentRows | null = windowRange === undefined
    ? null
    : windowRange
  const stickyHeaders = !hasOverlay && budget >= 3
    ? transcript.resolveStickyHeaders(transcriptStart + topPad, bodyLength)
    : []
  const selectionActions: NonNullable<Frame['selectionActions']>[number][] = []
  if (!hasOverlay && editor !== undefined) {
    const row = editorStart + inputLines.length - 1 + topPad
    const painted = stripAnsi(trimmed[row] ?? '')
    for (const item of selectionLabels) {
      const at = painted.indexOf(item.label)
      if (at >= 0) selectionActions.push({ row, column: visibleWidth(painted.slice(0, at)), width: visibleWidth(item.label), action: item.action })
    }
  }
  return {
    lines: trimmed,
    ...(!hasOverlay && editor !== undefined && options.inspected?.writable !== false ? {
      inputRows: editor.inputRows.map(row => ({ ...row, row: row.row + editorStart + topPad })),
      autocompleteRows: options.autocomplete === undefined ? [] : (() => {
        const { start, end } = autocompleteVisibleRange(options.autocomplete.items.length, options.autocomplete.selected)
        return options.autocomplete.items.slice(start, end).flatMap((item, offset) => item.kind === 'heading' ? [] : [{ row: editorStart + inputLines.length + topPad + offset, index: start + offset }])
      })(),
    } : {}),
    selectionActions,
    stickyHeaders,
    ...(jumpToLatest === undefined ? {} : { jumpToLatest: { ...jumpToLatest, row: jumpToLatest.row + topPad } }),
    // The tree's preview is a scrollable document too: without its coordinates
    // the advertised Ctrl+↑↓ had nothing to move, because the card path never
    // reported them.
    ...(promptSelector?.document === undefined ? {} : { promptDocument: {
      ...promptSelector.document,
      ...(promptSelector.document.preview === undefined ? {} : {
        preview: { ...promptSelector.document.preview, row: promptSelector.document.preview.row + editorStart + topPad },
      }),
    } }),
    ...(promptSelector?.choices === undefined ? {} : { promptChoices: promptSelector.choices.map(choice => ({ ...choice, row: choice.row + editorStart + topPad })) }),
    ...(promptSelector?.actions === undefined ? {} : { promptActions: promptSelector.actions.map(action => ({ ...action, row: action.row + editorStart + topPad })) }),
    documentRows: bodySource,
    cursor: {
      row: editorStart + caret.row + topPad,
      column: Math.min(caret.column, width),
    },
    cursorVisible: (options.selectedProcess !== undefined && !hasOverlay) || (options.inspected !== undefined && options.inspected.writable !== true)
      ? false
      : promptSelector?.cursorVisible ?? settings?.cursorVisible ?? true,
    liveStart,
    livePinned,
    // A transient frame is either a full-screen surface or the user browsing
    // history; the renderer needs to tell them apart because only the first may
    // borrow the alternate buffer.
    ...(liveStart === 0 ? { transientSurface: hasOverlay ? 'overlay' as const : 'scroll' as const } : {}),
    transcript: {
      ...(windowed ?? {
        start: (bodyLength > budget ? bodyLength - Math.max(1, budget - 1) : 0),
        maxStart: (bodyLength > budget ? bodyLength - Math.max(1, budget - 1) : 0),
        budget,
        hiddenAbove: (bodyLength > budget ? bodyLength - Math.max(1, budget - 1) : 0),
        hiddenBelow: 0,
      }),
      blockStarts: transcript.blockStarts,
      disclosures: transcript.shiftedDisclosures(transcriptStart + topPad),
      fileRegions: transcript.shiftedFileRegions(transcriptStart + topPad),
      blockDrawStarts: transcript.blockDrawStarts,
      foldShape: transcript.foldShape,
      foldMarks: transcript.foldMarks,
      bodyRow: transcriptStart + topPad,
    },
  }
}
