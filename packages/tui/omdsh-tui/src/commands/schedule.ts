/** Human controls over the Harness-owned schedule and its delivery records. */

import { createPromptBrowser } from '../runtime/prompt-browser.ts'
import type { Context } from '@deepseek-ai/cordis'
import type { CommandInvocation, CommandResult } from '@deepseek-ai/dsh-commands'
import type { ScheduleCatalogEntry, ScheduleRecord, ScheduleTargetRequest, ScheduleTiming } from '@deepseek-ai/dsh-schedule'
import type {} from '@deepseek-ai/dsh-workspace'
import type { TuiPrompt } from '../definition.ts'
import { resolveUiLanguage, uiText, type UiLanguage } from '../locale/index.ts'
import { scheduleCatalog } from './schedule-catalog.ts'
import { openScheduleHistory } from './schedule-history.ts'
import { formatRelativeUntil } from '../chrome/relative-time.ts'
import { registerCommands } from './registration.ts'
import { askPrompt, choosePrompt, confirmPrompt } from '../prompt-intents.ts'

export const name = 'omdsh-command-schedule'
export const inject = ['commands', 'schedule', 'tui']

/** UTC instant rendered without locale dependence. */
export function formatInstant(iso: string): string {
  const parsed = new Date(iso)
  return Number.isNaN(parsed.getTime()) ? iso : `${parsed.toISOString().slice(0, 16).replace('T', ' ')} UTC`
}

/**
 * When a reminder fires, as a reader would ask it.
 *
 * `scheduledAt` is the committed next instant while the reminder can still fire
 * and the final one after it ends, so an ended reminder must not be described as
 * pending. A paused reminder retains its stored instant until the Host resumes it, so the
 * reading states the pause instead of hiding the instant. The absolute instant
 * stays alongside the relative one: the relative reading answers "how soon", the
 * absolute one is what a reader checks against their own clock or another zone.
 */
export function scheduleWhen(record: ScheduleRecord & { deliveryFloorEndsAt?: string }, status: 'active' | 'paused' | 'ended', now = Date.now(), language: UiLanguage = 'en'): string {
  const t = (source: string, values?: Record<string, string | number>) => uiText(language, source, values)
  const instant = record.deliveryFloorEndsAt && Date.parse(record.deliveryFloorEndsAt) > Date.parse(record.scheduledAt) ? record.deliveryFloorEndsAt : record.scheduledAt
  const at = formatInstant(status === 'ended' ? record.scheduledAt : instant)
  if (status === 'ended') return t('ended · was {time}', { time: at })
  const parsed = Date.parse(instant)
  const relative = formatRelativeUntil(parsed, now)
  const until = relative === 'due now' ? t('due now') : t('in {duration}', { duration: relative.slice(3) })
  const next = Number.isNaN(parsed) ? t('next {time}', { time: at }) : t('next {relative} · {time}', { relative: until, time: at })
  return status === 'paused' ? t('paused · {next}', { next }) : next
}

/** One-line rule summary; timing edits remain with `schedule_update`. */
export function scheduleRule(record: ScheduleRecord, language: UiLanguage = 'en'): string {
  const t = (source: string, values: Record<string, string | number>) => uiText(language, source, values)
  switch (record.kind) {
    case 'after': return t('once, {seconds}s after creation', { seconds: record.afterSeconds })
    case 'at': return t('once at {time}', { time: formatInstant(record.scheduledAt) })
    case 'every': return t('every {seconds}s', { seconds: record.everySeconds })
    case 'daily': return t('daily {time} {zone}', { time: record.time, zone: record.timeZone })
    case 'weekly': return t('weekly {days} {time} {zone}', { days: record.weekdays.join(','), time: record.time, zone: record.timeZone })
    case 'cron': return `cron ${record.expression} ${record.timeZone}`
    case 'rrule': return `rrule ${record.rrule.replace(/\r?\n/gu, ' ')}`
  }
}

/** Parse a compact duration such as `300`, `10m`, `2h`, or `1d` into positive integer seconds. */
export function parseDurationSeconds(raw: string): number | undefined {
  const match = /^(\d+)\s*([smhd]?)$/iu.exec(raw.trim())
  if (match === null) return undefined
  const value = Number(match[1])
  if (!Number.isSafeInteger(value) || value <= 0) return undefined
  const unit = (match[2] ?? 's').toLowerCase()
  const scale = unit === 'd' ? 86400 : unit === 'h' ? 3600 : unit === 'm' ? 60 : 1
  return value * scale
}

const WEEKDAY_NAMES: Readonly<Record<string, number>> = {
  mon: 1, monday: 1, '1': 1,
  tue: 2, tues: 2, tuesday: 2, '2': 2,
  wed: 3, wednesday: 3, '3': 3,
  thu: 4, thur: 4, thurs: 4, thursday: 4, '4': 4,
  fri: 5, friday: 5, '5': 5,
  sat: 6, saturday: 6, '6': 6,
  sun: 7, sunday: 7, '7': 7,
}

/** Parse comma/space-separated ISO weekdays (`1..7` or `Mon..Sun`) into unique ascending numbers. */
export function parseWeekdays(raw: string): number[] | undefined {
  const tokens = raw.trim().split(/[\s,]+/u).filter(Boolean)
  if (tokens.length === 0) return undefined
  const set = new Set<number>()
  for (const token of tokens) {
    const day = WEEKDAY_NAMES[token.toLowerCase()]
    if (day === undefined) return undefined
    set.add(day)
  }
  return [...set].sort((a, b) => a - b)
}

function normalizeWallTime(raw: string): string | undefined {
  const trimmed = raw.trim()
  if (/^\d{2}:\d{2}$/u.test(trimmed)) return `${trimmed}:00`
  if (/^\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?$/u.test(trimmed)) return trimmed
  return undefined
}

function defaultTimeZone(): string {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC'
  } catch {
    return 'UTC'
  }
}

async function promptTiming(
  ctx: Context,
  signal: AbortSignal,
  t: (source: string, values?: Record<string, string | number>) => string,
  existing?: ScheduleRecord,
): Promise<ScheduleTiming | null> {
  const zone = existing !== undefined && 'timeZone' in existing ? existing.timeZone : defaultTimeZone()
  const kind = await ctx.tui.prompt(choosePrompt({
    localize: ['actions'],
    title: t('Schedule timing'),
    question: t('Choose when this reminder should run'),
    initialValue: existing?.kind && ['after', 'every', 'daily', 'weekly', 'cron', 'at'].includes(existing.kind) ? existing.kind : 'daily',
    options: [
      { label: t('Once after delay'), value: 'after', description: t('Example: 15m, 2h, 300s') },
      { label: t('Every fixed interval'), value: 'every', description: t('Minimum 60s (example: 30m, 1h)') },
      { label: t('Daily at local time'), value: 'daily', description: `${zone} (HH:mm)` },
      { label: t('Weekly on selected days'), value: 'weekly', description: `${zone} (Mon,Wed,Fri · HH:mm)` },
      { label: t('Cron expression'), value: 'cron', description: `${zone} (5-field Vixie cron)` },
      { label: t('Once at specific date/time'), value: 'at', description: t('RFC 3339 or YYYY-MM-DD HH:mm') },
      { label: t('Cancel'), value: '@cancel' },
    ],
    signal,
  }))
  if (signal.aborted || kind === null || kind === '@cancel') return null
  if (kind === 'after') {
    const raw = await ctx.tui.prompt(askPrompt({
      title: t('Delay'),
      question: t('Run once after how long? (e.g. 15m, 2h, 300s)'),
      initialInput: existing?.kind === 'after' ? `${existing.afterSeconds}s` : '15m',
      signal,
    }))
    if (raw === null || signal.aborted) return null
    const seconds = parseDurationSeconds(raw)
    if (seconds === undefined) throw new Error(t('Invalid duration "{value}". Use a positive number with s, m, h, or d.', { value: raw }))
    return { kind: 'after', after_seconds: seconds }
  }
  if (kind === 'every') {
    const raw = await ctx.tui.prompt(askPrompt({
      title: t('Interval'),
      question: t('Repeat every how often? (minimum 60s, e.g. 30m, 1h)'),
      initialInput: existing?.kind === 'every' ? `${existing.everySeconds}s` : '30m',
      signal,
    }))
    if (raw === null || signal.aborted) return null
    const seconds = parseDurationSeconds(raw)
    if (seconds === undefined || seconds < 60) throw new Error(t('Interval must be at least 60 seconds (for example 1m, 30m, 1h).'))
    return { kind: 'every', every_seconds: seconds }
  }
  if (kind === 'daily') {
    const rawTime = await ctx.tui.prompt(askPrompt({
      title: t('Daily time'),
      question: t('Local time in {zone} (HH:mm or HH:mm:ss)', { zone }),
      initialInput: existing?.kind === 'daily' ? existing.time.slice(0, 5) : '09:00',
      signal,
    }))
    if (rawTime === null || signal.aborted) return null
    const time = normalizeWallTime(rawTime)
    if (time === undefined) throw new Error(t('Invalid time "{value}". Use HH:mm or HH:mm:ss.', { value: rawTime }))
    return { kind: 'daily', daily: { time, time_zone: zone } }
  }
  if (kind === 'weekly') {
    const rawDays = await ctx.tui.prompt(askPrompt({
      title: t('Weekdays'),
      question: t('Which days? (e.g. Mon,Wed,Fri or 1,3,5 where 1=Mon..7=Sun)'),
      initialInput: existing?.kind === 'weekly' ? existing.weekdays.join(',') : 'Mon,Wed,Fri',
      signal,
    }))
    if (rawDays === null || signal.aborted) return null
    const weekdays = parseWeekdays(rawDays)
    if (weekdays === undefined) throw new Error(t('Invalid weekdays "{value}". Use Mon..Sun or 1..7.', { value: rawDays }))
    const rawTime = await ctx.tui.prompt(askPrompt({
      title: t('Weekly time'),
      question: t('Local time in {zone} (HH:mm or HH:mm:ss)', { zone }),
      initialInput: existing?.kind === 'weekly' ? existing.time.slice(0, 5) : '09:00',
      signal,
    }))
    if (rawTime === null || signal.aborted) return null
    const time = normalizeWallTime(rawTime)
    if (time === undefined) throw new Error(t('Invalid time "{value}". Use HH:mm or HH:mm:ss.', { value: rawTime }))
    return { kind: 'weekly', weekly: { time, time_zone: zone, weekdays } }
  }
  if (kind === 'cron') {
    const expression = await ctx.tui.prompt(askPrompt({
      title: t('Cron expression'),
      question: t('Five-field cron expression in {zone} (min hour dom month dow)', { zone }),
      initialInput: existing?.kind === 'cron' ? existing.expression : '0 9 * * 1-5',
      signal,
    }))
    if (expression === null || expression.trim() === '' || signal.aborted) return null
    return { kind: 'cron', cron: { expression: expression.trim(), time_zone: zone } }
  }
  const rawAt = await ctx.tui.prompt(askPrompt({
    title: t('Scheduled instant'),
    question: t('Date and time (YYYY-MM-DD HH:mm in {zone}, or RFC 3339)', { zone }),
    initialInput: existing?.kind === 'at' ? existing.scheduledAt : '',
    signal,
  }))
  if (rawAt === null || rawAt.trim() === '' || signal.aborted) return null
  const localMatch = /^(\d{4}-\d{2}-\d{2})\s+(\d{2}:\d{2}(?::\d{2}(?:\.\d{1,3})?)?)$/u.exec(rawAt.trim())
  if (localMatch !== null) {
    const time = normalizeWallTime(localMatch[2]!)
    if (time === undefined) throw new Error(t('Invalid time "{value}". Use HH:mm or HH:mm:ss.', { value: localMatch[2]! }))
    return { kind: 'at', at: { date: localMatch[1]!, time, time_zone: zone } }
  }
  return { kind: 'at', at: rawAt.trim() }
}

const text = (ctx: Context, source: string, values?: Record<string, string | number>): string => uiText(resolveUiLanguage(ctx.tui.prefs().uiLanguage), source, values)
const list = { allowCustom: false, notify: false } as const
const failure = (error: unknown): string => error instanceof Error ? error.message : String(error)
type Catalog = ReturnType<typeof scheduleCatalog>

function blocked(ctx: Context, record: ScheduleCatalogEntry, action: string): string | undefined {
  if (record.executionActive) return 'This task is queued or running. Manage its execution in the destination conversation.'
  if (action === 'run') {
    if (record.target.kind === 'session' && ctx.get('workspaceRegistry')?.archivedSessionIds.includes(record.target.sessionId)) return 'The destination conversation is archived. Restore it before running this task.'
    if (record.deliveryFloorEndsAt && Date.parse(record.deliveryFloorEndsAt) > Date.now()) return text(ctx, 'Run now is available after {time}.', { time: formatInstant(record.deliveryFloorEndsAt) })
  }
  return undefined
}

async function manage(ctx: Context, invocation: CommandInvocation, catalog: Catalog, id: string): Promise<void> {
  const { signal } = invocation
  const t = (source: string, values?: Record<string, string | number>): string => text(ctx, source, values)
  let diagnostic = '', initialValue = 'history', rows: NonNullable<TuiPrompt['options']> = [], rowsKey = ''
  const current = () => catalog.snapshot().entries.find(entry => entry.id === id)
  const detail = (): string => {
    const snapshot = catalog.snapshot(), record = current(), language = resolveUiLanguage(ctx.tui.prefs().uiLanguage)
    return [
      ...(record ? [record.title, scheduleRule(record, language), scheduleWhen(record, record.status, Date.now(), language), record.prompt,
        ...(record.executionActive ? [t(blocked(ctx, record, 'edit')!)] : []),
        ...(!record.executionActive && record.deliveryFloorEndsAt && Date.parse(record.deliveryFloorEndsAt) > Date.now() ? [t(blocked(ctx, record, 'run')!)] : []),
      ] : [t('This reminder no longer exists.')]),
      ...(snapshot.error ? [t('Could not refresh scheduled tasks. Showing the last loaded state; refresh before making changes.')] : []), diagnostic,
    ].filter(Boolean).join('\n')
  }
  const options = (): NonNullable<TuiPrompt['options']> => {
    const record = current(), unavailable = catalog.snapshot().error || record === undefined
    const busy = unavailable || record.executionActive === true
    const runReason = record && blocked(ctx, record, 'run')
    // Retain row identity when only the countdown changes.
    const key = JSON.stringify([unavailable, busy, record?.status, runReason, resolveUiLanguage(ctx.tui.prefs().uiLanguage)])
    if (key === rowsKey) return rows
    rowsKey = key
    rows = [
      { label: t('View delivery history'), value: 'history', disabled: !record },
      { label: t(record?.status === 'active' ? 'Pause reminder' : 'Resume reminder'), value: record?.status === 'active' ? 'pause' : 'resume', disabled: busy || record?.status === 'ended' },
      { label: t('Run now'), value: 'run', disabled: busy || Boolean(record?.target.kind === 'session' && ctx.get('workspaceRegistry')?.archivedSessionIds.includes(record.target.sessionId)),
        description: runReason ? t(runReason) : t('Deliver the instruction now without moving the scheduled occurrence.') },
      { label: t('Edit name'), value: 'title', disabled: busy },
      { label: t('Edit instruction'), value: 'prompt', disabled: busy },
      { label: t('Edit schedule'), value: 'timing', disabled: busy },
      { label: t('Delete reminder'), value: 'delete', disabled: busy },
      { label: t('Refresh'), value: 'refresh' }, { label: t('Back'), value: 'back' },
    ]
    return rows
  }
  while (!signal.aborted) {
    const action = await ctx.tui.prompt({ ...list, title: t('Scheduled task'), question: t('Manage this reminder'), detail: detail(), refreshDocument: detail,
      options: options(), refreshOptions: options, initialValue, signal })
    if (signal.aborted || action == null || action === 'back') return
    initialValue = action
    if (action === 'refresh') { diagnostic = ''; await catalog.refresh(); continue }
    await catalog.refresh()
    if (signal.aborted) return
    if (catalog.snapshot().error) continue
    const record = current()
    if (!record) continue
    if (action === 'history') { await openScheduleHistory(ctx, record, signal); continue }
    const reason = blocked(ctx, record, action)
    if (reason) { diagnostic = t(reason); continue }
    if (!['run', 'pause', 'resume', 'title', 'prompt', 'timing', 'delete'].includes(action)) continue
    try {
      if (action === 'run') {
        const result = await ctx.schedule.run({ id: record.id }, signal)
        if (signal.aborted) return
        diagnostic = 'code' in result ? t(result.code === 'schedule_not_found' ? 'This reminder no longer exists.' : 'The task is already queued, running, or waiting for its minimum run interval.')
          : t('Instruction delivered. This does not mean model execution has completed.')
      } else {
        let patch: { active?: boolean; title?: string; prompt?: string; timing?: ScheduleTiming } = {}
        if (action === 'pause' || action === 'resume') {
          if ((action === 'pause' && record.status !== 'active') || (action === 'resume' && record.status !== 'paused')) continue
          patch = { active: action === 'resume' }
        } else if (action === 'delete') {
          const confirm = await confirmPrompt(request => ctx.tui.prompt(request), { title: t('Delete reminder'), question: t('Delete “{title}” and its saved delivery records?', { title: record.title }),
            detail: t('Sessions and messages already delivered are retained.'), acceptLabel: t('Delete reminder'), cancelLabel: t('Keep reminder'), signal })
          if (!confirm || signal.aborted) continue
        } else if (action === 'timing') {
          const timing = await promptTiming(ctx, signal, t, record)
          if (timing === null || signal.aborted) continue
          patch = { timing }
        } else {
          const value = await ctx.tui.prompt(askPrompt({ title: t(action === 'title' ? 'Reminder name' : 'Reminder instruction'), question: t(action === 'title' ? 'Rename this reminder' : 'What should the reminder say?'),
            initialInput: action === 'title' ? record.title : record.prompt, signal }))
          if (value === null || signal.aborted) continue
          patch = action === 'title' ? { title: value } : { prompt: value }
        }
        // A confirmation or editor can outlive the displayed state. Preserve its CAS baseline.
        await catalog.refresh()
        if (signal.aborted) return
        const latest = current()
        if (catalog.snapshot().error || !latest) continue
        if (latest.executionActive) { diagnostic = t(blocked(ctx, latest, action)!); continue }
        const result = await ctx.schedule.edit({ id: record.id, expectedUpdatedAt: record.updatedAt ?? null,
          ...(action === 'delete' ? { action: 'delete' as const } : { action: 'update' as const, patch }) }, invocation.agent.session.id, signal)
        if (signal.aborted) return
        if ('code' in result) diagnostic = t(result.code === 'schedule_not_found' ? 'This reminder no longer exists.' : 'The reminder changed elsewhere. Review its current state and retry.')
        else if ('deleted' in result) {
          ctx.tui.notice(t('Deleted reminder “{title}”.', { title: record.title }), { transient: true })
          await catalog.refresh()
          return
        } else {
          diagnostic = t(action === 'pause' ? 'Reminder paused.' : action === 'resume' ? 'Reminder resumed.' : 'Reminder updated.')
          if (action === 'pause') initialValue = 'resume'
          if (action === 'resume') initialValue = 'pause'
        }
      }
    } catch (error) {
      if (signal.aborted) return
      diagnostic = t('Could not complete the task action: {error}', { error: failure(error) })
    }
    // An acknowledged write stays successful even if this read fails.
    await catalog.refresh()
  }
}

async function createReminder(
  ctx: Context,
  invocation: CommandInvocation,
  catalog: Catalog,
  t: (source: string, values?: Record<string, string | number>) => string,
): Promise<string | undefined> {
  const { signal } = invocation
  const title = await ctx.tui.prompt(askPrompt({
    title: t('New reminder'),
    question: t('Reminder name'),
    signal,
  }))
  if (title === null || title.trim() === '' || signal.aborted) return undefined
  const promptText = await ctx.tui.prompt(askPrompt({
    title: t('New reminder'),
    question: t('What instruction should be delivered when this reminder fires?'),
    signal,
  }))
  if (promptText === null || promptText.trim() === '' || signal.aborted) return undefined
  const timing = await promptTiming(ctx, signal, t)
  if (timing === null || signal.aborted) return undefined
  const targetChoice = await ctx.tui.prompt(choosePrompt({
    localize: ['actions'],
    title: t('Delivery target'),
    question: t('Where should this reminder deliver?'),
    initialValue: 'session',
    options: [
      { label: t('This session'), value: 'session', description: t('Deliver back into the current conversation') },
      { label: t('New session (reused)'), value: 'new_once', description: t('Create one dedicated session on first delivery') },
      { label: t('Fresh session each run'), value: 'new', description: t('Start a new session every time it fires') },
      { label: t('Cancel'), value: '@cancel' },
    ],
    signal,
  }))
  if (targetChoice === null || targetChoice === '@cancel' || signal.aborted) return undefined
  const target: ScheduleTargetRequest = targetChoice === 'session'
    ? { kind: 'session', sessionId: invocation.agent.session.id }
    : targetChoice === 'new'
      ? { kind: 'new' }
      : { kind: 'new_once' }
  const created = await ctx.schedule.create({
    title: title.trim(),
    prompt: promptText.trim(),
    timing,
    target,
  }, invocation.agent.session.id, signal)
  await catalog.refresh()
  return t('Created reminder “{title}”.', { title: created.title })
}

export async function scheduleCommand(ctx: Context, invocation: CommandInvocation): Promise<CommandResult> {
  if (invocation.rawInput.trim() !== '') return { kind: 'error', text: 'Usage: /schedule' }
  const { signal } = invocation, catalog = scheduleCatalog(ctx, invocation.agent.session.id, signal)
  const t = (source: string, values?: Record<string, string | number>): string => text(ctx, source, values)
  const browse = createPromptBrowser(request => ctx.tui.prompt(request))
  let rows: NonNullable<TuiPrompt['options']> = [], key = '', selected = '', noticeText = ''
  const options = (): NonNullable<TuiPrompt['options']> => {
    const { entries, error } = catalog.snapshot(), language = resolveUiLanguage(ctx.tui.prefs().uiLanguage)
    const next = [
      ...entries.map(record => ({ label: record.title, value: record.id, description: scheduleWhen(record, record.status, Date.now(), language),
        badge: { label: t(record.executionActive ? 'Queued or running' : record.status === 'active' ? 'Active' : record.status === 'paused' ? 'Paused' : 'Ended'), tone: 'muted' as const } })),
      ...(error ? [{ label: t('Could not load scheduled tasks. Refresh to retry.'), value: '@error', disabled: true }] : []),
      ...(typeof ctx.schedule.create === 'function' ? [{ label: t('Create reminder…'), value: '@create' }] : []),
      { label: t('Refresh'), value: '@refresh' },
    ]
    const nextKey = JSON.stringify(next)
    if (nextKey !== key) { key = nextKey; rows = next }
    return rows
  }
  const listDetail = (): string => {
    const snapshot = catalog.snapshot()
    const base = snapshot.error ? t('Could not refresh scheduled tasks. Showing the last loaded state; refresh before making changes.')
      : snapshot.entries.length ? '' : t('No scheduled tasks in this session. Choose Create reminder or ask the agent to create one.')
    return [base, noticeText].filter(Boolean).join('\n')
  }
  try {
    await catalog.refresh()
    while (!signal.aborted) {
      const answer = await browse({ ...list, title: t('Scheduled tasks'), question: t('Reminders involving this session'), filterable: true,
        detail: listDetail(), refreshDocument: listDetail,
        options: options(), refreshOptions: options, ...(selected ? { initialValue: selected } : {}), signal })
      if (signal.aborted || answer == null) break
      noticeText = ''
      if (answer === '@refresh') { await catalog.refresh(); continue }
      if (answer === '@create') {
        try {
          noticeText = (await createReminder(ctx, invocation, catalog, t)) ?? ''
        } catch (error) {
          if (!signal.aborted) noticeText = t('Could not create reminder: {error}', { error: failure(error) })
        }
        continue
      }
      if (answer === '@error') continue
      selected = answer
      await catalog.refresh()
      if (!signal.aborted && !catalog.snapshot().error && catalog.snapshot().entries.some(record => record.id === answer)) await manage(ctx, invocation, catalog, answer)
    }
    return { kind: 'success' }
  } finally { catalog.dispose() }
}

export function apply(ctx: Context): void {
  registerCommands(ctx, [{ name: 'schedule', description: 'Manage scheduled reminders and delivery history', handler: async invocation => {
    try { return await scheduleCommand(ctx, invocation) }
    catch (error) { return { kind: 'error', text: invocation.signal.aborted ? text(ctx, 'Scheduled task action cancelled.') : failure(error) } }
  } }], 'omdsh schedule command')
}
