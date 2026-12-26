import { describe, expect, it, vi } from 'vitest'
import { Context } from '@deepseek-ai/cordis'
import type { AuxiliarySlotDescriptor } from '@deepseek-ai/dsh-auxiliary-model/types'
import type { SettingsDescriptor, SettingsPathOp } from '@deepseek-ai/dsh-settings'
import z from '@deepseek-ai/schemastery'
import type { TuiPrompt } from '../definition.ts'
import { AUXILIARY_SETTINGS_ID, auxiliaryModelSettingsEntry, openAuxiliaryModelSettings } from './auxiliary-model-settings.ts'
import { editSettingsEntry, pluginSettingsEntries } from './plugin-settings.ts'

const SHARED_SCHEMA = z.object({
  model: z.union(['automatic', z.object({ provider: z.string(), model: z.string() })]).default('automatic'),
  reasoningEffort: z.string(),
  candidates: z.array(z.object({ provider: z.string(), model: z.string() })).default([]),
}).toJSON()

const SLOT_SCHEMA = z.object({
  model: z.union(['auxiliary', 'primary', z.object({ provider: z.string(), model: z.string() })]),
  reasoningEffort: z.string(),
}).toJSON()

function createHarness(options: {
  sharedValue?: Record<string, unknown>
  sharedUser?: Record<string, unknown>
  taskValue?: Record<string, unknown>
  taskUser?: Record<string, unknown>
  writable?: boolean
  answers?: (string | null)[]
} = {}) {
  const ctx = new Context()
  const tasks: AuxiliarySlotDescriptor[] = [
    {
      id: 'session-title',
      settingsNs: 'auxiliary-model-session-title',
      label: { en: 'Session titles', zh: '会话标题' },
      defaultModel: 'auxiliary',
      defaultEffort: 'lowest',
      notice: 'sessionLog',
    },
    {
      id: 'auto-review',
      settingsNs: 'auxiliary-model-auto-review',
      label: { en: 'Auto review', zh: '自动审查' },
      defaultModel: 'primary',
      defaultEffort: 'inherit',
      notice: 'fullAccess',
    },
  ]

  const sections = new Map<string, SettingsDescriptor>([
    ['auxiliary-model', {
      ns: 'auxiliary-model' as SettingsDescriptor['ns'],
      applies: 'live',
      schema: SHARED_SCHEMA,
      value: options.sharedValue ?? { model: 'automatic', candidates: [{ provider: 'deepseek-official', model: 'deepseek-chat' }] },
      base: { model: 'automatic', candidates: [{ provider: 'deepseek-official', model: 'deepseek-chat' }] },
      user: options.sharedUser ?? {},
      revision: 1,
      autoGenerate: false,
    }],
    ['auxiliary-model-session-title', {
      ns: 'auxiliary-model-session-title' as SettingsDescriptor['ns'],
      applies: 'live',
      schema: SLOT_SCHEMA,
      value: options.taskValue ?? {},
      base: {},
      user: options.taskUser ?? {},
      revision: 1,
      autoGenerate: false,
    }],
    ['auxiliary-model-auto-review', {
      ns: 'auxiliary-model-auto-review' as SettingsDescriptor['ns'],
      applies: 'live',
      schema: SLOT_SCHEMA,
      value: {},
      base: {},
      user: {},
      revision: 1,
      autoGenerate: false,
    }],
  ])

  const mutations: { ns: string; ops: SettingsPathOp[]; revision: number }[] = []
  const mutate = vi.fn(async (ns: string, ops: SettingsPathOp[], revision: number) => {
    mutations.push({ ns, ops, revision })
    const current = sections.get(ns)
    if (current === undefined) return
    const nextValue = { ...(current.value as Record<string, unknown>) }
    const nextUser = { ...(current.user as Record<string, unknown>) }
    for (const op of ops) {
      const key = op.path[0]
      if (key === undefined) continue
      if (op.op === 'set') {
        nextValue[key] = op.value
        nextUser[key] = op.value
      } else if (op.op === 'unset') {
        delete nextUser[key]
        const base = current.base as Record<string, unknown>
        if (Object.hasOwn(base, key)) nextValue[key] = base[key]
        else delete nextValue[key]
      }
    }
    sections.set(ns, { ...current, value: nextValue, user: nextUser, revision: current.revision + 1 })
  })

  const queue = [...(options.answers ?? [])]
  const prompts: TuiPrompt[] = []
  const notices: string[] = []

  ctx.provide('settings', {
    writable: options.writable ?? true,
    describe: () => [...sections.values()],
    mutate,
  } as never)

  ctx.provide('auxiliaryModel', {
    list: () => tasks,
    previewAutomatic: () => ({ provider: 'deepseek-official', model: 'deepseek-chat' }),
  } as never)

  ctx.provide('llm', {
    listProviders: () => [{ id: 'deepseek-official' }],
    listModels: async () => [
      { provider: 'deepseek-official', id: 'deepseek-chat', name: 'DeepSeek Chat' },
      { provider: 'deepseek-official', id: 'deepseek-reasoner', name: 'DeepSeek Reasoner' },
    ],
    resolveModelInfo: async (_provider: string, model: string) => ({
      provider: 'deepseek-official',
      id: model,
      name: model,
      reasoning: {
        efforts: [
          { id: 'off', name: 'Off' },
          { id: 'high', name: 'High' },
        ],
      },
    }),
  } as never)

  ctx.provide('tui', {
    prefs: () => ({ uiLanguage: 'en' }),
    notice: (msg: string) => { notices.push(msg) },
    prompt: vi.fn(async (req: TuiPrompt) => {
      prompts.push(req)
      return queue.length > 0 ? queue.shift()! : null
    }),
  } as never)

  return { ctx, mutations, prompts, notices, signal: new AbortController().signal }
}

describe('auxiliary model settings', () => {
  it('registers under Models / Model selection and hides auto:false auxiliary rows from Advanced', async () => {
    const h = createHarness({
      taskValue: { model: 'primary' },
      taskUser: { model: 'primary' },
    })
    try {
      const entries = pluginSettingsEntries(h.ctx)
      const row = entries.find(entry => entry.id === AUXILIARY_SETTINGS_ID)
      expect(row).toMatchObject({
        id: 'models:auxiliary',
        section: 'models',
        subgroup: 'Model selection',
        label: 'Auxiliary models',
        summary: 'Automatic · 1 task override',
      })
      expect(entries.some(entry => entry.id.startsWith('advanced:auxiliary-model'))).toBe(false)
    } finally {
      await h.ctx.fiber.dispose()
    }
  })

  it('saves shared model override and per-task model/effort overrides with revision-checked writes', async () => {
    const routeValue = `route:${encodeURIComponent(JSON.stringify(['deepseek-official', 'deepseek-reasoner']))}`
    const h = createHarness({
      answers: [
        'shared:model',
        routeValue,
        'task:session-title',
        'model',
        '@primary',
        'effort',
        'effort:off',
        null,
        null,
      ],
    })
    try {
      await editSettingsEntry(h.ctx, AUXILIARY_SETTINGS_ID, h.signal)
      expect(h.mutations).toEqual([
        {
          ns: 'auxiliary-model',
          revision: 1,
          ops: [{ op: 'set', path: ['model'], value: { provider: 'deepseek-official', model: 'deepseek-reasoner' } }],
        },
        {
          ns: 'auxiliary-model-session-title',
          revision: 1,
          ops: [{ op: 'set', path: ['model'], value: 'primary' }],
        },
        {
          ns: 'auxiliary-model-session-title',
          revision: 2,
          ops: [{ op: 'set', path: ['reasoningEffort'], value: 'off' }],
        },
      ])
      expect(auxiliaryModelSettingsEntry(h.ctx)[0]?.summary).toBe('deepseek-reasoner · deepseek-official · 1 task override')
    } finally {
      await h.ctx.fiber.dispose()
    }
  })

  it('restores overrides when opened in reset-only mode', async () => {
    const h = createHarness({
      sharedValue: { model: { provider: 'deepseek-official', model: 'deepseek-chat' }, candidates: [] },
      sharedUser: { model: { provider: 'deepseek-official', model: 'deepseek-chat' } },
      answers: ['auxiliary-model', 'accept'],
    })
    try {
      await openAuxiliaryModelSettings(h.ctx, h.signal, true)
      expect(h.mutations).toEqual([
        {
          ns: 'auxiliary-model',
          revision: 1,
          ops: [{ op: 'unset', path: ['model'] }, { op: 'unset', path: ['reasoningEffort'] }],
        },
      ])
    } finally {
      await h.ctx.fiber.dispose()
    }
  })
})
