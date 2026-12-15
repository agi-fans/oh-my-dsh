import { join } from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import { copyToClipboard } from '../input/clipboard.ts'
import { LocalTui } from './provider-local.ts'
import { stripAnsi } from '../chrome/width.ts'
import { FakeTerminal, ScrollingTerminal, emulatedScreenRows, ev, flushAsyncPaste, longTurn, press } from '../test-support/provider-local.ts'

it.each([
  ['Model and reasoning', '/model'],
  ['Sign in / add API key', '/login'],
  ['Sign out / remove key', '/logout'],
])('keeps the grouped Models action %s connected to %s', async (label, command) => {
  const term = new ScrollingTerminal(110, 24), tui = new LocalTui(term, 'm', false)
  tui.setCommands(['model', 'login', 'logout'].map(name => ({ name, description: name })))
  const pending = tui.readline()
  try {
    press(term, '/settings\r\t')
    const screen = term.visible().join('\n')
    expect(screen).toContain('Model selection')
    expect(screen).toContain('Accounts and API keys')
    expect(screen.indexOf('Model and reasoning')).toBeLessThan(screen.indexOf('Sign in / add API key'))
    expect(screen.indexOf('Sign in / add API key')).toBeLessThan(screen.indexOf('Sign out / remove key'))
    press(term, label + '\r')
    await expect(pending).resolves.toBe(command)
  } finally { await tui.dispose(); await pending }
})

it('returns to /settings with refreshed action values after opening a sub-command dialog', async () => {
  const term = new FakeTerminal(), tui = new LocalTui(term, 'old-model', false)
  try {
    tui.setCommands([{ name: 'model', description: 'Select model' }])
    const pending = tui.readline()
    press(term, '/settings\r')
    press(term, 'Model and reasoning') // Find the current-model action across sections
    expect(emulatedScreenRows(term.captured).map(stripAnsi).join('\n')).toContain('Model and reasoning')
    expect(emulatedScreenRows(term.captured).map(stripAnsi).join('\n')).toContain('old-model')
    // Press Enter on the first row (Model and reasoning) to dispatch /model
    press(term, '\r')
    await expect(pending).resolves.toBe('/model')
    // Simulate /model opening a prompt, updating the model, and settling
    const modelPrompt = tui.prompt({
      title: 'Model',
      question: 'Select model',
      options: [{ label: 'new-model', value: 'new-model' }],
      allowCustom: false,
      notify: false,
    })
    tui.setModel('new-model', 'high')
    press(term, '\r')
    await expect(modelPrompt).resolves.toBe('new-model')
    const screen = emulatedScreenRows(term.captured).map(stripAnsi).join('\n')
    expect(screen).toContain('Settings')
    expect(screen).toContain('new-model · high')
  } finally {
    await tui.dispose()
  }
})

describe('keyboard protocol ownership', () => {
  const count = (text: string, sequence: string): number => text.split(sequence).length - 1

  it('pushes the Kitty protocol once after a flags report and pops it once on exit', async () => {
    const term = new FakeTerminal()
    const tui = new LocalTui(term, 'm', false)
    // The query only asks; nothing is pushed before the terminal answers.
    expect(term.captured).toContain('\x1b[?u')
    expect(term.captured).toContain('\x1b[?2031$p\x1b[?2027$p\x1b[c')
    expect(term.captured).not.toMatch(/\x1b\[>\d*u/u)
    press(term, '\x1b[?0u\x1b[?62;22c')
    // A late or repeated report never pushes a second entry.
    press(term, '\x1b[?1u')
    expect(count(term.captured, '\x1b[>1u')).toBe(1)
    await tui.dispose()
    expect(count(term.captured, '\x1b[<u')).toBe(1)
  })

  it('leaves a terminal without the protocol on its legacy encoding', async () => {
    const term = new FakeTerminal()
    const tui = new LocalTui(term, 'm', false)
    press(term, '\x1b[?62;22c')
    await tui.dispose()
    expect(term.captured).not.toMatch(/\x1b\[>\d*u|\x1b\[<u|\x1b\[>4;\dm/u)
  })
})

describe('startup probe gating', () => {
  it('holds the first frame until the probe answers, then paints', async () => {
    const term = new FakeTerminal()
    const tui = new LocalTui(term, 'm', false, 'dark', copyToClipboard, { deferInitialRender: true })
    try {
      tui.replaceSession([ev('user/message', { source: { kind: 'user' }, content: [{ type: 'text', text: 'initial session' }] }, 1)], undefined, 'idle', 'initial')
      expect(term.captured).not.toContain('initial session')
      press(term, '\x1b[?62;22c')
      expect(term.captured).toContain('initial session')
    } finally { await tui.dispose() }
  })

  it('paints after the probe timeout when the terminal never answers', async () => {
    const term = new FakeTerminal()
    const tui = new LocalTui(term, 'm', false, 'dark', copyToClipboard, { deferInitialRender: true })
    try {
      tui.replaceSession([ev('user/message', { source: { kind: 'user' }, content: [{ type: 'text', text: 'initial session' }] }, 1)], undefined, 'idle', 'initial')
      expect(term.captured).not.toContain('initial session')
      await vi.waitFor(() => { expect(term.captured).toContain('initial session') }, { timeout: 2_000 })
    } finally { await tui.dispose() }
  })
})

describe('choice list pointer interaction', () => {
  function clickText(term: ScrollingTerminal, text: string) {
    const row = term.visible().findIndex(line => line.includes(text))
    expect(row).toBeGreaterThanOrEqual(0)
    const column = term.visible()[row]!.indexOf(text) + 1
    press(term, `\x1b[<0;${column};${row + 1}M\x1b[<0;${column};${row + 1}m`)
  }

  it.each([[40, false], [80, false], [40, true], [80, true]] as const)('selects rows and activates buttons at %s columns (colors=%s)', async (width, colors) => {
    const term = new ScrollingTerminal(width, 30), tui = new LocalTui(term, 'm', colors)
    try {
      press(term, 'my draft')
      const before = term.visible(), history = term.scrollback()
      const pending = tui.prompt({ title: 'Models', question: 'Choose a model', filterable: true, allowCustom: false,
        options: [{ label: 'Alpha', value: 'a' }, { label: 'Beta', value: 'b' }],
        actions: [{ key: 'alt+f', label: 'Favorite/unfavorite', valuePrefix: 'favorite:' }] })
      clickText(term, 'Beta')
      expect(term.visible().join('\n')).toContain('Models')
      clickText(term, 'alt+f')
      expect(await pending).toBe('favorite:b')
      expect(term.visible()).toEqual(before)
      expect(term.scrollback()).toEqual(history)
    } finally { tui.dispose() }
  })

  it.each([false, true])('keeps preview padding and click targets aligned after reflow (colors=%s)', async colors => {
    const term = new ScrollingTerminal(80, 40), tui = new LocalTui(term, 'm', colors)
    try {
      const pending = tui.prompt({ title: 'Tools', question: 'A long question that wraps on a narrow terminal.',
        detail: 'First detail line\nSecond detail line', filterable: true, allowCustom: false,
        options: [{ label: 'Alpha', value: 'a', preview: 'x'.repeat(180) }, { label: 'Beta', value: 'b', preview: 'y'.repeat(180) }] })
      term.resize(40)
      const rows = term.visible().filter(line => line.includes('xxx'))
      expect(rows).toHaveLength(3)
      expect(rows.every(line => line.startsWith('│   '))).toBe(true)
      clickText(term, 'Beta')
      expect(term.visible().filter(line => line.includes('yyy'))).toHaveLength(3)
      clickText(term, 'Enter select')
      expect(await pending).toBe('b')
    } finally { tui.dispose() }
  })

  it('cancels a button gesture after dragging over another action', async () => {
    const term = new ScrollingTerminal(80, 28), tui = new LocalTui(term, 'm', false)
    try {
      const pending = tui.prompt({ title: 'Actions', question: '', allowCustom: false,
        options: [{ label: 'Alpha', value: 'a' }],
        actions: [{ key: 'alt+f', label: 'Favorite', valuePrefix: 'favorite:' }] })
      const row = term.visible().findIndex(line => line.includes('[ Enter select ]'))
      const primary = term.visible()[row]!.indexOf('Enter select') + 1
      const secondary = term.visible()[row]!.indexOf('alt+f') + 1
      press(term, `\x1b[<0;${primary};${row + 1}M\x1b[<32;${secondary};${row + 1}M\x1b[<32;${primary};${row + 1}M\x1b[<0;${primary};${row + 1}m`)
      expect(term.visible().join('\n')).toContain('[ Enter select ]')
      clickText(term, 'alt+f')
      expect(await pending).toBe('favorite:a')
    } finally { tui.dispose() }
  })

  it('keeps letters available for filtering and clamps wheel navigation', async () => {
    const term = new ScrollingTerminal(80, 28), tui = new LocalTui(term, 'm', false)
    try {
      const pending = tui.prompt({ title: 'Library', question: '', filterable: true, allowCustom: false,
        options: [{ label: 'react project', value: 'react' }, { label: 'python project', value: 'python' }],
        actions: [{ key: 'alt+r', label: 'rename', valuePrefix: 'rename:' }, { key: 'alt+p', label: 'pin', valuePrefix: 'pin:' }] })
      press(term, 'r')
      expect(term.visible().join('\n')).toContain('react project')
      press(term, '\x1b')
      press(term, '\x1b[<65;10;8M\x1b[<65;10;8M')
      clickText(term, 'Enter select')
      expect(await pending).toBe('python')
    } finally { tui.dispose() }
  })

  it('keeps drag selection copyable and never submits a disabled or armed choice', async () => {
    const term = new ScrollingTerminal(80, 28), copy = vi.fn(async (_text: string) => {})
    const tui = new LocalTui(term, 'm', false, 'dark', copy)
    try {
      const pending = tui.prompt({ title: 'Approval', question: 'Continue?', allowCustom: false, armMs: 60_000,
        options: [{ label: 'Disabled', value: 'disabled', disabled: true }, { label: 'Confirm', value: 'confirm' }] })
      clickText(term, 'Confirm')
      clickText(term, 'Enter select')
      expect(term.visible().join('\n')).toContain('Approval')
      const row = term.visible().findIndex(line => line.includes('Confirm'))
      const column = term.visible()[row]!.indexOf('Confirm') + 1
      press(term, `\x1b[<0;${column};${row + 1}M\x1b[<32;${column + 6};${row + 1}M\x1b[<0;${column + 6};${row + 1}m`)
      press(term, `\x1b[<2;${column};${row + 1}M`)
      await flushAsyncPaste()
      expect(copy).toHaveBeenCalledWith('Confirm')
      press(term, '\x03')
      expect(await pending).toBeNull()
      const disabled = tui.prompt({ title: 'Disabled row', question: '', allowCustom: false, options: [{ label: 'Unavailable', disabled: true }] })
      clickText(term, 'Unavailable')
      clickText(term, 'Enter select')
      expect(term.visible().join('\n')).toContain('Disabled row')
      press(term, '\x03')
      expect(await disabled).toBeNull()
    } finally { tui.dispose() }
  })
})

describe('context overview interaction', () => {
  const snapshot = {
    sessionId: 'session-context', model: 'deepseek/model', agent: 'Standard', workflow: 'Default',
    turns: 12, steps: 38, inputTokens: 280_000, outputTokens: 18_000, followUp: 0, steering: 0,
    pressure: { contextWindow: 128_000, projectedTokens: 64_000 },
  }

  it.each([false, true])('opens directly, handles mouse actions and restores the draft and history (colors=%s)', async colors => {
    const term = new ScrollingTerminal(80, 30), tui = new LocalTui(term, 'm', colors)
    try {
      longTurn(tui, 1, 50)
      press(term, '\x1b[5~')
      press(term, 'keep this draft')
      const before = term.visible(), history = term.scrollback()
      const pending = tui.openContext({ read: () => snapshot, canCompact: true, signal: new AbortController().signal, onSuperseded: vi.fn() })
      expect(term.visible().join('\n')).toContain('50.0%')
      expect(term.visible().join('\n')).toContain('12 turns')
      const row = term.visible().findIndex(line => line.includes('[ Copy session ID ]'))
      const column = term.visible()[row]!.indexOf('Copy session ID') + 2
      press(term, `\x1b[<0;${column};${row + 1}M\x1b[<0;${column};${row + 1}m`)
      expect(await pending).toBe('copy')
      expect(term.visible()).toEqual(before)
      expect(term.scrollback()).toEqual(history)
    } finally { tui.dispose() }
  })

  it('scrolls a short panel, searches the rendered rows, and activates actions with the keyboard', async () => {
    const term = new ScrollingTerminal(40, 20), tui = new LocalTui(term, 'm', false)
    try {
      const pending = tui.openContext({ read: () => snapshot, canCompact: false, signal: new AbortController().signal, onSuperseded: vi.fn() })
      const before = term.visible()
      press(term, '\x1b[<65;10;8M')
      expect(term.visible()).not.toEqual(before)
      press(term, '/')
      press(term, '12 turns\r')
      expect(term.visible().join('\n')).toContain('12 turns')
      press(term, '\t\r')
      expect(await pending).toBe('copy')
    } finally { tui.dispose() }
  })

  it('activates a clicked action while the search field is open', async () => {
    const term = new ScrollingTerminal(80, 24), tui = new LocalTui(term, 'm', false)
    try {
      const pending = tui.openContext({ read: () => snapshot, canCompact: true, signal: new AbortController().signal, onSuperseded: vi.fn() })
      press(term, '/')
      press(term, 'turns')
      const row = term.visible().findIndex(line => line.includes('[ Details ]'))
      const column = term.visible()[row]!.indexOf('Details') + 2
      press(term, `\x1b[<0;${column};${row + 1}M\x1b[<0;${column};${row + 1}m`)
      expect(await pending).toBe('details')
    } finally { tui.dispose() }
  })

  it('refreshes projections and releases the panel when an approval arrives', async () => {
    const term = new ScrollingTerminal(80, 30), tui = new LocalTui(term, 'm', false)
    try {
      let current = snapshot
      const superseded = vi.fn()
      const pending = tui.openContext({ read: () => current, canCompact: true, signal: new AbortController().signal, onSuperseded: superseded })
      current = { ...snapshot, pressure: { contextWindow: 128_000, projectedTokens: 96_000 } }
      await vi.waitFor(() => { expect(term.visible().join('\n')).toContain('75.0%') })
      const approval = tui.prompt({ title: 'Approve', question: 'Continue?', options: [{ label: 'Yes' }], allowCustom: false })
      expect(await pending).toBeNull()
      expect(superseded).toHaveBeenCalledTimes(1)
      press(term, '\x03')
      await approval
    } finally { tui.dispose() }
  })
})

describe('text reader pointer interaction', () => {
  const wheelDown = '\x1b[<65;10;5M'
  const wheelUp = '\x1b[<64;10;5M'
  const body = Array.from({ length: 100 }, (_, index) => `ROW_${String(index).padStart(3, '0')}`).join('\n')

  const markdown = body.split('\n').map(line => '- ' + line).join('\n')

  it('activates the visible Back button in a full-screen reader', async () => {
    const term = new ScrollingTerminal(80, 24), tui = new LocalTui(term, 'm', false)
    try {
      const pending = tui.prompt({ title: 'Reader', question: '', presentation: 'document', detail: markdown, notify: false,
        allowCustom: false, options: [{ label: 'Back', value: 'close' }] })
      const row = term.visible().findIndex(line => line.includes('[ Back ]'))
      const column = term.visible()[row]!.indexOf('Back') + 2
      press(term, `\x1b[<0;${column};${row + 1}M\x1b[<0;${column};${row + 1}m`)
      expect(await pending).toBe('close')
    } finally { tui.dispose() }
  })

  it.each([
    ['document', false, false], ['document', false, true],
    ['document', true, false], ['document', true, true],
    ['plan-review', false, false], ['plan-review', false, true],
  ] as const)('scrolls %s (source=%s, colors=%s) and restores the conversation', async (presentation, source, colors) => {
    const term = new ScrollingTerminal(80, 24)
    const tui = new LocalTui(term, 'm', colors, 'dark', copyToClipboard, { wheelAcceleration: false })
    try {
      tui.applyStoredPrefs({ mouseInteraction: 'tui' })
      longTurn(tui, 1, 50)
      press(term, '\x1b[5~')
      press(term, 'keep draft')
      const before = term.visible(), history = term.scrollback()
      const position = vi.fn()
      const pending = tui.prompt({ title: 'Reader', question: '', presentation, notify: false, allowCustom: false,
        ...(source ? { documentSource: { text: body } } : { detail: markdown }),
        options: [{ label: 'Close' }], onDocumentPosition: position })
      expect(term.visible().join('\n')).toContain('ROW_000')
      press(term, wheelDown)
      const firstScroll = term.visible()
      press(term, wheelDown)
      press(term, wheelUp)
      expect(term.visible().join('\n')).not.toContain('ROW_000')
      expect(term.visible()).toEqual(firstScroll)
      press(term, '\x03')
      await pending
      if (presentation === 'document') expect(position).toHaveBeenCalledWith(expect.objectContaining({ row: 3 }))
      expect(term.visible()).toEqual(before)
      expect(term.scrollback()).toEqual(history)
    } finally { tui.dispose() }
  })

  it('bounds scrolling and pauses a live source until End resumes following', async () => {
    const term = new ScrollingTerminal(80, 24), tui = new LocalTui(term, 'm', false)
    try {
      tui.applyStoredPrefs({ mouseInteraction: 'tui' })
      const position = vi.fn()
      const pending = tui.prompt({ title: 'Log', question: '', presentation: 'document', notify: false,
        documentSource: { text: body }, documentTail: true, onDocumentPosition: position, options: [{ label: 'Close' }] })
      expect(term.visible().join('\n')).toContain('Following')
      press(term, wheelUp)
      expect(term.visible().join('\n')).toContain('Paused')
      for (let at = 0; at < 150; at++) press(term, wheelUp)
      expect(term.visible().join('\n')).toContain('ROW_000')
      const top = term.visible()
      press(term, wheelUp)
      expect(term.visible()).toEqual(top)
      for (let at = 0; at < 150; at++) press(term, wheelDown)
      expect(term.visible().join('\n')).toContain('ROW_099')
      expect(term.visible().join('\n')).toContain('Paused')
      press(term, '\x1b[F')
      expect(term.visible().join('\n')).toContain('Following')
      press(term, '\x03')
      await pending
      expect(position).toHaveBeenCalledWith(expect.objectContaining({ following: true }))
    } finally { tui.dispose() }
  })

  it.each([false, true])('retains drag selection and right-click copy (copyOnSelect=%s)', async copyOnSelect => {
    const term = new ScrollingTerminal(80, 24), copy = vi.fn(async (_text: string) => {})
    const tui = new LocalTui(term, 'm', false, 'dark', copy)
    try {
      tui.applyStoredPrefs({ mouseInteraction: 'tui', copyOnSelect })
      const pending = tui.prompt({ title: 'Reader', question: '', presentation: 'document', detail: markdown, notify: false, options: [{ label: 'Close' }] })
      const row = term.visible().findIndex(line => line.includes('ROW_001'))
      const column = term.visible()[row]!.indexOf('ROW_001')
      press(term, `\x1b[<0;${column + 1};${row + 1}M\x1b[<32;${column + 7};${row + 1}M\x1b[<0;${column + 7};${row + 1}m`)
      await flushAsyncPaste()
      expect(copy).toHaveBeenCalledTimes(copyOnSelect ? 1 : 0)
      if (copyOnSelect) expect(term.visible().join('\n')).toContain('Copied selection')
      press(term, `\x1b[<2;${column + 1};${row + 1}M`)
      await flushAsyncPaste()
      expect(copy).toHaveBeenLastCalledWith('ROW_001')
      expect(term.visible().join('\n')).toContain('Copied selection')
      press(term, wheelDown)
      const calls = copy.mock.calls.length
      press(term, `\x1b[<0;${column + 7};${row + 1}m`)
      await flushAsyncPaste()
      expect(copy).toHaveBeenCalledTimes(calls)
      press(term, '\x03')
      await pending
    } finally { tui.dispose() }
  })

  it('keeps the search query while scrolling and remembers the resulting position', async () => {
    const term = new ScrollingTerminal(80, 24), tui = new LocalTui(term, 'm', false)
    try {
      const position = vi.fn()
      const pending = tui.prompt({ title: 'Reader', question: '', presentation: 'document', detail: markdown, notify: false,
        options: [{ label: 'Close' }], onDocumentPosition: position })
      press(term, '/')
      press(term, 'ROW_060')
      press(term, '\r')
      press(term, wheelDown)
      expect(term.visible().join('\n')).toContain('“ROW_060”')
      press(term, '\x03')
      await pending
      expect(position.mock.calls[0]?.[0]).toMatchObject({ query: 'ROW_060' })
      expect(position.mock.calls[0]?.[0].row).toBeGreaterThan(59)
    } finally { tui.dispose() }
  })

  it('leaves native mouse mode alone and releases capture for a choice prompt', async () => {
    const term = new ScrollingTerminal(80, 24), tui = new LocalTui(term, 'm', false)
    try {
      tui.applyStoredPrefs({ mouseInteraction: 'native' })
      const abort = new AbortController()
      const pending = tui.prompt({ title: 'Reader', question: '', presentation: 'document', detail: markdown, signal: abort.signal,
        notify: false, options: [{ label: 'Close' }] })
      const before = term.visible()
      press(term, wheelDown)
      expect(term.visible()).toEqual(before)
      tui.applyStoredPrefs({ mouseInteraction: 'tui' })
      press(term, wheelDown)
      expect(term.visible()).not.toEqual(before)
      abort.abort()
      await pending
      const choice = tui.prompt({ title: 'Choose', question: '', options: [{ label: 'One' }], notify: false })
      const card = term.visible()
      press(term, wheelDown)
      expect(term.visible()).toEqual(card)
      press(term, '\x03')
      await choice
    } finally { tui.dispose() }
  })
})
