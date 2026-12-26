import { expect, it, vi } from 'vitest'
import { Context } from '@deepseek-ai/cordis'
import CommandRuntime from '@deepseek-ai/dsh-commands'
import { SessionId } from '@deepseek-ai/dsh-session'
import SessionStore from '@deepseek-ai/dsh-session-store'
import { createStoredSession } from '../test-support/session.ts'
import type { Agent } from '@deepseek-ai/dsh-agent'
import * as controls from './session.ts'

it('registers /queue through session controls and releases it on unload', async () => {
  const ctx = new Context()
  await ctx.plugin(SessionStore)
  await ctx.plugin(CommandRuntime)
  const openQueue = vi.fn(async () => {})
  ctx.provide('omdshSession', { openQueue } as never)
  ctx.provide('tui', {} as never)
  const fiber = await ctx.plugin(controls)
  const wake = vi.fn(() => true)
  const agent = {
    id: SessionId('queue-command'),
    session: createStoredSession(ctx, SessionId('queue-command')),
    status: 'running',
    inbox: { steer: [], nextTurn: [] },
    wake,
  } as unknown as Agent
  try {
    expect(ctx.commands.list(agent).filter(command => command.name === 'queue')).toHaveLength(1)
    const signal = new AbortController().signal
    const invalid = await ctx.commands.execute(agent, '/queue unused', [], signal)
    expect(invalid?.result).toEqual({ kind: 'error', text: 'Usage: /queue [resume]' })
    expect(openQueue).not.toHaveBeenCalled()
    const result = await ctx.commands.execute(agent, '/queue', [], signal)
    expect(result?.result).toEqual({ kind: 'success' })
    expect(openQueue).toHaveBeenCalledOnce()
    expect(openQueue.mock.calls[0]?.[1]).toBe(agent)

    // /queue resume while running is rejected.
    const busyResume = await ctx.commands.execute(agent, '/queue resume', [], signal)
    expect(busyResume?.result).toEqual({ kind: 'error', text: 'A turn is already running.' })
    expect(wake).not.toHaveBeenCalled()

    // /queue resume while idle with empty inbox is rejected.
    ;(agent as { status: string }).status = 'idle'
    const emptyResume = await ctx.commands.execute(agent, '/queue resume', [], signal)
    expect(emptyResume?.result).toEqual({ kind: 'error', text: 'No queued messages to resume.' })
    expect(wake).not.toHaveBeenCalled()

    // /queue resume while idle with pending messages wakes the agent.
    ;(agent.inbox as { nextTurn: unknown[] }).nextTurn = [{ id: 'm1', source: { kind: 'user' }, content: [{ type: 'text', text: 'continue' }] }]
    const resumed = await ctx.commands.execute(agent, '/queue resume', [], signal)
    expect(resumed?.result).toEqual({ kind: 'success', text: 'Resumed queued messages.' })
    expect(wake).toHaveBeenCalledOnce()

    await fiber.dispose()
    expect(ctx.commands.list(agent)).toEqual([])
  } finally { await ctx.fiber.dispose() }
})
