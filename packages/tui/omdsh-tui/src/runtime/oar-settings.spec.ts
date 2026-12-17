import { describe, expect, it, vi } from 'vitest'
import type { Context } from '@deepseek-ai/cordis'
import type { TuiPrompt } from '../definition.ts'
import { OAR_RUNTIMES, oarSettingsEntries, openOarSettings } from './oar-settings.ts'

function harness(initial: Record<string, Record<string, unknown>>, options: {
  disabled?: ReadonlySet<string>
  writable?: boolean
  inherited?: Record<string, Record<string, unknown>>
} = {}) {
  const state = Object.fromEntries(Object.entries(initial).map(([key, value]) => [key, structuredClone(value)])) as Record<string, Record<string, unknown>>
  const editor = {
    entries: () => Object.entries(state).map(([id, config]) => ({
      ...(options.disabled?.has(id) === true ? {} : { fiber: {} }),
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
    get: (name: string) => name === 'configEditor' ? editor : name === 'settings' ? { writable: options.writable ?? true } : undefined,
    tui: { prefs: () => ({ uiLanguage: 'en' }), prompt, notice },
  } as unknown as Context
  return { ctx, editor, state, prompt, notice }
}

const DEFAULT_CODEX = { runtime: 'codex', providerName: 'oar-codex', launchArgs: ['-c', 'sandbox_mode="workspace-write"'] }
const DEFAULT_CLAUDE = { runtime: 'claude', providerName: 'oar-claude', launchArgs: ['--permission-mode', 'dontAsk', '--permission-prompts', 'none'] }

describe('OAR provider settings', () => {
  it('registers all seven built-in OAR runtimes with distinct providers', () => {
    expect(OAR_RUNTIMES.map(runtime => runtime.id)).toEqual(['codex', 'claude', 'antigravity', 'grok', 'kimi', 'opencode', 'pi'])
    expect(new Set(OAR_RUNTIMES.map(runtime => runtime.providerName)).size).toBe(7)
    expect(OAR_RUNTIMES.find(runtime => runtime.id === 'pi')).toMatchObject({ supportsLaunchArgs: false, bundled: true })
  })

  it('lists Codex and Claude OAR entries with their current model summary', () => {
    const h = harness({
      'subagent-oar-codex': { ...DEFAULT_CODEX, model: 'gpt-5-codex' },
      'subagent-oar-claude': DEFAULT_CLAUDE,
    })
    expect(oarSettingsEntries(h.ctx)).toEqual([
      expect.objectContaining({ id: 'oar:codex', label: 'Codex (OAR)', section: 'integrations', subgroup: 'Agents', summary: 'gpt-5-codex' }),
      expect.objectContaining({ id: 'oar:claude', label: 'Claude Code (OAR)', section: 'integrations', subgroup: 'Agents', summary: 'Native settings' }),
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
    expect(request.options?.filter(option => option.group === 'Configuration').map(option => option.value)).toEqual(['model', 'effort', 'timeout', 'launchArgs', 'env'])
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

  it('reports disabled and read-only OAR entries without allowing writes', async () => {
    const disabled = harness({ 'subagent-oar-codex': DEFAULT_CODEX }, { disabled: new Set(['subagent-oar-codex']) })
    expect(oarSettingsEntries(disabled.ctx)).toEqual([expect.objectContaining({ id: 'oar:codex', summary: 'Disabled', behavior: 'Profile · Disabled' })])
    await openOarSettings(disabled.ctx, 'codex', new AbortController().signal)
    const disabledPrompt = disabled.prompt.mock.calls[0]![0]
    expect(disabledPrompt.summary).toContainEqual(expect.objectContaining({ label: 'Status', value: 'Disabled' }))
    expect(disabledPrompt.options?.filter(option => option.value !== 'back').every(option => option.disabled === true)).toBe(true)
    expect(disabledPrompt.detail).toContain('disabled in Optional features')

    const readOnly = harness({ 'subagent-oar-codex': DEFAULT_CODEX }, { writable: false })
    expect(oarSettingsEntries(readOnly.ctx)).toEqual([expect.objectContaining({ summary: 'Native settings', behavior: 'Profile · Read only' })])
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
    const allStates = Object.fromEntries(OAR_RUNTIMES.map(runtime => [runtime.entryId, { runtime: runtime.runtime, providerName: runtime.providerName }]))
    const h = harness(allStates)
    expect(oarSettingsEntries(h.ctx).map(entry => entry.id)).toEqual(OAR_RUNTIMES.map(runtime => `oar:${runtime.id}`))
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

  it('reports a config editor failure without leaving the picker', async () => {
    const h = harness({ 'subagent-oar-codex': DEFAULT_CODEX })
    h.editor.edit.mockRejectedValueOnce(new Error('Config validation failed'))
    h.prompt.mockResolvedValueOnce('model').mockResolvedValueOnce('bad-model').mockResolvedValueOnce('back')
    await openOarSettings(h.ctx, 'codex', new AbortController().signal)
    expect(h.prompt.mock.calls[2]![0].detail).toContain('Config validation failed')
  })
})
