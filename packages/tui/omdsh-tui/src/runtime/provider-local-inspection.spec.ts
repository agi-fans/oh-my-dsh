import { describe, expect, it, vi } from 'vitest'
import { AttachmentId } from '@deepseek-ai/dsh-attachment'
import { copyToClipboard } from '../input/clipboard.ts'
import { completionDescribes, LocalTui } from './provider-local.ts'
import { statusItemRows, tuiSettingItems } from '../views/settings-list.ts'
import { stripAnsi } from '../chrome/width.ts'
import { FakeTerminal, PNG_1X1, ScrollingTerminal, ev, flushAsyncPaste, longTurn, press } from '../test-support/provider-local.ts'

describe('wheel acceleration option', () => {
  const wheelUp = '\x1b[<64;10;5M'
  const firstLineRow = (rows: readonly string[]): { at: number; label: string } | undefined => {
    for (const [index, row] of rows.entries()) {
      const match = /answer 1 line \d+/.exec(row)
      if (match !== null) return { at: index, label: match[0] }
    }
    return undefined
  }

  it.each([false, true] as const)('moves a flat three lines per event when acceleration is off (wheelAcceleration=%s)', accel => {
    vi.useFakeTimers()
    const term = new ScrollingTerminal(80, 20)
    const tui = new LocalTui(term, 'm', false, 'dark', copyToClipboard, { wheelAcceleration: accel })
    try {
      longTurn(tui, 1, 60)
      press(term as never, wheelUp)
      const before = firstLineRow(term.visible())
      expect(before).not.toBeUndefined()
      // A back-to-back report is a burst follow-up only when acceleration is on.
      press(term as never, wheelUp)
      const after = term.visible().findIndex(row => row.includes(before!.label))
      expect(after - before!.at).toBe(accel ? 1 : 3)
    } finally { tui.dispose(); vi.useRealTimers() }
  })
})

describe('transcript thinking controls', () => {
  it('folds every thought with Ctrl+T and reports the change on the composer border', () => {
    const term = new FakeTerminal()
    const tui = new LocalTui(term, 'm', false)
    tui.event(ev('assistant/message', {
      message: {
        role: 'assistant',
        content: [
          { type: 'reasoning', text: 'weighing the two options' },
          { type: 'text', text: 'Done.' },
        ],
      },
    }, 1))
    press(term, '\x14')
    expect(tui.prefs().hideThinking).toBe(false)
    const shown = stripAnsi(term.captured)
    expect(shown).toContain('weighing the two options')
    press(term, '\x14')
    const hidden = stripAnsi(term.captured)
    // The thought collapses to one row that still says what it was about.
    expect(hidden).toContain('Thinking · weighing the two options')
    expect(hidden).toContain('Thinking: hidden')
    // The confirmation rides the composer border, never the transcript.
    expect(tui.prefs().hideThinking).toBe(true)
    tui.dispose()
  })

  it('expands thoughts by default in detailed and verbose modes while keeping per-thought and Ctrl+T collapse', () => {
    const term = new ScrollingTerminal(100, 35)
    const tui = new LocalTui(term, 'm', false)
    try {
      tui.applyStoredPrefs({ transcriptView: 'detailed' })
      tui.event(ev('turn/start', { turn: 1 }, 1))
      tui.event(ev('assistant/message', { turn: 1, step: 1, message: { role: 'assistant', content: [
        { type: 'reasoning', text: 'Latest heading\nDETAIL_OPEN' },
      ] } }, 2))
      tui.setStatus('running')
      expect(term.visible().join('\n')).toContain('DETAIL_OPEN')
      press(term, '\x0f\x1b[D')
      expect(term.visible().join('\n')).not.toContain('DETAIL_OPEN')
      expect(tui.prefs().hideThinking).toBe(true)
      press(term, '\x1b[C')
      expect(term.visible().join('\n')).toContain('DETAIL_OPEN')
      press(term, '\x14')
      expect(term.visible().join('\n')).not.toContain('DETAIL_OPEN')
      expect(tui.prefs().hideThinking).toBe(true)
      tui.applyStoredPrefs({ transcriptView: 'detailed', hideThinking: false })
      expect(term.visible().join('\n')).toContain('DETAIL_OPEN')
      tui.applyStoredPrefs({ transcriptView: 'detailed', hideThinking: true })
      press(term, '\x14')
      press(term, '\x14')
      expect(term.visible().join('\n')).toContain('DETAIL_OPEN')
      tui.applyStoredPrefs({ transcriptView: 'verbose', hideThinking: true })
      expect(term.visible().join('\n')).toContain('DETAIL_OPEN')
    } finally {
      tui.dispose()
    }
  })
})

describe('completionDescribes', () => {
  // The `@` menu is rebuilt from a debounced search, so a keystroke almost never
  // has an answer yet. Whether the rows already on screen may stand in for it is
  // the whole of the flicker fix: before this predicate existed, every keystroke
  // cleared the menu and it came back once the search returned.
  it('keeps the rows for a token the reader is extending', () => {
    expect(completionDescribes('', '')).toBe(true)
    expect(completionDescribes('', 's')).toBe(true)
    expect(completionDescribes('sr', 'src')).toBe(true)
  })

  it('keeps the rows for a token the reader is shortening', () => {
    // Deleting flashes exactly like typing if the shorter prefix cannot reuse
    // the longer prefix's rows.
    expect(completionDescribes('src', 'sr')).toBe(true)
    expect(completionDescribes('s', '')).toBe(true)
  })

  it('refuses rows that describe a different token', () => {
    expect(completionDescribes('src', 'lib')).toBe(false)
    expect(completionDescribes('a', 'b')).toBe(false)
  })

  it('refuses a menu that never recorded a token', () => {
    // Slash-command and plain-path completions carry no `@` prefix, so their
    // rows cannot stand in for an `@` token.
    expect(completionDescribes(undefined, '')).toBe(false)
    expect(completionDescribes(undefined, 's')).toBe(false)
  })
})

describe('review-changes (Alt+V)', () => {
  it('reports when no tool files sit under the viewport instead of forwarding /diff', () => {
    // It used to derive the turn under the viewport and run `/diff turn N`
    // itself. `/diff` asks for that on its own, so the key now does exactly one
    // thing — open the files the tool under the reader's eye declared — and says
    // so when there are none.
    const term = new FakeTerminal()
    const tui = new LocalTui(term, 'm', false)
    try {
      press(term, '\x1bv')
      const painted = stripAnsi(term.captured)
      expect(painted).toContain('No tool files here')
      expect(painted).toContain('/diff')
      // The old behaviour called the command; this one must not.
      expect(painted).not.toContain('Current workspace changes')
    } finally { tui.dispose() }
  })
})

describe('status line settings survive a refresh', () => {
  /**
   * The reported bounce: hide a footer part, and while the overlay is still open
   * something re-reads the preferences and the row flips back to `shown`.
   *
   * `#syncSettingsActions` runs on every session projection refresh and reseeds
   * the overlay from `prefs()`. That projection used to carry the density only,
   * so the narrowing the reader had just written was gone by the time the rows
   * were redrawn.
   */
  it('keeps a hidden footer part hidden when the settings overlay is reseeded', async () => {
    const term = new FakeTerminal()
    const tui = new LocalTui(term, 'm', false)
    try {
      void tui.readline()
      press(term, '/settings\r')
      press(term, 'Customize\r')
      await flushAsyncPaste()
      press(term, 'Context\r')
      await flushAsyncPaste()
      expect(tui.prefs().statusBar?.hidden).toContain('context')
      // A session refresh reseeds the rows from the preferences. Before the fix
      // this rewrote the document with the density only, so the row came back
      // saying `shown` — the bounce the recording showed.
      tui.setSession({ id: 's', recent: [] })
      expect(tui.prefs().statusBar?.hidden).toContain('context')
      const rows = statusItemRows(tui.prefs())
      expect(rows.find(item => item.id === 'statusItem:context')?.value).toBe('hidden')
    } finally {
      tui.dispose()
    }
  })

  it('keeps a part added beyond the density when the overlay is reseeded', async () => {
    const term = new FakeTerminal()
    const tui = new LocalTui(term, 'm', false)
    try {
      void tui.readline()
      press(term, '/settings\r')
      press(term, 'Customize\r')
      await flushAsyncPaste()
      press(term, 'Turns\r')
      await flushAsyncPaste()
      expect(tui.prefs().statusBar?.shown).toContain('counts')
      tui.setSession({ id: 's', recent: [] })
      expect(tui.prefs().statusBar?.shown).toContain('counts')
      expect(tui.prefs().statusBar?.hidden).not.toContain('counts')
    } finally {
      tui.dispose()
    }
  })
})

it.each(['queue', 'steer'] as const)('targets all child submission keys with %s Enter preference', async busyEnter => {
  const term = new FakeTerminal(), tui = new LocalTui(term, 'm', false)
  const submitted = vi.fn()
  tui.setSession({ id: 'parent', recent: [] })
  tui.onInspectSubmit(submitted)
  const parent = tui.readInput()
  try {
    tui.applyStoredPrefs({ theme: 'dark', colors: false, busyEnter })
    tui.setInspectedSubagent({ id: 'child', label: 'Child', phase: 'running', writable: true })
    tui.setStatus('running')
    press(term, 'default\r')
    press(term, 'alternate control\x1b[13;5u')
    press(term, 'alternate command\x1b[13;9u')
    press(term, '/literal guidance\x1bs')
    press(term, 'next task\x1b\r')
    expect(submitted.mock.calls.map(([message]) => [message.text, message.delivery])).toEqual([
      ['default', busyEnter], ['alternate control', busyEnter === 'queue' ? 'steer' : 'queue'],
      ['alternate command', busyEnter === 'queue' ? 'steer' : 'queue'], ['/literal guidance', 'steer'], ['next task', 'queue'],
    ])
    tui.setInspectedSubagent({ id: 'readonly', label: 'Read only', phase: 'running', writable: false })
    tui.restoreInput({ text: 'keep this', images: [] })
    press(term, '\x1b\r\x1bs\x1b[13;5u\x1b[13;9u\r')
    expect(submitted).toHaveBeenCalledTimes(5)
  } finally { tui.dispose() }
  expect(await parent).toBeNull()
})

it('keeps a selected child by identity when the roster changes order', async () => {
  const term = new FakeTerminal(), tui = new LocalTui(term, 'm', false)
  const opened = vi.fn()
  const a = { id: 'a', label: 'A', phase: 'running' as const, depth: 1, activity: [] }
  const b = { ...a, id: 'b', label: 'B' }
  try {
    tui.onInspectSubagent(opened)
    tui.setSubagents({ agents: [a, b] })
    press(term, '\x1b[B')
    tui.setSubagents({ agents: [b, a] })
    press(term, '\r')
    await flushAsyncPaste()
    expect(opened).toHaveBeenCalledWith('a')
  } finally { tui.dispose() }
})

it('routes child Ctrl+C past the parent Shell and leaves parent queued messages alone', async () => {
  const term = new FakeTerminal(), tui = new LocalTui(term, 'm', false)
  const abort = vi.fn(), interrupted = vi.fn()
  const done = Promise.withResolvers<{ output: string; code: number }>()
  try {
    tui.setSession({ id: 'parent', recent: [] })
    press(term, 'parent queue\r')
    const shell = tui.shellCommand({ command: 'parent command', abort, signal: new AbortController().signal, run: () => done.promise })
    tui.onInterrupt(interrupted)
    tui.setInspectedSubagent({ id: 'child', label: 'Child', phase: 'running', writable: true })
    tui.setStatus('running')
    press(term, '\x03')
    expect(interrupted).toHaveBeenCalledOnce()
    expect(abort).not.toHaveBeenCalled()
    press(term, '\x1b[A')
    expect((await tui.readInput())?.text).toBe('parent queue')
    done.resolve({ output: '', code: 0 })
    await shell
  } finally { done.resolve({ output: '', code: 0 }); tui.dispose() }
})

it('retains workflows in the roster and selects them by identity across live updates', async () => {
  const term = new FakeTerminal(), tui = new LocalTui(term, 'm', false)
  const opened = vi.fn()
  const a = { id: 'a', name: 'First workflow', status: 'open', members: [] }
  const b = { ...a, id: 'b', name: 'Second workflow' }
  try {
    tui.onInspectWorkflow(opened)
    tui.setSubagents({ agents: [], workflows: [a, b] })
    press(term, '\x1b[B')
    expect(stripAnsi(term.captured)).toContain('Workflow · First workflow · Running')
    tui.setSubagents({ agents: [], workflows: [b, { ...a, status: 'completed' }] })
    press(term, '\r')
    await flushAsyncPaste()
    expect(opened).toHaveBeenCalledWith('a')
    await vi.waitFor(() => expect(stripAnsi(term.captured)).toContain('First workflow · Completed'))
  } finally { tui.dispose() }
})

it('keeps the selected child when workflow rows are added or removed', async () => {
  const term = new FakeTerminal(), tui = new LocalTui(term, 'm', false), opened = vi.fn()
  const child = { id: 'same', label: 'Child', phase: 'running' as const, depth: 1, activity: [] }
  try {
    tui.onInspectSubagent(opened)
    tui.setSubagents({ agents: [child] })
    press(term, '\x1b[B')
    tui.setSubagents({ agents: [child], workflows: [{ id: 'same', name: 'Workflow', status: 'open', members: [] }] })
    press(term, '\r')
    await flushAsyncPaste()
    expect(opened).toHaveBeenCalledWith('same')
  } finally { tui.dispose() }
})

it.each(['idle', 'running', 'steer'] as const)('preserves mixed file command order through retry (%s)', async mode => {
  const term = new FakeTerminal(), tui = new LocalTui(term, 'm', false)
  const first = { attachmentId: AttachmentId('first'), name: '任务.txt', bytes: 5 }
  const second = { attachmentId: AttachmentId('second'), name: 'other.txt', bytes: 8 }
  const draft = { text: '/plan inspect', images: [{ data: PNG_1X1, mediaType: 'image/png' as const }], files: [first, second],
    segments: [{ kind: 'text' as const, text: '/plan inspect' }, { kind: 'file' as const, index: 1 },
      { kind: 'image' as const, index: 0 }, { kind: 'file' as const, index: 0 }] }
  try {
    if (mode !== 'idle') tui.setStatus('running')
    tui.restoreInput(draft)
    const pending = tui.readInput()
    press(term, mode === 'steer' ? '\x1bs' : '\r')
    const submission = await pending
    expect(submission).toMatchObject(draft)
    if (mode === 'steer') expect(submission).toMatchObject({ delivery: 'steer', literal: true })
    else expect(submission?.delivery).toBeUndefined()
    tui.restoreInput(submission!)
    const retry = tui.readInput(); press(term, '\r')
    expect(await retry).toMatchObject(draft)
  } finally { tui.dispose() }
})

it('opens a durable compaction summary with Ctrl+O while preserving the draft and native history', async () => {
  const term = new FakeTerminal(), tui = new LocalTui(term, 'm', false)
  tui.event(ev('compaction/start', { compactionId: 'readable', turn: null }, 1))
  tui.event(ev('compaction/summary', { compactionId: 'readable', summary: [{ type: 'text', text: 'SUMMARY_BODY 中文 🐳' }], shadowedSeqs: [1], shadowedTokenCount: 900 }, 2))
  tui.event(ev('compaction/end', { compactionId: 'readable', turn: null }, 3))
  expect(stripAnsi(term.captured)).not.toContain('SUMMARY_BODY')
  press(term, 'keep draft')
  term.captured = ''
  press(term, '\x0f')
  expect(stripAnsi(term.captured)).toContain('SUMMARY_BODY')
  expect(term.captured).not.toContain('\x1b[3J')
  term.captured = ''
  press(term, '\x0f')
  expect(stripAnsi(term.captured)).not.toContain('SUMMARY_BODY')
  term.captured = ''
  press(term, '\x0f')
  expect(stripAnsi(term.captured)).toContain('SUMMARY_BODY')
  press(term, '\x0f')
  const pending = tui.readline(); press(term, '\r')
  expect(await pending).toBe('keep draft')
  tui.dispose()
})

it('opens goal controls from Alt+G without submitting or losing a multiline draft', async () => {
  const term = new FakeTerminal(), tui = new LocalTui(term, 'm', false)
  let signal: AbortSignal | undefined
  const off = tui.setGoalHandler(async owned => {
    signal = owned
    await tui.prompt({ title: 'Current goal', question: 'Manage goal', options: [{ label: 'Back' }], allowCustom: false, notify: false, signal: owned })
  })
  try {
    tui.restoreInput({ text: 'draft\n第二行 🐳', images: [] })
    press(term, '\x1bg')
    expect(stripAnsi(term.captured)).toContain('Current goal')
    expect(signal?.aborted).toBe(false)
    press(term, '\x1b[27u')
    await flushAsyncPaste()
    const next = tui.readline(); press(term, '\r')
    expect(await next).toBe('draft\n第二行 🐳')
    press(term, '\x1bg')
    off()
    expect(signal?.aborted).toBe(true)
  } finally { tui.dispose() }
})

describe('process disclosure navigation', () => {

  it.each([false, true])('keeps long tool context and restores a folded reading position (colors=%s)', colors => {
    const term = new ScrollingTerminal(100, 28), tui = new LocalTui(term, 'm', colors)
    try {
      tui.setStatus('running')
      tui.event(ev('turn/start', { turn: 1 }, 1))
      tui.event(ev('tool/call', { turn: 1, step: 1, callId: 'long', name: 'bash', arguments: JSON.stringify({ command: 'print-output', description: 'Long result' }) }, 2))
      tui.event(ev('tool/result', { message: { role: 'tool', toolCallId: 'long', content: [{ type: 'text', text: Array.from({ length: 120 }, (_, i) => `OUTPUT_${String(i).padStart(3, '0')}`).join('\n') }] } }, 3))
      press(term, 'keep draft')
      press(term, '\x0f\r\x1b[6~\x1b[6~')
      const rows = () => term.visible().filter(row => /OUTPUT_\d+/.test(row))
      const position = rows()
      expect(position.length).toBeGreaterThan(3)
      expect(position.join('\n')).not.toContain('OUTPUT_000')
      expect(term.visible()[0]).toContain('Long result')
      const history = term.scrollback()
      press(term, '\x1b[D')
      expect(rows()).toHaveLength(0)
      expect(term.visible().join('\n')).toContain('Long result')
      press(term, '\x1b[C')
      expect(rows()).toEqual(position)
      expect(term.visible().join('\n')).toContain('keep draft')
      press(term, '\x1b[H')
      expect(rows().join('\n')).toContain('OUTPUT_000')
      expect(term.visible().join('\n')).toContain('$ print-output')
      expect(term.scrollback()).toEqual(history)
      // A changed width invalidates visual-row offsets instead of restoring the wrong text.
      press(term, '\x1b[6~\x1b[D')
      term.resize(80)
      press(term, '\x1b[C')
      expect(rows().join('\n')).toContain('OUTPUT_000')
      // Leaving inspection clears its saved positions, including on the same call.
      press(term, '\x1b[6~\x1b[D\x1b[F\x0f\r')
      expect(rows().join('\n')).toContain('OUTPUT_000')
      expect(term.visible().join('\n')).toContain('keep draft')
    } finally { tui.dispose() }
  })

  it.each([false, true])('keeps item choices and the draft through completion (colors=%s)', colors => {
    const term = new ScrollingTerminal(100, 45)
    const tui = new LocalTui(term, 'm', colors)
    try {
      tui.setStatus('running')
      tui.event(ev('turn/start', { turn: 1 }, 1))
      tui.event(ev('assistant/message', { turn: 1, step: 1, message: { role: 'assistant', content: [
        { type: 'reasoning', text: 'A short summary.\n\nLatest heading\nTHOUGHT_DETAIL' },
        { type: 'text', text: 'I will check both files.' },
      ] } }, 2))
      for (const id of ['first', 'second']) {
        tui.event(ev('tool/call', { turn: 1, step: 1, callId: id, name: 'read', arguments: JSON.stringify({ path: id + '.ts' }) }, 3))
        tui.event(ev('tool/result', { message: { role: 'tool', toolCallId: id, content: [{ type: 'text', text: 'BODY_' + id }] } }, 4))
      }
      press(term, 'draft')
      const history = term.scrollback()
      press(term, '\x0f\x1b[A\x1b[A')
      expect(term.visible().join('\n')).not.toContain('THOUGHT_DETAIL')
      press(term, '\r')
      expect(term.visible().join('\n')).toContain('THOUGHT_DETAIL')
      press(term, '\x1b[B\x1b[C')
      expect(term.visible().join('\n')).toContain('BODY_first')
      expect(term.visible().join('\n')).not.toContain('BODY_second')
      const selectedAt = term.visible().findIndex(line => line.includes('❯'))
      tui.event(ev('assistant/message', { turn: 1, step: 2, message: { role: 'assistant', content: [{ type: 'text', text: 'Both files checked.' }] } }, 5))
      tui.event(ev('turn/end', { turn: 1, reason: { kind: 'completed' } }, 6))
      tui.setStatus('idle')
      expect(term.visible().findIndex(line => line.includes('❯'))).toBe(selectedAt)
      expect(term.visible().join('\n')).toContain('BODY_first')
      expect(term.visible().join('\n')).toContain('draft')
      press(term, '\x1b[D')
      expect(term.visible().join('\n')).not.toContain('BODY_first')
      press(term, '\x1b[27u')
      const screen = term.visible().join('\n')
      expect(screen).toContain('Worked for')
      expect(screen).toContain('I will check both files.')
      expect(screen).toContain('Both files checked.')
      expect(screen).toContain('draft')
      expect(screen).not.toContain('Process ·')
      expect(term.scrollback()).toEqual(history)
    } finally { tui.dispose() }
  })

  it('lets individual thoughts close when the saved preference is shown', () => {
    const term = new ScrollingTerminal(100, 35), tui = new LocalTui(term, 'm', false)
    try {
      tui.applyStoredPrefs({ hideThinking: false })
      tui.event(ev('turn/start', { turn: 1 }, 1))
      tui.event(ev('assistant/message', { turn: 1, step: 1, message: { role: 'assistant', content: [
        { type: 'reasoning', text: 'Summary.\n\nLatest heading\nDETAIL_TO_CLOSE' },
      ] } }, 2))
      tui.setStatus('running')
      expect(term.visible().join('\n')).toContain('DETAIL_TO_CLOSE')
      press(term, '\x0f\x1b[D')
      expect(term.visible().join('\n')).not.toContain('DETAIL_TO_CLOSE')
      expect(tui.prefs().hideThinking).toBe(false)
      press(term, '\x1b[C')
      expect(term.visible().join('\n')).toContain('DETAIL_TO_CLOSE')
    } finally { tui.dispose() }
  })
})

describe('process disclosure pointer interaction', () => {
  const mouse = (term: ScrollingTerminal, row: number, column: number, action: 'press' | 'release' | 'drag', shift = false) => {
    press(term, `\x1b[<${(action === 'drag' ? 32 : 0) + (shift ? 4 : 0)};${column + 1};${row + 1}${action === 'release' ? 'm' : 'M'}`)
  }
  const seed = (tui: LocalTui) => {
    tui.event(ev('turn/start', { turn: 1 }, 1))
    tui.setStatus('running')
    tui.event(ev('tool/call', { turn: 1, step: 1, callId: 'c', name: 'read', arguments: '{"path":"sample.ts","limit":80}' }, 2))
    tui.event(ev('tool/result', { message: { role: 'tool', toolCallId: 'c', content: [{ type: 'text', text: 'READABLE_BODY' }] } }, 3))
    tui.applyStoredPrefs({ mouseInteraction: 'tui' })
  }
  const click = (term: ScrollingTerminal, label: string, column = 2) => {
    const row = term.visible().findIndex(line => line.includes(label))
    expect(row).toBeGreaterThanOrEqual(0)
    mouse(term, row, column, 'press')
    mouse(term, row, column, 'release')
  }

  it.each([false, true])('opens command output by click and restores its draft and reading position (colors=%s)', async colors => {
    const term = new ScrollingTerminal(80, 30), tui = new LocalTui(term, 'm', colors)
    try {
      tui.applyStoredPrefs({ mouseInteraction: 'tui', copyOnSelect: false })
      tui.commandOutput('context', 'Context Details\n\n' + Array.from({ length: 40 }, (_, i) => `- ROW_${i}`).join('\n'), { focus: true })
      press(term, 'keep draft')
      const history = term.scrollback()
      click(term, 'Context Details', 10)
      const row = term.visible().findIndex(line => line.includes('Context Details'))
      expect(term.visible()[row]).toContain('▾')
      const before = term.visible()
      click(term, 'Context Details', 77)
      await flushAsyncPaste()
      expect(term.visible().join('\n')).toContain('/ find')
      press(term, '\x03')
      await flushAsyncPaste()
      expect(term.visible()).toEqual(before)
      expect(term.scrollback()).toEqual(history)
      expect(term.visible().join('\n')).toContain('keep draft')
      mouse(term, row, 5, 'press')
      mouse(term, row, 15, 'drag')
      mouse(term, row, 15, 'release')
      expect(term.visible()[row]).toContain('▾')
    } finally { tui.dispose() }
  })

  it.each([false, true])('shares keyboard state and preserves draft and native history (colors=%s)', colors => {
    const term = new ScrollingTerminal(100, 40), tui = new LocalTui(term, 'm', colors)
    try {
      seed(tui)
      press(term, 'keep draft')
      const history = term.scrollback()
      click(term, 'Read file · sample.ts')
      expect(term.visible().join('\n')).toContain('READABLE_BODY')
      expect(term.visible().join('\n')).not.toContain('"limit"')
      press(term, '\x1bo')
      expect(term.visible().join('\n')).toContain('"limit": 80')
      press(term, '\x1b[D')
      expect(term.visible().join('\n')).not.toContain('READABLE_BODY')
      press(term, '\x1b[C')
      expect(term.visible().join('\n')).toContain('READABLE_BODY')
      click(term, 'Read file · sample.ts')
      expect(term.visible().join('\n')).not.toContain('READABLE_BODY')
      press(term, '\x1b[F')
      tui.event(ev('turn/end', { turn: 1, reason: { kind: 'completed' } }, 4))
      tui.setStatus('idle')
      click(term, 'Worked for')
      click(term, 'Read file · sample.ts')
      expect(term.visible().join('\n')).toContain('READABLE_BODY')
      expect(term.visible().join('\n')).toContain('keep draft')
      expect(term.scrollback()).toEqual(history)
    } finally { tui.dispose() }
  })

  it('keeps titles selectable and lets a drag from the arrow win over clicking', async () => {
    const copied: string[] = []
    const term = new ScrollingTerminal(100, 40), tui = new LocalTui(term, 'm', false, 'dark', async text => { copied.push(text) })
    try {
      seed(tui)
      let row = term.visible().findIndex(line => line.includes('sample.ts'))
      const column = term.visible()[row]!.indexOf('sample.ts')
      for (let count = 0; count < 2; count++) {
        mouse(term, row, column + 2, 'press')
        mouse(term, row, column + 2, 'release')
      }
      await vi.waitFor(() => expect(copied).toContain('sample.ts'))
      expect(term.visible().join('\n')).not.toContain('READABLE_BODY')
      // Starting a fresh drag in the gutter still selects the title text.
      mouse(term, row, 2, 'press')
      mouse(term, row, column + 9, 'drag')
      mouse(term, row, column + 9, 'release')
      await vi.waitFor(() => expect(copied.some(text => text.includes('Read file · sample.ts'))).toBe(true))
      expect(term.visible().join('\n')).not.toContain('READABLE_BODY')
      row = term.visible().findIndex(line => line.includes('sample.ts'))
      mouse(term, row, 2, 'press')
      mouse(term, row, 4, 'drag')
      mouse(term, row, 2, 'release')
      expect(term.visible().join('\n')).not.toContain('READABLE_BODY')
    } finally { tui.dispose() }
  })

  it.each(['shift', 'native', 'moved', 'changed', 'wheel'] as const)('does not activate an unsafe or selection-only click (%s)', scenario => {
    const term = new ScrollingTerminal(100, 40), tui = new LocalTui(term, 'm', false)
    try {
      seed(tui)
      if (scenario === 'native') tui.applyStoredPrefs({ mouseInteraction: 'native' })
      const row = term.visible().findIndex(line => line.includes('sample.ts'))
      expect(row).toBeGreaterThanOrEqual(0)
      mouse(term, row, 2, 'press', scenario === 'shift')
      if (scenario === 'changed') {
        tui.event(ev('turn/end', { turn: 1, reason: { kind: 'completed' } }, 4))
        tui.setStatus('idle')
      }
      if (scenario === 'wheel') press(term, '\x1b[<64;3;3M')
      mouse(term, row, scenario === 'moved' ? 4 : 2, 'release', scenario === 'shift')
      expect(term.visible().join('\n')).not.toContain('READABLE_BODY')
      if (scenario === 'changed') expect(term.visible().join('\n')).toContain('Worked for')
    } finally { tui.dispose() }
  })

  it.each(['left-margin', 'release-drift', 'same-cell-motion', 'gutter-motion'] as const)('accepts an ordinary click with %s', gesture => {
    const term = new ScrollingTerminal(100, 40), tui = new LocalTui(term, 'm', false)
    try {
      seed(tui)
      const row = term.visible().findIndex(line => line.includes('sample.ts'))
      expect(row).toBeGreaterThanOrEqual(0)
      const start = gesture === 'left-margin' ? 0 : 2
      mouse(term, row, start, 'press')
      if (gesture === 'same-cell-motion') mouse(term, row, 2, 'drag')
      if (gesture === 'gutter-motion') mouse(term, row, 3, 'drag')
      mouse(term, row, gesture === 'release-drift' || gesture === 'gutter-motion' ? 3 : start, 'release')
      expect(term.visible().join('\n')).toContain('READABLE_BODY')
    } finally { tui.dispose() }
  })

  it('accepts a click while the same thought updates its preview', () => {
    const term = new ScrollingTerminal(100, 40), tui = new LocalTui(term, 'm', false)
    const thought = (text: string, seq: number) => tui.event(ev('assistant/message', { turn: 1, step: 1, message: { role: 'assistant', content: [
      { type: 'reasoning', text },
    ] } }, seq))
    try {
      tui.event(ev('turn/start', { turn: 1 }, 1))
      tui.setStatus('running')
      thought('First heading\nfirst body', 2)
      tui.applyStoredPrefs({ mouseInteraction: 'tui' })
      const row = term.visible().findIndex(line => line.includes('Thinking'))
      expect(row).toBeGreaterThanOrEqual(0)
      mouse(term, row, 2, 'press')
      thought('Latest heading\nLATEST_BODY', 3)
      tui.applyStoredPrefs({ mouseInteraction: 'tui' })
      mouse(term, row, 2, 'release')
      expect(term.visible().join('\n')).toContain('LATEST_BODY')
    } finally { tui.dispose() }
  })

  it('clicks thinking separately from the answer carried by the same block', () => {
    const term = new ScrollingTerminal(100, 40), tui = new LocalTui(term, 'm', false)
    try {
      tui.event(ev('turn/start', { turn: 1 }, 1))
      tui.setStatus('running')
      tui.event(ev('assistant/message', { turn: 1, step: 1, message: { role: 'assistant', content: [
        { type: 'reasoning', text: 'Latest heading\nTHOUGHT_BODY' },
        { type: 'text', text: 'Answer stays visible.' },
      ] } }, 2))
      tui.applyStoredPrefs({ mouseInteraction: 'tui' })
      click(term, 'Thinking')
      expect(term.visible().join('\n')).toContain('THOUGHT_BODY')
      click(term, 'Thinking')
      expect(term.visible().join('\n')).not.toContain('THOUGHT_BODY')
      expect(term.visible().join('\n')).toContain('Answer stays visible.')
    } finally { tui.dispose() }
  })
})
