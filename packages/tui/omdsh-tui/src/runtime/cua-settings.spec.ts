import { describe, expect, it, vi } from 'vitest'
import type { Context } from '@deepseek-ai/cordis'
import type { CuaAccess } from '@deepseek-ai/dsh-cua'
import type {
  CuaApplicationId,
  CuaApplicationState,
  CuaSystemPermissionState,
} from '@deepseek-ai/dsh-cua/types'
import type { SettingsDescriptor } from '@deepseek-ai/dsh-settings'
import z from '@deepseek-ai/schemastery'
import type { TuiPrompt } from '../definition.ts'
import { CUA_SETTINGS_ID, cuaSettingsEntry, openCuaSettings } from './cua-settings.ts'
import { editSettingsEntry, pluginSettingsEntries } from './plugin-settings.ts'

const cuaSchema = z.object({
  enabled: z.boolean().default(false),
  blockSystemInput: z.boolean().default(false),
  blockPreview: z.boolean().default(false),
  blockAnimations: z.boolean().default(false),
})

interface HarnessOptions {
  mounted?: boolean
  writable?: boolean
  enabled?: boolean
  blockSystemInput?: boolean
  uiLanguage?: 'en' | 'zh-CN'
  access?: Partial<CuaAccess>
  answers?: readonly (string | null)[]
}

function makeHarness(options: HarnessOptions = {}) {
  let revision = 1
  const state = {
    enabled: options.enabled ?? false,
    ...(options.blockSystemInput === undefined ? {} : { blockSystemInput: options.blockSystemInput }),
    blockPreview: false,
    blockAnimations: false,
  }
  const prompts: TuiPrompt[] = []
  const queue = [...(options.answers ?? [])]
  const mutations: Array<{ ns: string; ops: readonly unknown[]; revision: number }> = []
  const loaderAwait = vi.fn(async () => {})

  const section = (): SettingsDescriptor => ({
    ns: 'ui-cua',
    revision,
    schema: cuaSchema.toJSON() as unknown as SettingsDescriptor['schema'],
    value: { ...state },
    base: { enabled: false, blockSystemInput: false, blockPreview: false, blockAnimations: false },
    user: {},
  })

  const access = options.access as CuaAccess | undefined
  const ctx = {
    settings: {
      writable: options.writable ?? true,
      describe: () => (options.mounted === false ? [] : [section()]),
      mutate: vi.fn(async (ns: string, ops: readonly { op: string; path: readonly string[]; value?: unknown }[], rev: number) => {
        mutations.push({ ns, ops, revision: rev })
        for (const op of ops) {
          if (op.op === 'set' && op.path[0] === 'enabled' && typeof op.value === 'boolean') state.enabled = op.value
          if (op.op === 'set' && op.path[0] === 'blockSystemInput' && typeof op.value === 'boolean') state.blockSystemInput = op.value
        }
        revision += 1
      }),
    },
    tui: {
      prefs: () => ({ uiLanguage: options.uiLanguage ?? 'en' }),
      prompt: vi.fn(async (request: TuiPrompt) => {
        prompts.push(request)
        return queue.length > 0 ? queue.shift()! : null
      }),
      notice: vi.fn(),
    },
    get: (name: string) => {
      if (name === 'cuaAccess') return access
      if (name === 'loader') return { await: loaderAwait }
      return undefined
    },
  } as unknown as Context

  return { ctx, state, prompts, mutations, loaderAwait }
}

describe('Computer use settings', () => {
  it('hides the entry when ui-cua is not mounted and claims all ui-cua fields when mounted', () => {
    const absent = makeHarness({ mounted: false })
    expect(cuaSettingsEntry(absent.ctx)).toEqual([])

    const disabled = makeHarness({ enabled: false })
    const entries = pluginSettingsEntries(disabled.ctx)
    expect(entries.find(entry => entry.id === CUA_SETTINGS_ID)).toMatchObject({
      label: 'Computer use',
      section: 'tools',
      summary: 'Disabled',
    })
    // Desktop-only preview/animation fields must not spill into Advanced.
    expect(entries.some(entry => entry.id === 'advanced:ui-cua')).toBe(false)

    const allowed = makeHarness({ enabled: true, blockSystemInput: false })
    expect(cuaSettingsEntry(allowed.ctx)[0]?.summary).toBe('Enabled · system input allowed')

    // Upstream 0.4.0-alpha.1 defaults blockSystemInput to false when omitted.
    const defaultAllowed = makeHarness({ enabled: true })
    expect(cuaSettingsEntry(defaultAllowed.ctx)[0]?.summary).toBe('Enabled · system input allowed')

    const explicitlyBlocked = makeHarness({ enabled: true, blockSystemInput: true })
    expect(cuaSettingsEntry(explicitlyBlocked.ctx)[0]?.summary).toBe('Enabled')
  })

  it('toggles ui-cua.enabled live and routes through editSettingsEntry', async () => {
    const harness = makeHarness({ enabled: false, answers: ['toggle-enabled', 'back'] })
    await editSettingsEntry(harness.ctx, CUA_SETTINGS_ID, new AbortController().signal)
    expect(harness.mutations).toHaveLength(1)
    expect(harness.mutations[0]).toMatchObject({
      ns: 'ui-cua',
      revision: 1,
      ops: [{ op: 'set', path: ['enabled'], value: true }],
    })
    expect(harness.loaderAwait).toHaveBeenCalledTimes(1)
    expect(harness.prompts[1]?.summary).toContainEqual(expect.objectContaining({ label: 'Status', value: 'Enabled', tone: 'success' }))
    expect(harness.prompts[1]?.detail).toContain('Computer use enabled.')
  })

  it('displays macOS system permissions, requests/opens them, and toggles system input via cuaAccess', async () => {
    let blocked = true
    const status: CuaSystemPermissionState = {
      platform: 'darwin',
      accessibility: false,
      screenRecording: true,
      helper: { pid: 1234, name: 'DSH Computer Use' },
      parent: { pid: 1000, name: 'node' },
      launchApplication: { name: 'DSH Computer Use.app', path: '/Applications/DSH Computer Use.app' },
    }
    const setSystemInputBlocked = vi.fn(async (next: boolean) => { blocked = next })
    const requestPermission = vi.fn(async () => status)
    const openSettings = vi.fn(async () => {})
    const harness = makeHarness({
      enabled: true,
      uiLanguage: 'zh-CN',
      access: {
        systemInputConfiguration: () => ({ blocked, writable: true }),
        setSystemInputBlocked,
        systemStatus: vi.fn(async () => status),
        applications: vi.fn(async () => ({ allowedApps: [], blockedApps: [], persistentAvailable: true })),
        requestPermission,
        openSettings,
      },
      answers: ['toggle-system-input', 'req:accessibility', 'open:screenRecording', 'back'],
    })

    await openCuaSettings(harness.ctx, new AbortController().signal)
    expect(setSystemInputBlocked).toHaveBeenCalledWith(false)
    expect(requestPermission).toHaveBeenCalledWith('accessibility', 'zh-CN')
    expect(openSettings).toHaveBeenCalledWith('screenRecording', 'zh-CN')
    expect(harness.prompts[0]?.summary).toContainEqual(expect.objectContaining({ label: '助手应用', value: 'DSH Computer Use.app' }))
    expect(harness.prompts[0]?.options?.some(opt => opt.value === 'req:accessibility')).toBe(true)
    expect(harness.prompts[0]?.options?.some(opt => opt.value === 'req:screenRecording')).toBe(false)
  })

  it('displays Windows desktop status without macOS-only permission controls and respects provider-locked system input', async () => {
    const status: CuaSystemPermissionState = {
      platform: 'windows',
      sessionLocked: false,
      captureAvailable: true,
      elevated: false,
      helper: { name: 'CuaWindows.exe' },
    }
    const harness = makeHarness({
      enabled: true,
      access: {
        systemInputConfiguration: () => ({ blocked: true, writable: false }),
        systemStatus: vi.fn(async () => status),
        applications: vi.fn(async () => ({ allowedApps: [], blockedApps: [], persistentAvailable: true })),
      },
      answers: ['back'],
    })

    await openCuaSettings(harness.ctx, new AbortController().signal)
    const prompt = harness.prompts[0]!
    expect(prompt.summary).toContainEqual(expect.objectContaining({ label: 'Desktop session', value: 'Unlocked', tone: 'success' }))
    expect(prompt.summary).toContainEqual(expect.objectContaining({ label: 'Window capture', value: 'Available', tone: 'success' }))
    expect(prompt.summary).toContainEqual(expect.objectContaining({ label: 'System mouse and keyboard', value: expect.stringContaining('Overridden by native provider config') }))
    expect(prompt.options?.find(opt => opt.value === 'toggle-system-input')?.disabled).toBe(true)
    expect(prompt.options?.some(opt => opt.value?.startsWith('req:'))).toBe(false)
  })

  it('lists saved application decisions and revokes allowed or retries blocked entries after confirmation', async () => {
    const allowedId = 'app-safari' as CuaApplicationId
    const blockedId = 'app-notes' as CuaApplicationId
    const state: CuaApplicationState = {
      allowedApps: [{ id: allowedId, name: 'Safari', executablePath: '/Applications/Safari.app' }],
      blockedApps: [{ id: blockedId, name: 'Notes' }],
      persistentAvailable: true,
    }
    const revoke = vi.fn(async () => { state.allowedApps = [] })
    const retryApproval = vi.fn(async () => { state.blockedApps = [] })
    const harness = makeHarness({
      enabled: true,
      access: {
        systemInputConfiguration: () => ({ blocked: true, writable: true }),
        systemStatus: vi.fn(async () => { throw new Error('helper offline') }),
        applications: vi.fn(async () => ({ ...state })),
        revoke,
        retryApproval,
      },
      answers: ['apps', 'app:0', 'accept', 'app:0', 'accept', 'back', 'back'],
    })

    await openCuaSettings(harness.ctx, new AbortController().signal)
    expect(harness.prompts[0]?.detail).toContain('helper offline')
    expect(revoke).toHaveBeenCalledWith(allowedId)
    expect(retryApproval).toHaveBeenCalledWith(blockedId)
  })

  it('summarizes status, groups actions, and avoids defaulting to Disable when enabled', async () => {
    const status: CuaSystemPermissionState = {
      platform: 'darwin',
      accessibility: true,
      screenRecording: true,
      helper: { pid: 1, name: 'DSH Computer Use' },
      parent: { pid: 2, name: 'node' },
    }
    const harness = makeHarness({
      enabled: true,
      access: {
        systemInputConfiguration: () => ({ blocked: true, writable: true }),
        systemStatus: vi.fn(async () => status),
        applications: vi.fn(async () => ({ allowedApps: [], blockedApps: [], persistentAvailable: true })),
      },
      answers: [null],
    })
    await openCuaSettings(harness.ctx, new AbortController().signal)
    const prompt = harness.prompts[0]!
    expect(prompt.question).toBe('')
    expect(prompt.initialValue).toBe('toggle-system-input')
    expect(prompt.summary).toContainEqual(expect.objectContaining({ label: 'Status', value: 'Enabled', tone: 'success' }))
    const disable = prompt.options?.find(option => option.value === 'toggle-enabled')
    expect(disable).toMatchObject({ group: 'Enable / disable', tone: 'danger', submitLabel: 'Disable', badge: { label: 'Unload tools', tone: 'error' } })
    expect(prompt.options?.[0]).toMatchObject({ group: 'System permissions' })
    expect(prompt.options?.at(-1)).toMatchObject({ label: 'Back', tone: 'muted' })
    expect(prompt.options?.every(option => option.description === undefined)).toBe(true)
  })

  it('automatically enters macOS permission setup right after enabling when permissions are missing', async () => {
    let status: CuaSystemPermissionState = {
      platform: 'darwin',
      accessibility: false,
      screenRecording: false,
      helper: { pid: 1234, name: 'DSH Computer Use' },
      parent: { pid: 1000, name: 'launchd' },
      launchApplication: { name: 'DSH Computer Use.app', path: '/Applications/DSH Computer Use.app' },
    }
    const requestPermission = vi.fn(async (permission: 'accessibility' | 'screenRecording') => {
      if (permission === 'accessibility') status = { ...status, accessibility: true }
      else status = { ...status, screenRecording: true }
      return status
    })
    const harness = makeHarness({
      enabled: false,
      access: {
        systemInputConfiguration: () => ({ blocked: true, writable: true }),
        systemStatus: vi.fn(async () => status),
        applications: vi.fn(async () => ({ allowedApps: [], blockedApps: [], persistentAvailable: true })),
        requestPermission,
      },
      answers: ['toggle-enabled', 'req:accessibility', 'req:screenRecording', 'back'],
    })

    await openCuaSettings(harness.ctx, new AbortController().signal)
    expect(harness.prompts[1]?.title).toBe('Set up Computer use')
    expect(harness.prompts[1]?.options?.[0]?.value).toBe('req:accessibility')
    expect(harness.prompts[1]?.detail).toContain('Quit & Reopen')
    expect(harness.prompts[2]?.title).toBe('Set up Computer use')
    expect(harness.prompts[2]?.options?.[0]?.value).toBe('req:screenRecording')
    expect(requestPermission).toHaveBeenNthCalledWith(1, 'accessibility', 'en-US')
    expect(requestPermission).toHaveBeenNthCalledWith(2, 'screenRecording', 'en-US')
    expect(harness.prompts[3]?.title).toBe('Computer use')
    expect(harness.prompts[3]?.detail).toContain('Computer use enabled. macOS permissions are ready.')
  })

  it('focuses the first missing macOS permission when dismissing setup guidance with Later', async () => {
    const status: CuaSystemPermissionState = {
      platform: 'darwin',
      accessibility: true,
      screenRecording: false,
      helper: { pid: 1234, name: 'DSH Computer Use' },
      parent: { pid: 1000, name: 'launchd' },
    }
    const harness = makeHarness({
      enabled: false,
      access: {
        systemInputConfiguration: () => ({ blocked: true, writable: true }),
        systemStatus: vi.fn(async () => status),
        applications: vi.fn(async () => ({ allowedApps: [], blockedApps: [], persistentAvailable: true })),
      },
      answers: ['toggle-enabled', 'later', 'back'],
    })

    await openCuaSettings(harness.ctx, new AbortController().signal)
    expect(harness.prompts[1]?.title).toBe('Set up Computer use')
    expect(harness.prompts[1]?.options?.[0]?.value).toBe('req:screenRecording')
    expect(harness.prompts[2]?.title).toBe('Computer use')
    expect(harness.prompts[2]?.initialValue).toBe('req:screenRecording')
    expect(harness.prompts[2]?.detail).toContain('Quit & Reopen')
  })

  it('shows Windows desktop guidance or status-check error right after enabling', async () => {
    const locked = makeHarness({
      enabled: false,
      access: {
        systemInputConfiguration: () => ({ blocked: true, writable: true }),
        systemStatus: vi.fn(async () => ({
          platform: 'windows' as const,
          sessionLocked: true,
          captureAvailable: false,
          elevated: false,
          helper: { name: 'CuaWindows.exe' },
        })),
        applications: vi.fn(async () => ({ allowedApps: [], blockedApps: [], persistentAvailable: true })),
      },
      answers: ['toggle-enabled', 'done', 'back'],
    })
    await openCuaSettings(locked.ctx, new AbortController().signal)
    expect(locked.prompts[1]?.title).toBe('Set up Computer use')
    expect(locked.prompts[1]?.detail).toContain('Unlock the Windows desktop session')

    const failed = makeHarness({
      enabled: false,
      access: {
        systemInputConfiguration: () => ({ blocked: true, writable: true }),
        systemStatus: vi.fn(async () => { throw new Error('helper unavailable') }),
        applications: vi.fn(async () => ({ allowedApps: [], blockedApps: [], persistentAvailable: true })),
      },
      answers: ['toggle-enabled', 'back'],
    })
    await openCuaSettings(failed.ctx, new AbortController().signal)
    expect(failed.prompts[1]?.title).toBe('Computer use')
    expect(failed.prompts[1]?.detail).toContain('helper unavailable')
  })
})
