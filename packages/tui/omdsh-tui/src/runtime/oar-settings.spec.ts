import { describe, expect, it, vi } from 'vitest'
import type { Context } from '@deepseek-ai/cordis'
import type { TuiPrompt } from '../definition.ts'
import { applyFeatureToggle } from '../session/feature-toggles.ts'
import { OAR_GROUP_ID, OAR_RUNTIMES, oarSettingsEntries, openOarGroupSettings, openOarSettings } from './oar-settings.ts'
import type { OarRuntimeInspection, OarRuntimeService } from './oar-runtime.ts'

function harness(initial: Record<string, Record<string, unknown>>, options: {
  disabled?: ReadonlySet<string>
  writable?: boolean
  inherited?: Record<string, Record<string, unknown>>
  features?: Readonly<Record<string, boolean>>
  featureToggles?: boolean
  runtimeService?: OarRuntimeService
} = {}) {
  const state = Object.fromEntries(Object.entries(initial).map(([key, value]) => [key, structuredClone(value)])) as Record<string, Record<string, unknown>>
  const disabled = new Set(options.disabled ?? [])
  const features: Record<string, boolean> = { 'subagent-oar': true, 'subagent-oar-experimental': false, ...(options.features ?? {}) }
  const setFeature = vi.fn(async (id: string, enabled: boolean) => {
    const next = applyFeatureToggle(features, id, enabled)
    Object.assign(features, next)
    for (const [index, runtime] of OAR_RUNTIMES.entries()) {
      if (state[runtime.entryId] === undefined) continue
      const feature = index < 2 ? 'subagent-oar' : 'subagent-oar-experimental'
      if (features[feature] === true) disabled.delete(runtime.entryId)
      else disabled.add(runtime.entryId)
    }
    return true
  })
  const editor = {
    entries: () => Object.entries(state).map(([id, config]) => ({
      ...(disabled.has(id) ? {} : { fiber: {} }),
      options: { id, config: structuredClone(config) },
    })),
    edit: vi.fn(async (entry: { options: { id: string } }, change: (current: Record<string, unknown>, inherited: Record<string, unknown>) => Record<string, unknown>) => {
      const next = change(structuredClone(state[entry.options.id] ?? {}), structuredClone(options.inherited?.[entry.options.id] ?? {}))
      state[entry.options.id] = next
    }),
  }
  const prompt = vi.fn(async (_request: TuiPrompt): Promise<string | null> => null)
  const notice = vi.fn()
  const ctx = {
    get: (name: string) => name === 'configEditor' ? editor : name === 'settings' ? { writable: options.writable ?? true } : name === 'oarRuntimes' ? options.runtimeService : undefined,
    tui: { prefs: () => ({ uiLanguage: 'en' }), prompt, notice,
      ...(options.featureToggles === false ? {} : { featureStates: () => ({ ...features }), setFeature }) },
  } as unknown as Context
  return { ctx, editor, state, prompt, notice, features, setFeature }
}

const DEFAULT_CODEX = { runtime: 'codex', providerName: 'oar-codex', launchArgs: ['-c', 'sandbox_mode="workspace-write"'] }
const DEFAULT_CLAUDE = { runtime: 'claude', providerName: 'oar-claude', launchArgs: ['--permission-mode', 'dontAsk', '--permission-prompts', 'none'] }
const allStates = () => Object.fromEntries(OAR_RUNTIMES.map(runtime => [runtime.entryId, { runtime: runtime.runtime, providerName: runtime.providerName }]))
const extraIds = () => OAR_RUNTIMES.slice(2).map(runtime => runtime.entryId)

describe('OAR provider settings', () => {
  it('registers all seven built-in OAR runtimes with distinct providers', () => {
    expect(OAR_RUNTIMES.map(runtime => runtime.id)).toEqual(['codex', 'claude', 'antigravity', 'grok', 'kimi', 'opencode', 'pi'])
    expect(new Set(OAR_RUNTIMES.map(runtime => runtime.providerName)).size).toBe(7)
    expect(OAR_RUNTIMES.find(runtime => runtime.id === 'pi')).toMatchObject({ supportsLaunchArgs: false, bundled: true })
    expect(OAR_RUNTIMES.map(runtime => runtime.display)).toEqual(['Codex', 'Claude Code', 'Antigravity', 'Grok', 'Kimi Code', 'OpenCode', 'Pi'])
  })

  it('exposes one External agents hub entry instead of per-runtime rows', () => {
    const h = harness({ 'subagent-oar-codex': { ...DEFAULT_CODEX, model: 'gpt-5-codex' }, 'subagent-oar-claude': DEFAULT_CLAUDE })
    expect(oarSettingsEntries(h.ctx)).toEqual([
      expect.objectContaining({
        id: OAR_GROUP_ID, label: 'External agents (OAR)', section: 'integrations', subgroup: 'Agents',
        summary: '2 of 2 enabled', rawLabel: true,
        keywords: expect.arrayContaining(['grok', 'antigravity', 'subagent_oar', 'opencode']),
      }),
    ])
    expect(oarSettingsEntries({ get: () => undefined, tui: h.ctx.tui } as unknown as Context)).toEqual([])
  })

  it('shows runtime, permissions and configuration summary with grouped actions', async () => {
    const h = harness({ 'subagent-oar-codex': DEFAULT_CODEX, 'subagent-oar-claude': DEFAULT_CLAUDE })
    await openOarSettings(h.ctx, 'codex', new AbortController().signal)
    const request = h.prompt.mock.calls[0]![0]
    expect(request.title).toBe('Codex (OAR)')
    expect(request.summary).toContainEqual(expect.objectContaining({ label: 'Runtime', value: 'codex · codex' }))
    expect(request.summary).toContainEqual(expect.objectContaining({ label: 'Permissions', value: 'sandbox workspace-write', tone: 'default' }))
    expect(request.options?.filter(option => option.group === 'Configuration').map(option => option.value)).toEqual(['model', 'effort', 'timeout'])
    expect(request.options?.filter(option => option.group === 'Advanced').map(option => option.value)).toEqual(['launchArgs', 'env'])
    expect(request.options?.at(-1)).toMatchObject({ label: 'Back', tone: 'muted' })
  })

  it.each([
    [[], 'OAR default (permission bypass)', 'error'],
    [['--permission-mode', 'dontAsk'], 'dontAsk · prompts enabled', 'warning'],
    [['--permission-mode', 'bypassPermissions', '--permission-prompts', 'none'], 'bypassPermissions', 'error'],
    [['--permission-mode=dontAsk', '--permission-prompts=none'], 'dontAsk · no prompts', 'default'],
    [[...DEFAULT_CLAUDE.launchArgs, '--dangerously-skip-permissions'], 'Permission bypass flag', 'error'],
    [DEFAULT_CLAUDE.launchArgs, 'dontAsk · no prompts', 'default'],
  ])('summarizes Claude permission flags safely for %j', async (args, value, tone) => {
    const h = harness({ 'subagent-oar-claude': { ...DEFAULT_CLAUDE, launchArgs: args } })
    await openOarSettings(h.ctx, 'claude', new AbortController().signal)
    expect(h.prompt.mock.calls[0]![0].summary).toContainEqual(expect.objectContaining({ label: 'Permissions', value, tone }))
  })

  it('edits model, effort, timeout, launch arguments and environment through the config editor', async () => {
    const h = harness({ 'subagent-oar-codex': DEFAULT_CODEX })
    h.prompt
      .mockResolvedValueOnce('model').mockResolvedValueOnce('gpt-5-codex')
      .mockResolvedValueOnce('effort').mockResolvedValueOnce('high')
      .mockResolvedValueOnce('timeout').mockResolvedValueOnce('120000')
      .mockResolvedValueOnce('launchArgs').mockResolvedValueOnce(JSON.stringify(['-c', 'sandbox_mode="workspace-write"', '--foo']))
      .mockResolvedValueOnce('env').mockResolvedValueOnce(JSON.stringify({ TOKEN: '${credential:X}', UNSET: null }))
      .mockResolvedValueOnce('back')
    await openOarSettings(h.ctx, 'codex', new AbortController().signal)
    expect(h.editor.edit).toHaveBeenCalledTimes(5)
    expect(h.state['subagent-oar-codex']).toMatchObject({
      runtime: 'codex', providerName: 'oar-codex', model: 'gpt-5-codex', effort: 'high', timeoutMs: 120000,
      launchArgs: ['-c', 'sandbox_mode="workspace-write"', '--foo'], env: { TOKEN: '${credential:X}', UNSET: null },
    })
    expect(h.prompt.mock.calls.at(-1)![0].summary).toContainEqual(expect.objectContaining({ label: 'Model', value: 'gpt-5-codex' }))
  })

  it('clears optional fields and preserves safe values when validation fails', async () => {
    const h = harness({
      'subagent-oar-codex': { ...DEFAULT_CODEX, model: 'old', effort: 'low', timeoutMs: 5000, env: { A: '1' } },
    })
    h.prompt
      .mockResolvedValueOnce('model').mockResolvedValueOnce('')
      .mockResolvedValueOnce('timeout').mockResolvedValueOnce('0')
      .mockResolvedValueOnce('launchArgs').mockResolvedValueOnce('{bad')
      .mockResolvedValueOnce('env').mockResolvedValueOnce('{"A":1}')
      .mockResolvedValueOnce('back')
    await openOarSettings(h.ctx, 'codex', new AbortController().signal)
    expect(h.editor.edit).toHaveBeenCalledTimes(1)
    expect(h.state['subagent-oar-codex']).not.toHaveProperty('model')
    expect(h.state['subagent-oar-codex']).toMatchObject({ effort: 'low', timeoutMs: 5000, env: { A: '1' } })
    const details = h.prompt.mock.calls.map(([request]) => request.detail ?? '')
    expect(details.some(detail => detail.includes('positive whole number'))).toBe(true)
    expect(details.some(detail => detail.includes('Enter valid JSON.'))).toBe(true)
  })

  it('restores inherited launch arguments when the field is cleared', async () => {
    const h = harness(
      { 'subagent-oar-codex': { ...DEFAULT_CODEX, launchArgs: ['--custom'] } },
      { inherited: { 'subagent-oar-codex': DEFAULT_CODEX } },
    )
    h.prompt.mockResolvedValueOnce('launchArgs').mockResolvedValueOnce('').mockResolvedValueOnce('back')
    await openOarSettings(h.ctx, 'codex', new AbortController().signal)
    expect(h.state['subagent-oar-codex']?.launchArgs).toEqual(DEFAULT_CODEX.launchArgs)
  })

  it('confirms before saving risky launch arguments and keeps the old flags on cancel', async () => {
    const h = harness({ 'subagent-oar-claude': DEFAULT_CLAUDE })
    h.prompt
      .mockResolvedValueOnce('launchArgs').mockResolvedValueOnce(JSON.stringify(['--permission-mode', 'dontAsk']))
      .mockResolvedValueOnce('cancel')
      .mockResolvedValueOnce('back')
    await openOarSettings(h.ctx, 'claude', new AbortController().signal)
    expect(h.editor.edit).not.toHaveBeenCalled()
    expect(h.prompt.mock.calls[2]![0].question).toBe('Save risky launch arguments?')

    h.prompt.mockReset().mockResolvedValueOnce('launchArgs').mockResolvedValueOnce(JSON.stringify(['--permission-mode', 'dontAsk', '--permission-prompts', 'none', '--foo']))
      .mockResolvedValueOnce('accept').mockResolvedValueOnce('back')
    await openOarSettings(h.ctx, 'claude', new AbortController().signal)
    expect(h.editor.edit).toHaveBeenCalledTimes(1)
    expect(h.state['subagent-oar-claude']?.launchArgs).toEqual(['--permission-mode', 'dontAsk', '--permission-prompts', 'none', '--foo'])
  })

  it('shows disabled detail pages without dead configuration actions and honors read-only profiles', async () => {
    const disabled = harness({ 'subagent-oar-codex': DEFAULT_CODEX }, { disabled: new Set(['subagent-oar-codex']), features: { 'subagent-oar': false } })
    expect(oarSettingsEntries(disabled.ctx)).toEqual([expect.objectContaining({ id: OAR_GROUP_ID, summary: '0 of 1 enabled', description: expect.stringContaining('Manage OAR external agent') })])
    await openOarSettings(disabled.ctx, 'codex', new AbortController().signal)
    const disabledPrompt = disabled.prompt.mock.calls[0]![0]
    expect(disabledPrompt.summary).toContainEqual(expect.objectContaining({ label: 'Status', value: 'Disabled' }))
    expect(disabledPrompt.options?.map(option => option.value)).toEqual(['back'])
    expect(disabledPrompt.detail).toBe('Disabled in this profile.')

    const readOnly = harness({ 'subagent-oar-codex': DEFAULT_CODEX }, { writable: false })
    expect(oarSettingsEntries(readOnly.ctx)).toEqual([expect.objectContaining({ id: OAR_GROUP_ID, summary: '1 of 1 enabled' })])
    await openOarSettings(readOnly.ctx, 'codex', new AbortController().signal)
    const readOnlyPrompt = readOnly.prompt.mock.calls[0]![0]
    expect(readOnlyPrompt.summary).toContainEqual(expect.objectContaining({ label: 'Status', value: 'Read only' }))
    expect(readOnlyPrompt.options?.filter(option => option.value !== 'back').every(option => option.disabled === true)).toBe(true)
    expect(readOnlyPrompt.detail).toContain('read-only')
  })

  it('rejects a timeout beyond the timer ceiling', async () => {
    const h = harness({ 'subagent-oar-codex': DEFAULT_CODEX })
    h.prompt.mockResolvedValueOnce('timeout').mockResolvedValueOnce('2147483648').mockResolvedValueOnce('back')
    await openOarSettings(h.ctx, 'codex', new AbortController().signal)
    expect(h.editor.edit).not.toHaveBeenCalled()
    expect(h.prompt.mock.calls[2]![0].detail).toContain('2147483647')
  })

  it('supports additional runtimes and hides unsupported launch arguments for Pi', async () => {
    const h = harness(allStates())
    await openOarSettings(h.ctx, 'pi', new AbortController().signal)
    const pi = h.prompt.mock.calls[0]![0]
    expect(pi.title).toBe('Pi (OAR)')
    expect(pi.summary).toContainEqual(expect.objectContaining({ label: 'Permissions', value: 'In-process SDK · auto-trusts cwd', tone: 'warning' }))
    expect(pi.options?.some(option => option.value === 'launchArgs')).toBe(false)
    h.prompt.mockClear()
    await openOarSettings(h.ctx, 'opencode', new AbortController().signal)
    const opencode = h.prompt.mock.calls[0]![0]
    expect(opencode.title).toBe('OpenCode (OAR)')
    expect(opencode.summary).toContainEqual(expect.objectContaining({ label: 'Permissions', value: 'OAR auto-approve (YOLO)', tone: 'warning' }))
    expect(opencode.options?.some(option => option.value === 'launchArgs')).toBe(true)
  })

  it('shows active Codex and Claude rows plus an enable-additional action by default', async () => {
    const h = harness(allStates(), { disabled: new Set(extraIds()), features: { 'subagent-oar': true, 'subagent-oar-experimental': false } })
    h.prompt.mockResolvedValueOnce('back')
    await openOarGroupSettings(h.ctx, new AbortController().signal)
    const request = h.prompt.mock.calls[0]![0]
    expect(request.title).toBe('External agents (OAR)')
    expect(request.summary).toEqual(expect.arrayContaining([
      expect.objectContaining({ label: 'Status', value: 'Enabled · 2/7 active' }),
      expect.objectContaining({ label: 'Default agents', value: 'Codex, Claude Code' }),
      expect.objectContaining({ label: 'Additional agents', value: 'Off' }),
    ]))
    const values = request.options?.map(option => option.value)
    expect(values).toEqual(expect.arrayContaining(['runtime:codex', 'runtime:claude', 'enable-experimental', 'disable-core', 'back']))
    expect(values).not.toContain('runtime:antigravity')
    const defaults = request.options?.filter(option => option.group === 'Default agents').map(option => option.label)
    expect(defaults).toEqual(['Codex', 'Claude Code'])
  })

  it('opens a runtime detail page from the hub and returns to the hub on Back', async () => {
    const h = harness(allStates())
    h.prompt
      .mockResolvedValueOnce('runtime:codex')
      .mockResolvedValueOnce('back')
      .mockResolvedValueOnce('back')
    await openOarGroupSettings(h.ctx, new AbortController().signal)
    expect(h.prompt.mock.calls[0]?.[0].title).toBe('External agents (OAR)')
    expect(h.prompt.mock.calls[1]?.[0].title).toBe('Codex (OAR)')
    expect(h.prompt.mock.calls[2]?.[0].title).toBe('External agents (OAR)')
  })

  it('enables additional agents only after confirmation and then exposes their rows', async () => {
    const h = harness(allStates(), { disabled: new Set(extraIds()), features: { 'subagent-oar': true, 'subagent-oar-experimental': false } })
    h.prompt
      .mockResolvedValueOnce('enable-experimental').mockResolvedValueOnce('cancel')
      .mockResolvedValueOnce('enable-experimental').mockResolvedValueOnce('accept')
      .mockResolvedValueOnce('back')
    await openOarGroupSettings(h.ctx, new AbortController().signal)
    expect(h.setFeature).toHaveBeenCalledTimes(1)
    expect(h.setFeature).toHaveBeenCalledWith('subagent-oar-experimental', true)
    expect(h.prompt.mock.calls[1]?.[0].title).toBe('Enable additional agents?')
    const refreshed = h.prompt.mock.calls[4]?.[0]
    expect(refreshed).not.toHaveProperty('initialValue')
    expect(refreshed?.summary).toContainEqual(expect.objectContaining({ label: 'Additional agents', value: 'Antigravity, Grok, Kimi Code, OpenCode, Pi' }))
    expect(refreshed?.options?.map(option => option.value)).toEqual(expect.arrayContaining([
      'runtime:antigravity', 'runtime:grok', 'runtime:kimi', 'runtime:opencode', 'runtime:pi', 'disable-core',
    ]))
    expect(refreshed?.options?.map(option => option.value)).toContain('disable-experimental')
    expect(refreshed?.options?.find(option => option.value === 'disable-experimental')?.label).toBe('Disable additional agents')
  })

  it('enables Codex and Claude Code only when core is off', async () => {
    const h = harness({ 'subagent-oar-codex': DEFAULT_CODEX, 'subagent-oar-claude': DEFAULT_CLAUDE }, {
      disabled: new Set(['subagent-oar-codex', 'subagent-oar-claude']),
      features: { 'subagent-oar': false },
    })
    h.prompt.mockResolvedValueOnce('enable-core').mockResolvedValueOnce('back')
    await openOarGroupSettings(h.ctx, new AbortController().signal)
    expect(h.prompt.mock.calls[0]?.[0].options?.map(option => option.value)).toEqual(['enable-core', 'back'])
    expect(h.setFeature).toHaveBeenCalledWith('subagent-oar', true)
    expect(h.prompt.mock.calls[1]?.[0].summary).toContainEqual(expect.objectContaining({ label: 'Status', value: 'Enabled · 2/2 active' }))
  })

  it('enables all agents together with a confirmation when core is off', async () => {
    const h = harness(allStates(), {
      disabled: new Set(OAR_RUNTIMES.map(runtime => runtime.entryId)),
      features: { 'subagent-oar': false, 'subagent-oar-experimental': false },
    })
    h.prompt
      .mockResolvedValueOnce('enable-all').mockResolvedValueOnce('accept')
      .mockResolvedValueOnce('back')
    await openOarGroupSettings(h.ctx, new AbortController().signal)
    expect(h.prompt.mock.calls[1]?.[0].detail).toContain('also enables Codex and Claude Code')
    expect(h.setFeature).toHaveBeenCalledTimes(1)
    expect(h.setFeature).toHaveBeenCalledWith('subagent-oar-experimental', true)
    expect(h.features['subagent-oar']).toBe(true)
    expect(h.prompt.mock.calls[2]?.[0].summary).toContainEqual(expect.objectContaining({ label: 'Status', value: 'Enabled · 7/7 active' }))
  })

  it('disables additional agents first and all external agents on request', async () => {
    const h = harness(allStates(), { features: { 'subagent-oar': true, 'subagent-oar-experimental': true } })
    h.prompt
      .mockResolvedValueOnce('disable-experimental')
      .mockResolvedValueOnce('disable-core')
      .mockResolvedValueOnce('back')
    await openOarGroupSettings(h.ctx, new AbortController().signal)
    expect(h.setFeature).toHaveBeenNthCalledWith(1, 'subagent-oar-experimental', false)
    expect(h.setFeature).toHaveBeenNthCalledWith(2, 'subagent-oar', false)
    expect(h.features).toMatchObject({ 'subagent-oar': false, 'subagent-oar-experimental': false })
  })

  it('hides toggle actions when feature toggles are unavailable', async () => {
    const h = harness(allStates(), { disabled: new Set(OAR_RUNTIMES.map(runtime => runtime.entryId)), featureToggles: false })
    expect(oarSettingsEntries(h.ctx)).toEqual([expect.objectContaining({ id: OAR_GROUP_ID, summary: '0 of 7 enabled' })])
    await openOarSettings(h.ctx, 'codex', new AbortController().signal)
    expect(h.prompt.mock.calls[0]?.[0].options?.map(option => option.value)).toEqual(['back'])
    expect(h.prompt.mock.calls[0]?.[0].detail).toBe('Disabled in this profile.')
    h.prompt.mockClear()
    await openOarGroupSettings(h.ctx, new AbortController().signal)
    const hub = h.prompt.mock.calls[0]![0]
    expect(hub.options?.map(option => option.value)).toEqual(['back'])
    expect(hub.detail).toBe('Feature toggles are not available in this profile.')
  })

  it('keeps active runtime pages available but hides switches in a read-only profile', async () => {
    const h = harness(allStates(), { writable: false })
    await openOarGroupSettings(h.ctx, new AbortController().signal)
    const request = h.prompt.mock.calls[0]![0]
    expect(request.options?.map(option => option.value)).toEqual(['runtime:codex', 'runtime:claude', 'back'])
    expect(h.setFeature).not.toHaveBeenCalled()
  })

  it('reports a config editor failure without leaving the picker', async () => {
    const h = harness({ 'subagent-oar-codex': DEFAULT_CODEX })
    h.editor.edit.mockRejectedValueOnce(new Error('Config validation failed'))
    h.prompt.mockResolvedValueOnce('model').mockResolvedValueOnce('bad-model').mockResolvedValueOnce('back')
    await openOarSettings(h.ctx, 'codex', new AbortController().signal)
    expect(h.prompt.mock.calls[2]![0].detail).toContain('Config validation failed')
  })

  it('shows runtime installation and sign-in status, guidance, and rechecks on demand', async () => {
    const inspection: OarRuntimeInspection = {
      installation: { kind: 'not_found' },
      auth: { kind: 'logged_out' },
    }
    const service: OarRuntimeService = {
      inspect: vi.fn(async () => inspection),
      plan: vi.fn(async () => ({ kind: 'plan' as const, steps: ['curl install'], source: 'https://example.invalid' })),
      install: vi.fn(async () => ({ kind: 'failed' as const, exitCode: 1, output: '' })),
    }
    const h = harness({ 'subagent-oar-codex': DEFAULT_CODEX }, { runtimeService: service })
    h.prompt.mockResolvedValueOnce('recheck').mockResolvedValueOnce('back')
    await openOarSettings(h.ctx, 'codex', new AbortController().signal)
    const first = h.prompt.mock.calls[0]![0]
    expect(first.summary).toContainEqual(expect.objectContaining({ label: 'Installation', value: 'Not installed', tone: 'error' }))
    expect(first.summary).toContainEqual(expect.objectContaining({ label: 'Sign-in', value: 'Sign in required', tone: 'warning' }))
    expect(first.detail).toContain('Install codex and sign in.')
    expect(first.options?.map(option => option.value)).toEqual(expect.arrayContaining(['install', 'recheck', 'back']))
    expect(first.options?.find(option => option.value === 'recheck')?.group).toBe('Installation')
    expect(service.inspect).toHaveBeenCalledTimes(2)
    expect(h.prompt.mock.calls[1]![0].detail).toBe('Runtime status checked.')
  })

  it('installs a missing CLI runtime through the vendor plan with confirmation and progress', async () => {
    const service: OarRuntimeService = {
      inspect: vi.fn()
        .mockResolvedValueOnce({ installation: { kind: 'not_found' } })
        .mockResolvedValueOnce({ installation: { kind: 'available', via: 'executable', command: '/bin/codex', version: '1.0.0' } }),
      plan: vi.fn(async () => ({ kind: 'plan' as const, steps: ['curl -fsSL https://example.invalid/install.sh | sh'], source: 'https://example.invalid/docs' })),
      install: vi.fn(async () => ({ kind: 'installed' as const, version: '1.0.0', output: 'done' })),
    }
    const h = harness({ 'subagent-oar-codex': DEFAULT_CODEX }, { runtimeService: service })
    h.prompt
      .mockResolvedValueOnce('install')
      .mockResolvedValueOnce('accept')
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce('back')
    await openOarSettings(h.ctx, 'codex', new AbortController().signal)
    expect(service.plan).toHaveBeenCalledWith('codex', {})
    expect(h.prompt.mock.calls[1]![0].question).toBe('Install Codex?')
    expect(h.prompt.mock.calls[1]![0].detail).toContain('curl -fsSL https://example.invalid/install.sh | sh')
    expect(h.prompt.mock.calls[2]![0]).toMatchObject({ presentation: 'progress', title: 'Install Codex' })
    expect(service.install).toHaveBeenCalledWith('codex', { timeoutMs: 600_000 })
    const after = h.prompt.mock.calls[3]![0]
    expect(after.summary).toContainEqual(expect.objectContaining({ label: 'Installation', value: 'Installed · 1.0.0', tone: 'success' }))
    expect(after.detail).toBe('Codex installed · 1.0.0.')
    expect(h.editor.edit).not.toHaveBeenCalled()
  })

  it('asks for a release line before installing OpenCode and reports unsupported plans', async () => {
    const service: OarRuntimeService = {
      inspect: vi.fn(async () => ({
        installation: { kind: 'not_found' as const },
        installLines: [{ line: 'v2', description: 'OpenCode 2' }],
      })),
      plan: vi.fn(async () => ({ kind: 'plan' as const, steps: ['curl https://example.invalid/v2 | sh'], source: 'https://example.invalid/v2' })),
      install: vi.fn(async () => ({ kind: 'failed' as const, exitCode: null, output: 'late failure' })),
    }
    const h = harness({ 'subagent-oar-opencode': { runtime: 'opencode', providerName: 'oar-opencode' } }, { runtimeService: service })
    h.prompt
      .mockResolvedValueOnce('install')
      .mockResolvedValueOnce('v2')
      .mockResolvedValueOnce('accept')
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce('back')
    await openOarSettings(h.ctx, 'opencode', new AbortController().signal)
    expect(h.prompt.mock.calls[1]![0].question).toBe('Choose a release line for OpenCode')
    expect(service.plan).toHaveBeenCalledWith('opencode', { line: 'v2' })
    expect(service.install).toHaveBeenCalledWith('opencode', { line: 'v2', timeoutMs: 600_000 })
    expect(h.prompt.mock.calls[4]![0].detail).toContain('Install failed (exit code ?).')

    service.plan = vi.fn(async () => ({ kind: 'unsupported' as const, reason: 'requires_gui', detail: 'Open the vendor editor to install this runtime.' }))
    service.inspect = vi.fn(async () => ({ installation: { kind: 'not_found' as const } }))
    const unsupported = harness({ 'subagent-oar-grok': { runtime: 'grok', providerName: 'oar-grok' } }, { runtimeService: service })
    unsupported.prompt.mockResolvedValueOnce('install').mockResolvedValueOnce('back')
    await openOarSettings(unsupported.ctx, 'grok', new AbortController().signal)
    expect(unsupported.prompt.mock.calls[1]![0].detail).toContain('Open the vendor editor to install this runtime.')
    expect(service.install).toHaveBeenCalledTimes(1)
  })

  it('shows installation readiness in the hub and lets the reader recheck enabled runtimes', async () => {
    const inspect = vi.fn(async (id: string): Promise<OarRuntimeInspection> => id === 'codex'
      ? { installation: { kind: 'available', via: 'executable', command: '/bin/codex', version: '1.0.0' }, auth: { kind: 'logged_in', account: 'dev@example.com' } }
      : { installation: { kind: 'not_found' } })
    const service: OarRuntimeService = {
      inspect,
      plan: vi.fn(async () => ({ kind: 'plan' as const, steps: ['curl install'], source: 'https://example.invalid' })),
      install: vi.fn(async () => ({ kind: 'installed' as const, output: '' })),
    }
    const h = harness({ 'subagent-oar-codex': DEFAULT_CODEX, 'subagent-oar-claude': DEFAULT_CLAUDE }, { runtimeService: service })
    h.prompt.mockResolvedValueOnce('recheck-installations').mockResolvedValueOnce('back')
    await openOarGroupSettings(h.ctx, new AbortController().signal)
    const first = h.prompt.mock.calls[0]![0]
    expect(first.summary).toContainEqual(expect.objectContaining({ label: 'Installation', value: '1 of 2 installed', tone: 'warning' }))
    const claude = first.options?.find(option => option.value === 'runtime:claude')
    expect(claude?.badge).toEqual({ label: 'Not installed', tone: 'error' })
    expect(claude?.preview).toContain('Not installed')
    const codex = first.options?.find(option => option.value === 'runtime:codex')
    expect(codex?.badge).toEqual({ label: 'Installed', tone: 'success' })
    expect(codex?.description).toBe('Native settings')
    expect(codex?.preview).toContain('Installed · 1.0.0')
    expect(first.options?.some(option => option.value === 'recheck-installations')).toBe(true)
    expect(inspect).toHaveBeenCalledTimes(4)
    expect(h.prompt.mock.calls[1]![0].detail).toBe('Installation status refreshed.')
  })
})
