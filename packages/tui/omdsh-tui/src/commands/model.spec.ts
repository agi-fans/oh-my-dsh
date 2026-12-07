import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import { Context } from '@deepseek-ai/cordis'
import type { Agent } from '@deepseek-ai/dsh-agent'
import CommandRuntime from '@deepseek-ai/dsh-commands'
import { SessionId } from '@deepseek-ai/dsh-session'
import SessionStore from '@deepseek-ai/dsh-session-store'
import { createStoredSession } from '../test-support/session.ts'
import * as commandModel from './model.ts'
import { resolveModelQuery } from './model.ts'
import type { TuiService } from '../definition.ts'
import { DefaultModelSaveError } from '../session/session-controller.ts'
import { promptBrowserState } from '../runtime/prompt-browser.ts'
import type { SessionRuntime } from '../session/session-controller.ts'
import { readModelFavorites, writeModelFavorites } from '../session/model-favorites.ts'

describe('model command', () => {
  it('asks for a model in one searchable list instead of provider then model', async () => {
    const ctx = new Context()
    await ctx.plugin(SessionStore)
    await ctx.plugin(CommandRuntime)
    const prompt = vi.fn()
      .mockResolvedValueOnce('deepseek-official/deepseek-v4-flash')
    const tui = { prompt } as unknown as TuiService
    const runtime = {
      selection: () => ({ provider: 'deepseek-official', model: 'deepseek-v4-flash' }),
      changeSelection: vi.fn(async () => undefined),
    } as unknown as SessionRuntime
    const llm = {
      listProviders: () => [{ id: 'deepseek-official', name: 'DeepSeek' }],
      listModels: async () => [{ id: 'deepseek-v4-flash', name: 'DeepSeek V4 Flash' }],
      resolveModelInfo: async () => ({}),
    }
    ctx.provide('tui', tui)
    ctx.provide('omdshSession', runtime)
    ctx.provide('llm', llm as never)
    await ctx.plugin(commandModel)
    const session = createStoredSession(ctx, SessionId('model-command-test'))
    const agent = {
      id: session.id,
      session,
      status: 'idle',
      inbox: { nextTurn: [], nextStep: [] },
    } as unknown as Agent

    await ctx.commands.execute(agent, '/model', [], new AbortController().signal)

    // One prompt, not three: the provider is a column of the row, not a question.
    expect(prompt).toHaveBeenCalledTimes(1)
    const [request] = prompt.mock.calls[0] as [Record<string, unknown>]
    expect(request).toMatchObject({
      presentation: 'card',
      filterable: true,
      allowCustom: false,
      initialValue: 'deepseek-official/deepseek-v4-flash',
    })
    expect(request.options).toEqual([
      expect.objectContaining({ label: 'deepseek-official/deepseek-v4-flash', badge: { label: 'current', tone: 'success' } }),
    ])
    await ctx.fiber.dispose()
  })

  it('uses the selected model default even when the previous effort is supported', async () => {
    const ctx = new Context()
    await ctx.plugin(SessionStore)
    await ctx.plugin(CommandRuntime)
    const prompt = vi.fn().mockResolvedValueOnce('provider-a/model-a')
    const changeSelection = vi.fn(async () => undefined)
    ctx.provide('tui', { prompt } as unknown as TuiService)
    ctx.provide('omdshSession', {
      // The new model advertises both levels but defaults to low.
      selection: () => ({ provider: 'provider-b', model: 'model-b', reasoningEffort: 'high' }),
      changeSelection,
    } as unknown as SessionRuntime)
    ctx.provide('llm', {
      listProviders: () => [{ id: 'provider-a' }],
      listModels: async () => [{ id: 'model-a' }],
      resolveModelInfo: async () => ({ reasoning: { defaultEffort: 'low', efforts: [{ id: 'low' }, { id: 'high' }] } }),
    } as never)
    await ctx.plugin(commandModel)
    const session = createStoredSession(ctx, SessionId('model-effort-inherit-test'))
    const agent = { id: session.id, session, status: 'idle', inbox: { nextTurn: [], nextStep: [] } } as unknown as Agent

    await ctx.commands.execute(agent, '/model', [], new AbortController().signal)

    // Model selection applies the advertised default without another question.
    expect(prompt).toHaveBeenCalledTimes(1)
    expect(changeSelection).toHaveBeenCalledWith(agent,
      expect.objectContaining({ provider: 'provider-a', model: 'model-a', reasoningEffort: 'low' }),
      expect.anything(), { persist: true })
    await ctx.fiber.dispose()
  })

  it('leaves effort unspecified when the model advertises no default', async () => {
    const ctx = new Context()
    await ctx.plugin(SessionStore)
    await ctx.plugin(CommandRuntime)
    const prompt = vi.fn()
      .mockResolvedValueOnce('provider-a/model-a')
      .mockResolvedValueOnce('low')
    ctx.provide('tui', { prompt } as unknown as TuiService)
    ctx.provide('omdshSession', {
      selection: () => ({ provider: 'provider-b', model: 'model-b', reasoningEffort: 'high' }),
      changeSelection: vi.fn(async () => undefined),
    } as unknown as SessionRuntime)
    ctx.provide('llm', {
      listProviders: () => [{ id: 'provider-a' }],
      listModels: async () => [{ id: 'model-a' }],
      // `high` is not in this model's vocabulary, so the question is real.
      resolveModelInfo: async () => ({ reasoning: { efforts: [{ id: 'low' }, { id: 'medium' }] } }),
    } as never)
    await ctx.plugin(commandModel)
    const session = createStoredSession(ctx, SessionId('model-effort-ask-test'))
    const agent = { id: session.id, session, status: 'idle', inbox: { nextTurn: [], nextStep: [] } } as unknown as Agent

    await ctx.commands.execute(agent, '/model', [], new AbortController().signal)

    expect(prompt).toHaveBeenCalledTimes(1)
    expect(ctx.omdshSession.changeSelection).toHaveBeenCalledWith(agent, { provider: 'provider-a', model: 'model-a' }, expect.anything(), { persist: true })
    await ctx.fiber.dispose()
  })

  it('lists every provider together so search spans them', async () => {
    const ctx = new Context()
    await ctx.plugin(SessionStore)
    await ctx.plugin(CommandRuntime)
    const prompt = vi.fn().mockResolvedValueOnce('provider-b/model-b')
    ctx.provide('tui', { prompt } as unknown as TuiService)
    ctx.provide('omdshSession', {
      selection: () => ({ provider: 'provider-a', model: 'model-a' }),
      changeSelection: vi.fn(async () => undefined),
    } as unknown as SessionRuntime)
    ctx.provide('llm', {
      listProviders: () => [{ id: 'provider-a' }, { id: 'provider-b' }],
      listModels: async (provider: string) => [{ id: provider.replace('provider', 'model') }],
      resolveModelInfo: async () => ({}),
    } as never)
    await ctx.plugin(commandModel)
    const session = createStoredSession(ctx, SessionId('model-flat-list-test'))
    const agent = { id: session.id, session, status: 'idle', inbox: { nextTurn: [], nextStep: [] } } as unknown as Agent

    await ctx.commands.execute(agent, '/model', [], new AbortController().signal)

    // A reader who knows the model never has to answer "which provider first".
    expect(prompt).toHaveBeenCalledTimes(1)
    const [request] = prompt.mock.calls[0] as [{ options: { value: string }[] }]
    expect(request.options.map(option => option.value)).toEqual(['provider-a/model-a', 'provider-b/model-b'])
    await ctx.fiber.dispose()
  })

  it('switches only this session from the list without knowing the model id first', async () => {
    const ctx = new Context()
    await ctx.plugin(SessionStore)
    await ctx.plugin(CommandRuntime)
    // The action returns its prefix before the selected value.
    const prompt = vi.fn().mockResolvedValueOnce('\u0000session:provider-a/model-a')
    const changeSelection = vi.fn(async () => undefined)
    ctx.provide('tui', { prompt } as unknown as TuiService)
    ctx.provide('omdshSession', {
      selection: () => ({ provider: 'other', model: 'other-model' }),
      changeSelection,
    } as unknown as SessionRuntime)
    ctx.provide('llm', {
      listProviders: () => [{ id: 'provider-a' }],
      listModels: async () => [{ id: 'model-a' }],
      resolveModelInfo: async () => ({}),
    } as never)
    await ctx.plugin(commandModel)
    const session = createStoredSession(ctx, SessionId('model-session-action-test'))
    const agent = { id: session.id, session, status: 'idle', inbox: { nextTurn: [], nextStep: [] } } as unknown as Agent

    const result = await ctx.commands.execute(agent, '/model', [], new AbortController().signal)

    expect(result).toMatchObject({ result: { kind: 'success', text: expect.stringContaining('Session model: provider-a/model-a') } })
    // `persist: false` is what keeps the saved default untouched.
    expect(changeSelection).toHaveBeenCalledWith(agent, expect.objectContaining({ provider: 'provider-a' }), expect.anything(), { persist: false })
    await ctx.fiber.dispose()
  })

  it('uses a searchable full-screen page for a long model list', async () => {
    const ctx = new Context()
    await ctx.plugin(SessionStore)
    await ctx.plugin(CommandRuntime)
    const prompt = vi.fn().mockResolvedValueOnce('deepseek-official/model-1')
    ctx.provide('tui', { prompt } as unknown as TuiService)
    ctx.provide('omdshSession', {
      selection: () => ({ provider: 'deepseek-official', model: 'model-1' }),
      changeSelection: vi.fn(async () => undefined),
    } as unknown as SessionRuntime)
    ctx.provide('llm', {
      listProviders: () => [{ id: 'deepseek-official', name: 'DeepSeek' }],
      listModels: async () => Array.from({ length: 9 }, (_, index) => ({
        id: `model-${index + 1}`,
        name: `Model ${index + 1}`,
      })),
      resolveModelInfo: async () => ({}),
    } as never)
    await ctx.plugin(commandModel)
    const session = createStoredSession(ctx, SessionId('model-command-long-test'))
    const agent = {
      id: session.id,
      session,
      status: 'idle',
      inbox: { nextTurn: [], nextStep: [] },
    } as unknown as Agent

    await ctx.commands.execute(agent, '/model', [], new AbortController().signal)

    expect(prompt).toHaveBeenCalledWith(expect.objectContaining({
      presentation: 'card',
      filterable: true,
    }))
    await ctx.fiber.dispose()
  })

  it('cycles persisted favorites and the selected model reasoning effort', async () => {
    const home = mkdtempSync(join(tmpdir(), 'omdsh-model-command-'))
    const previousHome = process.env.OMDSH_HOME
    process.env.OMDSH_HOME = home
    writeModelFavorites(join(home, 'omdsh', 'model-favorites.json'), [
      { provider: 'provider-a', model: 'model-a' },
      { provider: 'provider-b', model: 'model-b' },
    ])
    const ctx = new Context()
    try {
      await ctx.plugin(SessionStore)
      await ctx.plugin(CommandRuntime)
      let current = { provider: 'provider-a', model: 'model-a', reasoningEffort: undefined as string | undefined }
      const changeSelection = vi.fn(async (_agent: Agent, selection: typeof current) => { current = selection })
      ctx.provide('tui', { prompt: vi.fn() } as unknown as TuiService)
      ctx.provide('omdshSession', {
        selection: () => current,
        changeSelection,
      } as unknown as SessionRuntime)
      ctx.provide('llm', {
        listProviders: () => [{ id: 'provider-a' }, { id: 'provider-b' }],
        listModels: async (provider: string) => [{ id: provider === 'provider-a' ? 'model-a' : 'model-b' }],
        resolveModelInfo: async (_provider: string, model: string) => model === 'model-b'
          ? { reasoning: { defaultEffort: 'low', efforts: [{ id: 'low' }, { id: 'high' }] } }
          : {},
      } as never)
      await ctx.plugin(commandModel)
      const session = createStoredSession(ctx, SessionId('model-cycle-test'))
      const agent = {
        id: session.id,
        session,
        status: 'idle',
        inbox: { nextTurn: [], nextStep: [] },
      } as unknown as Agent

      await ctx.commands.execute(agent, '/model next', [], new AbortController().signal)
      expect(current).toMatchObject({ provider: 'provider-b', model: 'model-b' })
      await ctx.commands.execute(agent, '/model reasoning', [], new AbortController().signal)
      expect(current).toMatchObject({ provider: 'provider-b', model: 'model-b', reasoningEffort: 'high' })
      expect(changeSelection).toHaveBeenCalledTimes(2)
    } finally {
      await ctx.fiber.dispose()
      if (previousHome === undefined) delete process.env.OMDSH_HOME
      else process.env.OMDSH_HOME = previousHome
    }
  })
})

describe('resolveModelQuery', () => {
  it.each([
    ['deepseek-account/deepseek-flash', 'deepseek-account', 'deepseek-flash'],
    ['magpie/auto/deepseek-v4.1-flash', 'magpie', 'auto/deepseek-v4.1-flash'],
    ['ollama/model:latest', 'ollama', 'model:latest'],
    ['ollama:model:latest', 'ollama', 'model:latest'],
    ['auto/deepseek-v4.1-flash', 'magpie', 'auto/deepseek-v4.1-flash'],
    ['model:latest', 'ollama', 'model:latest'],
  ])('resolves the displayed or legacy qualified ID %s', (query, provider, model) => {
    const entry = { provider, model, name: 'Display name', description: '' }
    expect(resolveModelQuery(query, [entry])).toEqual({ kind: 'exact', matches: [entry] })
  })

  it('keeps fuzzy bare model namespaces when the prefix is not a provider', () => {
    const entry = { provider: 'magpie', model: 'auto/deepseek-v4.1-flash', name: 'Flash', description: '' }
    expect(resolveModelQuery('auto/deepseek', [entry])).toEqual({ kind: 'fuzzy', matches: [entry] })
  })

  const catalog = [
    { provider: 'deepseek-official', model: 'deepseek-v4-pro', name: 'DeepSeek V4 Pro', description: 'flagship' },
    { provider: 'deepseek-official', model: 'deepseek-v4-flash', name: 'DeepSeek V4 Flash', description: 'fast' },
    { provider: 'mock-provider', model: 'deepseek-v4-pro', name: 'Mirror Pro', description: 'external' },
  ]

  it('resolves an exact provider:model qualifier', () => {
    const result = resolveModelQuery('deepseek-official:deepseek-v4-pro', catalog)
    expect(result).toMatchObject({ kind: 'exact', matches: [{ provider: 'deepseek-official' }] })
  })

  it('falls back to fuzzy within the qualified provider only', () => {
    const qualified = resolveModelQuery('mock-provider:v4', catalog)
    expect(qualified).toMatchObject({ kind: 'fuzzy', matches: [{ provider: 'mock-provider' }] })
    const elsewhere = resolveModelQuery('missing-provider:anything', catalog)
    expect(elsewhere).toEqual({ kind: 'unknown-provider', provider: 'missing-provider' })
    expect(resolveModelQuery('mock-provider/v4', catalog)).toEqual(qualified)
    expect(resolveModelQuery('missing-provider/anything', catalog)).toEqual(elsewhere)
  })

  it('returns every exact candidate with a case-folded collision', () => {
    const result = resolveModelQuery('deepseek-v4-pro', catalog)
    if (result.kind !== 'exact') throw new Error('expected exact resolution')
    expect(result.matches).toHaveLength(2)
  })

  it('finds fuzzy matches and reports the closest three on none', () => {
    const fuzzy = resolveModelQuery('flash', catalog)
    expect(fuzzy).toMatchObject({ kind: 'fuzzy' })
    const none = resolveModelQuery('zzz', catalog)
    expect(none.kind).toBe('none')
    if (none.kind === 'none') expect(none.closest.length).toBeLessThanOrEqual(3)
  })
})

describe('model query command', () => {
  async function queryEnv(rawInput: string, prompt = vi.fn()): Promise<{
    result: Awaited<ReturnType<CommandRuntime['execute']>>,
    selection: ReturnType<typeof vi.fn>,
    prompt: ReturnType<typeof vi.fn>,
    dispose: () => Promise<void>,
  }> {
    const ctx = new Context()
    await ctx.plugin(SessionStore)
    await ctx.plugin(CommandRuntime)
    const tui = { prompt } as unknown as TuiService
        const selection = vi.fn(async (_agent: unknown, _selection: unknown, _info?: unknown, _options?: { persist?: boolean }) => undefined)
    const runtime = {
      selection: () => ({ provider: 'deepseek-official', model: 'deepseek-v4-flash' }),
      changeSelection: selection,
    } as unknown as SessionRuntime
    const llm = {
      listProviders: () => [
        { id: 'deepseek-official', name: 'DeepSeek' },
        { id: 'mock-provider', name: 'Mirror' },
      ],
      listModels: async (provider: string) => provider === 'deepseek-official'
        ? [{ id: 'deepseek-v4-pro', name: 'DeepSeek V4 Pro' }, { id: 'deepseek-v4-flash', name: 'DeepSeek V4 Flash' }]
        : [{ id: 'deepseek-v4-pro', name: 'Mirror Pro' }, { id: 'mirror-pro', name: 'Mirror Pro' }],
      resolveModelInfo: async () => ({}),
    }
    ctx.provide('tui', tui)
    ctx.provide('omdshSession', runtime)
    ctx.provide('llm', llm as never)
    await ctx.plugin(commandModel)
    const session = createStoredSession(ctx, SessionId('model-query-command'))
    const agent = { id: session.id, session, status: 'idle', inbox: { nextTurn: [], nextStep: [] } } as unknown as Agent
    const result = await ctx.commands.execute(agent, rawInput, [], new AbortController().signal)
    return { result, selection, prompt, dispose: async () => { await ctx.fiber.dispose() } }
  }

  it('toggles favorites in the picker and switches from the favorites list', async () => {
    const home = mkdtempSync(join(tmpdir(), 'omdsh-model-picker-'))
    vi.stubEnv('OMDSH_HOME', home)
    try {
      const prompt = vi.fn().mockResolvedValueOnce('\u0000favorite:mock-provider/mirror-pro')
        .mockResolvedValueOnce('\u0000view').mockResolvedValueOnce('\u0000session:mock-provider/mirror-pro')
      const env = await queryEnv('/model', prompt)
      try {
        expect(readModelFavorites(join(home, 'omdsh', 'model-favorites.json'))).toEqual([{ provider: 'mock-provider', model: 'mirror-pro' }])
        expect(prompt.mock.calls[2]![0].options).toHaveLength(1)
        expect(env.selection.mock.calls[0]![3]).toEqual({ persist: false })
      } finally { await env.dispose() }
      const favorites = await queryEnv('/model favorites', vi.fn().mockResolvedValueOnce('mock-provider/mirror-pro'))
      try {
        expect(favorites.prompt.mock.calls[0]![0].options).toEqual([expect.objectContaining({ label: 'mock-provider/mirror-pro' })])
        expect(favorites.selection).toHaveBeenCalledTimes(1)
      } finally { await favorites.dispose() }
      const remove = await queryEnv('/model favorites', vi.fn().mockResolvedValueOnce('\u0000favorite:mock-provider/mirror-pro').mockResolvedValueOnce(null))
      try {
        expect(readModelFavorites(join(home, 'omdsh', 'model-favorites.json'))).toEqual([])
        expect(remove.selection).not.toHaveBeenCalled()
      } finally { await remove.dispose() }
    } finally { vi.unstubAllEnvs(); rmSync(home, { recursive: true, force: true }) }
  })

  it('switches a unique match and persists the default', async () => {
    const env = await queryEnv('/model mirror-pro')
    expect(env.selection).toHaveBeenCalledTimes(1)
    const call = env.selection.mock.calls[0] as unknown[]
    expect(call[3]).toEqual({ persist: true })
    expect(env.result.result).toMatchObject({ kind: 'success', text: 'Default model: mock-provider/mirror-pro' })
    await env.dispose()
  })

  it.each(['', '--session '])('accepts a completion row directly with scope %s', async scope => {
    const env = await queryEnv(`/model ${scope}deepseek-official/deepseek-v4-flash`)
    try {
      expect(env.result.result.kind).toBe('success')
      expect(env.prompt).not.toHaveBeenCalled()
      expect(env.selection).toHaveBeenCalledWith(expect.anything(),
        { provider: 'deepseek-official', model: 'deepseek-v4-flash' }, {}, { persist: scope === '' })
    } finally { await env.dispose() }
  })

  it('switches a unique match without persisting the default for --session', async () => {
    const env = await queryEnv('/model --session mirror-pro')
    expect(env.selection).toHaveBeenCalledTimes(1)
    const call = env.selection.mock.calls[0] as unknown[]
    expect(call[3]).toEqual({ persist: false })
    expect(env.result.result).toMatchObject({ kind: 'success', text: 'Session model: mock-provider/mirror-pro' })
    await env.dispose()
  })

  it('prompts on ambiguity and reports the nearest matches on zero hits', async () => {
    const env = await queryEnv('/model deepseek-v4-pro', vi.fn().mockResolvedValueOnce('mock-provider/deepseek-v4-pro'))
    expect(env.prompt).toHaveBeenCalledTimes(1)
    const call = env.selection.mock.calls[0] as unknown[]
    expect(call[1]).toMatchObject({ provider: 'mock-provider', model: 'deepseek-v4-pro' })
    await env.dispose()

    const miss = await queryEnv('/model zzz-not-a-model')
    expect(miss.result.result.kind).toBe('error')
    if (miss.result.result.kind === 'error') expect(miss.result.result.text).toContain('No model matches')
    await miss.dispose()
  })

  it('opens the same list for a bare --session instead of demanding a query', async () => {
    // `--session` used to require a model id because the scope had no picker.
    // The list makes the scope reachable on its own, so the flag is now a noun
    // the reader can browse rather than a syntax they have to spell.
    const prompt = vi.fn().mockResolvedValueOnce(null)
    const env = await queryEnv('/model --session', prompt)
    expect(prompt).toHaveBeenCalledTimes(1)
    expect(prompt.mock.calls[0]?.[0]).toMatchObject({
      presentation: 'card',
      filterable: true,
      question: 'Enter switches this session only',
    })
    // Cancelling the list is not an error.
    expect(env.result?.result).toMatchObject({ kind: 'success' })
    expect(env.selection).not.toHaveBeenCalled()
    await env.dispose()
  })
})


describe('model selection recovery', () => {
  async function harness() {
    const ctx = new Context()
    await ctx.plugin(SessionStore)
    await ctx.plugin(CommandRuntime)
    const prompt = vi.fn<TuiService['prompt']>(async () => null)
    let current = { provider: 'old', model: 'old-model' }
    const changeSelection = vi.fn(async (_agent: Agent, selection: typeof current) => { current = selection })
    const listModels = vi.fn(async (_provider: string) => [{ id: 'model' }])
    const resolveModelInfo = vi.fn(async () => ({}))
    ctx.provide('tui', { prompt, interactive: true } as never)
    ctx.provide('llm', { listProviders: () => [{ id: 'good' }, { id: 'bad' }], listModels, resolveModelInfo } as never)
    ctx.provide('omdshSession', { selection: () => current, changeSelection } as never)
    await ctx.plugin(commandModel)
    const session = createStoredSession(ctx, SessionId('model-recovery'))
    const agent = { id: session.id, session } as Agent
    return { ctx, prompt, changeSelection, listModels, resolveModelInfo,
      run: () => ctx.commands.execute(agent, '/model', [], new AbortController().signal) }
  }

  it('opens with ready models while a slow provider loads, then refreshes in place', async () => {
    const h = await harness()
    let finish!: (models: { id: string }[]) => void
    const slow = new Promise<{ id: string }[]>(resolve => { finish = resolve })
    h.listModels.mockImplementation(provider => provider === 'bad' ? slow : Promise.resolve([{ id: 'model' }]))
    h.prompt.mockImplementationOnce(async request => {
      expect(request.options).toEqual([expect.objectContaining({ value: 'good/model' })])
      expect(request.detail).toContain('Loading models… bad')
      const initialRows = request.refreshOptions!()
      expect(request.refreshOptions!()).toBe(initialRows)
      finish([{ id: 'late' }])
      await vi.waitFor(() => expect(request.refreshOptions!().map(row => row.value)).toEqual(['good/model', 'bad/late']))
      expect(request.refreshDocument!()).not.toContain('Loading models')
      return 'bad/late'
    })
    try {
      await h.run()
      expect(h.changeSelection).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ provider: 'bad', model: 'late' }), expect.anything(), expect.anything())
    } finally { await h.ctx.fiber.dispose() }
  })

  it('closes without waiting for a stalled catalog and ignores its late failure', async () => {
    const h = await harness()
    let fail!: (error: Error) => void
    h.listModels.mockImplementation(provider => provider === 'bad' ? new Promise((_resolve, reject) => { fail = reject }) : Promise.resolve([{ id: 'model' }]))
    try {
      await h.run()
      expect(h.prompt).toHaveBeenCalledOnce()
      const request = h.prompt.mock.calls[0]![0], rows = request.refreshOptions!(), detail = request.refreshDocument!()
      fail(new Error('late failure'))
      await new Promise(resolve => setImmediate(resolve))
      expect(request.refreshOptions!()).toBe(rows)
      expect(request.refreshDocument!()).toBe(detail)
      expect(h.changeSelection).not.toHaveBeenCalled()
    } finally { await h.ctx.fiber.dispose() }
  })

  it('discards an older refresh when a newer catalog has already loaded', async () => {
    const h = await harness()
    let finish!: (models: { id: string }[]) => void
    const stale = new Promise<{ id: string }[]>(resolve => { finish = resolve })
    h.listModels.mockImplementation(provider => provider === 'bad' ? stale : Promise.resolve([{ id: 'model' }]))
    h.prompt.mockImplementationOnce(async () => {
      h.listModels.mockResolvedValue([{ id: 'fresh' }])
      return '\u0000refresh'
    }).mockImplementationOnce(async request => {
      expect(request.options?.map(row => row.value)).toEqual(['good/fresh', 'bad/fresh'])
      finish([{ id: 'stale' }])
      await new Promise(resolve => setImmediate(resolve))
      expect(request.refreshOptions!().map(row => row.value)).toEqual(['good/fresh', 'bad/fresh'])
      return null
    })
    try { await h.run(); expect(h.changeSelection).not.toHaveBeenCalled() }
    finally { await h.ctx.fiber.dispose() }
  })

  it('keeps healthy providers and retains loaded rows when refreshing fails', async () => {
    const h = await harness()
    h.listModels.mockImplementation(async provider => {
      if (provider === 'bad') throw new Error('provider offline')
      return [{ id: 'model' }]
    })
    h.prompt.mockImplementationOnce(async request => {
      expect(request.options).toEqual([expect.objectContaining({ value: 'good/model' })])
      expect(request.detail).toContain('bad · provider offline')
      Object.assign(promptBrowserState(request)!, { query: 'good', selected: 'good/model' })
      h.listModels.mockRejectedValue(new Error('network offline'))
      return '\u0000refresh'
    })
    try {
      await h.run()
      expect(h.prompt.mock.calls[1]![0].options).toEqual([expect.objectContaining({ value: 'good/model' })])
      expect(promptBrowserState(h.prompt.mock.calls[1]![0])).toEqual({ query: 'good', selected: 'good/model' })
      expect(h.changeSelection).not.toHaveBeenCalled()
    } finally { await h.ctx.fiber.dispose() }
  })

  it('keeps the picker open after resolution fails and retries the same model', async () => {
    const h = await harness()
    h.resolveModelInfo.mockRejectedValueOnce(new Error('model unavailable'))
    h.prompt.mockResolvedValueOnce('good/model').mockResolvedValueOnce('good/model')
    try {
      expect((await h.run())?.result.kind).toBe('success')
      expect(h.prompt.mock.calls[1]![0]).toMatchObject({ detail: 'model unavailable', initialValue: 'good/model' })
      expect(h.changeSelection).toHaveBeenCalledTimes(1)
    } finally { await h.ctx.fiber.dispose() }
  })

  it.each(['retry', 'done', null])('offers recovery after the live model changes and saving fails (%s)', async action => {
    const h = await harness()
    h.changeSelection.mockRejectedValueOnce(new DefaultModelSaveError({ provider: 'good', model: 'model' }, new Error('disk full')))
    h.prompt.mockResolvedValueOnce('good/model').mockResolvedValueOnce(action)
    try {
      const result = await h.run()
      expect(h.prompt.mock.calls[1]![0]).toMatchObject({ title: 'Default model', detail: 'good/model\ndisk full' })
      expect(h.changeSelection).toHaveBeenCalledTimes(action === 'retry' ? 2 : 1)
      expect(result?.result).toMatchObject({ kind: 'success', text: expect.stringContaining(action === 'retry' ? 'Default model:' : 'Default model was not saved.') })
    } finally { await h.ctx.fiber.dispose() }
  })
})
