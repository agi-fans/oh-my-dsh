import { promptBrowserState } from '../runtime/prompt-browser.ts'
import { describe, expect, it, vi } from 'vitest'
import { Context } from '@deepseek-ai/cordis'
import type { Agent } from '@deepseek-ai/dsh-agent'
import Commands from '@deepseek-ai/dsh-commands'
import { SessionId } from '@deepseek-ai/dsh-session'
import SessionStore from '@deepseek-ai/dsh-session-store'
import { createStoredSession } from '../test-support/session.ts'
import type { PluginInfo, ChangeResult, PluginInstallRequestId } from '@deepseek-ai/dsh-plugin-manager'
import type { TuiService } from '../definition.ts'
import z from '@deepseek-ai/schemastery'
import * as plugins from './plugins.ts'

const row = { entryId: 'include:tool-web', patchId: 'tool-web', moduleName: '@deepseek-ai/dsh-tool-web', enabled: true, fiberPhase: 'active' } as PluginInfo
const changed: ChangeResult = { changed: true, application: 'applied', stage: 'enable', target: 'tool-web', enabled: false }

async function harness(answers: readonly (string | null)[], settings?: unknown, credentials?: unknown) {
  const ctx = new Context()
  await ctx.plugin(SessionStore)
  await ctx.plugin(Commands)
  const prompt = vi.fn<TuiService['prompt']>(async () => null)
  for (const answer of answers) prompt.mockResolvedValueOnce(answer)
  const setPluginEnabled = vi.fn(async () => changed)
  const listPlugins = vi.fn(async () => [row])
  const installBundle = vi.fn(async (_spec: string, _options: { requestId: PluginInstallRequestId }) => changed)
  const cancelInstall = vi.fn(async (_requestId: PluginInstallRequestId) => ({ status: 'cancelled' }))
  const listBundles = vi.fn(async () => [{ name: '@scope/omdsh-demo', official: true, availability: 'missing', enabled: false, installed: false,
    optional: false, removable: false, rows: [], overrides: [], installTarget: { spec: '@scope/omdsh-demo@0.2.1-rc.2', version: '0.2.1-rc.2' } }])
  const setBundleEnabled = vi.fn(async () => changed)
  const removeBundle = vi.fn(async () => ({ ...changed, stage: 'remove' as const }))
  const manager = { listPlugins, setPluginEnabled, listBundles, setBundleEnabled, removeBundle, inspect: vi.fn(async () => ({ status: 'accepted', kind: 'registry', name: 'demo', bundle: true, registry: null })), installBundle, cancelInstall }
  const commandOutput = vi.fn()
  ctx.provide('pluginManager', manager as never)
  ctx.provide('tui', { prompt, commandOutput, notice: vi.fn(), prefs: () => ({ uiLanguage: 'en' }) } as unknown as TuiService)
  const settingsProvider = settings === undefined ? undefined : await ctx.plugin({ name: 'test-profile-settings', apply(provider: Context) {
    provider.provide('settings', settings as never)
  } })
  if (credentials !== undefined) await ctx.plugin({ name: 'test-profile-credentials', apply(provider: Context) {
    provider.provide('credentials', credentials as never)
  } })
  const fiber = await ctx.plugin(plugins)
  const session = createStoredSession(ctx, SessionId('plugins-test'))
  return { ctx, fiber, settingsProvider, prompt, commandOutput, manager, agent: { id: session.id, session, status: 'idle', inbox: { nextTurn: [], nextStep: [] } } as unknown as Agent }
}

describe('native plugin management', () => {
  it('opens Configure plugins with Settings provided by a sibling plugin', async () => {
    const h = await harness(['configure', null, null], { writable: true, describe: () => [] })
    try {
      const result = await h.ctx.commands.execute(h.agent, '/plugins', [], new AbortController().signal)
      expect(result?.result).toEqual({ kind: 'success' })
      expect(h.prompt.mock.calls[1]![0]).toMatchObject({ title: 'Plugin settings' })
    } finally { await h.ctx.fiber.dispose() }
  })

  it('lists every live plugin namespace with all raw fields in Configure plugins', async () => {
    const h = await harness(['configure', null, null], {
      writable: true,
      describe: () => [
        { ns: 'bash', revision: 1, schema: z.object({ timeoutMs: z.number(), maxOutputMs: z.number() }).toJSON(), value: {}, base: {}, user: {} },
        { ns: 'web', revision: 1, schema: z.object({ searchProvider: z.string(), cacheTtlMs: z.number() }).toJSON(), value: {}, base: {}, user: {} },
        { ns: 'custom', revision: 1, schema: z.object({ token: z.string() }).toJSON(), value: {}, base: {}, user: {} },
      ],
    })
    try {
      await h.ctx.commands.execute(h.agent, '/plugins', [], new AbortController().signal)
      const configure = h.prompt.mock.calls.find(([request]) => request.title === 'Plugin settings')![0]
      const options = configure.options ?? []
      expect(options.map(option => option.value)).toEqual(['raw:bash', 'raw:custom', 'raw:web'])
      expect(options.find(option => option.value === 'raw:bash')).toMatchObject({ label: 'bash', description: expect.stringContaining('2 fields') })
      expect(options.find(option => option.value === 'raw:web')).toMatchObject({ label: 'web', description: expect.stringContaining('2 fields') })
      expect(options.find(option => option.value === 'raw:custom')).toMatchObject({ label: 'custom', description: expect.stringContaining('1 fields') })
    } finally { await h.ctx.fiber.dispose() }
  })

  it('saves configuration and credentials through their sibling provider scopes', async () => {
    const mutate = vi.fn(async () => {}), set = vi.fn(async (_reference: string, _value: string) => {})
    const h = await harness(['configure', 'raw:custom', '0', 'set', 'test-token', null, null], {
      writable: true, describe: () => [{ ns: 'custom', revision: 7,
        schema: z.object({ apiKey: z.string().role('secret'), apiKeyEnv: z.string() }).toJSON(),
        value: {}, base: {}, user: {} }], mutate,
    }, { set })
    try {
      const result = await h.ctx.commands.execute(h.agent, '/plugins', [], new AbortController().signal)
      expect(result?.result).toEqual({ kind: 'success' })
      expect(set).toHaveBeenCalledWith(expect.stringMatching(/^OMDSH_CUSTOM_API_KEY_/u), 'test-token')
      expect(mutate).toHaveBeenCalledWith('custom', [
        { op: 'unset', path: ['apiKey'] },
        { op: 'set', path: ['apiKeyEnv'], value: set.mock.calls[0]![0] },
      ], 7)
    } finally { await h.ctx.fiber.dispose() }
  })

  it('lists and edits custom-page plugin configuration from Configure plugins', async () => {
    const h = await harness(['configure', 'raw:forge-github', null, null], {
      writable: true,
      describe: () => [{ ns: 'forge-github', revision: 1, autoGenerate: false,
        schema: z.object({ hosts: z.array(z.string()) }).toJSON(),
        value: { hosts: ['github.com'] }, base: {}, user: {} }],
    })
    try {
      await h.ctx.commands.execute(h.agent, '/plugins', [], new AbortController().signal)
      const configure = h.prompt.mock.calls[1]![0]
      expect(configure.options).toContainEqual(expect.objectContaining({
        value: 'raw:forge-github', label: 'forge-github',
      }))
      expect(h.prompt.mock.calls[2]![0]).toMatchObject({ title: 'forge-github', question: 'Choose a setting' })
      expect(h.prompt.mock.calls[2]![0].options?.map(option => option.label)).toEqual(['hosts'])
    } finally { await h.ctx.fiber.dispose() }
  })

  it('keeps plugin management available when Settings is absent', async () => {
    const h = await harness([null])
    try {
      expect((await h.ctx.commands.execute(h.agent, '/plugins', [], new AbortController().signal))?.result).toEqual({ kind: 'success' })
      expect(h.prompt.mock.calls[0]![0].options?.some(option => option.value === 'configure')).toBe(false)
    } finally { await h.ctx.fiber.dispose() }
  })

  it('closes a configuration prompt when its Settings provider is unloaded', async () => {
    const h = await harness(['configure'], { writable: true, describe: () => [] })
    h.prompt.mockImplementation(request => new Promise(resolve => {
      request.signal!.addEventListener('abort', () => resolve(null), { once: true })
    }))
    try {
      const operation = h.ctx.commands.execute(h.agent, '/plugins', [], new AbortController().signal)
      await vi.waitFor(() => expect(h.prompt.mock.calls[1]?.[0].title).toBe('Plugin settings'))
      await h.settingsProvider!.dispose()
      expect((await operation)?.result).toEqual({ kind: 'success' })
      h.prompt.mockResolvedValue(null)
      await h.ctx.commands.execute(h.agent, '/plugins', [], new AbortController().signal)
      expect(h.prompt.mock.calls.at(-1)![0].options?.some(option => option.value === 'configure')).toBe(false)
    } finally { await h.ctx.fiber.dispose() }
  })

  it('starts Creator from Plugins without submitting a message', async () => {
    const h = await harness(['creator'])
    const changeAgentPreset = vi.fn(), newSession = vi.fn(), send = vi.fn()
    h.ctx.provide('omdshSession', { agentPresets: async () => [{ id: 'cordis' }], changeAgentPreset, newSession, send } as never)
    try {
      const result = await h.ctx.commands.execute(h.agent, '/plugins', [], new AbortController().signal)
      expect(h.prompt.mock.calls[0]![0].options).toContainEqual(expect.objectContaining({ value: 'creator', disabled: false }))
      expect(result?.result).toMatchObject({ kind: 'success', text: expect.stringContaining('Creator is ready') })
      expect(changeAgentPreset).toHaveBeenCalledWith(h.agent, 'cordis')
      expect(newSession).not.toHaveBeenCalled()
      expect(send).not.toHaveBeenCalled()
    } finally { await h.ctx.fiber.dispose() }
  })

  it.each([{ presets: [] }, { presets: [{ id: 'cordis', broken: 'missing dependency' }] }])('disables an unavailable Creator with a reason ($presets)', async ({ presets }) => {
    const h = await harness([null])
    h.ctx.provide('omdshSession', { agentPresets: async () => presets } as never)
    try {
      await h.ctx.commands.execute(h.agent, '/plugins', [], new AbortController().signal)
      expect(h.prompt.mock.calls[0]![0].options).toContainEqual(expect.objectContaining({
        value: 'creator', disabled: true, description: presets[0]?.broken ?? 'Creator is unavailable in this profile.',
      }))
    } finally { await h.ctx.fiber.dispose() }
  })

  it.each(['cancelled', 'failed'] as const)('does not describe a %s installation as enabled', application => {
    expect(plugins.changeText({ ...changed, stage: 'install', application, enabled: true })).not.toContain('enabled')
  })
  it('offers an exact runtime-matched install for missing official bundles without enabling an absent package', async () => {
    const h = await harness(['bundles', '@scope/omdsh-demo', 'install', 'accept', null, null])
    await h.ctx.commands.execute(h.agent, '/plugins', [], new AbortController().signal)
    expect(h.prompt.mock.calls[1]![0].options?.[0]?.description).toContain('Not installed')
    expect(h.prompt.mock.calls[2]![0].options?.map(option => option.value)).toEqual(['install'])
    expect(h.manager.setBundleEnabled).not.toHaveBeenCalled()
    expect(h.manager.inspect).toHaveBeenCalledWith('@scope/omdsh-demo@0.2.1-rc.2', undefined, expect.any(AbortSignal))
    expect(h.manager.installBundle).toHaveBeenCalledWith('@scope/omdsh-demo@0.2.1-rc.2', expect.objectContaining({ saveExact: true }))
    expect(h.prompt.mock.calls[4]![0]).toMatchObject({ presentation: 'progress', notify: false })
    await h.ctx.fiber.dispose()
  })

  it('refreshes the picker after installation completes without cancelling during prompt cleanup', async () => {
    const h = await harness(['bundles', '@scope/omdsh-demo', 'install', 'install', 'bundles', null, null])
    const answers = ['bundles', '@scope/omdsh-demo', 'install', 'accept', 'bundles', null, null]
    h.prompt.mockReset().mockImplementation(request => {
      if (request.presentation !== 'progress') return Promise.resolve(answers.shift() ?? null)
      return new Promise(resolve => {
        if (request.signal!.aborted) resolve(null)
        else request.signal!.addEventListener('abort', () => resolve(null), { once: true })
      })
    })
    h.manager.installBundle.mockImplementation(async () => {
      h.manager.listBundles.mockResolvedValue([{ name: '@scope/omdsh-demo', availability: 'profile', installed: true, enabled: true,
        rows: [], overrides: [], official: true, optional: false, removable: true }] as never)
      return { ...changed, stage: 'install', target: '@scope/omdsh-demo', enabled: true }
    })
    try {
      await h.ctx.commands.execute(h.agent, '/plugins', [], new AbortController().signal)
      expect(h.prompt.mock.calls.filter(([request]) => request.title === 'Bundles').at(-1)![0].options![0]!.description).toContain('Installed · Enabled')
      expect(h.manager.cancelInstall).not.toHaveBeenCalled()
    } finally { await h.ctx.fiber.dispose() }
  })

  it.each(['accept', null])('confirms uninstall of a profile-owned bundle: %s', async consent => {
    const bundle = '@scope/omdsh-demo'
    const h = await harness(['bundles', bundle, 'remove', consent, null])
    h.manager.listBundles.mockResolvedValue([{ name: bundle, official: true, availability: 'profile', installed: true,
      enabled: true, optional: false, removable: true, rows: [], overrides: [] }] as never)
    try {
      await h.ctx.commands.execute(h.agent, '/plugins', [], new AbortController().signal)
      expect(h.prompt.mock.calls[2]![0].options).toContainEqual(expect.objectContaining({ label: 'Uninstall', value: 'remove', tone: 'danger' }))
      expect(h.prompt.mock.calls[3]![0]).toMatchObject({ title: 'Uninstall bundle', question: bundle })
      expect(h.prompt.mock.calls[3]![0].detail).toContain('every session using this profile')
      if (consent === 'accept') expect(h.manager.removeBundle).toHaveBeenCalledWith(bundle)
      else expect(h.manager.removeBundle).not.toHaveBeenCalled()
    } finally { await h.ctx.fiber.dispose() }
  })

  it('labels removal of an absent selected bundle as profile removal rather than uninstall', async () => {
    const bundle = '@scope/omdsh-demo'
    const h = await harness(['bundles', bundle, 'remove', null, null])
    h.manager.listBundles.mockResolvedValue([{ name: bundle, official: true, availability: 'missing', installed: false,
      enabled: true, optional: false, removable: true, rows: [], overrides: [] }] as never)
    try {
      await h.ctx.commands.execute(h.agent, '/plugins', [], new AbortController().signal)
      expect(h.prompt.mock.calls[2]![0].options).toContainEqual(expect.objectContaining({ label: 'Remove from profile', value: 'remove', tone: 'danger' }))
      expect(h.prompt.mock.calls[3]![0].title).toBe('Remove bundle from profile')
      expect(h.manager.removeBundle).not.toHaveBeenCalled()
    } finally { await h.ctx.fiber.dispose() }
  })

  it('toggles an addressable entry and reports the observed application result', async () => {
    const h = await harness(['entries', row.entryId, 'toggle', 'accept', null])
    await h.ctx.commands.execute(h.agent, '/plugins', [], new AbortController().signal)
    expect(h.manager.setPluginEnabled).toHaveBeenCalledWith(row.entryId, false)
    expect(h.prompt.mock.calls[4]![0]).toMatchObject({ title: 'Plugin entries', detail: 'tool-web: applied · disabled' })
    expect(h.commandOutput).not.toHaveBeenCalled()
    await h.ctx.fiber.dispose()
  })

  it('retains direct enablement for generic bundles', async () => {
    const h = await harness(['bundles', 'third-party', 'toggle', null])
    h.manager.listBundles.mockResolvedValue([{ name: 'third-party', availability: 'profile', installed: true, enabled: false, removable: true, rows: [], overrides: [] }] as never)
    try {
      await h.ctx.commands.execute(h.agent, '/plugins', [], new AbortController().signal)
      expect(h.prompt.mock.calls[2]![0].options).toContainEqual(expect.objectContaining({ label: 'Enable', value: 'toggle' }))
      expect(h.manager.setBundleEnabled).toHaveBeenCalledWith('third-party', true)
    } finally { await h.ctx.fiber.dispose() }
  })

  it('reads bundle details and updates a registry bundle while surfacing restoration outcomes', async () => {
    const h = await harness(['bundles', 'third-party', 'detail', null, 'update', '1.3.0', 'accept', null, null, null])
    const readBundleDetail = vi.fn(async () => ({ status: 'found', origin: 'readme', path: 'README.md', markdown: '# Third-party bundle' }))
    const listVersions = vi.fn(async () => ({
      status: 'listed',
      installed: '1.1.0',
      registry: 'https://registry.example',
      attempts: [{ registry: 'https://registry.example' }],
      versions: [
        { version: '1.4.0', tags: [], prerelease: false, bundle: false },
        { version: '1.3.0', tags: ['latest'], prerelease: false, bundle: true },
      ],
      omitted: 2,
    }))
    const updateBundle = vi.fn(async () => ({
      from: '1.1.0',
      to: '1.3.0',
      step: 'install',
      result: { ...changed, target: 'third-party', stage: 'install', application: 'failed' },
      restore: { ...changed, target: 'third-party', stage: 'install', application: 'applied', packageResult: { exitCode: 0, output: 'restored', truncated: false, logPath: '/tmp/restore.log' } },
    }))
    Object.assign(h.manager, { readBundleDetail, listVersions, updateBundle })
    h.manager.listBundles.mockResolvedValue([{ name: 'third-party', version: '1.1.0', availability: 'profile', installed: true, enabled: true, removable: true, update: 'registry', rows: [], overrides: [] }] as never)
    try {
      await h.ctx.commands.execute(h.agent, '/plugins', [], new AbortController().signal)
      expect(readBundleDetail).toHaveBeenCalledWith('third-party', 'en')
      expect(h.prompt.mock.calls[3]![0]).toMatchObject({ presentation: 'document', title: 'third-party · Details', detail: '# Third-party bundle' })
      const picker = h.prompt.mock.calls[5]![0]
      expect(picker).toMatchObject({ title: 'Update bundle', question: 'Choose a newer version', detail: 'Current: 1.1.0 · 2 older versions omitted.' })
      expect(picker.options?.[0]).toMatchObject({ value: '1.4.0', disabled: true, description: 'Not a bundle' })
      expect(picker.options?.[1]).toMatchObject({ value: '1.3.0', disabled: false, description: 'latest' })
      expect(updateBundle).toHaveBeenCalledWith('third-party', '1.3.0', expect.objectContaining({ registry: 'https://registry.example' }))
      const after = h.prompt.mock.calls.filter(([request]) => request.title === 'third-party').at(-1)![0]
      expect(after.detail).toContain('third-party: failed · Restored 1.1.0')
    } finally { await h.ctx.fiber.dispose() }
  })

  it('keeps terminal owners read-only and refuses management during a turn', async () => {
    expect(plugins.pluginReadOnly({ ...row, moduleName: '@agi-fans/dsh-tui/runner' })).toBe('terminal-required')
    expect(plugins.pluginReadOnly({ ...row, patchId: 'working-directory' })).toBe('terminal-required')
    expect(plugins.pluginReadOnly({ ...row, readOnlyReason: 'unaddressable' } as PluginInfo)).toBe('unaddressable')
    const h = await harness([])
    Object.assign(h.agent, { status: 'running' })
    const result = await h.ctx.commands.execute(h.agent, '/plugins', [], new AbortController().signal)
    expect(result?.result.kind).toBe('error')
    expect(h.prompt).not.toHaveBeenCalled()
    await h.ctx.fiber.dispose()
  })

  it('cancels an install by its request id and waits for restoration before returning', async () => {
    const h = await harness(['install', 'demo', 'accept', 'cancel', null])
    const settlement = Promise.withResolvers<ChangeResult>()
    h.manager.installBundle.mockImplementation(() => settlement.promise)
    const operation = h.ctx.commands.execute(h.agent, '/plugins', [], new AbortController().signal)
    let ended = false
    void operation.then(() => { ended = true })
    await vi.waitFor(() => { expect(h.manager.cancelInstall).toHaveBeenCalledTimes(1) })
    expect(h.manager.cancelInstall.mock.calls[0]![0]).toBe(h.manager.installBundle.mock.calls[0]![1].requestId)
    expect(ended).toBe(false)
    settlement.resolve({ ...changed, stage: 'install', application: 'cancelled' })
    await operation
    expect(h.prompt.mock.lastCall![0].detail).toContain('cancelled')
    expect(h.commandOutput).not.toHaveBeenCalled()
    await h.ctx.fiber.dispose()
  })

  it('aborts a pending install on unmount and joins its settlement', async () => {
    const h = await harness(['install', 'demo', 'accept'])
    const settlement = Promise.withResolvers<ChangeResult>()
    h.manager.installBundle.mockImplementation(() => settlement.promise)
    h.prompt.mockImplementation(request => new Promise(resolve => {
      request.signal!.addEventListener('abort', () => { resolve(null) }, { once: true })
    }))
    const operation = h.ctx.commands.execute(h.agent, '/plugins', [], new AbortController().signal)
    await vi.waitFor(() => { expect(h.manager.installBundle).toHaveBeenCalled() })
    const disposed = h.fiber.dispose()
    await vi.waitFor(() => { expect(h.manager.cancelInstall).toHaveBeenCalled() })
    settlement.resolve({ ...changed, application: 'cancelled' })
    await disposed
    await operation
    await h.ctx.fiber.dispose()
  })

  it.each([null, 'approve'])('retries dependency scripts only after explicit group approval: %s', async approval => {
    const h = await harness(['install', 'demo', 'accept', null, approval === 'approve' ? 'accept' : null, null, null])
    h.manager.installBundle.mockResolvedValueOnce({ ...changed, application: 'failed', pendingBuilds: ['native-a', 'native-b'] })
    await h.ctx.commands.execute(h.agent, '/plugins', [], new AbortController().signal)
    const consent = h.prompt.mock.calls.find(([request]) => request.title === 'Dependency scripts')![0]
    expect(consent.detail).toContain('native-a\nnative-b')
    expect(h.manager.installBundle).toHaveBeenCalledTimes(approval === 'approve' ? 2 : 1)
    if (approval === 'approve') expect(h.manager.installBundle).toHaveBeenNthCalledWith(2, 'demo', expect.objectContaining({ approvedBuilds: ['native-a', 'native-b'] }))
    await h.ctx.fiber.dispose()
  })
})

it('reads and copies full diagnostics for a required plugin, then returns to its list', async () => {
  const h = await harness(['entries', row.entryId, 'copy', null, null, null])
  const diagnostic = 'Startup failed\n' + 'long error detail\n'.repeat(80)
  h.manager.listPlugins.mockResolvedValue([{ ...row, moduleName: '@agi-fans/dsh-tui', diagnostic,
    meta: { description: { en: 'English introduction', 'zh-CN': '中文介绍' } } }])
  const copyText = vi.fn(async () => {})
  Object.assign(h.ctx.tui, { copyText, prefs: () => ({ uiLanguage: 'zh-CN' }) })
  try {
    await h.ctx.commands.execute(h.agent, '/plugins', [], new AbortController().signal)
    const detail = h.prompt.mock.calls[2]![0]
    expect(detail.presentation).toBe('document')
    expect(detail.documentSource?.text).toContain(diagnostic)
    expect(detail.documentSource?.text).toContain('中文介绍')
    expect(detail.documentSource?.text).toContain('终端运行所必需')
    expect(detail.options?.map(option => option.value)).toEqual(['back', 'copy'])
    expect(copyText).toHaveBeenCalledWith(detail.documentSource?.text, '插件条目')
    expect(h.prompt.mock.calls[4]![0].title).toBe('Plugin entries')
    expect(h.manager.setPluginEnabled).not.toHaveBeenCalled()
  } finally { await h.ctx.fiber.dispose() }
})

it('returns from a declined toggle to the plugin detail and rechecks stale enablement', async () => {
  const h = await harness(['entries', row.entryId, 'toggle', null, 'toggle', 'accept', null, null])
  h.manager.listPlugins.mockResolvedValueOnce([row]).mockResolvedValue([{ ...row, enabled: false }])
  try {
    await h.ctx.commands.execute(h.agent, '/plugins', [], new AbortController().signal)
    expect(h.prompt.mock.calls[4]![0].presentation).toBe('document')
    expect(h.manager.setPluginEnabled).not.toHaveBeenCalled()
  } finally { await h.ctx.fiber.dispose() }
})


it('returns through configuration and bundle parents with their filters intact', async () => {
  const bundle = '@scope/omdsh-demo'
  const h = await harness([], { writable: true, describe: () => [{ ns: 'custom', revision: 1,
    schema: z.object({ value: z.string() }).toJSON(), value: {}, base: {}, user: {} }] })
  h.manager.listBundles.mockResolvedValue([{ name: bundle, official: true, availability: 'installation', installed: false,
    enabled: false, optional: false, removable: false, rows: [], overrides: [] }] as never)
  h.prompt.mockResolvedValueOnce('configure').mockImplementationOnce(async request => {
    Object.assign(promptBrowserState(request)!, { query: 'custom', selected: 'raw:custom' })
    return 'raw:custom'
  }).mockResolvedValueOnce(null).mockResolvedValueOnce(null).mockResolvedValueOnce('bundles')
    .mockImplementationOnce(async request => {
      Object.assign(promptBrowserState(request)!, { query: 'codex', selected: bundle })
      return bundle
    }).mockResolvedValueOnce(null).mockResolvedValueOnce(null).mockResolvedValueOnce(null)
  try {
    expect((await h.ctx.commands.execute(h.agent, '/plugins', [], new AbortController().signal))?.result.kind).toBe('success')
    expect(h.prompt.mock.calls[3]![0].title).toBe('Plugin settings')
    expect(promptBrowserState(h.prompt.mock.calls[3]![0])).toMatchObject({ query: 'custom', selected: 'raw:custom' })
    const bundleAt = h.prompt.mock.calls.findIndex(([request]) => request.title === bundle)
    expect(bundleAt).toBeGreaterThan(0)
    expect(h.prompt.mock.calls[bundleAt]![0]).toMatchObject({ title: bundle })
    expect(h.prompt.mock.calls[bundleAt + 1]![0].title).toBe('Bundles')
    expect(promptBrowserState(h.prompt.mock.calls[bundleAt + 1]![0])).toMatchObject({ query: 'codex', selected: bundle })
    expect(h.prompt.mock.calls[bundleAt + 2]![0].title).toBe('Plugins')
  } finally { await h.ctx.fiber.dispose() }
})

it('shows a compact installation result and opens copyable full logs on demand', async () => {
  const h = await harness(['install', 'demo', 'accept', null, 'result:', 'copy', 'back', null])
  const copyText = vi.fn(async () => {})
  const log = 'installation output\n' + 'log detail\n'.repeat(80)
  const result = { ...changed, stage: 'install', application: 'failed', packageResult: { output: log, logPath: '/tmp/install.log' } } as ChangeResult
  h.manager.installBundle.mockResolvedValue(result)
  Object.assign(h.ctx.tui, { copyText })
  try {
    await h.ctx.commands.execute(h.agent, '/plugins', [], new AbortController().signal)
    expect(h.prompt.mock.calls[4]![0]).toMatchObject({ title: 'Plugins', detail: expect.stringContaining('failed'), actions: expect.arrayContaining([expect.objectContaining({ valuePrefix: 'result:' })]) })
    expect(h.prompt.mock.calls[4]![0].detail).not.toContain(log)
    expect(h.prompt.mock.calls[5]![0]).toMatchObject({ presentation: 'document', documentSource: { text: expect.stringContaining(log) } })
    expect(copyText).toHaveBeenCalledWith(plugins.changeText(result), result.target)
    expect(h.prompt.mock.calls[7]![0].title).toBe('Plugins')
    expect(h.commandOutput).not.toHaveBeenCalled()
  } finally { await h.ctx.fiber.dispose() }
})

it('lists bundle components with metadata and toggles an addressable row', async () => {
  const bundle = '@deepseek-ai/dsh-experimental-tool-worktree'
  const worktree = { rowId: 'worktree', moduleName: '@deepseek-ai/dsh-experimental-worktree', entryId: 'include:worktree',
    meta: { title: { en: 'Worktree service' }, description: { en: 'Create named Git worktrees.' } } }
  const toolRow = { ...row, entryId: 'include:tool-worktree', patchId: 'tool-worktree',
    moduleName: '@deepseek-ai/dsh-experimental-tool-worktree', enabled: true, fiberPhase: 'active',
    meta: { title: { en: 'Git worktrees' }, description: { en: 'Work on a new branch in a separate worktree.' } } } as PluginInfo
  const h = await harness(['bundles', bundle, 'components', 'tool-worktree', 'toggle', 'accept'])
  h.manager.listPlugins.mockResolvedValue([worktreeRow(), toolRow])
  h.manager.listBundles.mockResolvedValue([{ name: bundle, official: true, availability: 'installation', installed: false,
    enabled: true, optional: false, removable: false, overrides: [],
    rows: [worktree, { rowId: 'tool-worktree', moduleName: toolRow.moduleName, entryId: toolRow.entryId, meta: toolRow.meta }] }] as never)
  h.manager.setPluginEnabled.mockResolvedValue({ ...changed, target: 'tool-worktree', enabled: false })
  try {
    await h.ctx.commands.execute(h.agent, '/plugins', [], new AbortController().signal)
    expect(h.prompt.mock.calls[1]![0].options?.[0]?.description).toContain('2 components')
    const bundleDetail = h.prompt.mock.calls[2]![0]
    expect(bundleDetail.options).toContainEqual(expect.objectContaining({ label: 'Components (2)', value: 'components', group: 'Info' }))
    expect(bundleDetail.options?.some(option => option.value === 'settings')).toBe(false)
    const list = h.prompt.mock.calls[3]![0]
    expect(list).toMatchObject({ title: bundle, question: 'Choose a component to inspect' })
    expect(list.options).toContainEqual(expect.objectContaining({
      label: 'Git worktrees', value: 'tool-worktree',
      preview: 'Work on a new branch in a separate worktree.',
      description: 'tool-worktree · Enabled · active',
      badge: { label: 'Enabled', tone: 'success' },
    }))
    expect(list.options).toContainEqual(expect.objectContaining({ label: 'Worktree service', value: 'worktree', description: 'worktree · Enabled · Not mounted' }))
    const detail = h.prompt.mock.calls[4]![0]
    expect(detail).toMatchObject({ title: 'Git worktrees', presentation: 'document' })
    expect(detail.documentSource?.text).toContain('Component  tool-worktree')
    expect(detail.documentSource?.text).toContain('Module  @deepseek-ai/dsh-experimental-tool-worktree')
    expect(detail.documentSource?.text).toContain('Status  Enabled')
    expect(detail.documentSource?.text).toContain('Work on a new branch in a separate worktree.')
    expect(detail.options?.map(option => option.value)).toEqual(['back', 'toggle'])
    expect(h.prompt.mock.calls[5]![0]).toMatchObject({ title: 'Component', question: 'Git worktrees' })
    expect(h.manager.setPluginEnabled).toHaveBeenCalledWith(toolRow.entryId, false)
    expect(h.prompt.mock.calls[6]![0].detail).toContain('tool-worktree: applied · disabled')
  } finally { await h.ctx.fiber.dispose() }
})

it('opens a disabled component settings page from a bundle with custom settings pages', async () => {
  const bundle = '@scope/forge-pack'
  const forgeRow = { ...row, entryId: 'include:forge-github', patchId: 'forge-github',
    moduleName: '@deepseek-ai/dsh-experimental-forge-github', meta: { title: { en: 'GitHub forges' },
      description: { en: 'Read pull requests with gh.' } } } as PluginInfo
  const h = await harness(['bundles', bundle, 'components', 'forge-github', 'settings', null, 'back'], {
    writable: true, describe: () => [{ ns: 'forge-github', revision: 3, autoGenerate: false,
      schema: z.object({ hosts: z.array(z.string()), timeoutMs: z.number() }).toJSON(),
      value: { hosts: ['github.com'], timeoutMs: 30_000 }, base: { hosts: ['github.com'], timeoutMs: 30_000 }, user: {} }],
  })
  h.manager.listPlugins.mockResolvedValue([forgeRow])
  h.manager.listBundles.mockResolvedValue([{ name: bundle, official: true, availability: 'installation', installed: false,
    enabled: true, optional: false, removable: false, overrides: [],
    rows: [{ rowId: 'forge-github', moduleName: forgeRow.moduleName, entryId: forgeRow.entryId, meta: forgeRow.meta }] }] as never)
  try {
    await h.ctx.commands.execute(h.agent, '/plugins', [], new AbortController().signal)
    const bundleDetail = h.prompt.mock.calls[2]![0]
    expect(bundleDetail.options).toContainEqual(expect.objectContaining({ label: 'Settings (1)', value: 'settings', group: 'Info' }))
    const detail = h.prompt.mock.calls[4]![0]
    expect(detail.options).toContainEqual(expect.objectContaining({ label: 'Open settings', value: 'settings' }))
    const editor = h.prompt.mock.calls[5]![0]
    expect(editor).toMatchObject({ title: 'forge-github', question: 'Choose a setting' })
    expect(editor.options?.map(option => option.label)).toEqual(['hosts', 'timeoutMs'])
  } finally { await h.ctx.fiber.dispose() }
})

it('opens matching settings from a Plugin entry detail', async () => {
  const forgeRow = { ...row, entryId: 'include:forge-github', patchId: 'forge-github',
    moduleName: '@deepseek-ai/dsh-experimental-forge-github',
    meta: { description: { en: 'Read pull requests with gh.' } } } as PluginInfo
  const h = await harness(['entries', forgeRow.entryId, 'settings', null, 'back'], {
    writable: true, describe: () => [{ ns: 'forge-github', revision: 3, autoGenerate: false,
      schema: z.object({ hosts: z.array(z.string()) }).toJSON(),
      value: { hosts: ['github.com'] }, base: { hosts: ['github.com'] }, user: {} }],
  })
  h.manager.listPlugins.mockResolvedValue([forgeRow])
  try {
    await h.ctx.commands.execute(h.agent, '/plugins', [], new AbortController().signal)
    const detail = h.prompt.mock.calls[2]![0]
    expect(detail.documentSource?.text).toContain('Read pull requests with gh.')
    expect(detail.options).toContainEqual(expect.objectContaining({ label: 'Open settings', value: 'settings' }))
    expect(h.prompt.mock.calls[3]![0]).toMatchObject({ title: 'forge-github', question: 'Choose a setting' })
  } finally { await h.ctx.fiber.dispose() }
})

function worktreeRow(): PluginInfo {
  return { entryId: 'include:worktree', patchId: 'worktree', moduleName: '@deepseek-ai/dsh-experimental-worktree',
    enabled: true, fiberPhase: null } as PluginInfo
}
