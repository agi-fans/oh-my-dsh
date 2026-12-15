/**
 * Optional Timeline progress bar docked above the composer. One unframed row:
 * a Timeline label, weighted percentage and segmented bar, completed leaf count,
 * the active task title, and an Alt+T hint aligned at the right edge.
 * @module @agi-fans/dsh-tui/timeline-bar
 */

import type { TuiTimelineStatus } from '../definition.ts'
import type { Theme } from './theme.ts'
import { truncateToWidth, visibleWidth } from './width.ts'

const BAR_CELLS = 10

/** Render the Timeline bar, or nothing when there is no active tree. */
export function renderTimelineBar(timeline: TuiTimelineStatus, theme: Theme, width: number): string[] {
  if (width <= 0) return []
  const percent = timeline.total > 0 && timeline.completed === timeline.total
    ? 100
    : Math.min(99, Math.floor(timeline.progress * 100))
  const filled = Math.max(0, Math.min(BAR_CELLS, Math.round((percent / 100) * BAR_CELLS)))
  const bar = theme.fg('accent', '█'.repeat(filled)) + theme.fg('dim', '░'.repeat(BAR_CELLS - filled))
  const label = theme.bold(theme.fg(timeline.blocked === true ? 'warning' : 'accent', 'Timeline'))
  const active = timeline.activeTask === undefined ? '' : theme.fg('dim', ' · ') + theme.fg('text', timeline.activeTask)
  const core = `  ${label}${theme.fg('dim', ' · ')}${theme.fg('text', `${percent}%`)} ${theme.fg('dim', '[')}${bar}${theme.fg('dim', ']')}${theme.fg('dim', ' · ')}${theme.fg('dim', `${timeline.completed}/${timeline.total}`)}${active}`
  const hint = theme.fg('dim', 'Alt+T')
  const hintWidth = visibleWidth(hint)
  const coreWidth = visibleWidth(core)
  if (width >= 24 && coreWidth + hintWidth + 2 <= width) {
    return [core + ' '.repeat(width - coreWidth - hintWidth) + hint]
  }
  if (width <= 18) return [truncateToWidth(`  ${label}${theme.fg('dim', ' · ')}${theme.fg('text', `${percent}%`)}${theme.fg('dim', ' · ')}${theme.fg('dim', `${timeline.completed}/${timeline.total}`)}`, width)]
  if (width < coreWidth) return [truncateToWidth(core, width)]
  // The bar fits but the hint does not: keep the progress row without a right-aligned hint.
  return [truncateToWidth(core, width)]
}
