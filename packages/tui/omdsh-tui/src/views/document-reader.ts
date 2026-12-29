/** Cached source rows and navigation for terminal-owned file and diff readers. */

import type { TuiDocumentPosition, TuiDocumentSource } from '../definition.ts'
import { highlightCodeLines } from '../chrome/code-highlight.ts'
import { renderMarkdown } from '../chrome/markdown.ts'
import { type Theme } from '../chrome/theme.ts'
import { expandTabs, sliceCells, stripAnsi, visibleWidth, wrapCode } from '../chrome/width.ts'

export interface DocumentModel {
  lines: readonly string[]
  numbers: readonly { old?: number; next?: number }[]
  hunks: readonly number[]
  digits: number
  indices: readonly number[]
}

/** A viewport can read rows without laying out the entire unwrapped file. */
export interface DocumentRowSource {
  readonly length: number
  at(index: number): string | undefined
  slice(start?: number, end?: number): string[]
}

export interface DocumentLayout {
  rows: DocumentRowSource
  starts: readonly number[]
  sourceRows: readonly number[]
  gutterWidth: number
  wordWrap: boolean
  column: number
  maxColumn: number
}

const models = new WeakMap<TuiDocumentSource, DocumentModel>()
const layouts = new WeakMap<TuiDocumentSource, Map<string, DocumentLayout>>()
const searches = new WeakMap<TuiDocumentSource, Map<string, number[]>>()
const paints = new WeakMap<TuiDocumentSource, Map<string, { lines: readonly string[]; width: number }>>()
const markdownLayouts = new WeakMap<TuiDocumentSource, Map<string, readonly string[]>>()

export function documentMarkdown(source: TuiDocumentSource, theme: Theme, width: number): readonly string[] {
  let cache = markdownLayouts.get(source)
  if (cache === undefined) { cache = new Map(); markdownLayouts.set(source, cache) }
  const key = `${width}:${theme.key}`
  const cached = cache.get(key)
  if (cached !== undefined) return cached
  const rows = renderMarkdown(source.text, theme, width)
  if (cache.size >= 2) cache.clear()
  cache.set(key, rows)
  return rows
}

export function documentModel(source: TuiDocumentSource): DocumentModel {
  const cached = models.get(source)
  if (cached !== undefined) return cached
  const text = stripAnsi(source.text).replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/gu, '').replace(/\r\n?/gu, '\n')
  const lines = (text.endsWith('\n') ? text.slice(0, -1) : text).split('\n')
  const numbers: { old?: number; next?: number }[] = []
  const hunks: number[] = []
  let old = 0, next = 0, oldRemaining = 0, nextRemaining = 0
  for (const [at, line] of lines.entries()) {
    if (!source.diff) { numbers.push({ next: at + (source.firstLine ?? 1) }); continue }
    const hunk = /^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@/u.exec(line)
    if (hunk !== null) {
      old = Number(hunk[1]); next = Number(hunk[3])
      oldRemaining = Number(hunk[2] ?? 1); nextRemaining = Number(hunk[4] ?? 1)
      hunks.push(at); numbers.push({}); continue
    }
    if (line.startsWith('-') && oldRemaining > 0) { numbers.push({ old: old++ }); oldRemaining-- }
    else if (line.startsWith('+') && nextRemaining > 0) { numbers.push({ next: next++ }); nextRemaining-- }
    else if (line.startsWith(' ') && oldRemaining > 0 && nextRemaining > 0) {
      numbers.push({ old: old++, next: next++ }); oldRemaining--; nextRemaining--
    } else numbers.push({})
  }
  const digits = numbers.reduce((max, number) => Math.max(max, String(Math.max(number.old ?? 0, number.next ?? 0)).length), 1)
  const model = { lines, numbers, hunks, digits, indices: lines.map((_, at) => at) }
  models.set(source, model)
  return model
}

/** Case-insensitive literal search; each matching source line is one destination. */
export function documentMatches(source: TuiDocumentSource, query: string): number[] {
  if (query === '') return []
  const needle = query.toLowerCase()
  let cache = searches.get(source)
  if (cache === undefined) { cache = new Map(); searches.set(source, cache) }
  const cached = cache.get(needle)
  if (cached !== undefined) return cached
  const matches = documentModel(source).lines.flatMap((line, at) => line.toLowerCase().includes(needle) ? [at] : [])
  if (cache.size >= 4) cache.clear()
  cache.set(needle, matches)
  return matches
}

/** Exact file line; diffs use the new side and reject lines outside retained hunks. */
export function documentLineRow(source: TuiDocumentSource, line: number): number | undefined {
  const at = documentModel(source).numbers.findIndex(number => number.next === line)
  return at < 0 ? undefined : at
}

const LAYOUT_CACHE_MAX = 32

/** Wrap once per source, theme, and width; scrolling only slices these rows. */
export function documentLayout(source: TuiDocumentSource, theme: Theme, width: number, options: { wordWrap?: boolean; column?: number } = {}): DocumentLayout {
  let cache = layouts.get(source)
  if (cache === undefined) { cache = new Map(); layouts.set(source, cache) }
  const wordWrap = options.wordWrap !== false
  const themeKey = theme.key
  const key = `${width}:${themeKey}:${wordWrap}:${options.column ?? 0}`
  const cached = cache.get(key)
  if (cached !== undefined) {
    cache.delete(key)
    cache.set(key, cached)
    return cached
  }
  const model = documentModel(source)
  const digits = model.digits
  /*
   * One number column, not one per side.
   *
   * The gutter used to carry the old number and the new number side by side, so a
   * removal printed its line number in the left sub-column and the addition under
   * it printed its own in the right one: reading down a hunk, the numbers stepped
   * right and left while the text stayed put, which looked like a rendering fault
   * and spent `digits + 1` cells to repeat what the `-` and `+` already say. Each
   * row now states the number that belongs to the side it is on.
   *
   * The new side wins where both exist, because that is the side `documentLineRow`
   * navigates by: a gutter that printed the old number for a context line while
   * jumping to the new one would name a row something other than what the reader
   * asked for.
   */
  const gutterWidth = digits + 2
  const showNumbers = width > gutterWidth + 4
  const inner = Math.max(1, width - (showNumbers ? gutterWidth : 0))
  let paintCache = paints.get(source)
  if (paintCache === undefined) { paintCache = new Map(); paints.set(source, paintCache) }
  let paint = paintCache.get(themeKey)
  if (paint === undefined) {
    const lines = highlightCodeLines(model.lines, source.diff ? 'diff' : source.language ?? '', theme).map(line => expandTabs(line))
    paint = { lines, width: lines.reduce((max, line) => Math.max(max, visibleWidth(line)), 0) }
    if (paintCache.size >= 2) paintCache.clear()
    paintCache.set(themeKey, paint)
  }
  const painted = paint.lines
  const maxColumn = Math.max(0, paint.width - inner)
  const column = Math.max(0, Math.min(Math.floor(options.column ?? 0), maxColumn))
  const labelAt = (at: number): string => {
    const number = model.numbers[at] ?? {}
    return `${String(number.next ?? number.old ?? '').padStart(digits)} `
  }
  const storeLayout = (layout: DocumentLayout): DocumentLayout => {
    while (cache.size >= LAYOUT_CACHE_MAX) {
      cache.delete(cache.keys().next().value!)
    }
    cache.set(key, layout)
    return layout
  }
  if (!wordWrap) {
    const retained = new Map<number, string>()
    const rows: DocumentRowSource = {
      length: painted.length,
      at(index) {
        const at = index < 0 ? painted.length + index : index
        const line = painted[at]
        if (line === undefined) return undefined
        const cached = retained.get(at)
        if (cached !== undefined) return cached
        const row = (showNumbers ? ' ' + theme.fg('dim', labelAt(at)) : '') + sliceCells(line, column, inner)
        if (retained.size >= 256) retained.clear()
        retained.set(at, row)
        return row
      },
      slice(start = 0, end = painted.length) {
        const clamp = (at: number): number => Math.max(0, Math.min(painted.length, at < 0 ? painted.length + at : at))
        const result: string[] = []
        for (let at = clamp(start); at < clamp(end); at++) result.push(rows.at(at)!)
        return result
      },
    }
    return storeLayout({ rows, starts: model.indices, sourceRows: model.indices, gutterWidth: showNumbers ? gutterWidth : 0, wordWrap, column, maxColumn })
  }
  const rows: string[] = [], starts: number[] = [], sourceRows: number[] = []
  for (const [at, line] of painted.entries()) {
    starts.push(rows.length)
    const label = labelAt(at)
    const segments = wrapCode(line, inner)
    for (const [wrap, segment] of segments.entries()) {
      // Wrapping reopens syntax styles on continuations; close each visual row
      // before pane padding or the next row's file name inherits those styles.
      const body = theme.colors ? segment + '\x1b[0m' : segment
      rows.push((showNumbers ? ' ' + theme.fg('dim', wrap === 0 ? label : ' '.repeat(gutterWidth - 1)) : '') + body)
      sourceRows.push(at)
    }
  }
  return storeLayout({ rows, starts, sourceRows, gutterWidth: showNumbers ? gutterWidth : 0, wordWrap, column, maxColumn })
}

export function documentStart(layout: DocumentLayout, position: TuiDocumentPosition): number {
  const row = Math.max(0, Math.min(position.row, layout.starts.length - 1))
  const start = layout.starts[row] ?? 0
  const end = layout.starts[row + 1] ?? layout.rows.length
  return start + Math.max(0, Math.min(position.wrap, end - start - 1))
}

export function documentPosition(layout: DocumentLayout, start: number, query: string): TuiDocumentPosition {
  const at = Math.max(0, Math.min(start, layout.rows.length - 1))
  const row = layout.sourceRows[at] ?? 0
  return { row, wrap: at - (layout.starts[row] ?? 0), query,
    ...(layout.wordWrap && layout.column === 0 ? {} : { wordWrap: layout.wordWrap, column: layout.column }) }
}

/** Wrap through destinations in reading order; manual scrolling chooses the nearest next one. */
export function documentDestination(rows: readonly number[], current: number, direction: 1 | -1): number | undefined {
  return direction === 1 ? rows.find(row => row > current) ?? rows[0] : rows.findLast(row => row < current) ?? rows.at(-1)
}
