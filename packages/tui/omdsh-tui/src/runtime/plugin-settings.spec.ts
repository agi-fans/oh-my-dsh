import { describe, expect, it, vi } from 'vitest'
import { Context } from '@deepseek-ai/cordis'
import z from '@deepseek-ai/schemastery'
import type { TuiPrompt, TuiService } from '../definition.ts'
import * as config from './plugin-settings.ts'

const schema = z.object({
  timeout: z.number().min(1).step(1).description('Maximum wait in seconds'),
  mode: z.union(['fast', 'slow']),
  nested: z.object({ max: z.number() }),
  apiKey: z.string().role('secret'),
  apiKeyEnv: z.string().role('credential-ref'),
  profiles: z.array(z.object({ key: z.string().role('secret') })),
  hidden: z.string().hidden(),
})

describe('plugin configuration', () => {
  it('omits deprecated fields and their nested children', () => {
    const fields = config.configFields(z.object({ old: z.string().deprecated(), removed: z.object({ nested: z.string() }).deprecated(), current: z.boolean() }))
    expect(fields.map(field => field.path.join('.'))).toEqual(['current'])
  })
  it('flattens objects, hides private fields, and protects compound secrets', () => {
    const fields = config.configFields(new z(schema.toJSON()))
    expect(fields.map(field => field.path.join('.'))).toEqual(['timeout', 'mode', 'nested.max', 'apiKey', 'apiKeyEnv', 'profiles'])
    expect(fields.find(field => field.secret)?.path).toEqual(['apiKey'])
    expect(fields.find(field => field.protected)?.path).toEqual(['profiles'])
    expect(config.parseConfigValue(fields[0]!, '42')).toBe(42)
    expect(() => config.parseConfigValue(fields[0]!, '0')).toThrow()
    expect(config.parseConfigValue(fields[1]!, '"fast"')).toBe('fast')
  })

  async function harness(answers: readonly (string | null)[], uiLanguage: 'en' | 'zh-CN' = 'en') {
    const ctx = new Context()
    const prompt = vi.fn<TuiService['prompt']>(async (request) => {
      if (request.options?.some(option => option.value === 'discard') && request.options?.some(option => option.value === 'keep')) return 'discard'
      return null
    })
    for (const answer of answers) prompt.mockResolvedValueOnce(answer)
    const section = { ns: 'web-search-deepseek', schema: schema.toJSON(), revision: 7,
      value: { timeout: 12, mode: 'fast' }, base: { timeout: 10 }, user: { timeout: 12 }, applies: 'live', autoGenerate: true }
    const mutate = vi.fn(async () => {})
    const set = vi.fn(async (_ref: string, _value: string) => {})
    const unset = vi.fn(async (_ref: string) => {})
    const notice = vi.fn()
    const describe = vi.fn(() => [section])
    ctx.provide('settings', { describe, writable: true, mutate } as never)
    ctx.provide('credentials', { set, unset } as never)
    const commandOutput = vi.fn()
    ctx.provide('tui', { prompt, notice, commandOutput, prefs: () => ({ uiLanguage }) } as unknown as TuiService)
    return { ctx, prompt, notice, commandOutput, mutate, set, unset, section, describe }
  }

  it('writes only the new-session permission default using the displayed revision', async () => {
    const h = await harness(['workspace-write'])
    h.section.ns = 'permission'
    h.section.schema = z.object({ defaultPreset: z.string() }).toJSON()
    const select = vi.fn()
    h.ctx.provide('permissionPresets', { defaultPreset: 'read-only', select, catalog: () => ({ defaultPreset: 'read-only',
      defaultOptions: [{ value: 'read-only', name: 'Read Only' }, { value: 'workspace-write', name: 'Workspace Write' }],
      options: [{ value: 'auto', name: 'Auto review' }] }) } as never)
    try {
      expect(config.pluginSettingsEntries(h.ctx)[0]).toMatchObject({ section: 'general', summary: 'read-only' })
      await config.editSettingsEntry(h.ctx, 'permission', new AbortController().signal)
      expect(h.prompt.mock.calls[0]?.[0]).toMatchObject({ initialValue: 'read-only', options: [expect.objectContaining({ value: 'read-only' }), expect.objectContaining({ value: 'workspace-write' })] })
      expect(h.mutate).toHaveBeenCalledWith('permission', [{ op: 'set', path: ['defaultPreset'], value: 'workspace-write' }], 7)
      expect(select).not.toHaveBeenCalled()
    } finally { await h.ctx.fiber.dispose() }
  })

  it('selects a healthy default Agent preset without recomposing the current session', async () => {
    const h = await harness(['cordis'])
    h.section.ns = 'agent-preset-registry'
    h.section.schema = z.object({ selectedDefault: z.string() }).toJSON()
    const recompose = vi.fn()
    h.ctx.provide('agentPresets', { defaultId: 'standard', recompose, list: async () => [
      { id: 'standard', name: 'Standard' }, { id: 'cordis', name: 'Creator' }, { id: 'broken', broken: 'load failed' },
    ] } as never)
    try {
      await config.editSettingsEntry(h.ctx, 'agent-preset-registry', new AbortController().signal)
      expect(h.prompt.mock.calls[0]?.[0]).toMatchObject({ initialValue: 'standard', options: [expect.objectContaining({ value: 'standard' }), expect.objectContaining({ value: 'cordis' })] })
      expect(h.mutate).toHaveBeenCalledWith('agent-preset-registry', [{ op: 'set', path: ['selectedDefault'], value: 'cordis' }], 7)
      expect(recompose).not.toHaveBeenCalled()
    } finally { await h.ctx.fiber.dispose() }
  })

  it('keeps curated forms in Settings and exposes full raw plugin fields only through rawPluginSettingsEntries', async () => {
    const h = await harness([])
    const descriptors = [
      { ...h.section, ns: 'tui', schema: z.object({ theme: z.string(), statusBar: z.dict(z.string()), foldDensity: z.string(), hideThinking: z.boolean(), showFileChanges: z.boolean(), future: z.boolean() }).toJSON() },
      { ...h.section, ns: 'agent-behavior', schema: z.object({ language: z.string() }).toJSON() },
      { ...h.section, ns: 'sample-form', schema: z.object({ mode: z.union(['off', 'one', 'two'] as const), future: z.string() }).toJSON() },
      { ...h.section, ns: 'agent-loop', schema: z.object({ maxParallelToolCalls: z.number() }).toJSON() },
      { ...h.section, ns: 'agent-team', schema: z.object({ defaultEnabled: z.boolean().default(false), maxTasks: z.number().default(256) }).toJSON() },
      { ...h.section, ns: 'bash', schema: z.object({ timeoutMs: z.number(), maxTimeoutMs: z.number(), cwd: z.string() }).toJSON() },
      { ...h.section, ns: 'permission', schema: z.object({ defaultPreset: z.string(), future: z.boolean() }).toJSON() },
      { ...h.section, ns: 'agent-preset-registry', schema: z.object({ selectedDefault: z.string() }).toJSON() },
      { ...h.section, ns: 'private-page', autoGenerate: false },
      { ...h.section, ns: 'third-party' },
    ]
    h.describe.mockReturnValue(descriptors)
    h.ctx.provide('pluginManager', {} as never)
    try {
      const entries = config.pluginSettingsEntries(h.ctx)
      expect(entries.some(entry => entry.section === 'advanced')).toBe(false)
      expect(entries.find(entry => entry.id === 'permission')).toMatchObject({ subgroup: 'Session controls' })
      expect(entries.find(entry => entry.id === 'agent-preset-registry')).toMatchObject({ subgroup: 'Session controls' })
      expect(entries.find(entry => entry.id === 'agent-team')).toMatchObject({ section: 'agent', fields: ['defaultEnabled'], inline: { path: ['defaultEnabled'], value: 'Off' } })
      expect(entries.some(entry => entry.id === 'agent-behavior' || entry.id === 'private-page' || entry.id === 'third-party' || entry.id === 'sample-form')).toBe(false)
      expect(entries.find(entry => entry.id === 'agent-loop')?.section).toBe('tools')
      expect(entries.find(entry => entry.id === 'bash')).toMatchObject({ section: 'tools', fields: ['timeoutMs'] })

      const raw = config.rawPluginSettingsEntries(h.ctx)
      expect(raw.find(entry => entry.id === 'raw:bash')).toMatchObject({ namespace: 'bash', fields: ['timeoutMs', 'maxTimeoutMs'] })
      expect(raw.find(entry => entry.id === 'raw:sample-form')).toMatchObject({ namespace: 'sample-form', fields: ['mode', 'future'] })
      expect(raw.find(entry => entry.id === 'raw:private-page')).toMatchObject({ namespace: 'private-page' })
      expect(raw.find(entry => entry.id === 'raw:third-party')).toMatchObject({ namespace: 'third-party' })
      expect(raw.some(entry => entry.namespace === 'tui' || entry.namespace === 'permission')).toBe(false)
    } finally { await h.ctx.fiber.dispose() }
  })

  it('keeps third-party namespaces distinct from product and native control identities', async () => {
    const h = await harness([])
    h.describe.mockReturnValue(['sample-form', 'raw:sample-form', 'integration:legacy', 'constructor'].map(ns => ({ ...h.section, ns,
      schema: z.object({ mode: z.union(['off', 'one', 'two'] as const), extra: z.string() }).toJSON() })))
    h.ctx.provide('pluginManager', {} as never)
    try {
      const entries = config.rawPluginSettingsEntries(h.ctx)
      expect(new Set(entries.map(entry => entry.id)).size).toBe(entries.length)
      expect(entries.find(entry => entry.id === 'raw:integration:legacy')?.namespace).toBe('integration:legacy')
      expect(entries.find(entry => entry.id === 'raw:constructor')?.fields).toEqual(['mode', 'extra'])
    } finally { await h.ctx.fiber.dispose() }
  })

  it('edits product labels with schema validation and writes only the original owner path', async () => {
    // A union value is written as JSON, which is what the option list carries.
    const h = await harness(['0', '"two"', null])
    h.section.ns = 'file-recovery'
    h.section.schema = z.object({ enabled: z.union(['off', 'one', 'two'] as const) }).toJSON()
    try {
      await config.editSettingsEntry(h.ctx, 'file-recovery', new AbortController().signal)
      expect(h.prompt.mock.calls[0]![0]).toMatchObject({ title: 'File recovery snapshots', options: expect.arrayContaining([expect.objectContaining({ label: 'Snapshots' })]) })
      expect(h.prompt.mock.calls[1]![0].options?.map(option => option.label)).toEqual(['off', 'one', 'two'])
      expect(h.mutate).toHaveBeenCalledWith('file-recovery', [{ op: 'set', path: ['enabled'], value: 'two' }], 7)
      expect(h.notice).toHaveBeenCalledWith('Snapshots: saved.', { transient: true })
    } finally { await h.ctx.fiber.dispose() }
  })

  it('exposes custom-page Forge fields in raw plugin settings while Settings shows the unified Forge panel', async () => {
    const h = await harness([])
    h.describe.mockReturnValue([
      { ...h.section, ns: 'forge-github', autoGenerate: false,
        schema: z.object({ hosts: z.array(z.string()), timeoutMs: z.number() }).toJSON() },
      { ...h.section, ns: 'llm-deepseek', autoGenerate: false,
        schema: z.object({ apiKey: z.string() }).toJSON() },
    ])
    h.ctx.provide('pluginManager', {} as never)
    try {
      expect(config.pluginSettingsEntries(h.ctx)).toMatchObject([
        { id: 'forge:settings', label: 'Forge PR/MR', section: 'integrations' },
      ])
      expect(config.rawPluginSettingsEntries(h.ctx)).toMatchObject([
        { id: 'raw:forge-github', namespace: 'forge-github', section: 'advanced', fields: ['hosts', 'timeoutMs'] },
      ])
    } finally { await h.ctx.fiber.dispose() }
  })

  it.each([
    ['timeoutMs', 30_000, '30s', '2m', 120_000],
    ['maxOutputBytes', 2_097_152, '2 MiB', '512 KiB', 524_288],
  ] as const)('prefills %s with readable units and validates the converted number', async (path, current, initialInput, answer, expected) => {
    const h = await harness([path, answer, '@apply'])
    h.section.ns = 'bash'
    h.section.schema = z.object({ [path]: z.number().min(1).step(1) }).toJSON()
    Object.assign(h.section.value, { [path]: current })
    try {
      await config.editSettingsEntry(h.ctx, 'bash', new AbortController().signal)
      expect(h.prompt.mock.calls[1]![0]).toMatchObject({ initialInput, question: path === 'timeoutMs' ? 'Default timeout' : 'Output limit' })
      expect(h.mutate).toHaveBeenCalledWith('bash', [{ op: 'set', path: [path], value: expected }], 7)
    } finally { await h.ctx.fiber.dispose() }
  })

  it('preselects the effective enum and does not prefill secrets', async () => {
    const h = await harness(['0', null, null])
    h.section.ns = 'web'
    h.section.schema = z.object({ searchProvider: z.union(['deepseek-search-api', 'deepseek-official']) }).toJSON()
    Object.assign(h.section.value, { searchProvider: 'deepseek-official' })
    try {
      await config.editSettingsEntry(h.ctx, 'web', new AbortController().signal)
      expect(h.prompt.mock.calls[1]![0].initialValue).toBe('"deepseek-official"')
      h.section.ns = 'secret-owner'
      h.section.schema = z.object({ apiKey: z.string().role('secret') }).toJSON()
      h.prompt.mockResolvedValueOnce('0').mockResolvedValueOnce('set').mockResolvedValueOnce(null).mockResolvedValueOnce(null)
      await config.editPluginSettings(h.ctx, 'secret-owner', new AbortController().signal)
      const secret = h.prompt.mock.calls.find(([request]) => request.secret)?.[0]
      expect(secret).toMatchObject({ secret: true })
      expect(secret).not.toHaveProperty('initialInput')
      expect(secret).not.toHaveProperty('initialValue')
    } finally { await h.ctx.fiber.dispose() }
  })

  it.each(['theme', 'statusDensity', 'statusReset', 'agentLanguage'])('restores only the chosen %s override after confirmation', async id => {
    const h = await harness(['restore'])
    h.section.ns = id === 'agentLanguage' ? 'agent-behavior' : 'tui'
    h.section.schema = z.object({ theme: z.string(), language: z.string(), statusBar: z.object({ colors: z.object({ context: z.string() }) }) }).toJSON()
    try {
      await config.resetSettingsControl(h.ctx, id, undefined, new AbortController().signal, 'Readable label')
      const paths = id === 'statusReset' ? [['statusBar'], ['statusPreset']] : id === 'statusDensity' ? [['statusBar', 'density']] : [[id === 'agentLanguage' ? 'language' : 'theme']]
      expect(h.prompt.mock.calls[0]![0].question).toBe('Reset Readable label to default?')
      expect(h.mutate).toHaveBeenCalledWith(h.section.ns, paths.map(path => ({ op: 'unset', path })), 7)
    } finally { await h.ctx.fiber.dispose() }
  })

  it('restores only the selected status item visibility', async () => {
    const h = await harness(['restore'])
    h.describe.mockReturnValue([{ ...h.section, ns: 'tui',
      base: { timeout: 10, statusBar: { shown: ['context'] } },
      user: { timeout: 12, statusBar: { hidden: ['context', 'effort'], shown: ['speed'] } },
    } as typeof h.section])
    try {
      await config.resetSettingsControl(h.ctx, 'statusItem:context', undefined, new AbortController().signal, 'Context')
      expect(h.prompt.mock.calls[0]![0].question).toBe('Reset Context to default?')
      expect(h.mutate).toHaveBeenCalledWith('tui', [
        { op: 'set', path: ['statusBar', 'hidden'], value: ['effort'] },
        { op: 'set', path: ['statusBar', 'shown'], value: ['speed', 'context'] },
      ], 7)
    } finally { await h.ctx.fiber.dispose() }
  })

  it('localizes inherited-setting summaries in Simplified Chinese', async () => {
    const h = await harness(['restore'], 'zh-CN')
    h.describe.mockReturnValue([{ ...h.section, ns: 'tui',
      base: { timeout: 10, statusBar: { shown: ['context'] } },
      user: { timeout: 12, statusBar: { hidden: ['context'] } },
    } as typeof h.section])
    try {
      await config.resetSettingsControl(h.ctx, 'statusItem:context', undefined, new AbortController().signal, 'Context')
      expect(h.prompt.mock.calls[0]![0].detail).toBe('显示')
      expect(h.notice).toHaveBeenCalledWith('已恢复默认。', { transient: true })
      await config.resetSettingsControl(h.ctx, 'statusReset', undefined, new AbortController().signal, 'Readable label')
      const reset = h.prompt.mock.calls[1]![0]
      expect(reset.title).toBe('恢复默认')
      expect(reset.detail).toContain('上下文：百分比')
      expect(reset.detail).toContain('遥测：')
      expect(reset.detail).toContain('标题栏：')
      await config.resetSettingsControl(h.ctx, 'theme', undefined, new AbortController().signal, 'Readable label')
      expect(h.prompt.mock.calls[2]![0].detail).toContain('Readable label: 未设置')
    } finally { await h.ctx.fiber.dispose() }
  })

  it('keeps agent preset ids and names out of the shared dictionary', async () => {
    const h = await harness([], 'zh-CN')
    h.section.ns = 'agent-preset-registry'
    h.section.schema = z.object({ selectedDefault: z.string() }).toJSON() as never
    h.section.value = { selectedDefault: 'Cancel' } as never
    h.ctx.provide('agentPresets', { defaultId: 'Cancel', list: async () => [
      { id: 'standard' }, { id: 'Cancel' }, { id: 'custom', name: 'Cancel' },
    ] } as never)
    try {
      await config.editPluginSettings(h.ctx, 'agent-preset-registry', new AbortController().signal, ['selectedDefault'], {
        label: 'Default Agent preset', fields: { selectedDefault: 'Default Agent preset' },
      })
      const request = h.prompt.mock.calls[0]![0]
      expect(request.options?.map(option => option.label)).toEqual(['Standard', 'Cancel', 'Cancel'])
      expect(request.options?.map(option => option.value)).toEqual(['standard', 'Cancel', 'custom'])
      expect(request.localize).toBeUndefined()
    } finally { await h.ctx.fiber.dispose() }
  })

  it('keeps runtime keys and values verbatim in advanced plugin forms', async () => {
    const h = await harness(['0', 'set', null], 'zh-CN')
    h.section.ns = 'third-party'
    h.section.schema = z.object({ label: z.union(['User', 'Branch']), other: z.string() }).toJSON()
    h.section.value = { label: 'User', other: 'Branch' }
    h.section.base = { label: 'Branch', other: 'Branch' }
    h.section.user = { label: 'User' }
    try {
      await config.editPluginSettings(h.ctx, 'third-party', new AbortController().signal)
      const selection = h.prompt.mock.calls[0]![0]
      expect(selection.title).toBe('third-party')
      expect(selection.localize).toBeUndefined()
      expect(selection.options?.map(option => option.label)).toEqual(['label', 'other'])
      expect(selection.options?.[0]?.badge?.label).toContain('User · 配置档案覆盖')
      expect(selection.options?.[0]?.badge?.label).not.toContain('用户')
      expect(selection.options?.[1]?.badge?.label).toContain('Branch · 继承')
      expect(selection.options?.[1]?.badge?.label).not.toContain('分支')
      const actionPrompt = h.prompt.mock.calls[1]![0]
      expect(actionPrompt.title).toBe('label')
      expect(actionPrompt.detail).toContain('当前：User')
      expect(actionPrompt.detail).toContain('默认：Branch')
      expect(actionPrompt.detail).not.toContain('用户')
      expect(actionPrompt.detail).not.toContain('分支')
      expect(actionPrompt.options?.map(option => option.label)).toEqual(['设置值', '恢复默认'])
      const valuePrompt = h.prompt.mock.calls[2]![0]
      expect(valuePrompt.title).toBe('label')
      expect(valuePrompt.options?.map(option => option.label)).toEqual(['User', 'Branch'])
    } finally { await h.ctx.fiber.dispose() }
  })

  it('keeps the displayed revision through restore confirmation and cancels without a write', async () => {
    const h = await harness([])
    h.section.ns = 'tui'
    h.section.schema = z.object({ theme: z.string() }).toJSON()
    h.prompt.mockImplementationOnce(async () => { h.section.revision++; return 'restore' }).mockResolvedValueOnce(null)
    try {
      await config.resetSettingsControl(h.ctx, 'theme', undefined, new AbortController().signal)
      expect(h.mutate).toHaveBeenLastCalledWith('tui', [{ op: 'unset', path: ['theme'] }], 7)
      await config.resetSettingsControl(h.ctx, 'theme', undefined, new AbortController().signal)
      expect(h.mutate).toHaveBeenCalledTimes(1)
    } finally { await h.ctx.fiber.dispose() }
  })

  it('edits all raw fields through rawPluginSettingsEntries without leaking into Settings', async () => {
    const h = await harness([null])
    h.section.ns = 'sample-form'
    h.section.schema = z.object({ mode: z.union(['off', 'one', 'two'] as const), future: z.string() }).toJSON()
    try {
      await config.editSettingsEntry(h.ctx, 'raw:sample-form', new AbortController().signal)
      expect(h.prompt.mock.calls[0]![0].options?.map(option => option.label)).toEqual(['mode', 'future'])
    } finally { await h.ctx.fiber.dispose() }
  })

  it('keeps stable namespaces behind raw labels and displays schema help', async () => {
    const h = await harness([null])
    h.section.ns = 'third-party'
    h.describe.mockReturnValue([h.section])
    expect(config.pluginSettingsEntries(h.ctx)).toEqual([])
    expect(config.rawPluginSettingsEntries(h.ctx)[0]).toMatchObject({ id: 'raw:third-party', label: 'third-party', section: 'advanced' })
    await config.editPluginSettings(h.ctx, 'third-party', new AbortController().signal)
    expect(h.prompt.mock.calls[0]![0].options![0]!.preview).toContain('Maximum wait in seconds')
    await h.ctx.fiber.dispose()
  })

  it.each(['bash', 'pwsh'])('presents the mounted %s owner as Shell in Settings and exposes all raw fields in /plugins', async ns => {
    const h = await harness(['@restore', 'timeoutMs', '@apply'])
    h.section.ns = ns
    h.section.schema = z.object({ timeoutMs: z.number(), maxTimeoutMs: z.number(), maxOutputBytes: z.number(), maxSpillBytes: z.number(), graceMs: z.number(), executable: z.string() }).toJSON()
    try {
      expect(config.pluginSettingsEntries(h.ctx)).toMatchObject([
        { id: ns, label: 'Shell', section: 'tools', fields: ['timeoutMs', 'maxOutputBytes'] },
      ])
      expect(config.rawPluginSettingsEntries(h.ctx)).toMatchObject([
        { id: `raw:${ns}`, fields: ['timeoutMs', 'maxTimeoutMs', 'maxOutputBytes', 'maxSpillBytes', 'graceMs', 'executable'] },
      ])
      await config.editSettingsEntry(h.ctx, ns, new AbortController().signal)
      expect(h.mutate).toHaveBeenCalledWith(ns, [{ op: 'unset', path: ['timeoutMs'] }], 7)
      expect(h.notice).toHaveBeenCalledWith('Shell: Settings saved.', { transient: true })
    } finally { await h.ctx.fiber.dispose() }
  })

  it('keeps Messages search limits and credentials in one fallback form', async () => {
    const h = await harness([])
    h.section.schema = z.object({ maxUses: z.number(), maxTokens: z.number(), apiKey: z.string().role('secret'), apiKeyEnv: z.string(), baseURL: z.string(), model: z.string(), apiVersion: z.string() }).toJSON()
    try {
      expect(config.pluginSettingsEntries(h.ctx)).toMatchObject([
        { id: 'web-search-deepseek', label: 'Web search · Messages', section: 'integrations',
          fields: ['maxUses', 'maxTokens', 'apiKey', 'apiKeyEnv', 'baseURL', 'model', 'apiVersion'] },
      ])
      expect(config.pluginSettingsEntries(h.ctx).some(entry => entry.section === 'advanced')).toBe(false)
      expect(h.mutate).not.toHaveBeenCalled()
      expect(h.set).not.toHaveBeenCalled()
    } finally { await h.ctx.fiber.dispose() }
  })

  it('keeps DeepSeek Search API settings in one primary form', async () => {
    const h = await harness([])
    h.section.ns = 'web-deepseek-api'
    h.section.schema = z.object({
      count: z.number(),
      searchRequestsPerSecond: z.number(),
      sendOriginalQuestion: z.boolean(),
      searchBilling: z.union(['auto', 'account', 'api-key']),
      fetchBilling: z.union(['auto', 'account', 'api-key']),
      searchBaseURL: z.string(),
      searchApiKeyEnv: z.string(),
      fetchBaseURL: z.string(),
      fetchApiKeyEnv: z.string(),
    }).toJSON()
    h.describe.mockReturnValue([h.section])
    try {
      expect(config.pluginSettingsEntries(h.ctx)).toMatchObject([
        { id: 'web-deepseek-api', label: 'Web search · API', section: 'integrations',
          fields: ['count', 'searchRequestsPerSecond', 'sendOriginalQuestion', 'searchBilling', 'fetchBilling', 'searchBaseURL', 'searchApiKeyEnv', 'fetchBaseURL', 'fetchApiKeyEnv'] },
      ])
      expect(config.pluginSettingsEntries(h.ctx).some(entry => entry.section === 'advanced')).toBe(false)
    } finally { await h.ctx.fiber.dispose() }
  })

  it('exposes worktree archive retention under Tools without generating Advanced clutter', async () => {
    const h = await harness([])
    h.section.ns = 'worktree'
    h.section.autoGenerate = false
    h.section.schema = z.object({ retainOnArchive: z.boolean().default(false), directory: z.string().default('.agents/worktrees') }).toJSON()
    h.section.value = { retainOnArchive: true, directory: '.agents/worktrees' }
    h.describe.mockReturnValue([h.section])
    try {
      const entries = config.pluginSettingsEntries(h.ctx)
      expect(entries).toMatchObject([
        { id: 'worktree', label: 'Keep worktrees on archive', section: 'tools', fields: ['retainOnArchive'], inline: { path: ['retainOnArchive'], value: 'On' }, summaryTone: 'success' },
      ])
      expect(entries.some(entry => entry.section === 'advanced')).toBe(false)
      await config.setSettingsEntry(h.ctx, entries[0]!, 'false', new AbortController().signal)
      expect(h.mutate).toHaveBeenCalledWith('worktree', [{ op: 'set', path: ['retainOnArchive'], value: false }], 7)
    } finally { await h.ctx.fiber.dispose() }
  })

  it('moves Web provider selection into Integrations', async () => {
    const h = await harness([])
    h.section.ns = 'web'
    h.section.schema = z.object({ searchProvider: z.string(), fetchProvider: z.string() }).toJSON()
    h.describe.mockReturnValue([h.section])
    try {
      expect(config.pluginSettingsEntries(h.ctx)).toMatchObject([
        { id: 'web', label: 'Web providers', section: 'integrations', fields: ['searchProvider', 'fetchProvider'] },
      ])
      expect(config.pluginSettingsEntries(h.ctx).some(entry => entry.section === 'advanced')).toBe(false)
    } finally { await h.ctx.fiber.dispose() }
  })

  it.each([
    ['file-recovery', 'enabled', z.boolean(), false, 'true', 'On'],
  ] as const)('derives inline %s choices from its schema and writes its owner revision', async (ns, path, schema, current, choice, label) => {
    const h = await harness([])
    h.section.ns = ns
    h.section.schema = z.object({ [path]: schema }).toJSON()
    Object.assign(h.section.value, { [path]: current })
    try {
      const entry = config.pluginSettingsEntries(h.ctx)[0]!
      expect(entry.inline?.choices).toContainEqual({ value: choice, label })
      await config.setSettingsEntry(h.ctx, entry, choice, new AbortController().signal)
      expect(h.mutate).toHaveBeenCalledWith(ns, [{ op: 'set', path: [path], value: JSON.parse(choice) }], 7)
      expect(h.prompt).not.toHaveBeenCalled()
    } finally { await h.ctx.fiber.dispose() }
  })

  it('refuses inline edits after a concurrent change, cancellation, or a read-only transition', async () => {
    const h = await harness([])
    h.section.ns = 'file-recovery'
    h.section.schema = z.object({ enabled: z.union(['off', 'one', 'two']) }).toJSON()
    try {
      const entry = config.pluginSettingsEntries(h.ctx)[0]!
      h.section.revision++
      await expect(config.setSettingsEntry(h.ctx, entry, '"off"', new AbortController().signal)).rejects.toThrow('Configuration changed')
      h.section.revision--
      const closing = new AbortController(); closing.abort()
      await expect(config.setSettingsEntry(h.ctx, entry, '"off"', closing.signal)).rejects.toThrow()
      h.ctx.settings.writable = false
      expect(config.pluginSettingsEntries(h.ctx)[0]?.inline?.choices).toEqual([])
      await expect(config.setSettingsEntry(h.ctx, entry, '"off"', new AbortController().signal)).rejects.toThrow('read-only')
      expect(h.mutate).not.toHaveBeenCalled()
    } finally { await h.ctx.fiber.dispose() }
  })

  it('uses a path reset with the read revision and leaves other fields intact', async () => {
    const h = await harness(['0', 'reset', null])
    await config.editPluginSettings(h.ctx, 'web-search-deepseek', new AbortController().signal)
    expect(h.mutate).toHaveBeenCalledWith('web-search-deepseek', [{ op: 'unset', path: ['timeout'] }], 7)
    expect(h.prompt.mock.calls[0]![0].options![0]!.badge?.label).toContain('profile override')
    await h.ctx.fiber.dispose()
  })

  it('edits a guided field subset without displaying excluded values or writing unrelated fields', async () => {
    const h = await harness(['0', 'set', '"slow"', null])
    Object.assign(h.section.value, { apiKey: 'private-key', timeout: 12 })
    try {
      await config.editPluginSettings(h.ctx, 'web-search-deepseek', new AbortController().signal, ['mode'])
      expect(h.prompt.mock.calls[0]![0].options?.map(option => option.label)).toEqual(['mode'])
      expect(h.mutate).toHaveBeenCalledWith('web-search-deepseek', [{ op: 'set', path: ['mode'], value: 'slow' }], 7)
      expect(JSON.stringify(h.prompt.mock.calls)).not.toContain('private-key')
    } finally { await h.ctx.fiber.dispose() }
  })

  it('stores API keys in credentials and writes only the reference to the profile', async () => {
    const h = await harness(['3', 'set', 'private-key', null])
    await config.editPluginSettings(h.ctx, 'web-search-deepseek', new AbortController().signal)
    const ref = h.set.mock.calls[0]![0]
    expect(h.set).toHaveBeenCalledWith(expect.stringMatching(/^OMDSH_WEB_SEARCH_DEEPSEEK_API_KEY_/u), 'private-key')
    expect(h.mutate).toHaveBeenCalledWith('web-search-deepseek', [
      { op: 'unset', path: ['apiKey'] },
      { op: 'set', path: ['apiKeyEnv'], value: ref },
    ], 7)
    expect(h.prompt.mock.calls[2]![0].secret).toBe(true)
    expect(JSON.stringify(h.notice.mock.calls)).not.toContain('private-key')
    await h.ctx.fiber.dispose()
  })

  it('shows a configured credential reference and resets both key paths without revoking storage', async () => {
    const h = await harness(['3', 'reset', null])
    Object.assign(h.section.value, { apiKeyEnv: 'SHARED_KEY' })
    Object.assign(h.section.user, { apiKeyEnv: 'SHARED_KEY' })
    await config.editPluginSettings(h.ctx, 'web-search-deepseek', new AbortController().signal)
    expect(h.prompt.mock.calls[0]![0].options![3]!.badge?.label).toBe('secret · credential reference configured · profile override')
    expect(h.mutate).toHaveBeenCalledWith('web-search-deepseek', [
      { op: 'unset', path: ['apiKey'] },
      { op: 'unset', path: ['apiKeyEnv'] },
    ], 7)
    expect(h.unset).not.toHaveBeenCalled()
    await h.ctx.fiber.dispose()
  })

  it('removes only the newly staged credential when its profile write loses a race', async () => {
    const h = await harness(['3', 'set', 'private-key', null])
    h.mutate.mockRejectedValueOnce(new Error('Configuration changed'))
    await config.editPluginSettings(h.ctx, 'web-search-deepseek', new AbortController().signal)
    expect(h.unset).toHaveBeenCalledWith(h.set.mock.calls[0]![0])
    expect(JSON.stringify(h.notice.mock.calls)).not.toContain('private-key')
    await h.ctx.fiber.dispose()
  })

  it('reports a stale write and does not retry with a newer revision', async () => {
    const h = await harness(['0', 'set', '42', null])
    h.mutate.mockRejectedValueOnce(new Error('Configuration changed'))
    await config.editPluginSettings(h.ctx, 'web-search-deepseek', new AbortController().signal)
    expect(h.mutate).toHaveBeenCalledTimes(1)
    expect(h.notice).toHaveBeenCalledWith('Configuration changed', { level: 'error' })
    await h.ctx.fiber.dispose()
  })

  it('closes the form when its owner aborts', async () => {
    const h = await harness([])
    h.prompt.mockImplementation((request: TuiPrompt) => new Promise(resolve => {
      request.signal!.addEventListener('abort', () => { resolve(null) }, { once: true })
    }))
    const closing = new AbortController()
    const operation = config.editPluginSettings(h.ctx, 'web-search-deepseek', closing.signal)
    await vi.waitFor(() => { expect(h.prompt).toHaveBeenCalled() })
    closing.abort()
    await operation
    await h.ctx.fiber.dispose()
  })

  it('snapshots settings.describe() once per pluginSettingsEntries() call across all dedicated panels', async () => {
    const h = await harness([])
    h.describe.mockImplementation(() => [
      { ns: 'ui-cua', schema: z.object({ enabled: z.boolean() }).toJSON(), revision: 1, value: { enabled: false }, base: {}, user: {}, applies: 'live', autoGenerate: true },
      { ns: 'web', schema: z.object({ searchProvider: z.string(), fetchProvider: z.string() }).toJSON(), revision: 1, value: {}, base: {}, user: {}, applies: 'live', autoGenerate: true },
      { ns: 'subagent', schema: z.object({ maxDepth: z.number(), maxActiveSubagents: z.number() }).toJSON(), revision: 1, value: { maxDepth: 1, maxActiveSubagents: 4 }, base: {}, user: {}, applies: 'live', autoGenerate: true },
      { ns: 'subagent-model-selection-settings', schema: z.object({ enabled: z.boolean() }).toJSON(), revision: 1, value: { enabled: false }, base: {}, user: {}, applies: 'live', autoGenerate: true },
      { ns: 'auxiliary-model', schema: z.object({ model: z.string() }).toJSON(), revision: 1, value: { model: 'automatic' }, base: {}, user: {}, applies: 'live', autoGenerate: true },
      { ns: 'session-title-llm', schema: z.object({ model: z.string() }).toJSON(), revision: 1, value: {}, base: {}, user: {}, applies: 'live', autoGenerate: true },
      { ns: 'llm-deepseek', schema: z.object({}).toJSON(), revision: 1, value: {}, base: {}, user: {}, applies: 'live', autoGenerate: true },
      { ns: 'mcp-manager', schema: z.object({}).toJSON(), revision: 1, value: {}, base: {}, user: {}, applies: 'live', autoGenerate: true },
    ])
    h.ctx.provide('omdshWebProviders', { list: () => [] } as never)
    h.ctx.provide('auxiliaryModel', { list: () => [{ id: 'title', settingsNs: 'session-title-llm', defaultModel: 'auxiliary', label: 'Session title' }] } as never)
    h.ctx.provide('llm', { listProviders: () => [{ id: 'deepseek' }] } as never)
    try {
      const entries = config.pluginSettingsEntries(h.ctx)
      expect(entries.some(entry => entry.id === 'cua:settings')).toBe(true)
      expect(entries.some(entry => entry.id === 'web:settings')).toBe(true)
      expect(entries.some(entry => entry.id === 'subagents:settings')).toBe(true)
      expect(entries.some(entry => entry.id === 'models:auxiliary')).toBe(true)
      expect(entries.some(entry => entry.id === 'models:providers')).toBe(true)
      expect(entries.some(entry => entry.id === 'mcp:servers')).toBe(true)
      expect(h.describe).toHaveBeenCalledTimes(1)
    } finally { await h.ctx.fiber.dispose() }
  })

  it('keeps secondary Multiplexer fields out of Settings while preserving them in raw plugin settings', async () => {
    const h = await harness([])
    h.describe.mockReturnValue([
      { ...h.section, ns: 'tmux-context', schema: z.object({ enabled: z.boolean(), refreshIntervalMs: z.number() }).toJSON() },
    ])
    try {
      const entries = config.pluginSettingsEntries(h.ctx)
      expect(entries.find(entry => entry.id === 'tmux-context')).toMatchObject({ fields: ['enabled'] })
      expect(entries.some(entry => entry.section === 'advanced')).toBe(false)
      expect(config.rawPluginSettingsEntries(h.ctx).find(entry => entry.id === 'raw:tmux-context')).toMatchObject({
        fields: ['enabled', 'refreshIntervalMs'],
      })
    } finally { await h.ctx.fiber.dispose() }
  })
})
