import { describe, expect, it, vi } from 'vitest'
import { Context } from '@deepseek-ai/cordis'
import type { Agent } from '@deepseek-ai/dsh-agent'
import CommandRuntime from '@deepseek-ai/dsh-commands'
import { SessionId } from '@deepseek-ai/dsh-session'
import SessionStore from '@deepseek-ai/dsh-session-store'
import { createStoredSession } from '../test-support/session.ts'
import * as commandSession from './session.ts'
import * as commandExport from './export.ts'
import * as commandTrajectory from './trajectory.ts'
import type { ChangeResult } from '@deepseek-ai/dsh-plugin-manager'
import type { TuiPrompt, TuiService } from '../definition.ts'
import type { SessionRuntime } from '../session/session-controller.ts'
import * as commandPlugins from './plugins.ts'
import { changeText } from './plugins.ts'
import { pluginSettingsEntries } from '../runtime/plugin-settings.ts'
import z from '@deepseek-ai/schemastery'

describe('plugin change text', () => {
  it('reports why a change waits for a restart', () => {
    expect(changeText({
      changed: true, application: 'restart-required', restartReason: 'host-module',
      stage: 'enable', target: '@scope/plugin', enabled: true,
    } satisfies ChangeResult)).toBe('@scope/plugin: restart-required · enabled · restart required (host-module)')
  })

  it('names the unmet requirement of a rejected package', () => {
    expect(changeText({
      changed: false, application: 'failed', stage: 'install', target: '@scope/plugin',
      error: {
        code: 'incompatible-version',
        incompatible: [{ name: '@scope/plugin', version: '1.0.0', runtimeVersion: '0.2.1-rc.2', requirements: { 'engines.dsh': '>=9' } }],
      },
    } satisfies ChangeResult)).toContain('DSH 0.2.1-rc.2 rejects {"engines.dsh":">=9"}')
  })
})

describe('omdsh command plugins', () => {
  it('registers transcript export without a search command', async () => {
    const ctx = new Context()
    await ctx.plugin(SessionStore)
    await ctx.plugin(CommandRuntime)
    const fiber = await ctx.plugin(commandExport)
    const session = createStoredSession(ctx, SessionId('command-export-test'))
    const agent = { id: session.id, session, status: 'idle' } as unknown as Agent

    // Import is `omdsh import` on the CLI: a session archive is restored before
    // a TUI exists, not from inside one.
    expect(ctx.commands.list(agent).map(command => command.name)).toEqual(['export'])

    await fiber.dispose()
    await ctx.fiber.dispose()
  })

  it('opens the current session trajectory through the TUI service', async () => {
    const ctx = new Context()
    await ctx.plugin(SessionStore)
    await ctx.plugin(CommandRuntime)
    const openTrajectory = vi.fn(() => true)
    ctx.provide('tui', { openTrajectory } as unknown as TuiService)
    const fiber = await ctx.plugin(commandTrajectory)
    const session = createStoredSession(ctx, SessionId('command-trajectory-test'))
    const agent = { id: session.id, session, status: 'idle' } as unknown as Agent

    await expect(ctx.commands.execute(agent, '/trajectory', [], new AbortController().signal))
      .resolves.toMatchObject({ result: { kind: 'success' } })
    expect(openTrajectory).toHaveBeenCalledWith(expect.arrayContaining([
      expect.objectContaining({ type: 'command/run' }),
    ]))

    await fiber.dispose()
    await ctx.fiber.dispose()
  })

  it('registers session commands through dsh-commands and removes them with its fiber', async () => {
    const ctx = new Context()
    await ctx.plugin(SessionStore)
    await ctx.plugin(CommandRuntime)
    const newSession = vi.fn(async () => undefined)
    const runtime = {
      newSession,
      refreshRecent: vi.fn(async () => undefined),
      recentSessions: [],
      selection: () => ({ provider: 'deepseek-official', model: 'deepseek-v4-flash' }),
      reasoningEffort: () => 'high',
      stats: () => ({ turns: 0, steps: 0, inputTokens: 0, outputTokens: 0 }),
      controls: () => ({
        agentPreset: 'standard',
        plan: { active: true, pending: false },
        permission: 'workspace-write',
      }),
      contextDiagnostics: () => ({
        pressure: { contextWindow: 100_000, projectedTokens: 25_000, pressureTokens: 20_000 },
      }),
      send: vi.fn(),
    } as unknown as SessionRuntime
    const tui = { prompt: vi.fn() } as unknown as TuiService
    ctx.provide('omdshSession', runtime)
    ctx.provide('tui', tui)
    const fiber = await ctx.plugin(commandSession)
    const session = createStoredSession(ctx, SessionId('command-plugin-test'))
    const agent = {
      id: session.id,
      session,
      status: 'idle',
      inbox: { nextTurn: [], nextStep: [] },
    } as unknown as Agent

    expect(ctx.commands.list(agent).map(command => command.name)).toEqual(['context', 'continue', 'new', 'plans', 'queue', 'resume', 'retry'])
    await expect(ctx.commands.execute(agent, '/new', [], new AbortController().signal))
      .resolves.toMatchObject({ result: { kind: 'success', text: 'Started a new session.' } })
    expect(newSession).toHaveBeenCalledWith(agent)
    expect(session.snapshotEvents().filter(event => event.type === 'command/run' || event.type === 'command/done').map(event => event.type))
      .toEqual(['command/run', 'command/done'])

    const details = await ctx.commands.execute(agent, '/context', [], new AbortController().signal)
    expect(details).toBeDefined()
    if (details === undefined) throw new Error('/context was not resolved')
    expect(details.result).toMatchObject({
      kind: 'success',
      text: expect.stringContaining('| Workflow | Plan |'),
    })
    expect(details.result).toMatchObject({ text: expect.stringContaining('| Agent | Standard |') })
    expect(details.result).toMatchObject({ text: expect.not.stringContaining('| Tools |') })
    expect(details.result).toMatchObject({ text: expect.stringContaining('| Access | Workspace write |') })
    expect(details.result).toMatchObject({ text: expect.stringContaining('| Reasoning | `high` |') })

    const context = await ctx.commands.execute(agent, '/context', [], new AbortController().signal)
    expect(context).toBeDefined()
    if (context === undefined) throw new Error('/context was not resolved')
    expect(context.result).toMatchObject({
      kind: 'success',
      text: expect.stringContaining('Context Details\n\n**25.0% used** · 75K tokens remaining'),
    })
    expect(context.result).toMatchObject({ text: expect.stringContaining('| Pressure | 25.0% |') })
    expect(tui.prompt).not.toHaveBeenCalled()

    expect(await ctx.commands.execute(agent, '/session', [], new AbortController().signal)).toBeUndefined()
    const copyText = vi.fn(async () => {})
    const openContext = vi.fn().mockResolvedValueOnce('details').mockResolvedValueOnce('copy').mockResolvedValueOnce(null)
    Object.assign(tui, { interactive: true, openContext, copyText })
    vi.mocked(tui.prompt).mockResolvedValue(null)
    await expect(ctx.commands.execute(agent, '/context', [], new AbortController().signal)).resolves.toMatchObject({ result: { kind: 'success' } })
    expect(openContext).toHaveBeenCalledTimes(3)
    expect(openContext.mock.calls[0]![0].read()).toMatchObject({ sessionId: agent.id, workflow: 'Plan', pressure: { projectedTokens: 25_000 } })
    expect(openContext.mock.calls[0]![0].canCompact).toBe(false)
    expect(tui.prompt).toHaveBeenCalledWith(expect.objectContaining({ title: 'Context · Details', detail: expect.stringContaining('| Session |') }))
    expect(copyText).toHaveBeenCalledWith(agent.id, 'Session ID')

    const compact = vi.fn(async () => ({ kind: 'success' as const, text: 'Compacted' }))
    ctx.commands.register({ name: 'compact', description: 'Compact', handler: compact })
    openContext.mockResolvedValueOnce('compact')
    await expect(ctx.commands.execute(agent, '/context', [], new AbortController().signal)).resolves.toMatchObject({ result: { kind: 'success', text: 'Compacted' } })
    expect(compact).toHaveBeenCalledTimes(1)
    expect(openContext.mock.calls.at(-1)![0].canCompact).toBe(true)
    openContext.mockImplementationOnce(async request => { request.onSuperseded(); return 'compact' })
    await ctx.commands.execute(agent, '/context', [], new AbortController().signal)
    expect(compact).toHaveBeenCalledTimes(1)

    await fiber.dispose()
    expect(ctx.commands.list(agent).map(command => command.name)).toEqual(['compact'])
    await ctx.fiber.dispose()
  })

  it('exposes Plugin Market settings form and manages index sources via Alt+U in /plugins', async () => {
    const settingsCtx = new Context()
    settingsCtx.provide('tui', { prefs: () => ({ uiLanguage: 'en' }) } as never)
    settingsCtx.provide('settings', {
      writable: true,
      describe: () => [{
        ns: 'plugin-market',
        revision: 1,
        schema: z.object({
          indexes: z.array(z.string()).default([]),
          fetchTimeoutMs: z.number().default(15_000),
          cacheTtlMs: z.number().default(300_000),
        }).toJSON(),
        value: { indexes: ['https://example.test/index.json'], fetchTimeoutMs: 15_000, cacheTtlMs: 300_000 },
        user: {},
        base: { indexes: ['https://example.test/index.json'], fetchTimeoutMs: 15_000, cacheTtlMs: 300_000 },
        applies: 'live',
        autoGenerate: true,
      }],
    } as never)
    const entries = pluginSettingsEntries(settingsCtx)
    expect(entries.find(entry => entry.id === 'plugin-market')).toMatchObject({
      id: 'plugin-market',
      section: 'integrations',
      label: 'Plugin market',
    })
    await settingsCtx.fiber.dispose()

    const ctx = new Context()
    await ctx.plugin(SessionStore)
    await ctx.plugin(CommandRuntime)
    let indexes = ['https://example.test/index.json']
    const setIndexes = vi.fn(async (next: readonly string[]) => { indexes = [...next] })
    const answers = [
      'discover',
      '',
      'sources:',
      '@add',
      'https://extra.test/market.json',
      'remove:0',
      'accept',
      '@back',
      null,
      null,
    ]
    const requests: TuiPrompt[] = []
    ctx.provide('tui', {
      interactive: true,
      prefs: () => ({ uiLanguage: 'en' }),
      prompt: vi.fn(async (req: TuiPrompt) => { requests.push(req); return answers.shift() ?? null }),
      notice: vi.fn(),
    } as unknown as TuiService)
    ctx.provide('pluginManager', {
      listBundles: async () => [],
      listEntries: async () => [],
    } as never)
    ctx.provide('pluginMarket', {
      listIndexes: () => indexes.map(url => ({ url })),
      setIndexes,
      search: vi.fn(async () => ({ fetchedAt: '2026-12-26T00:00:00Z', entries: [] })),
    } as never)
    await ctx.plugin(commandPlugins)
    const session = createStoredSession(ctx, SessionId('plugins-market-sources'))
    const agent = { id: session.id, session, status: 'idle' } as unknown as Agent
    try {
      const res = await ctx.commands.execute(agent, '/plugins', [], new AbortController().signal)
      expect(res?.result).toMatchObject({ kind: 'success' })
      expect(setIndexes).toHaveBeenNthCalledWith(1, ['https://example.test/index.json', 'https://extra.test/market.json'])
      expect(setIndexes).toHaveBeenNthCalledWith(2, ['https://extra.test/market.json'])
      expect(indexes).toEqual(['https://extra.test/market.json'])
    } finally { await ctx.fiber.dispose() }
  })
})
