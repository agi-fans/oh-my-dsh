import { Terminal } from '@xterm/headless'
import sharp from 'sharp'
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import { copyToClipboard } from '../input/clipboard.ts'
import { LocalTui } from './provider-local.ts'
import { tuiSettingItems } from '../views/settings-list.ts'
import { stripAnsi } from '../chrome/width.ts'
import { FakeTerminal, ScrollingTerminal, createHerdrRecorder, emulatedScreenRows, ev, flushAsyncPaste, press } from '../test-support/provider-local.ts'

describe('list-wide prompt actions', () => {
  it.each(['card', 'tree'] as const)('keeps list actions working with no match in %s', async presentation => {
    const term = new ScrollingTerminal(80, 24)
    const tui = new LocalTui(term, 'm', false)
    try {
      tui.restoreInput({ text: 'Preserve the draft 🐳', images: [] })
      const request = { title: 'Library', question: '', presentation, filterable: true, allowCustom: false,
        actions: [{ key: 'Alt+A', label: 'archive', valuePrefix: 'archive:' },
          { key: 'Alt+V', label: 'switch view', valuePrefix: 'view:', scope: 'list' as const }], options: [] }
      const pending = tui.prompt(request)
      const history = term.scrollback()
      press(term as never, 'no match\x1ba')
      expect(term.visible().join('\n')).toContain('Library')
      press(term as never, '\x1bv')
      expect(await pending).toBe('view:')
      expect(term.visible().join('\n')).toContain('Preserve the draft 🐳')
      expect(term.scrollback()).toEqual(history)
      const populated = tui.prompt({ ...request, options: [{ label: '中文会话 🐳', value: 'session-a' }] })
      press(term as never, '中文\x1ba')
      expect(await populated).toBe('archive:session-a')
      expect(term.visible().join('\n')).toContain('Preserve the draft 🐳')
    } finally { tui.dispose() }
  })
})

it.each(['kitty', 'none'] as const)('previews a draft then restores text, image bytes and raw-mode ownership (%s)', async protocol => {
  const data = await sharp({ create: { width: 40, height: 20, channels: 3, background: '#1569a5' } }).png().toBuffer()
  const term = new FakeTerminal()
  const tui = new LocalTui(term, 'm', false, 'dark', copyToClipboard, { imageProtocol: protocol, terminalProfile: 'direct',
    readClipboardImage: async () => ({ data, mediaType: 'image/png', name: '预览🐳.png' }) })
  try {
    const pending = tui.readInput()
    press(term, 'draft ')
    press(term, '\x16')
    await flushAsyncPaste()
    term.captured = ''
    press(term, '\x1bm')
    await vi.waitFor(() => expect(term.captured).toContain(protocol === 'kitty' ? 'a=T' : 'Inline images are unavailable'))
    if (protocol === 'kitty') {
      expect(term.captured).toContain('\x1b[16t')
      term.captured = ''
      press(term, '\x1b[6;12;12t')
      expect(term.captured).toContain('a=T')
      term.captured = ''
    }
    press(term, '\x1b')
    await vi.waitFor(() => expect(term.captured).toContain(protocol === 'kitty' ? '\x1b[?1049l' : 'draft'))
    if (protocol === 'kitty') expect(term.captured).toContain('a=d,d=I')
    expect(term.raw).toBe(true)
    press(term, '\r')
    expect(await pending).toMatchObject({ text: 'draft ', images: [{ data, mediaType: 'image/png' }] })
  } finally { tui.dispose() }
  expect(term.raw).toBe(false)
  expect(term.captured).not.toContain('\x1b[3J')
})

describe('live source readers', () => {
  it('freezes paused terminal output, resumes following and stops refreshes after abort', async () => {
    vi.useFakeTimers()
    const term = new FakeTerminal(), tui = new LocalTui(term, 'm', false), abort = new AbortController()
    let lines = Array.from({ length: 100 }, (_, at) => `row ${at + 1}`)
    // The tail view a live reader shows: the newest rows, re-read on every tick.
    const read = (): { text: string; totalLines: number; lineBegin: number; lineEnd: number; truncated: boolean } => {
      const count = 300
      const end = lines.length, start = Math.max(0, end - count)
      return { text: lines.slice(start, end).join('\n'), totalLines: lines.length, lineBegin: start, lineEnd: end, truncated: false }
    }
    const refresh = vi.fn((_following: boolean) => read())
    try {
      const answer = tui.prompt({ title: 'Terminal', question: 'Shell', presentation: 'document', notify: false,
        documentSource: read(), refreshDocumentSource: refresh, documentTail: true, signal: abort.signal, options: [{ label: 'Close' }] })
      press(term, '\x1b[H')
      term.captured = ''
      lines = [...lines, 'LATEST AFTER PAUSE']
      await vi.advanceTimersByTimeAsync(500)
      expect(refresh).toHaveBeenLastCalledWith(false)
      expect(term.captured).not.toContain('LATEST AFTER PAUSE')
      press(term, '\x1b[F')
      await vi.advanceTimersByTimeAsync(250)
      expect(refresh).toHaveBeenLastCalledWith(true)
      expect(term.captured).toContain('LATEST AFTER PAUSE')
      abort.abort()
      expect(await answer).toBeNull()
      const reads = refresh.mock.calls.length
      await vi.advanceTimersByTimeAsync(1000)
      expect(refresh).toHaveBeenCalledTimes(reads)
    } finally { tui.dispose(); vi.useRealTimers() }
  })

  it('preserves source anchors when older output is prepended', async () => {
    vi.useFakeTimers()
    const term = new FakeTerminal(), tui = new LocalTui(term, 'm', false)
    let source = { text: Array.from({ length: 60 }, (_, at) => `row ${at + 301}`).join('\n'), firstLine: 301 }
    const refresh = vi.fn(() => source)
    const position = vi.fn()
    try {
      const answer = tui.prompt({ title: 'Terminal', question: 'Shell', presentation: 'document', documentSource: source,
        refreshDocumentSource: refresh, onDocumentPosition: position, options: [{ label: 'Close' }] })
      press(term, '\x1b[H')
      source = { text: Array.from({ length: 360 }, (_, at) => `row ${at + 1}`).join('\n'), firstLine: 1 }
      term.captured = ''
      await vi.advanceTimersByTimeAsync(250)
      press(term, '\x03')
      expect(await answer).toBeNull()
      expect(position).toHaveBeenCalledWith(expect.objectContaining({ row: 300 }))
    } finally { tui.dispose(); vi.useRealTimers() }
  })

  it('searches pasted text in a reader without changing the composer draft', async () => {
    const term = new FakeTerminal(), tui = new LocalTui(term, 'm', false)
    try {
      tui.restoreInput({ text: 'draft', images: [] })
      const answer = tui.prompt({ title: 'File', question: 'source', presentation: 'document', documentSource: { text: 'first\nneedle 中文🐳\nlast' }, options: [{ label: 'Close' }] })
      press(term, '/')
      press(term, '\x1b[200~needle\x1b[201~')
      await flushAsyncPaste()
      press(term, '\r')
      expect(stripAnsi(term.captured)).toContain('1/1 matching lines')
      press(term, '\x03')
      expect(await answer).toBeNull()
      const submitted = tui.readInput()
      press(term, '\r')
      expect(await submitted).toMatchObject({ text: 'draft' })
    } finally { tui.dispose() }
  })

  it('yields a quiet document to a human question while retaining draft ownership', async () => {
    const term = new FakeTerminal(), tui = new LocalTui(term, 'm', false)
    const superseded = vi.fn()
    try {
      tui.restoreInput({ text: 'draft', images: [] })
      const reader = tui.prompt({ title: 'Terminal', question: 'Shell', presentation: 'document', notify: false,
        onSuperseded: superseded, documentSource: { text: 'output' }, options: [{ label: 'Close' }] })
      const question = tui.prompt({ title: 'Question', question: 'Continue?', options: [{ label: 'Yes' }] })
      expect(await reader).toBeNull()
      expect(superseded).toHaveBeenCalledOnce()
      press(term, '\r')
      expect(await question).toBe('Yes')
      const submitted = tui.readInput()
      press(term, '\r')
      expect(await submitted).toMatchObject({ text: 'draft' })
    } finally { tui.dispose() }
  })
})

it('reports parent completion while a running child is inspected, without applying it to the child view', () => {
  const term = new FakeTerminal(), recorder = createHerdrRecorder()
  const tui = new LocalTui(term, 'm', false, 'dark', copyToClipboard, { herdrReporter: recorder.reporter })
  try {
    tui.setStatus('running')
    tui.setInspectedSubagent({ id: 'child-1', label: 'Explore', phase: 'running', writable: false })
    tui.setStatus('running')
    tui.setStatus('idle', { root: true })
    expect(recorder.requests.at(-1)?.params.state).toBe('idle')
  } finally { tui.dispose() }
})

it('persists Mermaid source mode and refreshes the live reply after leaving Settings', async () => {
  const term = new FakeTerminal(), tui = new LocalTui(term, 'm', false)
  term.resize(80, 40)
  const persist = vi.fn()
  tui.setPrefsPersist(persist)
  const pending = tui.readline()
  try {
    tui.event(ev('assistant/message', { turn: 1, step: 1, message: { role: 'assistant', content: [
      { type: 'text', text: '```mermaid\ngraph TD\nA[First] --> B[Second]\n```' },
    ] } }, 1))
    expect(emulatedScreenRows(term.captured).map(stripAnsi).join('\n')).toContain('First')
    expect(emulatedScreenRows(term.captured).map(stripAnsi).join('\n')).not.toContain('-->')
    press(term, '/settings\r')
    const row = tuiSettingItems(tui.prefs()).findIndex(item => item.id === 'mermaidMode')
    press(term, '\t' + '\x1b[B'.repeat(row - tuiSettingItems(tui.prefs()).findIndex(item => item.id === 'theme')) + '\r')
    expect(persist.mock.calls[0]?.[0].mermaidMode).toBe('source')
    // Docked Settings keeps the live reply visible above the panel as soon as the mode flips.
    expect(emulatedScreenRows(term.captured).map(stripAnsi).join('\n')).toContain('A[First] --> B[Second]')
    press(term, '\x1b')
    await vi.waitFor(() => {
      const screen = emulatedScreenRows(term.captured).map(stripAnsi).join('\n')
      expect(screen).not.toContain('Mermaid in replies')
      expect(screen).toContain('A[First] --> B[Second]')
    })
    const restored = new LocalTui(new FakeTerminal(), 'm', false)
    try {
      restored.applyStoredPrefs(persist.mock.calls[0]![0])
      expect(restored.prefs().mermaidMode).toBe('source')
    } finally { restored.dispose() }
    press(term, 'ok\r')
    expect(await pending).toBe('ok')
  } finally { tui.dispose() }
})

it('transitions directly between multi-step plugin settings prompts without flashing Settings in between', async () => {
  const term = new FakeTerminal(), tui = new LocalTui(term, 'm', false)
  term.resize(80, 30)
  let step2: Promise<string | null> | undefined
  const unbind = tui.bindPluginSettings({
    entries: () => [{ id: 'shell', label: 'Shell', description: 'Shell limits', section: 'tools', fields: ['timeoutMs'] }],
    edit: async () => {
      const first = await tui.prompt({ title: 'Shell', question: 'Step one', allowCustom: false, notify: false, options: [{ label: 'Timeout', value: 'timeout' }] })
      if (first !== 'timeout') return
      step2 = tui.prompt({ title: 'Timeout', question: 'Step two', allowCustom: true, notify: false })
      await step2
    },
  })
  try {
    press(term, '/settings\r')
    // Switch to Plugins section and open Shell.
    press(term, '\t\r')
    await vi.waitFor(() => expect(emulatedScreenRows(term.captured).map(stripAnsi).join('\n')).toContain('Step one'))
    const beforeStep2 = term.captured.length
    press(term, '\r')
    await vi.waitFor(() => expect(emulatedScreenRows(term.captured).map(stripAnsi).join('\n')).toContain('Step two'))
    const between = stripAnsi(term.captured.slice(beforeStep2))
    expect(between).not.toContain('╭─ Settings')
    expect(between).not.toContain('🐳')
    press(term, '\x1b')
    await vi.waitFor(() => expect(emulatedScreenRows(term.captured).map(stripAnsi).join('\n')).toContain('╭─ Settings'))
  } finally { await unbind(); tui.dispose() }
})

it('transitions directly between multi-step slash prompts launched from Settings without flashing Settings', async () => {
  const term = new FakeTerminal(), tui = new LocalTui(term, 'm', false)
  term.resize(80, 30)
  tui.setCommands([{ name: 'model', description: 'Choose model' }])
  const pending = tui.readInput()
  try {
    press(term, '/settings\r')
    // Models tab -> Enter opens /model.
    press(term, '\t\r')
    const submitted = await pending
    expect(submitted?.text).toBe('/model')
    const flow = (async () => {
      const first = await tui.prompt({ title: 'Model', question: 'Pick model', allowCustom: false, notify: false, options: [{ label: 'deepseek-chat' }] })
      if (first === null) return
      await tui.prompt({ title: 'Effort', question: 'Pick effort', allowCustom: false, notify: false, options: [{ label: 'high' }] })
    })()
    await vi.waitFor(() => expect(emulatedScreenRows(term.captured).map(stripAnsi).join('\n')).toContain('Pick model'))
    const beforeStep2 = term.captured.length
    press(term, '\r')
    await vi.waitFor(() => expect(emulatedScreenRows(term.captured).map(stripAnsi).join('\n')).toContain('Pick effort'))
    const between = stripAnsi(term.captured.slice(beforeStep2))
    expect(between).not.toContain('╭─ Settings')
    expect(between).not.toContain('🐳')
    press(term, '\r')
    await flow
    await vi.waitFor(() => expect(emulatedScreenRows(term.captured).map(stripAnsi).join('\n')).toContain('╭─ Settings'))
  } finally { tui.dispose() }
})

it.each([false, true])('retains checked models across filtering and saves an explicit empty selection (color=%s)', async color => {
  const term = new FakeTerminal()
  const tui = new LocalTui(term, 'm', color)
  try {
    const request = { title: 'Models', question: '', presentation: 'card' as const, filterable: true, multiSelect: true, allowEmptySelection: true, initialValues: ['a'], allowCustom: false,
      options: [{ label: 'Alpha', value: 'a' }, { label: 'Beta', value: 'b' }] }
    const pending = tui.prompt(request)
    press(term, 'Beta')
    press(term, ' ')
    press(term, '\r')
    await expect(pending).resolves.toBe('a, b')
    const empty = tui.prompt(request)
    press(term, ' ')
    press(term, '\r')
    await expect(empty).resolves.toBe('')
    const input = tui.readline()
    press(term, 'normal input\r')
    await expect(input).resolves.toBe('normal input')
  } finally { tui.dispose() }
})

it('detects program-status support, reports root outcomes, preserves editor input and clears on exit', async () => {
  vi.useFakeTimers()
  const term = new FakeTerminal(), tui = new LocalTui(term, 'm', false)
  try {
    tui.applyStoredPrefs({ theme: 'dark', colors: false, notifications: 'always' })
    tui.setSession({ id: 'root', title: 'Fix parser', recent: [] })
    expect(term.captured).toContain('\x1b]7501;?\x1b\\')
    expect(term.captured).not.toContain('state=idle:app=omdsh')
    press(term, '\x1b]7501;?')
    press(term, '\x1b\\')
    tui.setStatus('running', { root: true })
    expect(term.captured).toContain('state=working:app=omdsh')
    const question = tui.prompt({ title: 'Approval required', question: 'private body', options: [{ label: 'Allow' }] })
    await vi.advanceTimersByTimeAsync(30)
    expect(term.captured).toContain('state=blocked:app=omdsh')
    tui.event(ev('turn/start', { turn: 1 }, 1))
    tui.setStatus('idle', { root: true, outcome: 'error' })
    press(term, '\x1b')
    await vi.advanceTimersByTimeAsync(100)
    await expect(question).resolves.toBeNull()
    tui.event(ev('turn/end', { turn: 1, reason: { kind: 'error', error: { code: 'test', message: 'private error' } } }, 2))
    await vi.advanceTimersByTimeAsync(30)
    expect(term.captured).toContain('state=error:app=omdsh')
    const input = tui.readline()
    press(term, 'normal input\r')
    await expect(input).resolves.toBe('normal input')
    tui.setSession({ id: 'new-root', recent: [] })
    expect(term.captured).toContain('state=idle:app=omdsh')
    tui.applyStoredPrefs({ theme: 'dark', colors: false, terminalTitle: 'off', terminalState: 'off' })
    expect(term.captured).toContain('state=clear:app=omdsh')
  } finally { await tui.dispose(); vi.useRealTimers() }
})

it.each([[false, true], [true, false]])('emits no terminal protocol when stdin TTY=%s and stdout TTY=%s', async (inputTTY, outputTTY) => {
  const term = new FakeTerminal()
  term.input.isTTY = inputTTY; term.output.isTTY = outputTTY
  const tui = new LocalTui(term, 'm', false)
  tui.applyStoredPrefs({ theme: 'dark', colors: false, terminalTitle: 'status', terminalState: 'on' })
  tui.setSession({ id: 'pipe-root', title: 'Pipe test', recent: [] })
  tui.setStatus('running', { root: true })
  tui.notice('Plain output')
  await tui.dispose()
  expect(term.captured).toContain('Plain output')
  expect(term.captured).not.toContain('\x1b')
  expect(term.raw).toBe(false)
})

it('keeps unsupported terminals quiet and supports explicit state enablement and cleanup', async () => {
  const term = new FakeTerminal(), tui = new LocalTui(term, 'm', false, 'dark', copyToClipboard, { deferInitialRender: true })
  tui.applyStoredPrefs({ theme: 'dark', colors: false, terminalTitle: 'off', terminalState: 'off' })
  expect(term.captured).not.toContain('\x1b]2;')
  expect(term.captured).not.toContain('\x1b]7501;')
  tui.applyStoredPrefs({ theme: 'dark', colors: false, terminalTitle: 'status', terminalState: 'auto' })
  tui.setStatus('running', { root: true })
  expect(term.captured).toContain('Working')
  expect(term.captured).not.toContain('state=working:app=omdsh')
  tui.applyStoredPrefs({ theme: 'dark', colors: false, terminalTitle: 'status', terminalState: 'on' })
  expect(term.captured).toContain('state=working:app=omdsh')
  expect(term.captured).toContain('\x1b]2;\x07')
  tui.setInspectedSubagent({ id: 'child', label: 'Child', phase: 'running', writable: false })
  tui.setStatus('idle')
  expect(term.captured).not.toContain('state=idle:app=omdsh')
  tui.setStatus('idle', { root: true, outcome: 'completed' })
  expect(term.captured).toContain('state=done:app=omdsh')
  const completedAt = term.captured.lastIndexOf('state=done:app=omdsh')
  tui.setStatus('running')
  expect(term.captured.slice(completedAt)).not.toContain('state=working:app=omdsh')
  await tui.dispose()
  expect(term.captured).toContain('\x1b]2;\x07')
  expect(term.captured).toContain('state=clear:app=omdsh')
})

it.each(['status', 'workspace'] as const)('keeps the %s title on the root directory while child completion follows the inspected directory', async terminalTitle => {
  const directory = mkdtempSync(join(tmpdir(), 'omdsh-inspected-title-'))
  const root = join(directory, 'root-workspace')
  const child = join(directory, 'child-workspace')
  const moved = join(directory, 'moved-root')
  for (const path of [root, child, moved]) mkdirSync(path)
  const term = new FakeTerminal()
  const listed: string[] = []
  const tui = new LocalTui(term, 'm', false, 'dark', async () => {}, { cwd: root, listDir: dir => { listed.push(dir); return [] } })
  const title = () => term.captured.match(/\x1b\]2;[^\x07]*\x07/g)?.at(-1)
  try {
    tui.applyStoredPrefs({ terminalTitle })
    tui.setSession({ id: 'root', recent: [] })
    tui.setWorkingDirectory(root, { root: true })
    tui.setStatus('running', { root: true })
    const rootTitle = title()
    tui.setWorkingDirectory(child, { root: false })
    expect(title()).toBe(rootTitle)
    tui.setInspectedSubagent({ id: 'child', label: 'Child', phase: 'waiting', writable: true })
    tui.setStatus('idle')
    expect(title()).toBe(rootTitle)
    tui.setWorkingDirectory(moved, { root: true })
    expect(title()).toContain('Working · moved-root · omdsh')
    const input = tui.readline()
    press(term, '@./')
    expect(listed.at(-1)).toBe(child)
    expect(title()).not.toContain('child-workspace')
    press(term, '\x03')
    tui.setInspectedSubagent(undefined)
    press(term, '@./')
    expect(listed.at(-1)).toBe(moved)
    press(term, '\x03\x03')
    await input
  } finally { await tui.dispose(); rmSync(directory, { recursive: true, force: true }) }
})

it('restores a Ctrl+C cleared draft with Ctrl+- and stashes/restores drafts with Ctrl+S across a submission', async () => {
  const term = new FakeTerminal(), tui = new LocalTui(term, 'm', false)
  try {
    const first = tui.readline()
    press(term, 'long draft in progress')
    press(term, '\x03') // Ctrl+C clears composer
    press(term, '\x1f') // Ctrl+- restores cleared draft
    press(term, '\x13') // Ctrl+S stashes the draft
    expect(emulatedScreenRows(term.captured).map(stripAnsi).join('\n')).toContain('Stashed composer draft')
    press(term, 'quick side question\r')
    await expect(first).resolves.toBe('quick side question')
    // Stashed draft is automatically restored into the composer after submitting the intervening prompt
    const second = tui.readline()
    press(term, '\r')
    await expect(second).resolves.toBe('long draft in progress')
  } finally { await tui.dispose() }
})

it('recalls the latest queued submission into the composer on Alt+Up and guards armed prompts against accidental Enter', async () => {
  vi.useFakeTimers()
  const term = new FakeTerminal(), tui = new LocalTui(term, 'm', false)
  try {
    // Submit while no readInput() is waiting so it enters the local queue, then recall with Alt+Up
    press(term, 'queued follow-up\r')
    press(term, 'unsent draft')
    press(term, '\x1b[1;3A') // Alt+Up recalls the queued submission even when composer has a draft
    const first = tui.readline()
    press(term, ' edited\r')
    await expect(first).resolves.toBe('queued follow-up edited')
    const second = tui.readline()
    await expect(second).resolves.toBe('unsent draft')

    let settled = false
    const approval = tui.prompt({
      title: 'Approval required',
      question: 'Run command?',
      options: [{ label: 'Allow once', value: 'approved' }, { label: 'Reject', value: 'rejected' }],
      allowCustom: false,
      armMs: 500,
    }).then(val => { settled = true; return val })
    // Pressing Enter during the 500ms arming window is ignored
    press(term, '\r')
    expect(settled).toBe(false)
    await vi.advanceTimersByTimeAsync(500)
    press(term, '\r')
    await expect(approval).resolves.toBe('approved')
  } finally {
    vi.useRealTimers()
    await tui.dispose()
  }
})
