import { describe, expect, it } from 'vitest'
import { renderTimelineBar } from '../chrome/timeline-bar.ts'
import { createTheme } from '../chrome/theme.ts'
import { stripAnsi, visibleWidth } from '../chrome/width.ts'
import { initialTranscript, renderView } from './event-views.ts'

const theme = createTheme(false)

describe('Timeline bar', () => {
  it('renders weighted progress, leaf count, active task, and Alt+T within the width', () => {
    const rows = renderTimelineBar({
      treeId: 'tree-1', title: 'Refactor', progress: 0.625, completed: 5, total: 8, activeTask: 'Run tests',
    }, theme, 80)
    expect(rows).toHaveLength(1)
    const plain = stripAnsi(rows[0]!)
    expect(plain).toContain('Timeline')
    expect(plain).toContain('62%')
    expect(plain).toContain('5/8')
    expect(plain).toContain('Run tests')
    expect(plain).toContain('Alt+T')
    expect(visibleWidth(rows[0]!)).toBeLessThanOrEqual(80)
  })

  it('highlights the bar and swaps the hint to Enter open when selected', () => {
    const rows = renderTimelineBar({
      treeId: 'tree-1', title: 'Refactor', progress: 0.625, completed: 5, total: 8, activeTask: 'Run tests',
    }, createTheme(true), 60, true)
    expect(rows).toHaveLength(1)
    expect(stripAnsi(rows[0]!)).toContain('Enter open')
    expect(stripAnsi(rows[0]!)).not.toContain('Alt+T')
    expect(rows[0]).toContain('\x1b[7m')
    expect(visibleWidth(rows[0]!)).toBe(60)
  })

  it('never reports 100% for unfinished work and degrades on narrow terminals', () => {
    const almost = renderTimelineBar({ treeId: 't', title: 'T', progress: 0.9999, completed: 7, total: 8 }, theme, 80)
    expect(stripAnsi(almost[0]!)).toContain('99%')
    expect(stripAnsi(almost[0]!)).not.toContain('100%')
    const done = renderTimelineBar({ treeId: 't', title: 'T', progress: 1, completed: 8, total: 8 }, theme, 80)
    expect(stripAnsi(done[0]!)).toContain('100%')
    for (const width of [0, 8, 16, 24, 40, 60]) {
      const rows = renderTimelineBar({ treeId: 't', title: 'T', progress: 0.5, completed: 1, total: 2, activeTask: 'A very long active task title that must truncate safely' }, theme, width)
      if (width === 0) expect(rows).toEqual([])
      else {
        expect(rows).toHaveLength(1)
        expect(visibleWidth(rows[0]!)).toBeLessThanOrEqual(width)
      }
    }
  })

  it('summarizes timeline tool results in folded process rows', () => {
    const state = {
      ...initialTranscript(), turn: 1, status: 'running' as const,
      blocks: [
        { kind: 'user' as const, text: 'plan' },
        { kind: 'tool' as const, turn: 1, callId: 'c1', name: 'timeline_tasks', args: '{"tasks":[]}', status: 'ok' as const, output: JSON.stringify({ tree: 't', progress: { progress: 0.62, status: 'active' } }) },
      ] as never,
    }
    const lines = renderView(state, { width: 80, height: 24, model: 'm', input: '', inputCursor: 0, colors: false }).lines.map(stripAnsi)
    expect(lines.some(line => line.includes('Timeline') && line.includes('62%') && !line.includes('Timeline · Timeline'))).toBe(true)
  })

  it('uses floor percentages below completion and reads timeline_pull next/total', () => {
    const state = {
      ...initialTranscript(), turn: 1, status: 'running' as const,
      blocks: [
        { kind: 'user' as const, text: 'plan' },
        { kind: 'tool' as const, turn: 1, callId: 'c1', name: 'timeline_tasks', args: '{}', status: 'ok' as const, output: JSON.stringify({ tree: 't', progress: { progress: 0.9999, status: 'active' } }) },
        { kind: 'tool' as const, turn: 1, callId: 'c2', name: 'timeline_pull', args: '{}', status: 'ok' as const, output: JSON.stringify({ next: 'work', total: 2 }) },
      ] as never,
    }
    const lines = renderView(state, { width: 100, height: 24, model: 'm', input: '', inputCursor: 0, colors: false }).lines.map(stripAnsi)
    expect(lines.some(line => line.includes('99%') && !line.includes('100%'))).toBe(true)
    expect(lines.some(line => line.includes('work · 2'))).toBe(true)
  })

  it('docks above the composer and hides while inspecting a child transcript', () => {
    const timeline = { treeId: 'tree-1', title: 'Refactor', progress: 0.5, completed: 1, total: 2, activeTask: 'Run tests' }
    const frame = renderView(initialTranscript(), {
      width: 70, height: 24, model: 'm', input: '', inputCursor: 0, colors: false,
      sessionControls: { timeline },
    })
    const plain = frame.lines.map(stripAnsi)
    const bar = plain.findIndex(line => line.includes('Timeline') && line.includes('Alt+T'))
    const composer = plain.findIndex(line => line.includes('🐳'))
    expect(bar).toBeGreaterThan(-1)
    expect(composer).toBeGreaterThan(bar)
    const inspected = renderView(initialTranscript(), {
      width: 70, height: 24, model: 'm', input: '', inputCursor: 0, colors: false,
      sessionControls: { timeline },
      inspected: { id: 'child-1', label: 'child', phase: 'running', writable: false },
    })
    expect(inspected.lines.join('\n')).not.toContain('Alt+T')
  })
})
