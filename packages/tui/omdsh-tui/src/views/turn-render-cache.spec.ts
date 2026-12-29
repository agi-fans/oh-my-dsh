import { describe, expect, it } from 'vitest'
import type { SessionEvent } from '@deepseek-ai/dsh-session'
import { ToolCallId } from '@deepseek-ai/dsh-llm'
import { applyEvent, applyStreamChunk, createTranscriptRenderCache, initialTranscript, renderView } from './event-views.ts'
import { stripAnsi } from '../chrome/width.ts'
import type { TranscriptState } from './transcript-types.ts'

function ev(type: string, data: unknown, seq: number): SessionEvent {
  return { type, seq, time: seq, data } as unknown as SessionEvent
}

const call = (id: string, name: string, args: unknown, seq: number): SessionEvent =>
  ev('tool/call', { callId: id, name, arguments: JSON.stringify(args) }, seq)

const result = (id: string, text: string, seq: number): SessionEvent =>
  ev('tool/result', { message: { role: 'tool', toolCallId: id, content: [{ type: 'text', text }] } }, seq)

describe('math preferences and immutable transcript caches', () => {
  it.each([false, true])('refreshes the same blocks when math preferences change (color=%s)', colors => {
    const state: TranscriptState = { ...initialTranscript(), turn: 1, status: 'idle', blocks: [
      { kind: 'user', text: 'math' },
      { kind: 'assistant', turn: 1, step: 1, text: 'Intermediate $x^2$.', reasoning: 'Reasoning $y^2$.', streaming: false },
      { kind: 'tool', turn: 1, callId: ToolCallId('c'), name: 'read', args: '{}', status: 'ok', output: 'x' },
      { kind: 'assistant', turn: 1, step: 2, text: 'Final $z^2$.', reasoning: '', streaming: false },
    ] }
    for (const toolsExpanded of [false, true]) {
      const screen = (mathMode: 'auto' | 'source'): string => renderView(state, {
        width: 80, height: 50, model: 'm', input: '', inputCursor: 0, colors, toolsExpanded, mathMode,
      }).lines.map(stripAnsi).join('\n')
      const auto = screen('auto')
      expect(auto).toContain('Final z².')
      const source = screen('source')
      expect(source).toContain('Final $z^2$.')
      if (toolsExpanded) {
        expect(source).toContain('Intermediate $x^2$.')
        expect(source).toContain('Reasoning $y^2$.')
      }
      expect(screen('auto')).toBe(auto)
    }
  })
})

describe('Mermaid preferences and immutable transcript caches', () => {
  it.each([false, true])('refreshes folded and expanded replies when Mermaid preferences change (color=%s)', colors => {
    const diagram = '```mermaid\ngraph TD\nA[First] --> B[Second]\n```'
    const state: TranscriptState = { ...initialTranscript(), turn: 1, status: 'idle', blocks: [
      { kind: 'user', text: 'diagram' },
      { kind: 'assistant', turn: 1, step: 1, text: diagram, reasoning: diagram, streaming: false },
      { kind: 'tool', turn: 1, callId: ToolCallId('c'), name: 'read', args: '{}', status: 'ok', output: 'x' },
      { kind: 'assistant', turn: 1, step: 2, text: diagram, reasoning: '', streaming: false },
    ] }
    for (const toolsExpanded of [false, true]) {
      const screen = (mermaidMode: 'auto' | 'source'): string => renderView(state, {
        width: 80, height: 60, model: 'm', input: '', inputCursor: 0, colors, toolsExpanded, mermaidMode,
      }).lines.map(stripAnsi).join('\n')
      const auto = screen('auto')
      const source = screen('source')
      expect(source).toContain('A[First] --> B[Second]')
      expect(auto).not.toBe(source)
      expect(screen('auto')).toBe(auto)
    }
  })
})

/**
 * A prompt, a thought, three calls, and an answer — one finished turn.
 *
 * The thought carries no text of its own so that it belongs to the same run as
 * the calls; a thought that already answered would close the run before them
 * and there would be no run left to fold.
 */
const TURN: SessionEvent[] = [
  ev('user/message', { source: { kind: 'user' }, content: [{ type: 'text', text: 'do the thing' }] }, 1),
  ev('assistant/message', {
    turn: 1,
    step: 1,
    message: {
      role: 'assistant',
      content: [{ type: 'reasoning', text: 'I should read the manifests first.\nThen check the lockfile.' }],
    },
  }, 2),
  call('c1', 'read', { path: 'package.json' }, 3),
  result('c1', 'the whole manifest body', 4),
  call('c2', 'grep', { pattern: '0.2.0' }, 5),
  result('c2', '2 hits', 6),
  call('c3', 'bash', { command: 'pnpm test' }, 7),
  result('c3', 'all green', 8),
  ev('assistant/message', {
    turn: 1,
    step: 2,
    message: { role: 'assistant', content: [{ type: 'text', text: 'All done.' }] },
  }, 9),
]

function transcript(): TranscriptState {
  let state = initialTranscript()
  for (const event of TURN) state = applyEvent(state, event)
  return state
}

describe('the render cache and a turn that is still running', () => {
  // A running turn's trailing run is painted flat, ungrouped, and becomes a
  // group when the turn ends. That projection reads `state.status`, which
  // lives outside the block array: `setStatus` changes only the status and
  // leaves the blocks' identity alone. The cache is keyed on the block array,
  // so without the status in the key the second of two status changes reused
  // the first one's rows — a live turn came back folded, or a finished one
  // came back flat with no header and no elapsed time.
  const finished = transcript()
  const running: TranscriptState = { ...finished, status: 'running' }

  const at = (state: TranscriptState): string => renderView(state, {
    width: 74, height: 60, model: 'm', input: '', inputCursor: 0, colors: false,
  }).lines.map(stripAnsi).join('\n')

  it('paints a finished run folded and the same run flat while it is still running', () => {
    // Both renderings are driven from one block array; only the status differs.
    expect(finished.blocks).toBe(running.blocks)
    expect(at(finished)).toContain('▸ Worked')
    expect(at(running)).not.toContain('▸ Worked')
  })

  it('does not reuse the other status\'s rows when the status flips', () => {
    // The first status primes the cache for this exact block array.
    const settledFirst = at(finished)
    const runningAfter = at(running)
    expect(runningAfter).not.toContain('▸ Worked')

    const runningFirst = at(running)
    const settledAfter = at(finished)
    expect(settledAfter).toBe(settledFirst)
    expect(runningFirst).not.toBe(settledFirst)
  })
})

describe('trailing streaming frames reuse the stable prefix', () => {
  const options = { width: 80, height: 32, model: 'm', input: '', inputCursor: 0, colors: false } as const
  const comparable = (state: TranscriptState) => {
    const frame = renderView(state, options)
    return { lines: frame.lines, transcript: frame.transcript, stickyHeaders: frame.stickyHeaders }
  }
  const verify = (states: readonly TranscriptState[]) => {
    // Prime and collect an incremental sequence first, then force a full
    // render of every state with fresh block objects so no prefix cache can
    // satisfy any of those comparisons.
    const incremental = states.map(state => comparable(state))
    states.forEach((state, index) => {
      const fresh = comparable({ ...state, blocks: state.blocks.map(block => ({ ...block })) })
      expect(incremental[index]).toEqual(fresh)
    })
  }
  const verifyWithEvents = (states: readonly TranscriptState[]): string[] => {
    const events: string[] = []
    const cache = createTranscriptRenderCache(event => events.push(event))
    const incremental = states.map(state => {
      const frame = renderView(state, { ...options, renderCache: cache })
      return { lines: frame.lines, transcript: frame.transcript, stickyHeaders: frame.stickyHeaders }
    })
    states.forEach((state, index) => {
      const fresh = comparable({ ...state, blocks: state.blocks.map(block => ({ ...block })) })
      expect(incremental[index]).toEqual(fresh)
    })
    return events
  }

  it('keeps reasoning and text appends identical to a full render', () => {
    const base = transcript()
    const streaming: TranscriptState[] = []
    const withUser: TranscriptState = { ...base, status: 'running', turn: 2, blocks: [...base.blocks, { kind: 'user', text: 'next' } as unknown as TranscriptState['blocks'][number]] }
    for (let index = 1; index <= 8; index += 1) {
      const live = { kind: 'assistant', turn: 2, step: 1, text: 'stream '.repeat(index), reasoning: index > 2 ? 'thinking '.repeat(index) : '', streaming: true } as unknown as TranscriptState['blocks'][number]
      streaming.push({ ...withUser, blocks: [...withUser.blocks, live] })
    }
    streaming.push(withUser)
    verify(streaming)
  })

  it('keeps appended live blocks and updated tools identical to a full render', () => {
    const base = transcript()
    const running: TranscriptState = { ...base, status: 'running', turn: 2 }
    const appends: TranscriptState[] = []
    for (let index = 0; index < 6; index += 1) {
      const live = { kind: 'assistant', turn: 2, step: 1, text: `frame ${index}`, reasoning: '', streaming: true } as unknown as TranscriptState['blocks'][number]
      appends.push({ ...running, blocks: [...running.blocks, live] })
    }
    verify(appends)
    const withUser: TranscriptState = { ...running, blocks: [...running.blocks, { kind: 'user', text: 'run a command' } as unknown as TranscriptState['blocks'][number]] }
    const tools: TranscriptState[] = []
    for (let index = 0; index < 5; index += 1) {
      const tool = {
        kind: 'tool', turn: 2, callId: 'live-tool', name: 'bash', args: '{"command":"echo hi"}',
        status: index >= 4 ? 'ok' : 'running', output: `line ${index}\n`, partial: index < 4,
      } as unknown as TranscriptState['blocks'][number]
      tools.push({ ...withUser, blocks: [...withUser.blocks, tool] })
    }
    verify(tools)
  })

  it('falls back when a trailing delta joins an earlier process run', () => {
    const events = [
      ev('turn/start', { turn: 1 }, 1),
      ev('user/message', { source: { kind: 'user' }, content: [{ type: 'text', text: 'question' }] }, 2),
      ev('assistant/message', { turn: 1, step: 1, message: { role: 'assistant', content: [{ type: 'text', text: 'FIRST' }] } }, 3),
      ev('tool/call', { turn: 1, step: 1, callId: 'c1', name: 'read', arguments: '{"path":"a"}' }, 4),
      ev('tool/result', { turn: 1, step: 1, message: { role: 'tool', toolCallId: 'c1', content: [{ type: 'text', text: 'x' }] } }, 5),
    ] as unknown as SessionEvent[]
    let state = initialTranscript()
    for (const event of events) state = applyEvent(state, event)
    state = { ...state, status: 'running', turn: 1 }
    const states: TranscriptState[] = [state]
    let streamed = state
    for (const text of ['SECOND', 'SECOND MORE']) {
      streamed = applyStreamChunk(streamed, { turn: 1, step: 2, chunk: { type: 'text-delta', text } } as Parameters<typeof applyStreamChunk>[1])
      states.push({ ...streamed, status: 'running' })
    }
    verify(states)
  })

  it('falls back when a PTC subcall is removed from the trailing suffix', () => {
    const base: TranscriptState = {
      ...initialTranscript(), status: 'running', turn: 1,
      blocks: [
        { kind: 'user', text: 'run' },
        { kind: 'tool', callId: 'p', name: 'run_code', args: '{}', status: 'ok', output: 'x', turn: 1 },
        { kind: 'notice', text: 'note' },
        { kind: 'tool', callId: 'child', parentCallId: 'p', name: 'read', args: '{}', status: 'ok', output: 'y', turn: 1 },
      ] as unknown as TranscriptState['blocks'],
    }
    verify([base, { ...base, blocks: base.blocks.slice(0, 3) }])
  })

  it('falls back when a later turn appends a process block to an ended turn', () => {
    const base: TranscriptState = {
      ...initialTranscript(), status: 'running', turn: 2, turnSpans: { 1: { start: 0, end: 12_000 } },
      blocks: [
        { kind: 'user', text: 'go' },
        { kind: 'tool', callId: 't1', name: 'read', args: '{}', status: 'ok', output: 'x', turn: 1 },
        { kind: 'assistant', turn: 1, step: 2, text: 'done', reasoning: '' },
        { kind: 'notice', text: 'note' },
      ] as unknown as TranscriptState['blocks'],
    }
    verify([
      base,
      { ...base, blocks: [...base.blocks, { kind: 'tool', callId: 't2', name: 'read', args: '{}', status: 'ok', output: 'y', turn: 1 } as unknown as TranscriptState['blocks'][number]] },
    ])
  })

  it('keeps an old turn PTC subcall from disabling later streaming reuse', () => {
    const base: TranscriptState = {
      ...initialTranscript(), status: 'running', turn: 2, turnSpans: { 1: { start: 0, end: 1_000 } },
      blocks: [
        { kind: 'user', text: 'first' },
        { kind: 'tool', callId: 'p', name: 'run_code', args: '{}', status: 'ok', output: 'parent', turn: 1 },
        { kind: 'tool', callId: 'child', parentCallId: 'p', name: 'read', args: '{}', status: 'ok', output: 'child', turn: 1 },
        { kind: 'assistant', turn: 1, step: 2, text: 'answer', reasoning: '' },
        { kind: 'user', text: 'second' },
      ] as unknown as TranscriptState['blocks'],
    }
    const states: TranscriptState[] = []
    for (let index = 1; index <= 4; index += 1) {
      const live = { kind: 'assistant', turn: 2, step: 1, text: 'stream '.repeat(index), reasoning: '', streaming: true } as unknown as TranscriptState['blocks'][number]
      states.push({ ...base, blocks: [...base.blocks, live] })
    }
    expect(verifyWithEvents(states)).toEqual(['full', 'resume', 'resume', 'resume'])
  })

  it('reuses a trailing PTC group when its parent and subcalls share the suffix', () => {
    const base: TranscriptState = {
      ...initialTranscript(), status: 'running', turn: 1,
      blocks: [
        { kind: 'user', text: 'run' },
        { kind: 'tool', callId: 'p', name: 'run_code', args: '{}', status: 'running', output: '', partial: true, turn: 1 },
      ] as unknown as TranscriptState['blocks'],
    }
    const child = (callId: string, status: 'ok' | 'error', output: string) => ({ kind: 'tool', callId, parentCallId: 'p', name: 'read', args: '{}', status, output, turn: 1 }) as unknown as TranscriptState['blocks'][number]
    const withOne: TranscriptState = { ...base, blocks: [...base.blocks, child('child1', 'ok', 'one')] }
    const withTwo: TranscriptState = { ...withOne, blocks: [...withOne.blocks, child('child2', 'error', 'boom')] }
    expect(verifyWithEvents([base, withOne, withTwo])).toEqual(['full', 'resume', 'resume'])
  })

  it('falls back when a trailing PTC subcall changes a parent in the prefix', () => {
    const base: TranscriptState = {
      ...initialTranscript(), status: 'running', turn: 1,
      blocks: [
        { kind: 'user', text: 'run' },
        { kind: 'tool', callId: 'p', name: 'run_code', args: '{}', status: 'running', output: '', partial: true, turn: 1 },
        { kind: 'notice', text: 'note' },
      ] as unknown as TranscriptState['blocks'],
    }
    expect(verifyWithEvents([
      base,
      { ...base, blocks: [...base.blocks, { kind: 'tool', callId: 'child', parentCallId: 'p', name: 'read', args: '{}', status: 'ok', output: 'child', turn: 1 } as unknown as TranscriptState['blocks'][number]] },
    ])).toEqual(['full', 'full'])
  })

  it('isolates trailing caches per render cache instance and clears them safely', () => {
    const base: TranscriptState = {
      ...initialTranscript(), status: 'running', turn: 1,
      blocks: [
        { kind: 'user', text: 'go' },
        { kind: 'assistant', turn: 1, step: 1, text: 'old', reasoning: '' },
      ] as unknown as TranscriptState['blocks'],
    }
    const live = (text: string) => ({ kind: 'assistant', turn: 1, step: 1, text, reasoning: '', streaming: true }) as unknown as TranscriptState['blocks'][number]
    const a1: TranscriptState = { ...base, blocks: [...base.blocks, live('stream 1')] }
    const a2: TranscriptState = { ...base, blocks: [...base.blocks, live('stream 1 2')] }
    const a3: TranscriptState = { ...base, blocks: [...base.blocks, live('stream 1 2 3')] }
    const b1: TranscriptState = {
      ...initialTranscript(), status: 'running', turn: 1,
      blocks: [
        { kind: 'user', text: 'other' },
        { kind: 'assistant', turn: 1, step: 1, text: 'b', reasoning: '', streaming: true },
      ] as unknown as TranscriptState['blocks'],
    }
    const eventsA: string[] = []
    const eventsB: string[] = []
    const cacheA = createTranscriptRenderCache(event => eventsA.push(event))
    const cacheB = createTranscriptRenderCache(event => eventsB.push(event))
    const frameWith = (state: TranscriptState, cache: ReturnType<typeof createTranscriptRenderCache>) => {
      const frame = renderView(state, { ...options, renderCache: cache })
      return { lines: frame.lines, transcript: frame.transcript, stickyHeaders: frame.stickyHeaders }
    }
    const fresh = (state: TranscriptState) => comparable({ ...state, blocks: state.blocks.map(block => ({ ...block })) })
    expect(frameWith(a1, cacheA)).toEqual(fresh(a1))
    expect(frameWith(b1, cacheB)).toEqual(fresh(b1))
    expect(frameWith(a2, cacheA)).toEqual(fresh(a2))
    cacheA.clear()
    expect(frameWith(a3, cacheA)).toEqual(fresh(a3))
    expect(eventsA).toEqual(['full', 'resume', 'full'])
    expect(eventsB).toEqual(['full'])
  })

  it('does not reuse an ended turn when another run of that turn appears', () => {
    const base: TranscriptState = {
      ...initialTranscript(), status: 'idle', turn: 1, turnSpans: { 1: { start: 0, end: 12_000 } },
      blocks: [
        { kind: 'user', text: 'go' },
        { kind: 'tool', callId: 't1', name: 'read', args: '{}', status: 'ok', output: 'x', turn: 1 },
        { kind: 'assistant', turn: 1, step: 2, text: 'done', reasoning: '' },
        { kind: 'notice', text: 'note' },
      ] as unknown as TranscriptState['blocks'],
    }
    verify([
      base,
      { ...base, blocks: [...base.blocks, { kind: 'tool', callId: 't2', name: 'read', args: '{}', status: 'ok', output: 'y', turn: 1 } as unknown as TranscriptState['blocks'][number]] },
    ])
  })
})

describe('the render cache and a turn that finished while the blocks stayed', () => {
  // A run's header says how long its turn took, and that number lives in
  // `turnSpans` — outside the block array the cache is keyed on. Settling a
  // turn replaces that object without touching a single block, so a cache that
  // did not compare it would keep rendering the old duration over the same
  // blocks forever.
  const settled = (turnSpans: TranscriptState['turnSpans']): TranscriptState => ({
    ...initialTranscript(), turn: 1, status: 'idle',
    blocks: [
      { kind: 'user', text: 'go' },
      { kind: 'tool', callId: ToolCallId('c1'), name: 'read', args: '{"path":"a"}', status: 'ok', output: 'x', turn: 1 },
      { kind: 'tool', callId: ToolCallId('c2'), name: 'read', args: '{"path":"b"}', status: 'ok', output: 'x', turn: 1 },
      { kind: 'assistant', turn: 1, step: 2, text: 'All done.', reasoning: '', streaming: false },
    ],
    turnSpans,
  })
  const screen = (state: TranscriptState): string => renderView(state, {
    width: 74, height: 40, model: 'm', input: '', inputCursor: 0, colors: false,
  }).lines.map(stripAnsi).join('\n')

  it('redraws the elapsed time when only the turn span changes', () => {
    const running = settled({ 1: { start: 0 } })
    expect(screen(running)).not.toContain('Worked for')

    // The turn ended: the same block array, a new span object.
    const done = { ...running, turnSpans: { 1: { start: 0, end: 125_000 } } }
    expect(done.blocks).toBe(running.blocks)
    expect(screen(done)).toContain('Worked for 2m 5s')
  })

  it('redraws when the duration itself changes', () => {
    // A span rewritten with a different end — a resumed or re-replayed turn.
    const first = settled({ 1: { start: 0, end: 60_000 } })
    expect(screen(first)).toContain('Worked for 1m 0s')

    const second = { ...first, turnSpans: { 1: { start: 0, end: 600_000 } } }
    expect(screen(second)).toContain('Worked for 10m 0s')
  })

  it('animates a running tool row without busting the transcript body cache', () => {
    const events: string[] = []
    const cache = createTranscriptRenderCache(event => events.push(event))
    const running: TranscriptState = {
      ...initialTranscript(),
      turn: 1,
      status: 'running',
      blocks: [
        { kind: 'user', text: 'run' },
        { kind: 'tool', callId: ToolCallId('c1'), name: 'bash', args: '{"command":"sleep 5"}', status: 'running', output: 'working', turn: 1 },
      ],
    }
    const frame0 = renderView(running, {
      width: 80, height: 24, model: 'm', input: '', inputCursor: 0, colors: true, spinnerFrame: 0, renderCache: cache,
    })
    const frame1 = renderView(running, {
      width: 80, height: 24, model: 'm', input: '', inputCursor: 0, colors: true, spinnerFrame: 1, renderCache: cache,
    })
    expect(events).toEqual(['full', 'hit'])
    expect(frame0.lines.map(stripAnsi).join('\n')).toContain('⠋')
    expect(frame1.lines.map(stripAnsi).join('\n')).toContain('⠙')
  })
})
