/**
 * TUI capability seam — Service Definition.

 * The tui service is the presentation role of the omdsh capability seam:
 * the provider (./provider-local.ts) owns the terminal and the renderer,
 * and consumers (./runner.ts) forward session events and read user input
 * through this protocol. The vocabulary mirrors the SDK wire surface
 * (session.event / session.status), so a future remote UI can reuse the
 * definition unchanged.
 * @module @agi-fans/dsh-tui
 */

import type { SessionEvent } from '@deepseek-ai/dsh-session'
import type { WorkspaceChangesSummary } from '@deepseek-ai/dsh-workspace-changes'
import type { StreamDelta } from './views/event-views.ts'
import type { TuiPrefs } from './views/settings-list.ts'
import type { FileAttachmentRef, ImageMediaType } from '@deepseek-ai/dsh-attachment'
import type { TuiToolPresentation } from './chrome/tool-renderers.ts'

/** Context service name providers publish under. */
export const TUI_SERVICE = 'tui'

/** Read-only registration projection supplied by the host's published-web adapter. */
export interface WebSettingsDirectory {
  list(): { search: readonly WebSettingsProvider[]; fetch: readonly WebSettingsProvider[] }
}

export interface WebSettingsProvider {
  id: string
  available: boolean
}

declare module '@deepseek-ai/cordis' {
  interface Events {
    'omdsh/web-providers-changed'(): void
    'subagent/external-activity'(info: { id: string; activity: TuiSubagentActivity }): void
  }
}

/** Whole-agent liveness, mirroring the SDK session.status vocabulary. */
export type TuiStatus = 'idle' | 'running'

/** Why the controller is replacing the visible transcript. */
export type TuiTranscriptReplacement = 'initial' | 'new' | 'open' | 'refresh'

/** One candidate a command offers for its own argument. */
export interface TuiArgumentOption {
  /** Exact argument inserted or submitted when chosen. */
  value: string
  /** Human-readable row text when the argument is an opaque identifier. */
  label?: string
  description?: string
}

/** Command metadata contributed by the active agent's plugin scope. */
export interface TuiCommand {
  name: string
  description: string
  /** Skill provenance for discovery; invocation policy remains owned by Harness. */
  skill?: { userOnly: boolean }
  inputHint?: string
  /**
   * Candidates for this command's argument, read as the reader types.
   *
   * A command whose arguments are enumerable offers them here instead of opening
   * a picker: `/model cl` completes to the models that match, and Enter runs the
   * line the reader is already writing. This is the omdsh shape of pi's
   * `getArgumentCompletions`.
   */
  complete?: (prefix: string) => readonly TuiArgumentOption[]
}

/** Whether direct output should interrupt transcript browsing. */
export interface TuiOutputOptions {
  /** Reveal a requested result at the live tail, ending any inspection. */
  focus?: boolean
  /**
   * Paint the block on a transcript surface instead of the page.
   *
   * A command result that is *not* about the workspace — a side question's
   * answer — has to read as an aside at a glance. Without a surface it looked
   * like ordinary prose that happened to start with a heading.
   */
  surface?: 'aside'
}

/** Presentation intent for a direct, non-session notice. */
export interface TuiNoticeOptions extends TuiOutputOptions {
  /** Brief composer status; never added to the transcript or replayed. */
  transient?: boolean
  level?: 'info' | 'error'
  /** Reserve a component frame for callers that explicitly own a panel. */
  framed?: boolean
  /**
   * The notice reports work inside the running turn — a background job
   * settling — so it folds into the turn's run instead of splitting it. It is
   * ignored when no turn is running: then it speaks to the reader directly.
   */
  process?: boolean
  /**
   * Durable id of what a process notice reports on — a job id, a retry id.
   * A run is keyed by its first block, so notices sharing a run need to be
   * told apart or two runs in one document collide on one key.
   */
  processSource?: string
  /** Job settlement to merge into its visible originating tool call when identifiable. */
  job?: { id: string; label: string; startedAt: number; status: 'completed' | 'failed' | 'killed'; detail?: string }
}

/** One Shell line the reader asked to run with a leading `!`. */
export interface TuiShellRequest {
  readonly command: string
  /** Run through the session Shell so it shares that Shell's directory and environment. */
  readonly run: (onOutput: (output: string) => void, signal: AbortSignal) => Promise<TuiShellResult>
  readonly signal: AbortSignal
  /** Interrupt the command: wired to the same key that stops a running turn. */
  readonly abort: () => void
  /** Sharing intent only. A durable message confirms delivery to the conversation. */
  readonly share?: boolean
}

export interface TuiShellResult {
  readonly output: string
  readonly code?: number
  readonly interrupted?: boolean
}

/** Source text inspected without Markdown interpreting its syntax. */
export interface TuiDocumentSource {
  readonly text: string
  /** One-based line number of the first retained source row. */
  readonly firstLine?: number
  readonly language?: string
  readonly diff?: boolean
  readonly status?: string
}

/** Source row and wrapped continuation retained across reader actions and resizing. */
export interface TuiDocumentPosition {
  row: number
  wrap: number
  query: string
  /** Live readers retain whether End is following new output across actions. */
  following?: boolean
  /** Source readers default to wrapping; column is a display-cell offset when unwrapped. */
  wordWrap?: boolean
  column?: number
}

/** Read-only key-value status shown above a prompt's body. */
export interface PromptSummaryRow {
  readonly label: string
  readonly value: string
  readonly tone?: 'default' | 'success' | 'warning' | 'error' | 'muted'
}

/** One terminal-owned human prompt used by approval and question adapters. */
export interface TuiPrompt {
  /** Product-owned fixed copy; external questions and arbitrary option text opt out. Values are never translated. */
  localize?: boolean | readonly ('title' | 'question' | 'summary' | 'options' | 'actions' | 'detail')[]
  title: string
  question: string
  detail?: string
  /** Optional aligned status summary rendered above the prompt body. */
  summary?: readonly PromptSummaryRow[]
  /**
   * Text for an empty option list. Callers that own the domain supply their own
   * wording; the selector otherwise falls back to a generic line, which used to
   * say "No sessions found." even for approvals and questions.
   */
  emptyText?: string
  options?: readonly {
    /** Human-facing option name. */
    label: string
    /** Answer returned to the caller; defaults to {@link label}. */
    value?: string
    /** Parent option value in a full-screen tree. Missing parents become roots. */
    parentValue?: string
    /** Action shown for Enter on this option. */
    submitLabel?: string
    /**
     * Secondary content preview shown above metadata in spacious lists.
     *
     * `previewFormat` says how to read it. The same `preview` field was being
     * drawn two ways — markdown in the tree page, plain text in the composer card
     * — so an option looked different depending on which surface opened it, and a
     * caller had no way to say which it meant.
     */
    preview?: string
    /** How to interpret {@link preview}; defaults to plain text. */
    previewFormat?: 'plain' | 'markdown'
    description?: string
    /**
     * A row that can be focused but not submitted.
     *
     * A tree needs it for a heading that groups children: the heading is a
     * destination for `←`/`→` but has nothing to open, so Enter on it must stay put
     * rather than close the surface with a value nobody wanted.
     */
    disabled?: boolean
    /** Optional semantic badge painted after the description. */
    badge?: { label: string; tone: 'success' | 'warning' | 'error' | 'muted' }
    /** Non-focusable section heading printed when consecutive options change group. */
    group?: string
    /** Visual emphasis for the option label; never changes key semantics. */
    tone?: 'default' | 'danger' | 'muted'
  }[]
  /** Text actions require an empty filter; a card list and a tree also accept key chords. */
  actions?: readonly {
    key: string
    label: string
    /** Prefix returned before the selected option value. */
    valuePrefix: string
    /** List actions return only their prefix, including when no option is selected. */
    scope?: 'selection' | 'list'
  }[]
  /** Initial editable text for a text-only prompt. */
  initialInput?: string
  /** Keep indentation and trailing newlines when editing message text. */
  preserveWhitespace?: boolean
  multiSelect?: boolean
  /** Return JSON with separate selected values and custom text. */
  answerFormat?: 'json'
  /** Preserve question drafts when navigating between prompts. */
  onAnswerDraft?: (answer: { selected: string[]; custom?: string }) => void
  /** Values checked when a multi-select editor opens. */
  initialValues?: readonly string[]
  /** Submit an empty string when all multi-select choices are cleared. */
  allowEmptySelection?: boolean
  allowCustom?: boolean
  /** Mask custom input while retaining the real value only in the prompt editor. */
  secret?: boolean
  /** Option value selected when a fixed-choice prompt opens. */
  initialValue?: string
  /**
   * Where the prompt is drawn: the composer card (`card`, the default), a
   * full-page tree, a reading surface, or a non-answerable progress card.
   *
   * `card` used to be called `card`, from when a long list was worth
   * the whole screen. Lists do not take the screen any more — the card windows
   * its rows, filters by typing, and draws the selected row's preview — so the
   * name described a behaviour its value no longer had, in an API whose whole
   * point is to be readable at the call site.
   */
  presentation?: 'card' | 'tree' | 'plan-review' | 'document' | 'progress'
  /** Suppress attention notifications for user-initiated browsing surfaces. */
  notify?: boolean
  /** The Harness interaction that is waiting for the reader. */
  attentionKind?: 'permission' | 'question' | 'auth'
  /** Refresh a human-owned document while it is open; stopped on dismissal or abort. */
  refreshDocument?: () => string
  /** Refresh a source reader; false requests a stable paused snapshot. */
  refreshDocumentSource?: (following: boolean) => TuiDocumentSource
  /** Rank a card's existing choices with the owning surface's search policy. */
  filterOptions?: (query: string) => readonly NonNullable<TuiPrompt['options']>[number][]
  /** Refresh live choices; option values identify retained selection. */
  refreshOptions?: () => NonNullable<TuiPrompt['options']>
  /** Yield this reading surface to an attention-requesting prompt and recover any entered text. */
  onSuperseded?: (input: string) => void
  /** Rescue partially typed custom text when the prompt is dismissed or aborted. */
  onCancelDraft?: (draft: string) => void
  /** Delay in milliseconds before keyboard confirmation is accepted on a freshly opened prompt. */
  armMs?: number
  /** Open a live document at its latest rows. */
  documentTail?: boolean
  /** Prepared PNG shown in a dedicated image reader; original bytes remain untouched. */
  documentImage?: import('./chrome/terminal-images.ts').PreviewImage
  /** Source reader with line numbers, search, and diff navigation. */
  documentSource?: TuiDocumentSource
  documentPosition?: TuiDocumentPosition
  /** Called on dismissal or action activation with the last visible source position. */
  onDocumentPosition?: (position: TuiDocumentPosition) => void
  /** Choice that approves a dedicated review; other choices may collect feedback. */
  approveValue?: string
  /** Let typed text filter the available options. */
  filterable?: boolean
  /** Verb shown after Enter in selector navigation, such as "run". */
  submitLabel?: string
  /** Dismissing an answerable question leaves it pending rather than cancelling it. */
  dismissLabel?: string
  /** Ctrl+S submits an explicit empty answer for this question. */
  skippable?: boolean
  /** Local countdown for a claimed Harness wait or Host deadline; editing or Ctrl+T holds it. `reject` labels Host-enforced expiry. */
  wait?: { deadline: number; hold(): void; mode?: 'continue' | 'reject' }
  /** Ctrl+C interrupts this operation; returning true keeps the primary Turn running. */
  interrupt?(): boolean | void
  signal?: AbortSignal
}

/** Durable, Harness-owned session controls projected into terminal chrome. */
export interface TuiSessionControls {
  /** Latest eligible failed turn/end sequence; absent when continuation is unavailable. */
  continuation?: number
  /** Harness Agent preset mounted for this session. */
  agentPreset?: string
  /** Logged Plan Mode state, including a selection awaiting the next step boundary. */
  plan?: { active: boolean; pending: boolean }
  /** Active non-local execution environment for model tools, when switched away from local. */
  environment?: { host: string; displayName?: string; cwd: string }
  /** Effective permission preset, such as workspace-write or danger-full-access. */
  permission?: string
  /** Current durable goal; absent before the first goal and after a clear or completion. */
  goal?: TuiGoalStatus
  /** Active Timeline task tree projected by the optional Timeline plugin. */
  timeline?: TuiTimelineStatus
  /** Unanswered continued questions from the Harness projection. */
  pendingQuestions?: number
}

/**
 * One durable goal projected into the bar above the composer. A completed goal
 * is reported as absent, matching the Harness projection's own visibility rule.
 */
export interface TuiGoalStatus {
  phase: 'active' | 'paused' | 'blocked'
  /** Live continuation authority; absent when the host cannot report it. */
  activation?: 'armed' | 'disarmed'
  objective: string
  /** Present exactly while `phase` is `blocked`. */
  blockedReason?: string
  /** Highest admitted goal round. */
  roundsStarted: number
  /** Admitted round cap; `0` means no cap was configured. */
  maxGoalRounds: number
}

/** One-line summary of the active Timeline task tree above the composer. */
export interface TuiTimelineStatus {
  treeId: string
  title: string
  /** Weighted completion from 0 to 1. */
  progress: number
  /** Completed leaf tasks. */
  completed: number
  /** Visible leaf tasks. */
  total: number
  /** Title of a currently active task, when one exists. */
  activeTask?: string
  /** Whether any task is blocked. */
  blocked?: boolean
}

/** @deprecated Retained for compatibility after `/loop` removal; no longer rendered in the footer. */
export interface TuiLoopStatus {
  phase: 'waiting' | 'running' | 'paused' | 'completed'
  repeats?: number
  total?: number
  deadline?: number
  limit?: string
}

/** Lifecycle shown for one descendant subagent in the live roster. */
export type TuiSubagentPhase = 'starting' | 'running' | 'waiting' | 'completed' | 'stopped' | 'error'

/** Latest child work folded from that child's own session log. */
export interface TuiSubagentActivity {
  /** Compact tool or thinking label, already shortened for a one-line HUD. */
  readonly text: string
  readonly status: 'running' | 'ok' | 'error' | 'thinking'
  /**
   * When this step was first observed, in epoch milliseconds.
   *
   * External agents report only that a step started and that it finished, so a
   * step's duration is the distance to the next step — what it took before the
   * agent moved on — not a figure the advisor reports about itself.
   */
  readonly at?: number
}

/** One origin-classified descendant projected into the terminal HUD. */
export interface TuiSubagentView {
  readonly id: string
  readonly parentId?: string
  /** Edge distance from the active root session; direct children are `1`. */
  readonly depth: number
  /** Model-facing subagent path or name when declared by the creator's catalog. */
  readonly name?: string
  readonly label: string
  readonly mode?: 'one-shot' | 'continuable' | 'external'
  readonly needsApproval?: boolean
  readonly phase: TuiSubagentPhase
  readonly activity: readonly TuiSubagentActivity[]
  /** First durable event and latest hydrated or changed activity/state timestamps. */
  readonly startedAt?: number
  readonly updatedAt?: number
  readonly workflow?: { name: string; phase?: string; outcome?: 'completed' | 'failed' | 'cancelled' }
}

export interface TuiWorkflowRun {
  readonly id: string
  readonly name: string
  /** Open is a durable record without an end, not proof a restored worker is running. */
  readonly status: string
  readonly phase?: string
  readonly members: readonly { seq: number; childId: string; label: string; phase?: string; outcome?: 'completed' | 'failed' | 'cancelled' }[]
}

/** Live descendant roster for the active root session. */
export interface TuiSubagentRoster {
  readonly agents: readonly TuiSubagentView[]
  readonly workflows?: readonly TuiWorkflowRun[]
}

/** The descendant whose own transcript currently replaces the parent view. */
export interface TuiInspectedSubagent {
  readonly id: string
  readonly name?: string
  readonly label: string
  readonly needsApproval?: boolean
  readonly phase: TuiSubagentPhase
  readonly mode?: 'one-shot' | 'continuable' | 'external'
  /** Continuable children accept composer follow-ups; one-shot runs stay read-only. */
  readonly writable: boolean
  /** Viewed-session metadata; absent values must not inherit the parent's. */
  readonly model?: string
  readonly reasoningEffort?: string
  readonly stats?: TuiSessionStats
  readonly controls?: TuiSessionControls
}

/** Lightweight durable session row used by the resume UI. */
export interface TuiRecentSession {
  id: string
  title: string
  preview?: string
  createdAt: number
  updatedAt?: number
  eventCount?: number
  status?: 'done' | 'interrupted' | 'blocked' | 'failed'
  formatStatus?: 'current' | 'migration-required'
}

/** Optional whole-session figures shown below the editor. */
export interface TuiSessionStats {
  turns: number
  steps: number
  /** Summed model wall time over completed assistant messages. */
  llmMs: number
  /** Summed matched tool-call wall time. */
  toolMs: number
  /** Summed first-token latency over {@link ttftSteps}. */
  ttftMs: number
  /** Number of steps carrying a recorded first-token latency. */
  ttftSteps: number
  /** Summed decode wall time over usage-reporting steps. */
  decodeMs: number
  /** Output tokens covered by {@link decodeMs}. */
  decodeTokens: number
  /** All disjoint prompt-side billing buckets combined. */
  inputTokens: number
  outputTokens: number
  cacheReadTokens: number
  cacheWriteTokens: number
  contextTokens?: number
  contextWindow?: number
  elapsedMs?: number
}

/** One unsent image draft owned by the terminal until submission succeeds. */
export interface TuiInputImage {
  data: Uint8Array
  mediaType: ImageMediaType
  name?: string
  width?: number
  height?: number
}

/**
 * One ordered piece of a submission. Attachment indexes refer to the matching
 * images or files array, so the composer's insertion point survives into the message content
 * instead of collapsing to "text, then attachments".
 */
export type SubmissionSegment =
  | { kind: 'text'; text: string }
  | { kind: 'image'; index: number }
  | { kind: 'file'; index: number }

/** One scoped recall gesture; returning to the same session does not revive an aborted request. */
export interface TuiQueueEditRequest {
  readonly sessionId?: string
  readonly signal: AbortSignal
}

/** Atomic composer submission: visible text, image drafts and durable file references. */
export interface TuiSubmission {
  /** What the reader wrote, without the composer's attachment markers. */
  text: string
  /** Frozen at submission; absent uses ordinary next-turn delivery. */
  delivery?: 'queue' | 'steer'
  images: readonly TuiInputImage[]
  files?: readonly FileAttachmentRef[]
  /**
   * Where each attachment sat among the words; absent means text then images and files.
   */
  segments?: readonly SubmissionSegment[]
  /** Send pasted source as message text even when its first character is a slash. */
  literal?: boolean
}

/** Product-owned language preference projected into the settings overlay. */
export interface TuiAgentBehaviorSettings {
  language: 'auto' | 'follow-ui' | 'zh-CN' | 'en'
}

/** Closed binding between the product settings owner and the terminal surface. */
export interface TuiAgentBehaviorSettingsBinding {
  get(): TuiAgentBehaviorSettings
  update(next: TuiAgentBehaviorSettings): Promise<void>
  watch(listener: (next: TuiAgentBehaviorSettings) => void): () => void
}

/** Terminal submissions waiting for dispatch, separate from durable Agent inbox input. */
export interface TuiPendingInputs {
  list(): readonly { id: string; submission: TuiSubmission; recovered?: boolean }[]
  update(id: string, change: { kind: 'replace'; submission: TuiSubmission } | { kind: 'remove' } | { kind: 'move'; direction: -1 | 1 } | { kind: 'release' }): boolean
  /** Identity and original scope survive asynchronous dispatch and recovery. */
  receipt?(submission: TuiSubmission): { id: string; sessionId: string; messageId?: string; origin?: 'send' | 'inbox' } | undefined
  /** Record the Harness-generated identity before crossing inbox admission. */
  prepare?(submission: TuiSubmission, messageId: string): void
  /** Remove recovery only after admission, command completion, or draft restoration. */
  acknowledge?(submission: TuiSubmission): void
  /** Move an admitted submission whose durability flush failed out of in-flight state into queued recovery. */
  retain?(submission: TuiSubmission): void
  /** Save undelivered session inbox items as recovered entries before leaving a session. */
  preserve?(sessionId: string, submission: TuiSubmission, messageId?: string): boolean | void
  /** Atomically save a batch of undelivered inbox items before releasing the outgoing session. */
  preserveMany?(sessionId: string, entries: readonly { submission: TuiSubmission; messageId?: string }[]): boolean
  reconcile?(sessionId: string, accepted: ReadonlySet<string>, activeInboxIds?: ReadonlySet<string>): void
}

export interface TuiReviewFile {
  path: string
  label: string
  description?: string
  status?: string
  previousPath?: string
  line?: number
}

/** One caller-supplied action offered in the file comparison browser menu and hotkey handler. */
export interface TuiFileReviewCustomAction {
  readonly id: string
  readonly key: string
  readonly label: string
}

/** Result of running one caller-supplied file comparison action. */
export interface TuiFileReviewCustomResult {
  readonly close?: boolean
  readonly reload?: boolean
  readonly title?: string
  readonly files?: readonly TuiReviewFile[]
  readonly selected?: number
  readonly notice?: string
}

/** A comparison browser reads on demand; the caller owns comparison provenance and host actions. */
export interface TuiFileReview {
  title: string
  files: readonly TuiReviewFile[]
  initial?: number
  signal: AbortSignal
  read(index: number, mode: 'diff' | 'source', limit: number, signal: AbortSignal): Promise<{
    source?: TuiDocumentSource
    message?: string
    truncated?: boolean
  }>
  action(action: 'open' | 'editor' | 'quote' | 'image', index: number, source: TuiDocumentSource | undefined, position: TuiDocumentPosition): void | Promise<void>
  customActions?(index: number): readonly TuiFileReviewCustomAction[]
  onCustomAction?(id: string, index: number): TuiFileReviewCustomResult | void | Promise<TuiFileReviewCustomResult | void>
  canEdit: boolean
  canQuote: boolean
}

/**
 * Terminal presentation service.
 * Implementations must be single-consumer: one runner owns readInput().
 */
export interface TuiService {
  /** True when the provider owns a keyboard-driven terminal viewport. */
  readonly interactive?: boolean
  /** Inspect live context and session projections in a bounded reading panel. */
  openContext?(request: {
    read(): import('./session/context-diagnostics.ts').ContextOverview
    canCompact: boolean
    signal: AbortSignal
    onSuperseded(): void
  }): Promise<string | null>
  /** Session directory projection. Root updates own the title and preserve an inspected child's directory. */
  setWorkingDirectory?(cwd: string, options?: { root?: boolean }): void
  /** Hand the terminal to the configured editor, then restore the live viewport. */
  openFileInEditor?(path: string): void
  /** Insert text at the composer cursor while preserving existing draft text and attachments. */
  insertText?(text: string): void
  /** Copy text to the user's clipboard and display a confirmation notice. */
  copyText?(text: string, label?: string): Promise<void>
  /** Add a durably stored file to the editable composer; sending remains explicit. */
  stageFileAttachment?(file: FileAttachmentRef): void
  /**
   * Render one session-log event (streamed as recorded).
   *
   * @param event - the appended event.
   * @param presentation - tool presentation resolved for this event, when any.
   * @param workspace - changed-file summary the host serves for a
   *   `workspace/changes` event; omitted when the plugin is unmounted or its
   *   recorder for the Session is gone, which renders the turn-only form.
   */
  event(event: SessionEvent, presentation?: TuiToolPresentation, workspace?: WorkspaceChangesSummary): void
  /**
   * Attach a changed-file summary to a turn block that was already rendered
   * without one.
   *
   * The Harness files the summary only after appending its event, so the
   * controller resolves it on the next microtask and enriches the block here
   * instead of replaying the event.
   *
   * @param turn - the turn whose block receives the summary.
   * @param summary - the summary the host serves for that turn.
   */
  setWorkspaceSummary(turn: number, summary: WorkspaceChangesSummary): void
  /** Fold one live `agent/assistant-stream` chunk into the transcript. */
  streamDelta(delta: StreamDelta): void
  /** Update status liveness; root signals also update pane lifecycle while inspecting a child. */
  setStatus(
    status: TuiStatus,
    options?: {
      root?: boolean
      outcome?: string
      compaction?: { phase: 'start' | 'end'; id?: string; error?: string }
    },
  ): void
  /** Update the model and effective reasoning effort shown in the composer. */
  setModel(model: string, reasoningEffort?: string): void
  /** @deprecated No-op retained for compatibility after `/loop` removal. */
  setLoopStatus(status: TuiLoopStatus | undefined): void
  /** Replace the live descendant-subagent roster above the composer. */
  setSubagents(roster: TuiSubagentRoster | undefined): void
  /** Open or leave a descendant transcript view without changing the active Agent. */
  setInspectedSubagent(inspected: TuiInspectedSubagent | undefined): void
  /** Replace the tool list shown by `/tools`. */
  setTools(tools: readonly { name: string; description: string }[]): void
  /** Replace commands contributed by the active agent's Harness scope. */
  setCommands(commands: readonly TuiCommand[]): void
  /** Open a keyboard-driven event ledger for the active session. */
  openTrajectory(events: readonly SessionEvent[]): boolean
  /** Browse comparisons with persistent file navigation and independent reading positions. */
  reviewFiles?(request: TuiFileReview): Promise<void>
  /**
   * One-line plain-text summary of a tool call this interface already rendered,
   * for surfaces that must explain a pending decision. Undefined when the call
   * has not streamed yet, so callers keep their own fallback instead of blocking.
   */
  toolCallContext(callId: string): string | undefined
  /** Append a direct UI/command result without fabricating a session event. */
  notice(text: string, options?: TuiNoticeOptions): void
  /** Append command output; preserve the viewport unless focus is requested. */
  commandOutput(command: string, text: string, options?: TuiOutputOptions): void
  /**
   * Run one side question as a live transcript block.
   *
   * The block is appended before the work starts and updated as the answer
   * arrives, so a side question is asked and read in place: no second prompt to
   * collect the question, no card to sit through, no reader to leave. `onUpdate`
   * receives the accumulated text; the promise settles with what to show once the
   * consultation ends.
   */
  asideQuestion?(request: {
    question: string
    run: (onUpdate: (text: string) => void, signal: AbortSignal) => Promise<{ text: string; detail?: string; failed?: boolean }>
    signal: AbortSignal
  }): Promise<void>
  /**
   * Run one Shell line as a live transcript card.
   *
   * `onOutput` receives the accumulated output as the command writes it, so the
   * card streams in place instead of waiting for an exit gesture; the promise
   * settles with the exit code when the command finishes. The provider owns the
   * block, so a caller never has to append rows itself.
   */
  shellCommand?(request: TuiShellRequest): Promise<TuiShellResult>
  /** Bind the product-owned Agent settings section; only one binding may be active. */
  bindAgentBehaviorSettings?(binding: TuiAgentBehaviorSettingsBinding): () => void
  /** Optional-feature states persisted in the active Profile patch, when feature toggles are available. */
  featureStates?(): Readonly<Record<string, boolean>> | undefined
  /** Persist one optional-feature toggle through the Profile patch; false when no patch is writable. */
  setFeature?(id: string, enabled: boolean): Promise<boolean>
  /** Currently applied preferences, for sibling rows that must honor them. */
  prefs(): TuiPrefs
  /** Temporarily own the composer and collect one human answer. */
  prompt(request: TuiPrompt): Promise<string | null>
  /**
   * Replace the transcript while retaining earlier terminal output. Opening a
   * session adds a boundary; /new adds one only after transcript content.
   * Initial presentation and refreshes omit it. Defaults to opening a session.
   */
  replaceSession(
    events: readonly SessionEvent[],
    presentations?: ReadonlyMap<number, TuiToolPresentation>,
    status?: TuiStatus,
    reason?: TuiTranscriptReplacement,
  ): void
  /** Find text in the current transcript after its initial history paint. */
  searchTranscript?(query: string): void
  /** Update session identity, recent rows, projected controls, and aggregate figures. */
  setSession(info: {
    id: string
    /** Folded title of the active session, when it has one. */
    title?: string
    recent: readonly TuiRecentSession[]
    stats?: TuiSessionStats
    controls?: TuiSessionControls
  }): void
  /** Bind the empty-composer continuation gesture to the active session runtime. */
  setContinueHandler?(handler: (request: { sessionId: string; failureSeq: number }) => Promise<void>): () => void
  /**
   * Read the next submitted composer value. Resolves null when the user quits
   * (Ctrl-D on empty input, or stdin EOF in non-tty mode), on dispose, or when
   * `signal` aborts (the runner unmount must not leak a pending read). One
   * in-flight call at a time.
   */
  readInput(signal?: AbortSignal): Promise<TuiSubmission | null>
  /** Restore an unaccepted submission to its original session draft, or the current draft when omitted. */
  restoreInput(submission: TuiSubmission, sessionId?: string): void
  /** Resolve one queued-message back-navigation request into the composer. */
  resolveQueueEdit(submission: TuiSubmission | null, request?: TuiQueueEditRequest): void
  /**
   * Subscribe to Ctrl-C. The listener fires when the user presses Ctrl-C
   * while a turn is running; an idle Ctrl-C clears the input line instead.
   * @returns disposer removing the listener.
   */
  onInterrupt(listener: () => void): () => void
  /**
   * Subscribe to an Up gesture while browsing queued follow-ups. The session
   * runtime owns removing the previous durable message and resolving the
   * request through {@link resolveQueueEdit}.
   * @returns disposer removing the listener.
   */
  onQueueEdit(listener: (request?: TuiQueueEditRequest) => void): () => void
  readonly pendingInputs: TuiPendingInputs
  /** Open the current root goal without submitting the composer draft. */
  setGoalHandler?(handler: (signal: AbortSignal) => Promise<void>): () => void
  /** Open the optional Timeline task tree without submitting the composer draft. */
  setTimelineHandler?(handler: (signal: AbortSignal) => Promise<void>): () => void

  /** Review a recorded turn's comparisons without submitting the composer draft. */
  setWorkspaceReviewHandler?(handler: (request: { sessionId: string; turn: number; file?: number; signal: AbortSignal }) => Promise<void>): () => void

  /** Open message management through the session owner without submitting the composer. */
  setQueueHandler(handler: (signal: AbortSignal) => Promise<void>): () => void
  /**
   * Subscribe to the idle double-Escape gesture that opens conversation rewind.
   * @returns disposer removing the listener.
   */
  onRewind(listener: () => void): () => void
  /**
   * Subscribe to a request to open one descendant transcript.
   * @returns disposer removing the listener.
   */
  onInspectSubagent(listener: (id: string) => void): () => void
  /** Open one durable workflow from the shared roster. */
  onInspectWorkflow?(listener: (id: string) => void): () => void
  /**
   * Subscribe to a request to return from a descendant transcript to the parent.
   * @returns disposer removing the listener.
   */
  onInspectClose(listener: () => void): () => void
  /**
   * Subscribe to a composer submission meant for the inspected continuable child.
   * The provider does not resolve {@link readInput} for these submissions.
   * @returns disposer removing the listener.
   */
  onInspectSubmit(listener: (submission: TuiSubmission) => void): () => void
  /** Replace the optional `@` session candidate source used by composer completion. */
  setSessionSearch(search?: (
    query: string,
    signal?: AbortSignal,
  ) => Promise<readonly { sessionId: string; label: string; cwd?: string }[]>): void
  /** Replace the optional `@` file candidate source used by composer completion. */
  setFileSearch(search?: (
    query: string,
    signal?: AbortSignal,
  ) => Promise<readonly { path: string; kind: 'file' | 'directory' }[]>): void
  /** Replace the optional `@` installed-plugin candidate source used by composer completion. */
  setPluginSearch?(search?: (
    query: string,
    signal?: AbortSignal,
  ) => Promise<readonly { packageName: string; label?: string; description?: string }[]>): void
  /** Replace the optional Harness image-admission check applied when a paste drafts an image. */
  setImageValidator(validate?: (image: TuiInputImage) => Promise<void>): void
  /** Restore the terminal and settle input immediately, then await bounded integration teardown. */
  dispose(): void | Promise<void>
}

declare module '@deepseek-ai/cordis' {
  interface Context {
    omdshWebProviders: WebSettingsDirectory
    /** The omdsh terminal presentation service. */
    tui: TuiService
  }
}
