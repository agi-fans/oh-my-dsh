import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import { LocalTui } from './provider-local.ts'
import { ScrollingTerminal, longTurn, press } from '../test-support/provider-local.ts'

describe('LocalTui folds against a scrolling terminal', () => {
  it('searches and scrolls tree previews, folds branches, and restores the draft on cancel', async () => {
    const term = new ScrollingTerminal(100, 24)
    const tui = new LocalTui(term, 'm', false)
    tui.restoreInput({ text: 'keep this draft', images: [] })
    const request = { title: 'Session Tree', question: '', presentation: 'tree' as const,
      filterable: true, allowCustom: false, initialValue: 'first',
      actions: [{ key: 'Alt+Enter', label: 'continue branch', valuePrefix: 'continue:' }], options: [
        { value: 'root', label: 'Conversation' },
        { value: 'first', parentValue: 'root', label: 'First request', preview: Array.from({ length: 50 }, (_, i) => `preview row ${i}`).join('\n\n') },
        { value: 'last', parentValue: 'first', label: 'Alternative request' },
      ] }
    try {
      const pending = tui.prompt(request)
      const history = term.scrollback()
      // Ctrl+Down scrolls the preview, not the list: after a few steps the first
      // preview line has left the pane while the branch above it has not moved.
      for (let step = 0; step < 6; step += 1) press(term as never, '\x1b[1;5B')
      expect(term.visible().join('\n')).not.toContain('preview row 0')
      expect(term.visible().join('\n')).toContain('Conversation')
      press(term as never, '\x1b[D')
      expect(term.visible().join('\n')).not.toContain('Alternative request')
      press(term as never, '\x1b[C')
      expect(term.visible().join('\n')).toContain('Alternative request')
      press(term as never, 'Alternative')
      expect(term.visible().join('\n')).toContain('Enter select')
      press(term as never, '\x1b')
      await new Promise(resolve => setTimeout(resolve, 40))
      expect(term.visible().join('\n')).toContain('Session Tree')
      press(term as never, '\x03')
      expect(await pending).toBeNull()
      expect(term.visible().join('\n')).toContain('keep this draft')
      expect(term.scrollback()).toEqual(history)
      const continued = tui.prompt(request)
      press(term as never, 'Alternative\x1b\r')
      expect(await continued).toBe('continue:last')
    } finally { tui.dispose() }
  })

  it('shows the configured turn expansion key and opens the turn with it', () => {
    const directory = mkdtempSync(join(tmpdir(), 'omdsh-turn-hint-'))
    const path = join(directory, 'keys.json')
    writeFileSync(path, JSON.stringify({ 'ctrl+o': 'retry', 'alt+d': 'toggle-tools' }))
    const term = new ScrollingTerminal(80, 30)
    const tui = new LocalTui(term, 'm', false, 'dark', async () => {}, { keybindingsPath: path })
    try {
      longTurn(tui, 1, 1)
      expect(term.visible().join('\n')).toContain('Alt+D to expand')
      expect(term.visible().join('\n')).not.toContain('Ctrl+O to expand')
      press(term as never, '\x1bd')
      expect(term.visible().join('\n')).not.toContain('Worked for')
      press(term as never, '\x1bd')
      expect(term.visible().join('\n')).toContain('Alt+D to expand')
    } finally {
      tui.dispose()
      rmSync(directory, { recursive: true, force: true })
    }
  })

  it.each([false, true])('keeps a short folded turn compact after expanding tool details (colors=%s)', colors => {
    const term = new ScrollingTerminal(127, 58)
    const tui = new LocalTui(term, 'm', colors)
    try {
      longTurn(tui, 6, 8)
      // Spare rows sit above the conversation, so a short turn hugs the composer
      // instead of the top of the screen.
      const firstContentAtStart = term.visible().findIndex(row => row.trim() !== '')
      expect(firstContentAtStart).toBeGreaterThanOrEqual(0)
      expect(term.visible().findIndex(row => row.includes('🐳'))).toBe(53)
      const history = term.scrollback()
      press(term as never, '\x0f')
      press(term as never, '\x1bo')
      press(term as never, '\x0f')
      const screen = term.visible()
      const summary = screen.findIndex(row => row.includes('Worked for'))
      const prompt = screen.findIndex(row => row.includes('map the project 1'))
      const firstContent = screen.findIndex(row => row.trim() !== '')
      expect(summary).toBeGreaterThanOrEqual(0)
      expect(prompt).toBeGreaterThanOrEqual(0)
      expect(summary - prompt).toBeLessThanOrEqual(4)
      // The conversation ends at the composer, not at the top of the screen.
      const composerAt = screen.findIndex(row => row.includes('🐳'))
      expect(composerAt).toBeGreaterThan(0)
      expect(screen.slice(firstContent, composerAt).join('\n')).toContain('map the project 1')
      expect(screen.join('\n')).toContain('answer 1 line 7')
      expect(term.scrollback()).toEqual(history)
    } finally { tui.dispose() }
  })

  it('enters browsing from the live tail with the wheel and keeps the prompt at the top', () => {
    const term = new ScrollingTerminal(80, 20)
    const tui = new LocalTui(term, 'm', false)
    try {
      longTurn(tui, 2, 40)
      const history = term.scrollback()
      const before = term.visible()
      press(term as never, '\x1b[<64;10;5M')
      const after = term.visible()
      expect(after).not.toEqual(before)
      expect(after.join('\n')).toContain('Latest · End')
      expect(after[0]).toContain('map the project 1')
      expect(after.slice(1).join('\n')).not.toContain('map the project 1')
      expect(after.join('\n')).toContain('answer 1 line 3')
      for (let step = 0; step < 8; step += 1) {
        press(term as never, '\x1b[<64;10;5M')
        expect(term.visible()[0]).toContain('map the project 1')
        expect(term.visible().slice(1).join('\n')).not.toContain('map the project 1')
      }
      press(term as never, '\x1b[<65;10;5M'.repeat(12))
      expect(term.visible()).toEqual(before)
      expect(term.scrollback()).toEqual(history)
    } finally { tui.dispose() }
  })

  it.each([false, true])('keeps a fitting live transcript stationary when scrolling up (colors=%s)', colors => {
    const term = new ScrollingTerminal(180, 60)
    const tui = new LocalTui(term, 'm', colors)
    try {
      longTurn(tui, 2, 0, false)
      const before = term.visible()
      const history = term.scrollback()
      expect(before.findIndex(row => row.includes('map the project 1'))).toBeGreaterThan(15)
      for (const key of ['\x1b[<64;10;5M', '\x1b[5~', '\x1b[1;2A']) {
        press(term, key)
        expect(term.visible(), `scroll ${JSON.stringify(key)}`).toEqual(before)
        tui.setStatus('running')
        expect(term.visible(), 'next live repaint').toEqual(before)
      }
      expect(term.scrollback()).toEqual(history)
    } finally { tui.dispose() }
  })

  it.each(['end', 'click'] as const)('returns to the latest message with %s without replaying history', action => {
    const term = new ScrollingTerminal(80, 20)
    const tui = new LocalTui(term, 'm', false)
    try {
      longTurn(tui, 30, 30)
      const history = term.scrollback()
      press(term as never, '\x0f')
      expect(term.visible()[0]).toContain('map the project 1')
      const row = term.visible().findIndex(line => line.includes('Latest · End'))
      expect(row).toBeGreaterThan(0)
      if (action === 'end') press(term as never, '\x1b[F')
      else {
        const column = term.visible()[row]!.indexOf('Latest')
        press(term as never, `\x1b[<0;${column + 1};${row + 1}M\x1b[<0;${column + 1};${row + 1}m`)
      }
      expect(term.visible().join('\n')).not.toContain('Latest · End')
      expect(term.visible().join('\n')).toContain('answer 1 line 29')
      expect(term.scrollback()).toEqual(history)
      expect(term.captured).toContain('\x1b[?1000h\x1b[?1002h\x1b[?1006h')
    } finally { tui.dispose() }
  })

  it('pins the current prompt during long output and switches it for a later turn', () => {
    const term = new ScrollingTerminal(80, 20)
    const tui = new LocalTui(term, 'm', false)
    try {
      longTurn(tui, 2, 30)
      expect(term.visible()[0]).toContain('map the project 1')
      longTurn(tui, 2, 30, false, 2)
      expect(term.visible()[0]).toContain('map the project 2')
      expect(term.scrollback().filter(row => row.includes('map the project 1'))).toHaveLength(1)
      press(term as never, '\x1b[5~')
      expect(term.visible().join('\n')).toContain('Latest · End')
      press(term as never, '\x1b[F')
      expect(term.visible()[0]).toContain('map the project 2')
    } finally { tui.dispose() }
  })

  it.each([false, true].flatMap(color => [false, true].map(browsing => ({ color, browsing }))))('does not recommit frozen prompts after a density shrink and later growth (color=$color, browsing=$browsing)', ({ color, browsing }) => {
    const term = new ScrollingTerminal(80, 20)
    const tui = new LocalTui(term, 'm', color)
    try {
      tui.applyStoredPrefs({ theme: 'dark', colors: color, foldDensity: 'verbose' })
      longTurn(tui, 30, 5)
      expect(term.scrollback().filter(row => row.includes('map the project 1'))).toHaveLength(1)
      const frozen = term.scrollback()
      if (browsing) {
        press(term as never, '\x1b[5~')
        expect(term.visible().join('\n')).toContain('Latest · End')
      }
      tui.applyStoredPrefs({ theme: 'dark', colors: color, foldDensity: 'standard' })
      longTurn(tui, 1, 30, true, 2)
      if (browsing) {
        expect(term.scrollback()).toEqual(frozen)
        for (let page = 0; page < 24; page += 1) press(term as never, '\x1b[6~')
      }
      expect(term.scrollback().filter(row => row.includes('map the project 1'))).toHaveLength(1)
      expect(term.visible().join('\n')).toContain('answer 2 line 29')
      longTurn(tui, 1, 30, true, 3)
      expect(term.scrollback().slice(0, frozen.length)).toEqual(frozen)
      expect(term.scrollback().filter(row => row.includes('map the project 1'))).toHaveLength(1)
      expect(term.scrollback().filter(row => row.includes('answer 2 line 29'))).toHaveLength(1)
      expect(term.scrollback().filter(row => row.includes('answer 3 line 7'))).toHaveLength(1)
      expect(term.visible().join('\n')).toContain('answer 3 line 29')
    } finally { tui.dispose() }
  })
})
