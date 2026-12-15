/** Read-only Timeline task tree, report reader, and checkpoint transfer controls. */

import { randomUUID } from 'node:crypto'
import { open, writeFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { resolve } from 'node:path'
import type { Context } from '@deepseek-ai/cordis'
import type { Agent } from '@deepseek-ai/dsh-agent'
import type { TuiPrompt, TuiService } from '../definition.ts'
import { askPrompt } from '../prompt-intents.ts'
import { createPromptBrowser } from '../runtime/prompt-browser.ts'
import { readReference } from '../runtime/reference-reader.ts'
import { resolveUiLanguage, uiTextScoped, type UiLanguage } from '../locale/index.ts'
import { currentWorkingDirectory } from './working-directory.ts'
import {
  activeTimelineTree,
  timelineMeasures,
  timelineService,
  type TimelineAnnotationRecord,
  type TimelineMeasure,
  type TimelineReportRecord,
  type TimelineTaskRecord,
  type TimelineTreeRecord,
  type TimelineViewRecord,
} from './timeline-status.ts'

export const TIMELINE_CHECKPOINT_BYTES = 2 * 1024 * 1024

const STATUS_MARK: Record<TimelineTaskRecord['status'], string> = {
  pending: '○',
  active: '●',
  paused: '⏸',
  blocked: '✗',
  done: '✓',
  retired: '·',
}

const LEVEL_LABEL = ['15m', '1h', '4h', '12h', '24h']

function formatTimestamp(time: number): string {
  return new Date(time).toISOString().slice(0, 16).replace('T', ' ')
}

function formatDuration(ms: number): string {
  const minutes = Math.max(0, Math.round(ms / 60_000))
  if (minutes < 1) return '<1m'
  if (minutes < 60) return `${minutes}m`
  const hours = Math.floor(minutes / 60)
  const rest = minutes % 60
  return rest === 0 ? `${hours}h` : `${hours}h ${rest}m`
}

function percent(value: number): string {
  return value >= 1 ? '100%' : `${Math.min(99, Math.floor(value * 100))}%`
}

function taskProgress(task: TimelineTaskRecord, measures: ReadonlyMap<string | null, TimelineMeasure>): string {
  const measure = measures.get(task.id)
  return percent(measure?.progress ?? (task.status === 'done' ? 1 : task.done[0] / task.done[1]))
}

/** Format one task's read-only detail document. */
export function formatTimelineTaskDetail(
  tree: TimelineTreeRecord,
  task: TimelineTaskRecord,
  measures: ReadonlyMap<string | null, TimelineMeasure>,
  annotations: readonly TimelineAnnotationRecord[],
  language: UiLanguage = 'en',
): string {
  const t = (source: string, values?: Readonly<Record<string, string | number>>): string => uiTextScoped(language, 'timeline', source, values)
  const relevant = annotations.filter(note => note.target.kind === 'tree' && note.target.tree === tree.id
    || note.target.kind === 'task' && note.target.tree === tree.id && note.target.task === task.id)
  const lines = [
    `## ${task.title}`,
    `${t('Status')}: ${task.status} · ${t('Progress')}: ${taskProgress(task, measures)} · ${t('Weight')}: ${task.timeShare}${task.priority === null ? '' : ` · ${task.priority}`}`,
    ...(task.description === '' ? [] : ['', task.description]),
    ...(task.note === '' ? [] : ['', `${t('Result / note')}: ${task.note}`]),
    ...(task.details === '' ? [] : ['', task.details]),
  ]
  if (relevant.length > 0) {
    lines.push('', `### ${t('Discussion')}`)
    for (const note of relevant) {
      lines.push(`- ${note.text}${note.reply === null ? '' : `\n  ↳ ${note.reply.text}`}`)
    }
  }
  if (task.history.length > 0) {
    lines.push('', `### ${t('History')}`)
    for (const item of [...task.history].reverse().slice(0, 20)) {
      lines.push(`- ${formatTimestamp(item.at)} · ${item.title} · ${item.status} · ${percent(item.progress)}${item.note === '' ? '' : ` · ${item.note}`}`)
    }
  }
  return lines.join('\n')
}

/** Format one saved report's read-only detail document. */
export function formatTimelineReportDetail(
  view: TimelineViewRecord,
  report: TimelineReportRecord,
  language: UiLanguage = 'en',
): string {
  const t = (source: string, values?: Readonly<Record<string, string | number>>): string => uiTextScoped(language, 'timeline', source, values)
  const section = (title: string, rows: readonly string[]): string[] => rows.length === 0 ? [] : [`### ${title}`, ...rows.map(row => `- ${row}`), '']
  const children = report.children.map(id => view.reports.find(item => item.id === id)).filter((item): item is TimelineReportRecord => item !== undefined)
  return [
    `## ${t('Timeline report')} · ${t('Level {level}', { level: report.level + 1 })}`,
    `${formatTimestamp(report.start)} → ${formatTimestamp(report.end)} · ${formatDuration(report.end - report.start)}`,
    `${t('Tool calls')}: ${report.toolCount} · ${report.source === 'no-activity' ? t('No activity') : t('Model summary')}${report.workMs === undefined ? '' : ` · ${t('Work')}: ${formatDuration(report.workMs)}`}`,
    '',
    ...section(t('Progress'), report.summary.progress),
    ...section(t('Uncertainties'), report.summary.uncertainties),
    ...section(t('User actions'), report.summary.userActions),
    ...(children.length === 0 ? [] : [`### ${t('Included reports')}`, ...children.map(child => `- ${t('Level {level}', { level: child.level + 1 })} · ${formatTimestamp(child.start)} → ${formatTimestamp(child.end)} · ${child.summary.progress[0] ?? ''}`)]),
  ].join('\n').trimEnd()
}

/** Serialize one tree and its ordinary user discussions as a portable checkpoint. */
export function timelineCheckpointText(
  tree: TimelineTreeRecord,
  annotations: readonly TimelineAnnotationRecord[],
  now: number,
  sessionId: string,
): string {
  const parents = new Set(tree.tasks.filter(task => task.status !== 'retired').map(task => task.parent))
  const done = tree.tasks.every(task => task.status === 'done' || task.status === 'retired')
  const end = done ? Math.max(tree.createdAt, ...tree.tasks.map(task => task.updatedAt)) : now
  const discussions = annotations
    .filter(note => note.control === undefined && note.target.kind !== 'report' && note.target.tree === tree.id)
    .map(note => ({
      ...(note.target.kind === 'task' ? { task: note.target.task } : {}),
      text: note.text,
      createdAt: note.createdAt,
      ...(note.reply === null ? {} : { reply: note.reply }),
    }))
  const payload = {
    format: 'dsh-timeline-tree',
    version: 1,
    title: tree.title,
    ...(tree.description === '' ? {} : { description: tree.description }),
    elapsedMs: Math.max(0, end - tree.createdAt),
    metadata: {
      plugin: '@deepseek-ai/dsh-timeline',
      exportedAt: new Date(now).toISOString(),
      sourceSessionId: sessionId,
      sourceTreeId: tree.id,
      treeCreatedAt: new Date(tree.createdAt).toISOString(),
      lastTaskUpdatedAt: new Date(Math.max(tree.createdAt, ...tree.tasks.map(task => task.updatedAt))).toISOString(),
    },
    tasks: tree.tasks.map(task => ({
      id: task.id,
      title: task.title,
      ...(task.parent === null ? {} : { parent: task.parent }),
      ...(task.description === '' ? {} : { description: task.description }),
      ...(parents.has(task.id) || task.status === 'pending' ? {} : { status: task.status }),
      ...(parents.has(task.id) || (task.done[0] === 0 && task.done[1] === 1) ? {} : { done: task.done }),
      ...(task.timeShare === 1 ? {} : { weight: task.timeShare }),
      ...(task.note === '' ? {} : { note: task.note }),
      ...(task.details === '' ? {} : { details: task.details }),
      ...(task.priority === null ? {} : { priority: task.priority }),
      ...(task.history.length === 0 ? {} : { history: task.history }),
    })),
    ...(discussions.length === 0 ? {} : { discussions }),
  }
  return JSON.stringify(payload, undefined, 2) + '\n'
}

function sanitizeFileName(title: string): string {
  return title.replace(/[<>:"/\\|?*\u0000-\u001f]/gu, '-').trim().slice(0, 80) || 'timeline'
}

function resolveUserPath(ctx: Context, agent: Agent, raw: string): string {
  const expanded = raw.startsWith('~/') || raw.startsWith('~\\') ? homedir() + raw.slice(1) : raw
  return resolve(currentWorkingDirectory(ctx, agent.session), expanded)
}

async function importCheckpoint(
  ctx: Context,
  prompt: (request: TuiPrompt) => Promise<string | null>,
  agent: Agent,
  signal: AbortSignal,
  language: UiLanguage,
): Promise<string> {
  const t = (source: string): string => uiTextScoped(language, 'timeline', source)
  if (agent.status !== 'idle') return t('Wait for the current turn to finish, or stop it before importing a task tree.')
  const answer = await prompt({ ...askPrompt({ localize: ['title', 'question'], title: t('Import Timeline checkpoint'), question: t('Path to a .timeline.json file') }), dismissLabel: t('Back') })
  if (answer === null || answer.trim() === '' || signal.aborted) return ''
  const raw = answer.trim().replace(/^(?:"(.*)"|'(.*)')$/u, '$1$2')
  try {
    const handle = await open(resolveUserPath(ctx, agent, raw), 'r')
    try {
      const stat = await handle.stat()
      if (!stat.isFile()) return t('Timeline checkpoint must be a regular file.')
      if (stat.size > TIMELINE_CHECKPOINT_BYTES) return t('Timeline checkpoint exceeds 2 MiB.')
      const buffer = Buffer.alloc(stat.size)
      let offset = 0
      while (offset < stat.size) {
        const read = await handle.read(buffer, offset, stat.size - offset, offset)
        if (read.bytesRead === 0) break
        offset += read.bytesRead
      }
      const content = new TextDecoder('utf-8', { fatal: true }).decode(buffer.subarray(0, offset))
      const service = timelineService(ctx)
      if (service === undefined) return t('Timeline is not mounted in this profile.')
      await service.edit({ action: 'import', sessionId: agent.session.id, id: randomUUID(), content, copy: false, continue: false })
      return t('Imported timeline checkpoint.')
    } finally {
      await handle.close()
    }
  } catch (error) {
    return error instanceof Error ? error.message : String(error)
  }
}

async function exportCheckpoint(
  ctx: Context,
  prompt: (request: TuiPrompt) => Promise<string | null>,
  agent: Agent,
  tree: TimelineTreeRecord,
  view: TimelineViewRecord,
  signal: AbortSignal,
  language: UiLanguage,
): Promise<string> {
  const t = (source: string, values?: Readonly<Record<string, string | number>>): string => uiTextScoped(language, 'timeline', source, values)
  const fallback = `${sanitizeFileName(tree.title)}.timeline.json`
  const answer = await prompt({ ...askPrompt({ localize: ['title', 'question'], title: t('Export task tree'), question: t('Save to file'), initialInput: fallback }), dismissLabel: t('Back') })
  if (answer === null || answer.trim() === '' || signal.aborted) return ''
  const raw = answer.trim().replace(/^(?:"(.*)"|'(.*)')$/u, '$1$2')
  const text = timelineCheckpointText(tree, view.annotations, Date.now(), agent.session.id)
  if (Buffer.byteLength(text, 'utf8') > TIMELINE_CHECKPOINT_BYTES) return t('Timeline checkpoint exceeds 2 MiB.')
  const path = resolveUserPath(ctx, agent, raw)
  try {
    await writeFile(path, text, { encoding: 'utf8', flag: 'wx' })
    return t('Exported timeline checkpoint to {path}.', { path })
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'EEXIST') return t('The destination already exists; choose another path.')
    return error instanceof Error ? error.message : String(error)
  }
}

/** Open the read-only Timeline panel for one live session. */
export async function openTimelineControls(ctx: Context, tui: TuiService, agent: Agent, outerSignal: AbortSignal): Promise<void> {
  const lifetime = new AbortController()
  const signal = AbortSignal.any([outerSignal, lifetime.signal])
  const languageForNotice = resolveUiLanguage(tui.prefs?.().uiLanguage)
  const service = timelineService(ctx)
  if (service === undefined) {
    tui.notice?.(uiTextScoped(languageForNotice, 'timeline', 'Timeline is not enabled in this profile.'))
    return
  }
  const prompt = (request: TuiPrompt): Promise<string | null> => tui.prompt({
    ...request, signal, notify: false, onSuperseded: () => lifetime.abort(),
  })
  const browse = createPromptBrowser(prompt)
  const referenceSurface = {
    prompt,
    ...(tui.copyText === undefined ? {} : { copyText: (text: string, label?: string) => tui.copyText!(text, label) }),
  }
  let selectedTree: string | undefined
  let diagnostic = ''
  try {
  while (!signal.aborted) {
    const language = resolveUiLanguage(tui.prefs?.().uiLanguage)
    const t = (source: string, values?: Readonly<Record<string, string | number>>): string => uiTextScoped(language, 'timeline', source, values)
    const state = service.stateOf(agent.session)
    const view = state.view
    const tree = view.trees.find(candidate => candidate.id === selectedTree)
      ?? activeTimelineTree(view)
      ?? view.trees.find(candidate => candidate.tasks.some(task => task.status !== 'retired'))
    if (tree === undefined) {
      const action = await browse({
        localize: ['title', 'question', 'options'], title: 'Timeline', question: t('No task tree is recorded in this session'),
        detail: [view.error ?? '', t('Import a saved .timeline.json checkpoint or ask the agent to start a task tree.'), diagnostic].filter(Boolean).join('\n\n'),
        options: [{ label: t('Import checkpoint'), value: 'import' }, { label: t('Back'), value: 'back' }],
      })
      if (action === null || action === 'back' || signal.aborted) return
      diagnostic = action === 'import' ? await importCheckpoint(ctx, prompt, agent, signal, language) : ''
      continue
    }
    const measures = timelineMeasures(tree.tasks)
    const tasks = tree.tasks.filter(task => task.status !== 'retired')
    const root = measures.get(null)
    const leaves = tasks.filter(task => !tasks.some(other => other.parent === task.id))
    const completed = leaves.filter(task => (measures.get(task.id)?.status ?? task.status) === 'done').length
    const taskOptions = tasks.map(task => ({
      label: `${STATUS_MARK[task.status]} ${task.title}${task.priority === null ? '' : ` · ${task.priority}`}`,
      value: `task:${task.id}`,
      ...(task.parent !== null && tasks.some(other => other.id === task.parent) ? { parentValue: `task:${task.parent}` } : {}),
      description: [task.status, taskProgress(task, measures), task.note].filter(Boolean).join(' · '),
      ...(task.description === '' && task.details === '' ? {} : { preview: task.details === '' ? task.description : task.details }),
    }))
    const detail = [
      diagnostic,
      view.error ?? '',
      tree.description,
      `${t('Progress')}: ${percent(root?.progress ?? 0)} · ${completed}/${leaves.length} ${t('tasks')} · ${t('Reports')}: ${view.reports.length}`,
      t('Enter a task to read it. Esc closes this panel.'),
    ].filter(Boolean).join('\n')
    const choice = await browse({
      localize: ['title', 'question', 'options'], title: 'Timeline', question: tree.title,
      detail, filterable: tasks.length > 6,
      options: [
        ...taskOptions,
        ...(view.trees.length > 1 ? [{ label: t('Switch task tree') + ` · ${view.trees.length}`, value: 'trees' }] : []),
        ...(view.reports.length > 0 ? [{ label: `${t('Reports')} · ${view.reports.length}`, value: 'reports' }] : []),
        { label: t('Import checkpoint'), value: 'import' },
        { label: t('Export task tree'), value: 'export' },
      ],
    })
    if (choice === null || signal.aborted) return
    diagnostic = ''
    if (choice === 'import') { diagnostic = await importCheckpoint(ctx, prompt, agent, signal, language); continue }
    if (choice === 'export') { diagnostic = await exportCheckpoint(ctx, prompt, agent, tree, view, signal, language); continue }
    if (choice === 'trees') {
      const picked = await browse({
        localize: ['title', 'question', 'options'], title: t('Task trees'), question: t('Choose task tree'),
        options: [
          ...view.trees.map(candidate => ({
            label: candidate.title, value: candidate.id,
            description: `${candidate.tasks.filter(task => task.status !== 'retired').length} ${t('tasks')}${candidate.id === view.activeTreeId ? ` · ${t('active')}` : ''}`,
          })),
          { label: t('Back'), value: 'back' },
        ],
      })
      if (picked !== null && picked !== 'back' && view.trees.some(candidate => candidate.id === picked)) selectedTree = picked
      continue
    }
    if (choice === 'reports') {
      while (!signal.aborted) {
        const picked = await browse({
          localize: ['title', 'question', 'options'], title: `${t('Timeline')} · ${t('Reports')}`, question: tree.title,
          detail: diagnostic || t('Saved reports are read-only. Timed report generation stays off unless enabled in plugin settings.'),
          filterable: view.reports.length > 8,
          options: [
            ...view.reports.toSorted((left, right) => right.end - left.end).map(report => ({
              label: `${LEVEL_LABEL[report.level] ?? `L${report.level + 1}`} · ${formatTimestamp(report.start)} → ${formatTimestamp(report.end)}`,
              value: `report:${report.id}`,
              description: [report.source === 'no-activity' ? t('No activity') : t('Model summary'), `${report.toolCount} ${t('tool calls')}`, report.summary.progress[0] ?? ''].filter(Boolean).join(' · '),
            })),
            { label: t('Back'), value: 'back' },
          ],
        })
        if (picked === null || picked === 'back' || signal.aborted) break
        if (!picked.startsWith('report:')) continue
        const report = view.reports.find(item => item.id === picked.slice(7))
        if (report !== undefined) await readReference(referenceSurface, `${tree.title} · ${t('Timeline report')}`, formatTimelineReportDetail(view, report, language), signal)
      }
      continue
    }
    if (choice.startsWith('task:')) {
      const task = tree.tasks.find(item => item.id === choice.slice(5))
      if (task !== undefined) await readReference(referenceSurface, `${tree.title} · ${task.title}`, formatTimelineTaskDetail(tree, task, measures, view.annotations, language), signal)
    }
  }
  } finally {
    lifetime.abort()
  }
}
