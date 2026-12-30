/**
 * Transcript fold: SessionEvent/StreamDelta -> TranscriptState.
 *
 * applyEvent is the single writer of TranscriptState; replayEvents folds an
 * immutable log without repeatedly copying its growing block array. Both are
 * pure so the whole fold is testable without a terminal. Rendering lives in
 * transcript-render.ts; consumers keep importing this module, which re-exports
 * both halves.
 * @module @agi-fans/dsh-tui
 */

import type {} from '@deepseek-ai/dsh-agent'
import type {} from '@deepseek-ai/dsh-hook-protocol'
import type {} from '@deepseek-ai/dsh-commands'
import type {} from '@deepseek-ai/dsh-compaction'
import type {} from '@deepseek-ai/dsh-llm-retry/types'
import type {} from '@deepseek-ai/dsh-tool-todo'
import type {} from '@deepseek-ai/dsh-tool-registry-ptc/types'
import type {} from '@deepseek-ai/dsh-workspace-changes'
import type {} from '../runtime/approval-rules.ts'
import type { ContentBlock, ToolCallId } from '@deepseek-ai/dsh-llm'
import type { SessionEvent } from '@deepseek-ai/dsh-session'
import { pluginRecordOf } from '@deepseek-ai/dsh-session-store'
import type { WorkspaceChangesSummary } from '@deepseek-ai/dsh-workspace-changes'
import type { TuiToolPresentation } from '../chrome/tool-renderers.ts'
import { formatTokens } from '../chrome/status-line.ts'
import {
  contentToReasoning,
  contentToText,
  firstImage,
  initialTranscript,
  prettyArgs,
  type Block,
  type StreamDelta,
  type TranscriptState,
  type WorkspaceBlock,
} from './transcript-types.ts'

export * from './transcript-types.ts'
export * from './transcript-render.ts'

function isRetryNotice(block: Block | undefined): boolean {
  return block?.kind === 'notice' && block.level === 'info' && block.text.startsWith('retrying ')
}

function formatRetryNotice(event: Extract<SessionEvent, { type: 'llm/retry' }>): string {
  const budget = event.data.mode === 'always'
    ? `${event.data.retry}`
    : `${event.data.retry}/${event.data.maxRetries}`
  return `retrying ${event.data.failure.code} (${budget})`
}

function dropRetryNotice(blocks: Block[]): void {
  if (isRetryNotice(blocks[blocks.length - 1])) blocks.pop()
}

const MAX_TOKENS_NOTICE = 'Output token limit reached before the response completed. Send “continue” to resume.'
const MAX_TOKENS_TOOL_NOTICE = 'Output token limit reached. A partial tool call was not executed because its arguments may be incomplete. Send “continue” to resume.'
const INTERRUPTED_NOTICE = 'Session was interrupted before completion.'
const INTERRUPTED_TOOL_NOTICE = 'Session was interrupted before completion. A partial tool call was not executed.'
const UNFINISHED_TOOL_OUTPUT = 'No durable tool result was recorded before the turn ended. The tool\'s outcome is unknown.'

/** Render a persisted late-answer batch without exposing its transport envelope. */
function questionReplyText(text: string): string {
  const record = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null
  try {
    const payload: unknown = JSON.parse(text)
    if (!record(payload) || !Array.isArray(payload.answers) || !Array.isArray(payload.questions)) return text
    const questions = payload.questions
    const lines = payload.answers.flatMap((answer: unknown) => {
      if (!record(answer) || typeof answer.id !== 'string' || !Array.isArray(answer.selected)
        || !answer.selected.every((value: unknown) => typeof value === 'string')) return []
      const question: unknown = questions.find((item: unknown) => record(item) && item.id === answer.id)
      const title = record(question) && typeof question.question === 'string' ? question.question : answer.id
      const values: string[] = [...answer.selected]
      if (typeof answer.custom === 'string' && answer.custom !== '') values.push(answer.custom)
      return [`${title}\n${values.length === 0 ? 'Skipped' : values.join(', ')}`]
    })
    return lines.length === 0 ? text : `Answer to pending question\n\n${lines.join('\n\n')}`
  } catch {
    return text
  }
}

const MAX_TRIGGER_PREVIEW_CHARS = 80

/** Label a waking non-human turn trigger from its recorded Harness source. */
function turnTriggerTitle(source: Record<string, unknown>): string {
  const kind = typeof source.kind === 'string' ? source.kind : ''
  switch (kind) {
    case 'schedule': return 'Automation task'
    case 'goal': return typeof source.round === 'number' ? `Goal · round ${source.round}` : 'Goal'
    case 'tool-jobs': return 'Background job'
    case 'agent-message': return 'Agent message'
    case 'team-message': return 'Team message'
    case 'cordis-host-runner': return 'Plugin update'
    case 'webhook': return source.provider === 'github' ? 'GitHub webhook' : 'Webhook'
    case 'subagent-settled': {
      switch (source.stopReason) {
        case 'completed': return 'Subagent completed'
        case 'aborted': return 'Subagent aborted'
        case 'error': return 'Subagent failed'
        case 'max-tokens': return 'Subagent hit token limit'
        case 'refusal': return 'Subagent refused'
        default: return 'Subagent settled'
      }
    }
    default: return 'Triggered turn'
  }
}

/** Extract the settlement body (closing text and/or provider diagnostic) from a notice's content blocks. */
function subagentSettlementOutcome(content: readonly { readonly type: string; readonly text?: string }[]): string | undefined {
  const texts = content.flatMap(block => block.type === 'text' && typeof block.text === 'string' && block.text !== '' ? [block.text] : [])
  const rest = texts.slice(1)
  if (rest.length === 0) return undefined
  const outcome = rest[0] === 'Its closing message:' ? rest.slice(1).join('\n') : rest.join('\n')
  return outcome === '' ? undefined : outcome
}

/** Build a single-line waking-trigger notice with optional Ctrl+O detail. */
function formatTurnTriggerNotice(source: unknown, content: string): { text: string; detail?: string } {
  const record = typeof source === 'object' && source !== null && !Array.isArray(source)
    ? source as Record<string, unknown>
    : {}
  const title = turnTriggerTitle(record)
  const trimmed = content.trim()
  if (trimmed === '') return { text: title }
  const firstLine = trimmed.split('\n').map(line => line.trim()).find(Boolean) ?? ''
  const compact = firstLine.replace(/\s+/gu, ' ')
  const clipped = compact.length > MAX_TRIGGER_PREVIEW_CHARS
    ? compact.slice(0, MAX_TRIGGER_PREVIEW_CHARS - 1).trimEnd() + '…'
    : compact
  const hasDetail = trimmed.includes('\n') || compact.length > MAX_TRIGGER_PREVIEW_CHARS
  return {
    text: clipped === '' ? title : `${title} · ${clipped}`,
    ...(hasDetail ? { detail: trimmed } : {}),
  }
}

const COMPACTED_NOTICE_PREFIX = 'Context compacted'
const TRIMMED_NOTICE_PREFIX = 'Context trimmed'

/** One-line condensation record: what the model's view lost and how much. */
function compactionNoticeText(action: 'compacted' | 'trimmed', events: number, tokens: number): string {
  const parts: string[] = []
  if (events > 0) parts.push(`${events} ${action === 'compacted' ? 'events' : 'results'}`)
  if (tokens > 0) parts.push(`${formatTokens(tokens)} tokens condensed`)
  const head = action === 'compacted' ? COMPACTED_NOTICE_PREFIX : TRIMMED_NOTICE_PREFIX
  return parts.length === 0 ? head : `${head} · ${parts.join(' · ')}`
}

function isCompactionNotice(block: Block | undefined): boolean {
  return block?.kind === 'notice'
    && block.detail === undefined
    && block.text.startsWith(TRIMMED_NOTICE_PREFIX)
}

/** A summary supersedes a preceding trim notice; earlier checkpoints stay readable. */
function dropCompactionNotice(blocks: Block[]): void {
  if (isCompactionNotice(blocks[blocks.length - 1])) blocks.pop()
}

interface ReplayIndexes {
  readonly toolByCallId: Map<string, number>
  readonly runningTools: Set<number>
}

function isMutableAttemptBlock(block: Block, turn: number, step?: number): boolean {
  if (block.kind === 'assistant') {
    return block.streaming && block.turn === turn && (step === undefined || block.step === step)
  }
  return block.kind === 'tool' && block.partial === true
}

/** Drop trailing live mutable rows from a failed attempt and keep replay indexes aligned. */
function hideFailedAttempt(
  blocks: Block[],
  turn: number,
  step: number | undefined,
  indexes?: ReplayIndexes,
): void {
  while (blocks.length > 0) {
    const last = blocks[blocks.length - 1]
    if (last === undefined) break
    if (isRetryNotice(last)) {
      blocks.pop()
      continue
    }
    if (!isMutableAttemptBlock(last, turn, step)) break
    blocks.pop()
    if (last.kind === 'tool') indexes?.toolByCallId.delete(last.callId)
  }
}

/** Remove streamed tool previews that never became durable tool/call events. */
function dropPartialToolPreviews(blocks: Block[], indexes?: ReplayIndexes): boolean {
  let removed = false
  for (let index = blocks.length - 1; index >= 0; index -= 1) {
    const block = blocks[index]
    if (block?.kind !== 'tool' || block.partial !== true) continue
    blocks.splice(index, 1)
    removed = true
  }
  if (removed && indexes !== undefined) {
    indexes.toolByCallId.clear()
    for (const [index, block] of blocks.entries()) {
      if (block.kind === 'tool') indexes.toolByCallId.set(block.callId, index)
    }
  }
  return removed
}

/** Preserve dispatched calls for audit while ensuring none remain visually active after a turn. */
function settleUnfinishedToolCalls(blocks: Block[], indexes?: ReplayIndexes): void {
  const pending = indexes === undefined ? blocks.keys() : indexes.runningTools.values()
  for (const index of pending) {
    const block = blocks[index]!
    if (block.kind !== 'tool' || block.status !== 'running' || block.partial === true) continue
    blocks[index] = {
      ...block,
      status: 'error',
      output: block.output === '' ? UNFINISHED_TOOL_OUTPUT : block.output,
    }
  }
  indexes?.runningTools.clear()
}

/** Replace the trailing streaming block with a settled one, or append. */
function editableBlocks(state: TranscriptState, mutable: boolean): Block[] {
  return mutable ? state.blocks as Block[] : state.blocks.slice()
}

/**
 * Index of the changed-file block already appended for one turn.
 *
 * The Harness may re-announce a turn (a late snapshot, or a second pass over
 * the same top-level turn), and the latest event for a turn replaces earlier
 * ones, so the fold updates in place instead of stacking duplicates.
 * @param blocks - current display blocks.
 * @param turn - the turn the event names.
 * @returns the block index, or -1 when the turn has no block yet.
 */
function findWorkspaceBlock(blocks: readonly Block[], turn: number): number {
  return blocks.findIndex(block => block.kind === 'workspace' && block.turn === turn)
}

function settleAssistant(
  state: TranscriptState,
  turn: number,
  step: number,
  text: string,
  reasoning: string,
  interrupted: boolean,
  mutable: boolean,
): TranscriptState {
  const blocks = editableBlocks(state, mutable)
  dropRetryNotice(blocks)
  const settled: Block = {
    kind: 'assistant',
    turn,
    step,
    text,
    reasoning,
    streaming: false,
    ...(interrupted ? { interrupted: true } : {}),
  }
  let streamingIndex = -1
  // Replay contains durable events only; streaming blocks are introduced by
  // applyStreamChunk, never by the log. Live settlement still searches for them.
  for (let index = mutable ? -1 : blocks.length - 1; index >= 0; index -= 1) {
    const candidate = blocks[index]
    if (candidate?.kind === 'assistant' && candidate.streaming && candidate.turn === turn && candidate.step === step) {
      streamingIndex = index
      break
    }
  }
  if (streamingIndex >= 0) {
    blocks[streamingIndex] = settled
  } else if (text !== '' || reasoning !== '') {
    blocks.push(settled)
  }
  return { ...state, blocks }
}


/**
 * Fold one live assistant stream chunk into the transcript state. Durable
 * settlement still arrives as `assistant/message` (or `assistant/attempt`
 * for a committed attempt with no surface message) on the session log.
 */
export function applyStreamChunk(state: TranscriptState, delta: StreamDelta): TranscriptState {
  const { turn, step, chunk } = delta
  if (chunk.type === 'text-delta') {
    const blocks = editableBlocks(state, false)
    dropRetryNotice(blocks)
    const last = blocks[blocks.length - 1]
    if (last?.kind === 'assistant' && last.streaming && last.turn === turn && last.step === step) {
      blocks[blocks.length - 1] = { ...last, text: last.text + chunk.text }
    } else {
      blocks.push({ kind: 'assistant', turn, step, text: chunk.text, reasoning: '', streaming: true })
    }
    return { ...state, blocks }
  }
  if (chunk.type === 'reasoning-delta') {
    const blocks = editableBlocks(state, false)
    dropRetryNotice(blocks)
    const last = blocks[blocks.length - 1]
    if (last?.kind === 'assistant' && last.streaming && last.turn === turn && last.step === step) {
      blocks[blocks.length - 1] = { ...last, reasoning: last.reasoning + chunk.text }
    } else {
      blocks.push({ kind: 'assistant', turn, step, text: '', reasoning: chunk.text, streaming: true })
    }
    return { ...state, blocks }
  }
  if (chunk.type === 'tool-call-delta') {
    const blocks = editableBlocks(state, false)
    dropRetryNotice(blocks)
    const index = blocks.findLastIndex(block => block.kind === 'tool' && block.callId === chunk.id)
    const existing = blocks[index]
    if (existing?.kind === 'tool') {
      blocks[index] = {
        ...existing,
        name: chunk.name ?? existing.name,
        args: existing.args + chunk.argumentsDelta,
        partial: true,
      }
    } else {
      blocks.push({
        kind: 'tool', callId: chunk.id, name: chunk.name ?? 'tool',
        args: chunk.argumentsDelta, status: 'running', output: '', partial: true, turn,
      })
    }
    return { ...state, blocks }
  }
  return state
}

/**
 * Fold one session-log event into the transcript state.
 * @param state - prior state.
 * @param event - the appended session event.
 * @param presentation - tool presentation resolved for this event, when any.
 * @param workspace - host-served changed-file summary for a `workspace/changes`
 *   event; absent when the plugin is not mounted or the recorder is gone.
 * @returns the next state.
 */
export function applyEvent(
  state: TranscriptState,
  event: SessionEvent,
  presentation?: TuiToolPresentation,
  workspace?: WorkspaceChangesSummary,
): TranscriptState {
  return foldEvent(state, event, presentation, false, undefined, workspace)
}

/**
 * Attach a host-served changed-file summary to a turn's existing block.
 *
 * The Harness appends `workspace/changes` and only then files the summary
 * under the event's sequence, so a listener running inside that append cannot
 * read it back. The caller resolves it on the next microtask and calls this to
 * enrich the block it already rendered, which keeps the transcript truthful
 * without replaying the event.
 *
 * @param state - current transcript state.
 * @param turn - the turn whose block receives the summary.
 * @param summary - the summary the host serves.
 * @returns the next state, or the same state when the turn has no block.
 */
export function withWorkspaceSummary(
  state: TranscriptState,
  turn: number,
  summary: WorkspaceChangesSummary,
): TranscriptState {
  const index = findWorkspaceBlock(state.blocks, turn)
  if (index < 0) return state
  const current = state.blocks[index] as WorkspaceBlock
  if (current.summary !== undefined) return state
  const blocks = state.blocks.slice()
  blocks[index] = { kind: 'workspace', turn, summary }
  return { ...state, blocks }
}

/**
 * Replay one immutable event log without repeatedly copying its growing block
 * array. The mutable array is private to this fold and becomes readonly when
 * the completed state escapes.
 *
 * @param events - the log to fold.
 * @param presentations - tool presentations keyed by event sequence.
 * @param workspaces - changed-file summaries keyed by event sequence. Only a
 *   live Session still has them, so a resumed log replays turn-only blocks.
 */
export function replayEvents(
  events: readonly SessionEvent[],
  presentations?: ReadonlyMap<number, TuiToolPresentation>,
  workspaces?: ReadonlyMap<number, WorkspaceChangesSummary>,
): TranscriptState {
  let state = initialTranscript()
  const indexes: ReplayIndexes = { toolByCallId: new Map(), runningTools: new Set() }
  for (const event of events) {
    state = foldEvent(state, event, presentations?.get(event.seq), true, indexes, workspaces?.get(event.seq))
  }
  return state
}

/** Only replay owns these spans exclusively until the finished state escapes. */
function withTurnSpan(state: TranscriptState, turn: number, span: { start: number; end?: number }, mutable: boolean) {
  const spans = (mutable ? state.turnSpans ?? {} : { ...state.turnSpans }) as Record<number, { start: number; end?: number }>
  spans[turn] = span
  return spans
}

function foldEvent(
  state: TranscriptState,
  event: SessionEvent,
  presentation: TuiToolPresentation | undefined,
  mutable: boolean,
  indexes?: ReplayIndexes,
  workspace?: WorkspaceChangesSummary,
): TranscriptState {
  const record = pluginRecordOf(event)
  if (record !== undefined && record.data !== null && typeof record.data === 'object' && !Array.isArray(record.data)) {
    const data = record.data as Record<string, unknown>
    if (record.type === 'plugin:omdsh/workspace-changes' && typeof data.turn === 'number'
      && data.summary !== null && typeof data.summary === 'object'
      && Array.isArray((data.summary as { files?: unknown }).files)) {
      return withWorkspaceSummary(state, data.turn, data.summary as unknown as WorkspaceChangesSummary)
    }
    const rejected = record.type === 'plugin:omdsh/approval-rule-matched' && typeof data.id === 'string'
      && (data.scope === 'session' || data.scope === 'workspace') && data.decision === 'reject'
    const error = record.type === 'plugin:omdsh/approval-rule-error' && typeof data.message === 'string' && data.message.length <= 4096
    if (rejected || error) {
      const blocks = editableBlocks(state, mutable)
      blocks.push({ kind: 'notice', level: 'error', text: rejected ? 'Rejected by an approval rule. Use /permission → Approval rules to revoke it.' : data.message as string })
      return { ...state, blocks }
    }
  }
  switch (event.type) {
    case 'turn/start':
      return {
        ...state,
        status: 'running',
        turn: event.data.turn,
        todos: [],
        compactCommandId: undefined,
        compaction: undefined,
        wakingTriggerIds: undefined,
        turnOpened: false,
        turnSpans: withTurnSpan(state, event.data.turn, { start: event.time }, mutable),
      }
    case 'step/start':
      return event.data.step > 1 && state.turnOpened !== true
        ? { ...state, turnOpened: true }
        : state
    case 'llm/retry': {
      const blocks = editableBlocks(state, mutable)
      hideFailedAttempt(blocks, event.data.turn, event.data.step, indexes)
      const notice: Block = {
        kind: 'notice',
        level: 'info',
        text: formatRetryNotice(event),
        // The retry id is what tells two of these apart when a run begins with
        // one, but the harness reuses one id along a retry chain — a chain that
        // spans several attempts is one id — so the attempt number is part of
        // the key as well. An older log without either still renders; it just
        // cannot be keyed by them, and the run falls back to its position.
        process: {
          turn: event.data.turn,
          ...(event.data.retryId === undefined
            ? {}
            : { source: `${event.data.retryId}:${event.data.retry}` }),
        },
      }
      if (isRetryNotice(blocks[blocks.length - 1])) blocks[blocks.length - 1] = notice
      else blocks.push(notice)
      return { ...state, blocks, status: 'running', turn: event.data.turn }
    }
    case 'turn/end': {
      const reason = event.data.reason
      const blocks = editableBlocks(state, mutable)
      let failure: string | undefined
      if (reason.kind === 'error') hideFailedAttempt(blocks, event.data.turn, undefined, indexes)
      const droppedPartialTool = mutable ? false : dropPartialToolPreviews(blocks, indexes)
      settleUnfinishedToolCalls(blocks, indexes)
      dropRetryNotice(blocks)
      const settledLast = blocks[blocks.length - 1]
      if (settledLast?.kind === 'assistant' && settledLast.streaming) {
        blocks[blocks.length - 1] = { ...settledLast, streaming: false }
      }
      if (reason.kind === 'error') {
        failure = 'error: ' + reason.error.code + ': ' + reason.error.message
        blocks.push({ kind: 'notice', level: 'error', text: failure })
      } else if (reason.kind === 'max-tokens') {
        blocks.push({
          kind: 'notice',
          level: 'warning',
          text: droppedPartialTool ? MAX_TOKENS_TOOL_NOTICE : MAX_TOKENS_NOTICE,
        })
      } else if (reason.kind === 'interrupted') {
        blocks.push({
          kind: 'notice',
          level: 'warning',
          text: droppedPartialTool ? INTERRUPTED_TOOL_NOTICE : INTERRUPTED_NOTICE,
        })
      } else if (reason.kind === 'blocked') {
        blocks.push({ kind: 'notice', level: 'warning', text: 'Turn was blocked before the next model step could start.' })
      } else if (reason.kind === 'aborted') {
        // A cancelled turn that already delivered a prefix finalizes it as an
        // assistant block marked interrupted; the bare notice only covers a
        // turn that aborted before any visible content.
        const settledLast = blocks[blocks.length - 1]
        if (settledLast?.kind !== 'assistant' || settledLast.interrupted !== true) {
          blocks.push({ kind: 'notice', level: 'info', text: 'interrupted' })
        }
      }
      // A compaction still open here cannot be the turn's own: clear it so a
      // late `compaction/end` cannot restore a stale running status.
      const span = state.turnSpans?.[event.data.turn]
      // The reader stopped this turn. Its run stays open until the next
      // submission, because folding now would move the rows they were watching
      // and shorten the document under them.
      const stopped = reason.kind === 'aborted' || reason.kind === 'interrupted'
      const stoppedTurns = stopped
        ? [...new Set([...(state.stoppedTurns ?? []), event.data.turn])]
        : state.stoppedTurns
      return {
        ...state,
        blocks,
        status: 'idle',
        compactCommandId: undefined,
        compaction: undefined,
        wakingTriggerIds: undefined,
        turnOpened: undefined,
        turnError: failure,
        ...(stoppedTurns === undefined ? {} : { stoppedTurns }),
        ...(span === undefined
          ? {}
          : { turnSpans: withTurnSpan(state, event.data.turn, { start: span.start, end: event.time }, mutable) }),
      }
    }
    case 'user/message': {
      // Synthetic plugin injections (system-prompt runtime context, skill
      // catalog) reach the surface as user-role messages but are model input,
      // not what the human typed; only human prompts render as transcript.
      //
      // Exceptions that must remain visible so live and resumed transcripts
      // preserve cause and effect:
      // - `form: 'notice'` injections (shared Shell output, side questions).
      // - Waking non-human turn triggers claimed to start a turn (schedule,
      //   goal, background jobs, subagent settlements, webhooks).
      const source = event.data.source
      if ((source.kind as string) === 'retry' && event.data.content.length === 0) return { ...state, turnError: undefined }
      if ('form' in source && source.form === 'notice') {
        const notice = contentToText(event.data.content).trim()
        if (notice === '') return state
        const noticeBlocks = editableBlocks(state, mutable)
        const senderId = source.kind === 'subagent-settled' && 'senderSessionId' in source && typeof source.senderSessionId === 'string'
          ? source.senderSessionId : undefined
        const stopReason = source.kind === 'subagent-settled' && 'stopReason' in source && typeof source.stopReason === 'string'
          ? source.stopReason : undefined
        const outcome = source.kind === 'subagent-settled' ? subagentSettlementOutcome(event.data.content) : undefined
        const settlement = senderId === undefined ? undefined : {
          senderId,
          ...(stopReason === undefined ? {} : { stopReason }),
          ...(outcome === undefined ? {} : { outcome }),
        }
        noticeBlocks.push({ kind: 'notice', level: 'info', text: notice, ...(settlement === undefined ? {} : { settlement }) })
        return { ...state, blocks: noticeBlocks }
      }
      if (source.kind !== 'user' && source.kind !== 'user-question-reply') {
        const waking = state.wakingTriggerIds
        const surfaceOp = (event as { surfaceOp?: string }).surfaceOp
        if ((source.kind as string) === 'compact-checkpoint' || surfaceOp === 'replace'
          || waking === undefined || !waking.includes(event.data.id)) {
          return state
        }
        const remaining = waking.filter(id => id !== event.data.id)
        const trigger = formatTurnTriggerNotice(source, contentToText(event.data.content))
        const blocks = editableBlocks(state, mutable)
        blocks.push({ kind: 'notice', level: 'info', ...trigger })
        const { stoppedTurns: _settled, ...rest } = state
        return {
          ...rest,
          blocks,
          turnError: undefined,
          wakingTriggerIds: remaining.length === 0 ? undefined : remaining,
        }
      }
      const content = contentToText(event.data.content)
      const text = source.kind === 'user-question-reply' ? questionReplyText(content) : content
      if (text === '') return state
      const blocks = editableBlocks(state, mutable)
      const image = firstImage(event.data.content)
      blocks.push({ kind: 'user', text, ...(image === undefined ? {} : { image }) })
      // A new submission is the acknowledgement that clears the fixed failure row,
      // and it also ends the standing of any run the reader had stopped: they have
      // moved on, so the run folds like every other finished one.
      const { stoppedTurns: _settled, ...rest } = state
      return { ...rest, blocks, turnError: undefined }
    }
    case 'assistant/attempt': {
      // A settled model attempt with no surface message (failed, retried,
      // cancelled, or stream-error) leaves no visible transcript row.
      return state
    }
    case 'assistant/message': {
      const { turn, step, message } = event.data
      const usage = event.data.usage
      const settled = settleAssistant(
        state,
        turn,
        step,
        contentToText(message.content),
        contentToReasoning(message.content),
        event.data.interrupted === true,
        mutable,
      )
      const next = settled.turnOpened === true ? settled : { ...settled, turnOpened: true }
      if (usage === undefined) return next
      const previous = next.turnUsage?.[turn] ?? { uncachedInputTokens: 0, outputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0 }
      const turnUsage = {
        ...next.turnUsage,
        [turn]: {
          uncachedInputTokens: previous.uncachedInputTokens + usage.inputTokens,
          outputTokens: previous.outputTokens + usage.outputTokens,
          cacheReadTokens: previous.cacheReadTokens + (usage.cacheReadTokens ?? 0),
          cacheWriteTokens: previous.cacheWriteTokens + (usage.cacheWriteTokens ?? 0),
        },
      }
      return { ...next, turnUsage }
    }
    case 'tool/call': {
      const started = startToolCall(
        state, event.data.callId, event.data.name, event.data.arguments, undefined, presentation, mutable, indexes,
        event.data.turn, event.time,
      )
      return started.turnOpened === true ? started : { ...started, turnOpened: true }
    }
    case 'hook/result': {
      const result = event.data
      if ((result.exitCode === undefined || result.exitCode === 0) && ['pass', 'allow'].includes(result.decision)) return state
      const blocks = editableBlocks(state, mutable)
      blocks.push({ kind: 'notice', level: result.exitCode !== undefined && result.exitCode !== 0 ? 'error' : 'warning',
        text: `Hook ${result.point}: ${result.decision}${result.exitCode === undefined ? '' : ` · exit ${result.exitCode}`}${result.stderrSummary ? `\n${result.stderrSummary}` : ''}`,
        process: { turn: result.turn, source: `hook:${event.seq}:${result.handlerId}` } })
      return { ...state, blocks }
    }
    // PTC mode records the calls a program made under its `run_code` call
    // rather than as tool/call events, but the Harness asks UIs to render a
    // sub-call through the same path as a native one, so it is the same block.
    // `parentCallId` is the only difference the reader can see.
    case 'tool/ptc-dispatch-start':
      return startToolCall(
        state, event.data.subCallId, event.data.name, event.data.arguments,
        event.data.parentCallId, presentation, mutable, indexes, state.turn, event.time,
      )
    case 'tool/ptc-dispatch':
      return applyToolResult(
        state,
        event.data.subCallId,
        event.data.content,
        event.data.isError,
        event.data.isError ? event.data.error ?? { name: 'ToolError', code: 'TOOL_FAILED' } : undefined,
        presentation,
        mutable,
        indexes,
        { parentCallId: event.data.parentCallId, name: event.data.name, arguments: event.data.arguments },
      )
    case 'tool/result':
      return applyToolResult(
        state,
        event.data.message.toolCallId,
        event.data.message.content,
        event.data.message.isError === true,
        event.data.error,
        presentation,
        mutable,
        indexes,
      )
    case 'todo/write':
      return { ...state, todos: event.data.todos.map(todo => ({ ...todo })) }
    case 'command/run':
      if (event.data.name !== 'compact') return state
      return {
        ...state,
        status: 'compacting',
        compactCommandId: event.data.commandId,
      }
    case 'command/done':
      if (state.compactCommandId !== event.data.commandId) return state
      return {
        ...state,
        compactCommandId: undefined,
        status: state.compaction === undefined ? 'idle' : 'compacting',
      }
    // A completed top-level turn's changed-file summary. The durable event
    // carries only the turn; the file list stays on the Harness host and is
    // served per live Session, so the block degrades to its turn-only form
    // rather than inventing counts we cannot recover on a resumed log.
    case 'workspace/changes': {
      const blocks = editableBlocks(state, mutable)
      const index = findWorkspaceBlock(blocks, event.data.turn)
      const block: WorkspaceBlock = workspace === undefined
        ? { kind: 'workspace', turn: event.data.turn }
        : { kind: 'workspace', turn: event.data.turn, summary: workspace }
      if (index < 0) blocks.push(block)
      else blocks[index] = block
      return { ...state, blocks }
    }
    // Durable condensation. The manual `/compact` command and the automatic
    // pressure path emit the same lifecycle, so one set of cases covers both.
    case 'compaction/start':
      return {
        ...state,
        status: 'compacting',
        compaction: { id: event.data.compactionId, events: 0, tokens: 0, resume: state.status },
      }
    case 'compaction/summary': {
      if (state.compaction?.id !== event.data.compactionId) return state
      return {
        ...state,
        compaction: {
          id: state.compaction.id,
          events: event.data.shadowedSeqs.length,
          tokens: event.data.shadowedTokenCount,
          summary: contentToText(event.data.summary),
          resume: state.compaction.resume,
        },
      }
    }
    case 'compaction/end': {
      if (state.compaction?.id !== event.data.compactionId) return state
      const error = event.data.error
      const notice = error !== undefined
        ? `Context compaction failed: ${error}`
        : state.compaction.events === 0 && state.compaction.tokens === 0
          ? undefined
          : compactionNoticeText('compacted', state.compaction.events, state.compaction.tokens)
      if (notice === undefined) {
        return { ...state, compaction: undefined, status: state.compaction.resume }
      }
      const blocks = editableBlocks(state, mutable)
      dropCompactionNotice(blocks)
      blocks.push({ kind: 'notice', level: error === undefined ? 'info' : 'error', text: notice,
        ...(error === undefined && state.compaction.summary?.trim() ? { detail: state.compaction.summary } : {}) })
      return { ...state, blocks, compaction: undefined, status: state.compaction.resume }
    }
    // The model-free prune pass runs before a summarizing compaction, so its
    // notice is superseded when a summary follows in the same cycle.
    case 'compaction/prune': {
      if (event.data.shadowedSeqs.length === 0) return state
      const blocks = editableBlocks(state, mutable)
      dropCompactionNotice(blocks)
      blocks.push({
        kind: 'notice',
        level: 'info',
        text: compactionNoticeText('trimmed', event.data.shadowedSeqs.length, event.data.shadowedTokenCount),
      })
      return { ...state, blocks }
    }
    case 'agent/inbox/spliced': {
      const key = event.data.target === 'next-turn' ? 'nextTurnInbox' : 'nextStepInbox'
      const prevInbox = state[key]
      const removed = prevInbox.slice(event.data.start, event.data.start + (event.data.removedCount ?? 0))
      const claimed = event.data.outcome !== 'canceled' && event.data.inserted.length === 0 && removed.length > 0
      let wakingTriggerIds = state.wakingTriggerIds
      let turnOpened = state.turnOpened
      if (claimed && state.status === 'running') {
        if (event.data.target === 'next-turn') {
          const nonHuman = removed.filter(message => message.source.kind !== 'user').map(message => message.id)
          wakingTriggerIds = nonHuman.length === 0 ? undefined : nonHuman
          turnOpened = true
        } else if (state.turnOpened === false) {
          const hasHuman = removed.some(message => message.source.kind === 'user')
          const nonHuman = hasHuman ? [] : removed.map(message => message.id)
          wakingTriggerIds = nonHuman.length === 0 ? undefined : nonHuman
        }
      }
      return {
        ...state,
        [key]: prevInbox.toSpliced(
          event.data.start,
          event.data.removedCount ?? 0,
          ...event.data.inserted,
        ),
        wakingTriggerIds,
        turnOpened,
      }
    }
    case 'session/end-seed':
      return { ...state, nextTurnInbox: [], nextStepInbox: [], wakingTriggerIds: undefined, turnOpened: undefined }
    // Log-only vocabulary (boundaries, usage, compaction, approvals, ...):
    // nothing to display; the recognized core events above own the surface.
    default:
      return state
  }
}

/** Push or replace the tool block for one call, by call id. */
function startToolCall(
  state: TranscriptState,
  callId: ToolCallId,
  name: string,
  args: unknown,
  parentCallId: ToolCallId | undefined,
  presentation: TuiToolPresentation | undefined,
  mutable: boolean,
  indexes?: ReplayIndexes,
  turn: number = state.turn,
  startedAt?: number,
): TranscriptState {
  const block: Block = {
    kind: 'tool',
    callId,
    ...(startedAt === undefined ? {} : { startedAt }),
    name,
    args: prettyArgs(typeof args === 'string' ? args : JSON.stringify(args)),
    status: 'running',
    output: '',
    ...(turn > 0 ? { turn } : {}),
    ...(parentCallId === undefined ? {} : { parentCallId }),
    ...(presentation === undefined ? {} : { presentation }),
  }
  const blocks = editableBlocks(state, mutable)
  dropRetryNotice(blocks)
  const partial = indexes === undefined
    ? blocks.findIndex(item => item.kind === 'tool' && item.callId === callId)
    : indexes.toolByCallId.get(callId) ?? -1
  if (partial >= 0) blocks[partial] = block
  else {
    blocks.push(block)
    indexes?.toolByCallId.set(callId, blocks.length - 1)
  }
  indexes?.runningTools.add(partial >= 0 ? partial : blocks.length - 1)
  return { ...state, blocks }
}

/** Identity a settle event carries so it can stand in for a missing start. */
interface ToolCallOrigin {
  parentCallId: ToolCallId
  name: string
  arguments: unknown
}

/**
 * Fold one tool outcome into its tool block.
 *
 * A native `tool/result` and a PTC sub-call's `tool/ptc-dispatch` describe the
 * same thing in different words, so both arrive here as the three facts the
 * block actually needs: which call, what it said, and whether it failed.
 */
function applyToolResult(
  state: TranscriptState,
  callId: ToolCallId,
  content: readonly ContentBlock[],
  isError: boolean,
  error: { name: string; code: string } | undefined,
  presentation: TuiToolPresentation | undefined,
  mutable: boolean,
  indexes?: ReplayIndexes,
  origin?: ToolCallOrigin,
): TranscriptState {
  const blocks = editableBlocks(state, mutable)
  const indexed = indexes?.toolByCallId.get(callId)
  if (indexed !== undefined) {
    const block = blocks[indexed]
    if (block?.kind === 'tool') {
      blocks[indexed] = settleTool(block, content, isError, error, presentation)
      indexes?.runningTools.delete(indexed)
      return { ...state, blocks }
    }
  }
  for (let i = blocks.length - 1; i >= 0; i -= 1) {
    const block = blocks[i]
    if (block?.kind === 'tool' && block.callId === callId) {
      blocks[i] = settleTool(block, content, isError, error, presentation)
      return { ...state, blocks }
    }
  }
  // A log window can cut between a sub-call's start and its settle. PTC
  // dispatch events carry the name and arguments themselves, so the call can
  // still be shown rather than lost — dropping it would leave a hole in the
  // record the session actually kept.
  if (origin === undefined) return state
  const created = startToolCall(state, callId, origin.name, origin.arguments, origin.parentCallId, undefined, mutable, indexes)
  return applyToolResult(created, callId, content, isError, error, presentation, mutable, indexes)
}

function settleTool(
  block: Extract<Block, { kind: 'tool' }>,
  content: readonly ContentBlock[],
  isError: boolean,
  error: { name: string; code: string } | undefined,
  presentation: TuiToolPresentation | undefined,
): Extract<Block, { kind: 'tool' }> {
  const image = firstImage(content)
  return {
    ...block,
    ...(image === undefined ? {} : { image }),
    // A result can report failure on the message alone, with no structured
    // error beside it, so both signals have to be honoured.
    status: isError || error !== undefined || (block.job !== undefined && block.job.status !== 'completed') ? 'error' : 'ok',
    output: contentToText(content),
    ...(presentation === undefined ? {} : { presentation }),
  }
}

/** View options: terminal geometry and live input state. */
