import { describe, expect, it } from 'vitest'
import type { KeyEvent } from '../input/keys.ts'
import { stripAnsi } from '../chrome/width.ts'
import {
  applyTranscriptSearchEvent,
  blockMatchesQuery,
  createTranscriptSearch,
  matchedRows,
  searchMatches,
  transcriptSearchHint,
  type SearchableBlock,
  type TranscriptSearchState,
} from './transcript-search.ts'

const key = (id: string): KeyEvent => ({ type: 'key', id })
const text = (value: string): KeyEvent => ({ type: 'text', value })

const texts: readonly SearchableBlock[] = [
  { block: 0, lines: ['first block'] },
  { block: 1, lines: ['second needle block'] },
  { block: 2, lines: ['third needle block'] },
]
const matches = searchMatches(texts, 'needle')

function fold(state: TranscriptSearchState, event: KeyEvent): TranscriptSearchState {
  const command = applyTranscriptSearchEvent(state, event, matches)
  expect(command.kind).toBe('update')
  return command.kind === 'update' ? command.state : state
}

describe('transcript search', () => {
  it('matches case-insensitively and reports each occurrence', () => {
    expect(searchMatches(texts, 'NEEDLE').map(match => match.block)).toEqual([1, 2])
    expect(searchMatches(texts, '   ')).toEqual([])
    expect(searchMatches(texts, 'absent')).toEqual([])
    expect(blockMatchesQuery('Second NEEDLE block', 'needle')).toBe(true)
    expect(blockMatchesQuery('nope', 'needle')).toBe(false)
  })

  it('reuses settled rows and hits across appends while invalidating changed blocks and layout', async () => {
    const { initialTranscript } = await import('./event-views.ts')
    const { renderedBlocks } = await import('./transcript-render.ts')
    const user = { kind: 'user' as const, text: 'needle' }
    const answer = { kind: 'assistant' as const, turn: 1, step: 1, text: 'nee', reasoning: '', streaming: true }
    const state = { ...initialTranscript(), blocks: [user, answer] }
    const first = renderedBlocks(state, { width: 50 })
    const before = searchMatches(first, 'needle')
    const updated = { ...state, blocks: [user, { ...answer, text: 'needle' }] }
    const next = renderedBlocks(updated, { width: 50 })
    const after = searchMatches(next, ' NEEDLE ')
    expect(next[0]).toBe(first[0])
    expect(after[0]).toBe(before[0])
    expect(after.map(hit => hit.block)).toEqual([0, 1])
    expect(searchMatches(next, 'absent')).toEqual([])
    expect(renderedBlocks(updated, { width: 24 })[0]).not.toBe(first[0])
    const moved = renderedBlocks({ ...state, blocks: [answer, user] }, { width: 50 })
    expect(searchMatches(moved, 'needle').map(hit => hit.block)).toEqual([1])
  })

  it('can finish a partially prepared search on the first key without laying out early rows again', async () => {
    const { initialTranscript, prepareSearchRows, renderedBlocks } = await import('./event-views.ts')
    let reads = 0
    const answer = {
      kind: 'assistant' as const, turn: 1, step: 1, reasoning: '', streaming: false,
      get text() { reads++; return 'first needle' },
    }
    const state = { ...initialTranscript(), blocks: [answer, { ...answer, text: 'next needle', turn: 2 }] }
    const options = { width: 64 }
    const preparation = prepareSearchRows(state, options)
    expect(preparation.next().done).toBe(false)
    const prepared = reads
    expect(searchMatches(renderedBlocks(state, options), 'needle').map(hit => hit.block)).toEqual([0, 1])
    expect(reads).toBe(prepared)
  })

  it('reports every occurrence on one row, not one per row', () => {
    // The whole point of the upgrade: a word said twice in one reply is two
    // stops for `n`, not one.
    const repeated = searchMatches([{ block: 0, lines: ['needle and needle again'] }], 'needle')
    expect(repeated).toHaveLength(2)
    expect(repeated.map(match => match.start)).toEqual([0, 11])
  })

  it('measures columns in display cells so CJK lands correctly', () => {
    // 中文 is four cells; a string index would put the hit at 2 cells.
    const cjk = searchMatches([{ block: 0, lines: ['中文 needle'] }], 'needle')
    expect(cjk).toEqual([{ block: 0, row: 0, start: 5, width: 6 }])
  })

  it('groups the spans of one block by row for painting', () => {
    const rows = matchedRows([
      { block: 1, row: 0, start: 2, width: 3 },
      { block: 1, row: 2, start: 0, width: 3 },
      { block: 2, row: 0, start: 9, width: 3 },
    ], 1)
    expect([...rows.keys()]).toEqual([0, 2])
    expect(rows.get(0)).toEqual([{ start: 2, width: 3 }])
  })

  it('edits the query and treats slash as a literal character', () => {
    let state = createTranscriptSearch()
    state = fold(state, text('n'))
    state = fold(state, text('e'))
    state = fold(state, text('/'))
    expect(state.query).toBe('ne/')

    const command = applyTranscriptSearchEvent(state, key('backspace'), matches)
    expect(command).toEqual({ kind: 'update', state: { query: 'ne', editing: true, focus: -1 } })
  })

  it('deletes by grapheme so an emoji is not split', () => {
    const state = { ...createTranscriptSearch(), query: 'a🎉' }
    const command = applyTranscriptSearchEvent(state, key('backspace'), matches)
    expect(command).toEqual({ kind: 'update', state: { query: 'a', editing: true, focus: -1 } })
  })

  it('navigates with ctrl+n/ctrl+p while editing and n/N afterwards', () => {
    const base = { ...createTranscriptSearch(), query: 'needle', editing: false, focus: -1 }
    const first = applyTranscriptSearchEvent(base, text('n'), matches)
    expect(first).toMatchObject({ kind: 'focus', match: { block: 1 }, state: { focus: 0 } })
    const second = applyTranscriptSearchEvent(first.kind === 'focus' ? first.state : base, text('n'), matches)
    expect(second).toMatchObject({ kind: 'focus', match: { block: 2 }, state: { focus: 1 } })
    const wrapped = applyTranscriptSearchEvent(second.kind === 'focus' ? second.state : base, text('n'), matches)
    expect(wrapped).toMatchObject({ kind: 'focus', match: { block: 1 }, state: { focus: 0 } })
    const backward = applyTranscriptSearchEvent(second.kind === 'focus' ? second.state : base, text('N'), matches)
    expect(backward).toMatchObject({ kind: 'focus', match: { block: 1 } })

    const editing = { ...base, editing: true }
    expect(applyTranscriptSearchEvent(editing, key('ctrl+n'), matches)).toMatchObject({ kind: 'focus', match: { block: 1 } })
    expect(applyTranscriptSearchEvent(editing, key('ctrl+p'), matches)).toMatchObject({ kind: 'focus', match: { block: 2 } })
  })

  it('re-enters editing from result state and closes on escape', () => {
    const result = { ...createTranscriptSearch(), query: 'needle', editing: false, focus: 1 }
    expect(applyTranscriptSearchEvent(result, text('/'), matches))
      .toMatchObject({ kind: 'update', state: { editing: true } })
    expect(applyTranscriptSearchEvent(result, text('x'), matches))
      .toMatchObject({ kind: 'update', state: { query: 'x', editing: true, focus: -1 } })
    expect(applyTranscriptSearchEvent(result, key('escape'), matches)).toEqual({ kind: 'close' })
    expect(applyTranscriptSearchEvent(result, key('ctrl+c'), matches)).toEqual({ kind: 'close' })
    expect(applyTranscriptSearchEvent({ ...result, editing: true }, key('enter'), matches))
      .toMatchObject({ kind: 'focus', match: { block: 2 }, state: { editing: false, focus: 1 } })
  })

  it('reports the match position and a zero-match state', () => {
    expect(transcriptSearchHint({ query: 'zzz', editing: false, focus: -1 }, 0)).toContain('0/0')
    expect(transcriptSearchHint({ query: 'n', editing: true, focus: 1 }, 3)).toContain('(2/3)')
  })
})

describe('inline highlight', () => {
  /**
   * The reported hit and the painted span come from the same scan, so this is the
   * contract that keeps them together: a row shows inverted cells exactly where
   * the query is, and nowhere else.
   */
  const paint = async (text: string, query: string): Promise<string> => {
    const { initialTranscript } = await import('./event-views.ts')
    const { renderView } = await import('./transcript-render.ts')
    const state = initialTranscript()
    state.blocks = [{ kind: 'assistant', turn: 1, step: 1, text, reasoning: '', streaming: false } as never]
    const frame = renderView(state, {
      width: 60, height: 20, colors: true, input: '', inputCursor: 0, model: 'm', pwd: '/tmp',
      transcriptSearch: { query, focus: 0, editing: false },
    } as never)
    return frame.lines.find(line => stripAnsi(line).includes(query)) ?? ''
  }

  it('paints only visible hits and follows focus through a cached long reply', async () => {
    const { initialTranscript, renderView } = await import('./event-views.ts')
    const text = Array.from({ length: 300 }, (_, i) => '中文 🐳 needle #' + i).join('\n\n')
    const state = { ...initialTranscript(), blocks: [
      { kind: 'assistant' as const, turn: 1, step: 1, reasoning: '', text, streaming: false },
    ] }
    const options = { width: 50, height: 18, colors: true, model: 'm', input: '', inputCursor: 0 }
    const search = { query: 'needle', focus: -1, editing: true }
    const tail = renderView(state, { ...options, transcriptSearch: search })
    const painted = (row: string): boolean => row.includes('\x1b[7mneedle\x1b[27m')
    expect(tail.lines.filter(painted).length).toBeLessThan(options.height)
    expect(tail.lines.some(row => painted(row) && stripAnsi(row).trimEnd().endsWith('#299'))).toBe(true)
    for (const focus of [128, 12, 277]) {
      const frame = renderView(state, { ...options, focusBlock: 0, transcriptSearch: { ...search, focus } })
      const visible = frame.lines.filter(row => stripAnsi(row).includes('needle #'))
      expect(visible.map(stripAnsi).join('\n')).toContain('needle #' + focus)
      expect(visible.every(painted)).toBe(true)
    }
    expect(renderView(state, options).lines.some(painted)).toBe(false)
  })

  it('inverts the occurrence rather than the whole row', async () => {
    const row = await paint('alpha beta needle gamma', 'needle')
    const inverted = /\u001b\[7m([^\u001b]*)\u001b\[27m/u.exec(row)
    expect(inverted?.[1]).toBe('needle')
  })

  it('inverts nothing when the query is absent', async () => {
    const row = await paint('alpha beta gamma', 'absent')
    expect(row).toBe('')
  })
})

describe('searching compact process rows', () => {
  it('finds and highlights hidden thoughts, replies, and tool output using their rendered cells', async () => {
    const { initialTranscript, renderView } = await import('./event-views.ts')
    const { renderedBlocks } = await import('./transcript-render.ts')
    const state = { ...initialTranscript(), turn: 1, blocks: [
      { kind: 'tool' as const, turn: 1, callId: 'a', name: 'read', args: '{"path":"a.ts"}', status: 'ok' as const, output: '中文 needle output' },
      { kind: 'assistant' as const, turn: 1, step: 2, text: 'Reply needle.', reasoning: 'Summary.\n\nHidden needle.', streaming: false },
    ] }
    const options = { width: 80, height: 80, model: 'm', input: '', inputCursor: 0, colors: true }
    const occurrences = searchMatches(renderedBlocks(state, options), 'needle')
    expect(occurrences).toHaveLength(3)
    const frame = renderView(state, { ...options, transcriptSearch: { query: 'needle', focus: 0, editing: false } })
    const rows = frame.lines.filter(line => stripAnsi(line).includes('needle') && !stripAnsi(line).includes('Search'))
    expect(rows).toHaveLength(3)
    for (const row of rows) {
      expect(row).toContain('\x1b[7m')
      expect(stripAnsi(row.slice(row.indexOf('\x1b[7m') + 4, row.indexOf('\x1b[27m')))).toBe('needle')
    }
  })
})

it('uses the displayed link layout for search and invalidates it when hyperlink support changes', async () => {
  const { initialTranscript, renderView } = await import('./event-views.ts')
  const { renderedBlocks } = await import('./transcript-render.ts')
  const state = { ...initialTranscript(), turn: 1, blocks: [
    { kind: 'assistant' as const, turn: 1, step: 1, reasoning: '', streaming: false,
      text: '[docs](https://example.com/documentation/very/long/path?view=reference) needle' },
  ] }
  const options = { width: 50, height: 30, model: 'm', input: '', inputCursor: 0, colors: true }
  const full = renderedBlocks(state, options)
  const compact = renderedBlocks(state, { ...options, compactLinks: true })
  expect(compact).not.toEqual(full)
  expect(full.flatMap(block => block.lines).join('\n')).toContain('https://example.com/')
  expect(compact.flatMap(block => block.lines).join('\n')).toContain('docs needle')
  expect(compact.flatMap(block => block.lines).join('\n')).not.toContain('https://example.com/')
  expect(searchMatches(compact, 'needle')).toHaveLength(1)
  const frame = renderView(state, { ...options, compactLinks: true,
    transcriptSearch: { query: 'needle', focus: 0, editing: false } })
  const row = frame.lines.find(line => stripAnsi(line).includes('needle') && line.includes('\x1b[7m'))!
  expect(row).toBeDefined()
  expect(stripAnsi(row.slice(row.indexOf('\x1b[7m') + 4, row.indexOf('\x1b[27m')))).toBe('needle')
})
