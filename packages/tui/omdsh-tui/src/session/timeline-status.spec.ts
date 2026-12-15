import { describe, expect, it } from 'vitest'
import {
  timelineMeasures,
  timelineStatusForView,
  type TimelineReportRecord,
  type TimelineTaskRecord,
  type TimelineTreeRecord,
  type TimelineViewRecord,
} from './timeline-status.ts'
import { formatTimelineReportDetail, formatTimelineTaskDetail, timelineCheckpointText } from './timeline-controls.ts'
import { Checkpoint } from '@deepseek-ai/dsh-timeline/src/checkpoint.ts'

function task(overrides: Partial<TimelineTaskRecord> & Pick<TimelineTaskRecord, 'id' | 'title'>): TimelineTaskRecord {
  return {
    parent: null, description: '', status: 'pending', done: [0, 1], timeShare: 1, remaining: null,
    mode: 'serial', note: '', details: '', priority: null, createdAt: 1, updatedAt: 1, history: [],
    ...overrides,
  }
}

function tree(tasks: readonly TimelineTaskRecord[]): TimelineTreeRecord {
  return { id: 'tree-1', title: 'Refactor', description: 'Scope', tasks, createdAt: 1 }
}

function view(tasks: readonly TimelineTaskRecord[], reports: readonly TimelineReportRecord[] = []): TimelineViewRecord {
  return { trees: [tree(tasks)], annotations: [], activeTreeId: 'tree-1', reports, error: null }
}

describe('Timeline status', () => {
  it('measures weighted progress and derives active status from leaves', () => {
    const tasks = [
      task({ id: 'big', title: 'Big task', timeShare: 3, status: 'active', done: [1, 2] }),
      task({ id: 'small', title: 'Small task', timeShare: 1 }),
      task({ id: 'group', title: 'Group', timeShare: 1 }),
      task({ id: 'child', parent: 'group', title: 'Child', done: [1, 1], status: 'done' }),
    ]
    const measures = timelineMeasures(tasks)
    expect(measures.get('big')?.progress).toBe(0.5)
    expect(measures.get('group')?.progress).toBe(1)
    // Group weight 1 + big weight 3 + small weight 1 => (0.5*3 + 0*1 + 1*1) / 5
    expect(measures.get(null)?.progress).toBeCloseTo(0.5)
    const status = timelineStatusForView(view(tasks))
    expect(status).toMatchObject({ treeId: 'tree-1', title: 'Refactor', completed: 1, total: 3, activeTask: 'Big task' })
    expect(status?.progress).toBeCloseTo(0.5)
  })

  it('hides the bar when there is no visible task and reports blocked trees', () => {
    expect(timelineStatusForView(view([]))).toBeUndefined()
    expect(timelineStatusForView(view([task({ id: 'a', title: 'A', status: 'retired' })]))).toBeUndefined()
    const blocked = timelineStatusForView(view([task({ id: 'a', title: 'A', status: 'blocked', note: 'waiting' })]))
    expect(blocked?.blocked).toBe(true)
  })

  it('formats task details with history and discussions, and report details with summaries', () => {
    const t = task({
      id: 'a', title: 'Ship feature', status: 'done', done: [1, 1], note: 'Verified tests',
      details: 'All tests pass.', priority: 'P0',
      history: [{ parent: null, title: 'Ship feature', description: '', status: 'done', progress: 0.5, done: [1, 2], note: 'half', details: '', priority: null, at: 1000, previousProgress: 0, weight: 1 }],
    })
    const treeRecord = tree([t])
    const notes = [{ id: 'n1', target: { kind: 'task' as const, tree: 'tree-1', task: 'a' }, text: 'Please verify', createdAt: 2, reply: { text: 'Done', createdAt: 3 } }]
    const detail = formatTimelineTaskDetail(treeRecord, t, timelineMeasures([t]), notes)
    expect(detail).toContain('## Ship feature')
    expect(detail).toContain('P0')
    expect(detail).toContain('All tests pass.')
    expect(detail).toContain('Please verify')
    expect(detail).toContain('↳ Done')
    expect(detail).toContain('History')

    const report: TimelineReportRecord = {
      id: 'report-1', level: 1, start: 0, end: 3_600_000, policy: '[60000,60]', children: [], source: 'model', toolCount: 4, covered: 1,
      summary: { progress: ['Shipped the feature'], uncertainties: ['Flaky test'], userActions: ['Review PR'] },
    }
    const reportText = formatTimelineReportDetail({ ...view([t], [report]) }, report)
    expect(reportText).toContain('Level 2')
    expect(reportText).toContain('Shipped the feature')
    expect(reportText).toContain('Flaky test')
    expect(reportText).toContain('Review PR')
  })

  it('serializes a portable checkpoint with ordinary discussions only', () => {
    const tasks = [
      task({ id: 'p', title: 'Parent' }),
      task({ id: 'c', parent: 'p', title: 'Child', status: 'active', done: [1, 2], timeShare: 2, note: 'progress' }),
    ]
    const annotations = [
      { id: 'n1', target: { kind: 'task' as const, tree: 'tree-1', task: 'c' }, text: 'note', createdAt: 5, reply: null },
      { id: 'n2', target: { kind: 'tree' as const, tree: 'other' }, text: 'ignored', createdAt: 6, reply: null },
      { id: 'n3', target: { kind: 'task' as const, tree: 'tree-1', task: 'c' }, text: 'control', createdAt: 7, reply: null, control: { action: 'pause' } },
    ]
    const parsed = JSON.parse(timelineCheckpointText(tree(tasks), annotations, 1000, 'session-1')) as Record<string, unknown>
    expect(parsed).toMatchObject({ format: 'dsh-timeline-tree', version: 1, title: 'Refactor' })
    expect(parsed['tasks']).toEqual([
      { id: 'p', title: 'Parent' },
      { id: 'c', title: 'Child', parent: 'p', status: 'active', done: [1, 2], weight: 2, note: 'progress' },
    ])
    expect(parsed['discussions']).toEqual([{ task: 'c', text: 'note', createdAt: 5 }])
    const roundTrip = Checkpoint.fromString(timelineCheckpointText(tree(tasks), annotations, 1000, 'session-1'))
    expect(roundTrip.toJson()).toMatchObject({ format: 'dsh-timeline-tree', version: 1, title: 'Refactor' })
    expect(roundTrip.tasks.map(item => item.id)).toEqual(['p', 'c'])
  })
})
