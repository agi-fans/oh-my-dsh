/** Unified Timeline task tree toggle and curated settings over the Profile patch and Harness timeline namespace. */
import type { Context } from '@deepseek-ai/cordis'
import type { SettingsDescriptor } from '@deepseek-ai/dsh-settings'
import z from '@deepseek-ai/schemastery'
import type { PromptSummaryRow } from '../definition.ts'
import type { PluginSettingsEntry } from '../views/settings-list.ts'
import { askPrompt, choosePrompt, type PromptChoice } from '../prompt-intents.ts'
import { resolveUiLanguage, uiText } from '../locale/index.ts'

export const TIMELINE_SETTINGS_ID = 'timeline:settings'
export const TIMELINE_SETTINGS_NS = 'timeline'

const MINUTE_MS = 60_000
const DAY_MS = 86_400_000
const DEFAULT_INTERVAL_MS = 15 * MINUTE_MS

const LANGUAGE_LABELS: Record<string, string> = {
  ui: 'Follow UI',
  chat: 'Match conversation',
  en: 'English',
  'zh-CN': '简体中文',
  ja: '日本語',
  es: 'Español',
  fr: 'Français',
  de: 'Deutsch',
  ru: 'Русский',
  pt: 'Português',
}

const DEFAULT_LANGUAGES = ['ui', 'chat', 'en', 'zh-CN', 'ja', 'es', 'fr', 'de', 'ru', 'pt'] as const

const object = (value: unknown): Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value) ? value as Record<string, unknown> : {}
const describe = (ctx: Context): SettingsDescriptor | undefined =>
  ctx.settings.describe({ redactSecrets: true }).find(section => section.ns === TIMELINE_SETTINGS_NS)
const errorText = (error: unknown): string => error instanceof Error ? error.message : String(error)
const t = (ctx: Context, source: string, values?: Record<string, string | number>): string =>
  uiText(resolveUiLanguage(ctx.tui.prefs().uiLanguage), source, values)

function formatDuration(ms: number): string {
  if (ms !== 0 && ms % 3_600_000 === 0) return `${ms / 3_600_000}h`
  if (ms !== 0 && ms % 60_000 === 0) return `${ms / 60_000}m`
  if (ms !== 0 && ms % 1_000 === 0) return `${ms / 1_000}s`
  return `${ms}ms`
}

function parseDurationMs(raw: string): number {
  const trimmed = raw.trim()
  const match = /^(\d+(?:\.\d+)?)\s*(ms|s|m|h)?$/iu.exec(trimmed)
  if (match === null) throw new Error('Enter a duration such as 15m, 30m, 1h, or milliseconds.')
  const factors: Record<string, number> = { ms: 1, s: 1_000, m: 60_000, h: 3_600_000 }
  const factor = factors[(match[2] ?? 'ms').toLowerCase()]!
  const value = Math.round(Number(match[1]) * factor)
  if (!Number.isSafeInteger(value) || value < MINUTE_MS || value > DAY_MS) {
    throw new Error('Enter a report interval between 1m and 24h.')
  }
  return value
}

function languageLabel(ctx: Context, code: string): string {
  const label = LANGUAGE_LABELS[code]
  if (label === undefined) return code
  return code === 'ui' || code === 'chat' ? t(ctx, label) : label
}

function readTimelineState(section: SettingsDescriptor) {
  const values = object(section.value)
  const schema = new z(section.schema as Partial<z>)
  const reportsEnabled = typeof values.reportsEnabled === 'boolean'
    ? values.reportsEnabled
    : schema.dict?.reportsEnabled?.meta.default === true
  const intervalMs = typeof values.intervalMs === 'number'
    ? values.intervalMs
    : typeof schema.dict?.intervalMs?.meta.default === 'number'
      ? schema.dict.intervalMs.meta.default
      : DEFAULT_INTERVAL_MS
  const language = typeof values.language === 'string'
    ? values.language
    : typeof schema.dict?.language?.meta.default === 'string'
      ? schema.dict.language.meta.default
      : 'ui'
  const allowTodo = typeof values.allowTodo === 'boolean'
    ? values.allowTodo
    : schema.dict?.allowTodo?.meta.default === true
  const langSchema = schema.dict?.language
  const languages = langSchema?.type === 'union' && langSchema.list?.every(item => item.type === 'const' && typeof item.value === 'string')
    ? langSchema.list.map(item => String(item.value))
    : [...DEFAULT_LANGUAGES]
  return { reportsEnabled, intervalMs, language, allowTodo, languages, schema }
}

async function waitForLoader(ctx: Context): Promise<void> {
  const loader = ctx.get('loader') as { await?: () => Promise<void> } | undefined
  if (typeof loader?.await === 'function') await loader.await()
}

export function timelineSettingsEntry(ctx: Context, sections?: readonly SettingsDescriptor[]): PluginSettingsEntry[] {
  const features = ctx.tui.featureStates?.()
  const section = (sections ?? ctx.settings.describe({ redactSecrets: true }))
    .find(item => item.ns === TIMELINE_SETTINGS_NS)
  if (features === undefined && section === undefined) return []

  const enabled = features?.timeline ?? (section !== undefined)
  let summary: string
  let summaryTone: PluginSettingsEntry['summaryTone']
  if (!enabled) {
    summary = t(ctx, 'Off')
    summaryTone = 'muted'
  } else if (section === undefined) {
    summary = t(ctx, 'On · Restart required')
    summaryTone = 'warning'
  } else {
    const state = readTimelineState(section)
    summary = state.reportsEnabled
      ? t(ctx, 'On · Reports every {interval}', { interval: formatDuration(state.intervalMs) })
      : t(ctx, 'On · Reports off')
    summaryTone = 'success'
  }

  return [{
    id: TIMELINE_SETTINGS_ID,
    label: 'Timeline task tree',
    section: 'agent',
    fields: [],
    rawValue: true,
    behavior: ctx.settings.writable || ctx.tui.setFeature !== undefined
      ? 'Profile · Saves immediately'
      : 'Profile · Read only',
    summary,
    summaryTone,
    keywords: ['timeline', 'task tree', 'reports', 'todo', 'progress'],
    description: 'Track long tasks with a progress bar, task tree (Alt+T), and optional timed reports.',
  }]
}

async function editInterval(ctx: Context, currentMs: number, signal: AbortSignal): Promise<string> {
  let input = formatDuration(currentMs)
  let error = ''
  while (!signal.aborted) {
    const raw = await ctx.tui.prompt(askPrompt({
      title: t(ctx, 'Timeline task tree'),
      question: t(ctx, 'Report interval'),
      submitLabel: t(ctx, 'save'),
      detail: error !== ''
        ? error
        : t(ctx, 'Interval between timed reports (1m to 24h, e.g. 15m, 1h). Leave empty to reset to default.'),
      initialInput: input,
      signal,
    }))
    if (raw === null || signal.aborted) return ''
    input = raw
    try {
      const section = describe(ctx)
      if (section === undefined) throw new Error(t(ctx, 'These settings are no longer available.'))
      if (!ctx.settings.writable) throw new Error(t(ctx, 'This profile is read-only.'))
      if (raw.trim() === '') {
        await ctx.settings.mutate(TIMELINE_SETTINGS_NS, [{ op: 'unset', path: ['intervalMs'] }], section.revision)
        return t(ctx, 'Report interval: restored default.')
      }
      const value = parseDurationMs(raw)
      new z(section.schema as Partial<z>).dict?.intervalMs?.(value)
      await ctx.settings.mutate(TIMELINE_SETTINGS_NS, [{ op: 'set', path: ['intervalMs'], value }], section.revision)
      return t(ctx, 'Report interval: saved.')
    } catch (cause) {
      error = errorText(cause)
    }
  }
  return ''
}

async function chooseLanguage(ctx: Context, current: string, languages: readonly string[], signal: AbortSignal): Promise<string> {
  const answer = await ctx.tui.prompt(choosePrompt({
    title: t(ctx, 'Timeline task tree'),
    question: t(ctx, 'Language'),
    detail: t(ctx, 'Language for Timeline task-tree text and background summaries only; other work is unchanged.'),
    initialValue: current,
    options: languages.map(code => ({
      label: languageLabel(ctx, code),
      value: code,
    })),
    dismissLabel: t(ctx, 'Back'),
    signal,
  }))
  if (answer === null || signal.aborted || answer === current) return ''
  const section = describe(ctx)
  if (section === undefined) return t(ctx, 'These settings are no longer available.')
  if (!ctx.settings.writable) return t(ctx, 'This profile is read-only.')
  new z(section.schema as Partial<z>).dict?.language?.(answer)
  await ctx.settings.mutate(TIMELINE_SETTINGS_NS, [{ op: 'set', path: ['language'], value: answer }], section.revision)
  return t(ctx, 'Language: saved.')
}

export async function openTimelineSettings(ctx: Context, signal: AbortSignal): Promise<void> {
  let selected: string | undefined
  let outcome = ''

  while (!signal.aborted) {
    const features = ctx.tui.featureStates?.()
    const section = describe(ctx)
    const enabled = features?.timeline ?? (section !== undefined)
    const mounted = section !== undefined
    const canToggle = ctx.tui.setFeature !== undefined
    const canEdit = ctx.settings.writable
    const state = section === undefined ? undefined : readTimelineState(section)

    const summary: PromptSummaryRow[] = [
      { label: t(ctx, 'Status'), value: t(ctx, enabled ? 'Enabled' : 'Disabled'), tone: enabled ? 'success' : 'muted' },
      ...(enabled && state !== undefined ? [
        {
          label: t(ctx, 'Timed reports'),
          value: state.reportsEnabled
            ? `${t(ctx, 'On')} · ${formatDuration(state.intervalMs)}`
            : t(ctx, 'Off'),
          tone: state.reportsEnabled ? 'success' as const : 'muted' as const,
        },
        { label: t(ctx, 'Language'), value: languageLabel(ctx, state.language) },
        { label: t(ctx, 'Allow Todo'), value: t(ctx, state.allowTodo ? 'On' : 'Off'), tone: state.allowTodo ? 'default' as const : 'muted' as const },
      ] : []),
    ]

    const detailLines = [
      outcome,
      ...(!enabled ? [t(ctx, 'Off by default. Enable it to show the Timeline progress bar, open the task tree with Alt+T or /timeline, and configure timed reports.')] : []),
      ...(enabled && !mounted ? [t(ctx, 'Enabled in profile. Reload or restart to mount Timeline and configure its options.')] : []),
    ].filter(Boolean)

    const options: PromptChoice[] = []
    if (enabled && state !== undefined) {
      const reportGroup = t(ctx, 'Reports')
      options.push({
        label: t(ctx, 'Timed reports'),
        value: 'toggle-reports',
        group: reportGroup,
        badge: { label: t(ctx, state.reportsEnabled ? 'On' : 'Off'), tone: state.reportsEnabled ? 'success' : 'muted' },
        preview: t(ctx, 'Generate periodic background summaries using the auxiliary model. Off by default; saved reports remain readable.'),
        submitLabel: t(ctx, state.reportsEnabled ? 'Turn off' : 'Turn on'),
        ...(canEdit ? {} : { disabled: true }),
      })
      if (state.reportsEnabled) {
        options.push({
          label: t(ctx, 'Report interval'),
          value: 'interval',
          group: reportGroup,
          badge: { label: formatDuration(state.intervalMs), tone: 'muted' },
          preview: t(ctx, 'Minimum elapsed time between timed reports (at least 1m). Overdue work is reported on resume.'),
          ...(canEdit ? {} : { disabled: true }),
        })
      }
      const behaviorGroup = t(ctx, 'Behavior')
      options.push(
        {
          label: t(ctx, 'Language'),
          value: 'language',
          group: behaviorGroup,
          badge: { label: languageLabel(ctx, state.language), tone: 'muted' },
          preview: t(ctx, 'Language for Timeline task-tree text and background summaries only; other work is unchanged.'),
          ...(canEdit ? {} : { disabled: true }),
        },
        {
          label: t(ctx, 'Allow Todo alongside Timeline'),
          value: 'toggle-todo',
          group: behaviorGroup,
          badge: { label: t(ctx, state.allowTodo ? 'On' : 'Off'), tone: state.allowTodo ? 'success' : 'muted' },
          preview: t(ctx, 'Allow agents to keep using Todo when their preset provides it instead of replacing it with Timeline.'),
          submitLabel: t(ctx, state.allowTodo ? 'Turn off' : 'Turn on'),
          ...(canEdit ? {} : { disabled: true }),
        },
      )
    }
    if (canToggle) {
      options.push({
        label: t(ctx, enabled ? 'Disable Timeline task tree' : 'Enable Timeline task tree'),
        value: 'toggle-enabled',
        group: t(ctx, 'Enable / disable'),
        preview: t(ctx, enabled
          ? 'Disable Timeline in this profile and hide the task-tree bar.'
          : 'Enable Timeline in this profile. Applies live when supported; timed reports stay off until turned on.'),
        submitLabel: t(ctx, enabled ? 'Disable' : 'Enable'),
        ...(enabled ? { tone: 'danger' as const } : {}),
      })
    }
    options.push({ label: t(ctx, 'Back'), value: 'back', tone: 'muted' })

    const defaultSelection = !enabled ? 'toggle-enabled'
      : state !== undefined ? 'toggle-reports'
        : canToggle ? 'toggle-enabled' : 'back'
    const initialValue = selected !== undefined && options.some(option => option.value === selected)
      ? selected : defaultSelection

    const choice = await ctx.tui.prompt(choosePrompt({
      title: t(ctx, 'Timeline task tree'),
      question: '',
      summary,
      detail: detailLines.join('\n\n'),
      options,
      initialValue,
      dismissLabel: t(ctx, 'Back'),
      signal,
    }))
    if (choice === null || choice === 'back' || signal.aborted) return
    selected = choice
    outcome = ''

    try {
      if (choice === 'toggle-enabled' && canToggle) {
        const next = !enabled
        const ok = await ctx.tui.setFeature!('timeline', next)
        if (!ok) {
          outcome = t(ctx, 'Could not update the profile patch.')
          continue
        }
        await waitForLoader(ctx)
        selected = undefined
        if (next) {
          const liveMounted = describe(ctx) !== undefined
          outcome = t(ctx, liveMounted
            ? 'Timeline task tree enabled.'
            : 'Timeline task tree enabled. Reload or restart to mount it.')
        } else {
          outcome = t(ctx, 'Timeline task tree disabled.')
        }
      } else if (choice === 'toggle-reports' && canEdit && section !== undefined && state !== undefined) {
        const next = !state.reportsEnabled
        await ctx.settings.mutate(TIMELINE_SETTINGS_NS, [{ op: 'set', path: ['reportsEnabled'], value: next }], section.revision)
        outcome = t(ctx, next ? 'Timed reports enabled.' : 'Timed reports disabled.')
      } else if (choice === 'interval' && canEdit && state !== undefined) {
        outcome = await editInterval(ctx, state.intervalMs, signal)
      } else if (choice === 'language' && canEdit && state !== undefined) {
        outcome = await chooseLanguage(ctx, state.language, state.languages, signal)
      } else if (choice === 'toggle-todo' && canEdit && section !== undefined && state !== undefined) {
        const next = !state.allowTodo
        await ctx.settings.mutate(TIMELINE_SETTINGS_NS, [{ op: 'set', path: ['allowTodo'], value: next }], section.revision)
        outcome = t(ctx, next ? 'Todo allowed alongside Timeline.' : 'Todo replaced by Timeline.')
      }
    } catch (cause) {
      outcome = errorText(cause)
    }
  }
}
