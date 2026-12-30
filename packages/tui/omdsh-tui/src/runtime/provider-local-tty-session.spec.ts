import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import { copyToClipboard } from '../input/clipboard.ts'
import { LocalTui } from './provider-local.ts'
import { stripAnsi } from '../chrome/width.ts'
import { FakeTerminal, ScrollingTerminal, emulatedScreenRows, ev, flushAsyncPaste, longTurn, press } from '../test-support/provider-local.ts'

describe('LocalTui (tty)', () => {
  it('preserves a short cleared transcript into scrollback and keeps pre-clear history hidden across refresh', () => {
    const term = new ScrollingTerminal(80, 20)
    const tui = new LocalTui(term, 'm', false, 'dark', copyToClipboard, { deferInitialRender: true })
    press(term, '\x1b[?62;22c')
    const beforeEvents = [
      ev('user/message', { source: { kind: 'user' }, content: [{ type: 'text', text: 'short-before-q' }] }, 1),
      ev('assistant/message', { turn: 1, step: 1, message: { role: 'assistant', content: [{ type: 'text', text: 'short-before-a' }] } }, 2),
    ]
    tui.replaceSession([], undefined, 'idle', 'initial')
    for (const event of beforeEvents) tui.event(event)
    expect(term.scrollback()).toEqual([])
    expect(term.visible().join('\n')).toContain('short-before-a')

    const pending = tui.readline()
    press(term, '/clear\r')
    expect(term.scrollback().join('\n')).toContain('short-before-q')
    expect(term.scrollback().join('\n')).toContain('short-before-a')
    expect(term.visible().join('\n')).toContain('transcript cleared · earlier output retained')
    expect(term.visible().join('\n')).not.toContain('short-before-q')

    const afterEvent = ev('user/message', { source: { kind: 'user' }, content: [{ type: 'text', text: 'post-clear-q' }] }, 3)
    tui.event(afterEvent)
    tui.replaceSession([...beforeEvents, afterEvent], undefined, 'idle', 'refresh')
    const afterRefresh = term.visible().join('\n')
    expect(afterRefresh).toContain('transcript cleared · earlier output retained')
    expect(afterRefresh).toContain('post-clear-q')
    expect(afterRefresh).not.toContain('short-before-q')
    expect(afterRefresh).not.toContain('short-before-a')

    press(term, '\r')
    tui.dispose()
    return pending
  })

  it('treats an unknown slash command as a local notice', async () => {
    const term = new FakeTerminal()
    const tui = new LocalTui(term, 'm', false)
    const pending = tui.readline()
    press(term, '/nope\r')
    expect(term.captured).toContain('unknown command: /nope')
    press(term, 'ok\r')
    expect(await pending).toBe('ok')
    tui.dispose()
  })

  it('opens history search on ctrl+r', async () => {
    const term = new FakeTerminal()
    const tui = new LocalTui(term, 'm', false)
    const first = tui.readline()
    press(term, 'find the files\r')
    await first
    void tui.readline()
    press(term, '\x12')
    expect(term.captured).toContain('Search History')
    expect(term.captured).toContain('find the files')
    tui.dispose()
  })

  it('honors a remapped history-search chord', async () => {
    const path = join(mkdtempSync(join(tmpdir(), 'omdsh-keys-')), 'keys.json')
    writeFileSync(path, JSON.stringify({ 'ctrl+r': 'toggle-tools', 'alt+s': 'search-history' }))
    const term = new FakeTerminal()
    const tui = new LocalTui(term, 'm', false, 'dark', async () => {}, { keybindingsPath: path })
    const first = tui.readline()
    press(term, 'find the files\r')
    await first
    void tui.readline()

    press(term, '\x12')
    expect(term.captured).not.toContain('Search History')
    press(term, '\x1bs')
    expect(term.captured).toContain('Search History')
    tui.dispose()
  })

  it('opens transcript search with ctrl+f on an empty composer', async () => {
    const term = new FakeTerminal()
    const tui = new LocalTui(term, 'm', false)
    const first = tui.readline()
    press(term, 'find the needle\r')
    await first
    void tui.readline()

    press(term, '\x06')
    expect(term.captured).toContain('Search:')
    press(term, 'needle')
    expect(term.captured).toContain('Search: needle')
    press(term, '\r')
    press(term, 'n')
    expect(term.captured).toContain('n/N next')
    tui.dispose()
  })

  it('leaves ctrl+f to the editor while a draft is present', () => {
    const term = new FakeTerminal()
    const tui = new LocalTui(term, 'm', false)
    void tui.readline()

    press(term, 'ab')
    press(term, '\x06')
    expect(term.captured).not.toContain('Search:')
    tui.dispose()
  })

  it('filters history and inserts a match without submitting', async () => {
    const term = new FakeTerminal()
    const tui = new LocalTui(term, 'm', false)
    const first = tui.readline()
    press(term, 'aaa\r')
    await first
    const second = tui.readline()
    press(term, 'unique zebra\r')
    await second
    const pending = tui.readline()
    press(term, '\x12')
    press(term, 'zebra')
    expect(term.captured).toContain('unique zebra')
    press(term, '\r')
    press(term, '\r')
    expect(await pending).toBe('unique zebra')
    tui.dispose()
  })

  it('cancels history search on Escape and restores the editor', async () => {
    const term = new FakeTerminal()
    const tui = new LocalTui(term, 'm', false)
    const first = tui.readline()
    press(term, 'keep\r')
    await first
    const pending = tui.readline()
    press(term, 'draft')
    press(term, '\x12')
    press(term, '\x1b')
    return new Promise<void>((resolve) => {
      setTimeout(async () => {
        press(term, '\r')
        expect(await pending).toBe('draft')
        tui.dispose()
        resolve()
      }, 120)
    })
  })

  it('closes history search on Ctrl-C without interrupting', () => {
    const term = new FakeTerminal()
    const tui = new LocalTui(term, 'm', false)
    let fired = 0
    tui.onInterrupt(() => { fired += 1 })
    tui.setStatus('running')
    press(term, '\x12')
    press(term, '\x03')
    expect(fired).toBe(0)
    expect(term.captured).toContain('Search History')
    tui.dispose()
  })

  it('dismisses the slash popup on Escape without interrupting', () => {
    const term = new FakeTerminal()
    const tui = new LocalTui(term, 'm', false)
    let fired = 0
    tui.onInterrupt(() => { fired += 1 })
    press(term, '/')
    press(term, '\x1b')
    return new Promise<void>((resolve) => {
      setTimeout(() => {
        expect(fired).toBe(0)
        tui.dispose()
        resolve()
      }, 120)
    })
  })

  it('scrolls the clipped transcript with pageUp and pageDown', () => {
    const term = new FakeTerminal()
    const tui = new LocalTui(term, 'm', false)
    for (let i = 0; i < 16; i += 1) {
      tui.event(ev('user/message', { source: { kind: 'user' }, content: [{ type: 'text', text: 'mark-' + i }] }, i))
    }
    // Follow mode renders the full transcript and lets the terminal's native
    // scrollback keep it; no in-frame scroll indicators.
    expect(term.captured).toContain('mark-15')
    expect(term.captured).not.toContain('earlier lines')
    expect(term.captured).not.toContain('later line')
    press(term, '\x1b[5~')
    expect(term.captured).toContain('later line')
    const before = term.captured.length
    tui.event(ev('user/message', { source: { kind: 'user' }, content: [{ type: 'text', text: 'NEW-TAIL' }] }, 99))
    expect(term.captured.slice(before)).not.toContain('NEW-TAIL')
    for (let i = 0; i < 24; i += 1) press(term, '\x1b[6~')
    expect(term.captured).toContain('NEW-TAIL')
    tui.dispose()
  })

  it('retains multiline streamed call input for the approval reader', () => {
    const term = new FakeTerminal()
    const tui = new LocalTui(term, 'm', false)
    tui.event(ev('tool/call', { callId: 'call-9', name: 'bash', arguments: '{"command":"rm -rf build"}' }, 1))

    const summary = tui.toolCallContext('call-9')
    expect(summary).toContain('rm -rf build')
    expect(summary).toContain('\n')
    expect(tui.toolCallContext('never-streamed')).toBeUndefined()
    tui.dispose()
  })

  it.each(['compact', 'standard', 'detailed', 'verbose'] as const)('normalizes old %s preferences without changing the turn presentation', foldDensity => {
    const term = new ScrollingTerminal(80, 40)
    const tui = new LocalTui(term, 'm', false)
    longTurn(tui, 3, 1)
    const before = term.visible()
    tui.applyStoredPrefs({ theme: 'dark', colors: false, expandTools: true, foldDensity })
    expect(tui.prefs()).not.toHaveProperty('foldDensity')
    expect(term.visible()).toEqual(before)
    press(term, '\x0f')
    expect(term.visible().join('\n')).toContain('src/c3b.ts')
    expect(term.visible().join('\n')).not.toContain('Worked')
    tui.dispose()
  })

  it('folds a background job that settles mid-turn into the turn, and not one that settles after', () => {
    const term = new FakeTerminal()
    term.height = () => 60
    const tui = new LocalTui(term, 'm', false)
    const read = (id: string, seq: number): void => {
      tui.event(ev('tool/call', { turn: 1, step: 1, callId: id, name: 'read', arguments: `{"path":"${id}"}` }, seq))
      tui.event(ev('tool/result', { message: { role: 'tool', toolCallId: id, content: [{ type: 'text', text: 'x' }] } }, seq + 1))
    }
    tui.event(ev('user/message', { source: { kind: 'user' }, content: [{ type: 'text', text: 'go' }] }, 1))
    tui.event(ev('turn/start', { turn: 1 }, 2))
    read('a', 3)
    tui.notice('Background job bash-1 completed', { process: true })
    read('b', 5)
    tui.event(ev('assistant/message', {
      turn: 1, step: 2, message: { role: 'assistant', content: [{ type: 'text', text: 'All done.' }] },
    }, 7))
    tui.event(ev('turn/end', { turn: 1, reason: { kind: 'completed' } }, 8))
    tui.notice('Background job bash-2 completed', { process: true })
    const screen = emulatedScreenRows(term.captured).map(stripAnsi).join('\n')

    // One run for the whole turn: the mid-turn notice is one of its rows.
    expect(screen.match(/^  ▸ /gmu)).toHaveLength(1)
    expect(screen).not.toContain('bash-1')
    // With no turn running, a notice speaks to the reader and stays visible.
    expect(screen).toContain('bash-2')
    tui.dispose()
  })

  it('opens a completed single-call turn, expands the call, and closes it again', () => {
    const term = new ScrollingTerminal(80, 40)
    const tui = new LocalTui(term, 'm', false)
    tui.event(ev('turn/start', { turn: 1 }, 0))
    tui.event(ev('tool/call', { callId: 'call-1', name: 'bash', arguments: '{"command":"ls"}' }, 1))
    tui.event(ev('tool/result', { message: { role: 'tool', toolCallId: 'call-1', content: [{ type: 'text', text: Array.from({ length: 14 }, (_, i) => `tool-line-${i}`).join('\n') }] } }, 2))
    tui.event(ev('turn/end', { turn: 1, reason: { kind: 'completed' } }, 3))
    const before = term.visible()
    const history = term.scrollback()
    expect(before.join('\n')).toContain('Worked')
    expect(before.join('\n')).not.toContain('tool-line-13')
    press(term, '\x0f')
    expect(term.visible().join('\n')).not.toContain('tool-line-13')
    press(term, '\r')
    expect(term.visible().join('\n')).toContain('tool-line-13')
    expect(term.visible().join('\n')).toContain('tool-line-0')
    expect(term.visible().join('\n')).not.toContain('Worked')
    press(term, '\x0f')
    expect(term.visible()).toEqual(before)
    expect(term.scrollback()).toEqual(history)
    tui.dispose()
  })

  it('opens an earlier completed turn after paging back', () => {
    const term = new ScrollingTerminal(80, 30)
    const tui = new LocalTui(term, 'm', false)
    for (let turn = 1; turn <= 10; turn++) longTurn(tui, 2, 1, true, turn)
    press(term, '\x1b[5~')
    const before = term.visible()
    const history = term.scrollback()
    press(term, '\x0f')
    const opened = term.visible().join('\n')
    expect(term.visible()).not.toEqual(before)
    expect(opened).toMatch(/src\/(?:t[2-9])?c2b\.ts/u)
    expect(opened).not.toContain('src/t10c2b.ts')
    expect(term.scrollback()).toEqual(history)
    tui.dispose()
  })

  it.each(['standard', 'verbose'] as const)('reads thinking inside a finished run in %s density', (foldDensity) => {
    const term = new ScrollingTerminal(100, 40)
    const tui = new LocalTui(term, 'm', false)
    tui.applyStoredPrefs({ theme: 'dark', colors: false, foldDensity })
    tui.event(ev('user/message', { source: { kind: 'user' }, content: [{ type: 'text', text: 'go' }] }, 1))
    tui.event(ev('turn/start', { turn: 1 }, 2))
    tui.event(ev('assistant/message', {
      turn: 1, step: 1, message: { role: 'assistant', content: [
        { type: 'reasoning', text: 'first thought paragraph\n\nLatest heading\nsecond thought paragraph with detail' },
      ] },
    }, 3))
    tui.event(ev('tool/call', { turn: 1, step: 1, callId: 'thought-read', name: 'read', arguments: '{"path":"src/file.ts"}' }, 4))
    tui.event(ev('tool/result', { message: { role: 'tool', toolCallId: 'thought-read', content: [{ type: 'text', text: 'payload first line\nfull tool detail' }] } }, 5))
    tui.event(ev('assistant/message', { turn: 1, step: 2, message: { role: 'assistant', content: [
      { type: 'reasoning', text: 'answer thought start\n\nLatest answer heading\nanswer thought detail' },
      { type: 'text', text: 'all done' },
    ] } }, 6))
    tui.event(ev('turn/end', { turn: 1, reason: { kind: 'completed' } }, 7))
    tui.setStatus('idle')
    expect(term.visible().join('\n')).not.toContain('second thought paragraph with detail')
    const history = term.scrollback()
    press(term, '\x0f')
    expect(term.visible().join('\n')).not.toContain('second thought paragraph with detail')
    press(term, '\x1b[A\x1b[A\r')
    expect(term.visible().join('\n')).toContain('second thought paragraph with detail')
    expect(term.visible().join('\n')).toContain('Read file · src/file.ts')
    expect(term.visible().join('\n')).not.toContain('full tool detail')
    expect(term.visible().join('\n')).not.toContain('answer thought detail')
    press(term, '\x1b[B\x1b[B\r')
    expect(term.visible().join('\n')).toContain('answer thought detail')
    press(term, '\x0f')
    expect(term.visible().join('\n')).not.toContain('second thought paragraph with detail')
    expect(term.scrollback()).toEqual(history)
    tui.dispose()
  })

  it('opens a folded thought with ctrl+o and closes it again', () => {
    const term = new FakeTerminal()
    term.height = () => 40
    const tui = new LocalTui(term, 'm', false)
    tui.event(ev('assistant/message', {
      turn: 1,
      step: 1,
      message: {
        role: 'assistant',
        content: [
          { type: 'reasoning', text: 'first paragraph\n\nsecond paragraph with the detail' },
          { type: 'text', text: 'the-answer' },
        ],
      },
    }, 1))
    const folded = term.captured
    expect(folded).not.toContain('second paragraph with the detail')
    const beforeOpen = term.captured.length
    // A fold state that never reaches the render cache would leave the screen
    // byte-identical here, so this asserts the repaint, not just the state.
    press(term, '\x0f\r')
    const opened = term.captured.slice(beforeOpen)
    expect(opened).toContain('second paragraph with the detail')
    const beforeClose = term.captured.length
    press(term, '\x0f')
    expect(term.captured.slice(beforeClose)).not.toContain('second paragraph with the detail')
    tui.dispose()
  })

  it('opens a folded process group with ctrl+o and closes it again', () => {
    const term = new FakeTerminal()
    term.height = () => 40
    const tui = new LocalTui(term, 'm', false)
    tui.event(ev('user/message', { source: { kind: 'user' }, content: [{ type: 'text', text: 'go' }] }, 1))
    for (let i = 0; i < 3; i += 1) {
      tui.event(ev('tool/call', { callId: `c${i}`, name: 'bash', arguments: `{"command":"cmd-${i}"}` }, 2 + i * 2))
      tui.event(ev('tool/result', {
        message: { role: 'tool', toolCallId: `c${i}`, content: [{ type: 'text', text: `out-${i}` }] },
      }, 3 + i * 2))
    }
    tui.event(ev('assistant/message', {
      turn: 1, step: 1, message: { role: 'assistant', content: [{ type: 'text', text: 'done' }] },
    }, 9))
    expect(term.captured).toContain('Worked')
    expect(emulatedScreenRows(term.captured).join('\n')).not.toContain('cmd-1')
    const beforeOpen = term.captured.length
    press(term, '\x0f\r')
    const opened = term.captured.slice(beforeOpen)
    expect(opened).toMatch(/cmd-[0-2]/u)
    const beforeClose = term.captured.length
    press(term, '\x0f')
    expect(term.captured.slice(beforeClose)).not.toMatch(/cmd-[0-2]/u)
    tui.dispose()
  })

  it('does not render background activity, but a selected external agent prints its detail', () => {
    vi.useFakeTimers()
    const term = new FakeTerminal()
    const tui = new LocalTui(term, 'm', false)
    try {
      const agent = { id: 'child', depth: 1, label: 'Worker', phase: 'running' as const, mode: 'external' as const, activity: [] }
      tui.setSubagents({ agents: [agent] })
      vi.advanceTimersByTime(8)
      const width = vi.spyOn(term, 'width')
      for (let index = 0; index < 120; index += 1) {
        tui.setSubagents({ agents: [{ ...agent, activity: [{ text: `read file-${index}`, status: 'running' }] }] })
      }
      vi.advanceTimersByTime(8)
      expect(width.mock.calls.length).toBe(0)
      expect(term.captured).not.toContain('read file-')
      // The bar selects without opening anything: `↓` then `Enter` asks for the
      // row the reader pointed at.
      press(term, '\x1b[B')
      press(term, '\r')
      expect(term.captured).toContain('read file-119')
      width.mockClear()
      tui.setSubagents({ agents: [{ ...agent, activity: [{ text: 'read next-file', status: 'running' }] }] })
      vi.advanceTimersByTime(8)
      // Nothing is watching the row any more, so a new activity repaints nothing.
      expect(width.mock.calls.length).toBe(0)
      // The printed result is a snapshot: a later activity does not rewrite it.
      expect(term.captured).not.toContain('read next-file')
    } finally {
      tui.dispose()
      vi.useRealTimers()
    }
  })

  it('renders one structured external-agent detail block instead of appending duplicates', () => {
    const term = new ScrollingTerminal(100, 40)
    const tui = new LocalTui(term, 'm', false)
    try {
      tui.event(ev('user/message', {
        content: [
          { type: 'text', text: 'Background subagent worker-demo finished. It cannot receive follow-up messages.' },
          { type: 'text', text: 'Its closing message:' },
          { type: 'text', text: '可用' },
        ],
        source: { kind: 'subagent-settled', form: 'notice', summary: 'Background subagent worker-demo finished.', stopReason: 'completed', senderSessionId: 'child-1' },
        role: 'user', id: 'settled-1',
      }, 2))
      const agent = {
        id: 'child-1', parentId: 'root', depth: 1, name: 'worker-demo', label: '验证 Worker',
        phase: 'completed' as const, mode: 'external' as const,
        activity: [{ text: 'read file', status: 'ok' as const }],
      }
      tui.setSubagents({ agents: [agent] })
      press(term, '\x1b[B')
      press(term, '\r')
      press(term, '\x1b[B')
      press(term, '\r')
      const screen = term.visible().join('\n')
      expect(screen).toContain('worker-demo · 验证 Worker')
      expect(screen).toContain('Status: Completed')
      expect(screen).not.toContain('Completed · —')
      expect(screen).toContain('Mode: external')
      expect(screen).toContain('Session:')
      expect(screen).toContain('Parent:')
      expect(screen).toContain('Depth: 1')
      expect(screen).toContain('Result')
      expect(screen).toContain('可用')
      expect(screen.split('Status: Completed').length - 1).toBe(1)
    } finally {
      tui.dispose()
    }
  })

  it('appends a new external-agent detail block after later transcript content', () => {
    const term = new ScrollingTerminal(100, 60)
    const tui = new LocalTui(term, 'm', false)
    try {
      tui.setSubagents({ agents: [
        { id: 'child-a', parentId: 'root', depth: 1, name: 'worker-a', label: '验证 A', phase: 'completed', mode: 'external', activity: [] },
        { id: 'child-b', parentId: 'root', depth: 1, name: 'worker-b', label: '验证 B', phase: 'completed', mode: 'external', activity: [] },
      ] })
      press(term, '\x1b[B')
      press(term, '\r')
      tui.event(ev('user/message', { content: [{ type: 'text', text: 'intervening message' }], source: { kind: 'user' }, role: 'user', id: 'user-1' }, 3))
      press(term, '\x1b[B')
      press(term, '\x1b[B')
      press(term, '\r')
      const screen = term.visible().join('\n')
      expect(screen).toContain('worker-a · 验证 A')
      expect(screen).toContain('worker-b · 验证 B')
      expect(screen.split('Status: Completed').length - 1).toBe(2)
    } finally {
      tui.dispose()
    }
  })

  it('shows a failed external agent settlement diagnostic in its detail block', () => {
    const term = new ScrollingTerminal(100, 40)
    const tui = new LocalTui(term, 'm', false)
    try {
      tui.event(ev('user/message', {
        content: [
          { type: 'text', text: 'Background subagent bad-agent failed before it finished.' },
          { type: 'text', text: 'It left no closing message.' },
          { type: 'text', text: 'External subagent failure (stage: installation; category: not-found).' },
        ],
        source: { kind: 'subagent-settled', form: 'notice', summary: 'Background subagent bad-agent failed.', stopReason: 'error', senderSessionId: 'bad' },
        role: 'user', id: 'settled-bad',
      }, 1))
      tui.setSubagents({ agents: [{ id: 'bad', depth: 1, name: 'bad-agent', label: '失败测试', phase: 'error', mode: 'external', activity: [] }] })
      press(term, '\x1b[B')
      press(term, '\r')
      const screen = term.visible().join('\n')
      expect(screen).toContain('bad-agent · 失败测试')
      expect(screen).toContain('Status: Failed')
      expect(screen).toContain('Result')
      expect(screen).toContain('It left no closing message.')
      expect(screen).toContain('External subagent failure (stage: installation; category: not-found).')
    } finally {
      tui.dispose()
    }
  })

  it('coalesces settlement event renders while busy but keeps control events immediate', () => {
    vi.useFakeTimers()
    const term = new FakeTerminal()
    const tui = new LocalTui(term, 'm', false)
    try {
      tui.event(ev('turn/start', { turn: 1 }, 1))
      const width = vi.spyOn(term, 'width')
      for (let seq = 2; seq <= 10; seq += 1) {
        tui.event(ev('step/start', { turn: 1, step: seq }, seq))
        tui.event(ev('step/end', {}, seq + 100))
      }
      // Every settlement event coalesced into one pending stream render.
      expect(width.mock.calls.length).toBe(0)
      vi.advanceTimersByTime(8)
      expect(width.mock.calls.length).toBe(1)
      // Control events still paint at once even while the turn is running.
      tui.event(ev('command/run', { commandId: 'c1', name: 'compact', source: { kind: 'user' } }, 200))
      expect(width.mock.calls.length).toBe(2)
      // turn/end flips status to idle, so the settle paint stays immediate.
      tui.event(ev('command/done', { commandId: 'c1', kind: 'success' }, 201))
      tui.event(ev('turn/end', { turn: 1, reason: { kind: 'completed' } }, 202))
      expect(width.mock.calls.length).toBeGreaterThanOrEqual(4)
    } finally {
      tui.dispose()
      vi.useRealTimers()
    }
  })

  it('coalesces roster state changes and handles input without waiting for the roster timer', () => {
    vi.useFakeTimers()
    const term = new FakeTerminal()
    const tui = new LocalTui(term, 'm', false)
    try {
      const width = vi.spyOn(term, 'width')
      const agent = { id: 'child', depth: 1, label: 'Worker', activity: [] }
      tui.setSubagents({ agents: [{ ...agent, phase: 'starting' }] })
      tui.setSubagents({ agents: [{ ...agent, phase: 'running' }] })
      tui.setSubagents({ agents: [{ ...agent, phase: 'waiting' }] })
      expect(width.mock.calls.length).toBe(0)
      vi.advanceTimersByTime(8)
      expect(width.mock.calls.length).toBe(1)
      expect(term.captured).toContain('Worker · Ready')
      tui.setSubagents({ agents: [{ ...agent, phase: 'completed' }] })
      press(term, 'input')
      expect(term.captured).toContain('input')
      expect(term.captured).toContain('Worker · Done')
      const renders = width.mock.calls.length
      vi.advanceTimersByTime(8)
      expect(width.mock.calls.length).toBe(renders)
    } finally {
      tui.dispose()
      vi.useRealTimers()
    }
  })

  it('selects a roster row with down and opens that agent directly', async () => {
    const term = new FakeTerminal()
    const tui = new LocalTui(term, 'm', false)
    const opened: string[] = []
    tui.onInspectSubagent(id => { opened.push(id) })
    tui.setSubagents({
      agents: [
        { id: 'child-1', depth: 1, label: 'Explore auth', phase: 'running', activity: [] },
        { id: 'child-2', depth: 1, label: 'Review tests', phase: 'waiting', activity: [] },
      ],
    })

    press(term, '\x1b[B')
    expect(term.captured).toContain('↑↓ · Enter open · Esc')
    // One stop, not two: the row chosen in the bar opens its transcript.
    press(term, '\x1b[B')
    press(term, '\r')
    await flushAsyncPaste()

    expect(opened).toEqual(['child-2'])
    tui.dispose()
  })

  it('steers a writable inspected subagent without resolving parent input', async () => {
    const term = new FakeTerminal()
    const tui = new LocalTui(term, 'm', false)
    const steered: string[] = []
    tui.onInspectSubmit(submission => { steered.push(submission.text) })
    const pending = tui.readInput()
    tui.setInspectedSubagent({
      id: 'child-1', label: 'Explore auth', phase: 'waiting', mode: 'continuable', writable: true,
    })
    press(term, 'keep going\r')
    expect(steered).toEqual(['keep going'])
    tui.dispose()
    expect(await pending).toBe(null)
  })

  it('clears a writable inspect draft on Escape before leaving', () => {
    const term = new FakeTerminal()
    const tui = new LocalTui(term, 'm', false)
    const closed: number[] = []
    tui.onInspectClose(() => { closed.push(1) })
    tui.setInspectedSubagent({
      id: 'child-1', label: 'Explore auth', phase: 'waiting', mode: 'continuable', writable: true,
    })
    press(term, 'draft')
    press(term, '\x1b')
    return new Promise<void>((resolve) => {
      setTimeout(() => {
        expect(closed).toEqual([])
        press(term, '\x1b')
        setTimeout(() => {
          expect(closed).toEqual([1])
          tui.dispose()
          resolve()
        }, 120)
      }, 120)
    })
  })

  it('hides the composer cursor while a read-only inspect is open', () => {
    const term = new FakeTerminal()
    const tui = new LocalTui(term, 'm', false)
    term.captured = ''
    tui.setInspectedSubagent({
      id: 'child-1', label: 'Explore auth', phase: 'running', writable: false,
    })
    expect(term.captured).toContain('\x1b[?25l')
    term.captured = ''
    tui.setInspectedSubagent({
      id: 'child-1', label: 'Explore auth', phase: 'waiting', mode: 'continuable', writable: true,
    })
    expect(term.captured).toContain('\x1b[?25h')
    expect(term.captured).not.toContain('\x1b[?25l')
    tui.dispose()
  })

  it('returns from an inspected subagent on Escape', () => {
    const term = new FakeTerminal()
    const tui = new LocalTui(term, 'm', false)
    const closed: number[] = []
    tui.onInspectClose(() => { closed.push(1) })
    tui.setInspectedSubagent({ id: 'child-1', label: 'Explore auth', phase: 'running', writable: false })
    press(term, '\x1b')
    return new Promise<void>((resolve) => {
      setTimeout(() => {
        expect(closed).toEqual([1])
        tui.dispose()
        resolve()
      }, 120)
    })
  })

  it('does not route repeated Escape to the parent after closing an inspected subagent', async () => {
    vi.useFakeTimers()
    const term = new FakeTerminal()
    const tui = new LocalTui(term, 'm', false)
    try {
      let closed = 0
      let interrupted = 0
      tui.onInterrupt(() => { interrupted += 1 })
      tui.onInspectClose(() => {
        closed += 1
        tui.setInspectedSubagent(undefined)
        tui.setStatus('running')
      })
      tui.setInspectedSubagent({ id: 'child-1', label: 'Explore auth', phase: 'running', writable: false })

      press(term, '\x1b')
      await vi.advanceTimersByTimeAsync(81)
      expect(closed).toBe(1)

      press(term, '\x1b')
      await vi.advanceTimersByTimeAsync(81)
      expect(interrupted).toBe(0)

      press(term, '\x0c')
      press(term, '\x1b')
      await vi.advanceTimersByTimeAsync(81)
      expect(interrupted).toBe(1)
    } finally {
      tui.dispose()
      vi.useRealTimers()
    }
  })

  it('does not type SGR mouse reports into the editor', async () => {
    const term = new FakeTerminal()
    const tui = new LocalTui(term, 'm', false)
    const pending = tui.readline()
    press(term, '\x1b[<0;4;8M')
    press(term, 'ok\r')
    expect(await pending).toBe('ok')
    tui.dispose()
  })

  it('scrolls a few lines with shift+up', () => {
    const term = new FakeTerminal()
    const tui = new LocalTui(term, 'm', false)
    for (let i = 0; i < 16; i += 1) {
      tui.event(ev('user/message', { source: { kind: 'user' }, content: [{ type: 'text', text: 'row-' + i }] }, i))
    }
    press(term, '\x1b[1;2A')
    expect(term.captured).toContain('later line')
    tui.dispose()
  })

  it('releases the tty on dispose', () => {
    const term = new FakeTerminal()
    const tui = new LocalTui(term, 'm', false)
    tui.dispose()
    expect(term.raw).toBe(false)
    expect(term.destroyed).toBe(true)
  })
})
