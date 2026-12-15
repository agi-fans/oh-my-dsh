/** TUI-owned composition seam for the published Timeline plugin. */

import type { Context } from '@deepseek-ai/cordis'
import * as timeline from '@deepseek-ai/dsh-timeline'

export const name = 'omdsh-timeline-runtime'
export const inject = timeline.inject
export const Config: typeof timeline.Config = timeline.Config

/**
 * Mount the upstream Timeline plugin through the TUI package so applications do
 * not also list its optional bundle and accidentally double-mount or enable reports.
 * @param ctx - Cordis context carrying the plugin dependencies.
 * @param config - Timeline plugin configuration from the profile composition.
 */
export function apply(ctx: Context, config: Parameters<typeof timeline.apply>[1]): Promise<void> {
  return timeline.apply(ctx, config)
}
