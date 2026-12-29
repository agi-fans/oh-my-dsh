/** Dedicated settings panel for shared and per-task auxiliary model preferences (`@deepseek-ai/dsh-auxiliary-model`). */
import type { Context } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/dsh-auxiliary-model'
import type { AuxiliarySlotDescriptor } from '@deepseek-ai/dsh-auxiliary-model/types'
import type { LlmModelInfo, LlmReasoningEffortInfo } from '@deepseek-ai/dsh-llm'
import type { SettingsDescriptor, SettingsPathOp } from '@deepseek-ai/dsh-settings'
import type { PromptSummaryRow, TuiPrompt } from '../definition.ts'
import { resolveUiLanguage, uiText, type UiLanguage } from '../locale/index.ts'
import type { PluginSettingsEntry } from '../views/settings-list.ts'
import { confirmPrompt } from '../prompt-intents.ts'
import { showSettingsError } from './plugin-settings.ts'

export const AUXILIARY_SETTINGS_ID = 'models:auxiliary'
export const AUXILIARY_SETTINGS_NS = 'auxiliary-model'

interface Route {
  provider: string
  model: string
}

const FALLBACK_EFFORTS: readonly { id: string; name: string }[] = [
  { id: 'off', name: 'Off' },
  { id: 'minimal', name: 'Minimal' },
  { id: 'low', name: 'Low' },
  { id: 'medium', name: 'Medium' },
  { id: 'high', name: 'High' },
  { id: 'xhigh', name: 'Extra high' },
]

const list = { allowCustom: false, notify: false, localize: ['title', 'question', 'actions'] } as const
const object = (value: unknown): Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value) ? value as Record<string, unknown> : {}
const errorText = (error: unknown): string => error instanceof Error ? error.message : String(error)
const languageOf = (ctx: Context): UiLanguage => resolveUiLanguage(ctx.tui.prefs?.().uiLanguage)
const text = (ctx: Context, source: string, values?: Record<string, string | number>): string =>
  uiText(languageOf(ctx), source, values)
const describe = (ctx: Context, ns: string): SettingsDescriptor | undefined =>
  ctx.settings.describe({ redactSecrets: true }).find(section => section.ns === ns)

function routeOf(value: unknown): Route | undefined {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return undefined
  const candidate = value as Partial<Route>
  return typeof candidate.provider === 'string' && candidate.provider !== ''
    && typeof candidate.model === 'string' && candidate.model !== ''
    ? { provider: candidate.provider, model: candidate.model }
    : undefined
}

function formatRoute(route: Route): string {
  return `${route.model} · ${route.provider}`
}

function resolveLocalizedLabel(label: AuxiliarySlotDescriptor['label'], language: UiLanguage): string {
  if (typeof label === 'string') return label
  const dict = label as Record<string, string | undefined>
  if (language === 'zh-CN') return dict['zh-CN'] ?? dict.zh ?? dict.en ?? Object.values(dict).find(Boolean) ?? ''
  return dict.en ?? Object.values(dict).find(Boolean) ?? ''
}

function noticeCopy(ctx: Context, notice: AuxiliarySlotDescriptor['notice']): string {
  switch (notice) {
    case 'sessionLog': return text(ctx, 'Receives the conversation opening and recent messages to name the session.')
    case 'history': return text(ctx, 'Receives conversation history summaries for periodic reports.')
    case 'fullAccess': return text(ctx, 'Reviews tool requests under Auto permission. Choose a model you trust with full-access decisions.')
    default: return ''
  }
}

function routeKey(route: Route): string {
  return encodeURIComponent(JSON.stringify([route.provider, route.model]))
}

function parseRouteKey(encoded: string): Route | undefined {
  try {
    const parsed = JSON.parse(decodeURIComponent(encoded)) as unknown
    if (Array.isArray(parsed) && typeof parsed[0] === 'string' && typeof parsed[1] === 'string') {
      return { provider: parsed[0], model: parsed[1] }
    }
  } catch { /* ignore invalid keys */ }
  return undefined
}

function readSharedPreference(section: SettingsDescriptor | undefined): {
  model: 'automatic' | Route
  reasoningEffort: string | undefined
  hasUserOverride: boolean
} {
  const value = object(section?.value)
  const user = object(section?.user)
  const model = value.model === 'automatic' ? 'automatic' : routeOf(value.model) ?? 'automatic'
  const reasoningEffort = typeof value.reasoningEffort === 'string' && value.reasoningEffort !== ''
    ? value.reasoningEffort : undefined
  return {
    model,
    reasoningEffort,
    hasUserOverride: Object.hasOwn(user, 'model') || Object.hasOwn(user, 'reasoningEffort'),
  }
}

function readTaskPreference(section: SettingsDescriptor | undefined): {
  model: 'auxiliary' | 'primary' | Route | undefined
  reasoningEffort: string | undefined
  hasUserOverride: boolean
} {
  const value = object(section?.value)
  const user = object(section?.user)
  const model = value.model === 'auxiliary' || value.model === 'primary' ? value.model : routeOf(value.model)
  const reasoningEffort = typeof value.reasoningEffort === 'string' && value.reasoningEffort !== ''
    ? value.reasoningEffort : undefined
  return {
    model,
    reasoningEffort,
    hasUserOverride: Object.hasOwn(user, 'model') || Object.hasOwn(user, 'reasoningEffort'),
  }
}

function defaultModelLabel(ctx: Context, target: 'primary' | 'auxiliary'): string {
  return text(ctx, target === 'primary' ? 'Primary model' : 'Shared auxiliary')
}

function defaultEffortLabel(ctx: Context, effort: 'lowest' | 'inherit'): string {
  return text(ctx, effort === 'lowest' ? 'Lowest supported' : 'Inherit shared effort')
}

function taskSummaryLabel(ctx: Context, task: AuxiliarySlotDescriptor, pref: ReturnType<typeof readTaskPreference>): string {
  const target = pref.model === undefined
    ? text(ctx, 'Default ({target})', { target: defaultModelLabel(ctx, task.defaultModel) })
    : pref.model === 'primary' ? text(ctx, 'Primary model')
      : pref.model === 'auxiliary' ? text(ctx, 'Shared auxiliary')
        : formatRoute(pref.model)
  return pref.reasoningEffort === undefined ? target : `${target} · ${pref.reasoningEffort}`
}

export function auxiliaryModelSettingsEntry(ctx: Context, sections?: readonly SettingsDescriptor[]): PluginSettingsEntry[] {
  const service = ctx.get('auxiliaryModel')
  if (service === undefined) return []
  const snapshot = sections ?? ctx.settings.describe({ redactSecrets: true })
  const byNs = new Map<string, SettingsDescriptor>(snapshot.map(section => [String(section.ns), section]))
  const section = byNs.get(AUXILIARY_SETTINGS_NS)
  if (section === undefined) return []
  const shared = readSharedPreference(section)
  const tasks = service.list()
  const overriddenTasks = tasks.filter(task => readTaskPreference(byNs.get(task.settingsNs)).hasUserOverride).length
  const base = shared.model === 'automatic' ? text(ctx, 'Automatic') : formatRoute(shared.model)
  const summary = overriddenTasks > 0
    ? `${base} · ${text(ctx, overriddenTasks === 1 ? '1 task override' : '{count} task overrides', { count: overriddenTasks })}`
    : base
  return [{
    id: AUXILIARY_SETTINGS_ID,
    label: 'Auxiliary models',
    section: 'models',
    subgroup: 'Model selection',
    fields: [],
    rawValue: true,
    resettable: true,
    behavior: ctx.settings.writable ? 'Profile · Saves immediately · Applies now' : 'Profile · Read only',
    summary,
    keywords: ['auxiliary', 'session title', 'timeline', 'auto review', 'background model'],
    description: 'Configure the shared auxiliary model and per-task overrides for background tasks such as session titles, timeline reports, and auto review.',
  }]
}

interface CatalogSnapshot {
  models: { route: Route; label: string; description?: string }[]
  byProvider: Map<string, readonly { id: string }[] | null>
  failedProviders: string[]
}

async function loadCatalog(ctx: Context, signal: AbortSignal): Promise<CatalogSnapshot> {
  const byProvider = new Map<string, readonly { id: string }[] | null>()
  const models: CatalogSnapshot['models'] = []
  const failedProviders: string[] = []
  const llm = ctx.get('llm')
  if (llm === undefined) return { models, byProvider, failedProviders }
  const providers = llm.listProviders()
  await Promise.all(providers.map(async provider => {
    try {
      const listed: readonly LlmModelInfo[] = await llm.listModels(provider.id)
      if (signal.aborted) return
      byProvider.set(provider.id, listed.map(item => ({ id: item.id })))
      for (const item of listed) {
        models.push({
          route: { provider: provider.id, model: item.id },
          label: `${item.name || item.id} · ${provider.id}`,
          ...(item.description === undefined ? {} : { description: item.description }),
        })
      }
    } catch {
      if (signal.aborted) return
      byProvider.set(provider.id, null)
      failedProviders.push(provider.id)
    }
  }))
  return { models, byProvider, failedProviders }
}

async function effortChoicesForRoute(ctx: Context, route: Route | undefined, signal?: AbortSignal): Promise<readonly { id: string; name: string; description?: string }[]> {
  if (route === undefined) return FALLBACK_EFFORTS
  const llm = ctx.get('llm')
  if (llm === undefined) return FALLBACK_EFFORTS
  try {
    const resolved = await llm.resolveModelInfo(route.provider, route.model, signal)
    const efforts: readonly LlmReasoningEffortInfo[] | undefined = resolved.reasoning?.efforts
    if (efforts !== undefined && efforts.length > 0) {
      return efforts.map(effort => ({
        id: String(effort.id),
        name: effort.name || String(effort.id),
        ...(effort.description === undefined ? {} : { description: effort.description }),
      }))
    }
  } catch { /* fall back to standard list when route cannot be resolved */ }
  return FALLBACK_EFFORTS
}

function previewAutomaticText(ctx: Context, preview: Route | 'primary' | null): string {
  if (preview === null) return text(ctx, 'Automatic picks the first available candidate (some providers could not be checked).')
  if (preview === 'primary') return text(ctx, 'Currently resolves to the conversation’s primary model.')
  return text(ctx, 'Currently resolves to {route}.', { route: formatRoute(preview) })
}

async function mutateChecked(ctx: Context, ns: string, revision: number, ops: readonly SettingsPathOp[], signal: AbortSignal): Promise<boolean> {
  if (!ctx.settings.writable) {
    await showSettingsError(ctx.tui, 'This profile is read-only.', signal)
    return false
  }
  const latest = describe(ctx, ns)
  if (latest === undefined) {
    await showSettingsError(ctx.tui, `No editable configuration for ${ns}.`, signal)
    return false
  }
  if (latest.revision !== revision) {
    await showSettingsError(ctx.tui, 'Configuration changed. Refresh and retry.', signal)
    return false
  }
  try {
    await ctx.settings.mutate(ns, [...ops], revision)
    return true
  } catch (error) {
    await showSettingsError(ctx.tui, errorText(error), signal)
    return false
  }
}

async function restoreAuxiliaryDefaults(ctx: Context, signal: AbortSignal): Promise<void> {
  const service = ctx.get('auxiliaryModel')
  if (service === undefined) return
  const sharedSection = describe(ctx, AUXILIARY_SETTINGS_NS)
  const shared = readSharedPreference(sharedSection)
  const language = languageOf(ctx)
  const tasks = service.list()
  const targets: { ns: string; revision: number; label: string }[] = []
  if (sharedSection !== undefined && shared.hasUserOverride) {
    targets.push({ ns: AUXILIARY_SETTINGS_NS, revision: sharedSection.revision, label: text(ctx, 'Shared auxiliary default') })
  }
  for (const task of tasks) {
    const section = describe(ctx, task.settingsNs)
    if (section !== undefined && readTaskPreference(section).hasUserOverride) {
      targets.push({ ns: task.settingsNs, revision: section.revision, label: resolveLocalizedLabel(task.label, language) || task.id })
    }
  }
  if (targets.length === 0) {
    ctx.tui.notice(text(ctx, 'Auxiliary model settings already use inherited defaults.'), { transient: true })
    return
  }
  const choice = await ctx.tui.prompt({
    ...list,
    title: 'Restore inherited setting',
    question: 'Choose an auxiliary setting to restore',
    options: [
      ...(targets.length > 1 ? [{ label: text(ctx, 'All auxiliary model overrides'), value: '@all', badge: { label: text(ctx, '{count} sections', { count: targets.length }), tone: 'warning' as const } }] : []),
      ...targets.map(item => ({ label: item.label, value: item.ns })),
    ],
    dismissLabel: text(ctx, 'Back'),
    signal,
  })
  if (choice === null || signal.aborted) return
  const chosen = choice === '@all' ? targets : targets.filter(item => item.ns === choice)
  const confirmed = await confirmPrompt(request => ctx.tui.prompt(request), {
    title: text(ctx, 'Restore inherited setting'),
    question: choice === '@all'
      ? text(ctx, 'Restore all auxiliary model overrides?')
      : text(ctx, 'Restore inherited setting for {label}?', { label: chosen[0]!.label }),
    detail: text(ctx, 'Only these Profile overrides will be removed.'),
    acceptLabel: text(ctx, 'Restore inherited value'),
    cancelLabel: text(ctx, 'Cancel'),
    signal,
  })
  if (!confirmed || signal.aborted) return
  for (const item of chosen) {
    const ok = await mutateChecked(ctx, item.ns, item.revision, [{ op: 'unset', path: ['model'] }, { op: 'unset', path: ['reasoningEffort'] }], signal)
    if (!ok) return
  }
  ctx.tui.notice(text(ctx, 'Inherited setting restored.'), { transient: true })
}

async function editSharedModel(ctx: Context, section: SettingsDescriptor, catalog: CatalogSnapshot, preview: Route | 'primary' | null, signal: AbortSignal): Promise<void> {
  const shared = readSharedPreference(section)
  const initialValue = shared.model === 'automatic' ? '@automatic' : `route:${routeKey(shared.model)}`
  const options: NonNullable<TuiPrompt['options']> = [
    {
      label: text(ctx, 'Automatic'),
      value: '@automatic',
      group: text(ctx, 'Default'),
      preview: previewAutomaticText(ctx, preview),
      badge: { label: preview === 'primary' ? text(ctx, 'Primary model') : preview === null ? text(ctx, 'Auto') : formatRoute(preview), tone: 'muted' as const },
    },
    ...catalog.models.map(item => ({
      label: item.label,
      value: `route:${routeKey(item.route)}`,
      group: text(ctx, 'Available models'),
      ...(item.description === undefined ? {} : { preview: item.description }),
    })),
    ...(Object.hasOwn(object(section.user), 'model')
      ? [{ label: text(ctx, 'Restore inherited value'), value: '@unset', group: text(ctx, 'Actions'), tone: 'muted' as const }]
      : []),
  ]
  const choice = await ctx.tui.prompt({
    ...list,
    title: 'Shared auxiliary model',
    question: 'Choose the default model for auxiliary tasks',
    detail: previewAutomaticText(ctx, preview),
    filterable: true,
    initialValue,
    options,
    dismissLabel: text(ctx, 'Back'),
    signal,
  })
  if (choice === null || signal.aborted) return
  if (choice === '@unset') {
    if (await mutateChecked(ctx, AUXILIARY_SETTINGS_NS, section.revision, [{ op: 'unset', path: ['model'] }], signal)) {
      ctx.tui.notice(text(ctx, 'Shared auxiliary model restored to inherited value.'), { transient: true })
    }
    return
  }
  const value = choice === '@automatic' ? 'automatic' : parseRouteKey(choice.slice('route:'.length))
  if (value === undefined) return
  if (await mutateChecked(ctx, AUXILIARY_SETTINGS_NS, section.revision, [{ op: 'set', path: ['model'], value }], signal)) {
    ctx.tui.notice(text(ctx, 'Shared auxiliary model saved.'), { transient: true })
  }
}

async function editSharedEffort(ctx: Context, section: SettingsDescriptor, effectiveRoute: Route | undefined, signal: AbortSignal): Promise<void> {
  const shared = readSharedPreference(section)
  const efforts = await effortChoicesForRoute(ctx, effectiveRoute, signal)
  if (signal.aborted) return
  const options: NonNullable<TuiPrompt['options']> = [
    {
      label: text(ctx, 'Not set (model default)'),
      value: '@unset',
      group: text(ctx, 'Default'),
      preview: text(ctx, 'Let each task use its declared effort policy or the model default.'),
    },
    ...efforts.map(effort => ({
      label: effort.name,
      value: `effort:${effort.id}`,
      group: text(ctx, 'Reasoning effort'),
      badge: { label: effort.id, tone: 'muted' as const },
      ...(effort.description === undefined ? {} : { preview: effort.description }),
    })),
  ]
  const choice = await ctx.tui.prompt({
    ...list,
    title: 'Shared reasoning effort',
    question: 'Choose the default reasoning effort for auxiliary tasks',
    initialValue: shared.reasoningEffort === undefined ? '@unset' : `effort:${shared.reasoningEffort}`,
    options,
    dismissLabel: text(ctx, 'Back'),
    signal,
  })
  if (choice === null || signal.aborted) return
  const ops: SettingsPathOp[] = choice === '@unset'
    ? [{ op: 'unset', path: ['reasoningEffort'] }]
    : [{ op: 'set', path: ['reasoningEffort'], value: choice.slice('effort:'.length) }]
  if (await mutateChecked(ctx, AUXILIARY_SETTINGS_NS, section.revision, ops, signal)) {
    ctx.tui.notice(text(ctx, 'Shared reasoning effort saved.'), { transient: true })
  }
}

async function editTaskSlot(
  ctx: Context,
  task: AuxiliarySlotDescriptor,
  catalog: CatalogSnapshot,
  sharedEffectiveRoute: Route | undefined,
  signal: AbortSignal,
): Promise<void> {
  const language = languageOf(ctx)
  const title = resolveLocalizedLabel(task.label, language) || task.id
  while (!signal.aborted) {
    const section = describe(ctx, task.settingsNs)
    const pref = readTaskPreference(section)
    const canWrite = ctx.settings.writable && section !== undefined
    const summary: PromptSummaryRow[] = [
      { label: text(ctx, 'Task'), value: task.id, tone: 'muted' },
      { label: text(ctx, 'Default model'), value: defaultModelLabel(ctx, task.defaultModel), tone: 'muted' },
      { label: text(ctx, 'Default effort'), value: defaultEffortLabel(ctx, task.defaultEffort), tone: 'muted' },
    ]
    const detail = [
      noticeCopy(ctx, task.notice),
      section === undefined ? text(ctx, 'This task does not expose an editable profile row in this composition.') : '',
    ].filter(Boolean).join('\n')
    const modelValue = pref.model === undefined
      ? text(ctx, 'Default ({target})', { target: defaultModelLabel(ctx, task.defaultModel) })
      : pref.model === 'primary' ? text(ctx, 'Primary model')
        : pref.model === 'auxiliary' ? text(ctx, 'Shared auxiliary')
          : formatRoute(pref.model)
    const effortValue = pref.reasoningEffort ?? text(ctx, 'Default ({effort})', { effort: defaultEffortLabel(ctx, task.defaultEffort) })
    const choice = await ctx.tui.prompt({
      ...list,
      localize: ['question', 'actions'],
      title,
      question: 'Choose a setting for this auxiliary task',
      summary,
      ...(detail === '' ? {} : { detail }),
      options: [
        {
          label: text(ctx, 'Model'),
          value: 'model',
          badge: { label: modelValue, tone: pref.model !== undefined ? 'warning' as const : 'muted' as const },
          disabled: !canWrite,
        },
        {
          label: text(ctx, 'Reasoning effort'),
          value: 'effort',
          badge: { label: effortValue, tone: pref.reasoningEffort !== undefined ? 'warning' as const : 'muted' as const },
          disabled: !canWrite,
        },
        ...(canWrite && pref.hasUserOverride
          ? [{ label: text(ctx, 'Restore task defaults'), value: 'reset', group: text(ctx, 'Actions'), tone: 'muted' as const }]
          : []),
      ],
      dismissLabel: text(ctx, 'Back'),
      signal,
    })
    if (choice === null || signal.aborted) return
    if (section === undefined || !canWrite) continue
    if (choice === 'reset') {
      if (await mutateChecked(ctx, task.settingsNs, section.revision, [{ op: 'unset', path: ['model'] }, { op: 'unset', path: ['reasoningEffort'] }], signal)) {
        ctx.tui.notice(text(ctx, '{label}: restored task defaults.', { label: title }), { transient: true })
      }
      continue
    }
    if (choice === 'model') {
      const initialValue = pref.model === undefined ? '@default'
        : pref.model === 'auxiliary' ? '@auxiliary'
          : pref.model === 'primary' ? '@primary'
            : `route:${routeKey(pref.model)}`
      const picked = await ctx.tui.prompt({
        ...list,
        localize: ['question', 'actions'],
        title,
        question: 'Choose a model for this task',
        filterable: true,
        initialValue,
        options: [
          {
            label: text(ctx, 'Follow task default ({target})', { target: defaultModelLabel(ctx, task.defaultModel) }),
            value: '@default',
            group: text(ctx, 'Default'),
          },
          {
            label: text(ctx, 'Shared auxiliary'),
            value: '@auxiliary',
            group: text(ctx, 'Default'),
            preview: text(ctx, 'Follow the shared auxiliary model setting.'),
          },
          {
            label: text(ctx, 'Primary model'),
            value: '@primary',
            group: text(ctx, 'Default'),
            preview: text(ctx, 'Follow the current conversation’s primary model.'),
          },
          ...catalog.models.map(item => ({
            label: item.label,
            value: `route:${routeKey(item.route)}`,
            group: text(ctx, 'Available models'),
            ...(item.description === undefined ? {} : { preview: item.description }),
          })),
        ],
        dismissLabel: text(ctx, 'Back'),
        signal,
      })
      if (picked === null || signal.aborted) continue
      const ops: SettingsPathOp[] = picked === '@default'
        ? [{ op: 'unset', path: ['model'] }]
        : picked === '@auxiliary' ? [{ op: 'set', path: ['model'], value: 'auxiliary' }]
          : picked === '@primary' ? [{ op: 'set', path: ['model'], value: 'primary' }]
            : (() => {
                const route = parseRouteKey(picked.slice('route:'.length))
                return route === undefined ? [] : [{ op: 'set' as const, path: ['model'], value: route }]
              })()
      if (ops.length > 0 && await mutateChecked(ctx, task.settingsNs, section.revision, ops, signal)) {
        ctx.tui.notice(text(ctx, '{label}: model saved.', { label: title }), { transient: true })
      }
      continue
    }
    if (choice === 'effort') {
      const targetRoute = typeof pref.model === 'object' ? pref.model
        : (pref.model ?? task.defaultModel) === 'auxiliary' ? sharedEffectiveRoute : undefined
      const efforts = await effortChoicesForRoute(ctx, targetRoute, signal)
      if (signal.aborted) return
      const picked = await ctx.tui.prompt({
        ...list,
        localize: ['question', 'actions'],
        title,
        question: 'Choose reasoning effort for this task',
        initialValue: pref.reasoningEffort === undefined ? '@default' : `effort:${pref.reasoningEffort}`,
        options: [
          {
            label: text(ctx, 'Follow task default ({effort})', { effort: defaultEffortLabel(ctx, task.defaultEffort) }),
            value: '@default',
            group: text(ctx, 'Default'),
          },
          ...efforts.map(effort => ({
            label: effort.name,
            value: `effort:${effort.id}`,
            group: text(ctx, 'Reasoning effort'),
            badge: { label: effort.id, tone: 'muted' as const },
            ...(effort.description === undefined ? {} : { preview: effort.description }),
          })),
        ],
        dismissLabel: text(ctx, 'Back'),
        signal,
      })
      if (picked === null || signal.aborted) continue
      const ops: SettingsPathOp[] = picked === '@default'
        ? [{ op: 'unset', path: ['reasoningEffort'] }]
        : [{ op: 'set', path: ['reasoningEffort'], value: picked.slice('effort:'.length) }]
      if (await mutateChecked(ctx, task.settingsNs, section.revision, ops, signal)) {
        ctx.tui.notice(text(ctx, '{label}: reasoning effort saved.', { label: title }), { transient: true })
      }
    }
  }
}

export async function openAuxiliaryModelSettings(ctx: Context, signal: AbortSignal, resetOnly = false): Promise<void> {
  const service = ctx.get('auxiliaryModel')
  if (service === undefined || describe(ctx, AUXILIARY_SETTINGS_NS) === undefined) return
  if (resetOnly) {
    await restoreAuxiliaryDefaults(ctx, signal)
    return
  }
  let catalog = await loadCatalog(ctx, signal)
  while (!signal.aborted) {
    const section = describe(ctx, AUXILIARY_SETTINGS_NS)
    if (section === undefined) return
    const shared = readSharedPreference(section)
    const preview = service.previewAutomatic(catalog.byProvider)
    const effectiveSharedRoute = shared.model === 'automatic'
      ? (preview !== 'primary' && preview !== null ? preview : undefined)
      : shared.model
    const tasks = service.list()
    const language = languageOf(ctx)
    const canWrite = ctx.settings.writable
    const anyOverride = shared.hasUserOverride
      || tasks.some(task => readTaskPreference(describe(ctx, task.settingsNs)).hasUserOverride)
    const sharedModelLabel = shared.model === 'automatic'
      ? `${text(ctx, 'Automatic')}${preview !== null ? ` (${preview === 'primary' ? text(ctx, 'Primary model') : formatRoute(preview)})` : ''}`
      : formatRoute(shared.model)
    const sharedEffortLabel = shared.reasoningEffort ?? text(ctx, 'Not set')
    const detail = [
      shared.model === 'automatic' ? previewAutomaticText(ctx, preview) : '',
      catalog.failedProviders.length > 0
        ? text(ctx, 'Some model providers could not be loaded: {providers}.', { providers: catalog.failedProviders.join(', ') })
        : '',
    ].filter(Boolean).join('\n')
    const options: NonNullable<TuiPrompt['options']> = [
      {
        label: text(ctx, 'Shared auxiliary model'),
        value: 'shared:model',
        group: text(ctx, 'Shared default'),
        badge: { label: sharedModelLabel, tone: Object.hasOwn(object(section.user), 'model') ? 'warning' as const : 'muted' as const },
        preview: text(ctx, 'Default model for auxiliary tasks that follow the shared auxiliary model.'),
        disabled: !canWrite,
      },
      {
        label: text(ctx, 'Shared reasoning effort'),
        value: 'shared:effort',
        group: text(ctx, 'Shared default'),
        badge: { label: sharedEffortLabel, tone: Object.hasOwn(object(section.user), 'reasoningEffort') ? 'warning' as const : 'muted' as const },
        preview: text(ctx, 'Preferred reasoning effort for tasks that inherit shared auxiliary effort.'),
        disabled: !canWrite,
      },
      ...tasks.map(task => {
        const taskSection = describe(ctx, task.settingsNs)
        const pref = readTaskPreference(taskSection)
        const notice = noticeCopy(ctx, task.notice)
        return {
          label: resolveLocalizedLabel(task.label, language) || task.id,
          value: `task:${task.id}`,
          group: text(ctx, 'Tasks'),
          badge: { label: taskSummaryLabel(ctx, task, pref), tone: pref.hasUserOverride ? 'warning' as const : 'muted' as const },
          ...(notice === '' ? {} : { preview: notice }),
        }
      }),
      {
        label: text(ctx, 'Refresh models'),
        value: '@refresh',
        group: text(ctx, 'Actions'),
      },
      ...(canWrite && anyOverride
        ? [{ label: text(ctx, 'Restore inherited setting…'), value: '@restore', group: text(ctx, 'Actions') }]
        : []),
    ]
    const choice = await ctx.tui.prompt({
      ...list,
      title: 'Auxiliary models',
      question: 'Configure shared and per-task auxiliary models',
      ...(detail === '' ? {} : { detail }),
      filterable: tasks.length > 4,
      options,
      dismissLabel: text(ctx, 'Back'),
      signal,
    })
    if (choice === null || signal.aborted) return
    if (choice === '@refresh') {
      catalog = await loadCatalog(ctx, signal)
      continue
    }
    if (choice === '@restore') {
      await restoreAuxiliaryDefaults(ctx, signal)
      continue
    }
    if (choice === 'shared:model') {
      await editSharedModel(ctx, section, catalog, preview, signal)
      continue
    }
    if (choice === 'shared:effort') {
      await editSharedEffort(ctx, section, effectiveSharedRoute, signal)
      continue
    }
    if (choice.startsWith('task:')) {
      const id = choice.slice('task:'.length)
      const task = tasks.find(item => item.id === id)
      if (task !== undefined) await editTaskSlot(ctx, task, catalog, effectiveSharedRoute, signal)
    }
  }
}
