import { PassThrough } from 'node:stream'
import type { SessionEvent } from '@deepseek-ai/dsh-session'
import { stripAnsi } from '../chrome/width.ts'
import type { LocalTui, TerminalLike } from '../runtime/provider-local.ts'
import { HerdrAgentReporter, type HerdrRequest } from '../runtime/herdr-agent.ts'
export const PNG_1X1 = new Uint8Array(Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAusB9Y9Zk5sAAAAASUVORK5CYII=',
  'base64',
))

export const flushAsyncPaste = async (): Promise<void> => {
  await new Promise<void>(resolve => { setImmediate(resolve) })
}

export class FakeTerminal implements TerminalLike {
  captured = ''
  writes = 0
  raw = false
  destroyed = false
  columns = 60
  rows = 24
  resizeListener: (() => void) | undefined
  output = {
    isTTY: true,
    write: (chunk: string): void => { this.writes += 1; this.captured += chunk },
  }
  input = Object.assign(new PassThrough(), {
    isTTY: true,
    setRawMode: (on: boolean): void => { this.raw = on },
    destroy: (): void => { this.destroyed = true },
  })
  width(): number { return this.columns }
  height(): number { return this.rows }
  onResize(listener: () => void): () => void {
    this.resizeListener = listener
    return () => { this.resizeListener = undefined }
  }
  resize(columns: number, rows: number): void {
    this.columns = columns
    this.rows = rows
    this.resizeListener?.()
  }
}

export function ev(type: string, data: unknown, seq: number): SessionEvent {
  return { type, seq, time: seq, data } as unknown as SessionEvent
}

export const press = (term: { input: PassThrough }, bytes: string): void => {
  term.input.write(bytes)
}

/** Herdr reporter over a recording transport, so no test touches the real socket. */
export function createHerdrRecorder(): { requests: HerdrRequest[]; reporter: HerdrAgentReporter } {
  const requests: HerdrRequest[] = []
  const reporter = new HerdrAgentReporter({
    env: { HERDR_ENV: '1', HERDR_PANE_ID: 'w1:p2', HERDR_SOCKET_PATH: '/tmp/omdsh-herdr-test.sock' },
    transport: () => ({ send: request => { requests.push(request) } }),
    now: () => 1_000,
  })
  return { requests, reporter }
}

export function emulatedScreenRows(output: string): string[] {
  const rows: string[] = ['']
  let row = 0
  let column = 0
  const tokens = output.match(/\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)|\x1b\[[?0-9;]*[ -/]*[@-~]|\r|\n|[^\x1b\r\n]+/gu) ?? []
  for (const token of tokens) {
    if (token === '\r') {
      column = 0
      continue
    }
    if (token === '\n') {
      row += 1
      rows[row] ??= ''
      continue
    }
    if (token.startsWith('\x1b]')) continue
    if (token.startsWith('\x1b[')) {
      const operation = token.at(-1)
      const rawParams = token.slice(2, -1).replace(/^\?/u, '')
      const params = rawParams.split(';').map(value => Number(value || '1'))
      const amount = params[0] ?? 1
      if (operation === 'A') row = Math.max(0, row - amount)
      else if (operation === 'B') row += amount
      else if (operation === 'C') column += amount
      else if (operation === 'D') column = Math.max(0, column - amount)
      else if (operation === 'H' || operation === 'f') {
        row = Math.max(0, (params[0] ?? 1) - 1)
        column = Math.max(0, (params[1] ?? 1) - 1)
      } else if (operation === 'J' && rawParams === '2') {
        rows.splice(0, rows.length, '')
      } else if (operation === 'K') {
        rows[row] = (rows[row] ?? '').slice(0, column)
      }
      rows[row] ??= ''
      continue
    }
    const current = rows[row] ?? ''
    rows[row] = current.slice(0, column) + token + current.slice(column + token.length)
    column += token.length
  }
  return Array.from(rows, value => value ?? '')
}

/**
 * A terminal that scrolls: rows pushed off the top land in `history`, the way a
 * real terminal's native scrollback does. The plain emulator above keeps every
 * row it was ever told about, so it cannot show a fold blanking the screen or
 * a transcript replayed into history.
 */
export class ScrollingTerminal implements TerminalLike {
  captured = ''
  screen: string[]
  history: string[] = []
  #row = 0
  #col = 0
  output = { isTTY: true, write: (chunk: string): void => this.#write(chunk) }
  input = Object.assign(new PassThrough(), { isTTY: true, setRawMode: (): void => {}, destroy: (): void => {} })
  constructor(public columns: number, readonly rows: number) {
    this.screen = Array.from({ length: rows }, () => '')
  }
  width(): number { return this.columns }
  height(): number { return this.rows }
  resizeListener: (() => void) | undefined
  onResize(listener: () => void): () => void {
    this.resizeListener = listener
    return () => { this.resizeListener = undefined }
  }
  resize(columns: number): void {
    this.columns = columns
    this.resizeListener?.()
  }
  visible(): string[] { return this.screen.map(row => stripAnsi(row)) }
  scrollback(): string[] { return this.history.map(row => stripAnsi(row)) }
  #write(chunk: string): void {
    this.captured += chunk
    for (const token of chunk.match(/\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)|\x1b\[[?0-9;]*[ -/]*[@-~]|\r\n|\r|\n|[^\r\n\x1b]+/gu) ?? []) {
      if (token.startsWith('\x1b]')) continue
      if (token === '\r\n' || token === '\n') {
        if (this.#row === this.rows - 1) {
          this.history.push(this.screen.shift() ?? '')
          this.screen.push('')
        } else this.#row += 1
        if (token === '\r\n') this.#col = 0
      } else if (token === '\r') this.#col = 0
      else if (token.startsWith('\x1b[')) {
        const final = token.at(-1)
        const params = token.slice(2, -1).replace(/^\?/u, '').split(';').map(value => Number(value || '1'))
        if (final === 'H') {
          this.#row = Math.min(this.rows - 1, (params[0] ?? 1) - 1)
          this.#col = (params[1] ?? 1) - 1
        } else if (final === 'K') this.screen[this.#row] = (params[0] ?? 0) === 2 ? '' : (this.screen[this.#row] ?? '').slice(0, this.#col)
        else if (final === 'J' && (params[0] === 2 || params[0] === 3)) this.screen = this.screen.map(() => '')
      } else {
        const current = (this.screen[this.#row] ?? '').padEnd(this.#col)
        this.screen[this.#row] = current.slice(0, this.#col) + token + current.slice(this.#col + token.length)
        this.#col += token.length
      }
    }
  }
}

/** One turn with many steps, each a thought and two reads, then an answer. */
export function longTurn(tui: LocalTui, steps: number, answerLines: number, end = true, turn = 1): void {
  const tag = turn === 1 ? 'c' : `t${turn}c`
  let seq = turn * 1000
  tui.event(ev('user/message', { source: { kind: 'user' }, content: [{ type: 'text', text: `map the project ${turn}` }] }, seq++))
  tui.event(ev('turn/start', { turn }, seq++))
  for (let step = 1; step <= steps; step += 1) {
    tui.event(ev('assistant/message', {
      turn, step, message: { role: 'assistant', content: [{ type: 'reasoning', text: `Step ${step} reads two more files.` }] },
    }, seq++))
    for (const part of ['a', 'b']) {
      const id = `${tag}${step}${part}`
      tui.event(ev('tool/call', { turn, step, callId: id, name: 'read', arguments: `{"path":"src/${id}.ts"}` }, seq++))
      tui.event(ev('tool/result', { message: { role: 'tool', toolCallId: id, content: [{ type: 'text', text: 'x' }] } }, seq++))
    }
    // Settlements coalesce into one paint while a turn runs; a status change
    // paints at once, which is what puts a frame between steps as a real
    // terminal would have.
    tui.setStatus('running')
  }
  const answer = Array.from({ length: answerLines }, (_, i) => `answer ${turn} line ${i}`).join('\n\n')
  if (answer !== '') {
    tui.event(ev('assistant/message', {
      turn, step: steps + 1, message: { role: 'assistant', content: [{ type: 'text', text: answer }] },
    }, seq++))
    tui.setStatus('running')
  }
  if (end) {
    tui.event(ev('turn/end', { turn, reason: { kind: 'completed' } }, seq++))
    tui.setStatus('idle')
  }
}
