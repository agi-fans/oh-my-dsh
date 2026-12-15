import { join, resolve } from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import { LocalTui } from './provider-local.ts'
import { FakeTerminal, ScrollingTerminal, flushAsyncPaste, longTurn, press } from '../test-support/provider-local.ts'

describe('LocalTui folds against a scrolling terminal', () => {
  it('serializes rapid selection copies so an older helper cannot overwrite a newer copy', async () => {
    const term = new ScrollingTerminal(80, 20)
    const pending: Array<() => void> = []
    const copied: string[] = []
    const copy = vi.fn(async (text: string) => {
      await new Promise<void>(resolve => { pending.push(resolve) })
      copied.push(text)
    })
    const tui = new LocalTui(term, 'm', false, 'dark', copy)
    try {
      longTurn(tui, 2, 30)
      const row = term.visible().findIndex(line => line.includes('answer 1 line 29'))
      const col = term.visible()[row]!.indexOf('answer')
      const select = (first: number, last: number) => press(term as never,
        `\x1b[<0;${col + first + 1};${row + 1}M\x1b[<32;${col + last + 1};${row + 1}M\x1b[<0;${col + last + 1};${row + 1}m`)
      select(0, 5)
      await flushAsyncPaste()
      select(9, 12)
      await flushAsyncPaste()
      expect(copy).toHaveBeenCalledTimes(1)
      pending[0]!()
      await flushAsyncPaste()
      expect(copy).toHaveBeenLastCalledWith('line')
      pending[1]!()
      await flushAsyncPaste()
      expect(copied).toEqual(['answer', 'line'])
    } finally { pending.forEach(resolve => resolve()); tui.dispose() }
  })

  it('clears a mouse drag immediately when the terminal resizes', async () => {
    const term = new FakeTerminal()
    const copy = vi.fn(async (_text: string) => {})
    const tui = new LocalTui(term, 'm', false, 'dark', copy)
    try {
      longTurn(tui, 2, 30)
      press(term, '\x1b[<0;3;1M\x1b[<32;6;1M')
      expect(term.captured).toContain('\x1b[7m')
      term.resize(80, 30)
      press(term, '\x1b[<0;6;1m')
      await flushAsyncPaste()
      expect(copy).not.toHaveBeenCalled()
    } finally { tui.dispose() }
  })

  it.each(['alt+c', 'enter', 'right-click'] as const)('copies the selected text with %s when automatic copying is off', async key => {
    const term = new ScrollingTerminal(80, 20)
    const copy = vi.fn(async (_text: string) => {})
    const tui = new LocalTui(term, 'm', false, 'dark', copy)
    try {
      tui.applyStoredPrefs({ theme: 'dark', colors: false, copyOnSelect: false })
      longTurn(tui, 2, 30)
      const row = term.visible().findIndex(line => line.includes('answer 1 line 29'))
      const col = term.visible()[row]!.indexOf('answer')
      press(term as never, `\x1b[<0;${col + 1};${row + 1}M\x1b[<32;${col + 6};${row + 1}M\x1b[<0;${col + 6};${row + 1}m`)
      expect(copy).not.toHaveBeenCalled()
      press(term as never, key === 'right-click' ? `\x1b[<2;${col + 1};${row + 1}M` : key === 'enter' ? '\r' : '\x1bc')
      await flushAsyncPaste()
      expect(copy).toHaveBeenCalledWith('answer')
      expect(tui.prefs()).toMatchObject({ copyOnSelect: false, mouseInteraction: 'auto' })
    } finally { tui.dispose() }
  })

  it.each(['escape', 'wheel', 'changed-content', 'overlay', 'clear'] as const)('discards a stale mouse gesture on %s', async action => {
    const term = new ScrollingTerminal(80, 20)
    const copy = vi.fn(async (_text: string) => {})
    const tui = new LocalTui(term, 'm', false, 'dark', copy)
    try {
      longTurn(tui, 2, 30)
      const row = term.visible().findIndex(line => line.includes('answer 1 line 29'))
      const col = term.visible()[row]!.indexOf('answer')
      press(term as never, `\x1b[<0;${col + 1};${row + 1}M\x1b[<32;${col + 6};${row + 1}M`)
      if (action === 'escape') { press(term as never, '\x1b'); await new Promise(resolve => setTimeout(resolve, 40)) }
      else if (action === 'wheel') press(term as never, '\x1b[<64;10;5M')
      else if (action === 'changed-content') tui.notice('another visible row')
      else { void tui.readline(); press(term as never, action === 'overlay' ? '/settings\r' : '/clear\r') }
      press(term as never, `\x1b[<0;${col + 6};${row + 1}m`)
      await flushAsyncPaste()
      expect(copy).not.toHaveBeenCalled()
    } finally { tui.dispose() }
  })

  it('preserves Ctrl-C interruption and exit behavior while text is selected', async () => {
    const term = new ScrollingTerminal(80, 20)
    const copy = vi.fn(async (_text: string) => {})
    const tui = new LocalTui(term, 'm', false, 'dark', copy)
    const interrupted = vi.fn()
    tui.onInterrupt(interrupted)
    try {
      longTurn(tui, 2, 30, false)
      const row = term.visible().findIndex(line => line.includes('answer 1 line 29'))
      const col = term.visible()[row]!.indexOf('answer')
      press(term as never, `\x1b[<0;${col + 1};${row + 1}M\x1b[<32;${col + 6};${row + 1}M`)
      const pending = tui.readline()
      press(term as never, '\x03')
      expect(interrupted).toHaveBeenCalledOnce()
      expect(copy).not.toHaveBeenCalled()
      tui.setStatus('idle')
      press(term as never, '\x03')
      press(term as never, '\x03')
      expect(await pending).toBeNull()
    } finally { tui.dispose() }
  })

  it('respects tmux mouse off in Auto and allows explicit TUI or native ownership', () => {
    const term = new ScrollingTerminal(80, 20)
    const tui = new LocalTui(term, 'm', false)
    try {
      tui.setTmuxMouseEnabled(false)
      const mark = term.captured.length
      longTurn(tui, 2, 30)
      expect(term.captured.slice(mark)).not.toContain('\x1b[?1000h')
      const tail = term.visible()
      press(term as never, '\x1b[<64;10;5M')
      expect(term.visible()).toEqual(tail)
      tui.applyStoredPrefs({ theme: 'dark', colors: false, mouseInteraction: 'tui' })
      expect(term.captured.slice(mark)).toContain('\x1b[?1002h')
      press(term as never, '\x1b[<64;10;5M')
      expect(term.visible()).not.toEqual(tail)
      tui.applyStoredPrefs({ theme: 'dark', colors: false, mouseInteraction: 'native' })
      expect(term.captured).toContain('\x1b[?1006l\x1b[?1002l\x1b[?1000l')
      press(term as never, '\x1b[F')
      expect(term.visible().join('\n')).toContain('answer 1 line 29')
    } finally { tui.dispose() }
  })

  it('keeps expanded tool selection and folding out of native history', async () => {
    const term = new ScrollingTerminal(80, 20)
    const copy = vi.fn(async (_text: string) => {})
    const tui = new LocalTui(term, 'm', true, 'dark', copy)
    try {
      longTurn(tui, 4, 30)
      const history = term.scrollback()
      press(term as never, '\x0f')
      expect(term.visible()).toEqual(expect.arrayContaining([expect.stringContaining('src/c4a.ts')]))
      const row = term.visible().findIndex(line => line.includes('src/c4a.ts'))
      const col = term.visible()[row]!.indexOf('src/c4a.ts')
      press(term as never, `\x1b[<0;${col + 1};${row + 1}M\x1b[<32;${col + 10};${row + 1}M\x1b[<0;${col + 10};${row + 1}m`)
      await flushAsyncPaste()
      expect(copy).toHaveBeenCalledWith('src/c4a.ts')
      press(term as never, '\x0f')
      expect(term.scrollback()).toEqual(history)
      expect(term.visible().join('\n')).toContain('answer 1 line 29')
      expect(term.visible().join('\n')).not.toContain('Latest · End')
    } finally { tui.dispose() }
  })

  it('activates Jump only on a stationary release, preserving wheel navigation', () => {
    const term = new ScrollingTerminal(80, 20)
    const tui = new LocalTui(term, 'm', false)
    try {
      longTurn(tui, 4, 30)
      press(term as never, '\x1b[5~')
      const row = term.visible().findIndex(line => line.includes('Latest · End'))
      const col = term.visible()[row]!.indexOf('Latest')
      press(term as never, `\x1b[<0;${col + 1};${row + 1}M`)
      expect(term.visible().join('\n')).toContain('Latest · End')
      press(term as never, `\x1b[<32;${col + 3};${row + 1}M\x1b[<0;${col + 1};${row + 1}m`)
      expect(term.visible().join('\n')).toContain('Latest · End')
      press(term as never, `\x1b[<0;${col + 1};${row + 1}M\x1b[<0;${col + 1};${row + 1}m`)
      expect(term.visible().join('\n')).not.toContain('Latest · End')
    } finally { tui.dispose() }
  })

  it('copies a mouse selection in the folded view without changing native history or the draft', async () => {
    const term = new ScrollingTerminal(80, 20)
    const copy = vi.fn(async (_text: string) => {})
    const tui = new LocalTui(term, 'm', false, 'dark', copy)
    try {
      longTurn(tui, 2, 30)
      tui.restoreInput({ text: 'keep this draft', images: [] })
      const row = term.visible().findIndex(line => line.includes('answer 1 line 29'))
      const column = term.visible()[row]!.indexOf('answer')
      const history = term.scrollback()
      press(term as never, `\x1b[<0;${column + 1};${row + 1}M`)
      press(term as never, `\x1b[<32;${column + 6};${row + 1}M`)
      expect(term.captured).toContain('\x1b[7m')
      press(term as never, `\x1b[<0;${column + 6};${row + 1}m`)
      await flushAsyncPaste()
      expect(copy).toHaveBeenCalledWith('answer')
      expect(term.scrollback()).toEqual(history)
      expect(term.visible().join('\n')).toContain('keep this draft')
      expect(term.captured).not.toContain('\x1b[?1049h')
    } finally { tui.dispose() }
  })
})
