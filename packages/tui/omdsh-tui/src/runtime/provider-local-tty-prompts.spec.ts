import { join, resolve } from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import { copyToClipboard } from '../input/clipboard.ts'
import { LocalTui } from './provider-local.ts'
import { HerdrAgentReporter, type HerdrRequest } from './herdr-agent.ts'
import { stripAnsi } from '../chrome/width.ts'
import { FakeTerminal, createHerdrRecorder, emulatedScreenRows, ev, press } from '../test-support/provider-local.ts'

describe('LocalTui (tty)', () => {
  it('reviews long plans in a bounded page and returns approval directly', async () => {
    const term = new FakeTerminal()
    const tui = new LocalTui(term, 'm', false)
    const answer = tui.prompt({
      title: 'Plan review',
      question: 'Approve this plan and leave plan mode?',
      detail: ['# Plan', ...Array.from({ length: 60 }, (_, index) => `- Step ${index + 1}`)].join('\n'),
      options: [{ label: 'Approve' }, { label: 'Keep planning' }],
      presentation: 'plan-review',
      approveValue: 'Approve',
      allowCustom: true,
    })

    expect(stripAnsi(term.captured)).toMatch(/1–\d+\/61/u)
    press(term, '\r')
    expect(await answer).toBe('Approve')
    tui.dispose()
  })

  it('collects feedback only after Keep planning is selected', async () => {
    const term = new FakeTerminal()
    const tui = new LocalTui(term, 'm', false)
    const answer = tui.prompt({
      title: 'Plan review',
      question: 'Approve this plan and leave plan mode?',
      detail: '# Plan\n\n- Implement the change',
      options: [{ label: 'Approve' }, { label: 'Keep planning' }],
      presentation: 'plan-review',
      approveValue: 'Approve',
      allowCustom: true,
    })

    press(term, '\t\r')
    expect(stripAnsi(term.captured)).toContain('Revision feedback · optional')
    press(term, 'Cover the failure path\r')
    expect(await answer).toBe('Cover the failure path')
    tui.dispose()
  })

  it('queues a line submitted while a turn is running', async () => {
    const term = new FakeTerminal()
    const tui = new LocalTui(term, 'm', false)
    // No readline in flight — the runner is busy driving a turn.
    press(term, 'typed during turn\r')
    expect(stripAnsi(term.captured)).toContain('│ Sending · not yet accepted · typed')
    expect(stripAnsi(term.captured)).toContain('Alt+Q manage')
    const next = tui.readline()
    expect(await next).toBe('typed during turn')
    tui.dispose()
  })

  it('restores the newest queued line into an empty composer with up arrow', async () => {
    const term = new FakeTerminal()
    const tui = new LocalTui(term, 'm', false)
    for (const message of ['first queued', 'second queued']) press(term, message + '\r')
    expect(stripAnsi(term.captured)).toContain('Sending · 2')
    press(term, '\x1b[A')
    const restored = stripAnsi(term.captured)
    expect(restored).toContain('│ Sending · not yet accepted · first queued')
    expect(restored).toContain('second queued')
    const next = tui.readline()
    expect(await next).toBe('first queued')
    tui.dispose()
  })

  it('walks backward through queued lines with repeated up arrows without reordering them', async () => {
    const term = new FakeTerminal()
    const tui = new LocalTui(term, 'm', false)
    for (const message of ['first queued', 'second queued', 'third queued']) press(term, message + '\r')

    press(term, '\x1b[A\x1b[A!\r')

    expect(await tui.readline()).toBe('first queued')
    expect(await tui.readline()).toBe('second queued!')
    expect(await tui.readline()).toBe('third queued')
    tui.dispose()
  })

  it('recalls history with the up arrow', async () => {
    const term = new FakeTerminal()
    const tui = new LocalTui(term, 'm', false)
    const first = tui.readline()
    press(term, 'one\r')
    await first
    void tui.readline()
    press(term, '\x1b[A')
    expect(term.captured).toContain('one')
    expect(term.captured).toMatch(/^─+ ⠋|🐳/mu)
    tui.dispose()
  })

  it('moves repeated submissions to the newest history slot instead of duplicating them', async () => {
    const term = new FakeTerminal()
    const tui = new LocalTui(term, 'm', false)
    try {
      for (const entry of ['alpha', 'beta', 'alpha']) {
        const next = tui.readline()
        press(term, `${entry}\r`)
        await next
      }
      const recalled = tui.readline()
      // Up once -> alpha; Up twice -> beta; Up a third time stays at beta (no duplicate alpha).
      press(term, '\x1b[A\x1b[A\x1b[A\r')
      expect(await recalled).toBe('beta')
    } finally { tui.dispose() }
  })

  it('clears the line on idle Ctrl-C without interrupting', () => {
    const term = new FakeTerminal()
    const tui = new LocalTui(term, 'm', false)
    let fired = 0
    tui.onInterrupt(() => { fired += 1 })
    press(term, 'abc\x03')
    expect(fired).toBe(0)
    expect(term.captured).toMatch(/^─+ ⠋|🐳/mu)
    tui.dispose()
  })

  it('fires interrupt listeners on Ctrl-C while running', () => {
    const term = new FakeTerminal()
    const tui = new LocalTui(term, 'm', false)
    let fired = 0
    const off = tui.onInterrupt(() => { fired += 1 })
    tui.setStatus('running')
    press(term, '\x03')
    expect(fired).toBe(1)
    off()
    press(term, '\x03')
    expect(fired).toBe(1)
    tui.dispose()
  })

  it('clears a draft, interrupts the turn, and asks for confirmation before quitting idle', async () => {
    const term = new FakeTerminal()
    const tui = new LocalTui(term, 'm', false)
    const line = tui.readline()
    const interrupt = vi.fn(() => { tui.setStatus('idle') })
    tui.onInterrupt(interrupt)
    try {
      tui.setStatus('running')
      press(term, 'unsent draft\x03')
      expect(interrupt).not.toHaveBeenCalled()
      press(term, '\x03')
      expect(interrupt).toHaveBeenCalledOnce()
      const from = term.captured.length
      press(term, '\x03')
      expect(term.captured.slice(from)).toContain('Press Ctrl+C again to exit')
      press(term, '\x03')
      expect(await line).toBeNull()
    } finally { tui.dispose() }
  })

  it('requires a new exit confirmation after Ctrl+C closes a prompt', async () => {
    const term = new FakeTerminal()
    const tui = new LocalTui(term, 'm', false)
    const line = tui.readline()
    try {
      press(term, '\x03')
      const prompt = tui.prompt({ title: 'Question', question: 'Continue?' })
      press(term, '\x03')
      expect(await prompt).toBeNull()
      const mark = term.captured.length
      press(term, '\x03')
      expect(term.captured.slice(mark)).toContain('Press Ctrl+C again to exit')
      press(term, '\x03')
      expect(await line).toBeNull()
    } finally { tui.dispose() }
  })

  it('queues composer input during compaction and keeps interruption available', async () => {
    const term = new FakeTerminal()
    const tui = new LocalTui(term, 'm', false)
    let interrupted = 0
    tui.onInterrupt(() => { interrupted += 1 })
    tui.event(ev('command/run', {
      commandId: 'cmd-compact-1',
      name: 'compact',
      source: { kind: 'user' },
    }, 1))

    press(term, 'queued during compact\r')
    expect(stripAnsi(term.captured)).toContain('Compacting')
    press(term, '\x03')
    expect(interrupted).toBe(1)

    tui.event(ev('command/done', {
      commandId: 'cmd-compact-1',
      kind: 'success',
    }, 2))
    expect(await tui.readline()).toBe('queued during compact')
    const pending = tui.readline()
    press(term, 'after compact\r')
    expect(await pending).toBe('after compact')
    tui.dispose()
  })

  it('keeps exactly one activity row while queued follow-ups change', () => {
    const term = new FakeTerminal()
    const tui = new LocalTui(term, 'm', false)
    tui.event(ev('turn/start', { turn: 1 }, 1))
    tui.event(ev('agent/inbox/spliced', {
      target: 'next-turn',
      start: 0,
      inserted: [
        { id: 'message-1', source: { kind: 'user' }, content: [{ type: 'text', text: 'next one' }] },
        { id: 'message-2', source: { kind: 'user' }, content: [{ type: 'text', text: 'next two' }] },
      ],
    }, 2))
    tui.event(ev('agent/inbox/spliced', {
      target: 'next-turn',
      start: 0,
      removedCount: 1,
      inserted: [],
    }, 3))

    const rows = emulatedScreenRows(term.captured)
    expect(rows.filter(line => stripAnsi(line).includes('Deep Driving'))).toHaveLength(1)
    tui.dispose()
  })

  it('requests editing the latest durable follow-up when Up is pressed in an empty composer', async () => {
    const term = new FakeTerminal()
    const tui = new LocalTui(term, 'm', false)
    const pending = tui.readline()
    let edits = 0
    const off = tui.onQueueEdit(() => { edits += 1 })
    tui.event(ev('turn/start', { turn: 1 }, 1))
    tui.event(ev('agent/inbox/spliced', {
      target: 'next-turn',
      start: 0,
      inserted: [
        { id: 'message-1', source: { kind: 'user' }, content: [{ type: 'text', text: 'edit this' }] },
      ],
    }, 2))

    press(term, '\x1b[A')

    expect(edits).toBe(1)
    off()
    tui.dispose()
    expect(await pending).toBe(null)
  })

  it('continues backward through durable follow-ups and preserves newer drafts', async () => {
    const term = new FakeTerminal()
    const tui = new LocalTui(term, 'm', false)
    const messages = ['first durable', 'second durable', 'third durable']
    let seq = 1
    tui.event(ev('turn/start', { turn: 1 }, seq++))
    tui.event(ev('agent/inbox/spliced', {
      target: 'next-turn',
      start: 0,
      inserted: messages.map((text, index) => ({
        id: `message-${index}`,
        source: { kind: 'user' },
        content: [{ type: 'text', text }],
      })),
    }, seq++))
    let edits = 0
    tui.onQueueEdit(() => {
      const text = messages.pop()
      if (text === undefined) {
        tui.resolveQueueEdit(null)
        return
      }
      edits += 1
      tui.event(ev('agent/inbox/spliced', {
        target: 'next-turn',
        start: messages.length,
        removedCount: 1,
        inserted: [],
      }, seq++))
      tui.resolveQueueEdit({ text, images: [] })
    })

    press(term, '\x1b[A\x1b[A!\r')

    expect(edits).toBe(2)
    expect(await tui.readline()).toBe('second durable!')
    expect(await tui.readline()).toBe('third durable')
    tui.dispose()
  })

  it('fires rewind listeners on double Escape while the idle composer is empty', async () => {
    const term = new FakeTerminal()
    const tui = new LocalTui(term, 'm', false)
    const pending = tui.readline()
    let fired = 0
    const off = tui.onRewind(() => { fired += 1 })

    press(term, '\x1b\x1b')
    await new Promise<void>(resolve => { setTimeout(resolve, 100) })

    expect(fired).toBe(1)
    off()
    tui.dispose()
    expect(await pending).toBe(null)
  })

  it('does not rewind when the composer contains a draft', async () => {
    const term = new FakeTerminal()
    const tui = new LocalTui(term, 'm', false)
    const pending = tui.readline()
    let fired = 0
    tui.onRewind(() => { fired += 1 })

    press(term, 'draft\x1b\x1b')
    await new Promise<void>(resolve => { setTimeout(resolve, 100) })

    expect(fired).toBe(0)
    tui.dispose()
    expect(await pending).toBe(null)
  })

  it('quits on a rapid second Ctrl-C and prints a resume command after restoring the tty', async () => {
    const term = new FakeTerminal()
    const tui = new LocalTui(term, 'm', false)
    tui.setSession({ id: 'session-double-c', recent: [] })
    const pending = tui.readline()
    let settled = false
    void pending.then(() => { settled = true })

    press(term, 'draft\x03')
    await Promise.resolve()
    expect(settled).toBe(false)

    press(term, '\x03')
    expect(await pending).toBe(null)
    tui.dispose()

    expect(term.raw).toBe(false)
    expect(term.captured).toContain('Resume this session with:\r\nomdsh --resume session-double-c\r\n')
  })

  it('names the product in the header while the resume hint stays the runnable command', () => {
    const term = new FakeTerminal()
    term.columns = 80
    const tui = new LocalTui(term, 'm', false)
    tui.setSession({ id: 'session-name-layers', recent: [] })
    const pending = tui.readline()
    press(term, '\x03')
    press(term, '\x03')
    void pending
    tui.dispose()

    // Naming the product and naming the command are two different jobs. The
    // header says what this is; `--resume` has to name something a shell finds.
    expect(stripAnsi(term.captured)).toContain('Oh-My-DSH v')
    expect(term.captured).toContain('Resume this session with:\r\nomdsh --resume session-name-layers\r\n')
    expect(term.captured).not.toContain('Oh-My-DSH --resume')
  })

  it('prints the resume command below both fixed status lines', async () => {
    const term = new FakeTerminal()
    term.columns = 80
    const tui = new LocalTui(term, 'deepseek-v4-flash', false)
    tui.setSession({ id: 'session-exit-layout', recent: [] })
    const pending = tui.readline()

    press(term, '\x03\x03')
    expect(await pending).toBe(null)
    tui.dispose()

    const rows = emulatedScreenRows(term.captured)
    const statusRow = rows.findIndex(line => line.includes('deepseek-v4-flash'))
    const labelRow = rows.findIndex(line => line.trim() === 'Resume this session with:')
    const commandRow = rows.findIndex(line => line.trim() === 'omdsh --resume session-exit-layout')
    expect(statusRow, rows.join('\n')).toBeGreaterThanOrEqual(0)
    expect(labelRow).toBeGreaterThan(statusRow)
    expect(commandRow).toBe(labelRow + 1)
  })

  it('quits on Ctrl-D with an empty buffer', async () => {
    const term = new FakeTerminal()
    const tui = new LocalTui(term, 'm', false)
    const pending = tui.readline()
    press(term, '\x04')
    expect(await pending).toBe(null)
    tui.dispose()
  })

  it('latches a Ctrl-D pressed between turns onto the next readline', async () => {
    const term = new FakeTerminal()
    const tui = new LocalTui(term, 'm', false)
    press(term, '\x04')
    expect(await tui.readline()).toBe(null)
    tui.dispose()
  })

  it('renders events and the selected model', () => {
    const term = new FakeTerminal()
    const tui = new LocalTui(term, 'm0', false)
    tui.event(ev('user/message', { source: { kind: 'user' }, content: [{ type: 'text', text: 'hi' }] }, 1))
    expect(term.captured).toContain('hi')
    tui.setModel('deepseek-v4-pro', 'max')
    expect(term.captured).toContain('deepseek-v4-pro')
    expect(term.captured).toContain('max')
    tui.dispose()
  })

  it('reveals streamed assistant chunks smoothly but flushes settlement immediately', async () => {
    vi.useFakeTimers()
    try {
      const term = new FakeTerminal()
      const tui = new LocalTui(term, 'm', false, 'dark', copyToClipboard, { streamRenderMs: 8 })
      const stats = {
        turns: 0,
        steps: 0,
        llmMs: 0,
        toolMs: 0,
        ttftMs: 0,
        ttftSteps: 0,
        decodeMs: 0,
        decodeTokens: 0,
        inputTokens: 10,
        outputTokens: 0,
        cacheReadTokens: 0,
        cacheWriteTokens: 0,
      }
      tui.setSession({ id: 'streaming', recent: [], stats })
      tui.setStatus('running')
      const initialWrites = term.writes

      tui.streamDelta({ turn: 1, step: 1, chunk: { type: 'text-delta', index: 0, text: 'a' } })
      tui.setSession({ id: 'streaming', recent: [], stats: { ...stats, outputTokens: 1 } })
      tui.streamDelta({ turn: 1, step: 1, chunk: { type: 'text-delta', index: 0, text: 'b' } })
      tui.setSession({ id: 'streaming', recent: [], stats: { ...stats, outputTokens: 2 } })
      tui.streamDelta({ turn: 1, step: 1, chunk: { type: 'text-delta', index: 0, text: 'c' } })
      tui.setSession({ id: 'streaming', recent: [], stats: { ...stats, outputTokens: 3 } })
      expect(term.writes).toBe(initialWrites)

      await vi.advanceTimersByTimeAsync(34)
      expect(term.writes).toBe(initialWrites + 1)
      expect(term.captured).toContain('abc')

      tui.streamDelta({ turn: 1, step: 1, chunk: { type: 'text-delta', index: 0, text: 'd' } })
      tui.event(ev('turn/end', { turn: 1, reason: { kind: 'completed' } }, 5))
      expect(term.writes).toBe(initialWrites + 2)
      expect(term.captured).toContain('abcd')

      await vi.advanceTimersByTimeAsync(34)
      expect(term.writes).toBe(initialWrites + 2)
      tui.dispose()
    } finally {
      vi.useRealTimers()
    }
  })

  it('renders provider chunks directly with static activity when Motion is off', () => {
    const term = new FakeTerminal()
    const tui = new LocalTui(term, 'm', false, 'dark', copyToClipboard, { streamRenderMs: 0 })
    tui.applyStoredPrefs({
      theme: 'dark',
      colors: false,
      motion: 'off',
      expandTools: false,
    })
    tui.setStatus('running')
    tui.streamDelta({
      turn: 1,
      step: 1,
      chunk: { type: 'text-delta', index: 0, text: 'direct chunk' },
    })
    const screen = emulatedScreenRows(term.captured).map(stripAnsi).join('\n')
    expect(screen).toContain('direct chunk')
    expect(screen).toContain('⟳ Deep Driving')
    tui.dispose()
  })

  it('clears terminal progress when the root finishes', () => {
    const term = new FakeTerminal()
    const tui = new LocalTui(term, 'm', false)
    tui.applyStoredPrefs({ theme: 'dark', colors: false, motion: 'off', expandTools: false })
    tui.event(ev('turn/start', { turn: 1 }, 1))
    tui.setStatus('running')
    tui.event(ev('turn/end', { turn: 1, reason: { kind: 'completed' } }, 2))
    tui.setStatus('idle', { root: true, outcome: 'completed' })
    expect(term.captured).toContain('\x1b]9;4;3\x07')
    expect(term.captured).toContain('\x1b]9;4;0\x07')
    tui.dispose()
  })

  it('uses the durable turn ending reason in terminal notifications', async () => {
    const term = new FakeTerminal()
    const tui = new LocalTui(term, 'm', false)
    tui.applyStoredPrefs({
      theme: 'dark',
      colors: false,
      motion: 'off',
      expandTools: false,
      notifications: 'always',
    })
    tui.event(ev('turn/start', { turn: 1 }, 1))
    tui.event(ev('turn/end', { turn: 1, reason: { kind: 'max-tokens' } }, 2))

    await new Promise(resolve => setTimeout(resolve, 40))
    expect(term.captured).toContain('omdsh needs attention: Output token limit reached after 0s')
    tui.dispose()
  })

  it('reports Herdr pane lifecycle through the injected reporter', async () => {
    const term = new FakeTerminal()
    const recorder = createHerdrRecorder()
    const tui = new LocalTui(term, 'm', false, 'dark', copyToClipboard, { herdrReporter: recorder.reporter })

    expect(recorder.requests[0]?.params.state).toBe('idle')

    tui.setStatus('running')
    expect(recorder.requests.at(-1)?.params.state).toBe('working')

    const answer = tui.prompt({ title: 'Approval required', question: 'Allow bash once?' })
    expect(recorder.requests.at(-1)?.params).toMatchObject({ state: 'blocked', message: 'Approval required' })

    press(term, 'yes\r')
    expect(await answer).toBe('yes')
    expect(recorder.requests.at(-1)?.params.state).toBe('working')

    tui.setSession({ id: 'herdr-session', recent: [] })
    expect(recorder.requests.at(-1)?.params).toMatchObject({
      state: 'working',
      agent_session_id: 'herdr-session',
      resume_argv: ['omdsh', '--resume', 'herdr-session'],
    })
    tui.setStatus('idle')
    expect(recorder.requests.at(-1)?.params).toMatchObject({
      state: 'idle',
      agent_session_id: 'herdr-session',
      resume_argv: ['omdsh', '--resume', 'herdr-session'],
    })

    // User-initiated prompts (notify: false) must not trigger Herdr blocked/done transitions or sounds.
    const countBeforeQuietPrompt = recorder.requests.length
    const quiet = tui.prompt({
      title: 'Settings',
      question: 'Choose a setting',
      options: [{ label: 'On', value: 'true' }, { label: 'Off', value: 'false' }],
      allowCustom: false,
      notify: false,
    })
    expect(recorder.requests).toHaveLength(countBeforeQuietPrompt)
    press(term, '\r')
    expect(await quiet).toBe('true')
    expect(recorder.requests).toHaveLength(countBeforeQuietPrompt)

    tui.dispose()
    expect(recorder.requests.at(-1)?.method).toBe('pane.release_agent')
  })

  it('restores the terminal immediately but keeps disposal pending until Herdr release settles', async () => {
    const term = new FakeTerminal()
    let acknowledge: ((success: boolean) => void) | undefined
    const reporter = new HerdrAgentReporter({
      env: { HERDR_ENV: '1', HERDR_PANE_ID: 'w1:p2', HERDR_SOCKET_PATH: '/tmp/omdsh-herdr-dispose.sock' },
      transport: () => ({ send: request => request.method === 'pane.release_agent'
        ? new Promise<boolean>(resolve => { acknowledge = resolve })
        : true }),
    })
    const tui = new LocalTui(term, 'm', false, 'dark', copyToClipboard, { herdrReporter: reporter })
    let finished = false
    const disposal = tui.dispose()
    void disposal.then(() => { finished = true })
    expect(term.raw).toBe(false)
    expect(term.destroyed).toBe(true)
    expect(tui.dispose()).toBe(disposal)
    await Promise.resolve()
    expect(finished).toBe(false)
    acknowledge?.(true)
    await disposal
    expect(finished).toBe(true)
  })

  it('ignores status updates from an inspected subagent while still reporting human prompts', async () => {
    const term = new FakeTerminal()
    const recorder = createHerdrRecorder()
    const tui = new LocalTui(term, 'm', false, 'dark', copyToClipboard, { herdrReporter: recorder.reporter })
    tui.setStatus('running')
    recorder.requests.length = 0

    tui.setInspectedSubagent({ id: 'child-1', label: 'Explore', phase: 'running', writable: false })
    tui.setStatus('idle')
    expect(recorder.requests).toHaveLength(0)

    // A human decision is pending even while the child transcript is shown.
    const answer = tui.prompt({
      title: 'Approval required',
      question: 'Continue?',
      options: [{ label: 'Allow once' }, { label: 'Reject' }],
    })
    expect(recorder.requests.at(-1)?.params).toMatchObject({ state: 'blocked', message: 'Approval required' })
    press(term, '\r')
    expect(await answer).toBe('Allow once')
    expect(recorder.requests.at(-1)?.params.state).toBe('working')

    tui.setInspectedSubagent(undefined)
    tui.setStatus('idle')
    expect(recorder.requests.at(-1)?.params.state).toBe('idle')
    tui.dispose()
  })

  it('keeps the Herdr reporter inert without a pane environment', () => {
    const term = new FakeTerminal()
    const requests: HerdrRequest[] = []
    const reporter = new HerdrAgentReporter({
      env: {},
      transport: () => ({ send: request => { requests.push(request) } }),
    })
    const tui = new LocalTui(term, 'm', false, 'dark', copyToClipboard, { herdrReporter: reporter })
    tui.setStatus('running')
    void tui.prompt({ title: 'Approval required', question: 'Continue?' })
    tui.dispose()
    expect(requests).toHaveLength(0)
  })

  it('skips a footer repaint when only non-visible session timing changes', () => {
    const term = new FakeTerminal()
    const tui = new LocalTui(term, 'm', false)
    const stats = {
      turns: 1,
      steps: 2,
      llmMs: 10,
      toolMs: 5,
      ttftMs: 2,
      ttftSteps: 1,
      decodeMs: 8,
      decodeTokens: 16,
      inputTokens: 100,
      outputTokens: 20,
      cacheReadTokens: 80,
      cacheWriteTokens: 0,
      contextTokens: 120,
      contextWindow: 1_000,
      elapsedMs: 100,
    }
    tui.setSession({ id: 'session-perf', recent: [], stats })
    const writesAfterVisibleStats = term.writes

    tui.setSession({ id: 'session-perf', recent: [], stats: { ...stats, elapsedMs: 200 } })

    expect(term.writes).toBe(writesAfterVisibleStats)
    tui.dispose()
  })
})
