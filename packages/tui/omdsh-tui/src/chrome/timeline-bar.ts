/**
 * Optional Timeline progress bar docked above the composer. One unframed row:
 * a Timeline label, weighted percentage and segmented bar, completed leaf count,
 * the active task title, and an Alt+T hint that stays visible by trimming the
 * active title first on narrow terminals.
 * @module @agi-fans/dsh-tui/timeline-bar
 */

import type { TuiTimelineStatus } from '../definition.ts'
import type { Theme } from './theme.ts'
import { truncateToWidth, visibleWidth } from './width.ts'

const BAR_CELLS = 10

/** Render the Timeline bar, or nothing when there is no active tree. */
export function renderTimelineBar(timeline: TuiTimelineStatus, theme: Theme, width: number, selected = false): string[] {
  if (width <= 0) return []
  const percent = timeline.total > 0 && timeline.completed === timeline.total
    ? 100
    : Math.min(99, Math.floor(timeline.progress * 100))
  const filled = Math.max(0, Math.min(BAR_CELLS, Math.round((percent / 100) * BAR_CELLS)))
  const bar = theme.fg('dim', '[') + theme.fg('accent', '█'.repeat(filled)) + theme.fg('dim', '░'.repeat(BAR_CELLS - filled)) + theme.fg('dim', ']')
  const label = theme.bold(theme.fg(timeline.blocked === true ? 'warning' : 'accent', 'Timeline'))
  const sep = theme.fg('dim', ' · ')
  const percentText = theme.fg('text', `${percent}%`)
  const summary = theme.fg('dim', `${timeline.completed}/${timeline.total}`)
  const hint = theme.fg('dim', selected ? 'Enter open' : 'Alt+T')
  const hintWidth = visibleWidth(hint)

  if (width < 24) {
    const line = truncateToWidth(selected
      ? `❯ ${label}${sep}${percentText}${sep}${summary}`
      : `  ${label}${sep}${percentText}${sep}${summary}`, width)
    return [selected ? theme.inverse(line) : line]
  }

  // Keep the shortcut visible at every usable width; trim the optional bar and
  // the active task title before the only discoverable entry point.
  const contentWidth = width - hintWidth - 2
  const baseWithBar = `  ${label}${sep}${percentText} ${bar}${sep}${summary}`
  const baseNoBar = `  ${label}${sep}${percentText}${sep}${summary}`
  const base = visibleWidth(baseWithBar) <= contentWidth ? baseWithBar : baseNoBar
  const baseWidth = visibleWidth(base)
  let left = truncateToWidth(base, contentWidth)
  const activeText = timeline.activeTask === undefined ? '' : timeline.activeTask
  if (activeText !== '' && baseWidth + 3 <= contentWidth) {
    const room = contentWidth - baseWidth - 3
    if (room >= 4) left = base + sep + theme.fg('text', truncateToWidth(activeText, room))
  }
  const leftWidth = visibleWidth(left)
  const line = leftWidth + hintWidth + 2 <= width
    ? left + ' '.repeat(width - leftWidth - hintWidth) + hint
    : truncateToWidth(left, width)
  return [selected ? theme.inverse(line) : line]
}
