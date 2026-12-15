import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import type { TuiPrompt } from '../definition.ts'
import { openTimelineControls, timelineCheckpointText, TIMELINE_CHECKPOINT_BYTES } from './timeline-controls.ts'
import type { TimelineService, TimelineTaskRecord, TimelineViewRecord } from './timeline-status.ts'

function task(overrides: Partial<TimelineTaskRecord> & Pick<TimelineTaskRecord, 'id' | 'title'>): TimelineTaskRecord {
  return {
    parent: null, description: '', status: 'pending', done: [0, 1], timeShare: 1, remaining: null,
    mode: 'serial', note: '', details: '', priority: null, createdAt: 1, updatedAt: 1, history: [],
    ...overrides,
  }
}

const root = task({ id: 'p', title: 'Parent' })
const child = task({ id: 'c', parent: 'p', title: 'Child', status: 'active', done: [1, 2], note: 'In progress', details: 'Detailed work' })
const report = {
  id: 'report-1', level: 0, start: 0, end: 600_000, policy: '[60000]', children: [], source: 'model' as const,
  toolCount: 3, covered: 1, summary: { progress: ['Progress line'], uncertainties: [], userActions: ['Review it'] },
}
const view: TimelineViewRecord = {
  trees: [{ id: 'tree-1', title: 'Refactor', description: 'Scope', tasks: [root, child], createdAt: 1 }],
  annotations: [], activeTreeId: 'tree-1', reports: [report], error: null,
}

function setup(answers: readonly (string | null)[], edit = vi.fn(async () => ({})), status = 'idle') {
  const requests: TuiPrompt[] = []
  const queue = [...answers]
  const service: TimelineService = { stateOf: () => ({ view }), available: () => true, edit }
  const ctx = { get: (key: string) => key === 'timeline' ? service : undefined } as never
  const tui = {
    prefs: () => ({ uiLanguage: 'en' }),
    prompt: vi.fn(async (request: TuiPrompt) => { requests.push(request); return queue.shift() ?? null }),
    notice: vi.fn(),
  } as never
  const agent = { id: 'session-1', status, session: { id: 'session-1', header: { cwd: process.cwd() }, snapshotEvents: () => [] } } as never
  return { ctx, tui, agent, requests, edit }
}

describe('Timeline controls', () => {
  it('opens a task tree row and reads task detail without mutating the session', async () => {
    const h = setup(['task:c', null, null])
    await openTimelineControls(h.ctx, h.tui, h.agent, new AbortController().signal)
    expect(h.requests[0]?.options).toEqual(expect.arrayContaining([
      expect.objectContaining({ label: expect.stringContaining('Child'), value: 'task:c', parentValue: 'task:p' }),
    ]))
    const detail = h.requests[1]
    expect(detail?.title).toContain('Refactor · Child')
    expect(detail?.detail).toContain('Detailed work')
    expect(detail?.detail).toContain('In progress')
  })

  it('reads reports and offers saved reports without starting generation', async () => {
    const h = setup(['reports', 'report:report-1', null, null, null])
    await openTimelineControls(h.ctx, h.tui, h.agent, new AbortController().signal)
    const reportRequest = h.requests.find(request => request.title?.includes('Reports'))
    expect(reportRequest?.options?.some(option => option.value === 'report:report-1')).toBe(true)
    const detail = h.requests.find(request => request.detail?.includes('Progress line'))
    expect(detail?.detail).toContain('Review it')
  })

  it('refuses import while running or from an oversized checkpoint', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'omdsh-timeline-import-'))
    try {
      const edit = vi.fn(async () => ({}))
      const running = setup(['import', null], edit, 'running')
      const ctx = { get: (key: string) => key === 'timeline' ? { stateOf: () => ({ view }), available: () => true, edit } : key === 'workingDirectory' ? { get: () => dir } : undefined } as never
      await openTimelineControls(ctx, running.tui, running.agent, new AbortController().signal)
      expect(edit).not.toHaveBeenCalled()
      expect(running.requests.some(request => request.title === 'Import Timeline checkpoint')).toBe(false)

      const big = join(dir, 'big.timeline.json')
      writeFileSync(big, Buffer.alloc(TIMELINE_CHECKPOINT_BYTES + 1, 0x20))
      const idle = setup(['import', big, null], edit)
      const idleCtx = { get: (key: string) => key === 'timeline' ? { stateOf: () => ({ view }), available: () => true, edit } : key === 'workingDirectory' ? { get: () => dir } : undefined } as never
      await openTimelineControls(idleCtx, idle.tui, idle.agent, new AbortController().signal)
      expect(edit).not.toHaveBeenCalled()
      expect(idle.requests.some(request => request.detail?.includes('exceeds 2 MiB'))).toBe(true)
    } finally { rmSync(dir, { recursive: true, force: true }) }
  })

  it('exports and imports a checkpoint through the session projection service', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'omdsh-timeline-controls-'))
    try {
      const out = join(dir, 'tree.timeline.json')
      const exportH = setup(['export', out, null])
      const exportCtx = {
        get: (key: string) => key === 'timeline' ? { stateOf: () => ({ view }), available: () => true, edit: exportH.edit } : key === 'workingDirectory' ? { get: () => dir } : undefined,
      } as never
      await openTimelineControls(exportCtx, exportH.tui, exportH.agent, new AbortController().signal)
      expect(JSON.parse(readFileSync(out, 'utf8'))).toMatchObject({ format: 'dsh-timeline-tree', version: 1, title: 'Refactor' })

      const checkpoint = timelineCheckpointText(view.trees[0]!, [], 1_000, 'session-1')
      const input = join(dir, 'input.timeline.json')
      writeFileSync(input, checkpoint)
      const edit = vi.fn(async () => ({}))
      const importH = setup(['import', input, null, null], edit)
      const importCtx = {
        get: (key: string) => key === 'timeline' ? { stateOf: () => ({ view }), available: () => true, edit } : key === 'workingDirectory' ? { get: () => dir } : undefined,
      } as never
      await openTimelineControls(importCtx, importH.tui, importH.agent, new AbortController().signal)
      expect(edit).toHaveBeenCalledWith(expect.objectContaining({ action: 'import', sessionId: 'session-1', content: checkpoint }))
    } finally { rmSync(dir, { recursive: true, force: true }) }
  })
})
