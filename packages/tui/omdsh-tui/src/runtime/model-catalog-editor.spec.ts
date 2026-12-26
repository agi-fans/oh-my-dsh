import { Context } from '@deepseek-ai/cordis'
import z from '@deepseek-ai/schemastery'
import { describe, expect, it, vi } from 'vitest'
import type { TuiPrompt } from '../definition.ts'
import { compatFieldsForProvider, editCompatOverrides, editModelCatalog, modelCompatFields, modelReasoningLevels } from './model-catalog-editor.ts'

type Answer = string | null | ((prompt: TuiPrompt) => string | null)
const levels = ['off', 'low', 'medium', 'high', 'future']
async function edit(answers: Answer[], models: Record<string, unknown>[] = [{ id: 'one' }], options: { inputField?: 'input' | 'inputModalities'; reasoningLevels?: string[]; language?: string; signal?: AbortSignal } = {}) {
  const ctx = new Context(), notice = vi.fn()
  const prompt = vi.fn(async (request: TuiPrompt) => { const answer = answers.shift(); return typeof answer === 'function' ? answer(request) : answer ?? null })
  ctx.provide('tui', { prompt, notice, prefs: () => ({ uiLanguage: options.language ?? 'en' }) } as never)
  try {
    const result = await editModelCatalog(ctx, { models, inputField: options.inputField ?? 'input', reasoningLevels: options.reasoningLevels ?? [] }, options.signal ?? new AbortController().signal)
    expect(answers).toEqual([])
    return { result, prompt, notice }
  } finally { await ctx.fiber.dispose() }
}

describe('model catalog drafts', () => {
  it('derives levels from the rehydrated adapter schema', () => {
    const schema = z.object({ providers: z.dict(z.object({ models: z.array(z.object({ reasoningEfforts: z.union([z.const(false), z.dict(z.union([z.string(), z.const(null)]), z.union(levels))]) })) })) }).toJSON()
    expect(modelReasoningLevels(schema)).toEqual(levels)
    expect(modelReasoningLevels(z.object({}).toJSON())).toEqual([])
  })

  it('inspects models without materializing the inherited catalog or reasoning fields', async () => {
    const h = await edit(['model:0', request => { expect(request.options?.some(row => row.value === 'reasoning')).toBe(false); return 'keep' }, '@keep'])
    expect(h.result).toBeUndefined()
  })

  it('validates fields and retains unknown options while editing and moving models', async () => {
    const models = [{ id: 'one', name: 'Original', contextWindow: 1000, maxTokens: 500, compat: { future: true } }, { id: 'two' }]
    const h = await edit(['model:0', 'id', 'two', request => { expect(request.detail).toContain('unique'); expect(request.initialInput).toBe('two'); return 'renamed' },
      'name', '', 'contextWindow', '1.5', request => { expect(request.detail).toContain('whole number'); return '64000' }, 'maxTokens', '', 'keep', 'down:model:0', '@keep'], models)
    expect(h.result).toEqual([{ id: 'two' }, { id: 'renamed', contextWindow: 64000, compat: { future: true } }])
    expect(models[0]?.name).toBe('Original')
  })

  it('adds, confirms deletion and cancels nested edits without leaking them', async () => {
    const h = await edit(['@add', 'three', 'model:1', 'name', 'Discarded', 'cancel', 'model:0', 'delete', 'cancel', 'delete', 'delete', '@keep'])
    expect(h.result).toEqual([{ id: 'three' }])
    expect((await edit(['model:0', 'name', 'Discarded', 'keep', '@cancel'])).result).toBeNull()
  })

  it('removes DeepSeek image constraints when selecting or restoring text-only input', async () => {
    const models = [{ id: 'one', inputModalities: ['text', 'image'], imagePixelBudget: 10000, imageTargetBytes: 20000, imageMaxBytes: 20000, unknown: 42 }]
    const h = await edit(['model:0', 'input', 'choose', '', 'input', 'choose', 'text', 'keep', '@keep'], models, { inputField: 'inputModalities' })
    expect(h.notice).toHaveBeenCalledWith('Select at least one input type', { level: 'error' })
    expect(h.result).toEqual([{ id: 'one', inputModalities: ['text'], unknown: 42 }])
    const inherited = await edit(['model:0', 'input', 'inherit', 'keep', '@keep'], models, { inputField: 'inputModalities' })
    expect(inherited.result).toEqual([{ id: 'one', unknown: 42 }])
  })

  it('edits pi-ai input separately and resets optional capacities without writing defaults', async () => {
    const h = await edit(['model:0', 'input', 'choose', 'text, image', 'contextWindow', '0', '-1', '9007199254740992', '', 'keep', '@keep'], [{ id: 'one', contextWindow: 6000, maxTokens: 2000 }])
    expect(h.result).toEqual([{ id: 'one', maxTokens: 2000, input: ['text', 'image'] }])
  })

  it('preserves unknown reasoning keys and edits off and thinking API values', async () => {
    const h = await edit(['model:0', 'reasoning', request => {
      const offRow = request.options?.find(row => row.value === 'level:off')
      expect(offRow?.disabled).not.toBe(true)
      expect(offRow?.preview).toBe('disabled')
      return '@levels'
    }, 'off, high, future', 'level:off', 'none', 'level:high', 'custom-high', '@done', 'keep', '@keep'], [{ id: 'one', reasoningEfforts: { off: 'disabled', high: 'old-high', unknown: 'keep' } }], { reasoningLevels: levels })
    expect(h.result).toEqual([{ id: 'one', reasoningEfforts: { off: 'none', high: 'custom-high', future: 'future', unknown: 'keep' } }])
  })

  it('requires a thinking level and defaults blank API values to their level', async () => {
    const h = await edit(['model:0', 'reasoning', '@levels', request => { expect(request.initialValues).toEqual(['off', 'low', 'medium', 'high']); return 'off' }, '@done', request => {
      expect(request.detail).toContain('thinking level'); return '@levels'
    }, 'off,low', 'level:low', '', '@done', 'keep', '@keep'], undefined, { reasoningLevels: levels })
    expect(h.result).toEqual([{ id: 'one', reasoningEfforts: { off: null, low: 'low' } }])
  })

  it.each(['@disable', '@inherit', '@cancel'])('handles reasoning %s without affecting the original map', async action => {
    const model = { id: 'one', reasoningEfforts: { high: 'custom-high' } }
    const h = await edit(['model:0', 'reasoning', action, 'keep', '@keep'], [model], { reasoningLevels: levels })
    expect(h.result).toEqual(action === '@cancel' ? undefined : [{ id: 'one', ...(action === '@disable' ? { reasoningEfforts: false } : {}) }])
    expect(model.reasoningEfforts.high).toBe('custom-high')
  })

  it('localizes chrome while leaving model names literal', async () => {
    await edit([request => { expect(request.options?.[0]?.label).toBe('Settings'); expect(request.options?.[0]?.preview).toBe('Apply'); expect(request.options?.find(row => row.value === '@add')?.label).toBe('添加模型'); return '@cancel' }], [{ id: 'Settings', name: 'Apply' }], { language: 'zh-CN' })
  })

  it('does not return an edit after interruption', async () => {
    const controller = new AbortController()
    expect((await edit([() => { controller.abort(); return '@add' }], undefined, { signal: controller.signal })).result).toBeNull()
  })

  it('derives compat descriptors from rehydrated schemas and edits boolean, enum, integer, and json-object fields while preserving unknown keys', async () => {
    const compatShape = z.object({
      supportsStore: z.boolean(),
      thinkingFormat: z.union(['openai', 'deepseek']),
      vllmPriority: z.number().step(1),
      chatTemplateKwargs: z.dict(z.any()),
    })
    const compatSchema = z.object({ providers: z.dict(z.object({ compat: compatShape, models: z.array(z.object({ compat: compatShape })) })) }).toJSON()
    const fields = modelCompatFields(compatSchema)
    expect(fields).toEqual([
      { key: 'supportsStore', kind: 'boolean' },
      { key: 'thinkingFormat', kind: 'enum', values: ['openai', 'deepseek'] },
      { key: 'vllmPriority', kind: 'integer' },
      { key: 'chatTemplateKwargs', kind: 'json-object' },
    ])
    expect(modelCompatFields(z.object({}).toJSON())).toEqual([])

    const original = { future: true, chatTemplateArgs: {} }
    const answers: Answer[] = [
      request => { expect(request.options?.find(row => row.value === '@reset')).toBeDefined(); return 'field:supportsStore' }, 'false',
      'field:thinkingFormat', 'deepseek',
      'field:vllmPriority', '1.5', request => { expect(request.detail).toContain('whole number'); return '2' },
      'field:chatTemplateKwargs', '{bad', request => { expect(request.detail).toContain('valid JSON'); return '[1]' },
      request => { expect(request.detail).toContain('JSON object'); return '{"enable_thinking":true}' },
      '@keep',
    ]
    const ctx = new Context()
    const prompt = vi.fn(async (request: TuiPrompt) => { const next = answers.shift(); return typeof next === 'function' ? next(request) : next ?? null })
    ctx.provide('tui', { prompt, notice: vi.fn(), prefs: () => ({ uiLanguage: 'en' }) } as never)
    try {
      const updated = await editCompatOverrides(ctx, original, fields, new AbortController().signal)
      expect(updated).toEqual({
        future: true,
        supportsStore: false,
        thinkingFormat: 'deepseek',
        vllmPriority: 2,
        chatTemplateKwargs: { enable_thinking: true },
      })
      expect(original).toEqual({ future: true, chatTemplateArgs: {} })

      answers.push('@keep')
      expect(await editCompatOverrides(ctx, updated, fields, new AbortController().signal)).toBeUndefined()

      answers.push('field:supportsStore', 'true', '@cancel')
      expect(await editCompatOverrides(ctx, updated, fields, new AbortController().signal)).toBeNull()

      answers.push('@reset', request => {
        expect(request.options?.find(row => row.value === '@reset')).toBeUndefined()
        return '@keep'
      })
      expect(await editCompatOverrides(ctx, updated, fields, new AbortController().signal)).toEqual({})
    } finally { await ctx.fiber.dispose() }
  })

  it('edits model-level compat overrides inside the catalog and omits compat when emptied', async () => {
    const compatFields = [{ key: 'supportsStore', kind: 'boolean' as const }]
    const ctx = new Context()
    const answers: Answer[] = [
      'model:0',
      request => { expect(request.options?.find(row => row.value === 'compat')?.badge?.label).toBe('Inherited'); return 'compat' },
      'field:supportsStore', 'false', '@keep',
      'keep', '@keep',
    ]
    const prompt = vi.fn(async (request: TuiPrompt) => { const next = answers.shift(); return typeof next === 'function' ? next(request) : next ?? null })
    ctx.provide('tui', { prompt, notice: vi.fn(), prefs: () => ({ uiLanguage: 'en' }) } as never)
    try {
      const edited = await editModelCatalog(ctx, {
        models: [{ id: 'one', compat: { chatTemplateKwargs: {} } }],
        inputField: 'input',
        reasoningLevels: [],
        compatFields,
      }, new AbortController().signal)
      expect(edited).toEqual([{ id: 'one', compat: { supportsStore: false } }])

      answers.push('model:0', 'compat', '@reset', '@keep', 'keep', '@keep')
      const cleared = await editModelCatalog(ctx, {
        models: [{ id: 'one', compat: { supportsStore: false } }],
        inputField: 'input',
        reasoningLevels: [],
        compatFields,
      }, new AbortController().signal)
      expect(cleared).toEqual([{ id: 'one' }])
    } finally { await ctx.fiber.dispose() }
  })

  it('filters compat fields by wire protocol and lets stale cross-protocol overrides be cleared', async () => {
    const schema = z.object({
      providers: z.dict(z.object({
        compat: z.object({
          supportsStore: z.boolean(),
          supportsTemperature: z.boolean(),
          supportsLongCacheRetention: z.boolean(),
          supportsStrictMode: z.boolean(),
          futureField: z.boolean(),
        }),
      })),
    }).toJSON()
    const all = modelCompatFields(schema)

    expect(compatFieldsForProvider(all, { api: 'anthropic-messages', custom: true }).map(item => item.key)).toEqual([
      'supportsTemperature',
      'supportsLongCacheRetention',
      'futureField',
    ])
    expect(compatFieldsForProvider(all, { provider: 'anthropic' }).map(item => item.key)).toEqual([
      'supportsTemperature',
      'supportsLongCacheRetention',
      'futureField',
    ])
    expect(compatFieldsForProvider(all, { provider: 'google' }).map(item => item.key)).toEqual([
      'supportsStrictMode',
      'futureField',
    ])
    expect(compatFieldsForProvider(all, { provider: 'openrouter' })).toEqual([
      { key: 'supportsStore', kind: 'boolean', protocols: ['openai-completions'] },
      { key: 'supportsTemperature', kind: 'boolean', protocols: ['anthropic-messages'] },
      { key: 'supportsLongCacheRetention', kind: 'boolean', protocols: ['openai-completions', 'anthropic-messages'] },
      { key: 'supportsStrictMode', kind: 'boolean', protocols: ['openai-completions'] },
      { key: 'futureField', kind: 'boolean' },
    ])
    expect(compatFieldsForProvider(all, { api: 'future-protocol', custom: true }).map(item => item.key)).toEqual(all.map(item => item.key))

    const anthropicFields = compatFieldsForProvider(all, { api: 'anthropic-messages', custom: true })
    const ctx = new Context()
    const answers: Answer[] = [
      request => {
        expect(request.options?.find(option => option.value === 'field:supportsStore')).toBeUndefined()
        expect(request.options?.find(option => option.value === 'stale:supportsStore')?.preview).toContain('Unsupported for this protocol')
        return 'stale:supportsStore'
      },
      '@inherit',
      '@keep',
    ]
    const prompt = vi.fn(async (request: TuiPrompt) => { const next = answers.shift(); return typeof next === 'function' ? next(request) : next ?? null })
    ctx.provide('tui', { prompt, notice: vi.fn(), prefs: () => ({ uiLanguage: 'en' }) } as never)
    try {
      const cleaned = await editCompatOverrides(ctx, { supportsStore: false, future: true }, anthropicFields, new AbortController().signal)
      expect(cleaned).toEqual({ future: true })
    } finally { await ctx.fiber.dispose() }
  })
})
