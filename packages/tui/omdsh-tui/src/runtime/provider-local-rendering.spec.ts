import { Terminal } from '@xterm/headless'
import * as editorDiscovery from '../input/editor-discovery.ts'
import * as externalEditor from '../input/external-editor.ts'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { PassThrough } from 'node:stream'
import { describe, expect, it, vi } from 'vitest'
import { AttachmentId } from '@deepseek-ai/dsh-attachment'
import { type SessionEvent } from '@deepseek-ai/dsh-session'
import { copyToClipboard } from '../input/clipboard.ts'
import { LocalTui, type TerminalLike } from './provider-local.ts'
import { tuiSettingItems } from '../views/settings-list.ts'
import { stripAnsi } from '../chrome/width.ts'
import { FakeTerminal, PNG_1X1, ev, flushAsyncPaste, press } from '../test-support/provider-local.ts'

describe('LocalTui (plain)', () => {
  it('leaves progress pending on input lines until the operation finishes', async () => {
    const term = new FakeTerminal()
    term.input.isTTY = false
    term.output.isTTY = false
    const tui = new LocalTui(term, 'm', false)
    const done = new AbortController()
    const settled = vi.fn()
    try {
      const pending = tui.prompt({ title: 'Install plugin', question: 'demo', presentation: 'progress', signal: done.signal })
      void pending.then(settled)
      press(term, '\n')
      await flushAsyncPaste()
      expect(settled).not.toHaveBeenCalled()
      done.abort()
      await expect(pending).resolves.toBeNull()
    } finally { tui.dispose() }
  })
  it('reads lines from a non-tty stream and quits on EOF', async () => {
    const term = new FakeTerminal()
    term.input.isTTY = false
    term.output.isTTY = false
    const tui = new LocalTui(term, 'm', false)
    const first = tui.readline()
    press(term, 'hello\n')
    expect(await first).toBe('hello')
    const second = tui.readline()
    term.input.end()
    expect(await second).toBe(null)
    tui.dispose()
  })

  it('routes a human-interaction answer before the outstanding runner readline', async () => {
    const term = new FakeTerminal()
    term.input.isTTY = false
    term.output.isTTY = false
    const tui = new LocalTui(term, 'm', false)
    const runnerLine = tui.readline()
    const answer = tui.prompt({ title: 'Approval', question: 'Continue?' })
    press(term, 'yes\n')
    expect(await answer).toBe('yes')
    press(term, 'next prompt\n')
    expect(await runnerLine).toBe('next prompt')
    tui.dispose()
  })

  it('prints prompt summaries in plain mode', async () => {
    const term = new FakeTerminal()
    term.input.isTTY = false
    term.output.isTTY = false
    const tui = new LocalTui(term, 'm', false)
    try {
      const pending = tui.prompt({
        title: 'Computer use', question: '', allowCustom: false,
        summary: [{ label: 'Status', value: 'Enabled', tone: 'success' }],
        detail: 'Ready.',
        options: [{ label: 'Back', value: 'back' }],
      })
      expect(term.captured).toContain('Status: Enabled')
      press(term, '1\n')
      await expect(pending).resolves.toBe('back')
    } finally { tui.dispose() }
  })

  it('prints settled blocks only', async () => {
    const term = new FakeTerminal()
    term.input.isTTY = false
    term.output.isTTY = false
    const tui = new LocalTui(term, 'm', false)
    tui.event(ev('user/message', { source: { kind: 'user' }, content: [{ type: 'text', text: 'q' }] }, 1))
    tui.streamDelta({ turn: 1, step: 1, chunk: { type: 'text-delta', index: 0, text: 'partial' } })
    expect(term.captured).toContain('q')
    expect(term.captured).not.toContain('partial')
    tui.event(ev('assistant/message', {
      turn: 1,
      step: 1,
      message: { content: [{ type: 'text', text: 'final' }] },
      stream: [],
    }, 3))
    expect(term.captured).toContain('final')
    tui.dispose()
  })

  it('prints the full tool body in plain mode', () => {
    const term = new FakeTerminal()
    term.input.isTTY = false
    term.output.isTTY = false
    const tui = new LocalTui(term, 'm', false)
    const output = Array.from({ length: 14 }, (_, i) => 'plain-line-' + i).join('\n')
    tui.event(ev('tool/call', { callId: 'call-1', name: 'bash', arguments: '{}' }, 1))
    tui.event(ev('tool/result', {
      message: { role: 'tool', toolCallId: 'call-1', content: [{ type: 'text', text: output }] },
    }, 2))
    expect(term.captured).toContain('plain-line-13')
    expect(term.captured).not.toContain('ctrl+o')
    tui.dispose()
  })
})

describe('document and file interaction', () => {
  it('toggles wrapping, pans with Alt arrows and retains reading position without consuming a draft', async () => {
    const term = new FakeTerminal(), tui = new LocalTui(term, 'm', false)
    const position = vi.fn()
    try {
      press(term, 'draft')
      await flushAsyncPaste()
      const source = { text: 'left ' + '中文🐳'.repeat(40) + ' right', language: 'ts' }
      const answer = tui.prompt({ title: 'File', question: 'a.ts', presentation: 'document', documentSource: source,
        onDocumentPosition: position, options: [{ label: 'Files' }, { label: 'Open' }] })
      press(term, 'w')
      press(term, '\x1b[1;3C')
      press(term, '\x1b[C')
      press(term, '\r')
      expect(await answer).toBe('Open')
      expect(position).toHaveBeenLastCalledWith({ row: 0, wrap: 0, query: '', wordWrap: false, column: 8 })
      const reopened = tui.prompt({ title: 'File', question: 'a.ts', presentation: 'document', documentSource: source,
        documentPosition: position.mock.calls.at(-1)![0], onDocumentPosition: position, options: [{ label: 'Close' }] })
      press(term, '\x1b[1;3D')
      press(term, '\r')
      await reopened
      expect(position).toHaveBeenLastCalledWith({ row: 0, wrap: 0, query: '', wordWrap: false, column: 0 })
      const input = tui.readInput()
      press(term, '\r')
      expect(await input).toEqual({ text: 'draft', images: [] })
      expect(term.captured).not.toContain('\x1b[3J')
    } finally { tui.dispose() }
  })
  it.each([false, true])('searches source lines, cycles through bottom matches and restores the composer (color=%s)', async color => {
    const term = new FakeTerminal(), tui = new LocalTui(term, 'm', color)
    const position = vi.fn()
    try {
      press(term, 'draft 中文🐳')
      await flushAsyncPaste()
      const text = Array.from({ length: 60 }, (_, at) => at === 20 || at === 59 ? `literal [a.*] ${at}` : `line ${at}`).join('\n')
      const answer = tui.prompt({ title: 'Review', question: 'a.txt', presentation: 'document', documentSource: { text },
        onDocumentPosition: position, options: [{ label: 'Editor', value: 'editor' }], actions: [{ key: 'e', label: 'editor', valuePrefix: 'editor' }] })
      press(term, '/')
      press(term, '[a.*]')
      await flushAsyncPaste()
      press(term, '\r')
      let mark = term.captured.length
      press(term, '\x0e')
      expect(stripAnsi(term.captured.slice(mark))).toContain('2/2 matching lines')
      mark = term.captured.length
      press(term, '\x0e')
      expect(stripAnsi(term.captured.slice(mark))).toContain('1/2 matching lines')
      mark = term.captured.length
      press(term, '\x10')
      expect(stripAnsi(term.captured.slice(mark))).toContain('2/2 matching lines')
      press(term, 'E')
      await flushAsyncPaste()
      expect(await answer).toBe('editor')
      expect(position).toHaveBeenCalledWith({ row: expect.any(Number), wrap: 0, query: '[a.*]' })
      const input = tui.readInput()
      press(term, '\r')
      expect(await input).toEqual({ text: 'draft 中文🐳', images: [] })
      expect(term.captured).not.toContain('\x1b[3J')
    } finally { tui.dispose() }
  })

  it('keeps invalid line input editable, cancels search without dismissing, and retains source anchors on resize', async () => {
    const term = new FakeTerminal(), tui = new LocalTui(term, 'm', false), abort = new AbortController()
    const position = vi.fn(), settled = vi.fn()
    try {
      const text = Array.from({ length: 100 }, (_, at) => `row ${at + 1} ${'中文🐳 '.repeat(12)}`).join('\n')
      const answer = tui.prompt({ title: 'Review', question: 'a.txt', presentation: 'document', documentSource: { text },
        signal: abort.signal, onDocumentPosition: position, options: [{ label: 'Files' }] })
      void answer.then(settled)
      press(term, 'G')
      await flushAsyncPaste()
      press(term, '0\r')
      await flushAsyncPaste()
      expect(stripAnsi(term.captured)).toContain('Enter a line number in this file.')
      expect(settled).not.toHaveBeenCalled()
      press(term, '\x15')
      press(term, '42\r')
      await flushAsyncPaste()
      expect(stripAnsi(term.captured)).toContain('Line 42/100')
      let mark = term.captured.length
      term.resize(100, 24)
      expect(stripAnsi(term.captured.slice(mark))).toContain('Line 42/100')
      press(term, '/')
      press(term, 'row 99')
      await flushAsyncPaste()
      press(term, '\x1b[27u')
      await flushAsyncPaste()
      expect(settled).not.toHaveBeenCalled()
      mark = term.captured.length
      press(term, '\x1b[B\x1b[B\x1b[B')
      expect(stripAnsi(term.captured.slice(mark))).toContain('Line 43/100')
      abort.abort()
      expect(await answer).toBeNull()
      expect(position.mock.calls[0]?.[0]).toMatchObject({ row: 42, query: '' })
      expect(term.raw).toBe(true)
    } finally { tui.dispose() }
  })

  it('jumps through retained diff hunks and uses new-file line numbers', async () => {
    const term = new FakeTerminal(), tui = new LocalTui(term, 'm', false)
    const position = vi.fn()
    try {
      const source = { diff: true, text: '@@ -1,30 +1,30 @@\n' + Array.from({ length: 30 }, (_, at) => ` context ${at}`).join('\n') + '\n@@ -80,2 +90,2 @@\n-old\n+new\n end\n' }
      const answer = tui.prompt({ title: 'Diff', question: 'a.ts', presentation: 'document', documentSource: source,
        onDocumentPosition: position, options: [{ label: 'Files' }] })
      press(term, ']')
      await flushAsyncPaste()
      let mark = term.captured.length
      press(term, ']')
      await flushAsyncPaste()
      expect(stripAnsi(term.captured.slice(mark))).toContain('Diff row 1/35')
      press(term, 'G')
      await flushAsyncPaste()
      press(term, '50\r')
      await flushAsyncPaste()
      expect(stripAnsi(term.captured)).toContain('Enter a new-file line shown in this diff.')
      press(term, '\x15')
      press(term, '90\r')
      await flushAsyncPaste()
      press(term, '\r')
      expect(await answer).toBe('Files')
      expect(position).toHaveBeenCalledWith({ row: expect.any(Number), wrap: 0, query: '' })
    } finally { tui.dispose() }
  })

  it('keeps browsing quiet while attention notifications remain enabled for questions', async () => {
    const term = new FakeTerminal(), tui = new LocalTui(term, 'm', false)
    try {
      tui.applyStoredPrefs({ theme: 'dark', colors: false, motion: 'off', expandTools: false,
        notifications: 'always' })
      const before = term.captured.length
      const document = tui.prompt({ title: 'File', question: 'File', presentation: 'document', notify: false, options: [{ label: 'Files' }] })
      press(term, '\r')
      await document
      expect(term.captured.slice(before)).not.toMatch(/\x1b\]9;(?!4;)/u)
      const question = tui.prompt({ title: 'Question', question: 'Input required', options: [{ label: 'Yes' }] })
      await new Promise(resolve => setTimeout(resolve, 40))
      expect(term.captured.slice(before)).toContain('\x1b]9;')
      press(term, '\r')
      await question
    } finally { tui.dispose() }
  })
  it.each(['Files', 'Previous', 'Next', 'Open', 'Editor'])('activates the document %s button with Tab and Enter', async label => {
    const term = new FakeTerminal(), tui = new LocalTui(term, 'm', false)
    try {
      const labels = ['Files', 'Previous', 'Next', 'Open', 'Editor']
      const answer = tui.prompt({ title: 'File', question: 'test.txt', presentation: 'document', detail: 'Content',
        options: labels.map(label => ({ label, value: label.toLowerCase() })) })
      press(term, '\t'.repeat(labels.indexOf(label)) + '\r')
      expect(await answer).toBe(label.toLowerCase())
    } finally { tui.dispose() }
  })

  it.each(['N', 'P', 'O', 'E'])('accepts the displayed uppercase document shortcut %s', async key => {
    const term = new FakeTerminal(), tui = new LocalTui(term, 'm', false)
    const settled = vi.fn()
    try {
      const answer = tui.prompt({ title: 'File', question: 'test.txt', presentation: 'document', detail: 'Content',
        options: [{ label: 'Files', value: 'files' }], actions: [{ key: key.toLowerCase(), label: 'Action', valuePrefix: 'action' }] })
      void answer.then(settled)
      press(term, key)
      await flushAsyncPaste()
      expect(settled).toHaveBeenCalledWith('action')
    } finally { tui.dispose() }
  })

  it.each([false, true])('returns document actions directly and restores the composer (color=%s)', async color => {
    const term = new FakeTerminal(), tui = new LocalTui(term, 'm', color)
    try {
      press(term, 'draft')
      const answer = tui.prompt({ title: 'Review', question: 'File', presentation: 'document', detail: '# File\n\nContent',
        options: [{ label: 'Files', value: 'files' }, { label: 'Open', value: 'open' }], allowCustom: false })
      press(term, '\t\r')
      expect(await answer).toBe('open')
      expect(stripAnsi(term.captured)).not.toContain('Revision feedback')
      const submission = tui.readInput()
      press(term, '\r')
      expect(await submission).toEqual({ text: 'draft', images: [] })
    } finally { tui.dispose() }
  })

  it('refreshes live documents and releases the refresh timer on cancellation', async () => {
    vi.useFakeTimers()
    const term = new FakeTerminal(), tui = new LocalTui(term, 'm', false), abort = new AbortController()
    let text = 'Before'
    const refresh = vi.fn(() => text)
    try {
      const answer = tui.prompt({ title: 'Terminal', question: 'Shell', presentation: 'document', detail: text, refreshDocument: refresh,
        documentTail: true, signal: abort.signal, options: [{ label: 'Input' }] })
      text = 'After'
      await vi.advanceTimersByTimeAsync(250)
      expect(stripAnsi(term.captured)).toContain('After')
      abort.abort()
      expect(await answer).toBeNull()
      const count = refresh.mock.calls.length
      await vi.advanceTimersByTimeAsync(1000)
      expect(refresh).toHaveBeenCalledTimes(count)
      expect(term.raw).toBe(true)
    } finally { tui.dispose(); vi.useRealTimers() }
  })

  it('stages a reference-only file draft and preserves it through a document prompt', async () => {
    const term = new FakeTerminal(), tui = new LocalTui(term, 'm', false)
    const ref = { attachmentId: AttachmentId('file:test'), name: 'report.txt', bytes: 12 }
    try {
      tui.stageFileAttachment(ref)
      const answer = tui.prompt({ title: 'Review', question: 'File', presentation: 'document', detail: 'Content', options: [{ label: 'Back' }] })
      press(term, '\x1b')
      expect(await answer).toBeNull()
      const submission = tui.readInput()
      press(term, 'Review this\r')
      expect(await submission).toEqual({ text: 'Review this', images: [], files: [ref],
        segments: [{ kind: 'file', index: 0 }, { kind: 'text', text: 'Review this' }] })
    } finally { tui.dispose() }
  })
})

it('restores raw input after a file editor fails without erasing terminal history', () => {
  const term = new FakeTerminal(), tui = new LocalTui(term, 'm', false)
  const raw = vi.spyOn(term.input, 'setRawMode')
  vi.stubEnv('VISUAL', '/omdsh-missing-editor-command')
  try {
    const before = term.captured.length
    expect(() => tui.openFileInEditor('/unused/file.txt')).toThrow()
    expect(raw.mock.calls).toEqual([[false], [true]])
    expect(term.raw).toBe(true)
    expect(term.captured.slice(before)).not.toContain('\x1b[3J')
  } finally { tui.dispose(); vi.unstubAllEnvs() }
})

it('lets lowercase filename filtering coexist with Shift+P deliverable navigation', async () => {
  const term = new FakeTerminal(), tui = new LocalTui(term, 'm', false)
  try {
    const answer = tui.prompt({ title: 'Files · /workspace', question: '/workspace', presentation: 'card',
      filterable: true, allowCustom: false, options: [{ label: '../', value: '/above' }, { label: 'package.json', value: '/workspace/package.json' }],
      actions: [{ key: 'P', label: 'deliverables', valuePrefix: 'present:' }] })
    press(term, 'p\r')
    expect(await answer).toBe('/workspace/package.json')
    const deliverables = tui.prompt({ title: 'Files', question: '/workspace', presentation: 'card', filterable: true,
      options: [{ label: '../', value: '/above' }], actions: [{ key: 'P', label: 'deliverables', valuePrefix: 'present:' }] })
    press(term, 'P')
    expect(await deliverables).toBe('present:/above')
  } finally { tui.dispose() }
})

it('persists the selected editor and uses it for both file and prompt editing', async () => {
  const choices = vi.spyOn(editorDiscovery, 'discoverEditors').mockReturnValue([
    { id: 'auto', label: 'Auto (VS Code)' }, { id: 'code', label: 'VS Code' },
  ])
  const fileEditor = vi.spyOn(externalEditor, 'editFileExternally').mockImplementation(() => {})
  const promptEditor = vi.spyOn(externalEditor, 'editExternally').mockReturnValue('saved prompt')
  const term = new FakeTerminal(), tui = new LocalTui(term, 'm', false)
  const persist = vi.fn()
  tui.setPrefsPersist(persist)
  const pending = tui.readline()
  try {
    press(term, '/settings\r')
    press(term, '\t' + '\x1b[B'.repeat(tuiSettingItems(tui.prefs()).findIndex(item => item.id === 'editor') - tuiSettingItems(tui.prefs()).findIndex(item => item.id === 'theme')) + '\r')
    expect(persist.mock.calls[0]?.[0].editor).toBe('code')
    press(term, '\x1b')
    tui.openFileInEditor('/workspace/a.ts')
    expect(fileEditor).toHaveBeenCalledWith('/workspace/a.ts', 'code')
    press(term, '\x18')
    expect(promptEditor).toHaveBeenCalledWith('', 'code')
    expect(term.raw).toBe(true)
    press(term, '\r')
    expect(await pending).toBe('saved prompt')
    expect(term.captured).not.toContain('\x1b[3J')
    const second = new LocalTui(new FakeTerminal(), 'm', false)
    try {
      second.applyStoredPrefs(persist.mock.calls[0]?.[0])
      expect(second.prefs().editor).toBe('code')
      second.openFileInEditor('/workspace/b.ts')
      expect(fileEditor).toHaveBeenLastCalledWith('/workspace/b.ts', 'code')
    } finally { second.dispose() }
  } finally { tui.dispose(); choices.mockRestore(); fileEditor.mockRestore(); promptEditor.mockRestore() }
})

describe('composer paste and steering', () => {
  const source = Array.from({ length: 12 }, (_, i) => `line ${i} 中文 🐳`).join('\n')
  it('keeps folded original text through browsing prompts, copying, and queue editing', async () => {
    const term = new FakeTerminal(), copied: string[] = []
    const tui = new LocalTui(term, 'm', false, 'dark', value => { copied.push(value) })
    try {
      press(term, '\x1b[200~' + source + '\x1b[201~')
      await flushAsyncPaste()
      expect(stripAnsi(term.captured)).toContain('[Pasted #1: 12 lines]')
      const question = tui.prompt({ question: 'Confirm', options: [{ label: 'Yes' }] })
      press(term, '\r')
      await question
      press(term, '\x1bc')
      await flushAsyncPaste()
      expect(copied).toEqual([source])
      press(term, '\r')
      press(term, '\x1b[A\r')
      expect((await tui.readInput())?.text).toBe(source)
    } finally { tui.dispose() }
  })

  it('expands the folded block for editing and retains original text on undo', async () => {
    const term = new FakeTerminal(), tui = new LocalTui(term, 'm', false)
    try {
      press(term, '\x1b[200~' + source + '\x1b[201~')
      await flushAsyncPaste()
      press(term, '\x1bi!\x1f\r')
      expect((await tui.readInput())?.text).toBe(source)
    } finally { tui.dispose() }
  })

  it('keeps pasted slash-prefixed source literal through queued draft restoration', async () => {
    const term = new FakeTerminal(), tui = new LocalTui(term, 'm', false)
    const original = '/clear\n' + source
    try {
      press(term, '\x1b[200~' + original + '\x1b[201~')
      await flushAsyncPaste()
      press(term, '\r')
      const submission = await tui.readInput()
      expect(submission).toMatchObject({ text: original, literal: true })
      tui.restoreInput(submission!)
      press(term, '\r')
      expect(await tui.readInput()).toMatchObject({ text: original, literal: true })
    } finally { tui.dispose() }
  })

  it('guards legacy multiline paste and submits only after a later intentional Enter', async () => {
    vi.useFakeTimers()
    const term = new FakeTerminal(), tui = new LocalTui(term, 'm', false)
    try {
      const received = vi.fn()
      const pending = tui.readInput().then(received)
      press(term, 'first line\rsecond line\r')
      await vi.advanceTimersByTimeAsync(100)
      expect(received).not.toHaveBeenCalled()
      press(term, '\r')
      await pending
      expect(received.mock.calls[0]?.[0]?.text).toBe('first line\nsecond line\n')
    } finally { tui.dispose(); vi.useRealTimers() }
  })

  it('can disable legacy detection without disabling explicit paste safety', async () => {
    const term = new FakeTerminal(), tui = new LocalTui(term, 'm', false)
    try {
      tui.applyStoredPrefs({ theme: 'dark', colors: false, pasteProtection: false })
      press(term, 'one\rtwo\r')
      expect((await tui.readInput())?.text).toBe('one')
      expect((await tui.readInput())?.text).toBe('two')
      press(term, '\x1b[200~a\nb\x1b[201~')
      await flushAsyncPaste()
      press(term, '\r')
      expect((await tui.readInput())?.text).toBe('a\nb')
    } finally { tui.dispose() }
  })

  it('persists the busy Enter setting through its own field', async () => {
    const term = new FakeTerminal(), tui = new LocalTui(term, 'm', false)
    const persist = vi.fn()
    tui.setPrefsPersist(persist)
    try {
      press(term, '/settings\rSend behavior while busy\x1b[C')
      await flushAsyncPaste()
      expect(tui.prefs().busyEnter).toBe('steer')
      expect(persist).toHaveBeenCalledWith(expect.objectContaining({ busyEnter: 'steer' }), [{ op: 'set', path: ['busyEnter'], value: 'steer' }])
    } finally { tui.dispose() }
  })

  it('keeps command delivery ordinary and recalled follow-ups queued under Steer preference', async () => {
    const term = new FakeTerminal(), tui = new LocalTui(term, 'm', false)
    try {
      tui.applyStoredPrefs({ theme: 'dark', colors: false, busyEnter: 'steer' })
      tui.setStatus('running')
      press(term, '!echo hello\r')
      expect(await tui.readInput()).toEqual({ text: '!echo hello', images: [] })
      press(term, 'queued task\x1b\r\x1b[A\r')
      expect(await tui.readInput()).toMatchObject({ text: 'queued task', delivery: 'queue' })
      press(term, '/literal guidance\x1bs')
      expect(await tui.readInput()).toMatchObject({ text: '/literal guidance', delivery: 'steer', literal: true })
    } finally { tui.dispose() }
  })

  it.each(['queue', 'steer'] as const)('freezes %s delivery and keeps explicit shortcuts independent', async busyEnter => {
    const term = new FakeTerminal(), tui = new LocalTui(term, 'm', false)
    try {
      tui.applyStoredPrefs({ theme: 'dark', colors: false, busyEnter })
      tui.setStatus('running')
      press(term, 'default message\r')
      tui.applyStoredPrefs({ theme: 'dark', colors: false, busyEnter: busyEnter === 'queue' ? 'steer' : 'queue' })
      expect(await tui.readInput()).toMatchObject({ text: 'default message', delivery: busyEnter })
      press(term, 'correct course\x1bs')
      expect(await tui.readInput()).toMatchObject({ text: 'correct course', delivery: 'steer' })
      press(term, 'next task\x1b\r')
      expect(await tui.readInput()).toMatchObject({ text: 'next task', delivery: 'queue' })
      expect(stripAnsi(term.captured)).toContain('Enter: Steer')
    } finally { tui.dispose() }
  })

  it('keeps an idle steering draft and uses ordinary Enter even with Steer preference', async () => {
    const term = new FakeTerminal(), tui = new LocalTui(term, 'm', false)
    try {
      tui.applyStoredPrefs({ theme: 'dark', colors: false, busyEnter: 'steer' })
      press(term, 'keep my text\x1bs')
      expect(stripAnsi(term.captured)).toContain('active turn')
      press(term, '\r')
      expect(await tui.readInput()).toEqual({ text: 'keep my text', images: [] })
    } finally { tui.dispose() }
  })

  it.each((['queue', 'steer'] as const).flatMap(busyEnter =>
    ['\x1b[13;5u', '\x1b[13;9u', '\x1b[27;5;13~'].map(chord => ({ busyEnter, chord })),
  ))('sends the opposite mode with modified Enter ($busyEnter, $chord)', async ({ busyEnter, chord }) => {
    const term = new FakeTerminal(), tui = new LocalTui(term, 'm', false)
    try {
      tui.applyStoredPrefs({ theme: 'dark', colors: false, busyEnter })
      tui.setStatus('running')
      press(term, 'ordinary\r')
      expect(await tui.readInput()).toMatchObject({ text: 'ordinary', delivery: busyEnter })
      press(term, 'other mode' + chord)
      tui.applyStoredPrefs({ theme: 'dark', colors: false, busyEnter: busyEnter === 'queue' ? 'steer' : 'queue' })
      expect(await tui.readInput()).toMatchObject({ text: 'other mode', delivery: busyEnter === 'queue' ? 'steer' : 'queue' })
    } finally { tui.dispose() }
  })

  it.each(['\x1b[13;5u', '\x1b[13;9u'])('uses ordinary idle sends and preserves multiline editing (%s)', async chord => {
    const term = new FakeTerminal(), tui = new LocalTui(term, 'm', false)
    try {
      tui.applyStoredPrefs({ theme: 'dark', colors: false, busyEnter: 'steer' })
      press(term, chord)
      expect(tui.pendingInputs.list()).toHaveLength(0)
      press(term, 'first\x1b[13;2usecond\nthird' + chord)
      expect(await tui.readInput()).toEqual({ text: 'first\nsecond\nthird', images: [] })
    } finally { tui.dispose() }
  })

  it.each([false, true])('honors alternate-send remapping and unbinding (remapped=%s)', async remapped => {
    const root = mkdtempSync(join(tmpdir(), 'omdsh-alternate-keys-')), path = join(root, 'keybindings.json')
    writeFileSync(path, JSON.stringify({ 'ctrl+enter': null, 'command+enter': null, ...(remapped ? { f6: 'alternate-send' } : {}) }))
    const term = new FakeTerminal(), tui = new LocalTui(term, 'm', false, 'dark', copyToClipboard, { keybindingsPath: path })
    try {
      tui.setStatus('running')
      expect(stripAnsi(term.captured)).toContain(`Enter: Queue · ${remapped ? 'F6' : 'Alt+S'}: Steer`)
      press(term, 'retained\x1b[13;5u')
      press(term, remapped ? '\x1b[17~' : '\r')
      expect(await tui.readInput()).toMatchObject({ text: 'retained\n', delivery: remapped ? 'steer' : 'queue' })
    } finally { tui.dispose(); rmSync(root, { recursive: true, force: true }) }
  })

  it('retains commands, attachment order, queue edits, and prompt ownership with alternate send', async () => {
    const term = new FakeTerminal(), tui = new LocalTui(term, 'm', false)
    const files = [{ attachmentId: AttachmentId('alternate-file'), name: '中文.txt', bytes: 1 }]
    try {
      tui.setCommands([{ name: 'example', description: 'Example command' }])
      tui.setStatus('running')
      press(term, '/example arg\x1b[13;5u')
      expect(await tui.readInput()).toEqual({ text: '/example arg', images: [] })
      press(term, '!echo hello\x1b[13;9u')
      expect(await tui.readInput()).toEqual({ text: '!echo hello', images: [] })
      const segments = [{ kind: 'file' as const, index: 0 }, { kind: 'text' as const, text: 'describe' }, { kind: 'image' as const, index: 0 }]
      tui.restoreInput({ text: 'describe', images: [{ data: PNG_1X1, mediaType: 'image/png' }], files, segments })
      press(term, '\x1b[13;5u')
      expect(await tui.readInput()).toMatchObject({ text: 'describe', delivery: 'steer', files, segments, images: [{ data: PNG_1X1 }] })
      tui.applyStoredPrefs({ theme: 'dark', colors: false, busyEnter: 'steer' })
      press(term, 'queued\x1b\r\x1b[A edited\x1b[13;5u')
      expect(await tui.readInput()).toMatchObject({ text: 'queued edited', delivery: 'queue' })
      const pending = tui.readInput(), received = vi.fn()
      void pending.then(received)
      const answer = tui.prompt({ question: 'Choose', options: [{ label: 'Yes' }] })
      press(term, '\x1b[13;5u\x1b[13;9u')
      await flushAsyncPaste()
      expect(received).not.toHaveBeenCalled()
      press(term, '\r')
      expect(await answer).toBe('Yes')
      press(term, 'after prompt\r')
      expect(await pending).toMatchObject({ text: 'after prompt', delivery: 'steer' })
    } finally { tui.dispose() }
  })

  it('prefers established busy keys until modified Enter can be distinguished', async () => {
    const term = new FakeTerminal(), tui = new LocalTui(term, 'm', false)
    term.columns = 120
    try {
      tui.setStatus('running')
      expect(stripAnsi(term.captured)).toContain('Enter: Queue · Alt+S: Steer')
      expect(stripAnsi(term.captured)).not.toContain('Ctrl+Enter: Steer')
      press(term, '\x1b[?0u\x1b[?1;2c')
      tui.setStatus('idle'); tui.setStatus('running')
      expect(stripAnsi(term.captured)).toContain('Enter: Queue · Ctrl+Enter: Steer')
      expect(stripAnsi(term.captured)).not.toContain('Cmd+Enter: Steer')
      press(term, '\x1b[13;9u')
      if (process.platform === 'darwin') expect(stripAnsi(term.captured)).toContain('Cmd+Enter / Ctrl+Enter: Steer')
      press(term, 'forwarded\x1b[13;9u')
      expect(await tui.readInput()).toMatchObject({ text: 'forwarded', delivery: 'steer' })
    } finally { tui.dispose() }
  })

  it('accepts forwarded Command editing and restores a cleared draft with Command undo', async () => {
    const term = new FakeTerminal(), tui = new LocalTui(term, 'm', false)
    try {
      const original = '保留 🐳e\u0301\n删除 中文'
      const files = [{ attachmentId: AttachmentId('command-edit'), name: 'a.txt', bytes: 1 }]
      tui.restoreInput({ text: original, images: [], files })
      press(term, '\x1b[1;9D\x1b[1;9C\x1b[127;9u\x1b[122;9u\x03\x1b[122;9u\r')
      expect(await tui.readInput()).toMatchObject({ text: original, files })
    } finally { tui.dispose() }
  })

  it('runs user overrides ahead of forwarded Command editing and decodes legacy clipboard alternatives', async () => {
    const root = mkdtempSync(join(tmpdir(), 'omdsh-command-overrides-')), path = join(root, 'keys.json')
    writeFileSync(path, JSON.stringify({ 'cmd+left': 'paste-clipboard', 'control+option+v': 'paste-clipboard' }))
    const term = new FakeTerminal(), tui = new LocalTui(term, 'm', false, 'dark', copyToClipboard, {
      keybindingsPath: path, readClipboard: async () => 'clipboard text', readClipboardImage: async () => null, readClipboardFiles: async () => [],
    })
    try {
      press(term, '\x1b[1;9D')
      await flushAsyncPaste()
      press(term, '\x1b\x16')
      await flushAsyncPaste()
      press(term, '\r')
      expect(await tui.readInput()).toMatchObject({ text: 'clipboard textclipboard text' })
    } finally { tui.dispose(); rmSync(root, { recursive: true, force: true }) }
  })

  it('keeps selectors isolated and sends attachments through the normal submission reader', async () => {
    const term = new FakeTerminal(), tui = new LocalTui(term, 'm', false)
    try {
      tui.setStatus('running')
      const modal = tui.prompt({ question: 'Choose', options: [{ label: 'Yes' }] })
      press(term, '\x1bs\r')
      await modal
      expect(tui.pendingInputs.list()).toHaveLength(0)
      const files = [{ attachmentId: AttachmentId('file-steer'), name: 'a.txt', bytes: 1 }]
      tui.restoreInput({ text: 'attached', images: [], files })
      press(term, '\x1bs\x1bs')
      expect(await tui.readInput()).toMatchObject({ text: 'attached', delivery: 'steer', files })
      expect(tui.pendingInputs.list()).toHaveLength(0)
    } finally { tui.dispose() }
  })

})

describe('focus-aware notifications', () => {
  it('suppresses focused notifications, coalesces attention first, and restores focus reporting on exit', async () => {
    vi.useFakeTimers()
    const term = new FakeTerminal(), tui = new LocalTui(term, 'm', false)
    try {
      tui.applyStoredPrefs({ theme: 'dark', colors: false, notifications: 'unfocused' })
      expect(term.captured).toContain('\x1b[?1004h')
      press(term, '\x1b[I')
      tui.event(ev('turn/start', { turn: 1 }, 100))
      tui.event(ev('turn/end', { turn: 1, reason: { kind: 'completed' } }, 200))
      await vi.advanceTimersByTimeAsync(30)
      expect(term.captured).not.toMatch(/\x1b\]9;(?!4;)/u)
      press(term, '\x1b[O')
      const question = tui.prompt({ question: 'Approval required', options: [{ label: 'Yes' }] })
      tui.event(ev('turn/start', { turn: 2 }, 300))
      tui.event(ev('turn/end', { turn: 2, reason: { kind: 'completed' } }, 400))
      await vi.advanceTimersByTimeAsync(30)
      expect(term.captured.match(/\x1b\]9;(?!4;)/gu)).toHaveLength(1)
      expect(term.captured).toContain('omdsh needs attention: Input required')
      press(term, '\r')
      await question
    } finally { tui.dispose(); vi.useRealTimers() }
    expect(term.captured).toContain('\x1b[?1004l')
  })

  it('drops pending notifications when focus returns or the provider is disposed', async () => {
    vi.useFakeTimers()
    const term = new FakeTerminal(), tui = new LocalTui(term, 'm', false)
    try {
      tui.applyStoredPrefs({ theme: 'dark', colors: false, notifications: 'unfocused' })
      press(term, '\x1b[O')
      tui.event(ev('turn/start', { turn: 1 }, 1))
      tui.event(ev('turn/end', { turn: 1, reason: { kind: 'completed' } }, 2))
      press(term, '\x1b[I')
      await vi.advanceTimersByTimeAsync(30)
      expect(term.captured).not.toMatch(/\x1b\]9;(?!4;)/u)
      press(term, '\x1b[O')
      tui.event(ev('turn/start', { turn: 2 }, 3))
      tui.event(ev('turn/end', { turn: 2, reason: { kind: 'completed' } }, 4))
      tui.dispose()
      const output = term.captured
      await vi.advanceTimersByTimeAsync(100)
      expect(term.captured).toBe(output)
    } finally { tui.dispose(); vi.useRealTimers() }
  })

  it('reports while focused in always mode, and marks one-shot endings unfocused-only', async () => {
    vi.useFakeTimers()
    const term = new FakeTerminal(), tui = new LocalTui(term, 'm', false)
    try {
      // Attention requests ignore focus in either mode: the turn cannot continue
      // without the reader, so staying silent while they watch is wrong.
      tui.applyStoredPrefs({ theme: 'dark', colors: false, notifications: 'always' })
      expect(term.captured).toContain('\x1b[?1004h')
      const question = tui.prompt({ question: 'Input', options: [{ label: 'Yes' }] })
      await vi.advanceTimersByTimeAsync(30)
      expect(term.captured.match(/\x1b\]9;(?!4;)/gu)).toHaveLength(1)
      press(term, '\r')
      await question

      // A finished turn is news only if the reader looked away, so `always`
      // reports it while focused and `unfocused` does not.
      press(term, '\x1b[I')
      tui.applyStoredPrefs({ theme: 'dark', colors: false, notifications: 'unfocused' })
      tui.event(ev('turn/start', { turn: 1 }, 1))
      tui.event(ev('turn/end', { turn: 1, reason: { kind: 'completed' } }, 2))
      await vi.advanceTimersByTimeAsync(30)
      expect(term.captured.match(/\x1b\]9;(?!4;)/gu)).toHaveLength(1)

      tui.applyStoredPrefs({ theme: 'dark', colors: false, notifications: 'always' })
      tui.event(ev('turn/start', { turn: 2 }, 3))
      tui.event(ev('turn/end', { turn: 2, reason: { kind: 'completed' } }, 4))
      await vi.advanceTimersByTimeAsync(30)
      expect(term.captured.match(/\x1b\]9;(?!4;)/gu)).toHaveLength(2)
    } finally { tui.dispose(); vi.useRealTimers() }
  })
})

it('releases focus reports for a suspended terminal and restores them on resume without leaking listeners', () => {
  if (process.platform === 'win32') return
  const beforeCont = process.listenerCount('SIGCONT')
  const beforeTstp = process.listenerCount('SIGTSTP')
  const term = new FakeTerminal(), tui = new LocalTui(term, 'm', false)
  const kill = vi.spyOn(process, 'kill').mockReturnValue(true)
  try {
    press(term, '\x1a')
    expect(term.captured).toContain('\x1b[?1004l')
    expect(process.listenerCount('SIGTSTP')).toBe(beforeTstp)
    process.emit('SIGCONT')
    expect(term.captured.match(/\x1b\[\?1004h/gu)).toHaveLength(2)
    expect(process.listenerCount('SIGTSTP')).toBe(beforeTstp + 1)
    // External SIGTSTP restores terminal modes and re-sends SIGTSTP with default disposition.
    kill.mockClear()
    process.emit('SIGTSTP')
    expect(kill).toHaveBeenCalledWith(process.pid, 'SIGTSTP')
    expect(process.listenerCount('SIGTSTP')).toBe(beforeTstp)
    process.emit('SIGCONT')
    expect(process.listenerCount('SIGTSTP')).toBe(beforeTstp + 1)
  } finally { kill.mockRestore(); tui.dispose() }
  expect(process.listenerCount('SIGCONT')).toBe(beforeCont)
  expect(process.listenerCount('SIGTSTP')).toBe(beforeTstp)
})

it('restores the cursor on suspend when a main-screen overlay hid it', async () => {
  if (process.platform === 'win32') return
  const term = new FakeTerminal(), tui = new LocalTui(term, 'm', false, 'dark', copyToClipboard, { terminalProfile: 'multiplexer' })
  const kill = vi.spyOn(process, 'kill').mockReturnValue(true)
  try {
    const pending = tui.prompt({
      id: 'menu',
      question: 'Pick one',
      options: [{ label: 'alpha' }, { label: 'beta' }],
      allowCustom: false,
    })
    expect(term.captured).toContain('\x1b[?25l')
    const beforeSuspend = term.captured.length
    press(term, '\x1a')
    expect(term.captured.slice(beforeSuspend)).toContain('\x1b[?25h')
    expect(term.captured.slice(beforeSuspend)).not.toContain('\x1b[24;1H')
    process.emit('SIGCONT')
    press(term, '\r')
    expect(await pending).toBe('alpha')
  } finally { kill.mockRestore(); tui.dispose() }
})

it('does not push main-screen composer rows into scrollback across Ctrl+Z shrink resize and SIGCONT', async () => {
  if (process.platform === 'win32') return
  const terminal = new Terminal({ cols: 80, rows: 17, scrollback: 2000, allowProposedApi: true })
  let pending = Promise.resolve()
  let resized: (() => void) | undefined
  const input = Object.assign(new PassThrough(), { isTTY: true, setRawMode: () => {} })
  const term: TerminalLike = {
    input,
    output: { isTTY: true, write: chunk => {
      pending = pending.then(() => new Promise<void>(resolve => { terminal.write(chunk, resolve) }))
    } },
    width: () => terminal.cols,
    height: () => terminal.rows,
    onResize: listener => {
      resized = listener
      return () => { resized = undefined }
    },
  }
  const kill = vi.spyOn(process, 'kill').mockReturnValue(true)
  const tui = new LocalTui(term, 'm', false, 'dark', async () => {}, { streamRenderMs: 0, imageProtocol: 'none' })
  void tui.readInput()
  const flush = async (): Promise<void> => {
    await new Promise<void>(resolve => { setTimeout(resolve, 0) })
    await pending
  }
  const scrollback = (): string[] => Array.from({ length: terminal.buffer.normal.baseY }, (_, row) =>
    terminal.buffer.normal.getLine(row)?.translateToString(true) ?? '')
  const visible = (): string[] => Array.from({ length: terminal.rows }, (_, row) =>
    terminal.buffer.normal.getLine(terminal.buffer.normal.baseY + row)?.translateToString(true) ?? '')
  try {
    await flush()
    expect(visible().some(line => line.includes('🐳'))).toBe(true)
    const beforeSuspendBaseY = terminal.buffer.normal.baseY
    press(term as never, '\x1a')
    await flush()
    expect(kill).toHaveBeenCalledWith(process.pid, 'SIGTSTP')
    // Terminal shrinks while suspended (80x17 -> 80x15), then resumes via SIGCONT.
    terminal.resize(80, 15)
    resized?.()
    process.emit('SIGCONT')
    await flush()
    const appended = scrollback().slice(beforeSuspendBaseY)
    expect(appended.some(line => line.includes('🐳'))).toBe(false)
    expect(terminal.buffer.normal.baseY).toBe(beforeSuspendBaseY)
    expect(visible().some(line => line.includes('🐳'))).toBe(true)
  } finally {
    kill.mockRestore()
    await tui.dispose()
    await pending
    terminal.dispose()
  }
})

it('preserves all transcript lines when suspending with an active mouse selection before a height shrink and SIGCONT', async () => {
  if (process.platform === 'win32') return
  const terminal = new Terminal({ cols: 80, rows: 17, scrollback: 2000, allowProposedApi: true })
  let pending = Promise.resolve()
  let resized: (() => void) | undefined
  const input = Object.assign(new PassThrough(), { isTTY: true, setRawMode: () => {} })
  const term: TerminalLike = {
    input,
    output: { isTTY: true, write: chunk => {
      pending = pending.then(() => new Promise<void>(resolve => { terminal.write(chunk, resolve) }))
    } },
    width: () => terminal.cols,
    height: () => terminal.rows,
    onResize: listener => {
      resized = listener
      return () => { resized = undefined }
    },
  }
  const kill = vi.spyOn(process, 'kill').mockReturnValue(true)
  const tui = new LocalTui(term, 'm', false, 'dark', async () => {}, { streamRenderMs: 0, imageProtocol: 'none' })
  void tui.readInput()
  const flush = async (): Promise<void> => {
    await new Promise<void>(resolve => { setTimeout(resolve, 0) })
    await pending
  }
  const scrollback = (): string[] => Array.from({ length: terminal.buffer.normal.baseY }, (_, row) =>
    terminal.buffer.normal.getLine(row)?.translateToString(true) ?? '')
  const visible = (): string[] => Array.from({ length: terminal.rows }, (_, row) =>
    terminal.buffer.normal.getLine(terminal.buffer.normal.baseY + row)?.translateToString(true) ?? '')
  try {
    tui.event({ type: 'turn/start', seq: 1, time: 1, data: { turn: 1 } } as SessionEvent)
    tui.event({ type: 'user/message', seq: 2, time: 2, data: { source: { kind: 'user' }, content: [{ type: 'text', text: 'SEL_ANCHOR_LINE' }] } } as SessionEvent)
    tui.event({ type: 'assistant/message', seq: 3, time: 3, data: { turn: 1, step: 1, message: { role: 'assistant', content: [{ type: 'text', text: 'SEL_BODY_LINE\nTAIL_LINE_1' }] } } } as SessionEvent)
    tui.event({ type: 'turn/end', seq: 4, time: 4, data: { turn: 1, reason: { kind: 'completed' } } } as SessionEvent)
    await flush()
    const targetRow = visible().findIndex(line => line.includes('SEL_ANCHOR_LINE'))
    expect(targetRow).toBeGreaterThanOrEqual(0)
    // Activate mouse selection highlight on the transcript row before Ctrl+Z.
    press(term as never, `\x1b[<0;1;${targetRow + 1}M`)
    press(term as never, `\x1b[<32;12;${targetRow + 1}M`)
    press(term as never, `\x1b[<0;12;${targetRow + 1}m`)
    await flush()

    press(term as never, '\x1a')
    await flush()
    terminal.resize(80, 10)
    resized?.()
    process.emit('SIGCONT')
    await flush()

    const combined = [...scrollback(), ...visible()].join('\n')
    expect(combined).toContain('SEL_ANCHOR_LINE')
    expect(combined).toContain('SEL_BODY_LINE')
    expect(combined).toContain('TAIL_LINE_1')
  } finally {
    kill.mockRestore()
    await tui.dispose()
    await pending
    terminal.dispose()
  }
})

it('uses original pasted source in the external editor and retains slash-literal intent after expansion', async () => {
  const original = '/clear\n' + 'source line\n'.repeat(12)
  const edit = vi.spyOn(externalEditor, 'editExternally').mockImplementation(text => text)
  try {
    for (const shortcut of ['\x1bi', '\x18']) {
      const term = new FakeTerminal(), tui = new LocalTui(term, 'm', false)
      try {
        press(term, '\x1b[200~' + original + '\x1b[201~')
        await flushAsyncPaste()
        press(term, shortcut + '\r')
        expect(await tui.readInput()).toMatchObject({ text: original, literal: true })
      } finally { tui.dispose() }
    }
    expect(edit).toHaveBeenCalledWith(original, 'auto')
  } finally { edit.mockRestore() }
})

it('preserves tabs and normalizes CRLF once when bracketed paste spans reads', async () => {
  const term = new FakeTerminal(), tui = new LocalTui(term, 'm', false)
  try {
    press(term, '\x1b[200~\tfirst\r')
    press(term, '\n\tsecond\r\n\x1b[201~')
    await flushAsyncPaste()
    press(term, '\r')
    expect((await tui.readInput())?.text).toBe('\tfirst\n\tsecond\n')
  } finally { tui.dispose() }
})
