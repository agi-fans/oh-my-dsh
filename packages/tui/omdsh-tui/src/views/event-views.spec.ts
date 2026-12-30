/**
 * Transcript state-machine contract tests: each test feeds a scripted
 * session-log event sequence and asserts the externally observable
 * transcript state and rendered frame — what a terminal shows.
 */
import { describe, expect, it } from 'vitest'
import { ToolCallId } from '@deepseek-ai/dsh-llm'
import { applyEvent, applyStreamChunk, blockLines, initialTranscript, processGroups, renderInspectBanner, renderQueuedSubmissions, renderSubagents, renderTodos, renderTurnError, renderView, replayEvents, windowTranscript } from './event-views.ts'
import type { SessionEvent } from '@deepseek-ai/dsh-session'
import { createTheme, SPINNER, SYMBOL } from '../chrome/theme.ts'
import { stripAnsi, visibleWidth } from '../chrome/width.ts'
import type { TranscriptState } from './transcript-types.ts'
import { tuiSettingItems } from './settings-list.ts'

/** Fixture builder: a session event with a sequence number. */
function ev(type: string, data: unknown, seq: number): SessionEvent {
  return { type, seq, time: seq, data } as unknown as SessionEvent
}

const view = (state: TranscriptState, input = '') =>
  renderView(state, {
    width: 60,
    height: 24,
    model: 'deepseek-v4-flash',
    input,
    inputCursor: input.length,
    colors: false,
  })

/**
 * The composer's top border.
 *
 * An idle composer carries its `🐳` label, which is exactly how production tells
 * a composer apart from the welcome card above it and from a full-height overlay
 * that replaces it. A running turn puts the activity in the same border and drops
 * the label, so {@link activityStart} finds that case instead.
 */
const composerStart = (lines: readonly string[]): number => lines.findLastIndex(line => line.includes('🐳'))
const activityStart = (lines: readonly string[]): number => lines.findLastIndex(line => line.includes('Deep Driving'))
const composerRows = (lines: readonly string[], start: number): number => {
  if (start < 0) return 0
  // The composer is ruled above and below with no side borders, so its last row
  // is a plain rule rather than a rounded corner.
  const end = lines.slice(start + 1).findIndex(line => /^─+$/u.test(stripAnsi(line)))
  return end === -1 ? 0 : end + 2
}

describe('applyEvent', () => {
  it('replays repeated call ids, unfinished calls and late results like the live event fold', () => {
    const events: SessionEvent[] = []
    const push = (type: string, data: unknown) => events.push(ev(type, data, events.length + 1))
    for (let turn = 1; turn <= 100; turn++) {
      push('turn/start', { turn })
      push('user/message', { source: { kind: 'user' }, content: [{ type: 'text', text: `question ${turn}` }] })
      const callId = `call-${turn % 7}`
      push('tool/call', { turn, step: 1, callId, name: 'bash', arguments: { command: 'true' } })
      if (turn % 3 !== 0) push('tool/result', { message: { toolCallId: callId, content: [{ type: 'text', text: `result ${turn}` }] } })
      push('assistant/message', { turn, step: 1, message: { content: [{ type: 'text', text: `answer ${turn}` }] }, stream: [] })
      push('turn/end', { turn, reason: { kind: 'completed' } })
      if (turn % 5 === 0) push('tool/result', { message: { toolCallId: callId, content: [{ type: 'text', text: `late ${turn}` }] } })
    }
    const replayed = replayEvents(events)
    expect(replayed).toEqual(events.reduce((state, event) => applyEvent(state, event), initialTranscript()))
    Object.freeze(replayed.turnSpans)
    Object.freeze(replayed.blocks)
    const continued = applyEvent(replayed, ev('turn/start', { turn: 101 }, events.length + 1))
    expect(continued.turnSpans?.[101]?.start).toBe(events.length + 1)
    expect(replayed.turnSpans?.[101]).toBeUndefined()
    expect(replayEvents(events)).toEqual(replayed)
  })

  it('explains remembered rejections on live and replayed transcripts without adding grant chatter', () => {
    const allowed = { ...ev('plugin:omdsh/approval-rule-matched', { id: 'allow', scope: 'session', decision: 'allow' }, 0), ignorable: true as const }
    const rejected = { ...ev('plugin:omdsh/approval-rule-matched', { id: 'reject', scope: 'workspace', decision: 'reject' }, 1), ignorable: true as const }
    expect(applyEvent(initialTranscript(), allowed).blocks).toEqual([])
    const live = applyEvent(applyEvent(initialTranscript(), allowed), rejected)
    expect(live.blocks).toEqual([{ kind: 'notice', level: 'error', text: 'Rejected by an approval rule. Use /permission → Approval rules to revoke it.' }])
    expect(replayEvents([allowed, rejected]).blocks).toEqual(live.blocks)
  })
  it('skips relay frames for both the legacy and the new agent-message source kinds', () => {
    for (const kind of ['subagent-report', 'agent-message'] as const) {
      const state = applyEvent(
        initialTranscript(),
        ev('user/message', {
          source: { kind, form: 'relay', senderSessionId: 'session-child-1' },
          content: [{ type: 'text', text: 'background report from a subagent' }],
          role: 'user',
          id: 'message-1',
        }, 1),
      )
      expect(state.blocks, kind).toEqual([])
    }
  })

  it('renders late question replies identically live and after replay', () => {
    const reply = ev('user/message', {
      source: { kind: 'user-question-reply', callId: 'ask-1', outcome: 'answered' },
      content: [{ type: 'text', text: JSON.stringify({
        questions: [{ id: 'scope', question: 'Which scope?' }, { id: 'extra', question: 'Anything else?' }],
        answers: [{ id: 'scope', selected: ['Project'], custom: '中文备注' }, { id: 'extra', selected: [] }],
      }) }],
    }, 1)
    const state = applyEvent(initialTranscript(), reply)
    expect(state.blocks).toEqual([{ kind: 'user', text: 'Answer to pending question\n\nWhich scope?\nProject, 中文备注\n\nAnything else?\nSkipped' }])
    expect(replayEvents([reply]).blocks).toEqual(state.blocks)
    expect(view(state).lines.join('\n')).toContain('中文备注')
  })

  it('preserves malformed late answer text instead of dropping the user reply', () => {
    const state = applyEvent(initialTranscript(), ev('user/message', {
      source: { kind: 'user-question-reply', callId: 'ask-1', outcome: 'answered' },
      content: [{ type: 'text', text: 'unreadable reply' }],
    }, 1))
    expect(state.blocks).toEqual([{ kind: 'user', text: 'unreadable reply' }])
  })

  it('replays a complete log with the same state as immutable live folding', () => {
    const settled = [
      ev('turn/start', { turn: 1 }, 1),
      ev('user/message', { source: { kind: 'user' }, content: [{ type: 'text', text: 'hello' }] }, 2),
      ev('assistant/message', {
        turn: 1,
        step: 1,
        message: { content: [{ type: 'reasoning', text: 'thinking' }, { type: 'text', text: 'answer' }] },
        stream: [],
      }, 5),
      ev('tool/call', { callId: 'call-1', name: 'bash', arguments: '{"command":"true"}' }, 7),
      ev('tool/result', {
        message: { role: 'tool', toolCallId: 'call-1', content: [{ type: 'text', text: 'done' }] },
      }, 8),
      ev('todo/write', {
        todos: [{ content: 'verify replay', status: 'in_progress' }],
      }, 9),
      ev('agent/inbox/spliced', {
        target: 'next-turn',
        start: 0,
        inserted: [{ id: 'queued', source: { kind: 'user' }, content: [{ type: 'text', text: 'next' }] }],
      }, 10),
      ev('turn/end', { turn: 1, reason: { kind: 'completed' } }, 11),
    ]
    // Live folding mirrors the bridge: durable events through applyEvent, with
    // the transient assistant/attempt stream deltas injected right before the
    // settlement event that overwrites them.
    let live = initialTranscript()
    live = applyEvent(live, settled[0]!)
    live = applyEvent(live, settled[1]!)
    live = applyStreamChunk(live, { turn: 1, step: 1, chunk: { type: 'reasoning-delta', index: 0, text: 'thinking' } })
    live = applyStreamChunk(live, { turn: 1, step: 1, chunk: { type: 'text-delta', index: 0, text: 'draft' } })
    live = applyEvent(live, settled[2]!)
    live = applyStreamChunk(live, {
      turn: 1, step: 1,
      chunk: { type: 'tool-call-delta', index: 1, id: ToolCallId('call-1'), name: 'bash', argumentsDelta: '{"command":' },
    })
    live = applyEvent(live, settled[3]!)
    live = applyEvent(live, settled[4]!)
    live = applyEvent(live, settled[5]!)
    live = applyEvent(live, settled[6]!)
    live = applyEvent(live, settled[7]!)

    expect(replayEvents(settled)).toEqual(live)
    expect(live.blocks).toEqual([
      { kind: 'user', text: 'hello' },
      { kind: 'assistant', turn: 1, step: 1, text: 'answer', reasoning: 'thinking', streaming: false },
      { kind: 'tool', callId: 'call-1', name: 'bash', args: '{"command":"true"}', status: 'ok', output: 'done', turn: 1, startedAt: 7 },
    ])
  })

  it('renders compact as a visible activity with an editable composer until the command settles', () => {
    let state = initialTranscript()
    state = applyEvent(state, ev('command/run', {
      commandId: 'cmd-compact-1',
      name: 'compact',
      source: { kind: 'user' },
    }, 1))

    expect(state.status).toBe('compacting')
    const active = view(state)
    expect(active.lines.join('\n')).toContain('Compacting')
    expect(active.cursorVisible).toBe(true)

    state = applyEvent(state, ev('command/done', {
      commandId: 'cmd-compact-1',
      kind: 'success',
    }, 2))
    expect(state.status).toBe('idle')
  })

  it('surfaces automatic compaction as activity plus one condensation notice', () => {
    let state = initialTranscript()
    state = applyEvent(state, ev('turn/start', { turn: 1 }, 1))
    expect(state.status).toBe('running')
    state = applyEvent(state, ev('compaction/start', { compactionId: 'compact-1', turn: 1 }, 2))
    expect(state.status).toBe('compacting')
    expect(view(state).lines.join('\n')).toContain('Compacting')

    state = applyEvent(state, ev('compaction/summary', {
      compactionId: 'compact-1',
      summary: [{ type: 'text', text: 'summary' }],
      shadowedRange: { start: 1, end: 9 },
      shadowedSeqs: [1, 2, 3],
      shadowedTokenCount: 12_400,
      provider: 'deepseek-official',
      model: 'deepseek-v4-flash',
    }, 3))
    expect(state.status).toBe('compacting')

    state = applyEvent(state, ev('compaction/end', { compactionId: 'compact-1', turn: 1 }, 4))
    // Automatic compaction runs inside an open turn: the agent keeps working.
    expect(state.status).toBe('running')
    expect(state.blocks.at(-1)).toMatchObject({
      kind: 'notice',
      level: 'info',
      text: 'Context compacted · 3 events · 12.4K tokens condensed',
    })

    state = applyEvent(state, ev('turn/end', { turn: 1, reason: { kind: 'completed' } }, 5))
    expect(state.status).toBe('idle')
  })

  it('reconstructs the same compaction state when replaying the durable log', () => {
    const events = [
      ev('turn/start', { turn: 1 }, 1),
      ev('compaction/start', { compactionId: 'compact-1', turn: 1 }, 2),
      ev('compaction/summary', {
        compactionId: 'compact-1',
        summary: [{ type: 'text', text: 'summary' }],
        shadowedRange: { start: 1, end: 9 },
        shadowedSeqs: [1, 2, 3],
        shadowedTokenCount: 12_400,
        provider: 'deepseek-official',
        model: 'deepseek-v4-flash',
      }, 3),
      ev('compaction/end', { compactionId: 'compact-1', turn: 1 }, 4),
    ]
    const live = events.reduce((state, event) => applyEvent(state, event), initialTranscript())
    const replayed = replayEvents(events)
    expect(replayed.status).toBe(live.status)
    expect(replayed.compaction).toBeUndefined()
    expect(replayed.blocks).toEqual(live.blocks)
    expect(replayed.blocks.at(-1)).toMatchObject({
      kind: 'notice',
      text: 'Context compacted · 3 events · 12.4K tokens condensed',
    })
  })

  it('reports a model-free trim when compaction skips the summary', () => {
    let state = initialTranscript()
    state = applyEvent(state, ev('compaction/prune', {
      shadowedRange: { start: 4, end: 5 },
      shadowedSeqs: [4, 5],
      shadowedTokenCount: 4_100,
    }, 1))
    expect(state.status).toBe('idle')
    expect(state.blocks.at(-1)).toMatchObject({
      kind: 'notice',
      text: 'Context trimmed · 2 results · 4.1K tokens condensed',
    })

    // A summarizing cycle that follows the prune supersedes its notice.
    state = applyEvent(state, ev('compaction/start', { compactionId: 'compact-2', turn: 2 }, 2))
    state = applyEvent(state, ev('compaction/summary', {
      compactionId: 'compact-2',
      summary: [{ type: 'text', text: 'summary' }],
      shadowedRange: { start: 1, end: 9 },
      shadowedSeqs: [1, 2, 3, 4, 5],
      shadowedTokenCount: 20_000,
      provider: 'deepseek-official',
      model: 'deepseek-v4-flash',
    }, 3))
    state = applyEvent(state, ev('compaction/end', { compactionId: 'compact-2', turn: 2 }, 4))
    const notices = state.blocks.filter(block => block.kind === 'notice' && block.text.startsWith('Context'))
    expect(notices).toHaveLength(1)
    expect(notices[0]?.text).toContain('5 events')
  })

  it('reports a failed compaction and keeps the manual command status until it settles', () => {
    let state = initialTranscript()
    state = applyEvent(state, ev('command/run', { commandId: 'cmd-1', name: 'compact', source: { kind: 'user' } }, 1))
    state = applyEvent(state, ev('compaction/start', { compactionId: 'compact-3', sourceCommandId: 'cmd-1', turn: null }, 2))
    state = applyEvent(state, ev('compaction/end', {
      compactionId: 'compact-3',
      sourceCommandId: 'cmd-1',
      turn: null,
      error: 'summarizer unavailable',
    }, 3))
    expect(state.status).toBe('compacting')
    expect(state.blocks.at(-1)).toMatchObject({
      kind: 'notice',
      level: 'error',
      text: 'Context compaction failed: summarizer unavailable',
    })
    state = applyEvent(state, ev('command/done', { commandId: 'cmd-1', kind: 'error' }, 4))
    expect(state.status).toBe('idle')
  })

  it('projects queued agent follow-ups above the composer until they are claimed', () => {
    let state = initialTranscript()
    state = applyEvent(state, ev('turn/start', { turn: 1 }, 1))
    state = applyEvent(state, ev('agent/inbox/spliced', {
      target: 'next-turn',
      start: 0,
      inserted: [
        { id: 'message-1', source: { kind: 'user' }, content: [{ type: 'text', text: 'first follow-up' }] },
        { id: 'message-2', source: { kind: 'user' }, content: [{ type: 'text', text: 'second follow-up' }] },
      ],
    }, 2))

    const queued = view(state)
    expect(queued.lines.join('\n')).toContain('Queue · 2')
    expect(queued.lines.join('\n')).toContain('│ 1  first follow-up')
    expect(queued.lines.join('\n')).toContain('│ 2  second follow-up')

    state = applyEvent(state, ev('agent/inbox/spliced', {
      target: 'next-turn',
      start: 0,
      removedCount: 1,
      inserted: [],
    }, 3))
    const claimed = view(state)
    expect(claimed.lines.join('\n')).toContain('Queue · next turn · second follow-up')
    expect(claimed.lines.join('\n')).not.toContain('first follow-up')
  })

  it('renders a user prompt and streamed assistant text', () => {
    let state = initialTranscript()
    state = applyEvent(state, ev('turn/start', { turn: 1 }, 1))
    state = applyEvent(state, ev('user/message', { source: { kind: 'user' }, content: [{ type: 'text', text: 'hi' }] }, 2))
    state = applyStreamChunk(state, { turn: 1, step: 1, chunk: { type: 'text-delta', index: 0, text: 'Hel' } })
    state = applyStreamChunk(state, { turn: 1, step: 1, chunk: { type: 'text-delta', index: 0, text: 'lo' } })
    expect(state.status).toBe('running')
    expect(state.blocks).toEqual([
      { kind: 'user', text: 'hi' },
      { kind: 'assistant', turn: 1, step: 1, text: 'Hello', reasoning: '', streaming: true },
    ])
    const frame = view(state)
    expect(frame.lines.some((line) => line.includes('hi'))).toBe(true)
    expect(frame.lines.some((line) => line.includes('Hello'))).toBe(true)
    expect(frame.lines.some((line) => line.includes('Deep Driving'))).toBe(true)
    // The composer is ruled above and below; it draws no corners.
    expect(frame.lines.some((line) => /^─+ ⠋/u.test(stripAnsi(line)))).toBe(true)
  })

  it('settles the streaming block on assistant/message', () => {
    let state = initialTranscript()
    state = applyStreamChunk(state, { turn: 1, step: 1, chunk: { type: 'text-delta', index: 0, text: 'partial' } })
    state = applyEvent(state, ev('assistant/message', { turn: 1, step: 1, message: { content: [{ type: 'text', text: 'final' }] }, stream: [] }, 2))
    expect(state.blocks).toEqual([
      { kind: 'assistant', turn: 1, step: 1, text: 'final', reasoning: '', streaming: false },
    ])
  })

  it('settles an unterminated stream on turn/end', () => {
    let state = initialTranscript()
    state = applyStreamChunk(state, { turn: 1, step: 1, chunk: { type: 'text-delta', index: 0, text: 'x' } })
    state = applyEvent(state, ev('turn/end', { turn: 1, reason: { kind: 'aborted' } }, 2))
    const block = state.blocks[0]
    expect(block?.kind === 'assistant' && block.streaming).toBe(false)
    expect(state.status).toBe('idle')
  })

  it('marks a cancelled turn\'s delivered prefix instead of adding a bare notice', () => {
    let state = initialTranscript()
    state = applyStreamChunk(state, { turn: 1, step: 1, chunk: { type: 'text-delta', index: 0, text: 'partial' } })
    state = applyEvent(state, ev('assistant/message', {
      turn: 1,
      step: 1,
      message: { content: [{ type: 'text', text: 'partial' }] },
      stream: [],
      interrupted: true,
    }, 2))
    state = applyEvent(state, ev('turn/end', { turn: 1, reason: { kind: 'aborted' } }, 3))
    expect(state.blocks).toEqual([
      { kind: 'assistant', turn: 1, step: 1, text: 'partial', reasoning: '', streaming: false, interrupted: true },
    ])
    const text = blockLines(state.blocks[0]!, createTheme(false), 60).map(stripAnsi).join('\n')
    expect(text).toContain('partial')
    expect(text).toContain('· interrupted')
  })

  it('keeps the bare interrupted notice when an aborted turn delivered nothing', () => {
    let state = initialTranscript()
    state = applyEvent(state, ev('turn/start', { turn: 1 }, 1))
    state = applyEvent(state, ev('turn/end', { turn: 1, reason: { kind: 'aborted' } }, 2))
    expect(state.blocks).toEqual([{ kind: 'notice', level: 'info', text: 'interrupted' }])
  })

  it('settles max-token truncation without leaving an unexecuted tool preview', () => {
    const settled = [
      ev('turn/start', { turn: 1 }, 1),
      ev('assistant/message', {
        turn: 1,
        step: 1,
        message: { content: [{ type: 'text', text: 'I will update it.' }] },
        stream: [],
      }, 4),
      ev('turn/end', { turn: 1, reason: { kind: 'max-tokens' } }, 5),
    ]
    let live = initialTranscript()
    live = applyEvent(live, settled[0]!)
    live = applyStreamChunk(live, { turn: 1, step: 1, chunk: { type: 'text-delta', index: 0, text: 'I will update it.' } })
    live = applyStreamChunk(live, {
      turn: 1, step: 1,
      chunk: { type: 'tool-call-delta', index: 1, id: ToolCallId('call-1'), name: 'write', argumentsDelta: '{"path":"large.ts","content":"partial' },
    })
    live = applyEvent(live, settled[1]!)
    live = applyEvent(live, settled[2]!)

    expect(live.status).toBe('idle')
    expect(live.blocks).toEqual([
      { kind: 'assistant', turn: 1, step: 1, text: 'I will update it.', reasoning: '', streaming: false },
      {
        kind: 'notice',
        level: 'warning',
        text: 'Output token limit reached. A partial tool call was not executed because its arguments may be incomplete. Send “continue” to resume.',
      },
    ])
    // The transient tool delta is visible only to the live fold; a pure
    // durable replay emits the generic notice. Replay still matches the
    // durable-only fold of the same log.
    expect(replayEvents(settled)).toEqual(settled.reduce((state, event) => applyEvent(state, event), initialTranscript()))
  })

  it('does not keep an empty assistant block after a tool-only max-token truncation', () => {
    const settled = [
      ev('turn/start', { turn: 1 }, 1),
      ev('assistant/message', { turn: 1, step: 1, message: { content: [] }, stream: [] }, 3),
      ev('turn/end', { turn: 1, reason: { kind: 'max-tokens' } }, 4),
    ]
    let live = initialTranscript()
    live = applyEvent(live, settled[0]!)
    live = applyStreamChunk(live, {
      turn: 1, step: 1,
      chunk: { type: 'tool-call-delta', index: 0, id: ToolCallId('call-1'), name: 'bash', argumentsDelta: '{"command":"partial' },
    })
    live = applyEvent(live, settled[1]!)
    live = applyEvent(live, settled[2]!)

    expect(live.blocks).toEqual([{
      kind: 'notice',
      level: 'warning',
      text: 'Output token limit reached. A partial tool call was not executed because its arguments may be incomplete. Send “continue” to resume.',
    }])
    expect(replayEvents(settled)).toEqual(settled.reduce((state, event) => applyEvent(state, event), initialTranscript()))
  })

  it.each([
    {
      label: 'cancelled',
      reason: { kind: 'aborted', reason: { kind: 'user' } },
      notice: { kind: 'notice', level: 'info', text: 'interrupted' },
    },
    {
      label: 'crash-repaired',
      reason: { kind: 'interrupted' },
      notice: {
        kind: 'notice',
        level: 'warning',
        text: 'Session was interrupted before completion. A partial tool call was not executed.',
      },
    },
  ])('removes an unexecuted tool preview when a turn is $label', ({ reason, notice }) => {
    const settled = [
      ev('turn/start', { turn: 1 }, 1),
      ev('turn/end', { turn: 1, reason }, 3),
    ]
    let live = initialTranscript()
    live = applyEvent(live, settled[0]!)
    live = applyStreamChunk(live, {
      turn: 1, step: 1,
      chunk: { type: 'tool-call-delta', index: 0, id: ToolCallId('call-1'), name: 'bash', argumentsDelta: '{"command":"partial' },
    })
    live = applyEvent(live, settled[1]!)

    expect(live.blocks).toEqual([notice])
    expect(replayEvents(settled)).toEqual(settled.reduce((state, event) => applyEvent(state, event), initialTranscript()))
  })

  it('settles a dispatched tool even when a later block makes it non-trailing', () => {
    const events = [
      ev('turn/start', { turn: 1 }, 1),
      ev('tool/call', { callId: 'call-1', name: 'bash', arguments: '{"command":"long task"}' }, 2),
      ev('assistant/message', {
        turn: 1,
        step: 2,
        message: { content: [{ type: 'text', text: 'The driver stopped.' }] },
        stream: [],
      }, 3),
      ev('turn/end', {
        turn: 1,
        reason: { kind: 'error', error: { code: 'INTERNAL', message: 'driver stopped' } },
      }, 4),
    ]
    const live = events.reduce((state, event) => applyEvent(state, event), initialTranscript())
    const tool = live.blocks.find((block): block is Extract<typeof block, { kind: 'tool' }> => block.kind === 'tool')

    expect(tool).toMatchObject({
      callId: 'call-1',
      status: 'error',
      output: 'No durable tool result was recorded before the turn ended. The tool\'s outcome is unknown.',
    })
    expect(live.blocks.some(block => block.kind === 'tool' && block.status === 'running')).toBe(false)
    expect(replayEvents(events)).toEqual(live)
  })

  it('preserves a trailing dispatched tool while settling its unknown outcome', () => {
    const events = [
      ev('turn/start', { turn: 1 }, 1),
      ev('tool/call', { callId: 'call-1', name: 'bash', arguments: '{"command":"long task"}' }, 2),
      ev('turn/end', {
        turn: 1,
        reason: { kind: 'error', error: { code: 'INTERNAL', message: 'driver stopped' } },
      }, 3),
    ]
    const live = events.reduce((state, event) => applyEvent(state, event), initialTranscript())

    expect(live.blocks[0]).toMatchObject({
      kind: 'tool',
      callId: 'call-1',
      status: 'error',
      output: 'No durable tool result was recorded before the turn ended. The tool\'s outcome is unknown.',
    })
    expect(replayEvents(events)).toEqual(live)
  })

  it('drops an undurable tool preview even when a malformed log says the turn completed', () => {
    const settled = [
      ev('turn/start', { turn: 1 }, 1),
      ev('turn/end', { turn: 1, reason: { kind: 'completed' } }, 3),
    ]
    let live = initialTranscript()
    live = applyEvent(live, settled[0]!)
    live = applyStreamChunk(live, {
      turn: 1, step: 1,
      chunk: { type: 'tool-call-delta', index: 0, id: ToolCallId('call-1'), name: 'bash', argumentsDelta: '{"command":"partial' },
    })
    live = applyEvent(live, settled[1]!)

    expect(live.blocks).toEqual([])
    expect(replayEvents(settled)).toEqual(live)
  })

  it('hides failed retry partials and keeps one terminal error after retries are exhausted', () => {
    let state = initialTranscript()
    state = applyEvent(state, ev('turn/start', { turn: 1 }, 1))
    state = applyStreamChunk(state, {
      turn: 1, step: 1, chunk: { type: 'text-delta', index: 0, text: 'partial-1' },
    })
    state = applyEvent(state, ev('llm/retry', {
      retryId: 'retry-1',
      turn: 1,
      step: 1,
      provider: 'mock',
      mode: 'normal',
      policyKey: 'normal',
      retry: 1,
      maxRetries: 2,
      delayMs: 10,
      failure: { message: 'busy one', code: 'SERVER' },
    }, 3))
    expect(state.blocks).toEqual([
      { kind: 'notice', level: 'info', text: 'retrying SERVER (1/2)', process: { turn: 1, source: 'retry-1:1' } },
    ])
    state = applyEvent(state, ev('llm/retry-started', {
      retryId: 'retry-1', turn: 1, step: 1, retry: 1,
    }, 4))
    state = applyStreamChunk(state, {
      turn: 1, step: 1, chunk: { type: 'text-delta', index: 0, text: 'partial-2' },
    })
    state = applyEvent(state, ev('llm/retry', {
      retryId: 'retry-1',
      turn: 1,
      step: 1,
      provider: 'mock',
      mode: 'normal',
      policyKey: 'normal',
      retry: 2,
      maxRetries: 2,
      delayMs: 20,
      failure: { message: 'busy two', code: 'SERVER' },
    }, 6))
    state = applyEvent(state, ev('turn/end', {
      turn: 1,
      reason: { kind: 'error', error: { message: 'busy three', code: 'SERVER' } },
    }, 7))
    expect(state.blocks).toEqual([
      { kind: 'notice', level: 'error', text: 'error: SERVER: busy three' },
    ])
  })

  it('replaces a retried attempt with the recovered assistant message', () => {
    let state = initialTranscript()
    state = applyStreamChunk(state, {
      turn: 1, step: 1, chunk: { type: 'text-delta', index: 0, text: 'failed' },
    })
    state = applyEvent(state, ev('llm/retry', {
      retryId: 'retry-1',
      turn: 1,
      step: 1,
      provider: 'mock',
      mode: 'normal',
      policyKey: 'normal',
      retry: 1,
      maxRetries: 5,
      delayMs: 10,
      failure: { message: 'stream closed', code: 'TRANSPORT' },
    }, 2))
    state = applyStreamChunk(state, {
      turn: 1, step: 1, chunk: { type: 'text-delta', index: 0, text: 'recovered' },
    })
    state = applyEvent(state, ev('assistant/message', {
      turn: 1, step: 1, message: { content: [{ type: 'text', text: 'recovered' }] }, stream: [],
    }, 4))
    state = applyEvent(state, ev('turn/end', { turn: 1, reason: { kind: 'completed' } }, 5))
    expect(state.blocks).toEqual([
      { kind: 'assistant', turn: 1, step: 1, text: 'recovered', reasoning: '', streaming: false },
    ])
  })

  it('drops a trailing partial tool from a failed retry attempt', () => {
    const settled = [
      ev('turn/start', { turn: 1 }, 1),
      ev('llm/retry', {
        retryId: 'retry-1',
        turn: 1,
        step: 1,
        provider: 'mock',
        mode: 'normal',
        policyKey: 'normal',
        retry: 1,
        maxRetries: 2,
        delayMs: 10,
        failure: { message: 'stream closed', code: 'TRANSPORT' },
      }, 4),
      ev('turn/end', {
        turn: 1,
        reason: { kind: 'error', error: { message: 'still closed', code: 'TRANSPORT' } },
      }, 5),
    ]
    let live = initialTranscript()
    live = applyEvent(live, settled[0]!)
    live = applyStreamChunk(live, { turn: 1, step: 1, chunk: { type: 'text-delta', index: 0, text: 'calling' } })
    live = applyStreamChunk(live, {
      turn: 1, step: 1, chunk: { type: 'tool-call-delta', index: 1, id: ToolCallId('call-1'), name: 'bash', argumentsDelta: '{"cmd"' },
    })
    live = applyEvent(live, settled[1]!)
    live = applyEvent(live, settled[2]!)
    expect(live.blocks).toEqual([
      { kind: 'notice', level: 'error', text: 'error: TRANSPORT: still closed' },
    ])
    expect(replayEvents(settled)).toEqual(live)
    let recovered = replayEvents([settled[0]!, settled[1]!])
    recovered = applyStreamChunk(recovered, {
      turn: 1, step: 1, chunk: { type: 'tool-call-delta', index: 1, id: ToolCallId('call-1'), name: 'bash', argumentsDelta: '{"cmd":"true"}' },
    })
    recovered = applyEvent(recovered, ev('tool/call', { callId: 'call-1', name: 'bash', arguments: '{"cmd":"true"}' }, 7))
    const tool = recovered.blocks.find(block => block.kind === 'tool')
    expect(tool).toMatchObject({ callId: 'call-1', status: 'running', name: 'bash' })
    expect(recovered.blocks.some(block => block.kind === 'tool' && block.partial === true)).toBe(false)
  })

  it('drops a retried attempt that starts with a tool-call-delta and then fails', () => {
    const settled = [
      ev('turn/start', { turn: 1 }, 1),
      ev('llm/retry', {
        retryId: 'retry-1',
        turn: 1,
        step: 1,
        provider: 'mock',
        mode: 'normal',
        policyKey: 'normal',
        retry: 1,
        maxRetries: 2,
        delayMs: 10,
        failure: { message: 'stream closed', code: 'TRANSPORT' },
      }, 3),
      ev('turn/end', {
        turn: 1,
        reason: { kind: 'error', error: { message: 'still closed', code: 'TRANSPORT' } },
      }, 5),
    ]
    let live = initialTranscript()
    live = applyEvent(live, settled[0]!)
    live = applyStreamChunk(live, {
      turn: 1, step: 1, chunk: { type: 'tool-call-delta', index: 0, id: ToolCallId('call-1'), name: 'bash', argumentsDelta: '{"cmd"' },
    })
    live = applyEvent(live, settled[1]!)
    live = applyStreamChunk(live, {
      turn: 1, step: 1, chunk: { type: 'tool-call-delta', index: 0, id: ToolCallId('call-1'), name: 'bash', argumentsDelta: '{"cmd"' },
    })
    live = applyEvent(live, settled[2]!)
    expect(live.blocks).toEqual([
      { kind: 'notice', level: 'error', text: 'error: TRANSPORT: still closed' },
    ])
    expect(replayEvents(settled)).toEqual(live)
  })

  it('drops the retry notice when a recovered assistant/message arrives without a chunk', () => {
    let state = initialTranscript()
    state = applyStreamChunk(state, {
      turn: 1, step: 1, chunk: { type: 'text-delta', index: 0, text: 'failed' },
    })
    state = applyEvent(state, ev('llm/retry', {
      retryId: 'retry-1',
      turn: 1,
      step: 1,
      provider: 'mock',
      mode: 'normal',
      policyKey: 'normal',
      retry: 1,
      maxRetries: 5,
      delayMs: 10,
      failure: { message: 'empty', code: 'EMPTY_RESPONSE' },
    }, 2))
    expect(state.blocks).toEqual([
      { kind: 'notice', level: 'info', text: 'retrying EMPTY_RESPONSE (1/5)', process: { turn: 1, source: 'retry-1:1' } },
    ])
    state = applyEvent(state, ev('assistant/message', {
      turn: 1, step: 1, message: { content: [{ type: 'text', text: 'recovered' }] }, stream: [],
    }, 3))
    expect(state.blocks).toEqual([
      { kind: 'assistant', turn: 1, step: 1, text: 'recovered', reasoning: '', streaming: false },
    ])
  })

  it('gives each attempt on a retry chain its own process source', () => {
    // The harness reuses one retry id along a chain, so keying the run on the
    // id alone gave two attempts of the same chain the same key — and a chain
    // broken by another notice would then key two stretches of blocks alike.
    let state = initialTranscript()
    state = applyEvent(state, ev('llm/retry', {
      retryId: 'retry-1', turn: 1, step: 1, provider: 'mock', mode: 'normal', policyKey: 'normal',
      retry: 1, maxRetries: 3, delayMs: 10, failure: { message: 'busy', code: 'SERVER' },
    }, 1))
    state = applyEvent(state, ev('llm/retry', {
      retryId: 'retry-1', turn: 1, step: 1, provider: 'mock', mode: 'normal', policyKey: 'normal',
      retry: 2, maxRetries: 3, delayMs: 10, failure: { message: 'busy', code: 'SERVER' },
    }, 2))
    const notices = state.blocks.filter(block => block.kind === 'notice')
    // A later attempt replaces the notice it supersedes, so one is on screen;
    // its source carries the attempt number, which is what separates the runs
    // two attempts of one chain would otherwise give the same key for.
    expect(notices).toHaveLength(1)
    expect((notices[0] as Extract<Block, { kind: 'notice' }>).process?.source).toBe('retry-1:2')
  })

  it('drops the retry notice when a recovered tool-call-delta arrives', () => {
    let state = initialTranscript()
    state = applyStreamChunk(state, {
      turn: 1, step: 1, chunk: { type: 'tool-call-delta', index: 0, id: ToolCallId('call-1'), name: 'bash', argumentsDelta: '{"cmd"' },
    })
    state = applyEvent(state, ev('llm/retry', {
      retryId: 'retry-1',
      turn: 1,
      step: 1,
      provider: 'mock',
      mode: 'normal',
      policyKey: 'normal',
      retry: 1,
      maxRetries: 5,
      delayMs: 10,
      failure: { message: 'stream closed', code: 'TRANSPORT' },
    }, 2))
    expect(state.blocks).toEqual([
      { kind: 'notice', level: 'info', text: 'retrying TRANSPORT (1/5)', process: { turn: 1, source: 'retry-1:1' } },
    ])
    state = applyStreamChunk(state, {
      turn: 1, step: 1, chunk: { type: 'tool-call-delta', index: 0, id: ToolCallId('call-1'), name: 'bash', argumentsDelta: '{"cmd":"true"}' },
    })
    expect(state.blocks).toEqual([
      {
        kind: 'tool',
        callId: 'call-1',
        name: 'bash',
        args: '{"cmd":"true"}',
        status: 'running',
        output: '',
        partial: true,
        turn: 1,
      },
    ])
  })

  it('renders a decoded tool preview from both live streaming and a replayed log', () => {
    const settled = [
      ev('turn/start', { turn: 1 }, 1),
      ev('user/message', { source: { kind: 'user' }, content: [{ type: 'text', text: 'list the files' }] }, 2),
      ev('assistant/message', {
        turn: 1, step: 1, message: { content: [{ type: 'text', text: 'Checking.' }] }, stream: [],
      }, 3),
    ]
    const delta = {
      turn: 1,
      step: 1,
      chunk: {
        type: 'tool-call-delta' as const,
        index: 1,
        id: ToolCallId('call-1'),
        name: 'bash',
        argumentsDelta: '{"command":"ls -la /tm',
      },
    }
    let live = settled.reduce((state, event) => applyEvent(state, event), initialTranscript())
    live = applyStreamChunk(live, delta)
    // A resumed session replays the durable log and keeps streaming into it, so
    // both transcripts must render the same card.
    const resumed = applyStreamChunk(replayEvents(settled), delta)

    expect(view(resumed).lines).toEqual(view(live).lines)
    const text = view(live).lines.map(stripAnsi).join('\n')
    expect(text).toContain('ls -la /tm')
    expect(text).not.toContain('"command"')
  })

  it('tracks tool calls to ok and error results', () => {
    let state = initialTranscript()
    state = applyEvent(state, ev('tool/call', { callId: 'call-1', name: 'bash', arguments: '{"command":"ls"}' }, 1))
    state = applyEvent(state, ev('tool/call', { callId: 'call-2', name: 'read', arguments: '{}' }, 2))
    const running = renderView({ ...state, status: 'running' }, {
      width: 60, height: 24, model: 'm', input: '', inputCursor: 0, colors: false,
    })
    expect(running.lines.join('\n')).toContain('Read file')
    // The activity lives in the composer's top border, so the row that carries
    // it is the composer frame rather than a separate line above it.
    const activity = running.lines.find(line => line.includes('Deep Driving')) ?? ''
    // The label yields to the activity, so the frame is not carrying both.
    expect(activity).not.toContain('🐳')
    // `Esc` is the universal cancel key and needs no printed reminder.
    expect(activity).not.toContain('Esc: Interrupt')
    expect(activity).not.toContain('Read file')
    state = applyEvent(state, ev('tool/result', { message: { role: 'tool', toolCallId: 'call-1', content: [{ type: 'text', text: 'a b' }] } }, 3))
    state = applyEvent(state, ev('tool/result', { message: { role: 'tool', toolCallId: 'call-2', isError: true, content: [{ type: 'text', text: 'nope' }] } }, 4))
    const tools = state.blocks.filter((block): block is Extract<typeof block, { kind: 'tool' }> => block.kind === 'tool')
    expect(tools.map((block) => block.status)).toEqual(['ok', 'error'])
    expect(tools[0]?.output).toBe('a b')
    const frame = view(state)
    // The two calls fold into one run; the failed one stays inside the fold
    // while the header counts it, and opening the run restores its row.
    expect(frame.lines.some((line) => line.includes('Worked'))).toBe(true)
    expect(frame.lines.some((line) => line.includes('1 failed'))).toBe(true)
    expect(frame.lines.some((line) => line.includes('✘'))).toBe(false)
    const opened = renderView(state, {
      width: 60, height: 24, model: 'deepseek-v4-flash', input: '', inputCursor: 0, colors: false,
      openedGroups: new Set(processGroups(state.blocks).map(group => group.key)),
    })
    // A settled successful call carries no checkmark: the mark said "the row
    // exists", which it always did. The failure is what still marks.
    expect(opened.lines.some((line) => line.includes('✘ Read file'))).toBe(true)
    expect(opened.lines.some((line) => line.includes('✔'))).toBe(false)
    expect(opened.lines.some((line) => line.includes('✘'))).toBe(true)
    // The header is a lockup now, so the only frame on screen is the composer,
    // and that frame is a pair of rules rather than a box.
    expect(frame.lines.some((line) => stripAnsi(line).includes('🐳'))).toBe(true)
    expect(frame.lines.some((line) => line.includes('╭'))).toBe(false)
  })

  it('folds a settled call to one row and restores its output on toolsExpanded', () => {
    const lines = Array.from({ length: 14 }, (_, i) => 'out-' + i)
    let state = initialTranscript()
    state = applyEvent(state, ev('tool/call', { callId: 'call-1', name: 'bash', arguments: '{}' }, 1))
    state = applyEvent(state, ev('tool/result', {
      message: { role: 'tool', toolCallId: 'call-1', content: [{ type: 'text', text: lines.join('\n') }] },
    }, 2))
    const collapsed = renderView(state, {
      width: 60,
      height: 80,
      model: 'm',
      input: '',
      inputCursor: 0,
      colors: false,
    })
    const collapsedText = collapsed.lines.join('\n')
    // A settled call keeps no frame and no body: the row is the whole record
    // until the reader asks for it.
    expect(collapsedText).toContain('Run command')
    expect(collapsedText).not.toContain('out-0')
    const row = collapsed.lines.find(line => stripAnsi(line).includes('Run command')) ?? ''
    expect(stripAnsi(row).trimStart().startsWith('╭')).toBe(false)
    const expanded = renderView(state, {
      width: 60,
      height: 80,
      model: 'm',
      input: '',
      inputCursor: 0,
      colors: false,
      toolsExpanded: true,
    })
    const expandedText = expanded.lines.join('\n')
    expect(expandedText).toContain('out-0')
    expect(expandedText).toContain('out-13')
    // One line or the whole output: there is no clipped middle state to hint at.
    expect(expandedText).not.toContain('Ctrl+O: Expand')
  })

  it('does not hint ctrl+o when tool output fits the preview', () => {
    let state = initialTranscript()
    state = applyEvent(state, ev('tool/call', { callId: 'call-1', name: 'bash', arguments: '{}' }, 1))
    state = applyEvent(state, ev('tool/result', {
      message: { role: 'tool', toolCallId: 'call-1', content: [{ type: 'text', text: 'ok' }] },
    }, 2))
    const frame = view(state)
    // The header teaches `Ctrl+O details`, so the claim is about the card: a
    // settled call whose output already fits must not offer to expand.
    const card = frame.lines.filter(line => line.includes('Run command') || line.includes('$'))
    expect(card.join('\n')).not.toContain('Ctrl+O')
  })

  it('keeps terminal input above a labeled output section after settlement', () => {
    const lines = blockLines({
      kind: 'tool',
      callId: ToolCallId('call-terminal'),
      name: 'bash',
      args: '{"command":"ignored fallback"}',
      status: 'ok',
      output: 'fallback',
      presentation: {
        call: { card: 'terminal', title: 'SCOPE=/repo pnpm test', description: 'Run tests', cwd: '/repo' },
        result: { card: 'terminal', output: '42 passed', exitCode: 0 },
      },
    }, createTheme(false), 60, { toolsExpanded: true })
    const text = lines.map(stripAnsi).join('\n')

    expect(text).toContain('$ SCOPE=/repo pnpm test')
    expect(text).toContain('SCOPE=/repo pnpm test')
    expect(text).not.toContain('Output')
    expect(text).toContain('42 passed')
    expect(text.indexOf('SCOPE=/repo pnpm test')).toBeLessThan(text.indexOf('42 passed'))
  })

  it('paints an aligned edit diff with red deletions and green additions', () => {
    const hunk = {
      path: 'a.ts',
      oldText: 'keep\nconst foo = 1\nkeep',
      newText: 'keep\nconst bar = 1\nkeep',
    }
    const lines = blockLines({
      kind: 'tool',
      callId: ToolCallId('call-edit'),
      name: 'edit',
      args: '{}',
      status: 'ok',
      output: '',
      presentation: { result: { card: 'diff', title: 'Edit a.ts', diffs: [hunk] } },
    }, createTheme(true, false), 60, { toolsExpanded: true })
    const plain = lines.map(stripAnsi).join('\n')
    const raw = lines.join('\n')

    expect(plain).toContain('Edit a.ts')
    expect(plain).toContain('  keep')
    expect(plain).toContain('- const foo = 1')
    expect(plain).toContain('+ const bar = 1')
    expect(plain).not.toContain('- keep')
    expect(raw).toContain('\x1b[31m')
    expect(raw).toContain('\x1b[32m')
    expect(raw).toContain('\x1b[7mfoo\x1b[27m')
    expect(raw).toContain('\x1b[7mbar\x1b[27m')
  })

  it('keeps a generic error result visible when the call was a diff', () => {
    const block = {
      kind: 'tool',
      callId: ToolCallId('call-edit-error'),
      name: 'edit',
      args: '{}',
      status: 'error',
      output: 'old_string not found',
      presentation: {
        call: { card: 'diff', title: 'Edit a.ts', diffs: [{ path: 'a.ts', oldText: 'a', newText: 'b' }] },
        result: { card: 'generic', content: [{ type: 'text', text: 'old_string not found' }] },
      },
    } as const
    // A diff card must not swallow the error: folded, the row's fact is the
    // error itself rather than the diff the call was attempting.
    const text = blockLines(block, createTheme(false), 60).map(stripAnsi).join('\n')

    expect(text).toContain('old_string not found')
    expect(text).not.toContain('- a')
    // Opening the row restores the diff the failure is about.
    const opened = blockLines(block, createTheme(false), 60, { toolsExpanded: true }).map(stripAnsi).join('\n')
    expect(opened).toContain('- a')
    expect(opened).toContain('+ b')
    expect(opened).toContain('old_string not found')
  })

  it('shows the current todo list immediately above the composer', () => {
    let state = initialTranscript()
    state = applyEvent(state, ev('todo/write', {
      todos: [
        { content: 'Inspect the projection chain', status: 'completed' },
        { content: 'Render todos above the composer', status: 'in_progress' },
      ],
    }, 1))

    const lines = view(state).lines
    expect(state.todos).toEqual([
      { content: 'Inspect the projection chain', status: 'completed' },
      { content: 'Render todos above the composer', status: 'in_progress' },
    ])
    expect(lines.join('\n')).toContain('Todos · 1/2')
    const todo = lines.findIndex(line => line.includes('Render todos above the composer'))
    const composer = composerStart(lines)
    expect(todo).toBeGreaterThanOrEqual(0)
    expect(composer).toBeGreaterThan(todo)
    expect(lines.slice(todo - 2, todo + 1)).toEqual([
      '  Todos · 1/2',
      '  ├─ ✔ Inspect the projection chain',
      '  └─ ⟳ Render todos above the composer',
    ])
  })

  it('clears the previous Todo projection when the next turn starts', () => {
    let state = applyEvent(initialTranscript(), ev('todo/write', {
      todos: [{ content: 'previous turn', status: 'pending' }],
    }, 1))
    state = applyEvent(state, ev('turn/start', { turn: 2 }, 2))

    expect(state.todos).toEqual([])
    expect(view(state).lines.join('\n')).not.toContain('previous turn')
  })

  it('ignores log-only vocabulary events', () => {
    let state = initialTranscript()
    state = applyEvent(state, ev('request/header', { header: {}, reason: 'initial' }, 1))
    expect(state.blocks).toEqual([])
    expect(state.status).toBe('idle')
  })

  it('does not create empty user blocks for empty prompts', () => {
    let state = initialTranscript()
    state = applyEvent(state, ev('user/message', { source: { kind: 'user' }, content: [{ type: 'text', text: '' }] }, 1))
    expect(state.blocks).toEqual([])
  })

  it('does not render plugin-sourced system context as user prompts', () => {
    let state = initialTranscript()
    state = applyEvent(state, ev('user/message', { source: { kind: 'plugin' }, content: [{ type: 'text', text: 'runtime context noise' }] }, 1))
    expect(state.blocks).toEqual([])
  })
})

describe('blockLines', () => {
  const theme = createTheme(false)

  it('highlights @ paths inside the user-message bubble without breaking its background', () => {
    const color = createTheme(true, true)
    const lines = blockLines({ kind: 'user', text: 'open @src/index.ts, then inspect it' }, color, 40)
    const rendered = lines.join('\n')

    expect(rendered).toContain(
      color.getFgAnsi('accent')
      + '\x1b[1m@src/index.ts\x1b[22m'
      + color.getFgAnsi('userMessageText')
      + ',',
    )
    expect(lines.every(line => visibleWidth(line) === 40)).toBe(true)
  })

  it('marks the reader\'s own turn in the gutter, beside the model\'s marks', () => {
    const color = createTheme(true, true)
    const lines = blockLines(
      { kind: 'user', text: 'please refactor the fold policy so the default density is chosen for me' },
      color,
      40,
    )
    const rows = lines.map(stripAnsi)

    // The prompt opened flush with no mark, so the first line of a turn looked
    // like the model's answer to it. One cell of gutter is the whole difference
    // between "I asked" and "it said", and it is the same column the reasoning
    // mark and the run header already use.
    expect(rows[1]).toMatch(/^ {2}please/u)
    expect(lines[1]).toContain(color.getBgAnsi('userMessageBg'))
    // A wrapped prompt carries the mark on its first line only, so the block
    // still reads as one thing instead of as a list of marked lines.
    expect(rows[2]?.trim()).not.toBe('')
    expect(rows[2]).not.toContain('›')
    expect(lines.every(line => visibleWidth(line) === 40)).toBe(true)
  })

  it('renders a one-line informational notice inline without an empty frame', () => {
    const lines = blockLines({
      kind: 'notice',
      level: 'info',
      text: 'Resumed session-example.',
    }, theme, 60)

    expect(lines.join('\n')).toContain('Resumed session-example.')
    expect(lines.join('\n')).not.toMatch(/[╭│╰]/u)
    expect(stripAnsi(lines[0] ?? '')).toBe('  Resumed session-example.')
    expect(stripAnsi(lines[0] ?? '')).not.toContain('•')
  })

  it('renders notices unframed by default and frames only explicit panels', () => {
    const multiline = blockLines({ kind: 'notice', level: 'info', text: 'Results\nfirst row' }, theme, 60)
    const error = blockLines({ kind: 'notice', level: 'error', text: 'Resume failed.' }, theme, 60)
    const colorTheme = createTheme(true, true)
    const coloredInfo = blockLines({ kind: 'notice', level: 'info', text: 'Status\ndetail' }, colorTheme, 60)
    const coloredWarning = blockLines({ kind: 'notice', level: 'warning', text: 'Output limit reached.' }, colorTheme, 60)
    const coloredError = blockLines({ kind: 'notice', level: 'error', text: 'Status' }, colorTheme, 60)
    const panel = blockLines({ kind: 'notice', level: 'info', text: 'Panel\ndetail', framed: true }, theme, 60)

    for (const lines of [multiline, error, coloredInfo, coloredWarning, coloredError]) {
      expect(lines.join('\n')).not.toMatch(/[╭│╰]/u)
      expect(stripAnsi(lines[0] ?? '')).toMatch(/^  /u)
    }
    expect(stripAnsi(error[0] ?? '')).toBe('  Resume failed.')
    expect(coloredWarning[0]).toContain(colorTheme.getFgAnsi('warning'))
    expect(coloredError[0]).toContain(colorTheme.getFgAnsi('error'))
    expect(panel.join('\n')).toMatch(/[╭╰]/u)
    expect(stripAnsi(panel[0] ?? '')).toMatch(/^╭─── Panel /u)
  })

  it('writes the tool list as a table the reader can show', () => {
    // `/tools` is reference now, so the body is plain Markdown rather than a
    // transcript panel: the reader renders it, and a `|` in a description must
    // not become a column.
    const text = formatToolsText([
      { name: 'ask_user_question', description: 'Ask a question | with a pipe.' },
      { name: 'bash', description: 'Execute a bash command.' },
    ])
    const lines = text.split('\n')
    expect(lines[0]).toBe('| Tool | Description |')
    expect(lines[1]).toBe('|---|---|')
    expect(text).toContain('`ask_user_question`')
    expect(text).toContain('Ask a question \\| with a pipe.')
    // Sorted, so the list reads the same however the host ordered it.
    expect(lines[2]).toContain('ask_user_question')
    expect(lines[3]).toContain('bash')
    expect(formatToolsText([])).toBe('No tools are currently visible to the agent.')
  })

  it('paints the prompt as one tinted slab, padding rows included', () => {
    // Unpainted padding rows read as two extra blank lines around every prompt,
    // doubling the gap it sat in compared with anything else on the screen.
    const color = createTheme(true, true)
    const lines = blockLines({ kind: 'user', text: 'hello' }, color, 20)
    const tint = color.getBgAnsi('userMessageBg')

    expect(tint).not.toBe('')
    expect(lines).toHaveLength(3)
    for (const line of lines) expect(line).toContain(tint)
  })

  it('sets a reply on the content column and wraps inside both margins', () => {
    const lines = blockLines({
      kind: 'assistant',
      turn: 1,
      step: 1,
      text: 'abcdefghijkl',
      reasoning: '',
      streaming: false,
    }, theme, 8)

    // Two cells each side: the reply's words start on the same column as a
    // prompt's after its mark, and a run header's after its disclosure mark.
    expect(lines).toEqual(['  abcd  ', '  efgh  ', '  ijkl  '])
    expect(lines.every((line) => visibleWidth(line) === 8)).toBe(true)
  })

  it('wraps a long bash command inside the padded tool surface', () => {
    const command = 'pnpm --filter @agi-fans/dsh-tui test 2>&1 | grep -v WARN | tail -6 && pnpm --filter @agi-fans/dsh-tui build'
    const lines = blockLines({
      kind: 'tool',
      callId: ToolCallId('call-long'),
      name: 'bash',
      args: JSON.stringify({ command }),
      status: 'ok',
      output: 'Done',
    }, createTheme(true, true), 80, { toolsExpanded: true })
    const top = stripAnsi(lines[1] ?? '')
    const text = lines.map(stripAnsi).join('\n')

    expect(top).toMatch(/^ {2}\$/u)
    expect(top).toMatch(/ {2}$/u)
    expect(text).toContain('pnpm --filter @agi-fans/dsh-tui test')
    expect(text).toContain('@agi-fans/dsh-tui build')
    expect(visibleWidth(top)).toBe(80)
  })

  it('previews decoded arguments for a streaming tool call', () => {
    const block = {
      kind: 'tool' as const,
      callId: ToolCallId('call-partial'),
      name: 'bash',
      args: '{"command":"ls -la /tm',
      status: 'running' as const,
      output: '',
      partial: true,
    }
    // Replay-rendered transcripts share this renderer, so a decoded prefix must
    // come from the block itself rather than from the live streaming fold.
    const text = blockLines(block, theme, 60).map(stripAnsi).join('\n')
    expect(text).toContain('ls -la /tm')
    expect(text).not.toContain('"command"')

    const raw = blockLines({ ...block, partial: false }, theme, 60).map(stripAnsi).join('\n')
    expect(raw).toContain('{"command":"ls -la /tm')
  })

  it('puts reasoning and the streaming placeholder on the same column', () => {
    const reasoning = blockLines({
      kind: 'assistant',
      turn: 1,
      step: 1,
      text: 'answer',
      reasoning: 'thought',
      streaming: false,
    }, theme, 12)
    const streaming = blockLines({
      kind: 'assistant',
      turn: 1,
      step: 1,
      text: '',
      reasoning: '',
      streaming: true,
    }, theme, 12)

    // Plain printer output has no disclosure gutter.
    expect(reasoning).toEqual(['  thought   ', '', '  answer    '])
    expect(streaming).toEqual(['  …         '])
  })

  it('paints reasoning in thinkingText italic without a rail, and keeps prose off default ink', () => {
    const color = createTheme(true, true)
    const lines = blockLines({
      kind: 'assistant',
      turn: 1,
      step: 1,
      text: 'answer',
      reasoning: 'consider `pwd` next then **bold** more',
      streaming: false,
    }, color, 48)
    const think = color.getFgAnsi('thinkingText')
    const reasoning = lines[0] ?? ''
    expect(stripAnsi(reasoning)).not.toMatch(/│/u)
    expect(reasoning).toContain('\x1b[3m')
    expect(reasoning).not.toContain('\x1b[2m')
    expect(reasoning).toContain(think)
    expect(reasoning).not.toContain(color.getFgAnsi('accent'))
    const body = lines.find(line => stripAnsi(line).includes('answer')) ?? ''
    expect(body).not.toContain(think)

    let fg = 'default'
    let word = ''
    const words: { text: string; fg: string }[] = []
    const re = /\x1b\[([0-9;]*)m|([^\x1b])/gu
    let match: RegExpExecArray | null
    const flush = (): void => {
      if (word !== '') words.push({ text: word, fg })
      word = ''
    }
    while ((match = re.exec(reasoning)) !== null) {
      if (match[1] !== undefined) {
        flush()
        const code = match[1]
        if (code === '39' || code === '0') fg = 'default'
        else if (code.startsWith('38;')) fg = `\x1b[${code}m`
        continue
      }
      const ch = match[2] ?? ''
      if (ch === ' ' || ch === '│') {
        flush()
        continue
      }
      word += ch
    }
    flush()
    expect(words).toContainEqual({ text: 'consider', fg: think })
  })

  it('keeps light body on terminal ink and thinking in the quieter comment ink', () => {
    const light = createTheme(true, true, 'light')
    const lines = blockLines({
      kind: 'assistant',
      turn: 1,
      step: 1,
      text: 'answer',
      reasoning: 'thought',
      streaming: false,
    }, light, 40)
    const think = lines.find(line => stripAnsi(line).includes('thought')) ?? ''
    const body = lines.find(line => stripAnsi(line).includes('answer')) ?? ''
    expect(think).toContain(light.getFgAnsi('thinkingText'))
    expect(light.getFgAnsi('text')).toBe('\x1b[39m')
    expect(body).not.toContain('\x1b[38;2;')
    expect(body).not.toContain(light.getFgAnsi('thinkingText'))
  })

  it('keeps every shipped palette\'s assistant body on terminal ink', () => {
    for (const name of ['dark', 'light'] as const) {
      const theme = createTheme(true, true, name)
      const lines = blockLines({
        kind: 'assistant',
        turn: 1,
        step: 1,
        text: 'answer',
        reasoning: 'thought',
        streaming: false,
      }, theme, 40)
      const body = lines.find(line => stripAnsi(line).includes('answer')) ?? ''
      expect(theme.getFgAnsi('text'), name).toBe('\x1b[39m')
      expect(body, name).not.toContain('\x1b[38;2;')
      expect(body, name).not.toContain(theme.getFgAnsi('thinkingText'))
    }
  })
})

describe('renderView', () => {
  it('updates links in a cached transcript when the repository root arrives', () => {
    const state = { ...initialTranscript(), blocks: [{ kind: 'assistant' as const, text: '[file](src/file.ts)', reasoning: '' }] }
    const options = { width: 80, height: 24, model: 'm', input: '', inputCursor: 0, colors: true }
    const first = renderView(state, { ...options, linkScope: 'cwd', resolveLink: () => 'file:///cwd/src/file.ts' })
    const next = renderView(state, { ...options, linkScope: 'repo', resolveLink: () => 'file:///repo/src/file.ts' })
    expect(first.lines.join('')).toContain('file:///cwd/src/file.ts')
    expect(next.lines.join('')).toContain('file:///repo/src/file.ts')
  })

  it('reuses transcript layout across activity-only state and spinner changes', () => {
    let textReads = 0
    const block = {
      kind: 'user' as const,
      get text() {
        textReads += 1
        return 'stable transcript content'
      },
    }
    const state = { ...initialTranscript(), blocks: [block] }
    renderView(state, {
      width: 60,
      height: 24,
      model: 'm',
      input: '',
      inputCursor: 0,
      colors: false,
      spinnerFrame: 0,
    })
    const readsAfterInitialLayout = textReads

    renderView({ ...state, status: 'running' }, {
      width: 60,
      height: 24,
      model: 'm',
      input: '',
      inputCursor: 0,
      colors: false,
      spinnerFrame: 1,
    })

    expect(textReads).toBe(readsAfterInitialLayout)
  })

  it('reuses settled block layouts while only a running tool spinner changes', () => {
    let textReads = 0
    const settled = {
      kind: 'user' as const,
      get text() {
        textReads += 1
        return 'settled transcript content'
      },
    }
    const state = {
      ...initialTranscript(),
      status: 'running' as const,
      blocks: [
        settled,
        { kind: 'tool' as const, callId: ToolCallId('call-running'), name: 'bash', args: '{}', status: 'running' as const, output: '' },
      ],
    }
    const options = {
      width: 60,
      height: 24,
      model: 'm',
      input: '',
      inputCursor: 0,
      colors: false,
    }
    const first = renderView(state, { ...options, spinnerFrame: 0 })
    const readsAfterInitialLayout = textReads
    const second = renderView(state, { ...options, spinnerFrame: 1 })

    expect(textReads).toBe(readsAfterInitialLayout)
    expect(second.lines).not.toEqual(first.lines)
  })

  it('keeps expanded tool rows through spinner ticks and reflows them on resize or replacement', () => {
    const output = 'payload '.repeat(30) + 'done'
    const tool = { kind: 'tool' as const, callId: ToolCallId('live'), name: 'bash', args: '{}', status: 'running' as const, output }
    const state = { ...initialTranscript(), status: 'running' as const, blocks: [tool] }
    const options = { width: 64, height: 24, colors: false, model: 'm', input: '', inputCursor: 0, toolsExpanded: true }
    const first = renderView(state, { ...options, spinnerFrame: 0 })
    const second = renderView(state, { ...options, spinnerFrame: 1 })
    const narrow = renderView(state, { ...options, width: 32 })
    const payload = (line: string): boolean => line.includes('payload')
    expect(first.lines.some(payload)).toBe(true)
    expect(first.lines.filter(payload)).toEqual(second.lines.filter(payload))
    expect(narrow.lines.filter(payload).length).toBeGreaterThan(first.lines.filter(payload).length)
    const replaced = renderView({ ...state, blocks: [{ ...tool, output: 'new result', status: 'ok' }] }, options)
    expect(replaced.lines.join('\n')).toContain('new result')
    expect(replaced.lines.some(payload)).toBe(false)
  })

  it('separates adjacent outputs from different slash commands', () => {
    const state = {
      ...initialTranscript(),
      blocks: [
        { kind: 'commandOutput', command: 'session', text: 'Session Details\n\nfirst' },
        { kind: 'commandOutput', command: 'export', text: 'Export complete\n\nsecond' },
      ],
    } as TranscriptState
    const frame = renderView(state, {
      width: 60,
      height: 24,
      model: 'm',
      input: '',
      inputCursor: 0,
      colors: false,
    })

    expect(frame.lines).toContain(' ' + '─'.repeat(58) + ' ')
  })

  it('fits every line to the terminal width in visible cells', () => {
    let state = initialTranscript()
    state = applyEvent(state, ev('user/message', { source: { kind: 'user' }, content: [{ type: 'text', text: 'x'.repeat(200) }] }, 1))
    const frame = view(state)
    for (const line of frame.lines) expect(visibleWidth(line)).toBeLessThanOrEqual(60)
  })

  it.each([false, true])('shows pending questions above the composer within the fixed footer (colors=%s)', (colors) => {
    const options = { width: 60, height: 24, model: 'm', input: '', inputCursor: 0, colors,
      sessionControls: { pendingQuestions: 2 },
    }
    const frame = renderView(initialTranscript(), options)
    const rows = frame.lines.map(stripAnsi)
    const pending = rows.findIndex(row => row.includes('2 pending questions'))
    expect(pending).toBeGreaterThanOrEqual(0)
    expect(pending).toBeLessThan(composerStart(rows))
    expect(rows[pending]).toContain('/questions to answer')
    expect(frame.lines.length).toBe(24)
    expect(frame.lines.every(row => visibleWidth(row) <= 60)).toBe(true)
    const cleared = renderView(initialTranscript(), { ...options, sessionControls: { pendingQuestions: 0 } })
    expect(cleared.lines.join('\n')).not.toContain('pending questions')
  })

  it('docks the goal bar below the activity row and above the composer, and hides it while inspecting', () => {
    const state = { ...initialTranscript(), status: 'running' as const }
    const goal = { phase: 'active' as const, objective: 'Land batch 2', roundsStarted: 2, maxGoalRounds: 12 }
    const frame = renderView(state, {
      width: 60,
      height: 24,
      model: 'm',
      input: '',
      inputCursor: 0,
      colors: false,
      sessionControls: { goal },
    })
    // The activity now rides on the composer's top border, so the goal bar is
    // the last thing above the composer and the activity is inside it.
    const driving = frame.lines.findIndex(line => line.includes('Deep Driving'))
    const bar = frame.lines.findIndex(line => line.includes('Land batch 2'))
    expect(driving).toBeGreaterThan(-1)
    expect(bar).toBeGreaterThan(-1)
    // The activity rides the composer's own border, so the goal bar is the last
    // row above the composer frame rather than above a separate activity row.
    expect(bar).toBeLessThan(activityStart(frame.lines))
    expect(driving).toBeGreaterThan(bar)
    expect(frame.lines[bar]).toContain('round 2/12')
    const inspecting = renderView(state, {
      width: 60,
      height: 24,
      model: 'm',
      input: '',
      inputCursor: 0,
      colors: false,
      sessionControls: { goal },
      inspected: { id: 'child-1', label: 'child', phase: 'running', writable: false },
    })
    expect(inspecting.lines.some(line => line.includes('Land batch 2'))).toBe(false)
  })

  it('places the cursor on the editor input row', () => {
    const state = initialTranscript()
    const frame = renderView(state, { width: 60, height: 24, model: 'm', input: 'abc', inputCursor: 2, colors: false })
    const editorStart = composerStart(frame.lines)
    const editorRows = composerRows(frame.lines, editorStart)
    expect(frame.cursor).toEqual({ row: editorStart + 1, column: 3 })
    expect(frame.lines[editorStart + 1]).toMatch(/^ abc/)
    expect(frame.lines[editorStart + editorRows - 1]).toMatch(/^─+$/u)
    expect(frame.lines.at(-2)).toContain('m')
  })

  it('hides direct idle-send inbox messages while still showing real queued ones', () => {
    const message = { id: 'direct', source: { kind: 'user' }, content: [{ type: 'text', text: 'hello' }] }
    const state = applyEvent(initialTranscript(), { type: 'agent/inbox/spliced', seq: 1, time: 1, data: {
      target: 'next-turn', start: 0, inserted: [message],
    } } as never)
    const base = { width: 60, height: 24, model: 'm', input: '', inputCursor: 0, colors: false }
    expect(renderView(state, base).lines.join('\n')).toContain('Queue')
    expect(renderView(state, { ...base, hiddenQueuedMessageIds: new Set(['direct']) }).lines.join('\n')).not.toContain('Queue')
  })

  it('shows queued submissions immediately above the composer', () => {
    const state = initialTranscript()
    const frame = renderView(state, {
      width: 60,
      height: 24,
      model: 'm',
      input: '',
      inputCursor: 0,
      queuedSubmissions: [
        { text: 'first queued', images: [] },
        { text: 'second\nqueued', images: [] },
      ],
      colors: false,
    })
    const editorStart = composerStart(frame.lines)
    const queue = frame.lines.slice(editorStart - 3, editorStart)
    expect(queue[0]).toMatch(/^  │ Sending · 2 · not yet accepted\s+Alt\+Q manage$/u)
    expect(queue.slice(1)).toEqual([
      '  │ 1  Sending · first queued',
      '  │ 2  Sending · second ↵ queued',
    ])
  })

  it('collapses one queued submission into a single action row', () => {
    const lines = renderQueuedSubmissions([
      { text: 'one queued message', images: [] },
    ], createTheme(false), 48)
    expect(lines[0]).toContain('Sending · not yet accepted')
    expect(lines[0]).toContain('Alt+Q manage')
    expect(visibleWidth(lines[0]!)).toBeLessThanOrEqual(48)
  })

  it('caps and truncates queued submission previews', () => {
    const lines = renderQueuedSubmissions([
      { text: 'one', images: [] },
      { text: 'two', images: [] },
      { text: 'three', images: [] },
      { text: 'four '.repeat(20), images: [] },
    ], createTheme(false), 24)
    expect(lines).toHaveLength(4)
    expect(lines[0]).toContain('Sending · 4')
    expect(lines.join('\n')).not.toContain('│ 1  one')
    expect(lines.every(line => visibleWidth(line) <= 24)).toBe(true)
  })

  it('keeps current Todo work visible inside a bounded tree preview', () => {
    const lines = renderTodos([
      { content: 'done one', status: 'completed' },
      { content: 'done two', status: 'completed' },
      { content: 'done three', status: 'completed' },
      { content: 'done four', status: 'completed' },
      { content: 'done five', status: 'completed' },
      { content: 'current work', status: 'in_progress' },
      { content: 'next task with a long description', status: 'pending' },
    ], createTheme(false), 24)

    expect(lines.map(stripAnsi)).toEqual([
      '  Todos · 5/7',
      '  ├─ … 5 earlier',
      '  ├─ ⟳ current work',
      '  └─ ○ next task with a…',
    ])
    expect(lines.every(line => visibleWidth(line) <= 24)).toBe(true)
  })

  it('anchors the live subagent roster above the composer', () => {
    const frame = renderView(initialTranscript(), {
      width: 60,
      height: 24,
      model: 'deepseek-v4-flash',
      input: '',
      inputCursor: 0,
      colors: false,
      subagents: {
        agents: [{
          id: 'child-1',
          depth: 1,
          label: 'Explore auth',
          phase: 'running',
          activity: [{ text: 'read src/auth.ts', status: 'running' }],
        }],
      },
    })
    const rows = frame.lines.map(stripAnsi)
    const text = rows.join('\n')
    expect(text).toContain('Agents · 1 running · ↑↓ select')
    expect(text).toContain('Explore auth · Running')
    expect(text).not.toContain('read src/auth.ts')
    // `text` is one joined string, so both sides are compared as character
    // offsets; the roster row must come before the composer's label.
    expect(text.indexOf('Agents')).toBeLessThan(text.lastIndexOf('🐳'))
  })

  it('keeps current subagent work visible inside a bounded tree preview', () => {
    const painted = renderSubagents({
      agents: [
        { id: 'a', depth: 1, label: 'done explore', phase: 'completed', activity: [] },
        { id: 'b', depth: 1, label: 'done review', phase: 'completed', activity: [] },
        { id: 'c', depth: 1, label: 'Explore auth', phase: 'running', activity: [{ text: 'read src/auth.ts', status: 'running' }] },
        { id: 'd', depth: 2, label: 'Nested search', phase: 'running', activity: [{ text: 'grep login', status: 'running' }] },
        { id: 'e', depth: 1, label: 'waiting child', phase: 'waiting', activity: [] },
        { id: 'f', depth: 1, label: 'later child', phase: 'waiting', activity: [] },
      ],
    }, createTheme(false), 48)

    const text = painted.map(stripAnsi)
    expect(text[0]).toContain('Agents · 2 running · 2 ready · 2 done')
    expect(text.some(line => line.includes(`${SPINNER[0]} Explore auth · Running`))).toBe(true)
    expect(text.some(line => line.includes(`${SYMBOL.success} waiting child`))).toBe(true)
    expect(text.some(line => line.includes(`${SYMBOL.success} done review`))).toBe(true)
    expect(text.join('\n')).not.toContain(SYMBOL.pending)
    expect(text.some(line => line.includes('Nested search · Running'))).toBe(true)
    expect(painted.every(line => visibleWidth(line) <= 48)).toBe(true)
  })

  it.each([false, true])('shows lifecycle labels without stream or tool details (colors=%s)', (colors) => {
    const agents = [
      { id: 'a', depth: 1, label: '初始化', phase: 'starting' as const, activity: [] },
      { id: 'b', depth: 1, label: '检查🐳', phase: 'running' as const, activity: [{ text: 'thinking', status: 'thinking' as const }] },
      { id: 'c', depth: 1, label: '等候', phase: 'waiting' as const, activity: [{ text: 'read secret-path', status: 'running' as const }] },
      { id: 'd', depth: 1, label: '完成', phase: 'completed' as const, activity: [] },
      { id: 'e', depth: 1, label: '失败', phase: 'error' as const, activity: [] },
    ]
    const text = renderSubagents({ agents }, createTheme(colors), 100).map(stripAnsi).join('\n')
    for (const label of ['Starting', 'Running', 'Ready', 'Done', 'Failed']) expect(text).toContain(label)
    expect(text).not.toContain('thinking')
    expect(text).not.toContain('secret-path')
    for (const width of [1, 12, 24]) {
      expect(renderSubagents({ agents }, createTheme(colors), width).every(line => visibleWidth(line) <= width)).toBe(true)
    }
  })

  it('anchors an inspect banner and marks the open subagent', () => {
    const frame = renderView(initialTranscript(), {
      width: 60,
      height: 24,
      model: 'deepseek-v4-flash',
      input: '',
      inputCursor: 0,
      colors: false,
      subagents: {
        agents: [{
          id: 'child-1',
          depth: 1,
          label: 'Explore auth',
          phase: 'running',
          activity: [{ text: 'read src/auth.ts', status: 'running' }],
        }],
      },
      inspected: { id: 'child-1', label: 'Explore auth', phase: 'running', writable: true },
    })
    const text = frame.lines.map(stripAnsi).join('\n')
    expect(text).toContain(`← ${SPINNER[0]} Explore auth · Running`)
    expect(text).toContain('Enter to send')
    expect(text).toContain('Explore auth')
    expect(frame.cursorVisible).not.toBe(false)
    expect(renderInspectBanner({
      id: 'child-1', label: 'Explore auth', phase: 'completed', writable: false,
    }, createTheme(false), 60)[0]).toContain('Read-only')
    expect(renderInspectBanner({
      id: 'grand-1', name: 'reviewer/checker', label: 'Run tests', phase: 'running', writable: true,
    }, createTheme(false), 80)[0]).toContain('reviewer/checker · Run tests')
    expect(renderSubagents({
      agents: [{ id: 'grand-1', depth: 2, name: 'reviewer/checker', label: 'Run tests', phase: 'waiting', activity: [] }],
    }, createTheme(false), 80).join('\n')).toContain('  reviewer/checker · Run tests · Ready')
    const readonlyFrame = renderView(initialTranscript(), {
      width: 60,
      height: 24,
      model: 'deepseek-v4-flash',
      input: '',
      inputCursor: 0,
      colors: false,
      inspected: { id: 'child-1', label: 'Explore auth', phase: 'completed', writable: false },
    })
    expect(readonlyFrame.cursorVisible).toBe(false)
  })

  it('exposes the full transcript in follow mode for main-screen scrollback', () => {
    let state = initialTranscript()
    for (let i = 0; i < 20; i += 1) {
      state = applyEvent(state, ev('user/message', { source: { kind: 'user' }, content: [{ type: 'text', text: 'line ' + i }] }, i))
    }
    const frame = view(state)
    expect(frame.lines.length).toBeGreaterThan(24)
    expect(frame.liveStart).toBeGreaterThan(0)
    expect(frame.lines[0]).not.toContain('earlier line')
    expect(frame.transcript?.hiddenAbove).toBeGreaterThan(0)
    expect(frame.transcript?.hiddenBelow).toBe(0)
  })

  it('pins live thinking and tools until the turn can fold', () => {
    const assistant = applyStreamChunk(
      initialTranscript(),
      { turn: 1, step: 1, chunk: { type: 'reasoning-delta', index: 0, text: 'thinking' } },
    )
    expect(view(assistant).livePinned).toBe(true)

    const tool = applyEvent(
      initialTranscript(),
      ev('tool/call', { callId: 'call-1', name: 'bash', arguments: '{}' }, 1),
    )
    expect(view(tool).livePinned).toBe(true)
  })

  it('keeps a windowed transcript inside the terminal height with a scroll indicator', () => {
    let state = initialTranscript()
    for (let i = 0; i < 20; i += 1) {
      state = applyEvent(state, ev('user/message', { source: { kind: 'user' }, content: [{ type: 'text', text: 'line ' + i }] }, i))
    }
    const frame = renderView(state, {
      width: 60,
      height: 24,
      model: 'deepseek-v4-flash',
      input: '',
      inputCursor: 0,
      colors: false,
      scrollStart: 1000,
    })
    expect(frame.lines.length).toBeLessThanOrEqual(24)
    expect(frame.lines[0]).toContain('earlier lines')
    expect(frame.lines[0]).toContain('Pg↑')
    const editorStart = composerStart(frame.lines)
    const editorRows = composerRows(frame.lines, editorStart)
    expect(frame.lines[editorStart + editorRows - 1]).toMatch(/^─+$/u)
    expect(frame.transcript?.hiddenBelow).toBe(0)
    expect(frame.transcript?.hiddenAbove).toBeGreaterThan(0)
  })

  it('windows the transcript away from the tail when scrollStart is set', () => {
    let state = initialTranscript()
    for (let i = 0; i < 20; i += 1) {
      state = applyEvent(state, ev('user/message', { source: { kind: 'user' }, content: [{ type: 'text', text: 'mark-' + i }] }, i))
    }
    const tail = view(state)
    // Move the viewport up by a page to exercise windowing.
    const scrolled = renderView(state, {
      width: 60,
      height: 24,
      model: 'deepseek-v4-flash',
      input: '',
      inputCursor: 0,
      colors: false,
      scrollStart: 10,
    })
    const text = scrolled.lines.join('\n')
    expect(scrolled.lines.length).toBeLessThanOrEqual(24)
    expect(text).toContain('later line')
    expect(scrolled.transcript?.hiddenBelow).toBeGreaterThan(0)
    expect(scrolled.transcript?.start).toBeLessThan(tail.transcript?.start ?? 0)
    expect(scrolled.transcript?.start).toBeGreaterThanOrEqual(10)
  })

  it('reuses rendered transcript blocks when only the viewport moves', () => {
    let renders = 0
    let state = initialTranscript()
    const call = new Proxy({ card: 'generic', title: 'cache probe' } as const, {
      get: (target, property, receiver) => {
        if (property === 'title') renders += 1
        return Reflect.get(target, property, receiver)
      },
    })
    state = applyEvent(
      state,
      ev('tool/call', { callId: 'call-cache', name: 'cache_probe', arguments: '{}' }, 1),
      { call },
    )
    const base = {
      width: 60,
      height: 12,
      model: 'm',
      input: '',
      inputCursor: 0,
      colors: false,
    } as const

    renderView(state, { ...base, scrollStart: Number.POSITIVE_INFINITY })
    const firstRenderReads = renders
    renderView(state, { ...base, scrollStart: 0 })

    expect(firstRenderReads).toBeGreaterThan(0)
    expect(renders).toBe(firstRenderReads)
  })

  it('does not scroll-indicate when the transcript fits', () => {
    const state = initialTranscript()
    const frame = view(state)
    expect(frame.lines[0]).not.toContain('earlier line')
  })

  it('paints the lockup header, the ruled editor, and no readline prompt', () => {
    const frame = view(initialTranscript())
    const text = frame.lines.join('\n')
    expect(text).toContain('Into the Unknown')
    expect(text).toContain('omdsh')
    // The composer is ruled above and below rather than enclosed in a box.
    expect(text).toContain('🐳')
    expect(text).not.toContain('╭')
    expect(text).not.toContain('/help all shortcuts')
    expect(text).not.toContain('Recent sessions')
    expect(text).not.toMatch(/(^|\n)> /)
    const editorStart = composerStart(frame.lines)
    const editorRows = composerRows(frame.lines, editorStart)
    expect(frame.lines[editorStart + editorRows - 1]).toMatch(/^─+$/u)
    expect(text).not.toContain('/ commands')
  })

  it('keeps the whale composer minimal and renders a fixed two-line status footer', () => {
    const frame = renderView(initialTranscript(), {
      width: 180,
      height: 24,
      model: 'deepseek-v4-pro',
      reasoningEffort: 'max',
      input: '',
      inputCursor: 0,
      colors: false,
      sessionStats: {
        turns: 1,
        steps: 74,
        llmMs: 1_011_000,
        toolMs: 213_000,
        ttftMs: 88_800,
        ttftSteps: 74,
        decodeMs: 922_500,
        decodeTokens: 73_800,
        inputTokens: 5_900_000,
        outputTokens: 73_800,
        cacheReadTokens: 5_841_000,
        cacheWriteTokens: 0,
      },
    })
    const editorStart = composerStart(frame.lines)
    const editorRows = composerRows(frame.lines, editorStart)
    expect(frame.lines[editorStart]).toContain('🐳')
    expect(frame.lines[editorStart]).not.toContain('deepseek-v4-pro')
    expect(frame.lines[editorStart]).not.toContain('omdsh')
    expect(frame.lines[editorStart]).not.toContain('tok')
    const plain = frame.lines.map(stripAnsi)
    const modelRow = frame.lines.length - 2
    expect(plain[modelRow]).toContain('deepseek-v4-pro · max')
    expect(plain[modelRow]).not.toContain('omdsh')
    expect(plain.at(-1)).toContain('TTFT 1.2s')
    expect(plain.at(-1)).toContain('Cache 99%')
    expect(frame.lines[editorStart + editorRows - 1]).toMatch(/^─+$/u)
    expect(frame.lines).toHaveLength(24)
  })

  it('paints the permission mode on the composer top-right, not the status footer', () => {
    const frame = renderView(initialTranscript(), {
      width: 80,
      height: 20,
      model: 'deepseek-v4-flash',
      input: '',
      inputCursor: 0,
      colors: false,
      sessionControls: { permission: 'danger-full-access' },
    })
    const editorStart = composerStart(frame.lines)
    expect(frame.lines[editorStart]).toContain('🐳')
    expect(frame.lines[editorStart]).toContain('full access')
    expect(frame.lines[editorStart]?.indexOf('🐳') ?? 0).toBeLessThan(frame.lines[editorStart]?.indexOf('full access') ?? 0)
    expect(frame.lines.at(-2)).not.toContain('full access')
  })

  it('shows context and zero-count telemetry before the first turn', () => {
    const frame = renderView(initialTranscript(), {
      width: 120,
      height: 24,
      model: 'deepseek-v4-flash',
      input: '',
      inputCursor: 0,
      colors: false,
      sessionStats: {
        turns: 0,
        steps: 0,
        llmMs: 0,
        toolMs: 0,
        ttftMs: 0,
        ttftSteps: 0,
        decodeMs: 0,
        decodeTokens: 0,
        inputTokens: 0,
        outputTokens: 0,
        cacheReadTokens: 0,
        cacheWriteTokens: 0,
        contextWindow: 1_000_000,
      },
    })
    expect(frame.lines.at(-2)).toContain('deepseek-v4-flash')
    expect(frame.lines.at(-1)).toContain('Ctx 0%')
    expect(frame.lines.at(-1)).not.toContain('0/1M')
  })

  it('replaces the editor with the history-search overlay', () => {
    const frame = renderView(initialTranscript(), {
      width: 60,
      height: 24,
      model: 'm',
      input: 'draft',
      inputCursor: 5,
      colors: false,
      historySearch: {
        query: 'com',
        cursor: 3,
        selected: 0,
        results: ['git commit'],
      },
    })
    const text = frame.lines.join('\n')
    expect(text).toContain('Search History')
    expect(text).toContain('git commit')
    expect(text).toContain('enter select')
    expect(text).not.toContain('draft')
    expect(frame.cursor?.row).toBeGreaterThan(0)
  })

  it('windows long fixed-choice prompt lists around the selection', () => {
    const options = Array.from({ length: 24 }, (_, index) => ({
      label: `skill-${index + 1}`,
      description: `Capability ${index + 1}`,
    }))
    const frame = renderView(initialTranscript(), {
      width: 80,
      height: 24,
      model: 'm',
      input: '',
      inputCursor: 0,
      colors: false,
      promptSelector: {
        request: {
          title: 'Skills · 24 available',
          question: 'Skills are reusable playbooks.',
          options,
          allowCustom: false,
          submitLabel: 'run',
        },
        selected: 12,
        checked: new Set(),
      },
    })
    const text = frame.lines.join('\n')
    expect(text).toContain('skill-13')
    expect(text).toContain('13/24 · scroll for more')
    expect(text).toContain('[ Enter run ]')
    expect(text).not.toContain('skill-1 —')
    expect(composerStart(frame.lines)).toBe(-1)
    expect(frame.cursorVisible).toBe(false)
    expect(frame.lines.length).toBeLessThanOrEqual(24)
  })

  it('renders resume beside the conversation, with the selected preview', () => {
    // A session list is a choice. Taking the frame for two sessions hid the
    // conversation and cost an extra mode to leave; the card keeps the rows, the
    // search field, and now the preview the paged list used to own.
    const frame = renderView(initialTranscript(), {
      width: 80,
      height: 24,
      model: 'm',
      appName: 'omdsh',
      input: '',
      inputCursor: 0,
      colors: false,
      promptSelector: {
        request: {
          title: 'Resume Session',
          question: '',
          presentation: 'card',
          filterable: true,
          allowCustom: false,
          options: [
            {
              label: 'Fix renderer scrolling',
              value: 'session-one',
              preview: 'The scrolling path still feels sluggish.',
              description: '2m ago · 42 events',
              badge: { label: 'done', tone: 'success' },
            },
            { label: 'Review tools view', value: 'session-two', description: '1h ago · 18 events' },
          ],
        },
        selected: 0,
        checked: new Set(),
      },
    })
    const text = frame.lines.join('\n')
    expect(frame.documentRows).not.toBeNull()
    expect(text).toContain('Resume Session')
    expect(text).toContain('Fix renderer scrolling')
    expect(text).toContain('The scrolling path still feels sluggish.')
    // Description and badge both survive the demotion, laid out as the card's
    // own columns rather than the page's dotted run-on.
    expect(text).toContain('2m ago · 42 events')
    expect(text).toContain('done')
  })

  it('paints slash-argument ghost text in the editor', () => {
    const frame = renderView(initialTranscript(), {
      width: 60,
      height: 24,
      model: 'm',
      input: '/help ',
      inputCursor: 6,
      colors: false,
    })
    expect(frame.lines.join('\n')).toContain('full')
    // One column of padding, no side border.
    expect(frame.cursor?.column).toBe(7)
  })

  it('highlights a leading slash command in the editor without restyling its arguments', () => {
    const color = createTheme(true, true)
    const frame = renderView(initialTranscript(), {
      width: 60,
      height: 24,
      model: 'm',
      input: '/copy text',
      inputCursor: 10,
      colors: true,
      colorDepth: 'truecolor',
    })
    const editorStart = composerStart(frame.lines)
    const body = frame.lines[editorStart + 1] ?? ''
    expect(body).toContain(color.bold(color.fg('accent', '/copy')) + ' text')
    expect(stripAnsi(body)).toContain('/copy text')
  })

  it('does not highlight an absolute-path lookalike in the editor', () => {
    const color = createTheme(true, true)
    const frame = renderView(initialTranscript(), {
      width: 60,
      height: 24,
      model: 'm',
      input: '/tmp/foo',
      inputCursor: 8,
      colors: true,
      colorDepth: 'truecolor',
    })
    const editorStart = composerStart(frame.lines)
    const body = frame.lines[editorStart + 1] ?? ''
    expect(body).not.toContain(color.getFgAnsi('accent'))
    expect(stripAnsi(body)).toContain('/tmp/foo')
  })

  it('paints the slash-command popup under the editor', () => {
    const frame = renderView(initialTranscript(), {
      width: 60,
      height: 24,
      model: 'm',
      input: '/',
      inputCursor: 1,
      colors: false,
      autocomplete: {
        items: [
          { value: 'help', label: 'help', description: 'Show available slash commands' },
          { value: 'quit', label: 'q', description: 'Quit the application' },
        ],
        selected: 1,
      },
    })
    const text = frame.lines.join('\n')
    expect(text).toContain('/help')
    expect(text).toContain('/q')
    expect(text).toContain('❯')
    const editorStart = composerStart(frame.lines)
    const editorRows = composerRows(frame.lines, editorStart)
    const popupStart = editorStart + editorRows
    expect(frame.lines.slice(popupStart, -2).join('\n')).toContain('/q')
    expect(frame.cursor?.row).toBeLessThan(frame.lines.length - 1)
    expect(editorRows).toBeGreaterThan(0)
  })

  it('draws the copy picker as the same card every other list uses', () => {
    // It used to be a bespoke overlay: bare rows, its own nine-row hotkey table,
    // and a filter that stayed inactive until `/`. Now it is a prompt.
    const frame = renderView(initialTranscript(), {
      width: 60,
      height: 24,
      model: 'm',
      input: '',
      inputCursor: 0,
      colors: false,
      promptSelector: {
        selected: 0,
        checked: new Set(),
        request: {
          title: 'Copy',
          question: 'Choose what to copy',
          filterable: true,
          allowCustom: false,
          options: [{ label: 'hello from the model', value: 'msg:1', description: '1 line', preview: 'hello from the model' }],
        },
      },
    } as never)
    const text = frame.lines.join('\n')
    expect(text).toContain('Copy')
    expect(text).toContain('hello from the model')
    expect(text).toContain('1 line')
    // The same card owns the filter line: there is no separate overlay chrome.
    expect(text).toContain('Choose what to copy')
    expect(composerStart(frame.lines)).toBe(-1)
  })

  it('omits the editor hit box while settings is open', () => {
    const frame = renderView(initialTranscript(), {
      width: 60,
      height: 24,
      model: 'm',
      input: '',
      inputCursor: 0,
      colors: false,
      settings: { selected: 0, prefs: { theme: 'dark', colors: true, expandTools: false } },
    })
    expect(composerStart(frame.lines)).toBe(-1)
  })

  it('replaces the editor with the docked settings panel above the live footer', () => {
    const frame = renderView(initialTranscript(), {
      width: 60,
      height: 24,
      model: 'm',
      input: 'draft',
      inputCursor: 5,
      colors: false,
      settings: { selected: 0, prefs: { theme: 'dark', colors: true, expandTools: false } },
    })
    const text = frame.lines.join('\n')
    expect(text).toContain('Settings')
    expect(text).toContain('UI language')
    expect(text).toContain('Auto')
    expect(text).toContain('←→ change')
    expect(text).not.toContain('draft')
    expect(frame.lines).toHaveLength(24)
    const panelStart = frame.lines.findIndex(line => /^╭─ .*Settings/.test(line))
    expect(panelStart).toBeGreaterThan(0)
    expect(frame.lines[frame.lines.length - 2]).toContain('m')
    expect(frame.cursorVisible).toBe(false)
    expect(frame.cursor?.row).toBeGreaterThan(panelStart)
  })

  it('applies status-line settings directly to the live footer below docked Settings without duplicating a preview', () => {
    const basePrefs = { theme: 'dark' as const, colors: true }
    const modelIndex = tuiSettingItems(basePrefs).findIndex(item => item.id === 'statusCustomize')
    const focused = renderView(initialTranscript(), {
      width: 100,
      height: 28,
      model: 'deepseek-chat',
      reasoningEffort: 'high',
      pwd: '~/project',
      branch: 'main *1',
      input: '',
      inputCursor: 0,
      colors: true,
      settings: { selected: modelIndex, prefs: basePrefs },
    })
    const plain = focused.lines.map(stripAnsi).join('\n')
    expect(plain).not.toContain('Preview · example data')
    expect(stripAnsi(focused.lines[focused.lines.length - 2]!)).toContain('deepseek-chat')
    const hiddenModel = renderView(initialTranscript(), {
      width: 100,
      height: 28,
      model: 'deepseek-chat',
      reasoningEffort: 'high',
      pwd: '~/project',
      branch: 'main *1',
      input: '',
      inputCursor: 0,
      colors: false,
      statusBar: { density: 'standard', hidden: ['model'] },
      settings: { selected: modelIndex, prefs: { ...basePrefs, statusBar: { density: 'standard', hidden: ['model'] } } },
    })
    expect(hiddenModel.lines[hiddenModel.lines.length - 2]).not.toContain('deepseek-chat')
    expect(hiddenModel.lines[hiddenModel.lines.length - 2]).toContain('high')
  })

  it('keeps short-session transcript anchored above bottom cards instead of jumping to the top', () => {
    const state = applyEvent(initialTranscript(), ev('user/message', {
      source: { kind: 'user' },
      content: [{ type: 'text', text: 'keep me near the card' }],
    }, 1))
    const idle = renderView(state, {
      width: 80,
      height: 40,
      model: 'm',
      input: '',
      inputCursor: 0,
      colors: false,
    })
    const withCard = renderView(state, {
      width: 80,
      height: 40,
      model: 'm',
      input: '',
      inputCursor: 0,
      colors: false,
      promptSelector: {
        request: { title: 'Models', question: 'Choose model', allowCustom: false, options: [{ label: 'deepseek-chat' }] },
        selected: 0,
        checked: new Set(),
      },
    })
    const idleRow = idle.lines.findIndex(line => line.includes('keep me near the card'))
    const cardRow = withCard.lines.findIndex(line => line.includes('keep me near the card'))
    const cardTop = withCard.lines.findIndex(line => line.includes('╭─── Models'))
    expect(idleRow).toBeGreaterThan(15)
    expect(cardRow).toBeGreaterThan(10)
    expect(cardTop - cardRow).toBeLessThanOrEqual(4)
  })

  it('collapses unfocused todos and subagents to single-line summaries on cramped terminals', () => {
    const state: TranscriptState = {
      ...initialTranscript(),
      todos: [
        { content: 'first task', status: 'completed' },
        { content: 'active task', status: 'in_progress' },
        { content: 'third task', status: 'pending' },
      ],
    }
    const frame = renderView(state, {
      width: 80,
      height: 16,
      model: 'm',
      input: '',
      inputCursor: 0,
      colors: false,
      sessionControls: { goal: { phase: 'active', objective: 'Ship fix', roundsStarted: 1, maxGoalRounds: 3 } },
      subagents: {
        agents: [
          { id: 'a1', label: 'worker-1', phase: 'running', depth: 1 },
          { id: 'a2', label: 'worker-2', phase: 'completed', depth: 1 },
        ],
      },
    })
    const text = frame.lines.join('\n')
    expect(text).toContain('Todos · 1/3 · ⟳ active task')
    expect(text).not.toContain('third task')
    expect(text).toContain('Agents · 1 running · 1 done')
    expect(text).not.toContain('worker-1')
  })
})

describe('turn failure row', () => {
  const failed = (): TranscriptState => {
    let state = initialTranscript()
    state = applyEvent(state, ev('turn/start', { turn: 1 }, 1))
    return applyEvent(state, ev('turn/end', {
      turn: 1,
      reason: { kind: 'error', error: { code: 'API_ERROR', message: 'quota exhausted' } },
    }, 2))
  }

  it('holds the failure above the composer until the next submission', () => {
    const state = failed()
    expect(state.turnError).toContain('quota exhausted')

    const lines = view(state).lines.map(stripAnsi)
    // Two rows carry the message: the durable transcript notice near the top of
    // the turn and the fixed row above the composer.
    const rows = lines
      .map((line, index) => ({ line, index }))
      .filter(row => row.line.includes('quota exhausted'))
    expect(rows).toHaveLength(2)
    const fixed = rows[rows.length - 1]!
    const composerRow = composerStart(lines)
    expect(fixed.index).toBeLessThan(composerRow)
    expect(fixed.line).not.toContain('Alt+R')

    // Submitting again clears the fixed row; the durable transcript notice stays.
    const submitted = applyEvent(state, ev(
      'user/message',
      { source: { kind: 'user' }, content: [{ type: 'text', text: 'try again' }] },
      3,
    ))
    expect(submitted.turnError).toBeUndefined()
    expect(view(submitted).lines.map(stripAnsi).some(line => line.includes('quota exhausted'))).toBe(true)
  })

  it('acknowledges the failure on empty continuation without adding a human bubble', () => {
    const state = failed()
    const continued = applyEvent(state, ev('user/message', { source: { kind: 'retry' }, content: [] }, 3))
    expect(continued.turnError).toBeUndefined()
    expect(continued.blocks).toEqual(state.blocks)
    expect(continued.blocks.some(block => block.kind === 'notice' && block.text.includes('quota exhausted'))).toBe(true)
  })

  it('clears the row when a later turn ends without failure', () => {
    let state = failed()
    state = applyEvent(state, ev('turn/start', { turn: 2 }, 4))
    state = applyEvent(state, ev('turn/end', { turn: 2, reason: { kind: 'completed' } }, 5))
    expect(state.turnError).toBeUndefined()
  })

  it('keeps the frame inside its height budget while the row is present', () => {
    expect(view(failed()).lines.length).toBeLessThanOrEqual(24)
  })

  it.each([false, true])('shows the continuation gesture only when actionable (colors=%s)', colors => {
    expect(stripAnsi(renderTurnError('boom', createTheme(colors), 80, true)[0]!)).toContain('Alt+R continue')
    expect(stripAnsi(renderTurnError('boom', createTheme(colors), 80)[0]!)).not.toContain('Alt+R')
  })

  it('drops the retry hint before the message on a narrow terminal', () => {
    const narrow = renderTurnError('boom', createTheme(false), 20, true)
    expect(narrow).toHaveLength(1)
    expect(visibleWidth(narrow[0]!)).toBe(20)
    expect(stripAnsi(narrow[0]!)).not.toContain('Alt+R')
  })
})

describe('focused transcript edges', () => {
  it.each([false, true])('shows the end of an opened call ahead of a long answer (colors=%s)', (colors) => {
    const state = {
      ...initialTranscript(),
      blocks: [
        { kind: 'tool' as const, callId: ToolCallId('focused-call'), name: 'bash', args: '{}', status: 'ok' as const,
          output: Array.from({ length: 30 }, (_, i) => `输出 🐳 ${i}`).join('\n') },
        { kind: 'assistant' as const, turn: 1, step: 1, reasoning: '', streaming: false,
          text: Array.from({ length: 30 }, (_, i) => `answer ${i}`).join('\n') },
      ],
    }
    const options = {
      width: 40, height: 15, model: 'm', input: '', inputCursor: 0, colors,
      focusBlock: 0, expandedTools: new Set(['focused-call']),
    }
    const start = renderView(state, options).lines.map(stripAnsi).join('\n')
    const end = renderView(state, { ...options, focusBlockEdge: 'end' }).lines.map(stripAnsi).join('\n')
    expect(start).toContain('▾ Run command')
    expect(start).not.toContain('Input')
    expect(start).not.toContain('输出 🐳 25')
    expect(end).toContain('输出 🐳 29')
    expect(end).not.toContain('输出 🐳 0')
    expect(end).not.toContain('answer 29')
  })
})

describe('waking turn-trigger notices', () => {
  function runWakingTurn(
    message: { id: string; source: Record<string, unknown>; content: { type: 'text'; text: string }[] },
    target: 'next-turn' | 'next-step' = 'next-turn',
  ): SessionEvent[] {
    return [
      ev('agent/inbox/spliced', { target, start: 0, inserted: [message] }, 1),
      ev('turn/start', { turn: 1 }, 2),
      ev('agent/inbox/spliced', { target, start: 0, removedCount: 1, inserted: [] }, 3),
      ev('user/message', message, 4),
      ev('assistant/message', { turn: 1, step: 1, message: { role: 'assistant', content: [{ type: 'text', text: 'Done.' }] } }, 5),
      ev('turn/end', { turn: 1, reason: { kind: 'completed' } }, 6),
    ]
  }

  it('renders a concise notice for schedule and goal triggers and preserves them on replay', () => {
    const schedule = runWakingTurn({
      id: 'sched-1',
      source: { kind: 'schedule' },
      content: [{ type: 'text', text: 'Check CI status on main' }],
    })
    let live = initialTranscript()
    for (const event of schedule) live = applyEvent(live, event)
    const replayed = replayEvents(schedule)
    expect(replayed.blocks).toEqual(live.blocks)
    expect(live.blocks[0]).toEqual({
      kind: 'notice',
      level: 'info',
      text: 'Automation task · Check CI status on main',
    })

    const goal = replayEvents(runWakingTurn({
      id: 'goal-2',
      source: { kind: 'goal', round: 2 },
      content: [{ type: 'text', text: 'Continue verification\nLine two with details' }],
    }))
    expect(goal.blocks[0]).toEqual({
      kind: 'notice',
      level: 'info',
      text: 'Goal · round 2 · Continue verification',
      detail: 'Continue verification\nLine two with details',
    })
  })

  it.each([
    [{ kind: 'tool-jobs' }, 'Background job'],
    [{ kind: 'agent-message' }, 'Agent message'],
    [{ kind: 'team-message' }, 'Team message'],
    [{ kind: 'cordis-host-runner' }, 'Plugin update'],
    [{ kind: 'webhook', provider: 'github' }, 'GitHub webhook'],
    [{ kind: 'webhook', provider: 'linear' }, 'Webhook'],
    [{ kind: 'subagent-settled', stopReason: 'completed' }, 'Subagent completed'],
    [{ kind: 'subagent-settled', stopReason: 'error' }, 'Subagent failed'],
    [{ kind: 'custom-trigger' }, 'Triggered turn'],
  ] as const)('labels waking source %j as %s', (source, expected) => {
    const state = replayEvents(runWakingTurn({
      id: 'trig-1',
      source: source as Record<string, unknown>,
      content: [{ type: 'text', text: 'Run check' }],
    }))
    expect(state.blocks[0]).toMatchObject({ kind: 'notice', level: 'info', text: `${expected} · Run check` })
  })

  it('renders an idle Step-1 next-step trigger only without a human or next-turn claim, and keeps context injections hidden', () => {
    const idleStep = replayEvents(runWakingTurn({
      id: 'step-1',
      source: { kind: 'schedule' },
      content: [{ type: 'text', text: 'Idle reminder' }],
    }, 'next-step'))
    expect(idleStep.blocks[0]).toMatchObject({ kind: 'notice', text: 'Automation task · Idle reminder' })

    // A human message in the same next-step batch owns the opening; non-human stays hidden.
    const mixedBatch = replayEvents([
      ev('agent/inbox/spliced', {
        target: 'next-step',
        start: 0,
        inserted: [
          { id: 'u1', source: { kind: 'user' }, content: [{ type: 'text', text: 'human prompt' }] },
          { id: 's1', source: { kind: 'schedule' }, content: [{ type: 'text', text: 'side notice' }] },
        ],
      }, 1),
      ev('turn/start', { turn: 1 }, 2),
      ev('agent/inbox/spliced', { target: 'next-step', start: 0, removedCount: 2, inserted: [] }, 3),
      ev('user/message', { id: 'u1', source: { kind: 'user' }, content: [{ type: 'text', text: 'human prompt' }] }, 4),
      ev('user/message', { id: 's1', source: { kind: 'schedule' }, content: [{ type: 'text', text: 'side notice' }] }, 5),
      // Ordinary pre-step context injections never enter the main transcript.
      ev('user/message', { id: 'ctx-1', source: { kind: 'agent-instructions' }, content: [{ type: 'text', text: 'AGENTS.md' }] }, 6),
      ev('user/message', { id: 'ctx-2', source: { kind: 'time-context' }, content: [{ type: 'text', text: '2026-12-26' }] }, 7),
    ])
    expect(mixedBatch.blocks).toEqual([{ kind: 'user', text: 'human prompt' }])
  })
})

describe('windowTranscript', () => {
  const theme = createTheme(false)
  const body = Array.from({ length: 10 }, (_, i) => 'row-' + i)

  it('returns the full body when it fits', () => {
    const win = windowTranscript(body, 20, 0, theme)
    expect(win.lines).toEqual(body)
    expect(win.maxStart).toBe(0)
    expect(win.hiddenAbove).toBe(0)
    expect(win.hiddenBelow).toBe(0)
  })

  it('pins a non-finite start to the tail', () => {
    const win = windowTranscript(body, 5, Number.POSITIVE_INFINITY, theme)
    expect(win.hiddenBelow).toBe(0)
    expect(win.hiddenAbove).toBe(6)
    expect(win.lines[0]).toContain('earlier')
    expect(win.lines.join('\n')).toContain('row-9')
    expect(win.lines.join('\n')).not.toContain('row-0')
    expect(win.start).toBe(win.maxStart)
  })

  it('shows a later-lines marker when scrolled off the tail', () => {
    const tail = windowTranscript(body, 5, Number.POSITIVE_INFINITY, theme)
    const win = windowTranscript(body, 5, tail.maxStart - 1, theme)
    expect(win.hiddenBelow).toBeGreaterThan(0)
    expect(win.lines.some((line) => line.includes('later'))).toBe(true)
    expect(win.start).toBeLessThan(tail.start)
    expect(win.lines.join('\n')).toContain('row-5')
  })

  it('pins start 0 to the top with a later-lines marker', () => {
    const win = windowTranscript(body, 5, 0, theme)
    expect(win.start).toBe(0)
    expect(win.hiddenAbove).toBe(0)
    expect(win.hiddenBelow).toBe(6)
    expect(win.lines[0]).toBe('row-0')
    expect(win.lines[win.lines.length - 1]).toContain('later')
    expect(win.lines.join('\n')).not.toContain('row-9')
  })

  it('clamps start to the tail maximum', () => {
    const win = windowTranscript(body, 5, 99, theme)
    expect(win.start).toBe(win.maxStart)
    expect(win.hiddenBelow).toBe(0)
  })
})


it('keeps successful hooks silent and replays blocking and failed results with their turn', () => {
  const state = initialTranscript()
  const base = { turn: 2, point: 'PreToolUse', handlerId: 'test', durationMs: 10 }
  expect(applyEvent(state, ev('hook/result', { ...base, decision: 'pass', exitCode: 0 }, 1))).toBe(state)
  const blocked = applyEvent(state, ev('hook/result', { ...base, decision: 'block', exitCode: 2, stderrSummary: 'Command blocked' }, 2))
  expect(blocked.blocks.at(-1)).toMatchObject({ kind: 'notice', level: 'error', process: { turn: 2 } })
  expect(blocked.blocks.at(-1)).toHaveProperty('text', expect.stringContaining('Command blocked'))
  const result = applyEvent(state, ev('hook/result', { ...base, decision: 'stop' }, 3))
  expect(result.blocks.at(-1)).toMatchObject({ kind: 'notice', level: 'warning' })
})

describe('human guidance display', () => {
  it.each(['en', 'zh-CN'] as const)('replays both pending queues from a stopped log before handle disposal in %s', language => {
    const events = [
      ev('turn/start', { turn: 1 }, 1),
      ev('agent/inbox/spliced', { target: 'next-step', start: 0, inserted: [
        { id: 's', source: { kind: 'user' }, content: [{ type: 'text', text: 'Queue · next turn 中文 🐳' }] },
      ] }, 2),
      ev('agent/inbox/spliced', { target: 'next-turn', start: 0, inserted: [
        { id: 'q', source: { kind: 'user' }, content: [{ type: 'text', text: 'long'.repeat(40) }] },
      ] }, 3),
      ev('turn/end', { turn: 1, reason: { kind: 'failed', message: 'failed' } }, 4),
    ]
    const live = events.reduce((state, event) => applyEvent(state, event), initialTranscript())
    const resumed = replayEvents(events)
    expect(resumed.nextStepInbox).toEqual(live.nextStepInbox)
    expect(resumed.nextTurnInbox).toEqual(live.nextTurnInbox)
    for (const width of [24, 60, 120]) {
      const frame = renderView(resumed, { width, height: 24, model: 'm', input: '', inputCursor: 0, colors: false, language })
      expect(frame.lines.every(line => visibleWidth(line) <= width)).toBe(true)
      if (width === 120) {
        expect(frame.lines.join('\n')).toContain(language === 'en' ? 'Steer · next step' : '插话 · 下一步')
        expect(frame.lines.join('\n')).toContain('Queue · next turn 中文 🐳')
      }
    }
  })

  it('distinguishes durable next-step guidance from follow-up queue and hides it when claimed', () => {
    const guide = ev('agent/inbox/spliced', { target: 'next-step', start: 0, inserted: [
      { id: 'steer', source: { kind: 'user' }, content: [{ type: 'text', text: '纠正 🐳 now' }] },
      { id: 'context', source: { kind: 'tool', name: 'context' }, content: [{ type: 'text', text: 'internal context' }] },
    ] }, 1)
    const queued = ev('agent/inbox/spliced', { target: 'next-turn', start: 0, inserted: [
      { id: 'next', source: { kind: 'user' }, content: [{ type: 'text', text: 'next task' }] },
    ] }, 2)
    const state = replayEvents([guide, queued])
    expect(state).toEqual(applyEvent(applyEvent(initialTranscript(), guide), queued))
    const rendered = view(state).lines.join('\n')
    expect(rendered).toContain('Steer · next step · 纠正 🐳 now')
    expect(rendered).toContain('Queue · next turn · next task')
    expect(rendered).not.toContain('internal context')
    const claimed = applyEvent(state, ev('agent/inbox/spliced', { target: 'next-step', start: 0, removedCount: 2, inserted: [] }, 3))
    expect(view(claimed).lines.join('\n')).not.toContain('Steer · next step')
    for (const width of [12, 24, 80]) {
      const frame = renderView(state, { width, height: 24, model: 'm', input: '', inputCursor: 0, colors: false })
      for (const line of frame.lines) expect(visibleWidth(line)).toBeLessThanOrEqual(width)
    }
  })
})

describe('notice-shaped plugin injections', () => {
  it('renders a shared-output notice as a transcript row', () => {
    // The model already knows what was injected, so a transcript that hides it
    // diverges from the conversation: resuming would show an answer whose cause
    // is missing. These injections carry `form: 'notice'` precisely so the
    // surface can draw them.
    const state = applyEvent(initialTranscript(), ev('user/message', {
      source: { kind: 'omdsh-terminal', form: 'notice', summary: 'Shared output from Shell.' },
      content: [{ type: 'text', text: 'The user shared terminal output from Shell · `ls`: a.txt' }],
    }, 1))
    const notice = state.blocks.find(block => block.kind === 'notice')
    expect(notice).toMatchObject({ kind: 'notice', level: 'info' })
    expect(notice?.kind === 'notice' ? notice.text : '').toContain('a.txt')
    // It is not a human prompt: no user bubble is fabricated.
    expect(state.blocks.some(block => block.kind === 'user')).toBe(false)
  })

  it('still hides unreviewed model-input injections', () => {
    // Runtime context and skill catalogs reach the surface as user-role messages
    // without the notice form; they are model input, not conversation.
    const state = applyEvent(initialTranscript(), ev('user/message', {
      source: { kind: 'omdsh-runtime-context' },
      content: [{ type: 'text', text: 'workspace facts the model needs' }],
    }, 1))
    expect(state.blocks).toHaveLength(0)
  })
})
import { formatToolsText } from '../chrome/tools-list.ts'
import { findInRows, highlightMatches } from './prompt-selector.ts'
import { buildCopyTargets } from './copy-targets.ts'
import type { TuiPrompt } from '../definition.ts'
import type { Block } from './event-views.ts'

describe('find in a rendered document', () => {
  it('reports every hit in display cells, not string indexes', () => {
    // The document has no source model, so the rows are the document. CJK text
    // must not shear: a "hit" measured in string indexes lands mid-glyph.
    const rows = ['  Reads files', '  读取文件与目录', '  reads again 读取']
    const matches = findInRows(rows, '读取')
    expect(matches.map(match => match.row)).toEqual([1, 2])
    // Row 1 starts after two indent cells; row 2 after "  reads again ".
    expect(matches[0]).toMatchObject({ start: 2, width: 4 })
    expect(matches[1]?.start).toBe(14)
    expect(findInRows(rows, 'READS').map(match => match.row)).toEqual([0, 2])
    expect(findInRows(rows, '   ')).toEqual([])
  })

  it('paints only the matched cells and leaves the rest of the row alone', () => {
    const line = '  run /settings, /set now'
    const painted = highlightMatches(line, [{ start: 6, width: 9 }], createTheme(true))
    expect(stripAnsi(painted)).toBe(stripAnsi(line))
    expect(painted).not.toBe(line)
    // Only the hit is wrapped in a style; the plain text is unchanged.
    expect(painted).toMatch(/\u001b\[[0-9;]*m/u)
    expect(visibleWidth(painted)).toBe(visibleWidth(line))
  })
})

describe('copying a side answer', () => {
  it('offers the pane text first, because it is what the reader just read', () => {
    // The pane is not a transcript block, so /copy could not reach it: the answer
    // had no way out of the terminal.
    const items = buildCopyTargets(
      [{ kind: 'assistant', turn: 1, step: 1, text: 'the main answer', reasoning: '' }],
      undefined,
      { question: 'why did the build fail?', text: 'The lockfile changed.' },
    )
    expect(items[0]).toMatchObject({ text: 'The lockfile changed.', copyMessage: 'side answer' })
    expect(items[0]?.hint).toContain('side answer')
    expect(items[0]?.label).toBe('why did the build fail?')
    // The transcript is still there behind it.
    expect(items.some(item => item.text === 'the main answer')).toBe(true)
  })

  it('ignores a pane with no finished answer', () => {
    const blocks = [{ kind: 'assistant', turn: 1, step: 1, text: 'the main answer', reasoning: '' }] as Block[]
    expect(buildCopyTargets(blocks, undefined, { question: 'q', text: '   ' })[0]?.text).toBe('the main answer')
    expect(buildCopyTargets(blocks)[0]?.text).toBe('the main answer')
  })
})

describe('whether a list takes the screen', () => {
  const frame = (request: Partial<TuiPrompt>) => {
    const drawn = renderView(initialTranscript(), {
      width: 90, height: 20, model: 'm', input: '', inputCursor: 0, colors: false, appName: 'omdsh',
      promptSelector: { request: { title: 'Scheduled tasks', question: 'Choose the reminder', allowCustom: false, ...request } as TuiPrompt, selected: 0, checked: new Set() },
    })
    return { text: drawn.lines.map(stripAnsi).join('\n'), fullScreen: drawn.documentRows === null }
  }

  it('keeps a short list beside the conversation it interrupted', () => {
    // /schedule with two reminders is a choice, not a document: taking the whole
    // frame for it hid the conversation and cost two extra surfaces to leave.
    const drawn = frame({
      presentation: 'card',
      options: [
        { label: 'Check CI', value: '1', description: 'every 900s · next in 12m' },
        { label: 'Standup', value: '2', description: 'daily 09:00 · next in 3h' },
      ],
    })
    expect(drawn.fullScreen).toBe(false)
    expect(drawn.text).toContain('Check CI')
    expect(drawn.text).toContain('Standup')
  })

  it('keeps a long list in the card too, windowed', () => {
    // A long list is still a list: the card windows it and filters by typing.
    const drawn = frame({
      presentation: 'card',
      options: Array.from({ length: 12 }, (_, at) => ({ label: `item ${at}`, value: String(at) })),
    })
    expect(drawn.fullScreen).toBe(false)
    expect(drawn.text).toContain('item 0')
    expect(drawn.text).toContain('/12 · scroll for more')
  })

  it('draws the selected preview in the card', () => {
    const drawn = frame({ presentation: 'card', options: [{ label: 's1', value: '1', preview: 'last words of the session' }] })
    expect(drawn.fullScreen).toBe(false)
    expect(drawn.text).toContain('last words of the session')
  })

  it.each([[80, 24], [60, 20]])('keeps a five-row summary settings card usable at %sx%s', (width, height) => {
    const request: TuiPrompt = {
      title: 'Computer use', question: '', allowCustom: false,
      summary: [
        { label: 'Status', value: 'Enabled', tone: 'success' },
        { label: 'System mouse and keyboard', value: 'Blocked (default)', tone: 'muted' },
        { label: 'Accessibility', value: 'Not granted', tone: 'warning' },
        { label: 'Screen Recording', value: 'Allowed', tone: 'success' },
        { label: 'Helper application', value: 'DSH Computer Use.app' },
      ],
      detail: 'Restart the helper after changing Screen Recording.',
      options: [
        { label: 'Request Accessibility permission', value: 'req', group: 'System permissions' },
        { label: 'Open Accessibility settings', value: 'open', group: 'System permissions' },
        { label: 'Open Screen Recording settings', value: 'screen', group: 'System permissions' },
        { label: 'System mouse and keyboard', value: 'input', group: 'Access control', badge: { label: 'Blocked', tone: 'muted' } },
        { label: 'Saved application permissions', value: 'apps', group: 'Access control', badge: { label: 'None', tone: 'muted' } },
        { label: 'Refresh status', value: 'refresh', group: 'Access control' },
        { label: 'Disable Computer use', value: 'toggle', group: 'Enable / disable', tone: 'danger', badge: { label: 'Unload tools', tone: 'error' } },
        { label: 'Back', value: 'back', tone: 'muted' },
      ],
    }
    const drawn = renderView(initialTranscript(), {
      width, height, model: 'm', input: '', inputCursor: 0, colors: false, appName: 'omdsh',
      promptSelector: { request, selected: 0, checked: new Set() },
    })
    expect(drawn.lines).toHaveLength(height)
    expect(drawn.lines.every(line => visibleWidth(line) <= width)).toBe(true)
    const text = drawn.lines.map(stripAnsi).join('\n')
    expect(text).toContain('Status')
    expect(text).toContain('System permissions')
    const visibleOptions = request.options!.filter(option => text.includes(option.label))
    expect(visibleOptions.length).toBeGreaterThanOrEqual(3)
  })

  it('says why the list is empty and what to press instead', () => {
    // Demoting a list must not drop the sentence that explains the empty state.
    const drawn = frame({ presentation: 'card', options: [], emptyText: 'No archived sessions. Alt+V shows archived sessions.' })
    expect(drawn.text).toContain('No archived sessions')
  })
})

describe('user text in the transcript', () => {
  it.each([false, true])('aligns every line of a submitted multiline message (colors=%s)', colors => {
    const text = '1. 没问题\n2. 往后方\n3. 可以直接开工'
    const state = applyEvent(initialTranscript(), ev('user/message', {
      source: { kind: 'user' }, content: [{ type: 'text', text }],
    }, 1))
    expect(state.blocks[0]).toMatchObject({ kind: 'user', text })
    const rows = blockLines(state.blocks[0]!, createTheme(colors), 40).map(stripAnsi)
    expect(rows.slice(1, -1).map(row => row.trimEnd())).toEqual([
      '  1. 没问题', '  2. 往后方', '  3. 可以直接开工',
    ])
    expect(rows.every(row => visibleWidth(row) === 40)).toBe(true)
  })

  it.each([false, true])('pads wrapped rows and preserves explicit indentation, blank lines and mentions (colors=%s)', colors => {
    const theme = createTheme(colors)
    for (const width of [20, 40]) {
      const text = '中文🐳é'.repeat(20) + '\n    indented\n\n@src/very-long-file-name.ts'
      const rows = blockLines({ kind: 'user', text }, theme, width).map(stripAnsi)
      expect(rows.every(row => visibleWidth(row) === width)).toBe(true)
      expect(rows.every(row => row.startsWith('  ') && row.endsWith('  '))).toBe(true)
      expect(rows.some(row => row.trimEnd() === '      indented')).toBe(true)
      expect(rows.slice(1, -1).some(row => row.trim() === '')).toBe(true)
      expect(rows.map(row => row.trim()).join('')).toBe(text.replaceAll(/\s/gu, ''))
    }
  })

  it('draws a pasted credential masked and keeps the words around it', () => {
    // A terminal is shown to other people. The stored message keeps the key —
    // the model still needs it — so only the drawn form is masked.
    const key = 'sk-proj-9f3a2b7c1d4e5f60718293a4b5c6d7e8'
    const rows = renderView(
      { ...initialTranscript(), blocks: [{ kind: 'user', text: `use ${key} please` }], turn: 1, status: 'idle' } as never,
      { width: 80, height: 20, model: 'm', input: '', inputCursor: 0, colors: false },
    ).lines.map(stripAnsi).join('\n')
    expect(rows).toContain('sk-proj-')
    expect(rows).not.toContain('9f3a2b7c')
    expect(rows).toContain('use ')
    expect(rows).toContain('please')
  })

  it('leaves an ordinary message exactly as written', () => {
    const rows = renderView(
      { ...initialTranscript(), blocks: [{ kind: 'user', text: 'explain the sk-learn pipeline' }], turn: 1, status: 'idle' } as never,
      { width: 80, height: 20, model: 'm', input: '', inputCursor: 0, colors: false },
    ).lines.map(stripAnsi).join('\n')
    expect(rows).toContain('explain the sk-learn pipeline')
  })
})

it.each([false, true])('keeps a selected child visible beyond the preview and labels attention (colors=%s)', colors => {
  const agents = Array.from({ length: 14 }, (_, i) => ({ id: String(i), label: `Worker ${i}🐳`, phase: 'waiting' as const, depth: 1, activity: [] }))
  const rows = renderSubagents({ agents }, createTheme(colors), 70, 0, undefined, 12)
  expect(rows.map(stripAnsi).join('\n')).toContain('❯ ✔ Worker 12🐳 · Ready')
  for (const width of [8, 24, 70]) {
    const lines = renderSubagents({ agents: [{ ...agents[0]!, needsApproval: true, phase: 'stopped' }] }, createTheme(colors), width)
    expect(lines.every(line => visibleWidth(line) <= width)).toBe(true)
    if (width === 70) expect(lines.map(stripAnsi).join('\n')).toContain('Needs approval')
  }
})

it.each([false, true])('shows only the child inbox with actions when writable=%s', writable => {
  const state = replayEvents([
    ev('agent/inbox/spliced', { target: 'next-turn', start: 0, inserted: [
      { id: 'child-q', source: { kind: 'user' }, content: [{ type: 'text', text: 'child next turn' }] },
    ], deleted: [] }, 1),
    ev('agent/inbox/spliced', { target: 'next-step', start: 0, inserted: [
      { id: 'child-s', source: { kind: 'user' }, content: [{ type: 'text', text: 'child next step' }] },
    ], deleted: [] }, 2),
  ])
  const frame = renderView(state, { width: 100, height: 30, model: 'm', input: '', inputCursor: 0,
    inspected: { id: 'child', label: 'Child', phase: 'running', writable },
    queuedSubmissions: [{ text: 'parent unsent message', images: [] }],
  })
  const text = frame.lines.map(stripAnsi).join('\n')
  expect(text).toContain('child next turn')
  expect(text).toContain('child next step')
  expect(text).not.toContain('parent unsent message')
  expect(text.includes('Alt+Q manage')).toBe(writable)
  expect(text.includes('Alt+Up recall')).toBe(writable)
})

it.each([24, 48, 80])('labels recovered input without overflowing %s cells', width => {
  const lines = renderQueuedSubmissions([
    { text: '/plan 中文 🐳 ' + 'x'.repeat(100), images: [], recovered: true },
    { text: 'fresh', images: [] },
  ], createTheme(false), width)
  expect(lines.join('\n')).toContain('Recovered')
  expect(lines.every(line => visibleWidth(line) <= width)).toBe(true)
})

describe('readable compaction checkpoints', () => {
  const events = (id: string, text: string) => [
    ev('compaction/start', { compactionId: id, turn: null }, 1),
    ev('compaction/summary', { compactionId: id, summary: [{ type: 'text', text }], shadowedSeqs: [1, 2], shadowedTokenCount: 100 }, 2),
    ev('compaction/end', { compactionId: id, turn: null }, 3),
  ]
  it('retains separate summaries across cycles and reconstructs them on resume', () => {
    const log = [...events('a', 'first 中文 🐳'), ...events('b', 'second')]
    const state = replayEvents(log)
    expect(state.blocks.filter(block => block.kind === 'notice').map(block => block.detail)).toEqual(['first 中文 🐳', 'second'])
    expect(log.reduce((state, event) => applyEvent(state, event), initialTranscript()).blocks).toEqual(state.blocks)
  })
  it.each([false, true])('folds details with the shared gesture and keeps padding (colors=%s)', colors => {
    const block = replayEvents(events('a', '## Kept context\n\n中文 🐳 é ' + 'x'.repeat(90))).blocks[0]!
    const theme = createTheme(colors)
    const folded = blockLines(block, theme, 44).map(stripAnsi)
    expect(folded.join('\n')).not.toContain('Kept context')
    const expanded = blockLines(block, theme, 44, { expandedOutput: true }).map(stripAnsi)
    expect(expanded.join('\n')).toContain('Kept context')
    expect(expanded.every(line => visibleWidth(line) <= 44)).toBe(true)
    expect(expanded.filter(line => line.includes('中文')).every(line => line.startsWith('  '))).toBe(true)
  })
})
