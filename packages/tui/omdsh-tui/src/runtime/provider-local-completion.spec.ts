import { PassThrough } from 'node:stream'
import { expect, it } from 'vitest'
import { LocalTui } from './provider-local.ts'
import { stripAnsi } from '../chrome/width.ts'
import { matchArgumentOptions } from '../session/session-controller.ts'

it('submits the top-ranked command when typing narrows the slash query', async () => {
  const input = Object.assign(new PassThrough(), { isTTY: true, setRawMode() {} })
  const tui = new LocalTui({ input, output: { isTTY: true, write() {} }, width: () => 90, height: () => 24 }, 'model', false)
  try {
    tui.setCommands([
      { name: 'model', description: 'Reset the model and reasoning' },
      { name: 'resume', description: 'Resume a session' },
    ])
    const submitted = tui.readline()
    input.write('/')
    input.write('res')
    input.write('\r')
    expect(await submitted).toBe('/resume')
  } finally { tui.dispose() }
})

it.each(['\r', '\t\r'])('renders session titles and submits the selected ID through %j', async keys => {
  const input = Object.assign(new PassThrough(), { isTTY: true, setRawMode() {} })
  let output = ''
  const tui = new LocalTui({ input, output: { isTTY: true, write(text) { output += text } }, width: () => 90, height: () => 24 }, 'model', false)
  try {
    tui.setCommands([{ name: 'resume', description: 'Resume', complete: prefix => matchArgumentOptions([
      { value: 'session-first-exact-id', label: '项目 中文 简介', description: '2h ago · done · first' },
      { value: 'session-second-exact-id', label: '项目 中文 简介', description: '3h ago · done · second' },
    ], prefix) }])
    const submitted = tui.readline()
    input.write('/resume 中文 简介')
    expect(stripAnsi(output)).toContain('项目 中文 简介')
    expect(stripAnsi(output)).not.toContain('session-first-exact-id')
    input.write('\x1b[B')
    input.write(keys)
    expect(await submitted).toBe('/resume session-second-exact-id')
  } finally { tui.dispose() }
})

it.each(['\r', '\t\r'])('replaces a model argument suffix when completing in the middle through %j', async keys => {
  const input = Object.assign(new PassThrough(), { isTTY: true, setRawMode() {} })
  const tui = new LocalTui({ input, output: { isTTY: true, write() {} }, width: () => 90, height: () => 24 }, 'model', false)
  try {
    tui.setCommands([{ name: 'model', description: 'Model', complete: () => [{ value: 'demo/alpha' }] }])
    const submitted = tui.readline()
    input.write('/model alpha')
    input.write('\x1b[D\x1b[D\x1b[D')
    input.write(keys)
    expect(await submitted).toBe('/model demo/alpha')
  } finally { tui.dispose() }
})

it('applies selected autocomplete before queuing a follow-up with Alt+Enter or steering with Alt+S', async () => {
  const input = Object.assign(new PassThrough(), { isTTY: true, setRawMode() {} })
  const tui = new LocalTui({ input, output: { isTTY: true, write() {} }, width: () => 90, height: () => 24 }, 'model', false, undefined, undefined, {
    cwd: '/proj',
    projectRoot: '/proj',
    listDir: () => [],
    searchFiles: async (_root, query) => [
      { path: 'src/alpha.ts', directory: false },
      { path: 'src/beta.ts', directory: false },
    ].filter(entry => entry.path.includes(query)),
    autocompleteDebounceMs: 0,
  })
  try {
    tui.setStatus('running', { root: true })
    const queued = tui.readInput()
    input.write('check @al')
    await new Promise(resolve => setTimeout(resolve, 10))
    input.write('\x1b\r')
    expect(await queued).toEqual({ text: 'check @src/alpha.ts ', images: [], delivery: 'queue' })

    const steered = tui.readInput()
    input.write('focus @be')
    await new Promise(resolve => setTimeout(resolve, 10))
    input.write('\x1bs')
    expect(await steered).toEqual({ text: 'focus @src/beta.ts ', images: [], literal: true, delivery: 'steer' })
  } finally { tui.dispose() }
})

it('keeps the highlighted option in a filterable prompt when moving the search cursor without editing', async () => {
  const input = Object.assign(new PassThrough(), { isTTY: true, setRawMode() {} })
  const tui = new LocalTui({ input, output: { isTTY: true, write() {} }, width: () => 90, height: () => 24 }, 'model', false)
  try {
    const chosen = tui.prompt({
      title: 'Models',
      question: 'Pick a model',
      filterable: true,
      allowCustom: false,
      options: [
        { label: 'deepseek-chat', value: 'deepseek-chat' },
        { label: 'deepseek-reasoner', value: 'deepseek-reasoner' },
        { label: 'deepseek-flash', value: 'deepseek-flash' },
      ],
    })
    input.write('deepseek')
    // Move selection down to deepseek-reasoner (index 1).
    input.write('\x1b[B')
    // Move cursor inside the filter query without changing the query text.
    input.write('\x1b[D\x1b[D\x1b[C\x01\x05')
    input.write('\r')
    expect(await chosen).toBe('deepseek-reasoner')
  } finally { tui.dispose() }
})

it('dismisses stale autocomplete without overwriting unrelated text when the cursor moved out of the token', async () => {
  const input = Object.assign(new PassThrough(), { isTTY: true, setRawMode() {} })
  const tui = new LocalTui({ input, output: { isTTY: true, write() {} }, width: () => 90, height: () => 24 }, 'model', false, undefined, undefined, {
    cwd: '/proj',
    projectRoot: '/proj',
    listDir: () => [],
    searchFiles: async (_root, query) => [
      { path: 'src/alpha.ts', directory: false },
    ].filter(entry => entry.path.includes(query)),
    autocompleteDebounceMs: 25,
  })
  try {
    const submitted = tui.readline()
    input.write('see @al')
    await new Promise(resolve => setTimeout(resolve, 40))
    // Type an extra character before the debounced search settles, then accept via Enter:
    // the stale `@al` menu must not overwrite `@alz` with `@src/alpha.ts`.
    input.write('z')
    input.write('\r')
    expect(await submitted).toBe('see @alz')
  } finally { tui.dispose() }
})
