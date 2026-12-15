import { createPromptBrowser } from './prompt-browser.ts'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import { AttachmentId } from '@deepseek-ai/dsh-attachment'
import { LocalTui } from './provider-local.ts'
import { stripAnsi } from '../chrome/width.ts'
import { FakeTerminal, ScrollingTerminal, emulatedScreenRows, ev, flushAsyncPaste, press } from '../test-support/provider-local.ts'

describe('current tool actions and selected quotes', () => {
  const pointer = (term: ScrollingTerminal, row: number, column: number, action: 'press' | 'release' | 'drag', shift = false) =>
    press(term, `\x1b[<${(action === 'drag' ? 32 : 0) + (shift ? 4 : 0)};${column + 1};${row + 1}${action === 'release' ? 'm' : 'M'}`)
  const clickLabel = (term: ScrollingTerminal, label: string) => {
    const row = term.visible().findIndex(line => line.includes(label))
    expect(row).toBeGreaterThanOrEqual(0)
    const col = term.visible()[row]!.indexOf(label)
    pointer(term, row, col, 'press'); pointer(term, row, col, 'release')
  }

  it.each([false, true])('opens the selected tool by mouse and shows copy feedback over navigation (colors=%s)', async colors => {
    const term = new ScrollingTerminal(120, 40), copy = vi.fn(async () => {})
    const tui = new LocalTui(term, 'm', colors, 'dark', copy)
    const prompt = vi.spyOn(tui, 'prompt')
    try {
      twoTools(tui)
      tui.restoreInput({ text: 'keep draft', images: [] })
      press(term, '\x0f\x1b[A')
      const history = term.scrollback()
      clickLabel(term, '[···]')
      expect(prompt.mock.calls[0]?.[0].question).toBe('command-0')
      press(term, '\r')
      await vi.waitFor(() => expect(term.visible().join('\n')).toContain('Copied command'))
      expect(copy).toHaveBeenCalledWith('command-0')
      expect(term.visible().join('\n')).toContain('keep draft')
      expect(term.scrollback()).toEqual(history)
    } finally { tui.dispose() }
  })

  it.each(['drag', 'shift', 'resize', 'native'] as const)('does not activate a menu after %s', async mode => {
    const term = new ScrollingTerminal(120, 40), tui = new LocalTui(term, 'm', false)
    const prompt = vi.spyOn(tui, 'prompt')
    try {
      twoTools(tui); press(term, '\x0f')
      const row = term.visible().findIndex(line => line.includes('[···]'))
      const column = term.visible()[row]!.indexOf('[···]')
      if (mode === 'native') tui.applyStoredPrefs({ mouseInteraction: 'native' })
      pointer(term, row, column, 'press', mode === 'shift')
      if (mode === 'drag') { pointer(term, row - 1, column, 'drag'); pointer(term, row, column, 'drag') }
      if (mode === 'resize') term.resize(100)
      pointer(term, row, column, 'release', mode === 'shift')
      await flushAsyncPaste()
      expect(prompt).not.toHaveBeenCalled()
    } finally { tui.dispose() }
  })

  it.each(['confirmed', 'requested', 'failure'] as const)('shows automatic selection copy feedback (%s) and retains Quote', async delivery => {
    const term = new ScrollingTerminal(120, 32), copy = vi.fn(async () => {
      if (delivery === 'failure') throw new Error('unavailable')
      return delivery
    })
    const tui = new LocalTui(term, 'm', false, 'dark', copy)
    try {
      twoTools(tui)
      tui.event(ev('assistant/message', { turn: 1, step: 3, message: { role: 'assistant', content: [{ type: 'text', text: 'SELECT_THIS' }] } }, 9))
      tui.restoreInput({ text: 'keep draft', images: [] })
      const row = term.visible().findIndex(line => line.includes('SELECT_THIS'))
      const col = term.visible()[row]!.indexOf('SELECT_THIS')
      const history = term.scrollback()
      pointer(term, row, col, 'press'); pointer(term, row, col + 11, 'drag'); pointer(term, row, col + 11, 'release')
      await flushAsyncPaste()
      expect(copy).toHaveBeenCalledWith('SELECT_THIS')
      const text = term.visible().join('\n')
      expect(text).toContain(delivery === 'failure' ? 'Copy failed' : delivery === 'requested' ? 'Selection sent to terminal clipboard' : 'Copied selection')
      expect(text).toContain('[Copy]')
      expect(text).toContain('[Quote]')
      expect(term.scrollback()).toEqual(history)
      clickLabel(term, '[Quote]')
      expect(term.visible().join('\n')).toContain('Quoted in composer')
      expect(term.visible().join('\n')).toContain('keep draft')
    } finally { tui.dispose() }
  })

  it.each(['escape', 'session'] as const)('drops delayed selection feedback after %s', async ending => {
    let complete!: () => void
    const pending = new Promise<void>(resolve => { complete = resolve })
    const term = new ScrollingTerminal(120, 32), copy = vi.fn(async () => { await pending })
    const tui = new LocalTui(term, 'm', false, 'dark', copy)
    try {
      twoTools(tui)
      tui.event(ev('assistant/message', { turn: 1, step: 3, message: { role: 'assistant', content: [{ type: 'text', text: 'SELECT_THIS' }] } }, 9))
      const row = term.visible().findIndex(line => line.includes('SELECT_THIS'))
      const col = term.visible()[row]!.indexOf('SELECT_THIS')
      pointer(term, row, col, 'press'); pointer(term, row, col + 11, 'drag'); pointer(term, row, col + 11, 'release')
      await flushAsyncPaste()
      expect(copy).toHaveBeenCalledWith('SELECT_THIS')
      if (ending === 'session') tui.replaceSession([])
      else press(term, '\x1b[27u')
      complete()
      await flushAsyncPaste()
      expect(term.visible().join('\n')).not.toContain('Copied selection')
    } finally { complete(); tui.dispose() }
  })

  it.each(['copy', 'quote', 'failure'] as const)('uses the selection %s button without losing the draft', async action => {
    const term = new ScrollingTerminal(120, 32), copy = vi.fn(async () => { if (action === 'failure') throw new Error('unavailable') })
    const tui = new LocalTui(term, 'm', false, 'dark', copy)
    try {
      twoTools(tui); tui.applyStoredPrefs({ copyOnSelect: false })
      tui.event(ev('assistant/message', { turn: 1, step: 3, message: { role: 'assistant', content: [{ type: 'text', text: 'SELECT_THIS' }] } }, 9))
      tui.restoreInput({ text: 'keep draft', images: [] })
      const row = term.visible().findIndex(line => line.includes('SELECT_THIS'))
      const col = term.visible()[row]!.indexOf('SELECT_THIS')
      pointer(term, row, col, 'press'); pointer(term, row, col + 11, 'drag'); pointer(term, row, col + 11, 'release')
      const history = term.scrollback()
      clickLabel(term, action === 'quote' ? '[Quote]' : '[Copy]')
      await flushAsyncPaste()
      expect(term.scrollback()).toEqual(history)
      expect(term.visible().join('\n')).toContain('keep draft')
      if (action === 'quote') {
        expect(term.visible().join('\n')).toContain('Quoted in composer')
        press(term, '\x1bc'); await flushAsyncPaste()
        expect(copy).toHaveBeenCalledWith('keep draft\n\n> SELECT_THIS\n\n')
      } else {
        expect(copy).toHaveBeenCalledWith('SELECT_THIS')
        expect(term.visible().join('\n')).toContain(action === 'failure' ? 'Copy failed' : 'Copied selection')
      }
    } finally { tui.dispose() }
  })

  it.each(['copy', 'quote', 'readonly'] as const)('offers retained Read source for %s', async action => {
    const term = new ScrollingTerminal(120, 40), copy = vi.fn(async () => {})
    const tui = new LocalTui(term, 'm', false, 'dark', copy)
    const prompt = vi.spyOn(tui, 'prompt')
    const text = '  const value = "中文🐳";\n\t// ' + 'long'.repeat(100)
    try {
      tui.event(ev('tool/call', { callId: 'source', turn: 1, step: 1, name: 'read', arguments: '{}' }, 1))
      tui.event(ev('tool/result', { message: { role: 'tool', toolCallId: 'source', content: [{ type: 'text', text: 'decorated result' }] } }, 2),
        { result: { card: 'read', path: 'missing.ts', offset: 99, totalLines: 100, lines: text.split('\n').map((text, i) => ({ number: i + 99, text })) } })
      tui.restoreInput({ text: 'keep draft', images: [] })
      if (action === 'readonly') tui.setInspectedSubagent({ id: 'child', label: 'Read only', phase: 'running', writable: false })
      press(term, '\x0f\x1ba')
      const options = prompt.mock.calls[0]![0].options!
      expect(options.find(option => option.value === 'source-copy')?.description).toBe('missing.ts:99–100')
      if (action === 'readonly') {
        expect(options.some(option => option.value === 'source-quote')).toBe(false)
        return
      }
      const index = options.findIndex(option => option.value === 'source-' + action)
      expect(index).toBeGreaterThanOrEqual(0)
      press(term, '\x1b[B'.repeat(index) + '\r'); await flushAsyncPaste()
      if (action === 'copy') expect(copy).toHaveBeenCalledWith(text)
      else {
        press(term, '\x1bc'); await flushAsyncPaste()
        expect(copy).toHaveBeenCalledWith('keep draft\n\nmissing.ts:99–100\n\n```ts\n' + text + '\n```\n\n')
      }
    } finally { tui.dispose() }
  })

  function twoTools(tui: LocalTui) {
    tui.event(ev('turn/start', { turn: 1 }, 1))
    for (const [index, name] of ['pwsh', 'bash'].entries()) {
      tui.event(ev('tool/call', { turn: 1, step: index + 1, callId: `action-${index}`, name, arguments: JSON.stringify({ command: `command-${index}` }) }, 2 + index * 2))
      tui.event(ev('tool/result', { message: { role: 'tool', toolCallId: `action-${index}`, content: [{ type: 'text', text: `result-${index}` }] } }, 3 + index * 2))
    }
    tui.event(ev('turn/end', { turn: 1, reason: { kind: 'completed' } }, 6))
  }

  it.each([false, true])('copies the selected older tool and restores draft and reading position (colors=%s)', async colors => {
    const term = new ScrollingTerminal(120, 40), copy = vi.fn(async () => {})
    const tui = new LocalTui(term, 'm', colors, 'dark', copy)
    const prompt = vi.spyOn(tui, 'prompt')
    try {
      twoTools(tui)
      tui.restoreInput({ text: 'keep draft', images: [] })
      press(term, '\x0f\x1b[A')
      const before = term.visible()
      const history = term.scrollback()
      press(term, '\x1ba')
      expect(prompt.mock.calls[0]?.[0].options?.[0]).toMatchObject({ label: 'Copy command', description: 'command-0' })
      press(term, '\r')
      await vi.waitFor(() => expect(copy).toHaveBeenCalledWith('command-0'))
      expect(term.visible().filter(row => row.includes('command-'))).toEqual(before.filter(row => row.includes('command-')))
      expect(term.visible().join('\n')).toContain('keep draft')
      expect(term.scrollback()).toEqual(history)
      press(term, '\x1ba\x1b[B\r')
      await vi.waitFor(() => expect(copy).toHaveBeenCalledWith('result-0'))
    } finally { tui.dispose() }
  })

  it.each(['approval', 'session', 'subagent'] as const)('cancels tool actions when %s takes over', async takeover => {
    const term = new ScrollingTerminal(100, 32), copy = vi.fn(async () => {})
    const tui = new LocalTui(term, 'm', false, 'dark', copy)
    try {
      twoTools(tui)
      press(term, '\x0f\x1ba')
      if (takeover === 'approval') {
        const pending = tui.prompt({ title: 'Approval required', question: 'Allow?', options: [{ label: 'Allow once' }] })
        await flushAsyncPaste()
        press(term, '\r')
        expect(await pending).toBe('Allow once')
      } else if (takeover === 'subagent') tui.setInspectedSubagent({ id: 'child', label: 'Child', phase: 'running', writable: true })
      else tui.setSession({ id: 'replacement', recent: [] })
      await flushAsyncPaste()
      expect(copy).not.toHaveBeenCalled()
      expect(term.visible().join('\n')).not.toContain('Tool actions')
    } finally { tui.dispose() }
  })

  it.each([false, true])('quotes Unicode selection into the draft without submitting or losing attachments (copyOnSelect=%s)', async copyOnSelect => {
    const term = new ScrollingTerminal(120, 32), copy = vi.fn(async () => {})
    const tui = new LocalTui(term, 'm', false, 'dark', copy)
    try {
      tui.applyStoredPrefs({ theme: 'dark', colors: false, copyOnSelect })
      twoTools(tui)
      tui.event(ev('assistant/message', { turn: 1, step: 1, message: { role: 'assistant', content: [{ type: 'text', text: '引用 中文🐳e\u0301 text' }] } }, 1))
      const files = [{ attachmentId: AttachmentId('quote-file'), name: 'a.txt', bytes: 1 }]
      tui.restoreInput({ text: 'keep draft', images: [], files })
      const submitted = vi.fn()
      const input = tui.readInput(); void input.then(submitted)
      const row = term.visible().findIndex(line => line.includes('引用'))
      const column = term.visible()[row]!.indexOf('引用')
      press(term, `\x1b[<0;${column + 1};${row + 1}M\x1b[<32;${column + 20};${row + 1}M\x1b[<0;${column + 20};${row + 1}m`)
      await flushAsyncPaste()
      press(term, '\x1by')
      await flushAsyncPaste()
      expect(submitted).not.toHaveBeenCalled()
      expect(copy).toHaveBeenCalledTimes(copyOnSelect ? 1 : 0)
      press(term, '\r')
      expect(await input).toMatchObject({ text: 'keep draft \n\n> 引用 中文🐳e\u0301 text', files })
    } finally { tui.dispose() }
  })

  it.each(['quote', 'undo', 'readonly', 'resized'] as const)('preserves a folded draft with multiline selection (%s)', async mode => {
    const term = new ScrollingTerminal(120, 40), copy = vi.fn(async (_text: string) => {})
    const tui = new LocalTui(term, 'm', false, 'dark', copy)
    try {
      twoTools(tui)
      tui.event(ev('assistant/message', { turn: 1, step: 3, message: { role: 'assistant', content: [{ type: 'text', text: 'first selected line\n\nsecond selected line' }] } }, 9))
      tui.setSession({ id: 'quote-parent', recent: [] })
      const draft = 'existing pasted text\n'.repeat(15).trimEnd()
      press(term, '\x1b[200~' + draft + '\x1b[201~')
      await flushAsyncPaste()
      if (mode === 'readonly') tui.setInspectedSubagent({ id: 'child', label: 'Read only', phase: 'running', writable: false })
      const start = term.visible().findIndex(line => line.includes('first selected'))
      const end = term.visible().findIndex(line => line.includes('second selected'))
      expect(end).toBeGreaterThan(start)
      const column = term.visible()[start]!.indexOf('first')
      press(term, `\x1b[<0;${column + 1};${start + 1}M\x1b[<32;${column + 20};${end + 1}M\x1b[<0;${column + 20};${end + 1}m`)
      if (mode === 'resized') term.resize(100)
      press(term, '\x1by')
      if (mode === 'undo') press(term, '\x1f')
      if (mode === 'readonly') {
        press(term, '\x1b[27u')
        await flushAsyncPaste()
        press(term, '\x1bc')
        await flushAsyncPaste()
        expect(copy.mock.calls.at(-1)?.[0]).toBe('')
        tui.setInspectedSubagent(undefined)
      }
      // Explicit copy reads expanded paste atoms without submitting or losing them.
      press(term, '\x1b[27u')
      await flushAsyncPaste()
      press(term, '\x1bc')
      await flushAsyncPaste()
      const copied = copy.mock.calls.at(-1)?.[0] as string | undefined
      if (mode === 'quote') {
        expect(copied).toContain(draft + '\n\n> first selected line\n> ')
        expect(copied).toContain('second selected line')
      } else expect(copied).toBe(draft)
    } finally { tui.dispose() }
  })

  it('opens the chosen match, then restores the same transcript and draft', async () => {
    const root = mkdtempSync(join(tmpdir(), 'omdsh-match-action-'))
    writeFileSync(join(root, 'a.ts'), Array.from({ length: 80 }, (_, i) => `source line ${i + 1}`).join('\n'))
    const term = new ScrollingTerminal(100, 32), tui = new LocalTui(term, 'm', false, 'dark', async () => {})
    const prompt = vi.spyOn(tui, 'prompt')
    try {
      tui.event(ev('tool/call', { callId: 'search', turn: 1, step: 1, name: 'grep', arguments: '{}' }, 1))
      tui.event(ev('tool/result', { message: { role: 'tool', toolCallId: 'search', content: [{ type: 'text', text: 'matches' }] } }, 2),
        { cwd: root, result: { card: 'search', shape: 'matches', files: [{ path: 'a.ts', matches: [{ lineNumber: 12, line: 'first match' }, { lineNumber: 70, line: 'second match' }] }], total: 2, truncated: false } })
      tui.restoreInput({ text: 'keep draft', images: [] })
      press(term, '\x0f')
      const history = term.scrollback()
      press(term, '\x1ba\x1b[B\r')
      await vi.waitFor(() => expect(prompt.mock.calls[1]?.[0].options).toHaveLength(2))
      press(term, '\x1b[B\r')
      await vi.waitFor(() => expect(prompt.mock.calls[2]?.[0].documentPosition?.row).toBe(69))
      expect(term.visible().join('\n')).toContain('source line 70')
      press(term, '\x1b[27u')
      await vi.waitFor(() => expect(prompt).toHaveBeenCalledTimes(4))
      press(term, '\x1b[27u')
      await flushAsyncPaste()
      expect(term.visible().join('\n')).toContain('keep draft')
      expect(term.scrollback()).toEqual(history)
    } finally { tui.dispose(); rmSync(root, { recursive: true, force: true }) }
  })
})

describe('terminal key tester', () => {
  it.each(['escape', 'approval', 'session', 'subagent'] as const)('captures keys without dispatch or draft edits and yields to %s', async ending => {
    const root = mkdtempSync(join(tmpdir(), 'omdsh-key-test-')), path = join(root, 'keys.json')
    const bindings = JSON.stringify({ f6: 'copy-prompt' })
    writeFileSync(path, bindings)
    const term = new ScrollingTerminal(120, 40), copy = vi.fn(async () => {})
    const tui = new LocalTui(term, 'm', false, 'dark', copy, { keybindingsPath: path })
    try {
      void tui.readInput()
      press(term, '/settings\r')
      tui.restoreInput({ text: 'keep draft', images: [] })
      press(term, 'Keybindings\r')
      await flushAsyncPaste()
      expect(term.visible().join('\n')).toContain('Test keys')
      press(term, '\r'); await flushAsyncPaste()
      expect(term.visible().join('\n')).toContain('Key test')
      expect(term.visible().join('\n')).not.toContain('enter answer')
      for (const [bytes, diagnostic] of [['\x1b[17~', 'Key received: f6'], ['\x1ba', 'Key received: alt+a'], ['å¥', 'Text received: "å¥"'], ['\x04', 'Key received: ctrl+d'], ['\x1b[200~literal\x1b[201~', 'Paste received.']]) {
        press(term, bytes!); await flushAsyncPaste()
        expect(term.visible().join('\n')).toContain(diagnostic)
      }
      expect(copy).not.toHaveBeenCalled()
      expect(readFileSync(path, 'utf8')).toBe(bindings)
      if (ending === 'escape') {
        press(term, '\x1b[27u'); await flushAsyncPaste()
        expect(term.visible().join('\n')).toContain('Test keys')
        press(term, '\x1b[27u'); await flushAsyncPaste()
        press(term, '\x03\x03\x03')
        expect(term.visible().join('\n')).toContain('keep draft')
        press(term, '\x1b[17~'); await flushAsyncPaste()
        expect(copy).toHaveBeenCalledWith('keep draft')
      } else {
        if (ending === 'approval') {
          const approval = tui.prompt({ title: 'Approval required', question: 'Allow?', options: [{ label: 'Allow' }] })
          await flushAsyncPaste(); press(term, '\r'); await approval
        } else if (ending === 'session') tui.setSession({ id: 'replacement', recent: [] })
        else tui.setInspectedSubagent({ id: 'child', label: 'Child', phase: 'running', writable: true })
        await flushAsyncPaste()
        expect(term.visible().join('\n')).not.toContain('Key test')
        expect(term.visible().join('\n')).not.toContain('Test keys')
      }
    } finally { tui.dispose(); rmSync(root, { recursive: true, force: true }) }
  })
})

describe('Trajectory pointer ownership', () => {
  it.each([false, true])('clicks records, scrolls details, copies selections and restores native history (color=%s)', async color => {
    const term = new ScrollingTerminal(120, 24)
    const copy = vi.fn(async (_text: string) => {})
    const tui = new LocalTui(term, 'm', color, 'dark', copy)
    try {
      tui.applyStoredPrefs({ mouseInteraction: 'tui', copyOnSelect: false })
      const before = term.visible()
      const history = term.scrollback()
      const output = Array.from({ length: 70 }, (_, index) => `result-line-${index}`).join('\n')
      tui.openTrajectory([
        ev('tool/call', { turn: 1, step: 1, callId: 'read-1', name: 'read', arguments: '{"file_path":"README.md"}' }, 1),
        ev('tool/result', { turn: 1, step: 1, message: { toolCallId: 'read-1', content: [{ type: 'text', text: output }] } }, 2),
      ])
      const click = (row: number, col: number): void => press(term, `\x1b[<0;${col + 1};${row + 1}M\x1b[<0;${col + 1};${row + 1}m`)
      const row = term.visible().findIndex(line => line.includes('README.md'))
      expect(row).toBeGreaterThan(2)
      // Far from the small disclosure marker: the entire row is a target.
      click(row, 75)
      expect(term.visible().join('\n')).toContain('Overview')
      click(4, term.visible()[4]!.indexOf('Result'))
      expect(term.visible().join('\n')).toContain('result-line-0')
      press(term, '\x1b[<65;100;14M')
      expect(term.visible().join('\n')).not.toContain('result-line-0')
      press(term, '\x1b[F\x1b[A')
      expect(term.visible().join('\n')).toContain('result-line-68')
      press(term, '\x1b[H')
      const selectedRow = term.visible().findIndex(line => line.includes('result-line-0'))
      const col = term.visible()[selectedRow]!.indexOf('result-line-0')
      press(term, `\x1b[<0;${col + 1};${selectedRow + 1}M\x1b[<32;${col + 13};${selectedRow + 1}M\x1b[<0;${col + 13};${selectedRow + 1}m`)
      expect(copy).not.toHaveBeenCalled()
      press(term, '\r')
      await flushAsyncPaste()
      expect(copy).toHaveBeenCalledWith('result-line-0')
      expect(term.visible().join('\n')).toContain('Copied selection')
      // One escape clears selection, one closes details, one closes Trajectory.
      press(term, '\x1b[27u\x1b[27u\x1b[27u')
      expect(term.visible()).toEqual(before)
      expect(term.scrollback()).toEqual(history)
    } finally { tui.dispose() }
  })
})

it('keeps file review clicks, text selection, modal displacement and composer restoration under terminal ownership', async () => {
  const term = new FakeTerminal(); term.columns = 120
  const copy = vi.fn(async () => {})
  const tui = new LocalTui(term, 'test', false, 'dark', copy)
  const abort = new AbortController()
  const reads = vi.fn(async (index: number) => ({ source: { text: `file ${index}\n` + 'content\n'.repeat(60), diff: false } }))
  const input = tui.readInput()
  try {
    press(term, 'draft')
    const review = tui.reviewFiles({ title: 'Review fixture', files: [{ path: 'a.ts', label: 'a.ts' }, { path: 'b.ts', label: 'b.ts' }],
      signal: abort.signal, read: reads, action: vi.fn(), canEdit: true, canQuote: true })
    await flushAsyncPaste()
    expect(term.captured).toContain('Review fixture')
    expect(term.captured).toContain('\x1b[?1000h')
    // A click on the second full-width file row selects it; a drag never selects another file.
    press(term, '\x1b[<0;10;6M\x1b[<0;10;6m'); await flushAsyncPaste()
    expect(reads.mock.calls.at(-1)?.[0]).toBe(1)
    press(term, '\x1b[<0;3;5M\x1b[<32;12;5M\x1b[<0;12;5m'); await flushAsyncPaste()
    expect(reads.mock.calls.at(-1)?.[0]).toBe(1)
    press(term, '\x1b[27u') // clear the drag selection
    const prompt = tui.prompt({ title: 'Approval', question: 'Continue?', options: [{ label: 'Yes', value: 'yes' }], notify: false })
    press(term, '\r'); expect(await prompt).toBe('yes')
    await flushAsyncPaste()
    const mark = term.captured.length
    press(term, '\t\x1b[B')
    expect(term.captured.slice(mark)).toContain('content')
    press(term, '\x1b[27u'); await review
    press(term, '\r')
    expect(await input).toEqual({ text: 'draft', images: [] })
  } finally { abort.abort(); await tui.dispose() }
})

it('copies file-review text without switching files or disturbing native history', async () => {
  const term = new ScrollingTerminal(120, 24)
  const copy = vi.fn(async (_text: string) => {})
  const tui = new LocalTui(term, 'm', true, 'dark', copy)
  try {
    tui.applyStoredPrefs({ mouseInteraction: 'tui', copyOnSelect: false })
    const before = term.visible(), history = term.scrollback()
    const review = tui.reviewFiles({ title: 'Diff selection fixture', files: [{ path: 'a.ts', label: 'a.ts' }],
      signal: new AbortController().signal, read: async () => ({ source: { text: 'selectable-content\nsecond-line' } }), action: vi.fn(), canEdit: false, canQuote: false })
    await flushAsyncPaste()
    const row = term.visible().findIndex(line => line.includes('selectable-content'))
    const column = term.visible()[row]!.indexOf('selectable-content')
    press(term, `\x1b[<0;${column + 1};${row + 1}M\x1b[<32;${column + 18};${row + 1}M\x1b[<0;${column + 18};${row + 1}m`)
    expect(copy).not.toHaveBeenCalled()
    press(term, '\r'); await flushAsyncPaste()
    expect(copy).toHaveBeenCalledWith('selectable-content')
    expect(term.visible().join('\n')).toContain('Copied selection')
    press(term, '\x1b[27u')
    expect(term.visible().join('\n')).toContain('selectable-content')
    press(term, '\x1b[27u'); await review
    expect(term.visible()).toEqual(before)
    expect(term.scrollback()).toEqual(history)
  } finally { await tui.dispose() }
})

it.each([false, true])('restores browsing filters and selection across actions and catalog changes (colors=%s)', async colors => {
  const term = new ScrollingTerminal(55, 24), tui = new LocalTui(term, 'm', colors)
  const browse = createPromptBrowser(request => tui.prompt(request))
  const options = Array.from({ length: 30 }, (_, index) => ({ label: `model-${String(index).padStart(2, '0')}`, value: String(index) }))
  const request = { title: 'Models', question: '', filterable: true, allowCustom: false, notify: false, options,
    actions: [{ key: 'alt+f', label: 'Favorite', valuePrefix: 'favorite:' }] }
  try {
    press(term, 'unsent draft')
    const first = browse(request, 'models')
    press(term, 'model-1')
    await flushAsyncPaste()
    press(term, '\x1b[F')
    const before = term.visible()
    press(term, '\x1bf')
    expect(await first).toBe('favorite:19')
    const again = browse({ ...request }, 'models')
    expect(term.visible()).toEqual(before)
    press(term, '\r')
    expect(await again).toBe('19')
    const empty = browse({ ...request, title: 'Favorites', options: [] }, 'models')
    expect(term.visible().join('\n')).toContain('model-1')
    press(term, '\x03')
    expect(await empty).toBeNull()
    const all = browse({ ...request }, 'models')
    press(term, '\r')
    expect(await all).toBe('19')
    const changed = browse({ ...request, options: options.slice(0, 15) }, 'models')
    press(term, '\r')
    expect(await changed).toBe('10')
    const other = browse({ ...request }, 'other-list')
    expect(term.visible().join('\n')).toContain('type to filter')
    press(term, '\x03')
    await other
    expect(term.visible().join('\n')).toContain('unsent draft')
  } finally { tui.dispose() }
})

describe('structured question answers', () => {
  it.each([false, true])('keeps checked labels and supplementary text together (color=%s)', async color => {
    const term = new FakeTerminal(), tui = new LocalTui(term, 'm', color)
    try {
      const answer = tui.prompt({ title: 'Question', question: 'Choose', multiSelect: true, allowCustom: true, answerFormat: 'json',
        options: [{ label: 'Read, then write' }, { label: 'Test' }] })
      press(term, ' ')
      press(term, 'also check 中文, please')
      press(term, '\x1b[B\x07')
      press(term, '\r')
      expect(JSON.parse((await answer)!)).toEqual({ selected: ['Read, then write', 'Test'], custom: 'also check 中文, please' })
      const customOnly = tui.prompt({ title: 'Question', question: 'Choose', multiSelect: true, allowCustom: true, answerFormat: 'json', options: [{ label: 'Test' }] })
      press(term, 'something else\r')
      expect(JSON.parse((await customOnly)!)).toEqual({ selected: [], custom: 'something else' })
    } finally { tui.dispose() }
  })

  it('captures both parts before returning a navigation action and restores them', async () => {
    const term = new FakeTerminal(), tui = new LocalTui(term, 'm', false), onAnswerDraft = vi.fn()
    try {
      const request = { title: 'Question', question: 'Choose', multiSelect: true, allowCustom: true, answerFormat: 'json' as const,
        options: [{ label: 'Read, then write' }], onAnswerDraft,
        actions: [{ key: 'alt+left', label: 'previous question', valuePrefix: '__back__', scope: 'list' as const }] }
      const pending = tui.prompt(request)
      press(term, ' ')
      press(term, 'draft text')
      press(term, '\x1b[1;3D')
      expect(await pending).toBe('__back__')
      expect(onAnswerDraft).toHaveBeenLastCalledWith({ selected: ['Read, then write'], custom: 'draft text' })
      const restored = tui.prompt({ ...request, initialValues: ['Read, then write'], initialInput: 'draft text' })
      press(term, '\r')
      expect(JSON.parse((await restored)!)).toEqual({ selected: ['Read, then write'], custom: 'draft text' })
    } finally { tui.dispose() }
  })
})

it('uses the durable shared message as delivery confirmation, never the Shell intent', async () => {
  const term = new FakeTerminal(), tui = new LocalTui(term, 'm', false)
  try {
    await tui.shellCommand({ command: 'echo captured', share: true, signal: new AbortController().signal, abort: () => {},
      run: async () => ({ output: 'captured' }) })
    expect(term.captured).toContain('captured')
    expect(term.captured).not.toContain('shared to conversation')
  } finally { tui.dispose() }
})

it('ignores late updates after dispose without re-enabling mouse tracking or writing output', async () => {
  const term = new FakeTerminal(), tui = new LocalTui(term, 'm', false)
  await tui.dispose()
  const afterDispose = term.captured.length
  tui.setStatus('running')
  tui.notice('late notice')
  tui.setModelReady(false)
  await new Promise(resolve => setTimeout(resolve, 120))
  expect(term.captured.length).toBe(afterDispose)
  expect(term.captured.slice(afterDispose)).not.toContain('\x1b[?1000h')
})

it('prevents a superseded asideQuestion from painting into the newer pane', async () => {
  const term = new FakeTerminal(), tui = new LocalTui(term, 'm', false)
  try {
    let finishFirst!: (value: { text: string }) => void
    let streamFirst!: (text: string) => void
    const first = tui.asideQuestion({
      question: 'first question',
      signal: new AbortController().signal,
      run: (onUpdate) => new Promise(resolve => {
        streamFirst = onUpdate
        finishFirst = resolve
      }),
    })
    const second = tui.asideQuestion({
      question: 'second question',
      signal: new AbortController().signal,
      run: async () => ({ text: 'second answer' }),
    })
    await second
    streamFirst('stale stream')
    finishFirst({ text: 'stale answer' })
    await first
    const visible = emulatedScreenRows(term.captured).map(stripAnsi).join('\n')
    expect(visible).toContain('second answer')
    expect(visible).not.toContain('stale answer')
    expect(visible).not.toContain('stale stream')
  } finally { tui.dispose() }
})

it('flushes throttled shellCommand output on error so buffered chunks are not dropped', async () => {
  const term = new FakeTerminal(), tui = new LocalTui(term, 'm', false)
  try {
    await expect(tui.shellCommand({
      command: 'echo burst',
      signal: new AbortController().signal,
      abort: () => {},
      run: async (onOutput) => {
        onOutput('first chunk')
        onOutput('first chunk\nsecond chunk')
        throw new Error('boom')
      },
    })).rejects.toThrow('boom')
    expect(emulatedScreenRows(term.captured).map(stripAnsi).join('\n')).toContain('second chunk')
  } finally { tui.dispose() }
})
