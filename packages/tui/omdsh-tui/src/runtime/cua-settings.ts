/** Dedicated Computer Use settings and OS/application permission controls over Harness `ui-cua` and `ctx.cuaAccess`. */
import type { Context } from '@deepseek-ai/cordis'
import type { CuaAccess } from '@deepseek-ai/dsh-cua'
import type {
  CuaApplicationState,
  CuaSystemPermission,
  CuaSystemPermissionState,
} from '@deepseek-ai/dsh-cua/types'
import type { SettingsDescriptor } from '@deepseek-ai/dsh-settings'
import type { PluginSettingsEntry } from '../views/settings-list.ts'
import { choosePrompt, confirmPrompt, type PromptChoice } from '../prompt-intents.ts'
import { resolveUiLanguage, uiText } from '../locale/index.ts'

export const CUA_SETTINGS_ID = 'cua:settings'
export const CUA_SETTINGS_NS = 'ui-cua'

/** Claim all `ui-cua` profile fields so TUI hides Desktop-only preview/animation toggles from Advanced. */
export const CUA_SETTINGS_FIELDS: Record<string, readonly string[]> = {
  [CUA_SETTINGS_NS]: ['enabled', 'blockSystemInput', 'blockPreview', 'blockAnimations'],
}

const object = (value: unknown): Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value) ? value as Record<string, unknown> : {}
const describe = (ctx: Context): SettingsDescriptor | undefined =>
  ctx.settings.describe({ redactSecrets: true }).find(section => section.ns === CUA_SETTINGS_NS)
const errorText = (error: unknown): string => error instanceof Error ? error.message : String(error)
const t = (ctx: Context, source: string, values?: Record<string, string | number>): string =>
  uiText(resolveUiLanguage(ctx.tui.prefs().uiLanguage), source, values)

function readEnabled(section: SettingsDescriptor): boolean {
  return object(section.value).enabled === true
}

function readSystemInputPolicy(section: SettingsDescriptor, access: CuaAccess | undefined): {
  blocked: boolean
  writable: boolean
  overriddenByProvider: boolean
} {
  const fromProfile = object(section.value).blockSystemInput !== false
  if (access === undefined) {
    return { blocked: fromProfile, writable: true, overriddenByProvider: false }
  }
  const live = access.systemInputConfiguration()
  return {
    blocked: live.blocked ?? fromProfile,
    writable: live.writable,
    overriddenByProvider: !live.writable,
  }
}

export function cuaSettingsEntry(ctx: Context): PluginSettingsEntry[] {
  const section = describe(ctx)
  if (section === undefined) return []
  const enabled = readEnabled(section)
  const access = ctx.get('cuaAccess')
  const input = readSystemInputPolicy(section, access)
  const summary = !enabled
    ? 'Disabled'
    : input.blocked
      ? 'Enabled'
      : 'Enabled · system input allowed'
  return [{
    id: CUA_SETTINGS_ID,
    label: 'Computer use',
    section: 'tools',
    fields: [],
    behavior: ctx.settings.writable ? 'Profile · Saves immediately · Applies now' : 'Profile · Read only',
    summary,
    keywords: ['computer use', 'cua', 'desktop', 'accessibility', 'screen recording', 'system input'],
    description: 'Observe and operate local desktop applications on macOS and Windows. Manage enablement, system mouse/keyboard access, OS permissions, and saved app grants.',
  }]
}

function formatSystemStatus(ctx: Context, status: CuaSystemPermissionState): string[] {
  if (status.platform === 'darwin') {
    const helper = status.launchApplication?.name ?? status.helper.name
    return [
      `${t(ctx, 'Accessibility')}: ${t(ctx, status.accessibility ? 'Allowed' : 'Not granted')}`,
      `${t(ctx, 'Screen Recording')}: ${t(ctx, status.screenRecording ? 'Allowed' : 'Not granted')}`,
      ...(helper === undefined || helper === '' ? [] : [`${t(ctx, 'Helper application')}: ${helper}`]),
    ]
  }
  const sessionState = status.sessionLocked === true
    ? 'Locked'
    : status.sessionLocked === false
      ? 'Unlocked'
      : 'Unknown'
  return [
    `${t(ctx, 'Desktop session')}: ${t(ctx, sessionState)}`,
    `${t(ctx, 'Window capture')}: ${t(ctx, status.captureAvailable ? 'Available' : 'Unavailable')}`,
    `${t(ctx, 'Privilege')}: ${t(ctx, status.elevated ? 'Elevated' : 'Standard')}`,
  ]
}

async function manageSavedApplications(ctx: Context, access: CuaAccess, signal: AbortSignal): Promise<string> {
  let outcome = ''
  while (!signal.aborted) {
    let state: CuaApplicationState
    try {
      state = await access.applications()
    } catch (error) {
      return `${t(ctx, 'Could not load saved application permissions')}: ${errorText(error)}`
    }
    if (signal.aborted) return outcome

    const entries = [
      ...state.allowedApps.map(app => ({ kind: 'allowed' as const, app })),
      ...state.blockedApps.map(app => ({ kind: 'blocked' as const, app })),
    ]
    const options: PromptChoice[] = [
      ...entries.map((item, index) => ({
        label: item.app.name,
        value: `app:${index}`,
        description: [
          t(ctx, item.kind === 'allowed' ? 'Always allow' : 'Always deny'),
          item.app.executablePath,
        ].filter(Boolean).join(' · '),
      })),
      { label: t(ctx, 'Back'), value: 'back' },
    ]

    const choice = await ctx.tui.prompt(choosePrompt({
      title: t(ctx, 'Saved application permissions'),
      question: entries.length === 0
        ? t(ctx, 'No saved application decisions yet')
        : t(ctx, 'Select an application to ask again on future requests'),
      detail: [
        outcome,
        entries.length === 0
          ? t(ctx, 'When Computer use asks to access an app and you save that choice, it appears here.')
          : t(ctx, 'Choosing Ask again clears the saved decision without interrupting active sessions.'),
      ].filter(Boolean).join('\n\n'),
      options,
      filterable: entries.length > 5,
      signal,
    }))
    if (choice === null || choice === 'back' || signal.aborted) return outcome
    const index = choice.startsWith('app:') ? Number(choice.slice(4)) : -1
    const picked = entries[index]
    if (picked === undefined) continue

    const confirmed = await confirmPrompt(request => ctx.tui.prompt(request), {
      title: t(ctx, 'Ask again'),
      question: t(ctx, 'Clear saved decision for {name}?', { name: picked.app.name }),
      detail: picked.kind === 'allowed'
        ? t(ctx, 'Future sessions will prompt before accessing this application. Active sessions keep their existing handle.')
        : t(ctx, 'Clears the saved denial so future requests prompt again without granting access.'),
      acceptLabel: t(ctx, 'Ask again'),
      cancelLabel: t(ctx, 'Cancel'),
      signal,
    })
    if (!confirmed || signal.aborted) continue

    try {
      if (picked.kind === 'allowed') await access.revoke(picked.app.id)
      else await access.retryApproval(picked.app.id)
      outcome = t(ctx, 'Cleared saved decision for {name}.', { name: picked.app.name })
    } catch (error) {
      outcome = `${t(ctx, 'Could not update saved application permissions')}: ${errorText(error)}`
    }
  }
  return outcome
}

function screenRecordingRestartTip(ctx: Context): string {
  return t(ctx, 'Tip: after enabling Screen Recording in System Settings, choose "Quit & Reopen" (or disable and re-enable Computer use) so the helper refreshes its grant.')
}

async function runSetupGuidance(
  ctx: Context,
  access: CuaAccess,
  nativeLocale: () => string,
  signal: AbortSignal,
): Promise<{ outcome: string; nextSelected?: string }> {
  let note = ''
  while (!signal.aborted) {
    let status: CuaSystemPermissionState
    try {
      status = await access.systemStatus()
    } catch (error) {
      return {
        outcome: t(ctx, 'Computer use enabled, but system permissions could not be checked yet: {error}', {
          error: errorText(error),
        }),
      }
    }
    if (signal.aborted) return { outcome: '' }

    if (status.platform === 'darwin') {
      if (status.accessibility && status.screenRecording) {
        return { outcome: t(ctx, 'Computer use enabled. macOS permissions are ready.') }
      }
      const detailLines = [
        ...(note === '' ? [] : [note, '']),
        ...formatSystemStatus(ctx, status),
        ...(!status.screenRecording ? ['', screenRecordingRestartTip(ctx)] : []),
      ]
      const options: PromptChoice[] = []
      if (!status.accessibility) {
        options.push({
          label: t(ctx, 'Grant Accessibility permission now'),
          value: 'req:accessibility',
          description: t(ctx, 'Open macOS guidance to grant Accessibility access to the helper app.'),
        })
      }
      if (!status.screenRecording) {
        options.push({
          label: t(ctx, 'Grant Screen Recording permission now'),
          value: 'req:screenRecording',
          description: t(ctx, 'Open macOS guidance to grant Screen Recording access for window screenshots.'),
        })
      }
      options.push(
        { label: t(ctx, 'Refresh status'), value: 'refresh', description: t(ctx, 'Re-check OS permissions and saved app decisions.') },
        { label: t(ctx, 'Later'), value: 'later' },
      )
      const choice = await ctx.tui.prompt(choosePrompt({
        title: t(ctx, 'Set up Computer use'),
        question: t(ctx, 'macOS permissions are required before Computer use can inspect or capture apps'),
        detail: detailLines.join('\n'),
        options,
        signal,
      }))
      if (choice === null || choice === 'later' || signal.aborted) {
        return {
          outcome: t(ctx, 'Computer use enabled.'),
          nextSelected: !status.accessibility ? 'req:accessibility' : 'req:screenRecording',
        }
      }
      note = ''
      if (choice === 'req:accessibility' || choice === 'req:screenRecording') {
        const permission: CuaSystemPermission = choice === 'req:accessibility' ? 'accessibility' : 'screenRecording'
        try {
          await access.requestPermission(permission, nativeLocale())
          note = t(ctx, 'Requested {permission} permission. Complete approval in System Settings, then refresh.', {
            permission: t(ctx, permission === 'accessibility' ? 'Accessibility' : 'Screen Recording'),
          })
        } catch (error) {
          note = errorText(error)
        }
      }
      continue
    }

    if (status.sessionLocked === false && status.captureAvailable) {
      return { outcome: t(ctx, 'Computer use enabled.') }
    }
    const reason = status.sessionLocked === true
      ? t(ctx, 'Unlock the Windows desktop session before asking the model to operate applications.')
      : status.sessionLocked === null
        ? t(ctx, 'Could not determine whether the Windows desktop session is locked.')
        : t(ctx, 'Windows window capture is currently unavailable in this session.')
    const choice = await ctx.tui.prompt(choosePrompt({
      title: t(ctx, 'Set up Computer use'),
      question: t(ctx, 'Windows desktop attention required'),
      detail: [reason, '', ...formatSystemStatus(ctx, status)].join('\n'),
      options: [
        { label: t(ctx, 'Refresh status'), value: 'refresh', description: t(ctx, 'Re-check OS permissions and saved app decisions.') },
        { label: t(ctx, 'Continue'), value: 'done' },
      ],
      signal,
    }))
    if (choice !== 'refresh' || signal.aborted) {
      return { outcome: t(ctx, 'Computer use enabled.') }
    }
  }
  return { outcome: '' }
}

async function waitForLoader(ctx: Context): Promise<void> {
  const loader = ctx.get('loader') as { await?: () => Promise<void> } | undefined
  if (typeof loader?.await === 'function') await loader.await()
}

export async function openCuaSettings(ctx: Context, signal: AbortSignal): Promise<void> {
  let selected: string | undefined
  let outcome = ''
  const nativeLocale = (): string => (resolveUiLanguage(ctx.tui.prefs().uiLanguage) === 'zh-CN' ? 'zh-CN' : 'en-US')

  while (!signal.aborted) {
    const section = describe(ctx)
    if (section === undefined) return
    const enabled = readEnabled(section)
    const access = ctx.get('cuaAccess')
    const input = readSystemInputPolicy(section, access)
    const canWriteProfile = ctx.settings.writable
    const canEditInput = canWriteProfile && input.writable

    let status: CuaSystemPermissionState | undefined
    let statusError = ''
    let apps: CuaApplicationState | undefined
    let appsError = ''
    if (enabled && access !== undefined) {
      const [statusResult, appsResult] = await Promise.allSettled([
        access.systemStatus(),
        access.applications(),
      ])
      if (signal.aborted) return
      if (statusResult.status === 'fulfilled') status = statusResult.value
      else statusError = errorText(statusResult.reason)
      if (appsResult.status === 'fulfilled') apps = appsResult.value
      else appsError = errorText(appsResult.reason)
    }

    const detailLines: string[] = []
    if (outcome !== '') detailLines.push(outcome, '')
    detailLines.push(`${t(ctx, 'Status')}: ${t(ctx, enabled ? 'Enabled' : 'Disabled')}`)
    detailLines.push(
      `${t(ctx, 'System mouse and keyboard')}: ${t(ctx, input.blocked ? 'Blocked (default)' : 'Allowed')}`
      + (input.overriddenByProvider ? ` · ${t(ctx, 'Overridden by native provider config')}` : ''),
    )
    if (enabled && access === undefined) {
      detailLines.push(t(ctx, 'Native Computer use provider is not active on this host.'))
    }
    if (status !== undefined) {
      detailLines.push(...formatSystemStatus(ctx, status))
      if (status.platform === 'darwin' && !status.screenRecording) {
        detailLines.push(screenRecordingRestartTip(ctx))
      }
    }
    if (statusError !== '') detailLines.push(`${t(ctx, 'System permissions')}: ${statusError}`)
    if (apps !== undefined) {
      const total = apps.allowedApps.length + apps.blockedApps.length
      detailLines.push(
        total === 0
          ? `${t(ctx, 'Saved application permissions')}: ${t(ctx, 'None')}`
          : `${t(ctx, 'Saved application permissions')}: ${t(ctx, '{allowed} allowed · {blocked} blocked', { allowed: apps.allowedApps.length, blocked: apps.blockedApps.length })}`,
      )
    } else if (appsError !== '') {
      detailLines.push(`${t(ctx, 'Saved application permissions')}: ${appsError}`)
    }

    const options: (PromptChoice & { disabled?: boolean })[] = [
      {
        label: t(ctx, enabled ? 'Disable Computer use' : 'Enable Computer use'),
        value: 'toggle-enabled',
        description: t(ctx, enabled
          ? 'Unload the native provider and withdraw Computer use tools. Saved app grants stay intact.'
          : 'Load the native macOS/Windows provider now without restarting.'),
        ...(canWriteProfile ? {} : { disabled: true }),
      },
      {
        label: t(ctx, input.blocked ? 'Allow system mouse and keyboard' : 'Block system mouse and keyboard'),
        value: 'toggle-system-input',
        description: input.overriddenByProvider
          ? t(ctx, 'Controlled by explicit blockSystemInput on the native provider entry.')
          : t(ctx, 'Off by default. Lets the model request explicit system pointer/keyboard input when background automation is insufficient.'),
        ...(canEditInput ? {} : { disabled: true }),
      },
    ]

    if (enabled && access !== undefined && status?.platform === 'darwin') {
      if (!status.accessibility) {
        options.push({
          label: t(ctx, 'Request Accessibility permission'),
          value: 'req:accessibility',
          description: t(ctx, 'Open macOS guidance to grant Accessibility access to the helper app.'),
        })
      }
      options.push({
        label: t(ctx, 'Open Accessibility settings'),
        value: 'open:accessibility',
        description: t(ctx, 'Open System Settings → Privacy & Security → Accessibility.'),
      })
      if (!status.screenRecording) {
        options.push({
          label: t(ctx, 'Request Screen Recording permission'),
          value: 'req:screenRecording',
          description: t(ctx, 'Open macOS guidance to grant Screen Recording access for window screenshots.'),
        })
      }
      options.push({
        label: t(ctx, 'Open Screen Recording settings'),
        value: 'open:screenRecording',
        description: t(ctx, 'Open System Settings → Privacy & Security → Screen Recording.'),
      })
    }

    if (enabled && access !== undefined) {
      const savedDesc = apps === undefined
        ? t(ctx, 'Inspect or clear saved application grants and denials.')
        : apps.allowedApps.length + apps.blockedApps.length === 0
          ? t(ctx, 'None')
          : t(ctx, '{allowed} allowed · {blocked} blocked', { allowed: apps.allowedApps.length, blocked: apps.blockedApps.length })
      options.push(
        { label: t(ctx, 'Saved application permissions'), value: 'apps', description: savedDesc },
        { label: t(ctx, 'Refresh status'), value: 'refresh', description: t(ctx, 'Re-check OS permissions and saved app decisions.') },
      )
    }

    options.push({ label: t(ctx, 'Back'), value: 'back' })

    const choice = await ctx.tui.prompt({
      ...choosePrompt({
        title: t(ctx, 'Computer use'),
        question: t(ctx, enabled ? 'Enabled' : 'Disabled'),
        detail: detailLines.join('\n'),
        options,
        ...(selected === undefined ? {} : { initialValue: selected }),
        signal,
      }),
    })
    if (choice === null || choice === 'back' || signal.aborted) return
    selected = choice
    outcome = ''

    try {
      if (choice === 'toggle-enabled' && canWriteProfile) {
        const next = !enabled
        await ctx.settings.mutate(CUA_SETTINGS_NS, [{ op: 'set', path: ['enabled'], value: next }], section.revision)
        await waitForLoader(ctx)
        if (next) {
          const liveAccess = ctx.get('cuaAccess')
          if (liveAccess !== undefined) {
            const guided = await runSetupGuidance(ctx, liveAccess, nativeLocale, signal)
            outcome = guided.outcome
            if (guided.nextSelected !== undefined) selected = guided.nextSelected
          } else {
            outcome = t(ctx, 'Computer use enabled.')
          }
        } else {
          outcome = t(ctx, 'Computer use disabled.')
        }
      } else if (choice === 'toggle-system-input' && canEditInput) {
        const nextBlocked = !input.blocked
        if (access !== undefined) {
          await access.setSystemInputBlocked(nextBlocked)
        } else {
          await ctx.settings.mutate(CUA_SETTINGS_NS, [{ op: 'set', path: ['blockSystemInput'], value: nextBlocked }], section.revision)
        }
        outcome = t(ctx, nextBlocked
          ? 'System mouse and keyboard input blocked.'
          : 'System mouse and keyboard input allowed.')
      } else if ((choice === 'req:accessibility' || choice === 'req:screenRecording') && access !== undefined) {
        const permission: CuaSystemPermission = choice === 'req:accessibility' ? 'accessibility' : 'screenRecording'
        await access.requestPermission(permission, nativeLocale())
        outcome = t(ctx, 'Requested {permission} permission. Complete approval in System Settings, then refresh.', {
          permission: t(ctx, permission === 'accessibility' ? 'Accessibility' : 'Screen Recording'),
        })
      } else if ((choice === 'open:accessibility' || choice === 'open:screenRecording') && access !== undefined) {
        const permission: CuaSystemPermission = choice === 'open:accessibility' ? 'accessibility' : 'screenRecording'
        await access.openSettings(permission, nativeLocale())
        outcome = t(ctx, 'Opened {permission} settings.', {
          permission: t(ctx, permission === 'accessibility' ? 'Accessibility' : 'Screen Recording'),
        })
      } else if (choice === 'apps' && access !== undefined) {
        outcome = await manageSavedApplications(ctx, access, signal)
      }
    } catch (error) {
      outcome = errorText(error)
    }
  }
}
