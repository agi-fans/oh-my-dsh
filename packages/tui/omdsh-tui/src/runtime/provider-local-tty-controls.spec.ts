import { join, resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import { SessionId } from '@deepseek-ai/dsh-session'
import { formatSessionReferenceMention } from '@deepseek-ai/dsh-session-reference'
import { copyToClipboard } from '../input/clipboard.ts'
import { LocalTui } from './provider-local.ts'
import type { DirEntry, PathSearcher, ProjectPathEntry } from '../views/path-complete.ts'
import { stripAnsi } from '../chrome/width.ts'
import { FakeTerminal, PNG_1X1, ScrollingTerminal, emulatedScreenRows, ev, flushAsyncPaste, press } from '../test-support/provider-local.ts'

describe('LocalTui (tty)', () => {
  it('moves to line start and end with ctrl+a / ctrl+e', () => {
    const term = new FakeTerminal()
    const tui = new LocalTui(term, 'm', false)
    press(term, 'hello')
    press(term, '\x01')
    press(term, 'X')
    expect(term.captured).toContain('Xhello')
    press(term, '\x05')
    press(term, '!')
    expect(term.captured).toContain('Xhello!')
    tui.dispose()
  })

  it('kills the previous word with ctrl+w', () => {
    const term = new FakeTerminal()
    const tui = new LocalTui(term, 'm', false)
    press(term, 'hello world')
    press(term, '\x17')
    expect(term.captured).toContain('hello')
    tui.dispose()
  })

  it('queues a follow-up with alt+enter and inserts a newline with ctrl+j', async () => {
    // Pi splits these: Enter is which turn, Ctrl+J is a newline, and Alt+Enter
    // parks the draft behind the running turn instead of interrupting the flow
    // of typing. omdsh keeps Alt+Enter as a newline alias only where the
    // platform has no follow-up chord of its own.
    const term = new FakeTerminal()
    const tui = new LocalTui(term, 'm', false)
    const pending = tui.readline()
    press(term, 'one')
    press(term, '\n')
    press(term, 'two\r')
    expect(await pending).toBe('one\ntwo')
    tui.dispose()
  })

  it('smart-pastes a clipboard image as an OMP-style draft and submits it with text', async () => {
    const term = new FakeTerminal()
    const tui = new LocalTui(term, 'm', false, 'dark', copyToClipboard, {
      readClipboard: async () => 'text fallback',
      readClipboardImage: async () => ({ data: PNG_1X1, mediaType: 'image/png', name: 'clipboard.png' }),
    })
    const pending = tui.readInput()

    press(term, '\x16')
    await flushAsyncPaste()
    expect(stripAnsi(term.captured)).toContain('[Image #1, 1x1]')
    expect(stripAnsi(term.captured)).not.toContain('text fallback')

    press(term, 'describe this\r')
    await expect(pending).resolves.toEqual({
      text: 'describe this',
      images: [{ data: PNG_1X1, mediaType: 'image/png', name: 'clipboard.png', width: 1, height: 1 }],
      // The marker sat before the words, so the picture keeps that position.
      segments: [{ kind: 'image', index: 0 }, { kind: 'text', text: 'describe this' }],
    })
    tui.dispose()
  })

  it('loads Finder file-url clipboard images when no raw bitmap is available', async () => {
    const term = new FakeTerminal()
    const tui = new LocalTui(term, 'm', false, 'dark', copyToClipboard, {
      readClipboard: async () => '',
      readClipboardImage: async () => null,
      readClipboardFiles: async () => ['/tmp/Screenshot 2026-08-15.png'],
      readImagePath: async () => ({ data: PNG_1X1, mediaType: 'image/png', name: 'Screenshot 2026-08-15.png' }),
    })
    const pending = tui.readInput()

    press(term, '\x16\r')
    await expect(pending).resolves.toMatchObject({
      text: '',
      images: [{ mediaType: 'image/png', name: 'Screenshot 2026-08-15.png' }],
    })
    tui.dispose()
  })

  it('turns a bracketed-paste image path into a draft attachment', async () => {
    const term = new FakeTerminal()
    const tui = new LocalTui(term, 'm', false, 'dark', copyToClipboard, {
      readImagePath: async path => path === '/tmp/screenshot.png'
        ? { data: PNG_1X1, mediaType: 'image/png', name: 'screenshot.png' }
        : null,
    })
    const pending = tui.readInput()

    press(term, '\x1b[200~/tmp/screenshot.png\x1b[201~')
    await flushAsyncPaste()
    expect(stripAnsi(term.captured)).toContain('[Image #1, 1x1]')
    press(term, '\r')
    await expect(pending).resolves.toMatchObject({
      text: '',
      images: [{ mediaType: 'image/png', name: 'screenshot.png', width: 1, height: 1 }],
    })
    tui.dispose()
  })

  it('refuses a pasted image that fails Harness admission, with an error notice', async () => {
    const term = new FakeTerminal()
    const tui = new LocalTui(term, 'm', false, 'dark', copyToClipboard, {
      readClipboardImage: async () => ({ data: PNG_1X1, mediaType: 'image/png', name: 'huge.png' }),
    })
    tui.setImageValidator(async () => { throw new Error('image exceeds the 2000px dimension limit') })
    const pending = tui.readInput()

    press(term, '\x16')
    await flushAsyncPaste()
    await flushAsyncPaste()
    expect(stripAnsi(term.captured)).toContain('image exceeds the 2000px dimension limit')
    expect(stripAnsi(term.captured)).not.toContain('[Image #1')

    press(term, 'just text\r')
    await expect(pending).resolves.toEqual({ text: 'just text', images: [] })
    tui.dispose()
  })

  it('drafts a pasted image that passes Harness admission', async () => {
    const term = new FakeTerminal()
    const tui = new LocalTui(term, 'm', false, 'dark', copyToClipboard, {
      readClipboardImage: async () => ({ data: PNG_1X1, mediaType: 'image/png', name: 'clipboard.png' }),
    })
    tui.setImageValidator(async () => {})
    const pending = tui.readInput()

    press(term, '\x16')
    await flushAsyncPaste()
    await flushAsyncPaste()
    expect(stripAnsi(term.captured)).toContain('[Image #1, 1x1]')
    press(term, '\r')
    await expect(pending).resolves.toMatchObject({ text: '' })
    tui.dispose()
  })

  it('queues Enter behind an asynchronous image paste', async () => {
    const term = new FakeTerminal()
    let resolveImage: ((image: { data: Uint8Array; mediaType: 'image/png' }) => void) | undefined
    const tui = new LocalTui(term, 'm', false, 'dark', copyToClipboard, {
      readClipboardImage: () => new Promise(resolve => { resolveImage = resolve }),
    })
    const pending = tui.readInput()
    let settled = false
    void pending.then(() => { settled = true })

    press(term, '\x16\r')
    await Promise.resolve()
    expect(settled).toBe(false)
    resolveImage?.({ data: PNG_1X1, mediaType: 'image/png' })
    await expect(pending).resolves.toMatchObject({ text: '' })
    tui.dispose()
  })

  it('restores a failed image submission ahead of a newer draft without colliding markers', async () => {
    const term = new FakeTerminal()
    const tui = new LocalTui(term, 'm', false, 'dark', copyToClipboard, {
      readClipboardImage: async () => ({ data: PNG_1X1, mediaType: 'image/png' }),
    })
    const firstRead = tui.readInput()
    press(term, '\x16\r')
    const first = await firstRead
    expect(first).not.toBeNull()

    press(term, '\x16')
    await flushAsyncPaste()
    tui.restoreInput(first as NonNullable<typeof first>)
    const restored = tui.readInput()
    press(term, '\r')

    await expect(restored).resolves.toMatchObject({
      text: '',
      images: [{ mediaType: 'image/png' }, { mediaType: 'image/png' }],
    })
    tui.dispose()
  })

  it('keeps the original image draft when a slash command is typed after a paste', async () => {
    const term = new FakeTerminal()
    const tui = new LocalTui(term, 'm', false, 'dark', copyToClipboard, {
      readClipboardImage: async () => ({ data: PNG_1X1, mediaType: 'image/png' }),
    })
    const pending = tui.readInput()
    press(term, '\x16')
    await flushAsyncPaste()
    press(term, '/goal implement auth\r')
    const submitted = await pending
    expect(submitted).toMatchObject({
      text: '/goal implement auth',
      images: [{ mediaType: 'image/png' }],
    })
    tui.restoreInput(submitted as NonNullable<typeof submitted>)
    const restored = tui.readInput()
    press(term, '\r')
    await expect(restored).resolves.toMatchObject({
      text: '/goal implement auth',
      images: [{ mediaType: 'image/png' }],
    })
    tui.dispose()
  })

  it('keeps the original image draft when a slash command is typed before a paste', async () => {
    const term = new FakeTerminal()
    const tui = new LocalTui(term, 'm', false, 'dark', copyToClipboard, {
      readClipboardImage: async () => ({ data: PNG_1X1, mediaType: 'image/png' }),
    })
    const pending = tui.readInput()
    press(term, '/plan the migration')
    press(term, '\x16')
    await flushAsyncPaste()
    press(term, '\r')
    await expect(pending).resolves.toMatchObject({
      text: '/plan the migration',
      images: [{ mediaType: 'image/png' }],
    })
    tui.dispose()
  })

  it('keeps the original image draft when a paste lands inside a slash command', async () => {
    const term = new FakeTerminal()
    const tui = new LocalTui(term, 'm', false, 'dark', copyToClipboard, {
      readClipboardImage: async () => ({ data: PNG_1X1, mediaType: 'image/png' }),
    })
    const pending = tui.readInput()
    press(term, '/goal ')
    press(term, '\x16')
    await flushAsyncPaste()
    press(term, 'implement auth\r')
    await expect(pending).resolves.toMatchObject({
      text: '/goal implement auth',
      images: [{ mediaType: 'image/png' }],
    })
    tui.dispose()
  })

  it('recalls handwritten image placeholders from history when nothing is attached', async () => {
    const term = new FakeTerminal()
    const tui = new LocalTui(term, 'm', false)
    const first = tui.readline()
    press(term, '[Image #1] /goal literal\r')
    await first
    void tui.readline()
    press(term, '\x1b[A')
    expect(emulatedScreenRows(term.captured).map(stripAnsi).join('\n')).toContain('[Image #1] /goal literal')
    tui.dispose()
  })

  it('drops attached image markers from history but keeps handwritten ones', async () => {
    const term = new FakeTerminal()
    const tui = new LocalTui(term, 'm', false, 'dark', copyToClipboard, {
      readClipboardImage: async () => ({ data: PNG_1X1, mediaType: 'image/png' }),
    })
    const pending = tui.readInput()
    press(term, '\x16')
    await flushAsyncPaste()
    press(term, 'see [Image #2] notes\r')
    await pending
    void tui.readInput()
    press(term, '\x1b[A')
    const screen = emulatedScreenRows(term.captured).map(stripAnsi).join('\n')
    expect(screen).toContain('[Image #2] notes')
    expect(screen).not.toContain('[Image #1, 1x1]')
    tui.dispose()
  })

  it('interrupts a running turn on Escape', () => {
    const term = new FakeTerminal()
    const tui = new LocalTui(term, 'm', false)
    let fired = 0
    tui.onInterrupt(() => { fired += 1 })
    tui.setStatus('running')
    press(term, '\x1b')
    // Lone ESC is flushed on the decoder timeout.
    return new Promise<void>((resolve) => {
      setTimeout(() => {
        expect(fired).toBe(1)
        tui.dispose()
        resolve()
      }, 120)
    })
  })

  it('deletes forward with ctrl+d when the buffer is not empty', () => {
    const term = new FakeTerminal()
    const tui = new LocalTui(term, 'm', false)
    press(term, 'ab')
    press(term, '\x01')
    press(term, '\x04')
    expect(term.captured).toContain('b')
    tui.dispose()
  })

  it('opens slash-command suggestions when the buffer starts with /', () => {
    const term = new FakeTerminal()
    const tui = new LocalTui(term, 'm', false)
    press(term, '/')
    expect(term.captured).toContain('/help')
    expect(term.captured).toContain('/settings')
    expect(term.captured).not.toContain('/theme')
    expect(term.captured).not.toContain('/hotkeys')
    expect(term.captured).not.toContain('/pwd')
    expect(term.captured).not.toContain('/dirs')
    expect(term.captured).toContain('/copy')
    expect(term.captured).toContain('1/6')
    tui.dispose()
  })

  it('completes the selected slash command on Tab', () => {
    const term = new FakeTerminal()
    const tui = new LocalTui(term, 'm', false)
    press(term, '/cl')
    press(term, '\t')
    expect(term.captured).toContain('/clear ')
    tui.dispose()
  })

  it('offers no argument for /copy and completes the one /help declares', () => {
    // `/copy` used to advertise text|code|cmd|output; the kinds are gone, so the
    // popup must not claim them. `/help full` is the remaining builtin with one.
    const term = new FakeTerminal()
    const tui = new LocalTui(term, 'm', false)
    press(term, '/copy ')
    expect(term.captured).not.toContain('Last fenced code block')
    press(term, '\x15/help f')
    expect(term.captured).toContain('full')
    press(term, '\t')
    expect(term.captured).toContain('/help full ')
    tui.dispose()
  })

  it('completes @ paths from the injected listing', () => {
    const proj = resolve('/proj')
    const listing = (dir: string): readonly DirEntry[] | undefined => {
      if (dir === proj) {
        return [
          { name: 'src', directory: true },
          { name: 'README.md', directory: false },
        ]
      }
      if (dir === join(proj, 'src')) return [{ name: 'index.ts', directory: false }]
      return undefined
    }
    const term = new FakeTerminal()
    const tui = new LocalTui(term, 'm', false, 'dark', copyToClipboard, {
      cwd: proj,
      home: resolve('/home/me'),
      listDir: listing,
    })
    press(term, '@')
    expect(term.captured).toContain('src/')
    expect(term.captured).toContain('README.md')
    expect(term.captured).not.toContain('/src/')
    press(term, '\t')
    expect(term.captured).toContain('@src/')
    expect(term.captured).toContain('index.ts')
    press(term, '\t')
    expect(term.captured).toContain('@src/index.ts ')
    tui.dispose()
  })

  it('lists session mentions under the @ menu when a session searcher is injected', async () => {
    const term = new FakeTerminal()
    const tui = new LocalTui(term, 'm', false, 'dark', copyToClipboard, {
      cwd: '/proj',
      home: '/home/me',
      listDir: () => [{ name: 'README.md', directory: false }],
      autocompleteDebounceMs: 0,
      searchSessions: async () => [{ sessionId: 'session-a', label: 'Research notes' }],
    })
    press(term, '@')
    await new Promise(resolve => { setTimeout(resolve, 10) })
    expect(stripAnsi(term.captured)).toContain('Files & folders')
    expect(stripAnsi(term.captured)).toContain('Session conversations')
    expect(stripAnsi(term.captured)).toContain('Research notes')
    press(term, '\x1b[B\t')
    expect(stripAnsi(term.captured)).toContain(formatSessionReferenceMention({
      sessionId: SessionId('session-a'),
      label: 'Research notes',
    }))
    tui.dispose()
  })

  it('lists file-reference candidates in the @ menu', async () => {
    const term = new FakeTerminal()
    const tui = new LocalTui(term, 'm', false, 'dark', copyToClipboard, {
      cwd: '/proj',
      home: '/home/me',
      listDir: () => [],
      autocompleteDebounceMs: 0,
      searchFileMentions: async () => [
        { path: 'README.md', kind: 'file' },
        { path: 'src', kind: 'directory' },
      ],
    })
    press(term, '@')
    await new Promise(resolve => { setTimeout(resolve, 10) })
    expect(stripAnsi(term.captured)).toContain('README.md')
    expect(stripAnsi(term.captured)).toContain('src/')
    press(term, '\t')
    expect(stripAnsi(term.captured)).toContain('@README.md')
    tui.dispose()
  })

  it('updates @ suggestions from asynchronous recursive project search', async () => {
    const term = new FakeTerminal()
    const tui = new LocalTui(term, 'm', false, 'dark', copyToClipboard, {
      cwd: '/proj/app',
      projectRoot: '/proj',
      home: '/home/me',
      listDir: () => [],
      autocompleteDebounceMs: 0,
      searchFiles: async (_root, query) => query === 'index'
        ? [{ path: 'src/index.ts', directory: false }]
        : [],
    })

    press(term, '@index')
    await new Promise(resolve => { setTimeout(resolve, 10) })

    expect(stripAnsi(term.captured)).toContain('src/index.ts')
    tui.dispose()
  })

  it('ignores a stale @ search response after the query changes', async () => {
    const pending = new Map<string, (entries: readonly ProjectPathEntry[]) => void>()
    const searchFiles: PathSearcher = async (_root, query) => new Promise((resolve) => {
      pending.set(query, resolve)
    })
    const term = new FakeTerminal()
    const tui = new LocalTui(term, 'm', false, 'dark', copyToClipboard, {
      cwd: '/proj',
      projectRoot: '/proj',
      home: '/home/me',
      listDir: () => [],
      autocompleteDebounceMs: 0,
      searchFiles,
    })

    press(term, '@a')
    await new Promise(resolve => { setTimeout(resolve, 5) })
    press(term, 'b')
    await new Promise(resolve => { setTimeout(resolve, 5) })
    expect([...pending.keys()]).toEqual(['a', 'ab'])

    pending.get('ab')?.([{ path: 'ab-new.ts', directory: false }])
    await new Promise(resolve => { setTimeout(resolve, 5) })
    expect(stripAnsi(term.captured)).toContain('ab-new.ts')

    const beforeStale = term.captured.length
    pending.get('a')?.([{ path: 'a-old.ts', directory: false }])
    await new Promise(resolve => { setTimeout(resolve, 5) })
    expect(stripAnsi(term.captured.slice(beforeStale))).not.toContain('a-old.ts')
    tui.dispose()
  })

  it('opens bare-word path suggestions on Tab and completes on a second Tab', () => {
    const term = new FakeTerminal()
    const tui = new LocalTui(term, 'm', false, 'dark', copyToClipboard, {
      cwd: '/proj',
      home: '/home/me',
      listDir: (dir) => dir === '/proj'
        ? [
          { name: 'src', directory: true },
          { name: 'README.md', directory: false },
        ]
        : undefined,
    })
    press(term, 'READ')
    expect(term.captured).not.toContain('README.md')
    press(term, '\t')
    expect(term.captured).toContain('README.md')
    expect(term.captured).not.toContain('README.md ')
    press(term, '\t')
    expect(term.captured).toContain('README.md ')
    tui.dispose()
  })

  it('does not replace the slash popup with file listings', () => {
    const term = new FakeTerminal()
    const tui = new LocalTui(term, 'm', false, 'dark', copyToClipboard, {
      cwd: '/proj',
      listDir: () => [{ name: 'src', directory: true }],
    })
    press(term, '/')
    expect(term.captured).toContain('/help')
    expect(term.captured).not.toContain('src/')
    tui.dispose()
  })

  it('navigates suggestions with up/down instead of history', async () => {
    const term = new FakeTerminal()
    const tui = new LocalTui(term, 'm', false)
    const first = tui.readline()
    press(term, 'one\r')
    await first
    const pending = tui.readline()
    press(term, '/')
    press(term, '\x1b[A')
    press(term, '\r')
    expect(await pending).toBe(null)
    tui.dispose()
  })

  it('opens the /copy picker and copies the selected row', async () => {
    const copied: string[] = []
    const term = new FakeTerminal()
    const tui = new LocalTui(term, 'm', false, 'dark', async (text) => { copied.push(text) })
    const pending = tui.readline()
    tui.event(ev('assistant/message', {
      turn: 1,
      step: 1,
      message: { content: [{ type: 'text', text: 'hello from the model' }] },
      stream: [],
    }, 1))
    press(term, '/copy\r')
    await flushAsyncPaste()
    expect(term.captured).toContain('hello from the model')
    // The card's own vocabulary, not a copy-specific hint line.
    expect(term.captured).toContain('One thing to copy')
    expect(copied).toEqual([])
    press(term, '\r')
    await new Promise((resolve) => { setTimeout(resolve, 0) })
    expect(copied).toEqual(['hello from the model'])
    expect(term.captured).toContain('Copied last message')
    press(term, 'ok\r')
    expect(await pending).toBe('ok')
    tui.dispose()
  })

  it.each([false, true])('clears a plain filter on Escape without leaving its placeholder or glyph behind (colors=%s)', async colors => {
    // Escape gives back one layer. Only the tree used to do this, so a filtered
    // `/model` or `/copy` closed outright and had to be reopened for the full list.
    const term = new ScrollingTerminal(70, 24)
    const tui = new LocalTui(term, 'm', colors)
    const pending = tui.prompt({
      title: 'Pick',
      question: 'Choose',
      filterable: true,
      allowCustom: false,
      notify: false,
      options: [{ label: 'alpha', value: 'a' }, { label: 'beta', value: 'b' }],
    })
    await flushAsyncPaste()
    expect(term.visible().join('\n')).toContain('type to filter')
    expect(term.visible().join('\n')).not.toContain('⌕')
    press(term, 'beta')
    await flushAsyncPaste()
    expect(term.visible().join('\n')).toContain('beta · 1/1')
    expect(term.visible().join('\n')).not.toContain('type to filter')
    expect(term.visible().join('\n')).not.toContain('⌕')
    press(term, '\x1b')
    await new Promise(resolve => setTimeout(resolve, 150))
    // Still open, with the filter cleared rather than the list closed.
    const cleared = term.visible().join('\n')
    expect(cleared).toContain('Pick')
    expect(cleared).toContain('type to filter')
    expect(cleared).toContain('alpha')
    expect(cleared).not.toContain('beta · 1/1')
    expect(cleared).not.toContain('⌕')
    press(term, '\x03')
    expect(await pending).toBeNull()
    tui.dispose()
  })

  it('reports nothing to copy and refuses an argument', async () => {
    // There are no kinds any more: `/copy` asks which row, and an argument is a
    // mistake rather than a shortcut.
    const term = new FakeTerminal()
    const tui = new LocalTui(term, 'm', false, 'dark', async () => { throw new Error('unused') })
    const pending = tui.readline()
    press(term, '/copy\r')
    expect(term.captured).toContain('Nothing to copy.')
    press(term, '/copy nope\r')
    expect(term.captured).toContain('Usage: /copy')
    press(term, 'ok\r')
    expect(await pending).toBe('ok')
    tui.dispose()
  })

  it('opens a long command catalog at its heading instead of its tail', async () => {
    const term = new FakeTerminal()
    const tui = new LocalTui(term, 'm', false)
    tui.setCommands(Array.from({ length: 24 }, (_, index) => ({
      name: `runtime-${index}`,
      description: `Runtime command ${index} with a deliberately descriptive explanation`,
    })))
    press(term, '/help\r')
    await flushAsyncPaste()
    expect(stripAnsi(term.captured)).toContain('1/31 · scroll for more')
    tui.dispose()
  })

  it('treats /exit as quit', async () => {
    const term = new FakeTerminal()
    const tui = new LocalTui(term, 'm', false)
    const pending = tui.readline()
    press(term, '/exit\r')
    expect(await pending).toBe(null)
    tui.dispose()
  })

  it('browses the tool catalog and opens full descriptions', async () => {
    const term = new ScrollingTerminal(80, 30), tui = new LocalTui(term, 'm', false)
    try {
      tui.setTools([{ name: 'bash', description: 'Run a shell command.\n\nFull description.' }, { name: 'fs', description: '' }])
      press(term, '/tools\r')
      await flushAsyncPaste()
      expect(term.visible().join('\n')).toContain('Search tools')
      press(term, 'bash')
      await flushAsyncPaste()
      const filtered = term.visible()
      press(term, '\r')
      await flushAsyncPaste()
      expect(term.visible().join('\n')).toContain('Full description.')
      press(term, '\x1b[27u')
      await flushAsyncPaste()
      expect(term.visible()).toEqual(filtered)
      press(term, '\x03')
      await flushAsyncPaste()
      expect(term.visible().join('\n')).toContain('🐳')
      press(term, '/tools\r')
      await flushAsyncPaste()
      expect(term.visible().join('\n')).toContain('type to filter')
      press(term, '\x03')
      await flushAsyncPaste()
    } finally { tui.dispose() }
  })
})
