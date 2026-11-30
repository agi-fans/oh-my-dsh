/** Root activity projected once for Herdr and the foreground terminal. */
import { createHash } from 'node:crypto'
import { basename, isAbsolute, sep } from 'node:path'
import { hostname } from 'node:os'
import { pathToFileURL } from 'node:url'

export type AgentActivityState = 'idle' | 'working' | 'blocked'
export type TerminalAttentionKind = 'permission' | 'question' | 'auth'
export interface AgentActivityStatus { readonly state: AgentActivityState; readonly message?: string; readonly kind?: TerminalAttentionKind }
export type TerminalProgramState = AgentActivityState | 'done' | 'error'
export interface TerminalProgramStatus {
  readonly state: TerminalProgramState
  readonly title?: string
  readonly message?: string
  readonly kind?: TerminalAttentionKind
}
export const TERMINAL_TITLE_MODES = ['status', 'session', 'workspace', 'off'] as const
export type TerminalTitleMode = typeof TERMINAL_TITLE_MODES[number]
export const TERMINAL_STATE_MODES = ['auto', 'on', 'off'] as const
export type TerminalStateMode = typeof TERMINAL_STATE_MODES[number]
export const PROGRAM_STATUS_QUERY = '\x1b]7501;?\x1b\\'

/** The command a terminal runs to bring a program back after restart (OSC 7577). */
export interface ProgramResumeCommand {
  /** Bare command name on PATH or absolute path, followed by arguments. */
  readonly argv: readonly string[]
  /** Absolute working directory to resume in. */
  readonly cwd?: string
}

/** Sender identity for OSC 7577; `time` is Unix epoch seconds. */
export interface ProgramResumeSender {
  readonly token: string
  readonly pid: number
  readonly time: number
}

const PROGRAM_RESUME_TOKEN_ENV = 'OSC7577_TOKEN'
const MAX_PROGRAM_RESUME_BYTES = 2048
const MAX_PROGRAM_RESUME_ARGV = 64
const CONTROL_CHAR = /[\u0000-\u001f\u007f-\u009f]/u

/**
 * Remove and return the OSC 7577 authentication token from `env` so child
 * processes never inherit permission to register terminal resume commands.
 */
export function takeProgramResumeToken(env: NodeJS.ProcessEnv = process.env): string | undefined {
  const token = env[PROGRAM_RESUME_TOKEN_ENV]
  delete env[PROGRAM_RESUME_TOKEN_ENV]
  return token || undefined
}

function isReportableResumeText(text: string): boolean {
  return text.isWellFormed() && !CONTROL_CHAR.test(text)
}

function isReportableResumeCommand(command: ProgramResumeCommand): boolean {
  const [program] = command.argv
  if (program === undefined || command.argv.length > MAX_PROGRAM_RESUME_ARGV) return false
  const isBareName = program.length > 0 && !program.startsWith('-') && !/[\\/]/u.test(program)
  if (!isBareName && !isAbsolute(program)) return false
  if (command.cwd !== undefined && !(isAbsolute(command.cwd) && isReportableResumeText(command.cwd))) return false
  return command.argv.every(isReportableResumeText)
}

function formatProgramResumeReport(pairs: readonly string[], sender: ProgramResumeSender): string {
  const body = [`pid=${sender.pid}`, `time=${sender.time}`, ...pairs].join(':')
  const mac = createHash('sha256').update(`${body}:${sender.token}`, 'utf8').digest('hex')
  return `\x1b]7577;${body}:mac=${mac}\x1b\\`
}

/** Encode an OSC 7577 resume command, or undefined if the command exceeds protocol constraints. */
export function programResumeSequence(command: ProgramResumeCommand, sender: ProgramResumeSender): string | undefined {
  if (!isReportableResumeCommand(command)) return undefined
  const pairs = [`argv=${command.argv.map(arg => Buffer.from(arg, 'utf8').toString('base64')).join(',')}`]
  if (command.cwd !== undefined) pairs.push(`cwd=${Buffer.from(command.cwd, 'utf8').toString('base64')}`)
  const sequence = formatProgramResumeReport(pairs, sender)
  return Buffer.byteLength(sequence, 'utf8') <= MAX_PROGRAM_RESUME_BYTES ? sequence : undefined
}

/** Encode an OSC 7577 clear report so the terminal removes the sender's resume command. */
export function programResumeClearSequence(sender: ProgramResumeSender): string {
  return formatProgramResumeReport(['clear=1'], sender)
}

function clean(value: string | undefined, limit: number): string | undefined {
  if (value === undefined) return undefined
  const text = [...value.replace(/[\u0000-\u001f\u007f-\u009f]/gu, ' ').replace(/\s+/gu, ' ').trim()].slice(0, limit).join('')
  return text === '' ? undefined : text
}

/** Status protocol carries titles only, never prompts, tool input or error payloads. */
export function programStatusSequence(status: TerminalProgramStatus | 'clear'): string {
  if (status === 'clear') return '\x1b]7501;state=clear:app=omdsh\x1b\\'
  const title = clean(status.title, 240)
  const message = clean(status.message, 240)
  const kind = status.state === 'blocked' && status.kind !== undefined ? `:kind=${status.kind}` : ''
  return `\x1b]7501;state=${status.state}:app=omdsh${kind}${title === undefined ? '' : `:title=${Buffer.from(title).toString('base64')}`}${message === undefined ? '' : `:msg=${Buffer.from(message).toString('base64')}`}\x1b\\`
}

export function workingDirectorySequence(cwd: string): string {
  // A directory separator also preserves trailing control bytes in Node's URL conversion.
  const url = pathToFileURL(cwd.endsWith(sep) ? cwd : cwd + sep)
  if (url.hostname === '') url.hostname = hostname()
  return `\x1b]7;${url.href}\x1b\\`
}

/** Progress has no measured percentage. Waiting and failure retain distinct states. */
export function terminalProgressSequence(state: TerminalProgramState | 'clear'): string {
  const codes: Record<TerminalProgramState | 'clear', string> = {
    idle: '0', working: '3', blocked: '4;0', done: '0', error: '2;0', clear: '0',
  }
  return `\x1b]9;4;${codes[state]}\x07`
}

/** These lifecycle reports can themselves create a terminal notification. */
export function programStatusNeedsAttention(state: TerminalProgramState): boolean {
  return state === 'blocked' || state === 'done' || state === 'error'
}

export function settledProgramState(reason = 'completed'): 'idle' | 'done' | 'error' {
  if (reason === 'complete' || reason === 'completed') return 'done'
  if (reason === 'aborted' || reason === 'interrupted') return 'idle'
  return 'error'
}

const STATE_LABELS: Record<TerminalProgramState, string> = { idle: 'Ready', working: 'Working', blocked: 'Needs input', done: 'Done', error: 'Failed' }
export function terminalTitle(
  mode: TerminalTitleMode,
  status: TerminalProgramStatus,
  session: string | undefined,
  cwd: string,
  branch?: string,
  nativeStatus = false,
): string {
  if (mode === 'off') return ''
  if (mode === 'session' || (mode === 'status' && nativeStatus)) return clean(session, 120) ?? ''
  const workspace = [basename(cwd), branch].filter(Boolean).join(' · ')
  if (nativeStatus) return clean(workspace, 120) ?? ''
  const subject = mode === 'workspace' ? workspace : session ?? basename(cwd)
  return clean([STATE_LABELS[status.state], subject, 'omdsh'].filter(Boolean).join(' · '), 120) ?? ''
}

export class AgentActivityController {
  #running = false
  #compacting: string | undefined
  #prompts: { message?: string; kind: TerminalAttentionKind }[] = []
  #last: string | undefined
  #result: 'idle' | 'done' | 'error' = 'idle'

  get current(): AgentActivityStatus {
    const prompt = this.#prompts.at(-1)
    return prompt === undefined
      ? { state: this.#running || this.#compacting !== undefined ? 'working' : 'idle' }
      : { state: 'blocked', ...prompt }
  }
  get program(): TerminalProgramStatus {
    const current = this.current
    return current.state === 'idle' ? { state: this.#result } : current
  }
  start(): AgentActivityStatus { return this.#publish(true)! }
  setRunning(running: boolean): AgentActivityStatus | undefined {
    if (running && !this.#running && this.#compacting === undefined) this.#result = 'idle'
    this.#running = running
    return this.#publish()
  }
  compactionStart(id = ''): AgentActivityStatus | undefined {
    if (!this.#running && this.#compacting === undefined) this.#result = 'idle'
    this.#compacting = id
    return this.#publish()
  }
  compactionEnd(id?: string, error?: string): AgentActivityStatus | undefined {
    if (this.#compacting === undefined || (id !== undefined && this.#compacting !== id)) return undefined
    this.#compacting = undefined
    if (!this.#running) this.#result = error === undefined ? 'done' : 'error'
    return this.#publish()
  }
  settled(reason: string): void { this.#result = settledProgramState(reason) }
  resetResult(): void { this.#result = 'idle'; this.#compacting = undefined }
  prompt(message?: string, kind: TerminalAttentionKind = 'question'): AgentActivityStatus | undefined {
    const text = clean(message, 240)
    this.#prompts.push({ kind, ...(text === undefined ? {} : { message: text }) })
    return this.#publish()
  }
  promptResolved(): AgentActivityStatus | undefined { if (this.#prompts.length === 0) return undefined; this.#prompts.pop(); return this.#publish() }
  #publish(force = false): AgentActivityStatus | undefined {
    const next = this.current
    const signature = `${next.state}\0${next.kind ?? ''}\0${next.message ?? ''}`
    if (!force && signature === this.#last) return undefined
    this.#last = signature
    return next
  }
}
