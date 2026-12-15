/** Read-only Timeline projection helpers consumed by terminal chrome and controls. */

import type { Context } from '@deepseek-ai/cordis'
import type { Session } from '@deepseek-ai/dsh-session'
import type { TuiTimelineStatus } from '../definition.ts'

export type TimelineTaskStatus = 'pending' | 'active' | 'paused' | 'blocked' | 'done' | 'retired'
export type TimelinePriority = 'P0' | 'P1' | 'P2' | 'P3' | null

export interface TimelineTaskRevision {
  readonly parent: string | null
  readonly title: string
  readonly description: string
  readonly status: TimelineTaskStatus
  readonly progress: number
  readonly done: readonly [number, number]
  readonly note: string
  readonly details: string
  readonly priority: TimelinePriority
  readonly at: number
  readonly previousProgress: number | null
  readonly weight?: number
}

export interface TimelineTaskRecord {
  readonly id: string
  readonly parent: string | null
  readonly title: string
  readonly description: string
  readonly status: TimelineTaskStatus
  readonly done: readonly [number, number]
  readonly timeShare: number
  readonly remaining: number | null
  readonly mode: 'serial' | 'parallel'
  readonly note: string
  readonly details: string
  readonly priority: TimelinePriority
  readonly createdAt: number
  readonly updatedAt: number
  readonly history: readonly TimelineTaskRevision[]
}

export interface TimelineTreeRecord {
  readonly id: string
  readonly title: string
  readonly description: string
  readonly tasks: readonly TimelineTaskRecord[]
  readonly createdAt: number
  readonly lastTaskUpdate?: number
}

export interface TimelineSummaryRecord {
  readonly progress: readonly string[]
  readonly uncertainties: readonly string[]
  readonly userActions: readonly string[]
}

export interface TimelineReportRecord {
  readonly id: string
  readonly level: number
  readonly start: number
  readonly end: number
  readonly createdAt?: number
  readonly policy: string
  readonly children: readonly string[]
  readonly source: 'model' | 'no-activity'
  readonly toolCount: number
  readonly covered: number
  readonly workMs?: number
  readonly summary: TimelineSummaryRecord
}

export interface TimelineAnnotationRecord {
  readonly id: string
  readonly target: { readonly kind: 'tree' | 'task' | 'report'; readonly tree?: string; readonly task?: string; readonly report?: string }
  readonly text: string
  readonly createdAt: number
  readonly reply: { readonly text: string; readonly createdAt: number } | null
  readonly control?: unknown
}

export interface TimelineViewRecord {
  readonly trees: readonly TimelineTreeRecord[]
  readonly annotations: readonly TimelineAnnotationRecord[]
  readonly activeTreeId: string | null
  readonly reports: readonly TimelineReportRecord[]
  readonly error: string | null
}

export interface TimelineStateRecord {
  readonly view: TimelineViewRecord
}

export interface TimelineService {
  stateOf(session: Session): TimelineStateRecord
  available(session: Session): boolean
  edit(input: Record<string, unknown>): Promise<unknown>
}

/** Read the Timeline service when the optional plugin is mounted. */
export function timelineService(ctx: Context): TimelineService | undefined {
  const value: unknown = typeof ctx.get === 'function' ? ctx.get('timeline' as never) : undefined
  return value !== null && typeof value === 'object' && 'stateOf' in value ? value as TimelineService : undefined
}

export interface TimelineMeasure {
  progress: number
  status: TimelineTaskStatus
  remaining: number | null
}

/**
 * Weighted progress by task id, including the virtual root at null.
 * Mirrors the Harness Timeline task measurement without mutating task records.
 * @param tasks - task records of one tree.
 * @returns measured progress and derived status by task id.
 */
export function timelineMeasures(tasks: readonly TimelineTaskRecord[]): ReadonlyMap<string | null, TimelineMeasure> {
  const children = new Map<string | null, TimelineTaskRecord[]>()
  for (const task of tasks) {
    if (task.status === 'retired') continue
    const siblings = children.get(task.parent) ?? []
    siblings.push(task)
    children.set(task.parent, siblings)
  }
  const result = new Map<string | null, TimelineMeasure>()
  const visit = (id: string | null, mode: 'serial' | 'parallel'): TimelineMeasure | undefined => {
    const rows = children.get(id)
    if (rows === undefined) return undefined
    const values = rows.map(task => {
      const child = visit(task.id, task.mode)
      const value: TimelineMeasure = child ?? {
        progress: task.status === 'done' ? 1 : task.done[0] / task.done[1],
        status: task.status,
        remaining: task.status === 'done' ? 0 : task.remaining,
      }
      result.set(task.id, value)
      return { task, value }
    })
    const largest = Math.max(...rows.map(task => task.timeShare))
    const total = values.reduce((sum, { task }) => sum + task.timeShare / largest, 0)
    const states = values.map(({ value }) => value.status)
    const status: TimelineTaskStatus = states.every(state => state === 'done')
      ? 'done'
      : states.includes('active') ? 'active'
        : states.includes('blocked') ? 'blocked'
          : states.includes('paused') ? 'paused' : 'pending'
    const progress = status === 'done'
      ? 1
      : Math.min(0.9999, values.reduce((sum, { task, value }) => sum + (task.timeShare / largest) * value.progress, 0) / total)
    const durations = values.map(({ value }) => value.remaining ?? 0)
    const measure: TimelineMeasure = {
      progress,
      status,
      remaining: values.some(({ value }) => value.remaining === null)
        ? null
        : mode === 'parallel' ? Math.max(...durations) : durations.reduce((sum, duration) => sum + duration, 0),
    }
    result.set(id, measure)
    return measure
  }
  visit(null, 'serial')
  return result
}

/** Active or most useful task tree of one session, when it has any visible task. */
export function activeTimelineTree(view: TimelineViewRecord): TimelineTreeRecord | undefined {
  const active = view.trees.find(tree => tree.id === view.activeTreeId) ?? view.trees[0]
  if (active === undefined) return undefined
  return active.tasks.some(task => task.status !== 'retired') ? active : undefined
}

/** Summarize the active Timeline tree for the one-line progress bar. */
export function timelineStatusForView(view: TimelineViewRecord): TuiTimelineStatus | undefined {
  const tree = activeTimelineTree(view)
  if (tree === undefined) return undefined
  const measures = timelineMeasures(tree.tasks)
  const root = measures.get(null)
  const tasks = tree.tasks.filter(task => task.status !== 'retired')
  const leaves = tasks.filter(task => !tasks.some(other => other.parent === task.id))
  const completed = leaves.filter(task => (measures.get(task.id)?.status ?? task.status) === 'done').length
  const active = tasks.find(task => (measures.get(task.id)?.status ?? task.status) === 'active')
  const blocked = tasks.some(task => (measures.get(task.id)?.status ?? task.status) === 'blocked')
  return {
    treeId: tree.id,
    title: tree.title,
    progress: root?.progress ?? 0,
    completed,
    total: leaves.length,
    ...(active === undefined ? {} : { activeTask: active.title }),
    ...(blocked ? { blocked: true } : {}),
  }
}

/** Read the latest Timeline status from the optional service projection. */
export function timelineStatus(ctx: Context, session: Session): TuiTimelineStatus | undefined {
  const service = timelineService(ctx)
  if (service === undefined) return undefined
  try {
    return timelineStatusForView(service.stateOf(session).view)
  } catch {
    return undefined
  }
}
