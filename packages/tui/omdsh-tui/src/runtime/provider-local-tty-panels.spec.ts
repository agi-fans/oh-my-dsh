import { join, resolve } from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import { Context } from '@deepseek-ai/cordis'
import { LocalTui } from './provider-local.ts'
import { editSettingsEntry, pluginSettingsEntries } from './plugin-settings.ts'
import { stripAnsi } from '../chrome/width.ts'
import { FakeTerminal, ScrollingTerminal, flushAsyncPaste, press } from '../test-support/provider-local.ts'

describe('LocalTui (tty)', () => {
  it('shows the last streamed chunk even when it arrived inside the paint window', async () => {
    // Two chunks inside one throttle window used to schedule a repaint of the
    // old text, so the words before a pause never appeared until more arrived.
    const term = new FakeTerminal()
    const tui = new LocalTui(term, 'm', true)
    let release: (() => void) | undefined
    const done = tui.asideQuestion?.({
      question: 'why?',
      signal: new AbortController().signal,
      run: async onUpdate => {
        onUpdate('first')
        onUpdate('first second')
        await new Promise<void>(resolve => { release = resolve })
        return { text: 'first second' }
      },
    })
    await new Promise(resolve => setTimeout(resolve, 120))
    // Still running, so only the throttled paint can have put this on screen.
    expect(stripAnsi(term.captured)).toContain('first second')
    release?.()
    await done
    tui.dispose()
  })

  it('offers the finished side answer to /copy', async () => {
    // Reading an answer and being unable to take it anywhere is a dead end.
    const term = new FakeTerminal()
    const tui = new LocalTui(term, 'm', true)
    let release: (() => void) | undefined
    const done = tui.asideQuestion?.({
      question: 'why did the build fail?',
      signal: new AbortController().signal,
      run: async onUpdate => {
        onUpdate('The lockfile changed.')
        await new Promise<void>(resolve => { release = resolve })
        return { text: 'The lockfile changed.' }
      },
    })
    await new Promise(resolve => setTimeout(resolve, 40))
    // A running answer has nothing to copy yet.
    term.captured = ''
    press(term, '/copy\r')
    await flushAsyncPaste()
    expect(stripAnsi(term.captured)).toContain('Nothing to copy')
    release?.()
    await done
    await flushAsyncPaste()
    term.captured = ''
    press(term, '/copy\r')
    await flushAsyncPaste()
    const picker = stripAnsi(term.captured)
    expect(picker).toContain('why did the build fail?')
    expect(picker).toContain('side answer')
    tui.dispose()
  })

  it('keeps a finished side answer as one line instead of losing it', async () => {
    // Closing the pane was the only way to get the screen height back, and it cost
    // the text. A folded block means the reader never has to choose.
    const term = new FakeTerminal()
    const tui = new LocalTui(term, 'm', true)
    let release: (() => void) | undefined
    const done = tui.asideQuestion?.({
      question: 'why did the build fail?',
      signal: new AbortController().signal,
      run: async onUpdate => {
        onUpdate('The lockfile changed between the two runs.')
        await new Promise<void>(resolve => { release = resolve })
        return { text: 'The lockfile changed between the two runs.' }
      },
    })
    await new Promise(resolve => setTimeout(resolve, 40))
    release?.()
    await done
    term.captured = ''
    press(term, '\x1b')
    await new Promise(resolve => setTimeout(resolve, 150))
    const folded = stripAnsi(term.captured)
    expect(folded).toContain('/btw why did the build fail?')
    expect(folded).toContain('Ctrl+O: Expand')
    expect(folded).not.toContain('The lockfile changed')
    // The same key that opens any other fold opens this one.
    term.captured = ''
    press(term, '\x0f')
    await flushAsyncPaste()
    expect(stripAnsi(term.captured)).toContain('The lockfile changed between the two runs.')
    tui.dispose()
  })

  it('records nothing when the reader leaves before there is an answer', async () => {
    const term = new FakeTerminal()
    const tui = new LocalTui(term, 'm', true)
    let seen: AbortSignal | undefined
    const done = tui.asideQuestion?.({
      question: 'why?',
      signal: new AbortController().signal,
      run: async (_onUpdate, signal) => {
        seen = signal
        await new Promise<void>(resolve => { signal.addEventListener('abort', () => resolve(), { once: true }) })
        return { text: 'late', failed: true }
      },
    })
    await new Promise(resolve => setTimeout(resolve, 20))
    term.captured = ''
    press(term, '\x1b')
    await new Promise(resolve => setTimeout(resolve, 150))
    await done
    expect(seen?.aborted).toBe(true)
    expect(stripAnsi(term.captured)).not.toContain('/btw why?')
    tui.dispose()
  })

  it('stops a side consultation when the reader closes the pane', async () => {
    // Closing used to hide the pane while the request kept running unseen.
    const term = new FakeTerminal()
    const tui = new LocalTui(term, 'm', true)
    let seen: AbortSignal | undefined
    const done = tui.asideQuestion?.({
      question: 'why?',
      signal: new AbortController().signal,
      run: async (_onUpdate, signal) => {
        seen = signal
        await new Promise<void>(resolve => { signal.addEventListener('abort', () => resolve(), { once: true }) })
        return { text: '', failed: true }
      },
    })
    await new Promise(resolve => setTimeout(resolve, 20))
    press(term, '\x1b')
    // A bare Escape waits for a possible sequence before it settles.
    await new Promise(resolve => setTimeout(resolve, 150))
    expect(seen?.aborted).toBe(true)
    await done
    tui.dispose()
  })

  it('filters help and inserts a command for confirmation', async () => {
    const term = new FakeTerminal()
    const tui = new LocalTui(term, 'm', false)
    tui.setCommands([{ name: 'model', description: 'Choose a model' }])
    const pending = tui.readline()
    press(term, '/help\r')
    await flushAsyncPaste()
    expect(stripAnsi(term.captured)).toContain('Find a command')
    press(term, 'model')
    await flushAsyncPaste()
    press(term, '\r')
    await flushAsyncPaste()
    expect(stripAnsi(term.captured)).toContain('/model')
    press(term, '\r')
    expect(await pending).toBe('/model')
    tui.dispose()
  })

  it('opens shortcuts from Help with Enter and yields to a foreground prompt', async () => {
    const term = new FakeTerminal(), tui = new LocalTui(term, 'm', false)
    try {
      press(term, '/help\r')
      await flushAsyncPaste()
      press(term, '\r')
      await flushAsyncPaste()
      expect(stripAnsi(term.captured)).toContain('Help · Shortcuts')
      expect(stripAnsi(term.captured)).toContain('Essential')
      expect(stripAnsi(term.captured)).not.toContain('Keyboard Shortcuts')
      const pending = tui.prompt({ title: 'Approval required', question: 'Continue?', options: [{ label: 'Yes' }], allowCustom: false })
      await flushAsyncPaste()
      expect(stripAnsi(term.captured)).toContain('Approval required')
      term.captured = ''
      press(term, '\x03')
      await pending
      await flushAsyncPaste()
      expect(stripAnsi(term.captured)).not.toContain('Help · Shortcuts')
    } finally { tui.dispose() }
  })

  it('finds inside a rendered document, which has no source to search', async () => {
    // Documents that are not transcript output still need find: file recovery,
    // plugin settings, session composition. `/changelog` used to prove the path;
    // it is a transcript result now.
    const term = new FakeTerminal()
    const tui = new LocalTui(term, 'm', false)
    const pending = tui.prompt({
      title: 'Composition',
      question: 'Declared presets',
      detail: 'Presets\n\n- settings preset\n- other preset',
      options: [{ label: 'Close', value: 'close' }],
      presentation: 'document',
      allowCustom: false,
      notify: false,
    } as never)
    await flushAsyncPaste()
    term.captured = ''
    press(term, '/')
    press(term, 'settings')
    await flushAsyncPaste()
    expect(stripAnsi(term.captured)).toContain('Find: settings')
    term.captured = ''
    press(term, '\r')
    await flushAsyncPaste()
    expect(stripAnsi(term.captured)).toMatch(/1\/\d+ matching rows · “settings”/u)
    press(term, '\x03')
    await pending
    tui.dispose()
  })

  it('opens the full shortcut catalog in a searchable reader', async () => {
    const term = new FakeTerminal()
    const tui = new LocalTui(term, 'm', false)
    press(term, '/help full\r')
    await flushAsyncPaste()
    expect(stripAnsi(term.captured)).toContain('Help · Shortcuts')
    expect(stripAnsi(term.captured)).toContain('Essential')
    expect(stripAnsi(term.captured)).not.toContain('Keyboard Shortcuts')
    press(term, '/')
    press(term, 'Comparison')
    await flushAsyncPaste()
    press(term, '\r')
    await flushAsyncPaste()
    expect(stripAnsi(term.captured)).toContain('matching rows')
    press(term, '\x03')
    await flushAsyncPaste()
    tui.dispose()
  })

  it('submits a skill from the command catalog', async () => {
    const name = 'code-review'
    const term = new FakeTerminal()
    const tui = new LocalTui(term, 'm', false)
    tui.setCommands([{ name: 'code-review', description: 'Review a change for correctness', skill: { userOnly: true } }])
    const pending = tui.readline()
    press(term, '/skill:code-review\r')
    expect(stripAnsi(term.captured)).toContain('unknown command: /skill')
    press(term, `/${name} focus on auth\r`)
    expect(await pending).toBe(`/${name} focus on auth`)
    tui.dispose()
  })

  it('exposes the interactive /permission command without a raw input hint', async () => {
    const term = new FakeTerminal()
    const tui = new LocalTui(term, 'm', false)
    tui.setCommands([
      { name: 'permission', description: 'Choose the session access level' },
    ])
    const pending = tui.readline()
    press(term, '/mode\r')
    expect(stripAnsi(term.captured)).toContain('unknown command: /mode')
    press(term, '/permission\r')
    expect(await pending).toBe('/permission')
    tui.dispose()
  })

  it.each([false, true])('opens plugin fields from Settings and returns to the selected row (color=%s)', async color => {
    const term = new ScrollingTerminal(80, 24)
    const tui = new LocalTui(term, 'm', color)
    const edit = vi.fn(async (id: string, signal: AbortSignal) => {
      await tui.prompt({ title: id, question: 'Choose a field', presentation: 'card',
        options: [{ label: 'timeout', value: 'timeout' }], allowCustom: false, signal })
    })
    const unbind = tui.bindPluginSettings({ entries: () => ['shell', 'subagent'].map(id => ({ id, label: id, description: 'Editable configuration' })), edit })
    try {
      const input = tui.readInput()
      press(term, '/settings\r\x1b[Z\x1b[B\r')
      await flushAsyncPaste()
      expect(edit).toHaveBeenCalledWith('subagent', expect.any(AbortSignal))
      expect(term.visible().join('\n')).toContain('timeout')
      // A live preference write while the form covers Settings must survive returning.
      tui.applyStoredPrefs({ theme: 'light', colors: color })
      press(term, '\x1b[27u')
      await flushAsyncPaste()
      expect(term.visible().join('\n')).toContain('● Advanced')
      expect(term.visible().join('\n')).toContain('❯ subagent')
      press(term, '\t\t')
      expect(term.visible().join('\n')).toContain('light')
      press(term, '\x1b[27u')
      expect(term.visible().filter(row => row.includes('🐳'))).toHaveLength(1)
      press(term, 'next prompt\r')
      expect(await input).toEqual({ text: 'next prompt', images: [] })
    } finally { await unbind(); tui.dispose() }
  })

  it.each(['en', 'zh-CN'] as const)('stages Shell fields and restores inheritance without writing on cancellation (%s)', async language => {
    const z = (await import('@deepseek-ai/schemastery')).default
    const term = new ScrollingTerminal(72, 28), tui = new LocalTui(term, 'm', false), ctx = new Context(), mutate = vi.fn()
    const ns = process.platform === 'win32' ? 'pwsh' : 'bash'
    tui.applyStoredPrefs({ uiLanguage: language, colors: language === 'zh-CN' })
    ctx.provide('tui', tui)
    ctx.provide('settings', { writable: true, describe: () => [{ ns, revision: 1,
      schema: z.object({ timeoutMs: z.number().default(120000), maxOutputBytes: z.number().default(64000) }).toJSON(),
      value: { timeoutMs: 120000, maxOutputBytes: 64000 }, base: { timeoutMs: 120000 }, user: {} }], mutate } as never)
    try {
      const task = editSettingsEntry(ctx, ns, new AbortController().signal)
      await flushAsyncPaste()
      press(term, '\r'); await flushAsyncPaste()
      press(term, '\x1530s\r'); await flushAsyncPaste()
      expect(term.visible().join('\n')).toContain(language === 'en' ? '30s · Draft' : '30s · 草稿')
      press(term, '\x1b[B\x1b[B\r'); await flushAsyncPaste()
      press(term, '\r'); await flushAsyncPaste()
      expect(term.visible().join('\n')).toContain(language === 'en' ? '2m · Draft' : '2m · 草稿')
      expect(mutate).not.toHaveBeenCalled()
      press(term, '\x1b[27u'); await task
      expect(mutate).not.toHaveBeenCalled()
    } finally { tui.dispose(); await ctx.fiber.dispose() }
  })

  it.each(['en', 'zh-CN'] as const)('stages subagent limits and model choices with real keyboard input (%s)', async language => {
    const { openSubagentSettings } = await import('./subagent-settings.ts')
    const z = (await import('@deepseek-ai/schemastery')).default
    const term = new ScrollingTerminal(100, 32), tui = new LocalTui(term, 'm', false), ctx = new Context(), mutate = vi.fn()
    tui.applyStoredPrefs({ uiLanguage: language, colors: language === 'zh-CN' })
    ctx.provide('tui', tui)
    ctx.provide('settings', { writable: true, describe: () => [
      { ns: 'subagent', schema: z.object({ maxDepth: z.number().min(0), maxActiveSubagents: z.number().min(1) }).toJSON(), value: { maxDepth: 1, maxActiveSubagents: 8 }, base: {}, user: {}, revision: 1 },
      { ns: 'subagent-model-selection-settings', schema: z.object({ enabled: z.boolean(), allowedModels: z.array(z.object({ provider: z.string(), model: z.string() })) }).toJSON(), value: { enabled: false, allowedModels: [{ provider: 'offline', model: 'saved-model' }] }, base: {}, user: {}, revision: 1 },
    ], mutate } as never)
    ctx.provide('llm', { listProviders: () => [], listModels: async () => [] } as never)
    try {
      const task = openSubagentSettings(ctx, new AbortController().signal)
      await flushAsyncPaste()
      expect(term.visible().join('\n')).toContain(language === 'en' ? 'Delegation depth' : '委派深度')
      press(term, '\r')
      await flushAsyncPaste()
      press(term, '\x153\r')
      await flushAsyncPaste()
      expect(term.visible().join('\n')).toContain(language === 'en' ? '3 · Draft' : '3 · 草稿')
      press(term, '\x1b[B\x1b[B\x1b[B\r')
      await flushAsyncPaste()
      expect(term.visible().join('\n')).toContain('saved-model')
      press(term, ' \r')
      await flushAsyncPaste()
      expect(term.visible().join('\n')).toContain(language === 'en' ? '0 · Draft' : '0 · 草稿')
      expect(mutate).not.toHaveBeenCalled()
      press(term, '\x1b[27u')
      await task
      expect(mutate).not.toHaveBeenCalled()
    } finally { tui.dispose(); await ctx.fiber.dispose() }
  })

  it.each(['en', 'zh-CN'] as const)('edits Web settings through keyboard selectors without writing a cancelled draft (%s)', async language => {
    const { openWebSettings } = await import('./web-settings.ts')
    const z = (await import('@deepseek-ai/schemastery')).default
    const term = new ScrollingTerminal(100, 32), tui = new LocalTui(term, 'm', false), ctx = new Context(), mutate = vi.fn()
    tui.applyStoredPrefs({ uiLanguage: language })
    ctx.provide('tui', tui)
    ctx.provide('settings', { writable: true, describe: () => [
      { ns: 'web', schema: z.object({ searchProvider: z.string(), fetchProvider: z.string() }).toJSON(), value: { searchProvider: 'deepseek-search-api', fetchProvider: 'deepseek-fetch-api' }, base: {}, user: {}, revision: 1 },
      { ns: 'web-deepseek-api', schema: z.object({ count: z.number().min(1).max(50) }).toJSON(), value: { count: 10 }, base: { count: 10 }, user: {}, revision: 1 },
    ], mutate } as never)
    ctx.provide('omdshWebProviders', { list: () => ({ search: [{ id: 'deepseek-search-api', available: true }], fetch: [{ id: 'http', available: true }, { id: 'deepseek-fetch-api', available: true }] }) })
    try {
      const task = openWebSettings(ctx, new AbortController().signal)
      await flushAsyncPaste()
      expect(term.visible().join('\n')).toContain(language === 'en' ? 'Web search and fetch' : '网页搜索与抓取')
      press(term, '\x1b[B\r')
      await flushAsyncPaste()
      expect(term.visible().join('\n')).toContain(language === 'en' ? 'Direct fetch' : '直接抓取')
      press(term, '\x1b[A\r')
      await flushAsyncPaste()
      press(term, '\x1b[B\x1b[B\r')
      await flushAsyncPaste()
      press(term, '\x1520\r')
      await flushAsyncPaste()
      expect(term.visible().join('\n')).toContain('20')
      expect(mutate).not.toHaveBeenCalled()
      press(term, '\x1b[27u')
      await task
      expect(mutate).not.toHaveBeenCalled()
    } finally { tui.dispose(); await ctx.fiber.dispose() }
  })

  it.each([['en', false], ['zh-CN', true]] as const)('shows account details and keyboard actions in the real card (%s, colors=%s)', async (language, colors) => {
    const { openAccountSettings } = await import('./account-settings.ts')
    const term = new ScrollingTerminal(100, 32), tui = new LocalTui(term, 'm', colors), ctx = new Context()
    tui.applyStoredPrefs({ theme: 'dark', colors, uiLanguage: language })
    ctx.provide('tui', tui)
    const state = { status: 'credential-stored', attempt: null }
    const getBalance = vi.fn(async () => ({ status: 'ready', value: [{ currency: 'CNY', balance: '1234.567' }], bonusWallets: [] }))
    ctx.provide('deepseekAccount', {
      getState: async () => state,
      watch: async function* () { yield { type: 'snapshot', state } },
      getProfile: async () => ({ status: 'ready', value: { name: '账户 Test 🐳', contact: 'a***@test.example' } }),
      getBalance,
    } as never)
    try {
      const task = openAccountSettings(ctx, new AbortController().signal)
      await flushAsyncPaste()
      // Dynamic details settle through the same refresh timer as a mounted account provider.
      await vi.waitFor(() => expect(term.visible().join('\n')).toContain('1,234.56'))
      expect(term.visible().join('\n')).toContain('a***@test.example')
      expect(term.visible().join('\n')).toContain(language === 'en' ? 'Recharge balance' : '充值余额')
      press(term, '\x1b[B\x1b[B\r')
      await flushAsyncPaste()
      expect(getBalance).toHaveBeenCalledTimes(2)
      press(term, '\x1b[27u')
      await task
    } finally { tui.dispose(); await ctx.fiber.dispose() }
  })

  it.each(['en', 'zh-CN'] as const)('manages reminders through keyboard cards and refreshes live execution state (%s)', async language => {
    const { scheduleCommand } = await import('../commands/schedule.ts')
    const term = new ScrollingTerminal(72, 22), tui = new LocalTui(term, 'm', language === 'zh-CN'), ctx = new Context()
    tui.applyStoredPrefs({ colors: language === 'zh-CN', uiLanguage: language })
    tui.setSession({ id: 'demo', recent: [], stats: { turns: 0, steps: 0, llmMs: 0, toolMs: 0, ttftMs: 0, ttftSteps: 0,
      decodeMs: 0, decodeTokens: 0, inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0, contextTokens: 0, contextWindow: 1000, elapsedMs: 0 } })
    ctx.provide('tui', tui)
    let entry = { id: 'task', title: '定时 Test 🐳', prompt: 'Check the local demo', kind: 'every', everySeconds: 3600,
      scheduledAt: '2099-01-01T00:00:00Z', status: 'active', updatedAt: '2026-11-05T00:00:00Z', target: { kind: 'session', sessionId: 'demo' }, involvedSessionIds: ['demo'], executionActive: false }
    const edit = vi.fn(async (request: { patch: { active: boolean } }) => {
      entry = { ...entry, status: request.patch.active ? 'active' : 'paused' }
      ctx.emit('schedule/changed'); return entry
    })
    ctx.provide('schedule', { catalog: async () => [entry], edit } as never)
    const abort = new AbortController()
    const task = scheduleCommand(ctx, { agent: { session: { id: 'demo' } }, rawInput: '', signal: abort.signal } as never)
    try {
      await flushAsyncPaste(); press(term, '\r'); await flushAsyncPaste()
      expect(term.visible().join('\n')).toContain('Check the local demo')
      press(term, '\x1b[B\r'); await flushAsyncPaste()
      expect(entry.status).toBe('paused')
      expect(term.visible().join('\n')).toContain(language === 'en' ? 'Resume reminder' : '恢复提醒')
      expect(term.visible().join('\n')).toContain('Ctx 0%')
      press(term, '\r'); await flushAsyncPaste(); expect(entry.status).toBe('active')
      entry = { ...entry, executionActive: true }; ctx.emit('schedule/changed')
      await vi.waitFor(() => expect(term.visible().join('\n')).toContain(language === 'en' ? 'queued or running' : '已排队或正在执行'))
      expect(term.visible().join('\n')).toContain('Ctx 0%')
      expect(edit).toHaveBeenCalledTimes(2)
      press(term, '\x1b[27u'); await flushAsyncPaste()
      expect(term.visible().join('\n')).toContain(language === 'en' ? 'Scheduled tasks' : '定时任务')
      press(term, '\x1b[27u'); await task
      expect(term.visible().filter(row => row.includes('🐳'))).toHaveLength(1)
    } finally { abort.abort(); await task; tui.dispose(); await ctx.fiber.dispose() }
  })

  it('keeps transient service notifications out of transcript and clears them across sessions', () => {
    const term = new ScrollingTerminal(100, 32), tui = new LocalTui(term, 'm', false)
    try {
      tui.notice('Account expired', { transient: true })
      expect(term.visible().join('\n')).toContain('Account expired')
      tui.replaceSession([], undefined, 'idle', 'open')
      expect(term.visible().join('\n')).not.toContain('Account expired')
      tui.replaceSession([], undefined, 'idle', 'refresh')
      expect(term.visible().join('\n')).not.toContain('Account expired')
    } finally { tui.dispose() }
  })

  it('reorders model drafts with the advertised keyboard actions and keeps the moved row selected', async () => {
    const { editModelCatalog } = await import('./model-catalog-editor.ts')
    const term = new ScrollingTerminal(100, 32), tui = new LocalTui(term, 'm', false), ctx = new Context()
    ctx.provide('tui', tui)
    try {
      const task = editModelCatalog(ctx, { models: [{ id: 'one' }, { id: 'two' }], inputField: 'input', reasoningLevels: [] }, new AbortController().signal)
      await flushAsyncPaste()
      press(term, '\x1b[B\x1b[1;3A')
      await flushAsyncPaste()
      const rows = term.visible().join('\n')
      expect(rows).toContain('❯ two')
      expect(rows.indexOf('❯ two')).toBeLessThan(rows.indexOf(' one'))
      press(term, '\x1b[B\x1b[B\x1b[B\r')
      expect(await task).toEqual([{ id: 'two' }, { id: 'one' }])
    } finally { tui.dispose(); await ctx.fiber.dispose() }
  })

  it.each(['en', 'zh-CN'] as const)('opens Models configuration, masks keys and returns to its settings row (%s)', async language => {
    const term = new ScrollingTerminal(100, 32), tui = new LocalTui(term, 'm', false), ctx = new Context()
    tui.applyStoredPrefs({ theme: 'dark', colors: false, uiLanguage: language })
    const mutate = vi.fn(), set = vi.fn()
    ctx.provide('settings', { writable: true, describe: () => [{ ns: 'llm-pi-ai', schema: { type: 'object', dict: {} }, revision: 1, autoGenerate: false, user: { providers: { relay: {} } }, base: {},
      value: { providers: { relay: { apiKeyEnv: 'RELAY_KEY', baseURL: 'https://relay.example/v1', models: [{ id: 'model' }] } } } }], mutate } as never)
    ctx.provide('credentials', { describe: async () => ({ configured: true, writable: true, source: 'file' }), set } as never)
    ctx.provide('llm', { listConfigurableProviders: () => [{ provider: 'relay', displayName: 'Settings', settingsNs: 'llm-pi-ai', settingsPath: ['providers', 'relay'], declared: true }],
      listProviders: () => [{ id: 'relay' }], listModels: async () => [{ id: 'model' }] } as never)
    ctx.provide('tui', tui)
    const unbind = tui.bindPluginSettings({ entries: () => pluginSettingsEntries(ctx), edit: (id, signal) => editSettingsEntry(ctx, id, signal) })
    const providerLabel = language === 'en' ? 'Model providers' : '模型服务商'
    try {
      const input = tui.readInput()
      press(term, '/settings\r\t\r')
      await flushAsyncPaste()
      expect(term.visible().join('\n')).toContain(providerLabel)
      expect(term.visible().join('\n')).toContain('Settings')
      press(term, '\r')
      await flushAsyncPaste()
      expect(term.visible().join('\n')).toContain(language === 'en' ? 'Edit the draft' : '编辑草稿')
      press(term, '\r')
      await flushAsyncPaste()
      press(term, 'sk-never-print')
      expect(term.visible().join('\n')).not.toContain('sk-never-print')
      press(term, '\x1b[27u')
      await flushAsyncPaste()
      press(term, '\x1b[B\x1b[B\x1b[B\x1b[B\r')
      await flushAsyncPaste()
      expect(term.visible().join('\n')).toContain(language === 'en' ? 'Keep list' : '保留列表')
      press(term, '\r')
      await flushAsyncPaste()
      expect(term.visible().join('\n')).toContain(language === 'en' ? 'Context window' : '上下文容量')
      press(term, '\x1b[B\x1b[B\r')
      await flushAsyncPaste()
      press(term, '64000\r')
      await flushAsyncPaste()
      expect(term.visible().join('\n')).toContain('64000')
      press(term, '\x1b[B\x1b[B\x1b[B\x1b[B\x1b[B\r')
      await flushAsyncPaste()
      press(term, '\x1b[B\x1b[B\r')
      await flushAsyncPaste()
      expect(mutate).not.toHaveBeenCalled()

      press(term, '\x1b[27u')
      await flushAsyncPaste()
      press(term, '\x1b[27u')
      await flushAsyncPaste()
      expect(term.visible().join('\n')).toContain('❯ ' + (language === 'en' ? 'Endpoints and model lists' : '服务地址与模型列表'))
      expect(mutate).not.toHaveBeenCalled(); expect(set).not.toHaveBeenCalled()
      press(term, '\x1b[27u')
      press(term, 'next prompt\r')
      expect(await input).toEqual({ text: 'next prompt', images: [] })
    } finally { await unbind(); tui.dispose(); await ctx.fiber.dispose() }
  })

  it.each([
    ['Codex', 'codex', false], ['Codex', 'codex', true],
    ['Claude Code', 'claude', false], ['Claude Code', 'claude', true],
  ] as const)('reads %s status in place and returns through its settings (color=%s)', async (label, id, color) => {
    const term = new ScrollingTerminal(90, 24)
    const tui = new LocalTui(term, 'm', color)
    const ctx = new Context()
    const bundle = id === 'codex' ? '@deepseek-ai/dsh-subagent-codex' : '@deepseek-ai/dsh-subagent-claude-code'
    const row = { name: bundle, availability: 'installation', version: '0.2.1-rc.2', enabled: false, rows: [] }
    const listBundles = vi.fn(async () => [row])
    const listPlugins = vi.fn(async () => [])
    ctx.provide('settings', { describe: () => [] } as never)
    ctx.provide('pluginManager', { listBundles, listPlugins } as never)
    ctx.provide('tui', tui)
    const unbind = tui.bindPluginSettings({ entries: () => pluginSettingsEntries(ctx), edit: (id, signal) => editSettingsEntry(ctx, id, signal) })
    try {
      press(term, `/settings\r\t${id === 'claude' ? '\x1b[B' : ''}\r`)
      await flushAsyncPaste()
      expect(term.visible().join('\n')).toContain('Installation status')
      press(term, '\x1b[B\r')
      await flushAsyncPaste()
      expect(listPlugins).toHaveBeenCalledTimes(1)
      const status = term.visible().join('\n')
      expect(status).toContain(`${label} · Installation status`)
      expect(status).toContain('Included with omdsh')
      expect(status).toContain('Refresh')
      press(term, '\x1b[27u')
      await flushAsyncPaste()
      expect(term.visible().join('\n')).toContain('❯ Installation status')
      expect(term.visible().join('\n')).not.toContain('type to filter')
      press(term, '\x1b[27u')
      await flushAsyncPaste()
      expect(term.visible().join('\n')).toContain(`❯ ${label}`)
      expect(term.visible().join('\n')).toContain('● Plugins')
      press(term, '\x1b[27u')
      await flushAsyncPaste()
      expect(term.visible().join('\n')).not.toContain('Included with omdsh')
    } finally { await unbind(); tui.dispose(); await ctx.fiber.dispose() }
  })

  it.each(['field', 'integration'] as const)('settings audit: shows %s save errors before returning to its form', async kind => {
    const term = new ScrollingTerminal(100, 24), tui = new LocalTui(term, 'm', false), ctx = new Context()
    const schema = (await import('@deepseek-ai/schemastery')).default
    ctx.provide('settings', { writable: true, describe: () => kind === 'field' ? [{ ns: 'bash', revision: 1,
      schema: schema.object({ timeoutMs: schema.number().min(1) }).toJSON(), value: { timeoutMs: 5 }, base: {}, user: {} }] : [],
      mutate: async () => { throw new Error('Save failed') } } as never)
    if (kind === 'integration') ctx.provide('pluginManager', {
      listBundles: async () => [{ name: '@deepseek-ai/dsh-subagent-codex', availability: 'installation', enabled: false, rows: [] }],
      setBundleEnabled: async () => ({ application: 'failed', error: { diagnostic: 'Save failed' } }),
    } as never)
    ctx.provide('tui', tui)
    const unbind = tui.bindPluginSettings({ entries: () => pluginSettingsEntries(ctx), edit: (id, signal) => editSettingsEntry(ctx, id, signal) })
    try {
      press(term, '/settings\r\t\r')
      await flushAsyncPaste()
      press(term, '\r'); await flushAsyncPaste()
      if (kind === 'field') {
        press(term, '\x1542\r'); await flushAsyncPaste()
        expect(term.visible().join('\n')).not.toContain('Save failed')
        press(term, '\x1b[B\x1b[B\r'); await flushAsyncPaste()
      }
      expect(term.visible().join('\n')).toContain('Save failed')
      if (kind === 'integration') { press(term, '\x1b[27u'); await flushAsyncPaste() }
      expect(term.visible().join('\n')).toContain(kind === 'field' ? 'Default timeout' : 'Enable integration')
    } finally { await unbind(); tui.dispose(); await ctx.fiber.dispose() }
  })

  it('settings audit: rolls back appearance after a failed async save and retains newer loaded preferences', async () => {
    const term = new ScrollingTerminal(100, 24), tui = new LocalTui(term, 'm', false)
    const pending = Promise.withResolvers<void>()
    const persist = vi.fn(() => pending.promise)
    tui.setPrefsPersist(persist)
    try {
      press(term, '/settings\r\t\x1b[C')
      expect(tui.prefs().theme).toBe('light')
      press(term, '\x1b[C')
      expect(persist).toHaveBeenCalledTimes(1)
      pending.reject(new Error('Appearance save failed'))
      await flushAsyncPaste()
      expect(tui.prefs().theme).toBe('dark')
      expect(term.visible().join('\n')).toContain('Appearance save failed')
      press(term, '\x1b[27u'); await flushAsyncPaste()
      const raced = Promise.withResolvers<void>()
      tui.setPrefsPersist(() => raced.promise)
      press(term, '\x1b[C')
      tui.applyStoredPrefs({ theme: 'nord', colors: false })
      raced.reject(new Error('Configuration changed'))
      await flushAsyncPaste()
      expect(tui.prefs().theme).toBe('nord')
    } finally { pending.resolve(); await tui.dispose() }
  })

  it.each(['resolve', 'reject'] as const)('settings audit: drains an in-flight preference save during idempotent disposal (%s)', async result => {
    const term = new FakeTerminal(), tui = new LocalTui(term, 'm', false)
    const pending = Promise.withResolvers<void>()
    tui.setPrefsPersist(() => pending.promise)
    press(term, '/settings\r\t\x1b[C')
    const disposed = tui.dispose()
    expect(tui.dispose()).toBe(disposed)
    const output = term.captured
    let drained = false
    void disposed.then(() => { drained = true })
    await flushAsyncPaste()
    expect(drained).toBe(false)
    tui.applyStoredPrefs({ theme: 'nord', colors: false })
    if (result === 'resolve') pending.resolve()
    else pending.reject(new Error('Late save failure'))
    await disposed
    expect(drained).toBe(true)
    expect(term.captured).toBe(output)
  })
})
