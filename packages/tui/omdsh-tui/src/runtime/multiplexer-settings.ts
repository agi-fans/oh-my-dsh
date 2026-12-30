/** Default-on terminal multiplexer location context bridge (tmux, Herdr, Zellij). */

import type { Context, Volatile } from '@deepseek-ai/cordis'
import * as multiplexerContext from './multiplexer-context.ts'
import { hasMultiplexerEnvironment } from './multiplexer-context.ts'
import z from '@deepseek-ai/schemastery'

export const name = 'omdsh-multiplexer-settings'
export const inject = ['agents', 'sessionProjections']
export interface Config {
  enabled: Volatile<boolean>
  refreshIntervalMs: Volatile<number>
}
export interface MultiplexerSettingsRuntime {
  readonly platform?: NodeJS.Platform
  readonly env?: NodeJS.ProcessEnv
}
export const Config = z.object({
  enabled: z.boolean().default(true).description('Append terminal multiplexer session, pane, and layout context when running inside a supported tmux, Herdr, or Zellij pane.').volatile(),
  refreshIntervalMs: z.number().step(1).min(0).max(Number.MAX_SAFE_INTEGER).default(0).description('Minimum interval between multiplexer location injections in one session; 0 injects on every pane or layout change.').volatile(),
})

function activeMultiplexer(runtime: MultiplexerSettingsRuntime): boolean {
  return hasMultiplexerEnvironment(runtime.env ?? process.env, runtime.platform ?? process.platform)
}

export function apply(ctx: Context, config: Config, runtime: MultiplexerSettingsRuntime = {}): Promise<void> {
  const inMultiplexer = activeMultiplexer(runtime)
  let child: { dispose(): Promise<unknown> } | undefined
  let key: string | undefined
  let disposed = false
  let pending: Promise<void> = Promise.resolve()
  const update = (): Promise<void> => {
    const enabled = config.enabled.get()
    const refreshIntervalMs = config.refreshIntervalMs.get()
    const nextKey = enabled ? (inMultiplexer ? 'on' : 'idle') + ':' + refreshIntervalMs : 'off'
    pending = pending.then(async () => {
      if (disposed || key === nextKey) return
      // Unregister the previous projection/pre-step listener before mounting a replacement.
      await child?.dispose()
      child = undefined
      key = undefined
      if (disposed) return
      if (!enabled) { key = nextKey; return }
      if (!Number.isSafeInteger(refreshIntervalMs) || refreshIntervalMs < 0) {
        throw new Error('Minimum refresh interval must be a non-negative integer.')
      }
      if (!inMultiplexer || disposed) { key = nextKey; return }
      child = await ctx.plugin(multiplexerContext, refreshIntervalMs > 0 ? { refreshIntervalMs } : {})
      key = nextKey
    }).catch(error => {
      if (!disposed) {
        const message = 'Multiplexer location context is disabled: ' + (error instanceof Error ? error.message : String(error))
        ctx.logger?.warn(message)
        ctx.get('tui')?.notice(message, { level: 'error' })
      }
    })
    return pending
  }
  ctx.on('loader/volatile-update', () => update())
  ctx.effect(() => async () => { disposed = true; await pending; await child?.dispose() })
  return update()
}
