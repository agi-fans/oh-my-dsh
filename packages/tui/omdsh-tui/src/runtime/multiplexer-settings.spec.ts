import type { Context } from '@deepseek-ai/cordis'
import * as multiplexerContext from './multiplexer-context.ts'
import { describe, expect, it, vi } from 'vitest'
import { apply, Config, type Config as MultiplexerSettingsConfig } from './multiplexer-settings.ts'

function harness(hasTui = true) {
  const values = { enabled: true, refreshIntervalMs: 0 }
  const config = {
    enabled: { get: () => values.enabled },
    refreshIntervalMs: { get: () => values.refreshIntervalMs },
  } as unknown as MultiplexerSettingsConfig
  const dispose = vi.fn(async () => {})
  const plugin = vi.fn(async () => ({ dispose }))
  const notice = vi.fn()
  const warn = vi.fn()
  let update: () => Promise<void>
  let cleanup: () => Promise<void>
  const ctx = {
    get: (service: string) => (service === 'tui' && hasTui ? { notice } : undefined),
    plugin,
    logger: { warn },
    on: (_name: string, callback: () => Promise<void>) => { update = callback },
    effect: (callback: () => () => Promise<void>) => { cleanup = callback() },
  } as unknown as Context
  return { ctx, config, values, dispose, plugin, notice, warn, update: () => update!(), cleanup: () => cleanup!() }
}

describe('default-on multiplexer location context lifecycle', () => {
  it('stays unmounted outside supported POSIX panes even when enabled by default', async () => {
    const outside = harness()
    await apply(outside.ctx, outside.config, { platform: 'linux', env: {} })
    expect(outside.plugin).not.toHaveBeenCalled()
    await outside.cleanup()

    const win32Pane = harness()
    await apply(win32Pane.ctx, win32Pane.config, { platform: 'win32', env: { TMUX_PANE: '%1' } })
    expect(win32Pane.plugin).not.toHaveBeenCalled()
    await win32Pane.cleanup()
  })

  it.each([
    ['tmux', { TMUX_PANE: '%1' }],
    ['zellij', { ZELLIJ_PANE_ID: 'terminal_1', ZELLIJ_SESSION_NAME: 'dev' }],
    ['herdr hc', { HC_TERMINAL_ID: 't9r' }],
    ['herdr', { HERDR_ENV: '1', HERDR_PANE_ID: 'w1:p2', HERDR_SOCKET_PATH: '/tmp/herdr.sock' }],
  ] as const)('mounts inside a POSIX %s pane by default and disposes before remounting or turning off', async (_kind, env) => {
    const h = harness()
    await apply(h.ctx, h.config, { platform: 'linux', env })
    expect(h.plugin).toHaveBeenCalledTimes(1)
    expect(h.plugin).toHaveBeenLastCalledWith(multiplexerContext, {})

    await h.update()
    expect(h.plugin).toHaveBeenCalledTimes(1)

    h.values.refreshIntervalMs = 30_000
    await h.update()
    expect(h.dispose).toHaveBeenCalledTimes(1)
    expect(h.plugin).toHaveBeenCalledTimes(2)
    expect(h.plugin).toHaveBeenLastCalledWith(multiplexerContext, { refreshIntervalMs: 30_000 })
    expect(h.dispose.mock.invocationCallOrder[0]).toBeLessThan(h.plugin.mock.invocationCallOrder[1]!)

    h.values.enabled = false
    await h.update()
    expect(h.dispose).toHaveBeenCalledTimes(2)
    await h.cleanup()
  })

  it('rejects invalid intervals cleanly and works without a TUI service in headless mode', async () => {
    const h = harness(true)
    h.values.enabled = true
    h.values.refreshIntervalMs = -1
    await apply(h.ctx, h.config, { platform: 'linux', env: { TMUX_PANE: '%1' } })
    expect(h.plugin).not.toHaveBeenCalled()
    expect(h.notice).toHaveBeenCalledWith(
      expect.stringContaining('Multiplexer location context is disabled: Minimum refresh interval must be a non-negative integer.'),
      { level: 'error' },
    )
    expect(h.warn).toHaveBeenCalledWith(
      expect.stringContaining('Multiplexer location context is disabled: Minimum refresh interval must be a non-negative integer.'),
    )
    await h.cleanup()

    const failedHeadless = harness(false)
    failedHeadless.values.enabled = true
    failedHeadless.values.refreshIntervalMs = -1
    await apply(failedHeadless.ctx, failedHeadless.config, { platform: 'linux', env: { HC_TERMINAL_ID: 't9r' } })
    expect(failedHeadless.warn).toHaveBeenCalledWith(
      expect.stringContaining('Multiplexer location context is disabled:'),
    )
    await failedHeadless.cleanup()

    const headless = harness(false)
    headless.values.enabled = true
    headless.values.refreshIntervalMs = 5_000
    await apply(headless.ctx, headless.config, { platform: 'linux', env: { HERDR_ENV: '1', HERDR_PANE_ID: 'w1:p2' } })
    expect(headless.plugin).toHaveBeenCalledWith(multiplexerContext, { refreshIntervalMs: 5_000 })
    await headless.cleanup()
    expect(headless.dispose).toHaveBeenCalledOnce()
  })

  it('defaults to enabled and validates non-negative integer refreshIntervalMs in its schema', () => {
    const parsed = Config({})
    expect(parsed.enabled.get()).toBe(true)
    expect(parsed.refreshIntervalMs.get()).toBe(0)
    expect(() => Config({ refreshIntervalMs: -5 })).toThrow()
    expect(() => Config({ refreshIntervalMs: 1.5 })).toThrow()
  })
})
