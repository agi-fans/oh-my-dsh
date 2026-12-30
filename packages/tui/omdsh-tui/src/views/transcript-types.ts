/**
 * Shared transcript contracts: the Block union both halves of the pipeline
 * exchange, the TranscriptState applyEvent produces, and the content helpers
 * fold and render both use.
 * @module @agi-fans/dsh-tui
 */

import type {} from '@deepseek-ai/dsh-tool-todo'
import type { ContentBlock, StreamChunk, ToolCallId, UserMessage } from '@deepseek-ai/dsh-llm'
import type { ImageAttachmentRef } from '@deepseek-ai/dsh-attachment'
import type { SessionEvent } from '@deepseek-ai/dsh-session'
import type { WorkspaceChangesSummary } from '@deepseek-ai/dsh-workspace-changes'
import type { TuiToolPresentation } from '../chrome/tool-renderers.ts'
import { blocksText, imageMarker } from '../session/content-text.ts'

export type TodoItem = Extract<SessionEvent, { type: 'todo/write' }>['data']['todos'][number]

/** Display state of one tool invocation. */
export type ToolBlockStatus = 'running' | 'ok' | 'error'

/**
 * Per-turn changed-file summary for one `workspace/changes` event.
 *
 * The durable event carries only the turn number; the summary itself stays on
 * the Harness host and is served by the `workspaceChanges` service for as long
 * as the Session lives. `summary` is therefore undefined when the plugin is
 * not mounted and when a resumed or replayed log no longer has a live recorder,
 * and the block degrades to its turn-only form instead of inventing counts.
 */
export interface WorkspaceBlock {
  kind: 'workspace'
  turn: number
  summary?: WorkspaceChangesSummary
}

/** One rendered block of the transcript. */
export type Block =
  | {
    kind: 'user'
    text: string
    /** The first image the reader attached, kept so it can be previewed inline. */
    image?: ImageAttachmentRef
    /**
     * Transient echo rendered between submission/inbox admission and durable
     * `user/message` settlement. Renders identically to the settled block and
     * stays pinned to the live region so rollback never mutates scrollback.
     */
    pending?: true
  }
  | {
    kind: 'assistant'
    turn: number
    step: number
    text: string
    reasoning: string
    streaming: boolean
    interrupted?: boolean

  }
  | {
    kind: 'tool'
    callId: ToolCallId
    startedAt?: number
    name: string
    args: string
    status: ToolBlockStatus
    output: string
    /** Settlement of the background job started by this call. */
    job?: { id: string; status: 'completed' | 'failed' | 'killed'; detail?: string }
    /**
     * The first image this call returned, kept so the live view can preview it
     * and the reader can still open it after the rows fall into history.
     */
    image?: ImageAttachmentRef
    partial?: boolean
    presentation?: TuiToolPresentation
    /**
     * The `run_code` call this one was dispatched from, in PTC mode.
     *
     * PTC programs call tools instead of emitting tool calls, so the durable
     * log records the inner calls as `tool/ptc-dispatch*` under the parent's id
     * rather than as `tool/call`. They still render through the same tool path —
     * this only says the call was nested, so the row can show it as such
     * instead of letting it read as something the agent asked for directly.
     */
    parentCallId?: ToolCallId
    /** The turn that made the call, so two turns with no prompt between them still read as two runs. */
    turn?: number
  }
  | { kind: 'commandOutput'; command: string; text: string; surface?: 'aside'; sourceKey?: string }
  | {
    /**
     * A finished side question, kept as one line.
     *
     * The answer arrived in the pane above the composer; leaving it there would
     * mean the reader has to choose between the screen space and the text. Closing
     * the pane collapses it into this block instead, so the exchange stays where
     * the terminal keeps everything already read: one row, with the answer behind
     * the same `Ctrl+O` that opens any other fold.
     *
     * A local presentation block, not a session event: the side conversation has
     * its own durable log, and this session's log is left untouched — which is why
     * the row does not come back after a resume, exactly like any other command
     * output.
     */
    kind: 'aside'
    question: string
    text: string
  }
  | {
    /**
     * A Shell line the reader ran themselves with a leading `!`.
     *
     * It is a transcript block rather than a full-screen reader because the
     * output is the answer to a question the reader just asked: it belongs where
     * the conversation is, streams as it arrives, and is finished when the
     * command exits. Nothing here waits for an exit gesture.
     */
    kind: 'shell'
    command: string
    output: string
    status: 'running' | 'ok' | 'error'
    /** Exit code, once the command settled. */
    code?: number
    /** The reader asked for the output to enter the conversation. */
  }
  | WorkspaceBlock
  | {
    kind: 'notice'
    /** Durable detail, opened through the shared transcript fold gesture. */
    detail?: string
    level: 'info' | 'warning' | 'error'
    text: string
    framed?: boolean
    /**
     * This row is a seam, not a message: it marks where the transcript was
     * replaced and the earlier output stayed in the terminal's history above.
     * Document switches rebuild the whole block list with one seam; initial
     * presentation and refreshes omit it.
     */
    boundary?: true
    /**
     * This notice reports work inside a running turn — a retry, a background
     * job settling — rather than speaking to the reader, so it belongs to the
     * turn's run instead of splitting it. It carries the turn it arrived in.
     *
     * `source` is the durable id of the thing it reports on, which is what
     * makes two such notices in one document tellable apart. A run is keyed by
     * its first block, so a run led by a notice would otherwise be keyed by
     * kind alone and every one of them in the session would share one key.
     */
    process?: { turn: number; source?: string }
    /** Subagent settlement details carried by the parent's durable notice, keyed by child session id. */
    settlement?: { senderId: string; stopReason?: string; outcome?: string }
  }

/** Live session activity controlling the composer and activity row. */
export type SessionStatus = 'idle' | 'running' | 'compacting'

/** Token usage accumulated across the settled assistant messages of one turn. */
export interface TurnUsageTotals {
  uncachedInputTokens: number
  outputTokens: number
  cacheReadTokens: number
  cacheWriteTokens: number
}

/** Mutable-free transcript state produced by applyEvent. */
export interface TranscriptState {
  /** Ordered display blocks (user, assistant, tool). */
  blocks: Block[]
  /** Whole-agent liveness for the status line. */
  status: SessionStatus
  /** The most recent turn number. */
  turn: number
  /** Latest whole Todo projection emitted by the Harness for this turn. */
  todos: TodoItem[]
  /** Lifecycle id of a manual compact command currently owning the UI. */
  compactCommandId: string | undefined
  /**
   * Durable compaction in flight: its identity, the shadow price its summary
   * reported, and the status to restore when it settles. Automatic compaction
   * runs inside an open turn, so the restored status is usually `running`.
   */
  compaction: { id: string; events: number; tokens: number; summary?: string; resume: SessionStatus } | undefined
  /** Durable follow-up turns waiting in the Harness-owned agent inbox. */
  nextTurnInbox: UserMessage[]
  /** Durable steering/context waiting for the next model step. */
  nextStepInbox: UserMessage[]
  /** Non-human inbox message ids claimed to open the active turn. */
  wakingTriggerIds?: readonly string[] | undefined
  /** True once the active turn has claimed a next-turn batch or produced process output. */
  turnOpened?: boolean | undefined
  /**
   * Text of the turn that ended in failure, held until the next submission.
   * The transcript keeps its own error notice, but that row scrolls away while
   * the composer stays fixed, so a failed turn would otherwise leave an
   * apparently idle screen behind.
   */
  turnError: string | undefined
  /**
   * When each turn started and, once settled, ended, in session-log time.
   *
   * A finished run is summarized by how long the turn took — the one number a
   * reader wants when a whole turn has folded to a row — and the durable
   * `turn/start` and `turn/end` events are the only honest source of it: a
   * replayed session reports the time it originally took, not the replay's.
   */
  turnSpans?: Readonly<Record<number, { start: number; end?: number }>>
  /** Per-turn token usage from settled assistant messages, for detailed performance display. */
  turnUsage?: Readonly<Record<number, TurnUsageTotals>>
  /**
   * Turns the reader stopped before they finished.
   *
   * Their runs keep their rows until the next submission. Interrupting is an
   * action taken while watching that work, so folding at that moment takes the
   * rows out from under the reader — and, because a fold shortens the document,
   * it also exposes rows already committed to native history. A completed run
   * folds because its summary describes finished work; an interrupted one has no
   * conclusion to summarize.
   */
  stoppedTurns?: readonly number[]

}

/** Empty starting state. */
export function initialTranscript(): TranscriptState {
  return {
    blocks: [],
    status: 'idle',
    turn: 0,
    todos: [],
    compactCommandId: undefined,
    compaction: undefined,
    nextTurnInbox: [],
    nextStepInbox: [],
    turnError: undefined,
  }
}

/** The first image among a message or result's content blocks, if any. */
export function firstImage(content: readonly ContentBlock[]): ImageAttachmentRef | undefined {
  for (const block of content) if (block.type === 'image') return block.attachment
  return undefined
}

/**
 * Extract plain text from text blocks, naming other block kinds.
 *
 * Image labels use the composer's numbering and dimension format in content order.
 */
export function contentToText(content: readonly ContentBlock[]): string {
  let text = ''
  let imageIndex = 0
  for (const block of content) {
    if (block.type === 'text') { text += block.text; continue }
    if (block.type !== 'image' && block.type !== 'file') continue
    if (text !== '' && !/\s$/u.test(text)) text += ' '
    if (block.type === 'image') {
      text += imageMarker(imageIndex++, block.attachment)
    } else {
      const ref = block.attachment
      text += `[File: ${ref.name}]`
    }
  }
  return text
}

/** Extract reasoning text from reasoning blocks. */
export function contentToReasoning(content: readonly ContentBlock[]): string {
  return blocksText(content, { kinds: ['reasoning'], join: '' })
}
/**
 * One live assistant stream delta: a chunk folded with the owning attempt's
 * turn/step (live frames carry neither durable seq nor turn/step; the bridge
 * records them from the attempt's start frame).
 */
export interface StreamDelta {
  readonly turn: number
  readonly step: number
  readonly chunk: StreamChunk
}

/**
 * Identity of one assistant step's reasoning, used to address its fold.
 *
 * Reasoning is a field on the assistant block rather than a block of its own,
 * so it needs a key of its own for a per-step open/closed state. Turn and step
 * are already unique within a transcript and survive replay, so a reader's
 * choice is still attached to the same thought after resuming the session.
 */
export function reasoningKey(block: Extract<Block, { kind: 'assistant' }>): string {
  return `${block.turn}:${block.step}`
}

/** Compact pretty-print of a tool call's raw arguments JSON. */
export function prettyArgs(raw: string): string {
  try {
    return JSON.stringify(JSON.parse(raw))
  } catch {
    return raw
  }
}
