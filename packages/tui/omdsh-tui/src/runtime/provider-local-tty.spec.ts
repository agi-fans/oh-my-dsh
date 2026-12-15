import { readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it, vi } from 'vitest'
import { Context } from '@deepseek-ai/cordis'
import { SessionId } from '@deepseek-ai/dsh-session'
import { copyToClipboard } from '../input/clipboard.ts'
import { LocalTui } from './provider-local.ts'
import { stripAnsi } from '../chrome/width.ts'
import { FakeTerminal, ScrollingTerminal, emulatedScreenRows, ev, flushAsyncPaste, longTurn, press } from '../test-support/provider-local.ts'

describe('LocalTui (tty)', () => {
  it.each(['en', 'zh-CN'] as const)('shows the effective Plan target before typing and clears it on session changes (%s)', language => {
    const term = new ScrollingTerminal(90, 24), tui = new LocalTui(term, 'm', language === 'zh-CN')
    tui.applyStoredPrefs({ uiLanguage: language })
    try {
      for (const [active, pending, planning] of [[false, false, false], [false, true, true], [true, false, true], [true, true, false]] as const) {
        tui.setSession({ id: 'plan', recent: [], controls: { plan: { active, pending } } })
        const screen = term.visible().join('\n')
        expect(screen.includes(language === 'en' ? 'Describe your task to generate a plan' : '描述任务以生成计划')).toBe(planning)
        if (active || pending) expect(screen).toContain(active && pending ? 'plan off…' : 'plan')
      }
      tui.setSession({ id: 'other', recent: [], controls: {} })
      expect(term.visible().join('\n')).toContain(language === 'en' ? 'Ask anything' : '输入你的问题')
    } finally { tui.dispose() }
  })

  it.each(['en', 'zh-CN'] as const)('reviews a real Harness question with bounded scrolling and unambiguous revision feedback (%s)', async language => {
    const { default: AgentRegistry } = await import('@deepseek-ai/dsh-agent')
    const { default: Projections } = await import('@deepseek-ai/dsh-session-projection')
    const { default: UserQuestions } = await import('@deepseek-ai/dsh-user-questions')
    const { createTestSession, ensureSessionData } = await import('../test-support/session.ts')
    const { bindHumanInteraction } = await import('../session/interaction-adapter.ts')
    const ctx = new Context(), term = new ScrollingTerminal(72, 24), tui = new LocalTui(term, 'm', language === 'zh-CN')
    tui.applyStoredPrefs({ uiLanguage: language })
    ensureSessionData(ctx)
    await ctx.plugin(AgentRegistry); await ctx.plugin(Projections); await ctx.plugin(UserQuestions)
    const session = createTestSession(SessionId('plan-review-keys'), { ctx })
    const agent = { id: session.id, session } as never
    ctx.agents.enter(agent, undefined)
    const off = bindHumanInteraction(ctx, tui, () => agent), abort = new AbortController()
    const request = ctx.userQuestions.ask({ agent, signal: abort.signal, questions: [{ id: 'plan', question: 'Approve this plan and leave plan mode?',
      detail: '# Original plan\n\n' + Array.from({ length: 60 }, (_, index) => `- Task ${index + 1}`).join('\n'),
      options: [{ label: 'Approve' }, { label: 'Keep planning' }], intent: { kind: 'plan-review', approve: 'Approve' } }] })
    try {
      await flushAsyncPaste()
      expect(term.visible().join('\n')).toContain(language === 'en' ? 'Approve this plan' : '批准此计划')
      expect(term.visible().join('\n')).toContain('Original plan')
      press(term, '\x1b[F')
      expect(term.visible().join('\n')).toContain('Task 60')
      press(term, '\t\r'); await flushAsyncPaste()
      expect(term.visible().join('\n')).toContain(language === 'en' ? 'What should the revised plan change?' : '计划需要修改哪些内容？')
      press(term, 'Approve\r')
      await expect(request).resolves.toEqual({ answers: [{ id: 'plan', selected: ['Keep planning'], custom: 'Approve' }] })
      expect(term.visible().filter(row => row.includes('🐳'))).toHaveLength(1)
    } finally { abort.abort(); await request.catch(() => {}); await off(); tui.dispose(); await ctx.fiber.dispose() }
  })

  it('repaints the footer when the live Agent control changes', () => {
    const term = new FakeTerminal()
    term.columns = 100
    const tui = new LocalTui(term, 'm', false)
    tui.setSession({
      id: 'session-controls',
      recent: [],
      controls: {
        agentPreset: 'standard',
        plan: { active: false, pending: false },
      },
    })
    expect(emulatedScreenRows(term.captured).map(stripAnsi).join('\n')).toContain('m · standard')

    tui.setSession({
      id: 'session-controls',
      recent: [],
      controls: {
        agentPreset: 'code',
        plan: { active: false, pending: false },
      },
    })
    const screen = emulatedScreenRows(term.captured).map(stripAnsi).join('\n')
    expect(screen).toContain('m · ptc')
    expect(screen).not.toContain('m · standard')
    tui.dispose()
  })

  it('renders the product name and package version in the welcome title', () => {
    const manifest = JSON.parse(
      readFileSync(fileURLToPath(new URL('../../package.json', import.meta.url)), 'utf8'),
    ) as { version: string }
    const term = new FakeTerminal()
    const tui = new LocalTui(term, 'm', false)

    // The header names the product; the command a reader types stays `omdsh`.
    expect(stripAnsi(term.captured)).toContain(`Oh-My-DSH v${manifest.version}`)
    tui.dispose()
  })

  it('keeps the welcome card when a durable transcript replaces the startup frame', () => {
    const term = new FakeTerminal()
    term.rows = 12
    const tui = new LocalTui(term, 'm', false, 'dark', copyToClipboard, { terminalProfile: 'direct' })

    const restored = Array.from({ length: 30 }, (_, index) => `restored-${index}`).join('\n')
    tui.replaceSession([
      ev('user/message', { source: { kind: 'user' }, content: [{ type: 'text', text: 'resumed prompt' }] }, 1),
      ev('assistant/message', {
        turn: 1,
        step: 1,
        message: { content: [{ type: 'text', text: restored }] },
        stream: [],
      }, 2),
    ])

    // The replacement appends below a seam and leaves the welcome card's own
    // output in the terminal's history. It used to erase it.
    expect(term.captured).not.toContain('\x1b[3J')
    const screen = emulatedScreenRows(term.captured).map(stripAnsi).join('\n')
    expect(screen).toContain('session opened · earlier output retained')
    expect(screen).toContain('resumed prompt')
    expect(screen).toContain('restored-0')
    expect(screen).toContain('restored-15')
    expect(screen).toContain('restored-29')
    expect(screen).toContain('Into the Unknown')
    tui.dispose()
  })

  it('defers the production first frame until the initial session is available', () => {
    const term = new FakeTerminal()
    const tui = new LocalTui(term, 'm', false, 'dark', copyToClipboard, {
      deferInitialRender: true,
      terminalProfile: 'direct',
    })

    expect(term.captured).not.toContain('Into the Unknown')
    press(term, '\x1b[?62;22c')
    expect(term.captured).not.toContain('\x1b[3J')
    tui.setStatus('running')
    expect(term.captured).not.toContain('Into the Unknown')

    tui.replaceSession([
      ev('user/message', { source: { kind: 'user' }, content: [{ type: 'text', text: 'initial session' }] }, 1),
    ], undefined, 'idle', 'initial')
    expect(term.captured).toContain('Into the Unknown')
    expect(term.captured).toContain('initial session')
    expect(term.captured).not.toContain('session opened · earlier output retained')
    expect(term.captured).not.toContain('\x1b[3J')
    tui.dispose()
  })

  it.each([false, true])('refreshes the same transcript without a seam and preserves native history (color=%s)', (color) => {
    const term = new ScrollingTerminal(80, 20)
    term.history.push('shell output before omdsh')
    const tui = new LocalTui(term, 'm', color, 'dark', copyToClipboard, { deferInitialRender: true })
    press(term, '\x1b[?62;22c')
    const events = [ev('user/message', {
      source: { kind: 'user' }, content: [{ type: 'text', text: Array.from({ length: 40 }, (_, i) => `old prompt ${i}`).join('\n') }],
    }, 1)]
    tui.replaceSession(events, undefined, 'idle', 'initial')
    const history = term.scrollback()
    tui.replaceSession(events, undefined, 'idle', 'refresh')

    expect(term.scrollback()).toEqual(history)
    tui.replaceSession(events, undefined, 'idle', 'refresh')
    expect(term.scrollback()).toEqual(history)
    expect([...term.scrollback(), ...term.visible()].join('\n')).not.toContain('session opened')
    expect(term.visible().join('\n')).toContain('old prompt 39')
    tui.dispose()
  })

  it('refreshes different projections without replaying or retaining a stale row index', () => {
    const term = new ScrollingTerminal(80, 20)
    const tui = new LocalTui(term, 'm', false, 'dark', copyToClipboard, { deferInitialRender: true })
    press(term, '\x1b[?62;22c')
    const events = [ev('user/message', { source: { kind: 'user' }, content: [{
      type: 'text', text: Array.from({ length: 40 }, (_, index) => `parent prompt ${index}`).join('\n'),
    }] }, 1)]
    tui.replaceSession(events, undefined, 'idle', 'initial')
    const history = term.scrollback()
    tui.replaceSession([ev('user/message', { source: { kind: 'user' }, content: [{ type: 'text', text: 'child prompt' }] }, 1)], undefined, 'idle', 'refresh')
    expect(term.visible().join('\n')).toContain('child prompt')
    expect(term.visible().join('\n')).not.toContain('parent prompt')
    expect(term.scrollback()).toEqual(history)
    tui.replaceSession(events, undefined, 'idle', 'refresh')
    expect(term.visible().join('\n')).toContain('parent prompt 39')
    expect(term.scrollback()).toEqual(history)
    tui.dispose()
  })

  it('retains frozen transcript rows above the boundary when /new opens an empty session', () => {
    const term = new ScrollingTerminal(80, 20)
    term.history.push('shell output before omdsh')
    const tui = new LocalTui(term, 'm', false, 'dark', copyToClipboard, { deferInitialRender: true })
    press(term, '\x1b[?62;22c')
    tui.replaceSession([ev('user/message', {
      source: { kind: 'user' }, content: [{ type: 'text', text: Array.from({ length: 40 }, (_, i) => `earlier prompt ${i}`).join('\n') }],
    }, 1)], undefined, 'idle', 'initial')
    const history = term.scrollback()
    tui.replaceSession([], undefined, 'idle', 'new')

    expect(term.scrollback().slice(0, history.length)).toEqual(history)
    expect(history.join('\n')).toContain('earlier prompt 0')
    expect(term.visible().join('\n')).toContain('session opened · earlier output retained')
    expect(term.scrollback()[0]).toBe('shell output before omdsh')
    tui.dispose()
  })

  it('does not request ED3 inside a terminal multiplexer', () => {
    const term = new FakeTerminal()
    const tui = new LocalTui(term, 'm', false, 'dark', copyToClipboard, { terminalProfile: 'multiplexer' })
    tui.replaceSession([
      ev('user/message', { source: { kind: 'user' }, content: [{ type: 'text', text: 'multiplexed' }] }, 1),
    ])

    expect(term.captured).not.toContain('\x1b[3J')
    expect(term.captured).toContain('multiplexed')
    tui.dispose()
  })

  it('does not request ED3 through ConPTY', () => {
    const term = new FakeTerminal()
    const tui = new LocalTui(term, 'm', false, 'dark', copyToClipboard, { terminalProfile: 'conpty' })
    tui.replaceSession([
      ev('user/message', { source: { kind: 'user' }, content: [{ type: 'text', text: 'conpty replay' }] }, 1),
    ])

    expect(term.captured).not.toContain('\x1b[3J')
    expect(term.captured).toContain('conpty replay')
    tui.dispose()
  })

  it('coalesces multiplexer resize bursts before repainting', async () => {
    const term = new FakeTerminal()
    const tui = new LocalTui(term, 'm', false, 'dark', copyToClipboard, {
      terminalProfile: 'multiplexer',
      resizeDebounceMs: 5,
    })
    const beforeResize = term.writes

    term.resize(70, 20)
    term.resize(72, 21)
    expect(term.writes).toBe(beforeResize)

    await new Promise<void>(resolve => { setTimeout(resolve, 15) })
    expect(term.writes).toBe(beforeResize + 1)
    tui.dispose()
  })

  it('renders typed input inside the ruled editor', () => {
    const term = new FakeTerminal()
    const tui = new LocalTui(term, 'm', true)
    press(term, 'ab')
    expect(term.captured).toContain('ab')
    expect(term.captured).toMatch(/^─+ ⠋|🐳/mu)
    expect(term.raw).toBe(true)
    tui.dispose()
  })

  it('clears the screen before the first frame in tty mode', () => {
    const term = new FakeTerminal()
    const tui = new LocalTui(term, 'm', false)
    expect(term.captured).toContain('\x1b[2J\x1b[H')
    tui.dispose()
  })

  it('owns composer mouse input at startup and releases it on disposal', () => {
    const term = new FakeTerminal()
    const tui = new LocalTui(term, 'm', false)
    tui.dispose()
    expect(term.captured).toContain('\x1b[?1000h')
    expect(term.captured).toContain('\x1b[?1006h')
    expect(term.captured).toContain('\x1b[?1000l')
    expect(term.captured).toContain('\x1b[?1006l')
    expect(term.captured).toContain('\x1b[?2004l')
    expect(term.raw).toBe(false)
    expect(term.destroyed).toBe(true)
  })

  it('handles the wheel both while browsing with PgUp and after returning with End', () => {
    const term = new FakeTerminal()
    const tui = new LocalTui(term, 'm', false)
    longTurn(tui, 12, 30)
    press(term, '\x1b[5~')
    expect(term.captured).toContain('\x1b[?1000h')
    const mark = term.captured.length
    press(term, '\x1b[<64;10;5M\x1b[<65;10;5M')
    expect(term.captured.length).toBeGreaterThan(mark)
    press(term, '\x1b[F')
    expect(term.captured.slice(mark)).not.toContain('\x1b[?1006l\x1b[?1002l\x1b[?1000l')
    tui.dispose()
  })

  it.each(['close', 'tail', 'clear', 'dispose'])('keeps mouse ownership correct when leaving inspection via %s', (exit) => {
    const term = new FakeTerminal()
    const tui = new LocalTui(term, 'm', false)
    // Keep the transcript scrollable after folding; the composer also owns
    // mouse input after clearing or returning to the live tail.
    longTurn(tui, 30, 1, false)
    expect(term.captured).toContain('\x1b[?1000h')
    press(term, '\x0f')
    expect(term.captured).toContain('\x1b[?1000h\x1b[?1002h\x1b[?1006h')
    const mark = term.captured.length
    if (exit === 'close') press(term, '\x0f')
    else if (exit === 'tail') press(term, '\x1b[6~'.repeat(6))
    else if (exit === 'clear') press(term, '/clear\r')
    else tui.dispose()
    if (exit === 'dispose') expect(term.captured.slice(mark)).toContain('\x1b[?1006l\x1b[?1002l\x1b[?1000l')
    else expect(term.captured.slice(mark)).not.toContain('\x1b[?1006l\x1b[?1002l\x1b[?1000l')
    tui.dispose()
  })

  it('releases inspection mouse tracking before handing the tty to an external editor', () => {
    const term = new FakeTerminal()
    const tui = new LocalTui(term, 'm', false)
    longTurn(tui, 12, 1)
    press(term, '\x0f')
    let modesAtHandoff = ''
    term.input.setRawMode = (on: boolean): void => {
      term.raw = on
      if (!on) modesAtHandoff = term.captured
    }
    vi.stubEnv('VISUAL', '/omdsh-missing-editor-command')
    try {
      press(term, '\x18')
      expect(modesAtHandoff).toContain('\x1b[?1006l\x1b[?1002l\x1b[?1000l')
      expect(term.raw).toBe(true)
      expect(term.captured.slice(modesAtHandoff.length)).toContain('\x1b[?1000h\x1b[?1002h\x1b[?1006h')
    } finally {
      vi.unstubAllEnvs()
      tui.dispose()
    }
  })

  it.runIf(process.platform !== 'win32')('releases inspection mouse tracking before suspending to the shell', () => {
    const term = new FakeTerminal()
    const tui = new LocalTui(term, 'm', false)
    longTurn(tui, 12, 1)
    press(term, '\x0f')
    let modesAtSuspend = ''
    const kill = vi.spyOn(process, 'kill').mockImplementation(() => { modesAtSuspend = term.captured; return true })
    try {
      press(term, '\x1a')
      expect(kill).toHaveBeenCalledWith(process.pid, 'SIGTSTP')
      expect(modesAtSuspend).toContain('\x1b[?1006l\x1b[?1002l\x1b[?1000l')
    } finally {
      kill.mockRestore()
      tui.dispose()
    }
  })

  it('clears and fully repaints after the terminal is resized', () => {
    const term = new FakeTerminal()
    const tui = new LocalTui(term, 'm', false)
    const before = term.captured.length

    term.resize(42, 18)

    const repaint = term.captured.slice(before)
    for (let row = 1; row <= term.rows; row++) expect(repaint).toContain(`\x1b[${row};1H\x1b[2K`)
    expect(repaint).not.toContain('\x1b[2J')
    expect(stripAnsi(repaint)).toContain('🐳')
    tui.dispose()
  })

  it('leaves the cursor on a fresh line when disposed', () => {
    const term = new FakeTerminal()
    const tui = new LocalTui(term, 'm', false)
    const before = term.captured.length
    tui.dispose()
    expect(term.captured.slice(before)).toContain('\r\n')
  })

  it('submits a line on Enter and clears the buffer', async () => {
    const term = new FakeTerminal()
    const tui = new LocalTui(term, 'm', false)
    const pending = tui.readline()
    press(term, 'hi\r')
    expect(await pending).toBe('hi')
    expect(term.captured).toMatch(/^─+ ⠋|🐳/mu)
    tui.dispose()
  })

  it('keeps End as an editor key at the live tail', async () => {
    const term = new FakeTerminal()
    const tui = new LocalTui(term, 'm', false)
    const pending = tui.readline()
    press(term, 'ab\x1b[D\x1b[FX\r')
    expect(await pending).toBe('abX')
    tui.dispose()
  })

  it.each(['text', 'take-time', 'paste'] as const)('holds a timed prompt while editing (%s)', async (gesture) => {
    const term = new FakeTerminal()
    const tui = new LocalTui(term, 'm', false, { motion: 'off' })
    const line = tui.readline()
    const hold = vi.fn()
    const answer = tui.prompt({
      title: 'Question', question: 'Choose', options: [{ label: 'Project' }],
      wait: { deadline: Date.now() + 2_000, hold }, skippable: true, dismissLabel: 'Later',
    })
    expect(stripAnsi(term.captured)).toContain('Continues in 2s')
    expect(stripAnsi(term.captured)).toContain('esc later')
    if (gesture === 'text') press(term, 'custom')
    else if (gesture === 'take-time') press(term, '\x14')
    else { press(term, '\x1b[200~中文答案\x1b[201~'); await flushAsyncPaste() }
    expect(hold).toHaveBeenCalledOnce()
    expect(stripAnsi(term.captured)).toContain('Take your time')
    press(term, '\r')
    expect(await answer).toBe(gesture === 'text' ? 'custom' : gesture === 'paste' ? '中文答案' : 'Project')
    press(term, 'next\r')
    expect(await line).toBe('next')
    tui.dispose()
  })

  it('interrupts a question before accepting the idle exit gesture', async () => {
    const term = new FakeTerminal()
    const tui = new LocalTui(term, 'm', false)
    const line = tui.readline()
    tui.setStatus('running')
    const interrupted = vi.fn()
    const domainInterrupt = vi.fn()
    tui.onInterrupt(interrupted)
    const answer = tui.prompt({ title: 'Question', question: 'Choose', interrupt: domainInterrupt })
    press(term, '\x03')
    expect(await answer).toBeNull()
    expect(domainInterrupt).toHaveBeenCalledOnce()
    expect(interrupted).toHaveBeenCalledOnce()
    tui.setStatus('idle')
    const mark = term.captured.length
    press(term, '\x03')
    expect(term.captured.slice(mark)).toContain('Press Ctrl+C again to exit')
    press(term, '\x03')
    expect(await line).toBeNull()
    tui.dispose()
  })

  it('keeps Skip distinct from Later and restores the displaced composer draft', async () => {
    const term = new FakeTerminal()
    const tui = new LocalTui(term, 'm', false)
    const line = tui.readline()
    press(term, 'unfinished draft')
    const first = tui.prompt({ title: 'Question', question: 'Choose', skippable: true, dismissLabel: 'Later' })
    press(term, '\x13')
    expect(await first).toBe('')
    const second = tui.prompt({ title: 'Question', question: 'Choose', skippable: true, dismissLabel: 'Later' })
    press(term, '\x1b')
    await new Promise<void>(resolve => { setTimeout(resolve, 40) })
    expect(await second).toBeNull()
    press(term, '\r')
    expect(await line).toBe('unfinished draft')
    tui.dispose()
  })

  it.each([false, true])('keeps the main Turn running when a side operation handles Ctrl+C (color=%s)', async color => {
    const term = new FakeTerminal(), tui = new LocalTui(term, 'm', color)
    const interrupted = vi.fn(), sideInterrupted = vi.fn(() => true)
    tui.onInterrupt(interrupted)
    tui.setStatus('running')
    try {
      const answer = tui.prompt({ title: 'Side question', question: 'Separate request', interrupt: sideInterrupted })
      press(term, '\x03')
      expect(await answer).toBeNull()
      expect(sideInterrupted).toHaveBeenCalledOnce()
      expect(interrupted).not.toHaveBeenCalled()
    } finally { await tui.dispose() }
  })

  it('repaints a countdown even with motion disabled and restores input on timeout', async () => {
    vi.useFakeTimers()
    const term = new FakeTerminal()
    const tui = new LocalTui(term, 'm', false, { motion: 'off' })
    const line = tui.readline()
    press(term, 'preserved draft')
    const expiry = new AbortController()
    const answer = tui.prompt({ title: 'Question', question: 'Choose', signal: expiry.signal,
      wait: { deadline: Date.now() + 2_000, hold: () => {} },
    })
    const before = term.captured.length
    await vi.advanceTimersByTimeAsync(1_000)
    expect(stripAnsi(term.captured.slice(before))).toContain('Continues in 1s')
    expiry.abort()
    expect(await answer).toBeNull()
    press(term, '\r')
    expect(await line).toBe('preserved draft')
    tui.dispose()
    expect(vi.getTimerCount()).toBe(0)
    vi.useRealTimers()
  })

  it('interactively selects a prompt option with arrow keys and Enter', async () => {
    const term = new FakeTerminal()
    const tui = new LocalTui(term, 'm', false)
    const runnerLine = tui.readline()
    const answer = tui.prompt({
      title: 'Resume session',
      question: 'Choose a session',
      options: [
        { label: 'session-one', description: 'First session' },
        { label: 'session-two', description: 'Second session' },
      ],
    })

    press(term, '\x1b[B\r')

    expect(stripAnsi(term.captured)).toContain('❯ session-two')
    expect(await answer).toBe('session-two')
    press(term, 'next prompt\r')
    expect(await runnerLine).toBe('next prompt')
    tui.dispose()
  })

  it.each([false, true])('clears nested plugin selectors before restoring the blank composer (color=%s)', async color => {
    const term = new ScrollingTerminal(160, 30)
    const tui = new LocalTui(term, 'deepseek-flash', color)
    try {
      tui.setCommands([{ name: 'plugins', description: 'Manage profile plugins and bundles' }])
      const line = tui.readInput()
      press(term, '/plugins\r')
      expect(await line).toEqual({ text: '/plugins', images: [] })
      const menu = tui.prompt({ title: 'Plugins', question: 'Manage this profile', presentation: 'card', filterable: true,
        options: [{ label: 'Plugin entries', value: 'entries' }, { label: 'Bundles', value: 'bundles' }], allowCustom: false })
      expect(term.visible().join('\n')).toContain('Plugins')
      press(term, '\r')
      expect(await menu).toBe('entries')
      const entries = tui.prompt({ title: 'Plugin entries', question: 'Choose an entry to inspect or toggle', presentation: 'card', filterable: true,
        options: Array.from({ length: 80 }, (_, index) => ({ label: `plugin-${index}`, value: String(index), description: 'Enabled · active' })), allowCustom: false })
      expect(term.visible().join('\n')).toContain('plugin-0')
      press(term, '\x1b[27u')
      expect(await entries).toBeNull()
      const parent = tui.prompt({ title: 'Plugins', question: 'Manage this profile', presentation: 'card', filterable: true,
        options: [{ label: 'Plugin entries', value: 'entries' }], allowCustom: false })
      press(term, '\x1b[27u')
      expect(await parent).toBeNull()
      const restored = term.visible()
      expect(restored.filter(row => row.includes('🐳'))).toHaveLength(1)
      expect(restored.join('\n')).not.toContain('plugin-0')
      expect(restored.join('\n')).not.toContain('Advanced')
    } finally { tui.dispose() }
  })

  it('filters a card list and returns the hidden option value', async () => {
    const term = new FakeTerminal()
    const tui = new LocalTui(term, 'm', false)
    const answer = tui.prompt({
      title: 'Resume Session',
      question: '',
      presentation: 'card',
      filterable: true,
      allowCustom: false,
      options: [
        { label: 'Alpha session', value: 'session-alpha', description: '2m ago' },
        { label: 'Beta session', value: 'session-beta', description: '1h ago' },
      ],
    })

    press(term, 'session\x1b[B\r')

    expect(stripAnsi(term.captured)).toContain('Beta session')
    expect(await answer).toBe('session-beta')
    tui.dispose()
  })

  it.each([false, true])('selects the ranked fuzzy option through Tab and Enter (colors=%s)', async (colors) => {
    const term = new ScrollingTerminal(80, 24)
    const tui = new LocalTui(term, 'm', colors)
    try {
      const answer = tui.prompt({
        title: 'Model', question: '', presentation: 'card',
        filterable: true, allowCustom: false,
        options: [
          { label: 'Other', value: 'other', description: 'Official flash route' },
          { label: 'Flash', value: 'flash', description: 'Official provider' },
          { label: 'Pro', value: 'pro', description: 'Official provider' },
        ],
      })
      press(term, 'flsh official')
      expect(term.visible().join('\n')).not.toContain('› Pro')
      // Flash ranks ahead of the description-only hit; Tab selects that hit.
      press(term, '\t\r')
      expect(await answer).toBe('other')
      expect(term.visible().filter(row => row.includes('🐳'))).toHaveLength(1)
    } finally { tui.dispose() }
  })

  it('renders a fixed-choice prompt without a custom-answer editor', async () => {
    const term = new FakeTerminal()
    const tui = new LocalTui(term, 'm', false)
    const beforePrompt = term.captured.length
    const answer = tui.prompt({
      title: 'Skills · 2 available',
      question: 'Skills are reusable playbooks.',
      detail: 'Choose one to add its instructions to this turn.',
      options: [
        { label: 'code-review', description: 'Review a change for correctness.' },
        { label: 'research', description: 'Research a question using primary sources.' },
      ],
      allowCustom: false,
      submitLabel: 'run',
    })

    expect(stripAnsi(term.captured)).toContain('Skills · 2 available')
    expect(stripAnsi(term.captured)).toContain('reusable playbooks')
    expect(stripAnsi(term.captured)).toContain('[ Enter run ]')
    expect(stripAnsi(term.captured)).not.toContain('custom answer')
    expect(term.captured.slice(beforePrompt)).toContain('\x1b[?25l')
    const beforeClose = term.captured.length
    press(term, '\x1b[B\r')
    expect(await answer).toBe('research')
    expect(term.captured.slice(beforeClose)).toContain('\x1b[?25h')
    tui.dispose()
  })

  it('returns secret prompt input without rendering its value', async () => {
    const term = new FakeTerminal()
    const tui = new LocalTui(term, 'm', false)
    const secret = 'sk-never-render-this'
    const answer = tui.prompt({
      title: 'Login to DeepSeek',
      question: 'Paste your DeepSeek API key',
      allowCustom: true,
      secret: true,
    })

    press(term, secret)
    expect(stripAnsi(term.captured)).not.toContain(secret)
    expect(stripAnsi(term.captured)).toContain('•'.repeat(secret.length))
    press(term, '\r')
    expect(await answer).toBe(secret)
    expect(stripAnsi(term.captured)).not.toContain(secret)
    tui.dispose()
  })

  it('opens a fixed-choice prompt on its current value', async () => {
    const term = new FakeTerminal()
    const tui = new LocalTui(term, 'm', false)
    const answer = tui.prompt({
      title: 'Permission',
      question: 'Choose how omdsh may access your workspace',
      options: [
        { label: 'Read only', value: 'read-only' },
        { label: 'Workspace write', value: 'workspace-write' },
      ],
      initialValue: 'workspace-write',
      allowCustom: false,
    })

    press(term, '\r')
    expect(await answer).toBe('workspace-write')
    tui.dispose()
  })
})
