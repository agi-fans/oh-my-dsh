import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { LocalTui } from './provider-local.ts'
import { ScrollingTerminal, ev, longTurn, press } from '../test-support/provider-local.ts'

describe('LocalTui folds against a scrolling terminal', () => {
  it.each([false, true].flatMap(color => (['trajectory', 'settings', 'card', 'plan-review', 'document'] as const).map(surface => ({ color, surface }))))(
    'restores the inspected run after closing $surface (color=$color)', async ({ surface, color }) => {
      const term = new ScrollingTerminal(80, 20)
      const tui = new LocalTui(term, 'm', color)
      try {
        const input = tui.readInput()
        if (surface === 'trajectory') tui.setCommands([{ name: 'trajectory', description: 'Inspect session trajectory' }])
        longTurn(tui, 30, 30)
        press(term, '\x0f')
        press(term, '\x1b[5~')
        if (surface === 'trajectory' || surface === 'settings') press(term, 'x\x7f')
        const screen = term.visible()
        const history = term.scrollback()
        const mark = term.captured.length
        let answer: Promise<unknown> | undefined
        if (surface === 'trajectory') {
          press(term, '/trajectory\r')
          expect(await input).toEqual({ text: '/trajectory', images: [] })
          tui.openTrajectory([])
        }
        else if (surface === 'settings') press(term, '/settings\r')
        else answer = tui.prompt({
          title: 'Choose', question: 'Continue?', presentation: surface,
          detail: '# Plan\n\n- Read the project',
          options: [{ label: 'Approve' }, { label: 'Cancel' }], allowCustom: false,
          ...(surface === 'plan-review' ? { approveValue: 'Approve' } : {}),
        })
        expect(term.visible()).not.toEqual(screen)
        expect(term.captured.slice(mark)).not.toContain('\x1b[?1000l')
        const restore = term.captured.length
        press(term, '\x1b[27u')
        if (answer !== undefined) expect(await answer).toBeNull()
        expect(term.visible()).toEqual(screen)
        expect(term.scrollback()).toEqual(history)
        expect(term.captured.slice(restore)).not.toContain('\x1b[?1000h')
        // Scroll down so the check also works when paging reached the top.
        press(term, '\x1b[<65;5;5M')
        expect(term.visible()).not.toEqual(screen)
        press(term, '\x0f')
        tui.dispose()
        expect(term.captured).toContain('\x1b[?1000l')
      } finally { tui.dispose() }
    },
  )

  it.each([false, true])('keeps background output in inspection and reveals requested command output (color=%s)', (color) => {
    const term = new ScrollingTerminal(80, 20)
    const tui = new LocalTui(term, 'm', color)
    try {
      longTurn(tui, 30, 40)
      press(term, '\x0f')
      const content = () => term.visible().filter(line => line.includes('Read file') || line.includes('Step '))
      const before = content()
      expect(before.length).toBeGreaterThan(0)
      const history = term.scrollback()
      const mark = term.captured.length
      tui.commandOutput("What's New", 'background release notes')
      tui.notice('background notice')
      expect(content()).toEqual(before)
      expect(term.visible().join('\n')).not.toContain('background release notes')
      expect(term.captured.slice(mark)).not.toContain('\x1b[?1000l')
      expect(term.scrollback()).toEqual(history)
      tui.commandOutput('session', 'requested command result', { focus: true })
      expect(term.visible().join('\n')).toContain('requested command result')
      expect(term.captured.slice(mark)).not.toContain('\x1b[?1000l')
      expect(term.scrollback().slice(0, history.length)).toEqual(history)
    } finally { tui.dispose() }
  })

  it('opens a long finished run at its first process row and lets the reader page down', () => {
    const term = new ScrollingTerminal(80, 20)
    const tui = new LocalTui(term, 'm', false)
    longTurn(tui, 30, 30)
    const history = term.scrollback()
    press(term as never, '\x0f')

    const opened = term.visible().join('\n')
    expect(opened).toContain('src/c1a.ts')
    expect(opened).not.toContain('src/c30b.ts')
    press(term as never, '\x1b[6~')
    expect(term.visible().join('\n')).not.toContain('src/c1a.ts')
    expect(term.scrollback()).toEqual(history)
    tui.dispose()
  })

  it('scrolls an opened run with the mouse wheel without changing native history', () => {
    const term = new ScrollingTerminal(80, 20)
    const tui = new LocalTui(term, 'm', false)
    longTurn(tui, 30, 1)
    press(term as never, '\x0f')
    const before = term.visible()
    const history = term.scrollback()
    press(term as never, '\x1b[<64;10;5M')
    expect(term.visible()).not.toEqual(before)
    press(term as never, '\x1b[<65;10;5M')
    expect(term.visible()).toEqual(before)
    expect(term.scrollback()).toEqual(history)
    tui.dispose()
  })

  it('opens a completed call on demand and preserves history while paging its output', () => {
    const term = new ScrollingTerminal(80, 20)
    const tui = new LocalTui(term, 'm', false)
    try {
      tui.event(ev('turn/start', { turn: 1 }, 0))
      tui.event(ev('tool/call', { callId: 'long-result', name: 'bash', arguments: '{}' }, 1))
      tui.event(ev('tool/result', { message: { role: 'tool', toolCallId: 'long-result', content: [{
        type: 'text', text: Array.from({ length: 60 }, (_, i) => `result line ${i}`).join('\n'),
      }] } }, 2))
      tui.event(ev('turn/end', { turn: 1, reason: { kind: 'completed' } }, 3))
      const screen = term.visible(), history = term.scrollback()
      press(term, '\x0f')
      expect(term.visible().join('\n')).not.toContain('result line')
      press(term, '\r')
      expect(term.visible().join('\n')).toContain('result line 0')
      for (let page = 0; page < 10 && !term.visible().some(line => line.includes('result line 59')); page++) {
        press(term, '\x1b[6~')
      }
      expect(term.visible().join('\n')).toContain('result line 59')
      press(term, '\x1b[F')
      expect(term.visible()).toEqual(screen)
      expect(term.scrollback()).toEqual(history)
    } finally { tui.dispose() }
  })

  it.each(['\x0f', '\x1b[F'])('resets Alt+O details on return via %j without touching history', close => {
    const term = new ScrollingTerminal(90, 34)
    const tui = new LocalTui(term, 'm', false)
    try {
      tui.event(ev('turn/start', { turn: 1 }, 0))
      tui.event(ev('tool/call', { turn: 1, step: 1, callId: 'details', name: 'read', arguments: '{"path":"a.ts","offset":42}' }, 1))
      tui.event(ev('tool/result', { message: { role: 'tool', toolCallId: 'details', content: [{ type: 'text', text: 'HIDDEN_FIRST\nHIDDEN_LAST' }] } }, 2))
      tui.event(ev('turn/end', { turn: 1, reason: { kind: 'completed' } }, 3))
      const screen = term.visible()
      const history = term.scrollback()
      press(term, '\x0f')
      expect(term.visible().join('\n')).not.toContain('HIDDEN_FIRST')
      press(term, '\x1bo')
      expect(term.visible().join('\n')).toContain('HIDDEN_FIRST')
      expect(term.visible().join('\n')).toContain('"offset": 42')
      press(term, '\x1bo')
      expect(term.visible().join('\n')).not.toContain('HIDDEN_FIRST')
      expect(term.visible().join('\n')).toContain('Read file · a.ts')
      press(term, '\x1bo')
      press(term, close)
      expect(term.visible()).toEqual(screen)
      expect(term.scrollback()).toEqual(history)
      press(term, '\x0f')
      expect(term.visible().join('\n')).not.toContain('HIDDEN_FIRST')
    } finally { tui.dispose() }
  })

  it('keeps new calls detailed while a live turn grows and settles', () => {
    const term = new ScrollingTerminal(90, 50)
    const tui = new LocalTui(term, 'm', false)
    const read = (id: string, step: number): void => {
      tui.event(ev('tool/call', { turn: 1, step, callId: id, name: 'read', arguments: `{"path":"${id}"}` }, step * 2))
      tui.event(ev('tool/result', { message: { role: 'tool', toolCallId: id, content: [{ type: 'text', text: `BODY_${id}` }] } }, step * 2 + 1))
    }
    try {
      tui.event(ev('turn/start', { turn: 1 }, 0))
      read('first', 1)
      press(term, '\x1bo')
      expect(term.visible().join('\n')).toContain('BODY_first')
      read('second', 2)
      tui.event(ev('turn/end', { turn: 1, reason: { kind: 'completed' } }, 6))
      expect(term.visible().join('\n')).toContain('BODY_second')
      press(term, '\x1bo')
      expect(term.visible().join('\n')).not.toContain('BODY_')
      press(term, '\x1b[F')
      expect(term.visible().join('\n')).toContain('Worked for')
    } finally { tui.dispose() }
  })
})
