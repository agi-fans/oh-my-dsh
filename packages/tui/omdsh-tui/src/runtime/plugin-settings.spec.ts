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
    const prompt = vi.fn<TuiService['prompt']>(async () => null)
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

  it('places built-in forms in product categories and preserves unclaimed fields in Advanced', async () => {
    const h = await harness([])
    const descriptors = [
      { ...h.section, ns: 'tui', schema: z.object({ theme: z.string(), statusBar: z.dict(z.string()), foldDensity: z.string(), hideThinking: z.boolean(), showFileChanges: z.boolean(), future: z.boolean() }).toJSON() },
      { ...h.section, ns: 'agent-behavior', schema: z.object({ language: z.string() }).toJSON() },
      { ...h.section, ns: 'sample-form', schema: z.object({ mode: z.union(['off', 'one', 'two'] as const), future: z.string() }).toJSON() },
      { ...h.section, ns: 'agent-loop', schema: z.object({ maxParallelToolCalls: z.number() }).toJSON() },
      { ...h.section, ns: 'bash', schema: z.object({ timeoutMs: z.number(), cwd: z.string() }).toJSON() },
      { ...h.section, ns: 'permission', schema: z.object({ defaultPreset: z.string(), future: z.boolean() }).toJSON() },
      { ...h.section, ns: 'agent-preset-registry', schema: z.object({ selectedDefault: z.string() }).toJSON() },
      { ...h.section, ns: 'private-page', autoGenerate: false },
      { ...h.section, ns: 'third-party' },
    ]
    h.describe.mockReturnValue(descriptors)
    h.ctx.provide('pluginManager', {} as never)
    try {
      const entries = config.pluginSettingsEntries(h.ctx)
      expect(entries.find(entry => entry.id === 'advanced:tui')).toMatchObject({ section: 'advanced', subgroup: 'Plugin configuration', fields: ['future'] })
      expect(entries.find(entry => entry.id === 'permission')).toMatchObject({ subgroup: 'Session controls' })
      expect(entries.find(entry => entry.id === 'agent-preset-registry')).toMatchObject({ subgroup: 'New sessions' })
      expect(entries.find(entry => entry.id === 'advanced:permission')).toMatchObject({ subgroup: 'Additional fields', fields: ['future'] })
      expect(entries.find(entry => entry.id === 'integration:codex')).toMatchObject({ subgroup: 'Agents' })
      expect(entries.some(entry => entry.id === 'agent-behavior' || entry.id === 'private-page')).toBe(false)
      // A namespace without a product form keeps only its unclaimed fields.
      expect(entries.find(entry => entry.id === 'advanced:sample-form')).toMatchObject({ section: 'advanced', fields: ['mode', 'future'] })
      expect(entries.find(entry => entry.id === 'agent-loop')?.section).toBe('tools')
      expect(entries.find(entry => entry.id === 'bash')).toMatchObject({ section: 'tools', fields: ['timeoutMs'] })
      expect(entries.some(entry => entry.id === 'advanced:bash')).toBe(false)
      expect(entries.find(entry => entry.id === 'advanced:third-party')?.section).toBe('advanced')
    } finally { await h.ctx.fiber.dispose() }
  })

  it('keeps third-party namespaces distinct from product and native control identities', async () => {
    const h = await harness([])
    h.describe.mockReturnValue(['sample-form', 'advanced:sample-form', 'integration:codex', 'constructor'].map(ns => ({ ...h.section, ns,
      schema: z.object({ mode: z.union(['off', 'one', 'two'] as const), extra: z.string() }).toJSON() })))
    h.ctx.provide('pluginManager', {} as never)
    try {
      const entries = config.pluginSettingsEntries(h.ctx)
      expect(new Set(entries.map(entry => entry.id)).size).toBe(entries.length)
      expect(entries.find(entry => entry.id === 'advanced:integration:codex')?.namespace).toBe('integration:codex')
      expect(entries.find(entry => entry.id === 'advanced:constructor')?.fields).toEqual(['mode', 'extra'])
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
    h.section.ns = 'hook-settings'
    h.section.schema = z.object({ bridge: z.union(['off', 'codex', 'claude-code']) }).toJSON()
    Object.assign(h.section.value, { bridge: 'claude-code' })
    try {
      await config.editSettingsEntry(h.ctx, 'hook-settings', new AbortController().signal)
      expect(h.prompt.mock.calls[1]![0].initialValue).toBe('"claude-code"')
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
      expect(h.prompt.mock.calls[0]![0].question).toBe('Readable label')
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
      expect(h.prompt.mock.calls[0]![0].question).toBe('Context')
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
      expect(h.prompt.mock.calls[0]![0].detail).toBe('显示\n仅移除这些配置档案覆盖项。')
      expect(h.notice).toHaveBeenCalledWith('已恢复继承设置。', { transient: true })
      await config.resetSettingsControl(h.ctx, 'statusReset', undefined, new AbortController().signal, 'Readable label')
      const reset = h.prompt.mock.calls[1]![0]
      expect(reset.title).toBe('恢复继承的设置')
      expect(reset.detail).toContain('上下文：百分比')
      expect(reset.detail).toContain('遥测：')
      expect(reset.detail).toContain('标题栏：')
      expect(reset.detail).toContain('仅移除这些配置档案覆盖项。')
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
      expect(actionPrompt.detail).toContain('继承：Branch')
      expect(actionPrompt.detail).not.toContain('用户')
      expect(actionPrompt.detail).not.toContain('分支')
      expect(actionPrompt.options?.map(option => option.label)).toEqual(['设置值', '恢复继承'])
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

  it('keeps Advanced scoped to unclaimed fields and hides native environment overrides', async () => {
    const h = await harness([null])
    h.section.ns = 'sample-form'
    h.section.schema = z.object({ mode: z.union(['off', 'one', 'two'] as const), future: z.string() }).toJSON()
    try {
      await config.editSettingsEntry(h.ctx, 'advanced:sample-form', new AbortController().signal)
      // No product form claims anything here, so Advanced owns every field.
      expect(h.prompt.mock.calls[0]![0].options?.map(option => option.label)).toEqual(['mode', 'future'])
      h.section.ns = 'subagent-codex'
      h.section.schema = z.object({ model: z.string(), permissionMode: z.string(), env: z.dict(z.string()), disposeGraceMs: z.number() }).toJSON()
      expect(config.pluginSettingsEntries(h.ctx)).toMatchObject([{ fields: ['disposeGraceMs'] }])
    } finally { await h.ctx.fiber.dispose() }
  })

  it('enables a shipped native integration through Plugin Manager and re-reads its state', async () => {
    const h = await harness(['toggle', null])
    const row = { name: '@deepseek-ai/dsh-subagent-codex', availability: 'installation', enabled: false, rows: [] }
    const listBundles = vi.fn(async () => [row])
    const setBundleEnabled = vi.fn(async (_name: string, enabled: boolean) => { row.enabled = enabled; return { application: 'applied', enabled } })
    h.ctx.provide('pluginManager', { listBundles, setBundleEnabled } as never)
    try {
      expect(config.pluginSettingsEntries(h.ctx).find(entry => entry.id === 'integration:codex')).toMatchObject({ label: 'Codex', section: 'integrations' })
      await config.editSettingsEntry(h.ctx, 'integration:codex', new AbortController().signal)
      expect(setBundleEnabled).toHaveBeenCalledWith(row.name, true)
      expect(h.prompt.mock.calls[0]![0].summary).toContainEqual(expect.objectContaining({ label: 'Status', value: 'Disabled', tone: 'muted' }))
      expect(h.prompt.mock.calls[1]![0].summary).toContainEqual(expect.objectContaining({ label: 'Status', value: 'Enabled', tone: 'success' }))
      expect(listBundles).toHaveBeenCalledTimes(2)
    } finally { await h.ctx.fiber.dispose() }
  })

  it('awaits the status reader, reads fresh registration, and closes on owner cancellation', async () => {
    const h = await harness(['check'])
    const closing = new AbortController()
    const row = { name: '@deepseek-ai/dsh-subagent-codex', availability: 'installation', enabled: false, rows: [] }
    const listBundles = vi.fn(async () => [{ ...row, enabled: true }]).mockResolvedValueOnce([row])
    const setBundleEnabled = vi.fn()
    h.ctx.provide('pluginManager', { listBundles, listPlugins: async () => [], setBundleEnabled } as never)
    h.prompt.mockImplementation(request => new Promise(resolve => {
      request.signal!.addEventListener('abort', () => { resolve(null) }, { once: true })
    }))
    try {
      const operation = config.editSettingsEntry(h.ctx, 'integration:codex', closing.signal)
      await vi.waitFor(() => { expect(h.prompt).toHaveBeenCalledTimes(2) })
      expect(h.prompt.mock.calls[1]![0]).toMatchObject({ presentation: 'document', title: 'Codex · Installation status' })
      expect(h.prompt.mock.calls[1]![0].detail).toContain('| Profile | Enabled |')
      expect(h.prompt.mock.calls[1]![0].detail).toContain('Not checked. Runtime startup and sign-in')
      expect(h.commandOutput).not.toHaveBeenCalled()
      expect(h.prompt).toHaveBeenCalledTimes(2)
      closing.abort()
      await operation
      expect(h.prompt).toHaveBeenCalledTimes(2)
      expect(setBundleEnabled).not.toHaveBeenCalled()
      expect(h.set).not.toHaveBeenCalled()
    } finally { closing.abort(); await h.ctx.fiber.dispose() }
  })

  it('refreshes status, retains a failed refresh snapshot and copies the visible document', async () => {
    const h = await harness([])
    const bundle = { name: '@deepseek-ai/dsh-subagent-codex', availability: 'installation', enabled: true, version: '1.0', rows: [] }
    const listBundles = vi.fn().mockResolvedValueOnce([bundle]).mockRejectedValueOnce(new Error('temporarily unavailable'))
      .mockResolvedValueOnce([{ ...bundle, enabled: false }]).mockResolvedValueOnce([])
    const listPlugins = vi.fn(async () => [])
    const copyText = vi.fn(async () => {})
    h.ctx.provide('pluginManager', { listBundles, listPlugins } as never)
    Object.assign(h.ctx.tui, { copyText })
    h.prompt.mockImplementationOnce(async request => {
      request.onDocumentPosition?.({ row: 4, wrap: 0, query: 'Profile' })
      return 'refresh'
    }).mockResolvedValueOnce('copy').mockResolvedValueOnce('refresh').mockResolvedValueOnce('refresh').mockResolvedValueOnce(null)
    try {
      await config.showIntegrationStatus(h.ctx, bundle.name, new AbortController().signal)
      const stale = h.prompt.mock.calls[1]![0]
      expect(stale.detail).toContain('Showing the last loaded state')
      expect(stale.detail).toContain('| Profile | Enabled |')
      expect(stale.documentPosition).toEqual({ row: 4, wrap: 0, query: 'Profile' })
      expect(copyText).toHaveBeenCalledWith(stale.detail, 'Codex · Installation status')
      expect(h.prompt.mock.calls[3]![0].detail).toContain('| Profile | Disabled |')
      expect(h.prompt.mock.calls[3]![0].detail).not.toContain('Could not refresh')
      expect(h.prompt.mock.calls[4]![0].detail).toBe('This integration is no longer registered in this profile.')
      expect(h.commandOutput).not.toHaveBeenCalled()
    } finally { await h.ctx.fiber.dispose() }
  })

  it('offers retry after an initial status failure and returns from usage notes to the selected action', async () => {
    const h = await harness(['refresh', null])
    const bundle = { name: '@deepseek-ai/dsh-subagent-codex', availability: 'installation', enabled: true, rows: [] }
    const listBundles = vi.fn().mockRejectedValueOnce(new Error('offline')).mockResolvedValue([bundle])
    h.ctx.provide('pluginManager', { listBundles, listPlugins: async () => [] } as never)
    try {
      await config.showIntegrationStatus(h.ctx, bundle.name, new AbortController().signal)
      expect(h.prompt.mock.calls[0]![0].detail).toContain('Could not load installation status')
      expect(h.prompt.mock.calls[1]![0].detail).toContain('| Profile | Enabled |')
      h.prompt.mockClear().mockResolvedValueOnce('guide').mockResolvedValueOnce(null).mockResolvedValueOnce(null)
      await config.editSettingsEntry(h.ctx, 'integration:codex', new AbortController().signal)
      expect(h.prompt.mock.calls[0]![0].summary).toContainEqual(expect.objectContaining({ label: 'Runtime', value: 'Bundled runtime · Codex' }))
      expect(h.prompt.mock.calls[0]![0].detail).not.toContain('scrubbed')
      expect(h.prompt.mock.calls[1]![0]).toMatchObject({ presentation: 'document', title: 'Codex · Usage notes' })
      expect(h.prompt.mock.calls[1]![0].detail).toContain('scrubbed')
      expect(h.prompt.mock.calls[2]![0].initialValue).toBe('guide')
    } finally { await h.ctx.fiber.dispose() }
  })

  it('directs missing native packages to Plugins without enabling or installing them', async () => {
    const h = await harness([])
    const setBundleEnabled = vi.fn(), installBundle = vi.fn()
    h.ctx.provide('pluginManager', { listBundles: async () => [], setBundleEnabled, installBundle } as never)
    try {
      await config.editSettingsEntry(h.ctx, 'integration:claude', new AbortController().signal)
      expect(h.notice).toHaveBeenCalledWith(expect.stringContaining('/plugins → Bundles'), { level: 'error' })
      expect(setBundleEnabled).not.toHaveBeenCalled()
      expect(installBundle).not.toHaveBeenCalled()
    } finally { await h.ctx.fiber.dispose() }
  })

  it('keeps stable namespaces behind readable labels and displays schema help', async () => {
    const h = await harness([null])
    h.section.ns = 'third-party'
    h.describe.mockReturnValue([h.section])
    expect(config.pluginSettingsEntries(h.ctx)[0]).toMatchObject({ id: 'advanced:third-party', section: 'advanced' })
    await config.editPluginSettings(h.ctx, 'third-party', new AbortController().signal)
    expect(h.prompt.mock.calls[0]![0].options![0]!.preview).toContain('Maximum wait in seconds')
    await h.ctx.fiber.dispose()
  })

  it.each(['bash', 'pwsh'])('presents the mounted %s owner as Shell and preserves platform-specific fields', async ns => {
    const h = await harness(['@restore', 'timeoutMs', '@apply'])
    h.section.ns = ns
    h.section.schema = z.object({ timeoutMs: z.number(), maxOutputBytes: z.number(), executable: z.string() }).toJSON()
    try {
      expect(config.pluginSettingsEntries(h.ctx)).toMatchObject([
        { id: ns, label: 'Shell', section: 'tools', fields: ['timeoutMs', 'maxOutputBytes'] },
        { id: `advanced:${ns}`, fields: ['executable'] },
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
        { id: 'worktree', label: 'Keep worktrees when archiving', section: 'tools', fields: ['retainOnArchive'], inline: { path: ['retainOnArchive'], value: 'On' } },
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
    ['hook-settings', 'bridge', z.union(['off', 'codex', 'claude-code']), 'off', '"codex"', 'codex'],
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

  it('opens a native model directly without a field picker and leaves permissions intact', async () => {
    const h = await harness(['field:model', 'new-model', null])
    h.section.ns = 'subagent-codex'
    h.section.schema = z.object({ model: z.string(), permissionMode: z.string() }).toJSON()
    Object.assign(h.section.value, { model: 'old-model', permissionMode: 'never' })
    const row = { name: '@deepseek-ai/dsh-subagent-codex', availability: 'installation', enabled: true, rows: [{ moduleName: '@deepseek-ai/dsh-subagent-codex', rowId: 'subagent-codex' }] }
    h.ctx.provide('pluginManager', { listBundles: async () => [row] } as never)
    try {
      await config.editSettingsEntry(h.ctx, 'integration:codex', new AbortController().signal)
      expect(h.prompt.mock.calls[0]![0].options).toContainEqual(expect.objectContaining({ label: 'Model', value: 'field:model' }))
      expect(h.prompt.mock.calls[1]![0]).toMatchObject({ title: 'Model', question: 'Enter a value', initialInput: 'old-model' })
      expect(h.mutate).toHaveBeenCalledWith('subagent-codex', [{ op: 'set', path: ['model'], value: 'new-model' }], 7)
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
})
