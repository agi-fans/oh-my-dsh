import { PassThrough } from 'node:stream'
import { describe, expect, it, vi } from 'vitest'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import * as JsonlSessionPersistence from '@deepseek-ai/dsh-session-persistence-jsonl'
import { Context } from '@deepseek-ai/cordis'
import type { Agent, AgentHandle, ModelSelection } from '@deepseek-ai/dsh-agent'
import CommandRuntime from '@deepseek-ai/dsh-commands'
import { AttachmentId } from '@deepseek-ai/dsh-attachment'
import type { TuiSubmission } from '../definition.ts'
import { createToolResultMessage, createUserMessage, ToolCallId } from '@deepseek-ai/dsh-llm'
import { SessionId, SessionLogOffset, type SessionEvent, type SessionHeaderMeta } from '@deepseek-ai/dsh-session'
import SessionStore from '@deepseek-ai/dsh-session-store'
import { createStoredSession } from '../test-support/session.ts'
import { stripAnsi } from '../chrome/width.ts'
import { LocalTui, type TerminalLike } from '../runtime/provider-local.ts'
import { SessionRuntime } from './session-controller.ts'
import { readSessionLibrary, setSessionLabel, updateSessionLibrary } from './session-library.ts'
import { registerCommands } from '../commands/registration.ts'

/** Agent-owned selection stand-in: the runtime reads it and records replacements. */
function stubModel(initial: ModelSelection) {
  let current: ModelSelection | undefined = initial
  return { current: () => current, select: (next: ModelSelection) => { current = next } }
}


class ScrollingTerminal implements TerminalLike {
  captured = ''
  screen: string[]
  history: string[] = []
  #row = 0
  #col = 0
  output = { isTTY: true, write: (chunk: string): void => this.#write(chunk) }
  input = Object.assign(new PassThrough(), { isTTY: true, setRawMode: (): void => {}, destroy: (): void => {} })
  constructor(readonly columns: number, readonly rows: number) {
    this.screen = Array.from({ length: rows }, () => '')
  }
  width(): number { return this.columns }
  height(): number { return this.rows }
  visible(): string[] { return this.screen.map(row => stripAnsi(row)) }
  scrollback(): string[] { return this.history.map(row => stripAnsi(row)) }
  #write(chunk: string): void {
    this.captured += chunk
    for (const token of chunk.match(/\x1b\[[?0-9;]*[ -/]*[@-~]|\r\n|\r|\n|[^\r\n\x1b]+/gu) ?? []) {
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

/** Real controller and TUI, with only external agent execution replaced. */
async function fixture(tty = false, durableRoot?: string, commands = false) {
  const ctx = new Context()
  await ctx.plugin(SessionStore)
  if (commands) await ctx.plugin(CommandRuntime)
  if (durableRoot !== undefined) await ctx.plugin(JsonlSessionPersistence, { root: durableRoot, compression: 'none' })
  const contexts: Context[] = []
  const presets = {
    defaultId: 'standard',
    presetForSession: () => 'standard',
    resolve: vi.fn(async (id?: string) => ({ id: id ?? 'standard' })),
    mount: async () => ({ id: 'standard' }),
    recompose: async (_ctx: Context, id: string) => ({ id }),
  }
  ctx.provide('agentPresets', presets)
  ctx.provide('tools', { getAll: () => [] })
  const agents = new Map<string, Agent>()
  async function create(options: {
    sessionId?: string
    resumeSessionId?: string
    seed?: readonly SessionEvent[]
    meta?: SessionHeaderMeta
    inheritedEventCount?: SessionLogOffset
    setup?: (context: Context, agent: Agent) => Promise<void>
  }) {
    const agentCtx = new Context()
    contexts.push(agentCtx)
    await agentCtx.plugin(CommandRuntime)
    agentCtx.provide('agentPresets', presets)
    agentCtx.provide('sessionProjections', { stateOf: () => 'standard' })
    agentCtx.provide('tools', { presentAs: () => () => undefined })
    agentCtx.provide('permissionPresets', { names: [], optionOf: () => undefined, current: () => undefined })
    const id = SessionId(options.resumeSessionId ?? options.sessionId!)
    const session = ctx.sessions.get(id) ?? createStoredSession(ctx, id, { seed: options.seed,
      ...(options.meta === undefined ? {} : { meta: options.meta }),
      ...(options.inheritedEventCount === undefined ? {} : { inheritedEventCount: options.inheritedEventCount }) })
    const agent = { id, ctx: agentCtx, session, status: 'idle', model: stubModel({ provider: 'deepseek', model: 'deepseek-chat' }), inbox: { nextTurn: [], nextStep: [], clear: vi.fn() } } as unknown as Agent
    agents.set(id, agent)
    await options.setup?.(agentCtx, agent)
    return { agent, dispose: async () => undefined } as unknown as AgentHandle
  }
  async function createFromData(
    data: { readonly header: { readonly id: SessionId; readonly cwd?: string; readonly parentSession?: SessionId; readonly isSeeded?: boolean; readonly agentPreset?: string }; readonly inheritedEventCount: SessionLogOffset; snapshotEvents(): readonly SessionEvent[] },
    options?: { setup?: (context: Context, agent: Agent) => Promise<void> },
  ) {
    return create({
      sessionId: data.header.id,
      seed: data.snapshotEvents(),
      inheritedEventCount: data.inheritedEventCount,
      meta: {
        ...(data.header.cwd === undefined ? {} : { cwd: data.header.cwd }),
        ...(data.header.parentSession === undefined ? {} : { parentSession: data.header.parentSession }),
        isSeeded: data.header.isSeeded === true,
        ...(data.header.agentPreset === undefined ? {} : { agentPreset: data.header.agentPreset }),
      },
      ...(options?.setup === undefined ? {} : { setup: options.setup }),
    })
  }
  ctx.provide('agents', { create, createFromData, resume: create, get: (id: string) => agents.get(id) })
  ctx.provide('agentDefaultModel', {
    currentSelection: () => ({ provider: 'deepseek-official', model: 'deepseek-v4-pro' }),
  })
  const terminal = tty ? new ScrollingTerminal(80, 20) : undefined
  let output = ''
  const input = terminal?.input ?? Object.assign(new PassThrough(), { isTTY: false })
  const tui = new LocalTui({
    input,
    output: { isTTY: tty, write: (chunk: string) => { output += chunk; terminal?.output.write(chunk) } },
    width: () => 80, height: () => 20,
  }, 'm', false, 'dark', async () => {}, { deferInitialRender: tty })
  // The production gate holds the first frame until the probe's DA1 sentinel;
  // these fixtures run as the interactive TTY, so answer it.
  if (tty) input.write('\x1b[?62;22c')
  const runtime = new SessionRuntime(ctx, tui, durableRoot === undefined ? {} : { stateDir: join(durableRoot, 'omdsh') })
  return {
    ctx, runtime, tui, input, terminal, presets,
    output: () => output,
    resetOutput: () => { output = '' },
    async dispose() {
      await runtime.dispose()
      tui.dispose()
      await ctx.fiber.dispose()
      for (const context of contexts) await context.fiber.dispose()
    },
  }
}

describe('session transcript boundaries', () => {
  it('submits a skill with ordered attachments and the original recovery receipt', async () => {
    const name = 'review'
    const f = await fixture(false, undefined, true)
    f.ctx.on('session/flush', () => {})
    const file = { attachmentId: AttachmentId('skill-file'), name: '任务.txt', bytes: 10 }
    const image = { attachmentId: AttachmentId('skill-image'), mediaType: 'image/png' as const, width: 1, height: 1, bytes: 3 }
    const saveImages = vi.fn(async () => [image])
    f.ctx.provide('attachments', { saveImages } as never)
    f.ctx.provide('skills', { list: async () => [{ name: 'review', description: 'Review', invocation: { userInvocable: true, modelInvocable: false } }] } as never)
    const draft: TuiSubmission = { text: `  /${name}  检查 原文`, images: [{ data: new Uint8Array([1, 2, 3]), mediaType: 'image/png' }], files: [file],
      segments: [{ kind: 'file', index: 0 }, { kind: 'text', text: `  /${name}  检查 ` }, { kind: 'image', index: 0 }, { kind: 'text', text: '原文' }] }
    const prepare = vi.spyOn(f.tui.pendingInputs, 'prepare')
    try {
      await f.runtime.start()
      const admit = vi.fn()
      Object.assign(f.runtime.agent!, { followup: admit })
      expect(await f.runtime.execute(draft, new AbortController().signal)).toBe(true)
      expect(admit).toHaveBeenCalledOnce()
      const message = admit.mock.calls[0]![0]
      expect(message.content).toEqual([
        { type: 'file', attachment: file }, { type: 'text', text: '  /review  检查 ' },
        { type: 'image', attachment: image }, { type: 'text', text: '原文' },
      ])
      expect(prepare.mock.calls[0]?.[0]).toBe(draft)
      expect(prepare).toHaveBeenCalledWith(draft, message.id)
      expect(draft.segments?.[1]).toEqual({ kind: 'text', text: `  /${name}  检查 ` })
      expect(saveImages).toHaveBeenCalledOnce()
    } finally { await f.dispose() }
  })

  it.each(['lookup', 'upload', 'switch', 'failure'])('does not admit skill input after %s cancellation or failure', async stage => {
    const f = await fixture(false, undefined, true), abort = new AbortController()
    const list = vi.fn(async () => [{ name: 'review', description: 'Review', invocation: { userInvocable: true, modelInvocable: true } }])
    f.ctx.provide('skills', { list } as never)
    const saveImages = vi.fn(async () => {
      if (stage === 'failure') throw new Error('upload failed')
      if (stage === 'switch') await f.runtime.newSession(f.runtime.agent!)
      else abort.abort()
      return []
    })
    f.ctx.provide('attachments', { saveImages } as never)
    try {
      await f.runtime.start()
      const admit = vi.fn()
      Object.assign(f.runtime.agent!, { followup: admit })
      if (stage === 'lookup') list.mockImplementationOnce(async () => { abort.abort(); return [{ name: 'review', description: 'Review', invocation: { userInvocable: true, modelInvocable: true } }] })
      await expect(f.runtime.execute({ text: '/review', images: [{ data: new Uint8Array([1]), mediaType: 'image/png' }] }, abort.signal)).rejects.toThrow()
      expect(admit).not.toHaveBeenCalled()
      if (stage === 'lookup') expect(saveImages).not.toHaveBeenCalled()
    } finally { await f.dispose() }
  })

  it('keeps same-named commands authoritative without inventing skill aliases', async () => {
    const f = await fixture(false, undefined, true)
    f.ctx.provide('skills', { list: async () => [{ name: 'review', description: 'Skill review', invocation: { userInvocable: true, modelInvocable: true } }, { name: 'help', description: 'Skill help', invocation: { userInvocable: true, modelInvocable: true } }] } as never)
    const handler = vi.fn(() => ({ kind: 'error' as const, text: 'Command refused' }))
    f.ctx.commands.register({ name: 'review', description: 'Command review', handler })
    const catalog = vi.spyOn(f.tui, 'setCommands')
    try {
      await f.runtime.start()
      const admit = vi.fn()
      Object.assign(f.runtime.agent!, { followup: admit })
      expect(catalog.mock.lastCall?.[0]).toEqual(expect.arrayContaining([
        expect.objectContaining({ name: 'review', description: 'Command review' }),
      ]))
      expect(await f.runtime.execute('/review', new AbortController().signal)).toBe(true)
      expect(handler).toHaveBeenCalledOnce()
      expect(admit).not.toHaveBeenCalled()
      expect(catalog.mock.lastCall?.[0].some(entry => entry.skill !== undefined)).toBe(false)
      expect(await f.runtime.execute('/skill:review', new AbortController().signal)).toBe(false)
      expect(admit).not.toHaveBeenCalled()
    } finally { await f.dispose() }
  })

  it.each(['success', 'reject', 'throw', 'cancel'] as const)('admits file commands and restores rejected drafts (%s)', async outcome => {
    const f = await fixture(true, undefined, true)
    const file = { attachmentId: AttachmentId('command-file'), name: 'task.txt', bytes: 10 }
    const draft: TuiSubmission = { text: '/filetask off', images: [], files: [file],
      segments: [{ kind: 'text', text: '/filetask off' }, { kind: 'file', index: 0 }] }
    const abort = new AbortController(), restore = vi.spyOn(f.tui, 'restoreInput')
    f.ctx.provide('attachments', {} as never)
    const handler = vi.fn(invocation => {
      expect(invocation.attachments).toEqual([{ type: 'file', attachment: file }])
      if (outcome === 'throw') throw new Error('command failed')
      if (outcome === 'cancel') { abort.abort(); return new Promise<never>(() => {}) }
      return outcome === 'reject' ? { kind: 'error' as const, text: 'off rejects attachments' } : { kind: 'success' as const }
    })
    f.ctx.commands.register({ name: 'filetask', description: 'File task', input: { hint: 'Task', attachments: true }, handler })
    const execute = vi.spyOn(f.ctx.commands, 'execute')
    try {
      await f.runtime.start()
      if (outcome === 'throw' || outcome === 'cancel') await expect(f.runtime.execute(draft, abort.signal)).rejects.toThrow()
      else expect(await f.runtime.execute(draft, abort.signal)).toBe(true)
      expect(handler).toHaveBeenCalledOnce()
      if (outcome === 'reject') {
        expect(restore).toHaveBeenCalledWith(draft, f.runtime.agent!.session.id)
        const input = f.tui.readInput(); f.input.write('\r')
        expect(await input).toMatchObject(draft)
      } else expect(restore).not.toHaveBeenCalled()
      // Replaying a settled or aborted invocation's receipts cannot re-admit its files.
      const submitted = execute.mock.calls[0]![2]
      expect((await f.ctx.commands.execute(f.runtime.agent!, '/filetask', submitted, new AbortController().signal))?.result.kind).toBe('error')
      expect(handler).toHaveBeenCalledOnce()
    } finally { await f.dispose() }
  })

  it('creates an explicitly requested preset without changing the default', async () => {
    const f = await fixture()
    try {
      await f.runtime.start()
      const previous = f.runtime.agent!
      await f.runtime.newSession(previous, 'cordis')
      expect(f.presets.resolve).toHaveBeenLastCalledWith('cordis')
      expect(f.runtime.agent!.session.header.agentPreset).toBe('cordis')
      expect(f.presets.defaultId).toBe('standard')
      expect(f.runtime.agent!.session.deriveMessages()).toEqual([])
    } finally { await f.dispose() }
  })

  it('starts a fresh session without claiming earlier output was retained', async () => {
    const f = await fixture()
    try {
      await f.runtime.start()
      expect(f.runtime.agent).toBeDefined()
      expect(f.output()).not.toContain('session opened')
    } finally { await f.dispose() }
  })

  it('refreshes the tool catalog in the same session without a document boundary', async () => {
    const f = await fixture()
    try {
      await f.runtime.start()
      f.runtime.agent!.session.append('user/message', {
        source: { kind: 'user' }, content: [{ type: 'text', text: 'existing prompt' }],
      }, { surfaceOp: 'append' })
      f.resetOutput()
      f.ctx.emit('tools/change')
      expect(f.output()).toContain('existing prompt')
      expect(f.output()).not.toContain('session opened')
    } finally { await f.dispose() }
  })

  it('does not replay frozen rows when tools or presets refresh a live TTY session', async () => {
    const f = await fixture(true)
    try {
      await f.runtime.start()
      expect(f.output()).toContain('Oh-My-DSH v')
      const initialHistory = f.terminal!.scrollback()
      await f.runtime.changeAgentPreset(f.runtime.agent!, 'minimal')
      expect(f.terminal!.scrollback()).toEqual(initialHistory)
      f.runtime.agent!.session.append('user/message', {
        source: { kind: 'user' }, content: [{ type: 'text', text: Array.from({ length: 40 }, (_, index) => `catalog prompt ${index}`).join('\n') }],
      }, { surfaceOp: 'append' })
      const history = f.terminal!.scrollback()
      expect(history.join('\n')).toContain('catalog prompt 0')
      f.resetOutput()
      f.ctx.emit('tools/change')
      f.ctx.emit('tools/change')
      expect(f.terminal!.scrollback()).toEqual(history)
      expect(f.output()).not.toContain('catalog prompt 0')
      expect(f.output()).not.toContain('Oh-My-DSH v')
      expect(f.output()).not.toContain('session opened')
      expect(f.output()).toContain('catalog prompt 39')
    } finally { await f.dispose() }
  })

  it.each([false, true].flatMap(inspection => (['success', 'error'] as const).map(kind => ({ inspection, kind }))))('reveals a plugin text result after scrolling back (inspection=$inspection, kind=$kind)', async ({ inspection, kind }) => {
    const f = await fixture(true)
    try {
      await f.ctx.plugin(CommandRuntime)
      registerCommands(f.ctx, [{
        name: 'probe', description: 'Show a command result',
        handler: () => kind === 'success'
          ? { kind: 'success', text: 'COMMAND_RESULT_VISIBLE\n\nResult complete.' }
          : { kind: 'error', text: 'COMMAND_RESULT_VISIBLE\n\nResult failed.' },
      }], 'command-result fixture')
      await f.runtime.start()
      const session = f.runtime.agent!.session
      session.append('user/message', { source: { kind: 'user' }, content: [{ type: 'text', text: 'explain the files' }] }, { surfaceOp: 'append' })
      session.append('turn/start', { turn: 1 })
      session.append('assistant/message', { turn: 1, step: 1, message: { role: 'assistant', content: [
        { type: 'reasoning', text: 'First thought.\n\nThought detail.' },
        { type: 'text', text: Array.from({ length: 40 }, (_, index) => `answer line ${index}`).join('\n\n') },
      ] } }, { surfaceOp: 'append' })
      session.append('turn/end', { turn: 1, reason: { kind: 'completed' } })
      f.tui.setStatus('idle')
      if (inspection) f.input.write('\x0f')
      f.input.write('\x1b[5~\x1b[5~')
      expect(f.terminal!.visible().join('\n')).not.toContain('answer line 39')
      const history = f.terminal!.scrollback()
      const mark = f.output().length
      const input = f.tui.readInput()
      f.input.write('/probe\r')
      const submission = await input
      expect(submission?.text).toBe('/probe')
      expect(await f.runtime.execute(submission!.text, new AbortController().signal)).toBe(true)
      expect(f.terminal!.visible().join('\n')).toContain('COMMAND_RESULT_VISIBLE')
      expect(f.output().slice(mark)).toContain('COMMAND_RESULT_VISIBLE')
      expect(f.terminal!.scrollback().slice(0, history.length)).toEqual(history)
      expect(f.output().slice(mark)).not.toContain('\x1b[?1000l')
    } finally { await f.dispose() }
  })

  it('returns inspection to the transcript after a command that owns the screen', async () => {
    // `/trajectory` used to prove this path. The command is gone, so the same
    // contract is proven with a reader: a surface that takes the terminal must
    // hand mouse reporting and the exact scroll position back when it closes.
    const f = await fixture(true)
    try {
      await f.ctx.plugin(CommandRuntime)
      f.ctx.provide('tui', f.tui)
      await f.runtime.start()
      const session = f.runtime.agent!.session
      session.append('user/message', { source: { kind: 'user' }, content: [{ type: 'text', text: 'read the files' }] }, { surfaceOp: 'append' })
      session.append('turn/start', { turn: 1 })
      session.append('assistant/message', { turn: 1, step: 1, message: { role: 'assistant', content: [{ type: 'text', text: Array.from({ length: 30 }, (_, index) => `answer line ${index}`).join('\n\n') }] } }, { surfaceOp: 'append' })
      session.append('turn/end', { turn: 1, reason: { kind: 'completed' } })
      f.tui.setStatus('idle')
      f.input.write('\x0f\x1b[5~')
      const screen = f.terminal!.visible()
      const history = f.terminal!.scrollback()
      expect(screen.join('\n')).not.toContain('answer line 29')
      const mark = f.output().length
      const reader = f.tui.prompt({ title: 'Composition', question: 'Declared presets', detail: 'presets', presentation: 'document', allowCustom: false, notify: false })
      expect(f.output().slice(mark)).not.toContain('\x1b[?1000l')
      f.input.write('\x03')
      await reader
      expect(f.terminal!.visible()).toEqual(screen)
      expect(f.terminal!.scrollback()).toEqual(history)
      f.input.write('\x1b[<64;5;5M')
      expect(f.terminal!.visible()).not.toEqual(screen)
    } finally { await f.dispose() }
  })

  it('starts /new without a boundary when the previous session has no transcript content', async () => {
    const f = await fixture()
    try {
      await f.runtime.start()
      const previous = f.runtime.agent!
      f.tui.notice('Ready.')
      f.resetOutput()
      await f.runtime.newSession(previous)
      expect(f.runtime.agent!.id).not.toBe(previous.id)
      expect(f.output()).not.toContain('session opened')
    } finally { await f.dispose() }
  })

  it('separates /new from the previous session content', async () => {
    const f = await fixture()
    try {
      await f.runtime.start()
      const previous = f.runtime.agent!
      previous.session.append('user/message', {
        source: { kind: 'user' }, content: [{ type: 'text', text: 'earlier prompt' }],
      }, { surfaceOp: 'append' })
      f.resetOutput()
      await f.runtime.newSession(previous)
      expect(f.output()).toContain('session opened · earlier output retained')
    } finally { await f.dispose() }
  })

  it('keeps a boundary when a durable session is resumed', async () => {
    const f = await fixture()
    try {
      await f.runtime.start()
      const durable = createStoredSession(f.ctx, SessionId('durable'))
      durable.append('user/message', {
        source: { kind: 'user' }, content: [{ type: 'text', text: 'resumed prompt' }],
      }, { surfaceOp: 'append' })
      f.resetOutput()
      await f.runtime.resumeSession(f.runtime.agent!, durable.id, new AbortController().signal)
      expect(f.output()).toContain('session opened · earlier output retained')
      expect(f.output()).toContain('resumed prompt')
      expect(f.output().indexOf('session opened')).toBeLessThan(f.output().indexOf('resumed prompt'))
    } finally { await f.dispose() }
  })

  it('opens replayed PTC details with Ctrl+O after the resume confirmation', async () => {
    const f = await fixture(true, undefined, true)
    try {
      await f.runtime.start()
      const durable = createStoredSession(f.ctx, SessionId('session-ptc-replay'))
      const callId = ToolCallId('replayed-program')
      durable.append('turn/start', { turn: 1 })
      durable.append('user/message', {
        source: { kind: 'user' }, content: [{ type: 'text', text: 'Run the program' }],
      }, { surfaceOp: 'append' })
      durable.append('tool/call', {
        turn: 1, step: 1, callId, name: 'run_code', arguments: JSON.stringify({ code: 'const value = "replayed"\nreturn value', description: 'Run program' }),
      })
      durable.append('tool/result', {
        turn: 1, step: 1, message: createToolResultMessage({ callId, isError: false, content: [{ type: 'text', text: 'replayed result' }] }),
      }, { surfaceOp: 'append' })
      durable.append('turn/end', { turn: 1, reason: { kind: 'completed' } })
      registerCommands(f.ctx, [{ name: 'resume', description: 'Resume a session', handler: async invocation => {
        await f.runtime.resumeSession(invocation.agent, durable.id, invocation.signal)
        return { kind: 'success', text: `Resumed ${durable.id}.` }
      } }], 'resume fixture')
      await f.runtime.execute(`/resume ${durable.id}`, new AbortController().signal)
      expect(f.terminal!.visible().join('\n')).toContain(`Resumed ${durable.id}.`)
      void f.tui.readline()
      f.input.write('\x0f\r')
      const visible = f.terminal!.visible().join('\n')
      expect(visible).toContain('const value = "replayed"')
      expect(visible).toContain('replayed result')
    } finally { await f.dispose() }
  })

  it('changes the preset on a blank session without a document boundary', async () => {
    const f = await fixture()
    try {
      await f.runtime.start()
      f.resetOutput()
      expect(await f.runtime.changeAgentPreset(f.runtime.agent!, 'minimal')).toBe('minimal')
      expect(f.runtime.controls().agentPreset).toBe('minimal')
      expect(f.output()).not.toContain('session opened')
    } finally { await f.dispose() }
  })

  it('keeps a boundary when rewinding forks a new session', async () => {
    const f = await fixture()
    try {
      await f.runtime.start()
      const original = f.runtime.agent!
      original.session.append('turn/start', { turn: 1 })
      original.session.append('user/message', {
        source: { kind: 'user' }, content: [{ type: 'text', text: 'fork this request' }],
      }, { surfaceOp: 'append' })
      original.session.append('turn/end', { turn: 1, reason: { kind: 'completed' } })
      void f.tui.readline()
      const pending = f.runtime.openSessionTree(new AbortController().signal)
      f.resetOutput()
      f.input.write('2\n')
      await pending
      expect(f.runtime.agent!.id).not.toBe(original.id)
      expect(f.output()).toContain('session opened · earlier output retained')
      expect(f.output().replace(/\s+/gu, ' ')).toContain('The original branch remains available in the Session Tree.')
    } finally { await f.dispose() }
  })

  it('previews without changing sessions, continues a durable fork, and edits another branch at its own boundary', async () => {
    const root = mkdtempSync(join(tmpdir(), 'omdsh-tree-lifecycle-'))
    const f = await fixture(true, root)
    try {
      await f.runtime.start()
      const original = f.runtime.agent!
      const appendTurn = (session: typeof original.session, number: number, text: string): void => {
        session.append('turn/start', { turn: number })
        session.append('user/message', createUserMessage({ source: { kind: 'user' }, content: [{ type: 'text', text }] }), { surfaceOp: 'append' })
        session.append('turn/end', { turn: number, reason: { kind: 'completed' } })
      }
      appendTurn(original.session, 1, 'Shared prompt')
      const cut = original.session.snapshotEvents().length
      appendTurn(original.session, 2, 'Original second prompt')
      const child = createStoredSession(f.ctx, SessionId('tree-alternative'), {
        seed: original.session.snapshotEvents().slice(0, cut), inheritedEventCount: SessionLogOffset(cut),
        meta: { parentSession: original.id, isSeeded: true,
          ...(original.session.header.cwd === undefined ? {} : { cwd: original.session.header.cwd }) },
      })
      appendTurn(child, 2, 'Alternative prompt')
      for (const session of [original.session, child]) {
        const handle = await f.ctx.sessionPersistence.create(session.header, {
          ...(session.header.isSeeded ? { inheritedEventCount: session.inheritedEventCount } : {}),
        })
        await handle.append(session.snapshotEvents())
        await handle.close()
      }
      const prompt = vi.spyOn(f.tui, 'prompt')
      const history = f.terminal!.scrollback()
      const cancelled = f.runtime.openSessionTree(new AbortController().signal)
      await vi.waitFor(() => expect(prompt).toHaveBeenCalled())
      f.input.write('\x1b[A')
      expect(f.runtime.agent!.id).toBe(original.id)
      f.input.write('\x03')
      await cancelled
      expect(f.runtime.agent!.id).toBe(original.id)
      expect(f.terminal!.scrollback()).toEqual(history)

      prompt.mockClear()
      const continued = f.runtime.openSessionTree(new AbortController().signal)
      await vi.waitFor(() => expect(prompt).toHaveBeenCalled())
      f.input.write('Alternative\x1b[F\x1b\r')
      await continued
      expect(f.runtime.agent!.id).toBe(child.id)
      expect(f.terminal!.scrollback().slice(0, history.length)).toEqual(history)

      prompt.mockClear()
      const edited = f.runtime.openSessionTree(new AbortController().signal)
      await vi.waitFor(() => expect(prompt).toHaveBeenCalled())
      f.input.write('Original second\x1b[F\r')
      await edited
      expect(f.runtime.agent!.id).not.toBe(child.id)
      expect(f.runtime.agent!.session.header.parentSession).toBe(original.id)
      expect(Number(f.runtime.agent!.session.inheritedEventCount)).toBe(cut)
      expect(f.terminal!.visible().join('\n')).toContain('Original second prompt')
      expect(child.snapshotEvents().at(-1)?.type).toBe('turn/end')
    } finally {
      await f.dispose()
      rmSync(root, { recursive: true, force: true })
    }
  })

  it('reviews Turn file recovery through the real keyboard path and defaults to Cancel without changing the session or scrollback', async () => {
    const f = await fixture(true)
    const restore = vi.fn()
    try {
      f.ctx.provide('tui', f.tui)
      f.ctx.provide('omdshFileRecovery', {
        checkpoint: vi.fn(async () => ({ status: 'ready', before: 'before', after: 'after' })),
        savedReports: vi.fn(async () => []), restore,
        store: { plan: vi.fn(async () => ({ root: '/workspace', operations: [{ path: 'created-link', status: 'ready',
          before: { kind: 'missing' }, after: { kind: 'link', target: Buffer.from('hello').toString('base64') } }] })) },
      } as never)
      await f.runtime.start()
      const original = f.runtime.agent!
      original.session.append('turn/start', { turn: 1 })
      original.session.append('user/message', createUserMessage({ source: { kind: 'user' }, content: [{ type: 'text', text: 'Create the link' }] }), { surfaceOp: 'append' })
      original.session.append('turn/end', { turn: 1, reason: { kind: 'completed' } })
      const events = original.session.snapshotEvents(), history = f.terminal!.scrollback()
      f.tui.restoreInput({ text: 'Keep my recovery draft', images: [] })
      const prompt = vi.spyOn(f.tui, 'prompt')
      const pending = f.runtime.openSessionTree(new AbortController().signal)
      await vi.waitFor(() => expect(prompt).toHaveBeenCalledTimes(1))
      f.input.write('\x1br')
      await vi.waitFor(() => expect(prompt).toHaveBeenCalledTimes(2))
      expect(prompt.mock.calls[1]![0].title).toBe('Restore Turn 1 files')
      f.input.write('\r')
      await vi.waitFor(() => expect(prompt).toHaveBeenCalledTimes(3))
      expect(prompt.mock.calls[2]![0].detail).toContain('Symbolic link')
      f.input.write('\r')
      await vi.waitFor(() => expect(prompt).toHaveBeenCalledTimes(4))
      expect(prompt.mock.calls[3]![0]).toMatchObject({ title: 'Confirm file recovery', initialValue: 'cancel' })
      f.input.write('\r')
      await vi.waitFor(() => expect(prompt).toHaveBeenCalledTimes(5))
      f.input.write('\x03')
      await pending
      expect(restore).not.toHaveBeenCalled()
      expect(f.runtime.agent).toBe(original)
      expect(original.session.snapshotEvents()).toEqual(events)
      expect(f.terminal!.scrollback()).toEqual(history)
      expect(f.terminal!.visible().join('\n')).toContain('Keep my recovery draft')
    } finally { await f.dispose() }
  })

  it('labels and filters turns through the real TTY without changing logs, scrollback or the draft', async () => {
    const root = mkdtempSync(join(tmpdir(), 'omdsh-tree-labels-'))
    const f = await fixture(true, root)
    try {
      await f.runtime.start()
      const original = f.runtime.agent!
      for (const [number, text] of [[1, 'First request'], [2, 'Important request'], [3, 'Later request']] as const) {
        original.session.append('turn/start', { turn: number })
        original.session.append('user/message', createUserMessage({ source: { kind: 'user' }, content: [{ type: 'text', text }] }), { surfaceOp: 'append' })
        original.session.append('turn/end', { turn: number, reason: { kind: 'completed' } })
      }
      const events = original.session.snapshotEvents()
      const history = f.terminal!.scrollback()
      f.tui.restoreInput({ text: 'Keep my draft 🐳', images: [] })
      const prompt = vi.spyOn(f.tui, 'prompt')
      const pending = f.runtime.openSessionTree(new AbortController().signal)
      await vi.waitFor(() => expect(prompt).toHaveBeenCalledTimes(1))
      f.input.write('\x1b[A\x1bl')
      await vi.waitFor(() => expect(prompt).toHaveBeenCalledTimes(2))
      expect(prompt.mock.calls[1]![0]).toMatchObject({ title: 'Label Conversation Node', question: expect.stringContaining('Important request') })
      f.input.write('检查点 🐳\r')
      await vi.waitFor(() => expect(prompt).toHaveBeenCalledTimes(3))
      expect(f.terminal!.visible().join('\n')).toContain('检查点 🐳')
      f.input.write('\x1bb')
      await vi.waitFor(() => expect(prompt).toHaveBeenCalledTimes(4))
      const marked = prompt.mock.calls[3]![0]
      expect(marked.title).toBe('Session Tree · Marked')
      expect(marked.options?.map(option => option.label).join('\n')).not.toContain('Later request')
      expect(marked.options?.map(option => option.label).join('\n')).toContain('First request')
      f.input.write('\x03')
      await pending
      expect(f.runtime.agent).toBe(original)
      expect(original.session.snapshotEvents()).toEqual(events)
      expect(f.terminal!.scrollback()).toEqual(history)
      expect(f.terminal!.visible().join('\n')).toContain('Keep my draft 🐳')
      const path = join(root, 'omdsh', 'session-library.json')
      expect(readSessionLibrary(path).labels).toEqual({ [`turn:${original.id}:4`]: '检查点 🐳' })

      prompt.mockClear()
      const reopened = f.runtime.openSessionTree(new AbortController().signal)
      await vi.waitFor(() => expect(prompt).toHaveBeenCalledTimes(1))
      expect(prompt.mock.calls[0]![0].options?.map(option => option.label).join('\n')).toContain('检查点 🐳')
      f.input.write('检查点\x1bu')
      await vi.waitFor(() => expect(prompt).toHaveBeenCalledTimes(2))
      expect(readSessionLibrary(path).labels).toEqual({})
      f.input.write('\x1bb')
      await vi.waitFor(() => expect(prompt).toHaveBeenCalledTimes(3))
      expect(prompt.mock.calls[2]![0].options).toEqual([])
      f.input.write('\x1bb')
      await vi.waitFor(() => expect(prompt).toHaveBeenCalledTimes(4))
      expect(prompt.mock.calls[3]![0].options).toHaveLength(4)
      f.input.write('\x03')
      await reopened
      expect(original.session.snapshotEvents()).toEqual(events)
      expect(f.runtime.agent).toBe(original)
      expect(f.terminal!.scrollback()).toEqual(history)
      expect(f.terminal!.visible().join('\n')).toContain('Keep my draft 🐳')
    } finally {
      await f.dispose()
      rmSync(root, { recursive: true, force: true })
    }
  })


  it('localizes Session Tree chrome while preserving user labels and previews', async () => {
    const root = mkdtempSync(join(tmpdir(), 'omdsh-tree-zh-'))
    const f = await fixture(false, root)
    try {
      await f.runtime.start()
      vi.spyOn(f.tui, 'prefs').mockReturnValue({ uiLanguage: 'zh-CN', theme: 'dark', colors: false })
      const original = f.runtime.agent!
      original.session.append('turn/start', { turn: 1 })
      original.session.append('user/message', createUserMessage({ source: { kind: 'user' }, content: [{ type: 'text', text: 'Important request' }] }), { surfaceOp: 'append' })
      original.session.append('turn/end', { turn: 1, reason: { kind: 'completed' } })
      const prompt = vi.spyOn(f.tui, 'prompt')
      let first = true
      prompt.mockImplementation(async request => {
        if (!first) return null
        first = false
        const turn = request.options?.find(option => option.submitLabel === '从此处编辑')
        return `label:${turn?.value}`
      })
      await f.runtime.openSessionTree(new AbortController().signal)
      const tree = prompt.mock.calls[0]![0]
      expect(tree.title).toBe('会话树')
      expect(tree.emptyText).toBe('没有已标记的节点。Alt+B 显示完整树。')
      expect(tree.options?.map(option => option.label).join('\n')).toContain('Important request')
      const turnOption = tree.options?.find(option => option.submitLabel === '从此处编辑')
      expect(turnOption).toBeDefined()
      expect(turnOption?.label).toMatch(/^回合 1 · /u)
      expect(turnOption?.description).toBe('已完成')
      expect(turnOption?.preview).toContain('### 用户')
      expect(turnOption?.preview).toContain('### 助手')
      const currentBranch = tree.options?.find(option => option.badge !== undefined)
      expect(currentBranch?.badge?.label).toBe('当前')
      expect(currentBranch?.label).toContain('对话 · ')
      expect(currentBranch?.description).toBe('当前分支')
      expect(currentBranch?.preview).toContain('此分支处于活动状态。')
      expect(tree.actions?.map(action => action.label)).toEqual(expect.arrayContaining(['继续此分支', '设置标签', '清除标签', '已标记节点']))
      const label = prompt.mock.calls[1]![0]
      expect(label.title).toBe('标记对话节点')
      expect(label.question).toContain('Important request')
      expect(label.detail).toBe('最多 120 个字符。在会话树中按 Alt+U 可清除标签。')
      expect(original.session.snapshotEvents()).toHaveLength(3)
    } finally {
      await f.dispose()
      rmSync(root, { recursive: true, force: true })
    }
  })

  it('localizes label validation errors while retaining the rejected draft', async () => {
    const root = mkdtempSync(join(tmpdir(), 'omdsh-tree-label-error-'))
    const f = await fixture(false, root)
    try {
      await f.runtime.start()
      vi.spyOn(f.tui, 'prefs').mockReturnValue({ uiLanguage: 'zh-CN', theme: 'dark', colors: false })
      const original = f.runtime.agent!
      original.session.append('turn/start', { turn: 1 })
      original.session.append('user/message', createUserMessage({ source: { kind: 'user' }, content: [{ type: 'text', text: 'Important request' }] }), { surfaceOp: 'append' })
      original.session.append('turn/end', { turn: 1, reason: { kind: 'completed' } })
      const long = 'x'.repeat(121)
      const prompt = vi.spyOn(f.tui, 'prompt')
      let step = 0
      prompt.mockImplementation(async request => {
        step += 1
        if (step === 1) {
          const turn = request.options?.find(option => option.submitLabel === '从此处编辑')
          return `label:${turn?.value}`
        }
        if (step === 2) return long
        return null
      })
      await f.runtime.openSessionTree(new AbortController().signal)
      expect(prompt.mock.calls[2]![0].detail).toBe('标签最多 120 个字符。')
      expect(prompt.mock.calls[2]![0].initialInput).toBe(long)
    } finally {
      await f.dispose()
      rmSync(root, { recursive: true, force: true })
    }
  })

  it('keeps recent chrome and resume completion in the active directory even when a model catalog fails', async () => {
    const root = mkdtempSync(join(tmpdir(), 'omdsh-session-directory-'))
    const f = await fixture(false, root, true)
    try {
      f.ctx.commands.register({ name: 'resume', description: 'Resume', handler: async () => ({ kind: 'success' }) })
      const publish = vi.spyOn(f.tui, 'setSession')
      const catalog = vi.spyOn(f.tui, 'setCommands')
      await f.runtime.start()
      f.ctx.provide('llm', { listProviders: () => [{ id: 'broken' }], listModels: async () => { throw new Error('Catalog unavailable') } } as never)
      for (const [id, cwd] of [['local', process.cwd()], ['other', join(root, 'other')]]) {
        const session = createStoredSession(f.ctx, SessionId(id!), { meta: { cwd: cwd! } })
        session.append('user/message', createUserMessage({ source: { kind: 'user' }, content: [{ type: 'text', text: id! }] }), { surfaceOp: 'append' })
        const handle = await f.ctx.sessionPersistence.create(session.header)
        await handle.append(session.snapshotEvents())
        await handle.close()
      }
      updateSessionLibrary(f.runtime.sessionLibraryPath, current => ({ ...current, pinned: ['other'] }))
      await f.runtime.refreshRecent()
      expect(f.runtime.recentSessions.map(row => row.id)).toEqual(['local'])
      expect(publish.mock.calls.at(-1)![0].recent.map(row => row.id)).toEqual(['local'])
      expect(catalog.mock.calls.at(-1)![0].find(command => command.name === 'resume')?.complete?.('')?.map(row => row.value)).toEqual(['local'])

      await f.runtime.resumeSession(f.runtime.agent!, 'other', new AbortController().signal)
      expect(f.runtime.recentSessions.map(row => row.id)).toEqual(['other'])
      expect(catalog.mock.calls.at(-1)![0].find(command => command.name === 'resume')?.complete?.('')?.map(row => row.value)).toEqual(['other'])

      f.ctx.provide('workingDirectory', { get: () => process.cwd() } as never)
      f.runtime.agent!.session.append('workspace-root/change', { cwd: process.cwd() })
      await vi.waitFor(() => {
        expect(f.runtime.recentSessions.map(row => row.id)).toEqual(['local'])
        expect(catalog.mock.calls.at(-1)![0].find(command => command.name === 'resume')?.complete?.('')?.map(row => row.value)).toEqual(['local'])
      })
    } finally {
      await f.dispose()
      rmSync(root, { recursive: true, force: true })
    }
  })

  it('publishes healthy model completions while other catalogs fail or remain pending, and keeps login argument-free', async () => {
    const f = await fixture(false, undefined, true)
    let finishSlow!: (models: { id: string }[]) => void
    const slow = new Promise<{ id: string }[]>(resolve => { finishSlow = resolve })
    try {
      for (const name of ['model', 'login']) f.ctx.commands.register({ name, description: name, handler: async () => ({ kind: 'success' }) })
      await f.runtime.start()
      const catalog = vi.spyOn(f.tui, 'setCommands')
      f.ctx.provide('llm', {
        listProviders: () => [{ id: 'slow' }, { id: 'broken' }, { id: 'healthy' }],
        listModels: async (id: string) => {
          if (id === 'slow') return slow
          if (id === 'broken') throw new Error('Catalog unavailable')
          return [{ id: 'ready' }]
        },
      } as never)
      await f.runtime.refreshRecent()
      const choices = () => catalog.mock.calls.at(-1)?.[0].find(command => command.name === 'model')?.complete?.('')?.map(row => row.value)
      await vi.waitFor(() => expect(choices()).toEqual(['healthy/ready']))
      expect(catalog.mock.calls.at(-1)?.[0].find(command => command.name === 'login')?.complete).toBeUndefined()
      finishSlow([{ id: 'late' }])
      await vi.waitFor(() => expect(choices()).toEqual(['slow/late', 'healthy/ready']))
    } finally { finishSlow([]); await f.dispose() }
  })

  it('retains the last successful completion catalog and ignores a superseded refresh', async () => {
    const f = await fixture(false, undefined, true)
    let finishOld!: (models: { id: string }[]) => void
    const old = new Promise<{ id: string }[]>(resolve => { finishOld = resolve })
    const listModels = vi.fn(async () => [{ id: 'current' }]).mockImplementationOnce(() => old)
    try {
      f.ctx.commands.register({ name: 'model', description: 'Model', handler: async () => ({ kind: 'success' }) })
      await f.runtime.start()
      const catalog = vi.spyOn(f.tui, 'setCommands')
      f.ctx.provide('llm', { listProviders: () => [{ id: 'provider' }], listModels } as never)
      await f.runtime.refreshRecent()
      await vi.waitFor(() => expect(listModels).toHaveBeenCalledTimes(1))
      await f.runtime.refreshRecent()
      const choices = () => catalog.mock.calls.at(-1)?.[0].find(command => command.name === 'model')?.complete?.('')?.map(row => row.value)
      await vi.waitFor(() => expect(choices()).toEqual(['provider/current']))
      finishOld([{ id: 'obsolete' }])
      await new Promise<void>(resolve => setImmediate(resolve))
      expect(choices()).toEqual(['provider/current'])
      listModels.mockRejectedValueOnce(new Error('Catalog temporarily unavailable'))
      await f.runtime.refreshRecent()
      await new Promise<void>(resolve => setImmediate(resolve))
      expect(choices()).toEqual(['provider/current'])
    } finally { finishOld([]); await f.dispose() }
  })

  it('keeps archived sessions durable while omitting them from recent-session chrome', async () => {
    const root = mkdtempSync(join(tmpdir(), 'omdsh-session-archive-'))
    const f = await fixture(true, root)
    try {
      await f.runtime.start()
      const durable = createStoredSession(f.ctx, SessionId('archivable'), { meta: { cwd: process.cwd() } })
      durable.append('user/message', createUserMessage({ source: { kind: 'user' }, content: [{ type: 'text', text: 'Finished work' }] }), { surfaceOp: 'append' })
      const events = durable.snapshotEvents()
      const handle = await f.ctx.sessionPersistence.create(durable.header)
      await handle.append(events)
      await handle.close()
      const publish = vi.spyOn(f.tui, 'setSession')
      await f.runtime.refreshRecent()
      expect(publish.mock.calls.at(-1)![0].recent).toContainEqual(expect.objectContaining({ id: durable.id }))
      updateSessionLibrary(f.runtime.sessionLibraryPath, current => ({ ...current, archived: [durable.id] }))
      await f.runtime.refreshRecent()
      expect(f.runtime.recentSessions).toContainEqual(expect.objectContaining({ id: durable.id }))
      expect(publish.mock.calls.at(-1)![0].recent).not.toContainEqual(expect.objectContaining({ id: durable.id }))
      updateSessionLibrary(f.runtime.sessionLibraryPath, current => ({ ...current, archived: [] }))
      await f.runtime.refreshRecent()
      expect(publish.mock.calls.at(-1)![0].recent).toContainEqual(expect.objectContaining({ id: durable.id }))
      expect(durable.snapshotEvents()).toEqual(events)
      expect((await f.ctx.sessionPersistence.list()).map(row => row.header.id)).toContain(durable.id)
    } finally {
      await f.dispose()
      rmSync(root, { recursive: true, force: true })
    }
  })

  it('keeps a cancelled label and retains an invalid edit for correction', async () => {
    const root = mkdtempSync(join(tmpdir(), 'omdsh-label-validation-'))
    const f = await fixture(true, root)
    try {
      await f.runtime.start()
      const original = f.runtime.agent!
      original.session.append('turn/start', { turn: 1 })
      original.session.append('user/message', createUserMessage({ source: { kind: 'user' }, content: [{ type: 'text', text: 'Request' }] }), { surfaceOp: 'append' })
      original.session.append('turn/end', { turn: 1, reason: { kind: 'completed' } })
      const id = `turn:${original.id}:1`
      setSessionLabel(f.runtime.sessionLibraryPath, id, 'Existing label')
      const prompt = vi.spyOn(f.tui, 'prompt')
      const events = original.session.snapshotEvents()
      f.tui.restoreInput({ text: 'Keep the composer', images: [] })
      const pending = f.runtime.openSessionTree(new AbortController().signal)
      await vi.waitFor(() => expect(prompt).toHaveBeenCalledTimes(1))
      f.input.write('\x1bl')
      await vi.waitFor(() => expect(prompt).toHaveBeenCalledTimes(2))
      expect(f.terminal!.visible().join('\n')).toContain('Existing label')
      f.input.write('\x03')
      await vi.waitFor(() => expect(prompt).toHaveBeenCalledTimes(3))
      expect(readSessionLibrary(f.runtime.sessionLibraryPath).labels[id]).toBe('Existing label')
      f.input.write('\x1bl')
      await vi.waitFor(() => expect(prompt).toHaveBeenCalledTimes(4))
      f.input.write('\x15' + '🐳'.repeat(121) + '\r')
      await vi.waitFor(() => expect(prompt).toHaveBeenCalledTimes(5))
      expect(prompt.mock.calls[4]![0]).toMatchObject({ initialInput: '🐳'.repeat(121), detail: expect.stringContaining('120 characters') })
      expect(readSessionLibrary(f.runtime.sessionLibraryPath).labels[id]).toBe('Existing label')
      f.input.write('\x15修正后的标记\r')
      await vi.waitFor(() => expect(prompt).toHaveBeenCalledTimes(6))
      f.input.write('\x03')
      await pending
      expect(readSessionLibrary(f.runtime.sessionLibraryPath).labels[id]).toBe('修正后的标记')
      expect(f.runtime.agent).toBe(original)
      expect(original.session.snapshotEvents()).toEqual(events)
      expect(f.terminal!.visible().join('\n')).toContain('Keep the composer')
    } finally {
      await f.dispose()
      rmSync(root, { recursive: true, force: true })
    }
  })

})
