/**
 * Pure, grapheme-safe reveal projection for the latest streaming assistant block.
 * The durable transcript always retains the complete provider payload; this
 * module only limits the text handed to the renderer between stream frames.
 * @module @agi-fans/dsh-tui
 */

import type { TranscriptState } from './event-views.ts'

const segmenter = new Intl.Segmenter(undefined, { granularity: 'grapheme' })

// Store one UTF-16 offset per 128 graphemes. Counting already visits these
// boundaries, and a reveal can resume there without retaining cluster strings.
const STRIDE = 128
interface CountEntry {
  readonly text: string
  readonly count: number
  readonly offsets: readonly number[]
  readonly lastStart: number
}

const countCache: CountEntry[] = []
const COUNT_CACHE_SLOTS = 4

function indexText(text: string): CountEntry {
  const exact = countCache.find(entry => entry.text === text)
  if (exact !== undefined) return exact
  const prefix = countCache.find(entry => text.length > entry.text.length && text.startsWith(entry.text))
  // An append can extend the final cluster, including a partial ZWJ sequence.
  const start = prefix?.lastStart ?? 0
  let count = prefix === undefined ? 0 : prefix.count - 1
  let lastStart = start
  const offsets = prefix?.offsets.slice() ?? []
  for (const part of segmenter.segment(text.slice(start))) {
    lastStart = start + part.index
    if (count % STRIDE === 0) offsets[count / STRIDE] = lastStart
    count++
  }
  const entry = { text, count, lastStart, offsets }
  countCache.unshift(entry)
  if (countCache.length > COUNT_CACHE_SLOTS) countCache.pop()
  return entry
}

/** Count user-visible text units without splitting emoji or combining marks. */
export function revealUnitCount(text: string): number {
  return text === '' ? 0 : indexText(text).count
}

/** Reveal enough units to catch an eight-frame backlog, with a small floor. */
export function nextRevealStep(backlog: number): number {
  return Math.max(3, Math.ceil(Math.max(0, backlog) / 8))
}

/** Identity of the latest streaming assistant block, if one exists. */
export function streamingAssistantKey(state: TranscriptState): string | undefined {
  const block = state.blocks.at(-1)
  return block?.kind === 'assistant' && block.streaming ? `${block.turn}:${block.step}` : undefined
}

/** Total reveal units in the latest streaming block, reasoning before prose. */
export function streamingAssistantUnits(state: TranscriptState): number {
  const block = state.blocks.at(-1)
  if (block?.kind !== 'assistant' || !block.streaming) return 0
  return revealUnitCount(block.reasoning) + revealUnitCount(block.text)
}

/** Scan at most one stride from the nearest known grapheme boundary. */
function revealText(text: string, units: number): string {
  if (units <= 0 || text === '') return ''
  const entry = indexText(text)
  if (units >= entry.count) return text
  const start = entry.offsets[Math.floor(units / STRIDE)]!
  let remaining = units % STRIDE
  if (remaining === 0) return text.slice(0, start)
  for (const part of segmenter.segment(text.slice(start))) {
    if (--remaining === 0) return text.slice(0, start + part.index + part.segment.length)
  }
  return text
}

const projectedCache = new WeakMap<TranscriptState, { readonly visible: number; readonly result: TranscriptState }>()

/** Slice only the visible reasoning and prose of the trailing streaming block. */
export function revealedAssistantSlice(
  state: TranscriptState,
  revealed: number,
): { readonly reasoning: string; readonly text: string } | undefined {
  const block = state.blocks.at(-1)
  if (block?.kind !== 'assistant' || !block.streaming) return undefined
  const reasoningUnits = revealUnitCount(block.reasoning)
  const visible = Math.max(0, Math.floor(revealed))
  return {
    reasoning: revealText(block.reasoning, visible),
    text: revealText(block.text, Math.max(0, visible - reasoningUnits)),
  }
}

/**
 * Return a render-only transcript projection with the latest assistant stream
 * limited to `revealed` graphemes. Earlier and settled blocks retain identity.
 */
export function revealStreamingAssistant(state: TranscriptState, revealed: number): TranscriptState {
  const visible = Math.max(0, Math.floor(revealed))
  const cached = projectedCache.get(state)
  if (cached !== undefined && cached.visible === visible) return cached.result
  const block = state.blocks.at(-1)
  if (block?.kind !== 'assistant' || !block.streaming) return state
  const reasoningUnits = revealUnitCount(block.reasoning)
  const reasoning = revealText(block.reasoning, visible)
  const text = revealText(block.text, Math.max(0, visible - reasoningUnits))
  const result = reasoning === block.reasoning && text === block.text
    ? state
    : {
      ...state,
      blocks: [...state.blocks.slice(0, -1), { ...block, reasoning, text }],
    }
  projectedCache.set(state, { visible, result })
  return result
}
