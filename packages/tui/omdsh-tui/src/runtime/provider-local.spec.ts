/**
 * LocalTui contract tests over a fake terminal: key routing (edit, history,
 * slash/tab autocomplete, Ctrl-R history search, PgUp/PgDn transcript
 * scroll, Ctrl-O tool expand, submit), double-Escape rewind, double Ctrl-C exit, Ctrl-D quit and the
 * cross-turn quit latch, plain-mode line input, and event rendering.
 */
import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import { copyToClipboard } from '../input/clipboard.ts'
import { Config, LocalTui } from './provider-local.ts'
import { stripAnsi } from '../chrome/width.ts'
import { SPINNER } from '../chrome/theme.ts'
import * as projectContext from '../session/project-context.ts'
import type { WorkspaceChangesSummary } from '@deepseek-ai/dsh-workspace-changes'
import { FakeTerminal, ScrollingTerminal, ev, flushAsyncPaste, longTurn, press } from '../test-support/provider-local.ts'

it('renders a partial TUI configuration without an initial model label', async () => {
  const config = Config({ terminalTitle: 'workspace', terminalState: 'on' })
  const term = new FakeTerminal()
  const tui = new LocalTui(term, config.model, false, 'dark', copyToClipboard, { deferInitialRender: true })
  press(term, '\x1b[?62;22c')
  try {
    tui.applyStoredPrefs({ theme: 'dark', colors: false, terminalTitle: config.terminalTitle.get(), terminalState: config.terminalState.get() })
    expect(() => tui.replaceSession([])).not.toThrow()
    expect(term.captured).toContain('Into the Unknown')
    expect(term.captured).not.toContain('undefined')
  } finally { await tui.dispose() }
})

it.each([['\x1b', false], ['\x03', true]] as const)('keeps progress pending on Enter and cancels on %s (color=%s)', async (cancel, color) => {
  const term = new FakeTerminal()
  const tui = new LocalTui(term, 'm', color, 'dark', async () => {})
  const settled = vi.fn()
  try {
    const pending = tui.prompt({ title: 'Installing plugin', question: 'demo', presentation: 'progress', allowCustom: false })
    void pending.then(settled)
    press(term, '\r')
    await flushAsyncPaste()
    expect(settled).not.toHaveBeenCalled()
    expect(stripAnsi(term.captured)).toContain('Esc cancel')
    press(term, cancel)
    await expect(pending).resolves.toBeNull()
  } finally { tui.dispose() }
})

it.each([false, true])('keeps animating and accepting input while Git is pending across turns (color=%s)', async color => {
  vi.useFakeTimers()
  const pending = Promise.withResolvers<projectContext.ProjectContext>()
  const resolve = vi.spyOn(projectContext, 'resolveProjectContext').mockResolvedValueOnce({
    root: process.cwd(), modified: 0, untracked: 0, gitLabel: 'initial-branch',
  }).mockReturnValue(pending.promise)
  const term = new FakeTerminal()
  term.columns = 160
  const tui = new LocalTui(term, 'm', color)
  try {
    await vi.advanceTimersByTimeAsync(0)
    tui.event(ev('turn/start', { turn: 1 }, 1))
    vi.setSystemTime(Date.now() + 16_000)
    term.captured = ''
    await vi.advanceTimersByTimeAsync(120)
    expect(term.captured).toContain(SPINNER[1])
    expect(term.captured).toContain(SPINNER[2])
    expect(resolve).toHaveBeenCalledTimes(1)

    tui.event(ev('turn/end', { turn: 1, reason: { kind: 'completed' } }, 2))
    expect(term.captured).toContain('🐳')
    tui.event(ev('turn/start', { turn: 2 }, 3))
    press(term, 'keep typing')
    await vi.advanceTimersByTimeAsync(60)
    expect(resolve).toHaveBeenCalledTimes(2)
    expect(term.captured).toContain(SPINNER[3])
    expect(stripAnsi(term.captured)).toContain('keep typing')
    pending.resolve({ root: process.cwd(), modified: 1, untracked: 0, gitLabel: 'updated-branch *1' })
    await vi.advanceTimersByTimeAsync(0)
    expect(stripAnsi(term.captured)).toContain('updated-branch *1')
  } finally {
    await tui.dispose()
    resolve.mockRestore()
    vi.useRealTimers()
  }
})

it('changes the animation cadence during work and stops when motion is off', async () => {
  vi.useFakeTimers()
  const term = new FakeTerminal()
  const tui = new LocalTui(term, 'm', false)
  try {
    tui.setStatus('running')
    tui.applyStoredPrefs({ ...tui.prefs(), motion: 'reduced' })
    term.captured = ''
    vi.advanceTimersByTime(79)
    expect(term.captured).not.toContain(SPINNER[1])
    vi.advanceTimersByTime(1)
    expect(term.captured).toContain(SPINNER[1])
    tui.applyStoredPrefs({ ...tui.prefs(), motion: 'off' })
    term.captured = ''
    vi.advanceTimersByTime(240)
    expect(term.captured).not.toContain(SPINNER[2])
  } finally {
    await tui.dispose()
    vi.useRealTimers()
  }
})

it('coalesces spinner updates onto the active streaming reveal clock instead of writing extra interleaved frames', async () => {
  vi.useFakeTimers()
  const term = new FakeTerminal()
  const tui = new LocalTui(term, 'm', false)
  try {
    tui.event(ev('turn/start', { turn: 1 }, 1))
    const timersWithSpinner = vi.getTimerCount()
    tui.streamDelta({ turn: 1, step: 1, chunk: { type: 'text-delta', index: 0, text: 'a'.repeat(120) } })
    // Coalesced onto the single frame clock rather than adding a separate reveal timer.
    expect(vi.getTimerCount()).toBe(timersWithSpinner)
    const before = term.writes
    // Advance 3 reveal frames; without coalescing, a separate 60ms spinner timer
    // would interleave an extra write.
    await vi.advanceTimersToNextTimerAsync()
    await vi.advanceTimersToNextTimerAsync()
    await vi.advanceTimersToNextTimerAsync()
    expect(term.writes - before).toBe(3)
    expect(term.captured).toContain(SPINNER[1])
  } finally {
    await tui.dispose()
    vi.useRealTimers()
  }
})

it('cancels stale workspace probes on directory changes and disposal', async () => {
  const old = Promise.withResolvers<projectContext.ProjectContext>()
  const resolve = vi.spyOn(projectContext, 'resolveProjectContext').mockReturnValueOnce(old.promise)
    .mockImplementation(async cwd => ({ root: cwd, gitLabel: 'current-branch', modified: 0, untracked: 0 }))
  const term = new FakeTerminal()
  term.columns = 160
  const tui = new LocalTui(term, 'm', false)
  try {
    await flushAsyncPaste()
    tui.setWorkingDirectory(join(tmpdir(), 'next-workspace'))
    expect(resolve.mock.calls[0]?.[1]?.aborted).toBe(true)
    expect(term.captured).toContain('next-workspace')
    await flushAsyncPaste()
    expect(term.captured).toContain('current-branch')
    old.resolve({ root: process.cwd(), gitLabel: 'abandoned-branch', modified: 0, untracked: 0 })
    await flushAsyncPaste()
    expect(term.captured).not.toContain('abandoned-branch')
    await tui.dispose()
    expect(resolve.mock.calls[1]?.[1]?.aborted).toBe(true)
  } finally {
    await tui.dispose()
    resolve.mockRestore()
  }
})

it('cancels a slow Git shortcut lookup when the user continues typing', async () => {
  vi.useFakeTimers()
  const pending = Promise.withResolvers<{ changedFiles: string[]; stagedFiles: string[] }>()
  const status = vi.spyOn(projectContext, 'resolveGitStatusFiles').mockReturnValue(pending.promise)
  const term = new FakeTerminal()
  const tui = new LocalTui(term, 'm', false, 'dark', copyToClipboard, {
    autocompleteDebounceMs: 0, searchFileMentions: async query => [{ path: query + '.ts', kind: 'file' }],
  })
  try {
    press(term, '@d')
    await vi.advanceTimersByTimeAsync(0)
    expect(status).toHaveBeenCalledTimes(1)
    press(term, 'emo')
    expect(status.mock.calls[0]?.[1]?.aborted).toBe(true)
    await vi.advanceTimersByTimeAsync(0)
    expect(term.captured).toContain('demo.ts')
    pending.resolve({ changedFiles: ['old.ts'], stagedFiles: [] })
    await vi.advanceTimersByTimeAsync(0)
    expect(term.captured).not.toContain('@diff')
  } finally {
    await tui.dispose()
    status.mockRestore()
    vi.useRealTimers()
  }
})

it.each([false, true])('updates directory completion and footer without clearing scrollback (color=%s)', color => {
  const root = mkdtempSync(join(tmpdir(), 'omdsh-directory-completion-'))
  const cwd = join(root, 'nested')
  mkdirSync(cwd)
  execFileSync('git', ['init', '-q', root])
  const term = new FakeTerminal()
  term.columns = 200
  const listed: string[] = []
  const tui = new LocalTui(term, 'm', color, 'dark', async () => {}, { cwd: root, listDir: dir => { listed.push(dir); return [] } })
  try {
    tui.setWorkingDirectory(cwd)
    press(term, '@./')
    expect(listed.at(-1)).toBe(cwd)
    expect(stripAnsi(term.captured)).toContain(cwd)
    expect(term.captured).not.toContain('\x1b[3J')
  } finally { tui.dispose(); rmSync(root, { recursive: true, force: true }) }
})

it.each([false, true].flatMap(color => (['keyboard', 'mouse'] as const).map(input => ({ color, input }))))('previews an original tool file via $input (color=$color) and restores the draft', async ({ color, input }) => {
  const root = mkdtempSync(join(tmpdir(), 'omdsh-file-action-'))
  const original = join(root, 'original'), later = join(root, 'later')
  mkdirSync(original); mkdirSync(later)
  writeFileSync(join(original, '中文 🐳.ts'), 'original contents\n')
  writeFileSync(join(later, '中文 🐳.ts'), 'wrong directory\n')
  const term = new ScrollingTerminal(80, 60), tui = new LocalTui(term, 'm', color, 'dark', async () => {}, { cwd: later })
  const prompt = vi.spyOn(tui, 'prompt')
  const editor = vi.spyOn(tui, 'openFileInEditor').mockImplementation(() => {})
  const pending = tui.readline()
  try {
    tui.event(ev('user/message', { content: [{ type: 'text', text: 'Read a file' }], source: { kind: 'user' } }, 1))
    tui.event(ev('turn/start', { turn: 1 }, 2))
    tui.event(ev('tool/call', { callId: 'c', turn: 1, step: 1, name: 'owned', arguments: '{}' }, 3),
      { cwd: original, call: { card: 'generic', title: 'Read 中文 🐳.ts', locations: [{ path: '中文 🐳.ts' }] } })
    press(term, 'keep draft')
    await flushAsyncPaste()
    if (input === 'keyboard') press(term, '\x1bv')
    else {
      const row = term.visible().findIndex(line => line.includes('Read 中文 🐳.ts'))
      expect(row).toBeGreaterThanOrEqual(0)
      press(term, `\x1b[<2;4;${row + 1}M`)
    }
    await vi.waitFor(() => expect(prompt.mock.calls[0]?.[0].documentSource?.text).toBe('original contents\n'))
    expect(term.visible().join('\n')).not.toContain('wrong directory')
    press(term, 'e')
    await vi.waitFor(() => expect(editor).toHaveBeenCalledWith(join(original, '中文 🐳.ts')))
    await vi.waitFor(() => expect(prompt).toHaveBeenCalledTimes(2))
    press(term, '\x1b[27u')
    await vi.waitFor(() => expect(prompt).toHaveBeenCalledTimes(3))
    press(term, '\x1b[27u')
    await vi.waitFor(() => expect(term.visible().join('\n')).toContain('keep draft'))
    expect(term.history.some(row => row.includes('original contents'))).toBe(false)
    press(term, '\r')
    await expect(pending).resolves.toBe('keep draft')
  } finally { await tui.dispose(); await pending; rmSync(root, { recursive: true, force: true }) }
})

it('previews the clicked Changed files row, preserves right-click copying, and respects native mouse mode', async () => {
  const root = mkdtempSync(join(tmpdir(), 'omdsh-workspace-file-action-'))
  writeFileSync(join(root, 'a.ts'), 'first file')
  writeFileSync(join(root, 'b.ts'), 'second file')
  const copy = vi.fn(async () => {})
  const term = new ScrollingTerminal(80, 60), tui = new LocalTui(term, 'm', false, 'dark', copy)
  const prompt = vi.spyOn(tui, 'prompt')
  const input = tui.readline()
  try {
    tui.event(ev('workspace/changes', { turn: 1 }, 1), undefined, { turn: 1, cwd: root, total: 2, added: 2, deleted: 0,
      files: [{ path: 'a.ts', display: 'a.ts', added: 1, deleted: 0 }, { path: 'b.ts', display: 'b.ts', added: 1, deleted: 0 }] } as WorkspaceChangesSummary)
    const row = term.visible().findIndex(line => line.includes('b.ts'))
    expect(row).toBeGreaterThanOrEqual(0)
    tui.applyStoredPrefs({ theme: 'dark', colors: false, mouseInteraction: 'native' })
    press(term, `\x1b[<2;4;${row + 1}M`)
    await flushAsyncPaste()
    expect(prompt).not.toHaveBeenCalled()
    tui.applyStoredPrefs({ theme: 'dark', colors: false, mouseInteraction: 'tui', copyOnSelect: false })
    press(term, `\x1b[<0;3;${row + 1}M\x1b[<32;6;${row + 1}M\x1b[<0;6;${row + 1}m\x1b[<2;4;${row + 1}M`)
    await vi.waitFor(() => expect(copy).toHaveBeenCalled())
    expect(prompt).not.toHaveBeenCalled()
    press(term, '\x1b[27u')
    press(term, `\x1b[<2;4;${row + 1}M`)
    await vi.waitFor(() => expect(prompt.mock.calls[0]?.[0].documentSource?.text).toBe('second file'))
    expect(prompt.mock.calls[0]?.[0].question).toBe('b.ts')
    // A session switch cancels both the reader and its asynchronous continuation.
    tui.setSession({ id: 'other-session', recent: [] })
    await flushAsyncPaste()
    expect(prompt).toHaveBeenCalledTimes(1)
  } finally { await tui.dispose(); await input; rmSync(root, { recursive: true, force: true }) }
})

it.each([false, true])('opens turn Diff from Changed clicks and restores the draft and reading position (colors=%s)', async colors => {
  const term = new ScrollingTerminal(120, 24), tui = new LocalTui(term, 'm', colors, 'dark', async () => {})
  const input = tui.readInput()
  const review = vi.spyOn(tui, 'reviewFiles')
  const handler = vi.fn(async (request: { sessionId: string; turn: number; file?: number; signal: AbortSignal }) => {
    const signal = AbortSignal.any([request.signal, new AbortController().signal])
    await tui.reviewFiles({ title: `Turn ${request.turn} changes`, files: [{ path: 'a.ts', label: 'a.ts' }, { path: 'b.ts', label: 'b.ts' }],
      ...(request.file === undefined ? {} : { initial: request.file }), signal, canEdit: false, canQuote: false,
      read: async index => ({ source: { text: `@@ -1 +1 @@\n-before ${index}\n+after ${index}`, diff: true } }), action: () => {} })
  })
  const off = tui.setWorkspaceReviewHandler(handler)
  try {
    tui.setSession({ id: 'clicked-session', recent: [] })
    for (let i = 0; i < 15; i++) tui.notice(`Earlier line ${i}`)
    tui.event(ev('workspace/changes', { turn: 4 }, 1), undefined, { turn: 4, cwd: '/repo', total: 2, added: 2, deleted: 0,
      files: [{ path: 'a.ts', display: 'a.ts', added: 1, deleted: 0 }, { path: 'b.ts', display: 'b.ts', added: 1, deleted: 0 }] } as WorkspaceChangesSummary)
    for (let i = 0; i < 5; i++) tui.notice(`Later line ${i}`)
    press(term, 'keep draft')
    // Scroll away from the tail while keeping the summary visible.
    press(term, '\x1b[<64;4;6M')
    const before = term.visible(), history = term.scrollback()
    const click = (label: string): void => {
      const row = term.visible().findIndex(line => line.includes(label))
      expect(row).toBeGreaterThanOrEqual(0)
      press(term, `\x1b[<0;9;${row + 1}M\x1b[<0;9;${row + 1}m`)
    }
    click('Changed 2 files')
    await vi.waitFor(() => expect(review).toHaveBeenCalledTimes(1))
    expect(handler.mock.calls[0]?.[0]).toMatchObject({ sessionId: 'clicked-session', turn: 4 })
    expect(handler.mock.calls[0]?.[0].file).toBeUndefined()
    press(term, '\x1b[27u'); await flushAsyncPaste()
    expect(term.visible()).toEqual(before)
    expect(term.scrollback()).toEqual(history)
    click('b.ts')
    await vi.waitFor(() => expect(review).toHaveBeenCalledTimes(2))
    expect(handler.mock.calls[1]?.[0]).toMatchObject({ turn: 4, file: 1 })
    expect(review.mock.calls[1]?.[0].initial).toBe(1)
    expect(term.visible().join('\n')).toContain('after 1')
    const image = tui.prompt({ title: 'Current file image', question: 'Preview', options: [{ label: 'Back', value: 'back' }],
      allowCustom: false, notify: false, signal: review.mock.calls[1]![0].signal })
    expect(handler.mock.calls[1]![0].signal.aborted).toBe(false)
    press(term, '\r'); expect(await image).toBe('back')
    expect(term.visible().join('\n')).toContain('Turn 4 changes')
    press(term, '\x1b[27u'); await flushAsyncPaste()
    expect(term.visible()).toEqual(before)
    press(term, '\r')
    expect(await input).toEqual({ text: 'keep draft', images: [] })
  } finally { off(); await tui.dispose(); await input }
})

it('keeps Changed drag selection, native mouse mode, hidden summaries and stale clicks from opening Diff', async () => {
  const term = new ScrollingTerminal(100, 40), copy = vi.fn(async () => {})
  const tui = new LocalTui(term, 'm', false, 'dark', copy), handler = vi.fn(async () => {})
  const input = tui.readline()
  const off = tui.setWorkspaceReviewHandler(handler)
  try {
    tui.setSession({ id: 's', recent: [] })
    tui.event(ev('workspace/changes', { turn: 2 }, 1), undefined, { turn: 2, cwd: '/repo', total: 1, added: 1, deleted: 0,
      files: [{ path: 'a.ts', display: 'a.ts', added: 1, deleted: 0 }] } as WorkspaceChangesSummary)
    const row = term.visible().findIndex(line => line.includes('Changed 1 file'))
    press(term, `\x1b[<0;3;${row + 1}M\x1b[<32;13;${row + 1}M\x1b[<0;13;${row + 1}m`)
    await vi.waitFor(() => expect(copy).toHaveBeenCalled())
    expect(handler).not.toHaveBeenCalled()
    press(term, '\x1b[27u')
    tui.applyStoredPrefs({ ...tui.prefs(), mouseInteraction: 'native' })
    press(term, `\x1b[<0;9;${row + 1}M\x1b[<0;9;${row + 1}m`)
    expect(handler).not.toHaveBeenCalled()
    tui.applyStoredPrefs({ ...tui.prefs(), mouseInteraction: 'tui' })
    press(term, `\x1b[<0;9;${row + 1}M`)
    tui.applyStoredPrefs({ ...tui.prefs(), showFileChanges: false })
    expect(term.visible().join('\n')).not.toContain('Changed 1 file')
    press(term, `\x1b[<0;9;${row + 1}m`)
    expect(handler).not.toHaveBeenCalled()
    tui.applyStoredPrefs({ ...tui.prefs(), showFileChanges: true })
    expect(term.visible().join('\n')).toContain('Changed 1 file')
    press(term, `\x1b[<0;9;${row + 1}M`)
    tui.setSession({ id: 'other-session', recent: [] })
    press(term, `\x1b[<0;9;${row + 1}m`)
    expect(handler).not.toHaveBeenCalled()
    off()
    press(term, `\x1b[<0;9;${row + 1}M\x1b[<0;9;${row + 1}m`)
    expect(handler).not.toHaveBeenCalled()
  } finally { off(); await tui.dispose(); await input }
})

it('lets an approval supersede a file preview without reopening a picker over the approval', async () => {
  const root = mkdtempSync(join(tmpdir(), 'omdsh-file-priority-'))
  writeFileSync(join(root, 'a.ts'), 'file contents')
  const term = new ScrollingTerminal(80, 60), tui = new LocalTui(term, 'm', false, 'dark', async () => {}, { cwd: root })
  const prompt = vi.spyOn(tui, 'prompt')
  const input = tui.readline()
  try {
    tui.event(ev('tool/call', { callId: 'c', name: 'owned', arguments: '{}' }, 1), { cwd: root, call: { card: 'generic', title: 'Read a.ts', locations: [{ path: 'a.ts' }] } })
    press(term, '\x1bv')
    await vi.waitFor(() => expect(prompt.mock.calls[0]?.[0].documentSource?.text).toBe('file contents'))
    const approval = tui.prompt({ title: 'Approval required', question: 'Allow?', options: [{ label: 'Allow once' }] })
    await flushAsyncPaste()
    expect(prompt).toHaveBeenCalledTimes(2)
    expect(term.visible().join('\n')).toContain('Approval required')
    press(term, '\r')
    await expect(approval).resolves.toBe('Allow once')
    expect(prompt).toHaveBeenCalledTimes(2)
  } finally { await tui.dispose(); await input; rmSync(root, { recursive: true, force: true }) }
})

it('previews a tool in a short expanded turn even when startup chrome stays above the call', async () => {
  const root = mkdtempSync(join(tmpdir(), 'omdsh-short-file-action-'))
  writeFileSync(join(root, 'a.ts'), 'short tool file')
  const term = new ScrollingTerminal(80, 60), tui = new LocalTui(term, 'm', false, 'dark', async () => {}, { cwd: root })
  const prompt = vi.spyOn(tui, 'prompt')
  const input = tui.readline()
  try {
    tui.notice('Started a new session.')
    tui.event(ev('user/message', { content: [{ type: 'text', text: 'Read a file' }], source: { kind: 'user' } }, 1))
    tui.event(ev('turn/start', { turn: 1 }, 2))
    const presentation = { cwd: root, call: { card: 'generic' as const, title: 'Read a.ts', locations: [{ path: 'a.ts' }] } }
    tui.event(ev('tool/call', { callId: 'c', name: 'owned', turn: 1, step: 1, arguments: '{}' }, 3), presentation)
    tui.event(ev('tool/result', { message: { toolCallId: 'c', source: { callId: 'c' }, content: [] } }, 4), presentation)
    tui.event(ev('assistant/message', { turn: 1, step: 2, message: { role: 'assistant', content: [{ type: 'text', text: 'Done' }] } }, 5))
    tui.event(ev('turn/end', { turn: 1, reason: { kind: 'completed' } }, 6))
    tui.setStatus('idle')
    press(term, '\x0f')
    expect(term.visible().join('\n')).toContain('Read a.ts')
    press(term, '\x1bv')
    await vi.waitFor(() => expect(prompt.mock.calls[0]?.[0].documentSource?.text).toBe('short tool file'))
  } finally { await tui.dispose(); await input; rmSync(root, { recursive: true, force: true }) }
})

describe('a run the reader stopped', () => {
  /** One turn whose work overflows a short screen, ended by `reason`. */
  const interruptedTurn = (term: ScrollingTerminal, tui: LocalTui, reason: 'aborted' | 'interrupted') => {
    tui.event(ev('user/message', { source: { kind: 'user' }, content: [{ type: 'text', text: 'map the project' }] }, 1))
    tui.event(ev('turn/start', { turn: 1 }, 2))
    for (let step = 0; step < 8; step += 1) {
      tui.event(ev('tool/call', { turn: 1, step: 1, callId: `c${step}`, name: 'read', arguments: `{"path":"src/${step}.ts"}` }, 10 + step * 2))
      tui.event(ev('tool/result', { message: { role: 'tool', toolCallId: `c${step}`, content: [{ type: 'text', text: `out ${step}` }] } }, 11 + step * 2))
    }
    void term
    tui.event(ev('turn/end', { turn: 1, reason: { kind: reason } }, 40))
  }

  it.each(['aborted', 'interrupted'] as const)('stays open after %s instead of folding under the reader', reason => {
    // Folding here would take the rows the reader was watching out from under
    // them, and — because a fold shortens the document — leave the viewport
    // starting inside rows already committed to native history, which cannot be
    // repainted. That is the half-header and the blank band it produced.
    const term = new ScrollingTerminal(80, 24)
    const tui = new LocalTui(term, 'm', false)
    try {
      interruptedTurn(term, tui, reason)
      const screen = term.visible()
      // No summary row: the run is still shown as work, not as a conclusion.
      expect(screen.some(row => row.includes('Worked for'))).toBe(false)
      // The viewport starts on content, not on a band of empty rows.
      expect(screen[0]?.trim()).not.toBe('')
      // The rows the run produced are still there.
      expect(screen.join('\n')).toContain('src/7.ts')
    } finally { tui.dispose() }
  })

  it('folds once the reader submits again, because they have moved on', () => {
    const term = new ScrollingTerminal(80, 24)
    const tui = new LocalTui(term, 'm', false)
    try {
      interruptedTurn(term, tui, 'aborted')
      tui.event(ev('user/message', { source: { kind: 'user' }, content: [{ type: 'text', text: 'next question' }] }, 50))
      const screen = term.visible().join('\n')
      expect(screen).toContain('Worked for')
      expect(screen).toContain('next question')
    } finally { tui.dispose() }
  })

  it('keeps folding a turn that ended on its own conclusion', () => {
    // A completed or failed turn is a conclusion with a summary that describes
    // it; only a turn the reader stopped has nothing to summarize.
    const term = new ScrollingTerminal(80, 24)
    const tui = new LocalTui(term, 'm', false)
    try {
      longTurn(tui, 6, 8)
      expect(term.visible().join('\n')).toContain('Worked for')
    } finally { tui.dispose() }
  })
})

it('skips reading plugin settings on session/model/command updates while /settings is closed', async () => {
  const term = new ScrollingTerminal(80, 24)
  const tui = new LocalTui(term, 'm', false)
  const entries = vi.fn(() => [])
  const unbindPlugin = tui.bindPluginSettings({ entries, edit: async () => {} })
  const unbindAgent = tui.bindAgentBehaviorSettings({ get: () => ({ language: 'auto' }), update: async () => {}, watch: () => () => {} })
  const input = tui.readline()
  try {
    tui.setModel('deepseek-chat', 'high')
    tui.setCommands([{ name: 'model', description: 'Choose model' }])
    tui.setSession({ id: 'session-1', recent: [] })
    const clearGoal = tui.setGoalHandler(async () => {})
    clearGoal()
    unbindAgent()
    expect(entries).not.toHaveBeenCalled()

    // Opening /settings reads plugin entries; stats-only session updates skip redundant reads,
    // while permission/preset/session changes refresh them.
    press(term, '/settings\r')
    expect(entries).toHaveBeenCalledTimes(1)
    tui.setSession({ id: 'session-1', title: 'Renamed', recent: [] })
    expect(entries).toHaveBeenCalledTimes(1)
    tui.setSession({ id: 'session-1', recent: [], controls: { permission: 'auto' } })
    expect(entries).toHaveBeenCalledTimes(2)
  } finally {
    await unbindPlugin()
    await tui.dispose()
    await input
  }
})
