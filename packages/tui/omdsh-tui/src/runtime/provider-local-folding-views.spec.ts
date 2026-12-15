import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { LocalTui } from './provider-local.ts'
import { ScrollingTerminal, ev, longTurn, press } from '../test-support/provider-local.ts'

describe('LocalTui folds against a scrolling terminal', () => {
  it('targets the turn being read rather than expanding every turn', () => {
    const term = new ScrollingTerminal(90, 30)
    const tui = new LocalTui(term, 'm', false)
    try {
      for (const turn of [1, 2]) {
        tui.event(ev('user/message', { source: { kind: 'user' }, content: [{ type: 'text', text: `question ${turn}` }] }, turn * 10))
        tui.event(ev('turn/start', { turn }, turn * 10 + 1))
        tui.event(ev('tool/call', { turn, step: 1, callId: `read-${turn}`, name: 'read', arguments: '{"path":"file"}' }, turn * 10 + 2))
        tui.event(ev('tool/result', { message: { role: 'tool', toolCallId: `read-${turn}`, content: [{ type: 'text', text: `BODY_TURN_${turn}` }] } }, turn * 10 + 3))
        tui.event(ev('assistant/message', { turn, step: 2, message: { role: 'assistant', content: [{ type: 'text', text: 'Answer paragraph.\n\n'.repeat(15) }] } }, turn * 10 + 4))
        tui.event(ev('turn/end', { turn, reason: { kind: 'completed' } }, turn * 10 + 5))
      }
      const history = term.scrollback()
      press(term, '\x1bo')
      expect(term.visible().join('\n')).toContain('BODY_TURN_2')
      expect(term.visible().join('\n')).not.toContain('BODY_TURN_1')
      press(term, '\x1b[F')
      press(term, '\x1b[5~'.repeat(10))
      press(term, '\x1bo')
      expect(term.visible().join('\n')).toContain('BODY_TURN_1')
      expect(term.visible().join('\n')).not.toContain('BODY_TURN_2')
      press(term, '\x1bo')
      expect(term.visible().join('\n')).not.toContain('BODY_TURN_1')
      expect(term.scrollback()).toEqual(history)
    } finally { tui.dispose() }
  })

  it('opens a long thought from its beginning', () => {
    const term = new ScrollingTerminal(80, 20)
    const tui = new LocalTui(term, 'm', false)
    tui.event(ev('assistant/message', {
      turn: 1, step: 1, message: { role: 'assistant', content: [
        { type: 'reasoning', text: Array.from({ length: 40 }, (_, i) => `Reasoning paragraph ${i}.`).join('\n\n') },
        { type: 'text', text: 'A short answer.' },
      ] },
    }, 1))
    press(term as never, '\x0f\r')
    expect(term.visible().join('\n')).toContain('Reasoning paragraph 0.')
    expect(term.visible().join('\n')).not.toContain('Reasoning paragraph 39.')
    tui.dispose()
  })

  it('enters process browsing during a live turn and returns without changing history', () => {
    // A live turn has no header to open, so the key reads the row under the
    // viewport. Closing it used to leave only the composer's last edge and the
    // footer over a blank screen.
    const term = new ScrollingTerminal(80, 30)
    const tui = new LocalTui(term, 'm', false)
    longTurn(tui, 20, 0, false)
    tui.event(ev('assistant/message', {
      turn: 1, step: 21, message: { role: 'assistant', content: [{ type: 'reasoning', text: 'Still going.' }] },
    }, 900))
    tui.setStatus('running')
    const screen = term.visible()
    const history = term.scrollback()
    expect(screen.join('\n')).not.toMatch(/^[▸▾]/mu)
    expect(screen.join('\n')).toContain('Still going.')
    press(term as never, '\x0f')
    expect(term.visible().join('\n')).toContain('Process ·')
    expect(term.visible().join('\n')).toContain('❯')
    press(term as never, '\x0f')

    expect(term.visible()).toEqual(screen)
    expect(term.scrollback()).toEqual(history)
    tui.dispose()
  })

  it('never freezes a run that is still at work into history', () => {
    // A live run's newest rows scroll and it folds when the turn ends; a row of
    // it frozen mid-turn would sit in history in a shape that never settled.
    const term = new ScrollingTerminal(80, 20)
    const tui = new LocalTui(term, 'm', false)
    longTurn(tui, 30, 30, false)

    expect(term.scrollback().some(row => row.includes('Working'))).toBe(false)
    expect(term.scrollback().some(row => row.includes('Read file ·'))).toBe(false)
    tui.dispose()
  })

  it('commits a finished turn to history once, folded, with its answer once', () => {
    const term = new ScrollingTerminal(80, 20)
    const tui = new LocalTui(term, 'm', false)
    longTurn(tui, 30, 30)
    const all = [...term.scrollback(), ...term.visible()]

    expect(all.filter(row => /^  ▸ Worked for/u.test(row))).toHaveLength(1)
    expect(all.filter(row => row.includes('answer 1 line 7'))).toHaveLength(1)
    expect(all.some(row => row.includes('Read file ·'))).toBe(false)
    tui.dispose()
  })

  it('opens the finished run on ctrl+o, not every call in the session', () => {
    // Following the tail aims past the answer, at the changed-file record; the
    // key fell through to opening every call's full output.
    const term = new ScrollingTerminal(80, 120)
    const tui = new LocalTui(term, 'm', false)
    longTurn(tui, 1, 1)
    longTurn(tui, 3, 2, true, 2)
    tui.event(ev('workspace/changes', { turn: 2 }, 2950))
    press(term as never, '\x0f')
    const screen = term.visible().join('\n')

    expect(screen).not.toMatch(/^▾ Worked for/mu)
    expect(screen).toContain('src/t2c3b.ts')
    // The previous turn remains folded; only this turn's calls read in full.
    expect(screen).not.toMatch(/╭─── [✔✘⟳•]/u)
    expect(screen).not.toContain('src/c1a.ts')
    tui.dispose()
  })

  it('reads the last run in a browsing frame even when it opens at the very end', () => {
    // Opening the newest run from the tail focuses a row that is already at the
    // end, which read as "back at the tail" and put the opened run in the flow;
    // closing it then shrank rows history already held.
    const term = new ScrollingTerminal(80, 24)
    const tui = new LocalTui(term, 'm', false)
    longTurn(tui, 12, 12)
    longTurn(tui, 2, 1, true, 2)
    const screen = term.visible()
    const history = term.scrollback()
    press(term as never, '\x0f')
    // Any later paint — a spinner tick, a status change — must still be a
    // browsing frame, not the flow with the run opened in it.
    tui.setStatus('idle')
    expect(term.visible().join('\n')).toContain('src/t2c2b.ts')
    expect(term.scrollback()).toEqual(history)
    press(term as never, '\x0f')

    expect(term.visible()).toEqual(screen)
    expect(term.scrollback()).toEqual(history)
    tui.dispose()
  })

  it('keeps an opened run open when the whole transcript fits on the screen', () => {
    // With nothing to scroll, the browsing frame sits at the end and read as
    // "back at the tail", which dropped the opening before it was ever seen.
    const term = new ScrollingTerminal(80, 60)
    const tui = new LocalTui(term, 'm', false)
    longTurn(tui, 2, 1)
    press(term as never, '\x0f')

    expect(term.visible().join('\n')).toContain('src/c1a.ts')
    tui.setStatus('idle')
    expect(term.visible().join('\n')).toContain('src/c1a.ts')
    tui.dispose()
  })

  it('leaves the screen and history exactly as they were after an inspection', () => {
    // Opening a run is reading it: it happens in a browsing frame, so closing
    // it has nothing in the flow to undo — no blank screen, nothing repeated.
    const term = new ScrollingTerminal(80, 24)
    const tui = new LocalTui(term, 'm', false)
    longTurn(tui, 12, 12)
    const screen = term.visible()
    const history = term.scrollback()
    press(term as never, '\x0f')
    expect(term.visible().join('\n')).toContain('src/c1a.ts')
    press(term as never, '\x0f')

    expect(term.visible()).toEqual(screen)
    expect(term.scrollback()).toEqual(history)
    tui.dispose()
  })

  it('writes nothing to history a second time when a finished run opens and closes', () => {
    const term = new ScrollingTerminal(80, 20)
    const tui = new LocalTui(term, 'm', false)
    longTurn(tui, 30, 30)
    const settled = term.scrollback()
    press(term as never, '\x0f')
    press(term as never, '\x0f')

    expect(term.scrollback()).toEqual(settled)
    expect(term.visible().join('\n')).toContain('answer 1 line 29')
    expect(term.visible().join('\n')).toContain('🐳')
    tui.dispose()
  })
})
