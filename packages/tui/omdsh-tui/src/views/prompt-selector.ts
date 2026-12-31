/** Interactive terminal selector used by resume, approval, and user questions. */

import type { Frame } from '../chrome/renderer.ts'
import { uiText, type UiLanguage } from '../locale/index.ts'
import { imageSize, type ImageProtocol } from '../chrome/terminal-images.ts'
import type { PromptSummaryRow, TuiDocumentPosition, TuiPrompt } from '../definition.ts'
import { documentLayout, documentMatches, documentModel, documentPosition, documentStart } from './document-reader.ts'
import { promptTreeRows } from './prompt-tree.ts'
import { rankSearchResults } from '../input/fuzzy-search.ts'
import { renderEditor, renderFramedBlock } from '../chrome/box.ts'
import { renderMarkdown } from '../chrome/markdown.ts'
import { BOX, SYMBOL, type Theme, type ThemeColor } from '../chrome/theme.ts'
import { expandTabs, padToWidth, sliceCells, stripAnsi, truncateToWidth, visibleWidth, wrapIndexed, wrapTextStable, cursorOnWrapped } from '../chrome/width.ts'
import { formatHotkeyKeys, formatOverlayHint, type HotkeyRow } from './hotkey-format.ts'
import { renderListRow, type ListRow } from './list-view.ts'

/** Presentation state owned by the terminal while a human prompt is active. */
export interface PromptSelectorState {
  request: TuiPrompt
  notice?: string
  /** Terminal-owned document formatting, shared by rendering and search. */
  renderDocument?: (theme: Theme, width: number) => string[]
  selected: number
  checked: ReadonlySet<number>
  /** Requested first document row for full-screen review surfaces. */
  documentScroll?: number
  documentAnchor?: TuiDocumentPosition | undefined
  documentWordWrap?: boolean
  documentColumn?: number
  documentQuery?: string
  documentInput?: 'search' | 'line' | undefined
  documentError?: string | undefined
  documentOrigin?: TuiDocumentPosition
  documentOriginalQuery?: string
  documentTarget?: number | undefined
  collapsed?: ReadonlySet<string>
  previewScroll?: number
  /** Whether a rejected plan is collecting optional revision feedback. */
  feedback?: boolean
  /** Editing or Take time paused this local countdown. */
  waitHeld?: boolean
  /** Timestamp before which keyboard confirmation is ignored. */
  armedUntil?: number
}

export interface PromptSelectorFrame {
  actions?: readonly { row: number; column: number; width: number; index: number; key?: string }[]
  choices?: readonly { row: number; column: number; width: number; value: string; index: number }[]
  image?: import('../chrome/terminal-images.ts').ImagePlacement
  lines: string[]
  cursor: { row: number; column: number }
  document?: Frame['promptDocument']
  cursorVisible?: boolean
}

/** Maximum option rows retained in the prompt overlay before it windows. */
export const PROMPT_SELECTOR_MAX_VISIBLE = 10

// Every key the prompt handlers accept, covering the inline card, the full-screen
// list, and plan review. Rows whose first word is the footer label are also
// printed by the matching bottom hint.
const HOTKEY_TEXT: HotkeyRow = { keys: 'Text', action: 'Filter — narrow the option list while typing' }
const HOTKEY_NAVIGATE: HotkeyRow = { keys: '↑↓', action: 'Navigate options' }
const HOTKEY_NAVIGATE_TAB: HotkeyRow = { keys: 'Tab / Shift+Tab', action: 'Navigate options, like ↑↓' }
const HOTKEY_CHOOSE: HotkeyRow = { keys: '←→', action: 'Choose — move between the plan options' }
const HOTKEY_PAGE: HotkeyRow = { keys: 'PgUp / PgDn', action: 'Scroll — page the options or the plan' }
const HOTKEY_EDGE: HotkeyRow = { keys: 'Home / End', action: 'Jump to the first or last option, or the plan edges' }
const HOTKEY_TOGGLE: HotkeyRow = { keys: 'Space', action: 'Toggle — check or clear a multi-select option' }
const HOTKEY_ANSWER_TOGGLE: HotkeyRow = { keys: 'Ctrl+G', action: 'Toggle — check or clear a multi-select option' }
const HOTKEY_SELECT: HotkeyRow = { keys: 'Enter', action: 'Select the highlighted option' }
const HOTKEY_SUBMIT: HotkeyRow = { keys: 'Enter', action: 'Submit — send revision feedback, or keep planning when empty' }
const HOTKEY_SUBMIT_NEWLINE: HotkeyRow = { keys: 'Ctrl+J', action: 'Submit — send revision feedback like Enter' }
const HOTKEY_BACK: HotkeyRow = { keys: 'Esc', action: 'Back — leave revision feedback' }
const HOTKEY_CANCEL: HotkeyRow = { keys: 'Esc', action: 'Cancel — dismiss the prompt' }
const HOTKEY_CANCEL_CTRL: HotkeyRow = { keys: 'Ctrl+C', action: 'Cancel — dismiss the prompt at any step' }
const HOTKEY_TAKE_TIME: HotkeyRow = { keys: 'Ctrl+T', action: 'Take time — pause the question countdown' }
const HOTKEY_SKIP: HotkeyRow = { keys: 'Ctrl+S', action: 'Skip this question explicitly' }

/** Keys the prompt selector accepts; `/help` and its bottom hints read this list. */
export const PROMPT_SELECTOR_HOTKEYS: readonly HotkeyRow[] = [
  HOTKEY_TEXT,
  HOTKEY_NAVIGATE,
  HOTKEY_NAVIGATE_TAB,
  HOTKEY_CHOOSE,
  HOTKEY_PAGE,
  HOTKEY_EDGE,
  HOTKEY_TOGGLE,
  HOTKEY_ANSWER_TOGGLE,
  HOTKEY_SELECT,
  HOTKEY_SUBMIT,
  HOTKEY_SUBMIT_NEWLINE,
  HOTKEY_BACK,
  HOTKEY_CANCEL,
  HOTKEY_CANCEL_CTRL,
  HOTKEY_TAKE_TIME,
  HOTKEY_SKIP,
]

type PromptOption = NonNullable<TuiPrompt['options']>[number]

/** Preserve editor indices and line breaks while hiding every entered cell. */
export function maskPromptSecret(input: string): string {
  return input.replace(/[^\r\n]/g, '•')
}

/** Options matching the current full-screen selector query. */
export function filteredPromptOptions(request: TuiPrompt, query: string, collapsed?: ReadonlySet<string>): readonly PromptOption[] {
  if (request.presentation === 'tree') return promptTreeRows(request, collapsed, query).map(row => row.option)
  const options = request.options ?? []
  if (request.filterable !== true) return options
  if (request.filterOptions !== undefined) return request.filterOptions(query)
  return rankSearchResults(options, query, option =>
    [option.label, option.value, option.preview, option.description, option.badge?.label]
      .filter((value): value is string => value !== undefined))
}

/** Keep the same live choice selected as entries arrive, move, or disappear. */
export function refreshPromptOptions<T extends PromptSelectorState>(state: T, options: NonNullable<TuiPrompt['options']>, query: string): T {
  const previous = filteredPromptOptions(state.request, query, state.collapsed)[state.selected]
  const request = { ...state.request, options }
  const filtered = filteredPromptOptions(request, query, state.collapsed)
  const found = filtered.findIndex(option => (option.value ?? option.label) === (previous?.value ?? previous?.label))
  const selected = found < 0 ? Math.max(0, Math.min(state.selected, filtered.length - 1)) : found
  const checkedValues = new Set((state.request.options ?? []).filter((_, at) => state.checked.has(at)).map(option => option.value ?? option.label))
  return { ...state, request, selected, checked: new Set(options.flatMap((option, at) => checkedValues.has(option.value ?? option.label) ? [at] : [])),
    ...((filtered[selected]?.value ?? filtered[selected]?.label) === (previous?.value ?? previous?.label) ? {} : { previewScroll: 0 }) }
}

const previewCache = new WeakMap<PromptOption, Map<string, string[]>>()

function treePreview(option: PromptOption | undefined, theme: Theme, width: number): string[] {
  if (option === undefined) return [theme.text('No matching conversation turns.')]
  let cache = previewCache.get(option)
  if (cache === undefined) { cache = new Map(); previewCache.set(option, cache) }
  const key = `${width}:${theme.key}`
  const cached = cache.get(key)
  if (cached !== undefined) return cached
  const source = option.preview ?? option.label
  // One default for one field: plain text unless the caller says markdown. The
  // tree page used to render markdown unconditionally while the card rendered
  // text, so the same `preview` meant two things depending on the surface.
  const lines = option.previewFormat === 'markdown'
    ? renderMarkdown(source, theme, width)
    : wrapTextStable(source, width)
  if (cache.size >= 4) cache.clear()
  cache.set(key, lines)
  return lines
}

function treePageLayout(request: TuiPrompt, width: number, height: number, language: UiLanguage = 'en') {
  const actions = (request.actions ?? []).map(item => `${item.key} ${item.label}`).join(' · ')
  const hint = [uiText(language, '↑↓ · ←→ fold'), ...(width >= 90 ? [uiText(language, 'type search')] : []), ...(actions === '' ? [] : [actions]), ...(width >= 90 ? [uiText(language, 'Ctrl+↑↓ preview')] : [])].join(' · ')
  const hints = wrapTextStable(hint, width - 4).slice(0, Math.max(1, Math.floor((height - 5) / 2)))
  const middle = height - 5 - hints.length
  const listHeight = width >= 90 ? middle : Math.max(1, Math.floor((middle - 1) / 2))
  const previewHeight = width >= 90 ? middle : middle - listHeight - 1
  return { hints, middle, listHeight, previewHeight }
}

/** Height of the tree panel above the composer. */
export function promptTreeHeight(height: number): number {
  return Math.max(10, Math.min(height - 8, Math.floor(height * 0.6)))
}

/** Page movement follows the list space remaining after wrapped action hints. */
export function promptTreePageSize(request: TuiPrompt, width: number, height: number, language: UiLanguage = 'en'): number {
  return height < 10 || width < 20 ? Math.max(1, height - 8) : treePageLayout(request, width, height, language).listHeight
}

/** A hierarchical choice with an independently scrollable content preview. */
export function renderPromptTreePage(
  state: PromptSelectorState, theme: Theme, width: number, height: number,
  input: string, inputCursor: number, _appName?: string,
): PromptSelectorFrame {
  if (height < 10 || width < 20) return renderPromptSelector(state, theme, width, input, inputCursor, Math.max(1, height - 8))
  const rows = promptTreeRows(state.request, state.collapsed, input)
  const selected = Math.max(0, Math.min(state.selected, rows.length - 1))
  const option = rows[selected]?.option
  const split = width >= 90
  const inner = width - 4
  const { hints, middle, listHeight, previewHeight } = treePageLayout(state.request, width, height, theme.language)
  const listWidth = split ? Math.floor((inner - 3) * 0.45) : inner
  const previewWidth = split ? inner - listWidth - 3 : inner
  const range = promptSelectorVisibleRange(rows.length, selected, listHeight)
  const list: string[] = []
  for (let at = range.start; at < range.end; at++) {
    const row = rows[at]!
    const marker = at === selected ? theme.fg('accent', SYMBOL.cursor + ' ') : '  '
    const fold = row.expandable ? state.collapsed?.has(row.option.value ?? row.option.label) && input === '' ? '▸ ' : '▾ ' : '  '
    const prefixLimit = Math.max(1, Math.floor(listWidth / 3))
    const prefix = row.prefix.length <= prefixLimit ? row.prefix : '…' + row.prefix.slice(-(prefixLimit - 1))
    const head = marker + theme.fg('dim', prefix + fold)
    /**
     * A row says everything the option knows.
     *
     * The card mode already drew the badge in its tone and the description in a
     * column; this page drew neither, so a tree opened full screen lost the
     * agent's phase colour and its elapsed time — the two things that tell two
     * similar-looking nodes apart.
     */
    const badge = row.option.badge === undefined
      ? ''
      : theme.fg(row.option.badge.tone ?? 'muted', `[${row.option.badge.label}] `)
    const label = badge + row.option.label
    // A heading is focusable but not an answer, so it never takes the cursor colour.
    const text = row.option.disabled === true
      ? theme.fg('muted', label)
      : at === selected ? theme.fg('accent', label) : theme.fg('text', label)
    const used = visibleWidth(head) + visibleWidth(label)
    const room = listWidth - used - 2
    const description = row.option.description === undefined || row.option.description === '' || room < 8
      ? ''
      : theme.fg('dim', '  ' + truncateToWidth(row.option.description, room))
    list.push(fit(head + text + description, listWidth))
  }
  if (rows.length === 0) list.push(fit(theme.fg('dim', state.request.emptyText ?? theme.text('No matching conversation turns.')), listWidth))
  const preview = treePreview(option, theme, Math.max(1, previewWidth))
  const maxScroll = Math.max(0, preview.length - previewHeight)
  const scroll = Math.max(0, Math.min(state.previewScroll ?? 0, maxScroll))
  const lines = [pageTop(theme, width, state.request.title),
    pageRow(theme, theme.fg('dim', '> ') + input, width), pageDivider(theme, width)]
  if (split) {
    for (let at = 0; at < middle; at++) lines.push(pageRow(theme,
      fit(list[at] ?? '', listWidth) + theme.fg('border', ' │ ') + fit(preview[scroll + at] ?? '', previewWidth), width))
  } else {
    for (let at = 0; at < listHeight; at++) lines.push(pageRow(theme, list[at] ?? '', width))
    lines.push(pageDivider(theme, width))
    for (let at = 0; at < previewHeight; at++) lines.push(pageRow(theme, preview[scroll + at] ?? '', width))
  }
  const action = option?.submitLabel ?? state.request.submitLabel ?? 'select'
  const navigation = option === undefined || option.disabled === true ? theme.text('Esc back') : theme.text(`Enter ${action} · Esc back`)
  lines.push(pageRow(theme, theme.fg('dim', navigation), width),
    ...hints.map(hint => pageRow(theme, theme.fg('dim', hint), width)), pageBottom(theme, width))
  return { lines, choices: rows.slice(range.start, range.end).map((row, index) => ({ row: 3 + index, column: 2, width: listWidth, index: range.start + index, value: row.option.value ?? row.option.label })), cursor: { row: 1, column: Math.min(width - 3, 4 + visibleWidth(input.slice(0, inputCursor))) },
    document: { start: scroll, maxStart: maxScroll, pageSize: previewHeight,
      preview: { row: split ? 3 : 4 + listHeight, column: split ? listWidth + 5 : 2, height: previewHeight },
    }, cursorVisible: true }
}

/** Fold/unfold a subtree or move to its parent, preserving selection by value. */
export function movePromptTree(state: PromptSelectorState, direction: 'left' | 'right', query: string): PromptSelectorState {
  const rows = promptTreeRows(state.request, state.collapsed, query)
  const row = rows[state.selected]
  if (row === undefined) return state
  const value = row.option.value ?? row.option.label
  const collapsed = new Set(state.collapsed)
  if (direction === 'left' && row.expandable && !collapsed.has(value) && query === '') collapsed.add(value)
  else if (direction === 'right' && collapsed.has(value)) collapsed.delete(value)
  else if (direction === 'left') {
    const parent = rows.findIndex(item => (item.option.value ?? item.option.label) === row.option.parentValue)
    return parent < 0 ? state : { ...state, selected: parent, previewScroll: 0 }
  } else {
    const child = rows.findIndex(item => item.option.parentValue === value)
    return child < 0 ? state : { ...state, selected: child, previewScroll: 0 }
  }
  const next = promptTreeRows(state.request, collapsed, query).findIndex(item => (item.option.value ?? item.option.label) === value)
  return { ...state, collapsed, selected: Math.max(0, next), previewScroll: 0 }
}

/** Start on a matching node instead of a context-only ancestor. */
export function searchPromptSelection(state: PromptSelectorState, query: string): PromptSelectorState {
  const selected = state.request.presentation === 'tree'
    ? Math.max(0, promptTreeRows(state.request, state.collapsed, query).findIndex(row => row.matched)) : 0
  return { ...state, selected, previewScroll: 0 }
}


export function promptSelectorVisibleRange(
  count: number,
  selected: number,
  maxVisible: number = PROMPT_SELECTOR_MAX_VISIBLE,
): { start: number; end: number } {
  const max = Math.max(1, maxVisible)
  const index = Math.max(0, Math.min(selected, Math.max(0, count - 1)))
  const start = Math.max(0, Math.min(index - Math.floor(max / 2), Math.max(0, count - max)))
  return { start, end: Math.min(count, start + max) }
}

function optionRow(
  option: PromptOption,
  index: number,
  state: PromptSelectorState,
  theme: Theme,
  width: number,
  /**
   * The option's index in the request, when the visible row is a filtered one.
   *
   * Checked state is keyed by the request's order, not the filtered list's: a
   * query that hides the row above must not move every checkbox below it.
   */
  identity: number = index,
): string {
  // The multi-select marker is part of the label so the shared row keeps one
  // cursor cell and one description gap for every prompt, checked or not.
  if (option.disabled === true) {
    // Same reason as the tree: focusable, dimmed, and not a value. Keep the
    // badge so a read-only or locked page still shows its current value.
    const row: ListRow = {
      label: option.label,
      ...(option.description === undefined ? {} : { description: option.description }),
      ...(option.badge?.label === undefined ? {} : { value: option.badge.label, valueTone: option.badge.tone ?? 'muted' }),
      secondary: true,
    }
    return renderListRow(row, theme, Math.max(1, width), { selected: index === state.selected })
  }
  const checked = state.checked.has(identity)
  const marker = state.request.multiSelect === true
    ? theme.fg(checked ? 'success' : 'dim', checked ? '[x] ' : '[ ] ')
    : ''
  const row: ListRow = {
    label: marker + option.label,
    ...(option.description === undefined ? {} : { description: option.description }),
    // A badge is part of what the row says — a session's status, a command's
    // kind. The paged list drew it, so the card must draw it too. Keep the
    // label plain and let the shared row apply the tone once.
    ...(option.badge?.label === undefined ? {} : { value: option.badge.label, valueTone: option.badge.tone ?? 'muted' }),
    ...(option.tone === 'danger' ? { tone: 'danger' as const } : option.tone === 'muted' ? { tone: 'muted' as const } : {}),
  }
  return renderListRow(row, theme, Math.max(1, width), { selected: index === state.selected })
}

function fit(text: string, width: number): string {
  if (width <= 0) return ''
  return padToWidth(truncateToWidth(text, width), width)
}

function pageBorder(theme: Theme, text: string): string {
  return theme.fg('border', text)
}

function pageRow(theme: Theme, content: string, width: number): string {
  const inner = Math.max(0, width - 4)
  return pageBorder(theme, BOX.vertical) + ' ' + fit(content, inner) + ' ' + pageBorder(theme, BOX.vertical)
}

function pageTop(theme: Theme, width: number, label: string, position = ''): string {
  const inner = Math.max(0, width - 2)
  const right = position === '' ? '' : truncateToWidth(' ' + position + ' ', Math.max(0, inner - 4))
  const rightWidth = visibleWidth(right)
  const titleBudget = Math.max(0, inner - 1 - rightWidth - (rightWidth === 0 ? 0 : 1))
  const title = truncateToWidth(` ${label} `, titleBudget)
  const fill = Math.max(0, inner - 1 - visibleWidth(title) - rightWidth - (rightWidth === 0 ? 0 : 1))
  return pageBorder(theme, BOX.topLeft + BOX.horizontal)
    + theme.bold(theme.fg('accent', title))
    + pageBorder(theme, BOX.horizontal.repeat(fill))
    + (rightWidth === 0 ? '' : theme.fg('muted', right) + pageBorder(theme, BOX.horizontal))
    + pageBorder(theme, BOX.topRight)
}

function pageDivider(theme: Theme, width: number, position = ''): string {
  const inner = Math.max(0, width - 2)
  const label = position === '' ? '' : truncateToWidth(' ' + position + ' ', inner)
  return pageBorder(theme, BOX.teeRight + BOX.horizontal.repeat(inner - visibleWidth(label)))
    + theme.fg('muted', label) + pageBorder(theme, BOX.teeLeft)
}

function pageBottom(theme: Theme, width: number): string {
  return pageBorder(theme, BOX.bottomLeft + BOX.horizontal.repeat(Math.max(0, width - 2)) + BOX.bottomRight)
}

const documentCache = new WeakMap<TuiPrompt, Map<string, string[]>>()

/**
 * Case-insensitive find over rows the reader can already see.
 *
 * A rendered page has no source model to search, so the rows are the document.
 * Offsets are display cells, not string indexes, so CJK and emoji highlights land
 * on the glyphs the reader pointed at rather than shearing them.
 */
export function findInRows(rows: readonly string[], query: string): TextMatch[] {
  const needle = query.trim().toLowerCase()
  if (needle === '') return []
  const matches: TextMatch[] = []
  for (const [row, line] of rows.entries()) {
    const plain = stripAnsi(line).toLowerCase()
    for (let at = plain.indexOf(needle); at >= 0; at = plain.indexOf(needle, at + needle.length)) {
      matches.push({ row, start: visibleWidth(stripAnsi(line).slice(0, at)), width: visibleWidth(query.trim()) })
    }
  }
  return matches
}

/** One occurrence of a find query in a rendered document row. */
export interface TextMatch {
  row: number
  /** First cell of the hit, and how many cells it covers. */
  start: number
  width: number
}

/** Invert the matched cells of one styled row. */
export function highlightMatches(line: string, spans: readonly { start: number; width: number }[], theme: Theme): string {
  if (spans.length === 0) return line
  const plain = stripAnsi(line)
  const total = visibleWidth(plain)
  const ordered = [...spans].sort((left, right) => left.start - right.start)
  let out = ''
  let at = 0
  for (const span of ordered) {
    const start = Math.max(at, Math.min(span.start, total))
    const end = Math.min(total, Math.max(start, span.start + span.width))
    if (start > at) out += sliceCells(line, at, start - at)
    if (end > start) out += theme.inverse(sliceCells(line, start, end - start))
    at = end
  }
  if (at < total) out += sliceCells(line, at, total - at)
  return out
}

function normalizeDocumentHeading(text: string): string {
  return text
    .trim()
    .replace(/^\/+/u, '')
    .replace(/\s*·\s*/gu, ' ')
    .replace(/\s+/gu, ' ')
    .toLowerCase()
}

/**
 * Omit a leading document title or section heading that merely repeats the
 * reader frame's own title or subtitle. Raw `request.detail` stays intact for
 * copying and plain-mode output.
 */
function stripRedundantDocumentTitle(detail: string, title: string, question: string): string {
  const normalized = detail.replaceAll('\r\n', '\n').replaceAll('\r', '\n')
  const lines = normalized.split('\n')
  let start = 0
  while (start < lines.length && lines[start]!.trim() === '') start++
  if (start >= lines.length) return detail
  const first = lines[start]!.trim()
  const headingMatch = /^(#{1,6})\s+(.+?)\s*#*\s*$/u.exec(first)
  const isHeading = headingMatch !== null
  const isStandalonePlainLine = !isHeading
    && !/^(?:[-*+>]|\d+[.)]|\||`{3}|~{3})/u.test(first)
    && (start + 1 >= lines.length || lines[start + 1]!.trim() === '')
  if (!isHeading && !isStandalonePlainLine) return detail

  const candidate = normalizeDocumentHeading(isHeading ? headingMatch[2]! : first)
  if (candidate === '') return detail

  const targets = new Set<string>()
  const normQuestion = normalizeDocumentHeading(question)
  if (normQuestion !== '') targets.add(normQuestion)
  const normTitle = normalizeDocumentHeading(title)
  if (normTitle !== '') targets.add(normTitle)
  if (headingMatch?.[1] === '#') {
    const normSegment = normalizeDocumentHeading(title.split('·')[0] ?? '')
    if (normSegment !== '') targets.add(normSegment)
  }
  if (!targets.has(candidate)) return detail

  let next = start + 1
  while (next < lines.length && lines[next]!.trim() === '') next++
  const rest = lines.slice(next).join('\n')
  return rest === '' ? detail : rest
}

/** The rows a rendered document shows, shared with the find that searches them. */
export function documentRows(request: TuiPrompt, theme: Theme, width: number): string[] {
  let cache = documentCache.get(request)
  if (cache === undefined) { cache = new Map(); documentCache.set(request, cache) }
  const key = `${width}:${theme.name}:${theme.getFgAnsi('accent')}`
  const cached = cache.get(key)
  if (cached !== undefined) return cached
  const text = stripRedundantDocumentTitle(request.detail ?? '', request.title, request.question)
  const lines = renderMarkdown(text, theme, width)
  if (cache.size >= 4) cache.clear()
  cache.set(key, lines)
  return lines
}

/**
 * Does this prompt need the whole screen?
 *
 * Only a tree does. Length is not the question — a long list is still a list, and
 * the card windows its rows, filters by typing, and draws the selected row's
 * preview — so counting rows was the wrong variable. Choosing is a different act
 * from reading, and a choice belongs beside the conversation it interrupted.
 */
export function promptNeedsPage(request: TuiPrompt): boolean {
  // A list is a choice, and a choice belongs beside the conversation whatever its
  // length: the card windows its rows, filters by typing, and shows the selected
  // row's preview. Counting rows was the wrong variable — a long list is still a
  // list. Only a tree has structure the card cannot show.
  return request.presentation === 'tree'
}

/** Render a bounded, scrollable Markdown document with fixed actions. */
function documentActionRows(state: PromptSelectorState, theme: Theme, width: number, pageHeight: number): { lines: string[]; actions: NonNullable<PromptSelectorFrame['actions']> } {
  const actionRows: string[] = []
  const actions: { row: number; column: number; width: number; index: number }[] = []
  let actionRow = ''
  const actionWidth = Math.max(1, width - 5)
  for (const [index, option] of (state.request.options ?? []).entries()) {
    const label = truncateToWidth(`${index === state.selected ? '› ' : '  '}[ ${option.label} ]`, actionWidth)
    if (actionRow !== '' && visibleWidth(actionRow) + 3 + visibleWidth(label) > actionWidth) {
      actionRows.push(actionRow)
      actionRow = ''
    }
    actions.push({ row: actionRows.length, column: 3 + visibleWidth(actionRow) + (actionRow === '' ? 0 : 3), width: visibleWidth(label), index })
    const painted = index === state.selected ? theme.bold(theme.fg('accent', label)) : theme.fg('muted', label)
    actionRow += (actionRow === '' ? '' : theme.fg('dim', '   ')) + painted
  }
  actionRows.push(actionRow)
  if (actionRows.length > Math.max(1, pageHeight - 9)) {
    const selected = state.request.options?.[state.selected]
    actionRows.splice(0, actionRows.length, selected === undefined ? ''
      : theme.bold(theme.fg('accent', truncateToWidth(`› [ ${selected.label} ]`, actionWidth))))
    actions.splice(0, actions.length, ...(selected === undefined ? [] : [{ row: 0, column: 3, width: visibleWidth(actionRows[0]!), index: state.selected }]))
  }
  return { lines: actionRows, actions }
}

/** Reserve a bordered, padded rectangle; graphics never become display-row content. */
export function renderImagePreviewPage(state: PromptSelectorState, theme: Theme, width: number, height: number,
  _appName?: string, protocol?: ImageProtocol, cell?: { width: number; height: number }): PromptSelectorFrame {
  const image = state.request.documentImage!
  if (width < 16 || height < 10) return renderPromptSelector({ ...state, request: { ...state.request,
    detail: image.description + '\nEnlarge the terminal or use Open to view the image.' } }, theme, width, '', 0, Math.max(1, height - 8))
  const { lines: actionRows, actions } = documentActionRows(state, theme, width, height)
  const hints = state.notice ?? 'Tab/←→ actions · Enter activate · Esc back'
  const bodyRows = Math.max(1, height - 8 - actionRows.length)
  const lines = [pageTop(theme, width, state.request.title), pageRow(theme, state.request.question, width),
    pageRow(theme, theme.fg('muted', image.description), width), pageDivider(theme, width)]
  const top = lines.length
  const canOpen = state.request.options?.some(option => option.value === 'open') === true
  const fallback = protocol === undefined ? wrapTextStable('Inline images are unavailable in this terminal. '
    + (canOpen ? 'Use Open to view the original.' : 'This attachment has no local original to open.'), width - 8) : []
  for (let at = 0; at < bodyRows; at++) lines.push(pageRow(theme, '  ' + (fallback[at] ?? ''), width))
  lines.push(pageDivider(theme, width), pageRow(theme, theme.fg('muted', (state.request.detail ?? '').replace(/[\r\n]+/gu, ' ')), width),
    ...actionRows.map(row => pageRow(theme, ' ' + row, width)), pageRow(theme, theme.fg('dim', hints), width), pageBottom(theme, width))
  const size = imageSize(image, width - 8, bodyRows, cell)
  return { lines, cursor: { row: height - 1, column: 0 }, cursorVisible: false,
    actions: actions.map(action => ({ ...action, row: action.row + top + bodyRows + 2 })),
    ...(protocol === undefined ? {} : { image: { image, protocol, row: top + Math.floor((bodyRows - size.rows) / 2),
      column: 4 + Math.floor((width - 8 - size.columns) / 2), ...size } }) }
}

export function renderPlanReviewPage(
  state: PromptSelectorState,
  theme: Theme,
  width: number,
  height: number,
  input: string,
  inputCursor: number,
  _appName?: string,
): PromptSelectorFrame {
  const pageHeight = Math.max(1, height)
  const source = state.request.documentSource
  if ((source === undefined && (pageHeight < 10 || width < 24)) || pageHeight < 7 || width < 12) {
    return renderPromptSelector(source === undefined ? state : { ...state, request: { ...state.request, detail: source.text } }, theme, width, input, inputCursor, Math.max(1, pageHeight - 8))
  }
  const feedback = state.feedback === true
  const actionLayout = documentActionRows(state, theme, width, pageHeight)
  const actionRows = actionLayout.lines
  const readerInput = state.documentInput !== undefined
  const customHints = (state.request.actions ?? []).map(action => `${action.key.toUpperCase()} ${action.label}`)
  const renderedReader = source === undefined && state.request.presentation === 'document'
  let renderedHints = renderedReader ? wrapTextStable(readerInput ? 'Enter find · Esc cancel'
    : ['↑↓/PgUp/PgDn/wheel scroll', '/ find', 'Ctrl+N/P match', ...customHints,
      ...(state.request.options && state.request.options.length > 1 ? ['Tab actions · Enter'] : []), 'Esc back'].join(' · '), Math.max(1, width - 4)) : []

  const maxRenderedHints = Math.max(1, pageHeight - (state.request.question === '' ? 4 : 6) - actionRows.length - (readerInput || state.documentQuery ? 1 : 0))
  if (renderedHints.length > maxRenderedHints) renderedHints = [...renderedHints.slice(0, maxRenderedHints - 1), '/ find · Esc back']
  let readerHints = source === undefined ? [] : wrapTextStable(readerInput ? 'Enter apply · Esc cancel'
    : (state.request.interrupt === undefined ? '' : 'Ctrl+C interrupt · ') + 'W wrap · Alt+←→ pan · ↑↓/PgUp/PgDn/wheel scroll · ' + (state.request.documentTail === true ? 'Home start · End follow' : 'Home/End edges') + ' · / find · Ctrl+N/P match · G line' + (source.diff ? ' · [/] hunk' : '')
      + ' · ' + ['Tab/←→ actions', 'Enter activate', ...customHints, 'Esc back'].join(' · '), width - 4)
  const maxHints = Math.max(1, Math.min(4, pageHeight - 8 - actionRows.length))
  if (readerHints.length > maxHints) readerHints = [...readerHints.slice(0, maxHints - 1), 'Tab actions · Enter · Esc back']
  const compactReader = source !== undefined && pageHeight < 10
  if (compactReader) readerHints = []
  const hasSubtitle = !compactReader && !(renderedReader && state.request.question === '')
  const renderedSearchRows = readerInput || state.documentQuery ? 1 : 0
  const hintRows = renderedReader ? renderedHints.length - 1 + renderedSearchRows : readerHints.length
  const footerRows = feedback ? 5 : actionRows.length + 3 + hintRows
  const headerRows = renderedReader ? (hasSubtitle ? 3 : 1)
    : source === undefined ? 5 : compactReader ? 1 : 3
  const bodyRows = Math.max(1, pageHeight - headerRows - footerRows)
  const markdownWidth = Math.max(1, width - 6)
  const layout = source === undefined ? undefined : documentLayout(source, theme, markdownWidth, {
    wordWrap: state.documentWordWrap ?? state.request.documentPosition?.wordWrap ?? true,
    column: state.documentColumn ?? state.request.documentPosition?.column ?? 0,
  })
  const textDocument = layout === undefined
    ? state.renderDocument?.(theme, markdownWidth) ?? documentRows(state.request, theme, markdownWidth)
    : undefined
  const document = layout?.rows ?? textDocument ?? []
  const maxStart = Math.max(0, document.length - bodyRows)
  const start = Math.max(0, Math.min(state.documentScroll === Number.POSITIVE_INFINITY ? maxStart : layout !== undefined && state.documentAnchor !== undefined
    ? documentStart(layout, state.documentAnchor) : state.documentScroll ?? state.request.documentPosition?.row ?? 0, maxStart))
  const visible = document.slice(start, start + bodyRows)
  const query = state.documentQuery ?? ''
  const matches = source === undefined ? [] : documentMatches(source, query)
  const textMatches = textDocument === undefined ? [] : findInRows(textDocument, query)
  const matching = new Set(matches)
  if (layout !== undefined) for (let at = 0; at < visible.length; at++) {
    if (matching.has(layout.sourceRows[start + at] ?? -1)) {
      const row = visible[at] ?? ''
      visible[at] = theme.inverse(layout.gutterWidth === 0 ? row : '›' + row.slice(1))
    }
  }
  if (textMatches.length > 0) {
    // Paint the hits themselves, so the reader sees the word, not just the row.
    for (const match of textMatches) {
      const at = match.row - start
      if (at < 0 || at >= visible.length) continue
      visible[at] = highlightMatches(visible[at] ?? '', [match], theme)
    }
  }
  while (visible.length < bodyRows) visible.push('')

  const scrollPosition = source === undefined && document.length > bodyRows
    ? `${start + 1}–${Math.min(start + bodyRows, document.length)}/${document.length}`
    : undefined
  const lines = [
    pageTop(theme, width, compactReader ? state.request.question : state.request.title, hasSubtitle ? undefined : scrollPosition),
    ...(source === undefined && !renderedReader ? [pageRow(theme, '', width)] : []),
    ...(hasSubtitle ? [pageRow(theme, ' ' + theme.bold(state.request.question), width)] : []),
    ...(source === undefined && !renderedReader ? [pageRow(theme, '', width)] : []),
    ...(hasSubtitle ? [pageDivider(theme, width, scrollPosition)] : []),
    ...visible.map(line => pageRow(theme, '  ' + line, width)),
    pageDivider(theme, width),
  ]

  const actions: { row: number; column: number; width: number; index: number }[] = []
  let cursor = { row: Math.max(0, lines.length - 1), column: 1 }
  if (feedback) {
    lines.push(pageRow(theme, ' ' + theme.bold(theme.text('Revision feedback')) + theme.fg('dim', ' · optional'), width))
    const prefix = theme.fg('accent', '> ')
    const available = Math.max(1, width - 8)
    const displayInput = input.replace(/\r?\n/gu, ' ↵ ')
    const displayBeforeCursor = input.slice(0, inputCursor).replace(/\r?\n/gu, ' ↵ ')
    const value = truncateToWidth(displayInput, available)
    const inputRow = lines.length
    lines.push(pageRow(theme, ' ' + prefix + value, width))
    // "empty Enter keeps planning" is prose, but it names the key through the catalog.
    lines.push(pageRow(theme, theme.fg('dim', `[${formatOverlayHint([HOTKEY_SUBMIT, HOTKEY_BACK, HOTKEY_CANCEL_CTRL], 'lowercase', theme.language)} · Ctrl+X editor · empty ${formatHotkeyKeys(HOTKEY_SUBMIT)} keeps planning]`), width))
    lines.push(pageBottom(theme, width))
    cursor = {
      row: inputRow,
      column: Math.min(Math.max(1, width - 3), 5 + visibleWidth(displayBeforeCursor)),
    }
  } else {
    if (source === undefined && (readerInput || query !== '')) {
      // A rendered page has no line numbers to cite, so the status is the find
      // itself: the query, how many hits it has, and where the reader is in them.
      const index = textMatches.findIndex(match => match.row === state.documentTarget)
      const hits = textMatches.length === 0
        ? theme.text('No match')
        : `${index < 0 ? 1 : index + 1}/${textMatches.length} matching rows`
      const label = state.documentInput === 'search' ? 'Find: ' : ''
      const value = input.replace(/\r?\n/gu, ' ')
      const status = readerInput ? label + value : `${hits} · “${query}”`
      cursor = { row: lines.length, column: Math.min(width - 3, 2 + visibleWidth(label + value.slice(0, inputCursor))) }
      lines.push(pageRow(theme, theme.fg('muted', status), width))
    }
    if (source !== undefined) {
      const row = layout?.sourceRows[start] ?? 0
      const model = documentModel(source)
      const line = model.numbers[row]?.next ?? model.numbers[row]?.old
      const position = source.diff ? `Diff row ${row + 1}/${model.lines.length}` : `Line ${line ?? 1}/${(source.firstLine ?? 1) + model.lines.length - 1}`
      const following = state.request.documentTail !== true ? '' : state.documentScroll === Number.POSITIVE_INFINITY ? ' · Following' : ' · Paused'
      const horizontal = layout?.wordWrap === false ? ` · No wrap · Col ${layout.column + 1}` : ''
      const match = matches.indexOf(state.documentTarget ?? row)
      const search = query === '' ? '' : ` · ${match < 0 ? matches.length : `${match + 1}/${matches.length}`} matching lines · “${query}”`
      const label = state.documentInput === 'search' ? 'Find: ' : 'Line: '
      const value = input.replace(/\r?\n/gu, ' ')
      const status = (readerInput ? label + value + (state.documentError === undefined ? '' : ` · ${state.documentError}`)
        : position + horizontal + following + (source.status === undefined ? '' : ` · ${source.status}`) + search + (state.documentError === undefined ? '' : ` · ${state.documentError}`)
      ).replace(/[\r\n]+/gu, ' ')
      cursor = { row: lines.length, column: Math.min(width - 3, 2 + visibleWidth(label + value.slice(0, inputCursor))) }
      lines.push(pageRow(theme, theme.fg('muted', status), width))
    }
    actions.push(...actionLayout.actions.map(action => ({ ...action, row: action.row + lines.length })))
    lines.push(...actionRows.map(row => pageRow(theme, ' ' + row, width)))
    const shortcuts = state.request.presentation === 'document' && state.request.actions?.length
      ? 'Tab/←→ select · Enter activate · ' + state.request.actions.map(action => `${action.key.toUpperCase()} ${action.label}`).join(' · ') + ' · Esc back'
      : formatOverlayHint([HOTKEY_PAGE, HOTKEY_NAVIGATE_TAB, HOTKEY_SELECT, HOTKEY_CANCEL], 'lowercase', theme.language)
        + (state.request.presentation === 'plan-review' && state.request.allowCustom !== false ? ' · Ctrl+X editor' : '')
    // A page long enough to need scrolling is a page someone will want to search.
    const pageHint = source === undefined && state.request.presentation === 'document'
      ? `[${shortcuts} · / find · Ctrl+N/P match]`
      : `[${shortcuts}]`
    const hints = renderedReader ? renderedHints : source === undefined ? [pageHint] : readerHints
    lines.push(...hints.map((hint, index) => pageRow(theme, theme.fg('dim', index === hints.length - 1 ? state.notice ?? hint : hint), width)))
    lines.push(pageBottom(theme, width))
  }

  return {
    lines,
    cursor,
    actions,
    document: { start, maxStart, pageSize: source === undefined ? bodyRows : Math.max(1, bodyRows - 1),
      ...(layout === undefined ? state.request.presentation === 'document' ? { position: { row: start, wrap: 0, query } } : {} : { position: { ...documentPosition(layout, start, query),
        ...(state.request.documentTail === true ? { following: state.documentScroll === Number.POSITIVE_INFINITY } : {}) } }) },
    cursorVisible: feedback || readerInput,
  }
}

/** Rows of the selected option's preview the card shows before it truncates. */
const CARD_PREVIEW_LINES = 3

/** The reader's query as it reads in a sentence, quoted so blanks are visible. */
function quote(text: string): string {
  return `“${text}”`
}

const SUMMARY_TONE: Record<NonNullable<PromptSummaryRow['tone']>, { color?: ThemeColor; glyph?: string }> = {
  default: {},
  success: { color: 'success', glyph: SYMBOL.success },
  warning: { color: 'warning', glyph: SYMBOL.warning },
  error: { color: 'error', glyph: SYMBOL.error },
  muted: { color: 'muted', glyph: SYMBOL.pending },
}

function renderSummaryLines(rows: readonly PromptSummaryRow[], theme: Theme, width: number): string[] {
  if (rows.length === 0 || width <= 0) return []
  const keyWidth = Math.min(Math.max(1, Math.floor(width * 0.38)), Math.max(...rows.map(row => visibleWidth(row.label))))
  const lines: string[] = []
  for (const row of rows) {
    const tone = SUMMARY_TONE[row.tone ?? 'default']
    const valueBody = tone.glyph === undefined ? row.value : `${tone.glyph} ${row.value}`
    const colored = tone.color === undefined ? valueBody : theme.fg(tone.color, valueBody)
    if (width >= 36) {
      const label = padToWidth(theme.fg('muted', truncateToWidth(row.label, keyWidth)), keyWidth)
      const line = label + '  ' + colored
      if (visibleWidth(line) <= width) { lines.push(line); continue }
    }
    const fallback = `${row.label}: ${valueBody}`
    const wrapped = wrapTextStable(fallback, width)
    for (const part of wrapped) lines.push(tone.color === undefined ? part : theme.fg(tone.color, part))
  }
  return lines
}

/** Render the prompt card and its answer editor as one bottom-of-screen overlay. */
export function renderPromptSelector(
  state: PromptSelectorState,
  theme: Theme,
  width: number,
  input: string,
  inputCursor: number,
  maxVisible: number = PROMPT_SELECTOR_MAX_VISIBLE,
  maxHeight = Number.POSITIVE_INFINITY,
): PromptSelectorFrame {
  const options = filteredPromptOptions(state.request, input, state.collapsed)
  const filtering = input !== ''
  const contentWidth = Math.max(1, width - 4)
  const finiteHeight = Number.isFinite(maxHeight)
  const hasGroups = options.some(option => option.group !== undefined && option.group !== '')
  const complexCard = (state.request.summary?.length ?? 0) > 0 || hasGroups
  const tight = finiteHeight && complexCard && maxHeight <= 16
  const compact = finiteHeight && complexCard && maxHeight < 20
  let summaryLines = renderSummaryLines(state.request.summary ?? [], theme, contentWidth)
  const summaryLimit = finiteHeight ? Math.max(2, tight ? Math.min(3, maxHeight - 9) : Math.min(6, maxHeight - 11)) : Number.POSITIVE_INFINITY
  let hiddenSummaryLines: string[] = []
  if (summaryLines.length > summaryLimit) {
    const shown = summaryLines.slice(0, Math.max(1, summaryLimit - 1))
    hiddenSummaryLines = summaryLines.slice(shown.length)
    summaryLines = [...shown, theme.fg('dim', `  … ${hiddenSummaryLines.length} more`)]
  }
  const summaryRows = summaryLines.reduce((count, line) => count + wrapTextStable(expandTabs(line, 8, 2), contentWidth).length, 0)
  const bodyStart = summaryLines.length > 0 ? 2 + summaryRows : 1
  const question = state.request.question
  const body = question === '' ? [] : [theme.bold(question)]
  const choices: NonNullable<PromptSelectorFrame['choices']>[number][] = []
  const actions: NonNullable<PromptSelectorFrame['actions']>[number][] = []
  const bodyRow = () => bodyStart + body.reduce((count, line) => count + wrapTextStable(expandTabs(line, 8, 2), contentWidth).length, 0)
  if (state.request.wait !== undefined) {
    const remaining = Math.max(0, Math.ceil((state.request.wait.deadline - Date.now()) / 1_000))
    const waitLabel = state.request.wait.mode === 'reject'
      ? 'Times out in {seconds}s · {key} take time'
      : 'Continues in {seconds}s · {key} take time'
    body.push(theme.fg('dim', state.waitHeld === true
      ? theme.text('Take your time · waiting for your answer')
      : theme.text(waitLabel, { seconds: remaining, key: formatHotkeyKeys(HOTKEY_TAKE_TIME) })))
  }
  const detail = state.request.detail ?? ''
  const detailTextLines = detail === '' ? []
    : wrapTextStable(expandTabs(detail, 8, 2), contentWidth).map(line => theme.fg('muted', line))
  const scrollableDetailLines: string[] = hiddenSummaryLines.length === 0 ? detailTextLines
    : detailTextLines.length === 0 ? [...hiddenSummaryLines]
      : [...hiddenSummaryLines, '', ...detailTextLines]
  const detailIndex = body.length
  const detailRow = bodyRow()
  if (options.length > 0) {
    const { start, end } = promptSelectorVisibleRange(options.length, state.selected, maxVisible)
    if (!compact && body.length > 0) body.push('')
    let previousGroup: string | undefined
    for (let index = start; index < end; index++) {
      const option = options[index]!
      const group = option.group?.trim()
      if (group !== undefined && group !== '' && (index === start || group !== previousGroup)) {
        if (!compact && index > start && previousGroup !== undefined) body.push('')
        body.push(theme.fg('dim', `  ─ ${group}`))
      } else if ((group === undefined || group === '') && previousGroup !== undefined && !compact) {
        body.push('')
      }
      previousGroup = group === undefined || group === '' ? undefined : group
      choices.push({ row: bodyRow(), column: 2, width: contentWidth, index, value: option.value ?? option.label })
      body.push(optionRow(option, index, state, theme, contentWidth, (state.request.options ?? []).indexOf(option)))
    }
    if (options.length > maxVisible) {
      body.push(theme.fg('dim', `  ${state.selected + 1}/${options.length} · ${theme.text('scroll for more')}`))
    }
    // The paged list draws the selected row's preview beside the rows; the card
    // gives it a few lines underneath, so demoting a previewed list keeps the
    // content it was being browsed for. On short cards it yields its rows to
    // the choices first.
    const previewLimit = tight ? 0 : compact ? 1 : CARD_PREVIEW_LINES
    const preview = options[state.selected]?.preview
    if (previewLimit > 0 && preview !== undefined && preview !== '') {
      const previewWidth = Math.max(1, contentWidth - 2)
      const wrapped = options[state.selected]?.previewFormat === 'markdown'
        ? renderMarkdown(preview, theme, previewWidth)
        : wrapTextStable(expandTabs(preview, 8, 4), previewWidth)
      body.push(...(compact ? [] : ['']), ...wrapped.slice(0, previewLimit).map(line => theme.fg('muted', '  ' + line)))
      if (!compact && wrapped.length > previewLimit) {
        body.push(theme.fg('muted', `  … ${wrapped.length - previewLimit} more lines`))
      }
    }
  } else if (state.request.options !== undefined) {
    // A filter that matches nothing has to say so. An empty frame reads as a
    // broken list, and the reader cannot tell a typo from an empty transcript.
    body.push('', theme.fg('dim', `  ${state.request.emptyText
      ?? (filtering ? theme.text('No match for {query}.', { query: quote(input) }) : theme.text('Nothing to choose.'))}`))
  }
  /**
   * The query, drawn where the reader types it.
   *
   * Every filterable card filters on the composer text, and the paged list used
   * to print it — so demoting a list to a card made the query invisible: the rows
   * narrowed while the reader's own words appeared nowhere, and a card with no
   * hits looked broken rather than empty.
   */
  const filterRow = state.request.filterable === true && state.request.presentation !== 'progress'
    ? bodyRow() + 1
    : undefined
  if (filterRow !== undefined) {
    // The query and what it kept belong on one line: the reader typed one thing
    // and the list answered with a count.
    const count = filtering ? theme.fg('dim', ` · ${options.length === 0 ? 'no match' : `${state.selected + 1}/${options.length}`}`) : ''
    body.push('', input === ''
      ? theme.fg('muted', '  ' + theme.text('type to filter'))
      : '  ' + theme.fg('text', input) + count)
  }
  const hasEditor = state.request.allowCustom !== false && state.request.presentation !== 'progress'
  const secret = state.request.secret === true
  const displayInput = secret ? maskPromptSecret(input) : input
  const embeddedInput = hasEditor && options.length === 0 && (detail !== '' || (state.request.summary?.length ?? 0) > 0 || state.request.wait !== undefined)
  let embeddedCursor: { row: number; column: number } | undefined
  if (embeddedInput) {
    const inputWidth = Math.max(1, contentWidth - 4)
    const layout = wrapIndexed(displayInput, inputWidth, Math.min(8, inputWidth))
    const caret = cursorOnWrapped(layout, inputCursor, displayInput)
    if (!compact && (body.length > 0 || scrollableDetailLines.length > 0)) body.push('')
    const inputStartRow = bodyRow()
    for (let i = 0; i < layout.length; i += 1) {
      const row = layout[i]!
      const prefix = i === 0 ? `  ${theme.fg('accent', `${SYMBOL.cursor} `)}` : '    '
      const text = row.tabWidth === undefined ? row.text : expandTabs(row.text, row.tabWidth)
      body.push(prefix + text)
    }
    embeddedCursor = {
      row: inputStartRow + caret.row,
      column: Math.min(Math.max(2, width - 3), 2 + 4 + caret.column),
    }
  }
  const exhausted = options.length === 0 && state.request.options !== undefined && state.request.allowCustom === false
  const submit = (state.request.multiSelect === true ? state.request.submitLabel : options[state.selected]?.submitLabel ?? state.request.submitLabel)?.trim()
    || (options.length === 0 ? theme.text('answer') : state.request.multiSelect === true ? theme.text('confirm') : theme.text('select'))
  // The request supplies the submit verb; the key itself comes from the catalog.
  const select = `${formatHotkeyKeys(HOTKEY_SELECT)} ${submit}`
  const navigation = state.request.presentation === 'progress'
    ? formatOverlayHint([HOTKEY_CANCEL, HOTKEY_CANCEL_CTRL], 'catalog', theme.language)
    : exhausted
      ? formatOverlayHint([HOTKEY_CANCEL], 'lowercase', theme.language)
      : options.length === 0
        ? `${select} · ${formatOverlayHint([HOTKEY_CANCEL], 'lowercase', theme.language)}`
      : state.request.multiSelect === true
        ? `${formatOverlayHint([HOTKEY_NAVIGATE], 'lowercase', theme.language)} · ${formatOverlayHint([state.request.answerFormat === 'json' ? HOTKEY_ANSWER_TOGGLE : HOTKEY_TOGGLE], 'lowercase', theme.language)} · ${formatOverlayHint([HOTKEY_CANCEL], 'lowercase', theme.language)}`
        : `${formatOverlayHint([HOTKEY_NAVIGATE], 'lowercase', theme.language)} · ${formatOverlayHint([HOTKEY_CANCEL], 'lowercase', theme.language)}`
  const dismiss = state.request.dismissLabel
  const actionHints = (state.request.actions ?? []).map(action => `${action.key} ${action.label}`)
  const hints = [
    dismiss === undefined ? navigation : navigation.replace(formatOverlayHint([HOTKEY_CANCEL], 'lowercase', theme.language), `${formatHotkeyKeys(HOTKEY_CANCEL)} ${dismiss.toLowerCase()}`),
    ...(state.request.skippable === true ? [formatOverlayHint([HOTKEY_SKIP], 'lowercase', theme.language)] : []),
  ]
  const hintRows = wrapTextStable(theme.text(hints.join(' · ')), contentWidth)
  const noticeRows = state.notice === undefined ? hintRows
    : [truncateToWidth(state.notice, contentWidth), ...Array.from({ length: hintRows.length - 1 }, () => '')]
  if (!compact && body.length > 0) body.push('')
  body.push(...noticeRows.map(line => theme.fg('dim', line)))
  if (state.request.options !== undefined) {
    const buttons = [...(options.length === 0 ? [] : [{ key: 'enter', label: submit }]), ...(state.request.actions ?? []).filter(action => options.length > 0 || action.scope === 'list')]
    let line = ''
    for (const button of buttons) {
      const label = truncateToWidth(`[ ${button.key === 'enter' ? 'Enter' : button.key} ${button.label} ]`, contentWidth)
      if (line !== '' && visibleWidth(line + '  ' + label) > contentWidth) { body.push(line); line = '' }
      const gap = line === '' ? '' : '  '
      actions.push({ row: bodyRow(), column: 2 + visibleWidth(line + gap), width: visibleWidth(label), index: -1, key: button.key.toLowerCase() })
      line += gap + theme.fg('accent', label)
    }
    if (line !== '') body.push(line)
  } else if (actionHints.length > 0) body.push(theme.fg('dim', actionHints.join(' · ')))

  const separateEditor = hasEditor && options.length > 0
    ? renderEditor({
      width,
      input: displayInput,
      inputCursor,
      status: theme.fg('muted', secret ? theme.text('API key · hidden') : input === '' ? theme.text('answer') : theme.text('custom answer')),
      border: 'accent',
    }, theme) : undefined
  let detailWindow: PromptSelectorFrame['document']
  let detailRows = 0
  if (scrollableDetailLines.length > 0) {
    const rows = scrollableDetailLines
    const available = maxHeight - bodyRow() - 1 - (separateEditor === undefined ? 0 : separateEditor.lines.length + 1)
    let visible = rows
    let label = ''
    if (rows.length + 1 > available && state.request.presentation !== 'progress') {
      const pageSize = Math.max(1, available - 1)
      const maxStart = Math.max(0, rows.length - pageSize)
      const start = Math.min(maxStart, state.documentScroll ?? 0)
      visible = rows.slice(start, start + pageSize)
      const position = `${start + 1}–${start + visible.length}/${rows.length} · PgUp/PgDn`
      label = theme.fg('dim', truncateToWidth(position, contentWidth))
      detailWindow = { start, maxStart, pageSize,
        preview: { row: detailRow, column: 2, height: visible.length + 1 },
      }
    }
    let insert: string[]
    if (label !== '') insert = [label, ...visible]
    else if (detailIndex === 0) insert = compact || options.length === 0 ? [...visible] : [...visible, '']
    else insert = ['', ...visible]
    body.splice(detailIndex, 0, ...insert)
    detailRows = insert.length
    for (const choice of choices) if (choice.row >= detailRow) choice.row += detailRows
    for (const action of actions) if (action.row >= detailRow) action.row += detailRows
  }

  const cardState = state.request.attentionKind === 'permission' || state.request.armMs !== undefined
    ? 'warning'
    : embeddedInput ? 'running' : 'info'
  const card = renderFramedBlock({
    header: embeddedInput && secret ? `${state.request.title} · hidden` : state.request.title,
    state: cardState,
    ...(summaryLines.length > 0 ? { sections: [{ lines: summaryLines }, { label: '', lines: body }] } : { lines: body }),
    width,
    applyBg: false,
  }, theme)
  if (embeddedCursor !== undefined) {
    return {
      lines: card, choices, actions,
      ...(detailWindow === undefined ? {} : { document: detailWindow }),
      cursor: { row: embeddedCursor.row + detailRows, column: embeddedCursor.column },
      cursorVisible: true,
    }
  }
  if (!hasEditor) {
    // With a filter line the caret follows the editor's insertion point;
    // without one it stays on body padding, because the selector glyph
    // owns focus while no text editor is present.
    return {
      lines: card, choices, actions,
      ...(detailWindow === undefined ? {} : { document: detailWindow }),
      cursor: filterRow === undefined
        ? { row: Math.min(1, Math.max(0, card.length - 1)), column: 1 }
        : { row: filterRow + detailRows, column: 4 + visibleWidth(input.slice(0, inputCursor)) },
      cursorVisible: filterRow !== undefined,
    }
  }
  /**
   * A question that is only text is the composer, not a card above it.
   *
   * This path used to draw a framed question and then a second framed editor
   * under it: two borders that each looked like the place to type, two hint
   * lines saying what Enter does, and a label reading `answer` that named
   * nothing the reader had not already been told. A modal question is an
   * interaction state the composer can carry itself — label in the top rule,
   * question as the placeholder, keys in the bottom rule — which is also how pi
   * mounts a dialog, in the editor's own slot.
   *
   * A prompt that also offers options keeps the card: a list plus a text field
   * genuinely is two things. So does one that carries supporting copy, and one
   * counting down a deadline — both need rows the bottom rule cannot give them.
   */
  if (separateEditor === undefined) {
    const label = secret ? `${state.request.title} · hidden` : state.request.title
    const editor = renderEditor({
      width,
      input: displayInput,
      inputCursor,
      status: ' ' + theme.fg('accent', label) + ' ',
      ...(displayInput !== '' || state.request.question === '' ? {} : { inlineHint: state.request.question }),
      // The keys live on the bottom rule so the frame says how to answer without
      // spending a row on it.
      ...(hints.length === 0 && state.notice === undefined ? {} : { note: state.notice ?? theme.text(hints.join(' · ')) }),
      border: 'accent',
    }, theme)
    return { lines: editor.lines, cursor: editor.cursor, cursorVisible: true }
  }
  const editorStart = card.length + 1
  return {
    lines: [...card, '', ...separateEditor.lines], choices, actions,
    ...(detailWindow === undefined ? {} : { document: detailWindow }),
    cursor: { row: editorStart + separateEditor.cursor.row, column: separateEditor.cursor.column },
    cursorVisible: true,
  }
}

/** Keep a selected option index within the available prompt options. */
export function movePromptSelection(
  state: PromptSelectorState,
  next: number,
  count: number = state.request.options?.length ?? 0,
): PromptSelectorState {
  if (count === 0) return state
  const selected = (next % count + count) % count
  return selected === state.selected ? state : { ...state, selected, previewScroll: 0 }
}

/** Toggle the active row for a multi-select prompt. */
export function togglePromptSelection(state: PromptSelectorState, query = ''): PromptSelectorState {
  const option = filteredPromptOptions(state.request, query, state.collapsed)[state.selected]
  if (state.request.multiSelect !== true || option === undefined || option.disabled === true) return state
  const index = state.request.options?.indexOf(option) ?? -1
  if (index < 0) return state
  const checked = new Set(state.checked)
  if (checked.has(index)) checked.delete(index)
  else checked.add(index)
  return { ...state, checked }
}

/** Keep option values and free text separate, including punctuation in labels. */
export function structuredPromptAnswer(state: PromptSelectorState, custom: string): { selected: string[]; custom?: string } {
  const options = state.request.options ?? []
  const selected = state.request.multiSelect === true
    ? options.flatMap((option, index) => state.checked.has(index) && !option.disabled ? [option.value ?? option.label] : [])
    : custom.trim() !== '' || options[state.selected] === undefined || options[state.selected]?.disabled === true
      ? [] : [options[state.selected]!.value ?? options[state.selected]!.label]
  return { selected, ...(custom.trim() === '' ? {} : { custom: custom.trim() }) }
}

/** Resolve the selected labels in stable option order. */
export function selectedPromptAnswer(state: PromptSelectorState): string | null {
  const options = state.request.presentation === 'tree'
    ? filteredPromptOptions(state.request, '', state.collapsed) : state.request.options ?? []
  if (options.length === 0) return null
  if (state.request.multiSelect !== true) {
    const option = options[state.selected]
    if (option?.disabled === true) return null
    return option?.value ?? option?.label ?? null
  }
  const labels = structuredPromptAnswer(state, '').selected
  return labels.length === 0 ? state.request.allowEmptySelection === true ? '' : null : labels.join(', ')
}

/** Resolve the selected answer after applying a full-screen selector query. */
export function selectedFilteredPromptAnswer(state: PromptSelectorState, query: string): string | null {
  const option = filteredPromptOptions(state.request, query, state.collapsed)[state.selected]
  // A disabled row is focusable but carries no answer, filtered or not.
  if (option?.disabled === true) return null
  return option?.value ?? option?.label ?? null
}
