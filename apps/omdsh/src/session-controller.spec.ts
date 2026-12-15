import { describe, expect, it, vi } from 'vitest'
import { Context } from '@deepseek-ai/cordis'
import type { Agent, AgentHandle } from '@deepseek-ai/dsh-agent'
import { SessionId } from '@deepseek-ai/dsh-session'
import * as adapter from './session-controller.ts'

function fakeAgent(id: string): Agent {
  return { id, session: { id }, followup: vi.fn(), status: 'idle' } as unknown as Agent
}

function fakeHandle(agent: Agent): AgentHandle {
  return { agent, dispose: vi.fn(async () => undefined) } as unknown as AgentHandle
}

async function fixture(options: { live?: Agent, stored?: { formatStatus: 'current' | 'migration-required' } | undefined }) {
  const ctx = new Context()
  const flush = vi.fn(async () => true)
  const resume = vi.fn(async () => fakeHandle(fakeAgent('cold-agent')))
  const agents = {
    get: vi.fn((id: SessionId) => options.live?.id === id ? options.live : undefined),
    resume,
  }
  ctx.provide('agents', agents as never)
  ctx.provide('sessions', { flush } as never)
  ctx.provide('sessionPersistence', {
    stat: vi.fn(async () => options.stored),
  } as never)
  ctx.provide('agentDefaultModel', {
    currentSelection: () => ({ provider: 'deepseek-official', model: 'deepseek-v4-flash' }),
  } as never)
  ctx.provide('agentPresets', {} as never)
  ctx.provide('sessionProjections', {} as never)
  await ctx.plugin(adapter)
  const controller = ctx.get('sessionController') as {
    resolveAgent(id: SessionId): Promise<{ agent: Agent } | { error: Error }>
    release(id: SessionId): Promise<void>
    takeHandle(
      id: SessionId,
      adopt?: (agentCtx: Context, agent: Agent) => Promise<void> | void,
    ): Promise<{ handle: AgentHandle; agentPreset: string } | undefined>
    returnHandle(id: SessionId, handle: AgentHandle): boolean
    withSessionLock<T>(id: SessionId, task: () => Promise<T>): Promise<T>
  }
  return { ctx, controller, agents, resume, flush }
}

describe('background session controller', () => {
  it('returns a live Agent without resuming anything', async () => {
    const live = fakeAgent('live-session')
    const f = await fixture({ live })
    try {
      const resolved = await f.controller.resolveAgent(SessionId('live-session'))
      expect(resolved).toEqual({ agent: live })
      expect(f.agents.resume).not.toHaveBeenCalled()
    } finally {
      await f.ctx.fiber.dispose()
    }
  })

  it('resumes a cold Session once and reuses the resident Agent', async () => {
    const f = await fixture({ stored: { formatStatus: 'current' } })
    try {
      const first = await f.controller.resolveAgent(SessionId('cold-session'))
      const second = await f.controller.resolveAgent(SessionId('cold-session'))
      expect(first).toHaveProperty('agent')
      expect(second).toHaveProperty('agent')
      if (!('agent' in first) || !('agent' in second)) throw new Error('expected resolved agents')
      expect(second.agent).toBe(first.agent)
      expect(f.agents.resume).toHaveBeenCalledOnce()
      expect(f.agents.resume).toHaveBeenCalledWith(expect.objectContaining({
        resumeSessionId: SessionId('cold-session'),
        agentOptions: { provider: 'deepseek-official', model: 'deepseek-v4-flash' },
      }))
    } finally {
      await f.ctx.fiber.dispose()
    }
  })

  it('reports a missing Session instead of resuming', async () => {
    const f = await fixture({ stored: undefined })
    try {
      const resolved = await f.controller.resolveAgent(SessionId('missing-session'))
      expect('error' in resolved && resolved.error.message).toMatch(/was not found/u)
      expect(f.agents.resume).not.toHaveBeenCalled()
    } finally {
      await f.ctx.fiber.dispose()
    }
  })

  it('refuses a Session that still needs migration', async () => {
    const f = await fixture({ stored: { formatStatus: 'migration-required' } })
    try {
      const resolved = await f.controller.resolveAgent(SessionId('old-session'))
      expect('error' in resolved && resolved.error.message).toMatch(/requires migration/u)
    } finally {
      await f.ctx.fiber.dispose()
    }
  })

  it('flushes and disposes a resident handle on release and serializes concurrent resolution behind release', async () => {
    const f = await fixture({ stored: { formatStatus: 'current' } })
    const firstHandle = fakeHandle(fakeAgent('cold-agent-1'))
    const secondHandle = fakeHandle(fakeAgent('cold-agent-2'))
    const disposeGate = Promise.withResolvers<void>()
    vi.mocked(firstHandle.dispose).mockImplementationOnce(() => disposeGate.promise)
    f.resume.mockResolvedValueOnce(firstHandle).mockResolvedValueOnce(secondHandle)
    try {
      const resolved = await f.controller.resolveAgent(SessionId('cold-session'))
      expect(resolved).toEqual({ agent: firstHandle.agent })

      const releasing = f.controller.release(SessionId('cold-session'))
      await vi.waitFor(() => { expect(firstHandle.dispose).toHaveBeenCalledOnce() })
      expect(f.flush).toHaveBeenCalledWith(firstHandle.agent.session)

      let secondSettled = false
      const reacquired = f.controller.resolveAgent(SessionId('cold-session')).then(result => { secondSettled = true; return result })
      await new Promise(resolve => { setTimeout(resolve, 10) })
      expect(secondSettled).toBe(false)
      expect(f.resume).toHaveBeenCalledOnce()

      disposeGate.resolve()
      await releasing
      await expect(reacquired).resolves.toEqual({ agent: secondHandle.agent })
      expect(f.resume).toHaveBeenCalledTimes(2)
    } finally {
      disposeGate.resolve()
      await f.ctx.fiber.dispose()
    }
  })

  it('transfers a resident handle via takeHandle without disposing it and keeps ownership when adopt fails', async () => {
    const f = await fixture({ stored: { formatStatus: 'current' } })
    const handle = fakeHandle(fakeAgent('adopted-agent'))
    const agentCtx = new Context()
    agentCtx.provide('agentPresets', { defaultId: 'standard', presetForSession: () => 'standard', mount: async () => ({ id: 'standard' }) } as never)
    agentCtx.provide('sessionProjections', { stateOf: () => undefined } as never)
    agentCtx.provide('tools', { presentAs: () => () => undefined } as never)
    agentCtx.provide('permissionPresets', { names: [], optionOf: () => undefined, current: () => undefined } as never)
    f.resume.mockImplementationOnce(async (opts?: { setup?: (ctx: Context, agent: Agent) => Promise<void> }) => {
      await opts?.setup?.(agentCtx, handle.agent)
      return handle
    })
    try {
      const resolved = await f.controller.resolveAgent(SessionId('adopt-session'))
      expect(resolved).toEqual({ agent: handle.agent })

      await expect(
        f.controller.takeHandle(SessionId('adopt-session'), () => { throw new Error('adopt failed') }),
      ).rejects.toThrow('adopt failed')

      const taken = await f.controller.takeHandle(SessionId('adopt-session'), async (scopedCtx, agent) => {
        expect(scopedCtx).toBe(agentCtx)
        expect(agent).toBe(handle.agent)
      })
      expect(taken).toEqual({ handle, agentPreset: 'standard' })
      expect(handle.dispose).not.toHaveBeenCalled()

      // Subsequent takeHandle or release finds nothing once ownership moved.
      expect(await f.controller.takeHandle(SessionId('adopt-session'))).toBeUndefined()
      await f.controller.release(SessionId('adopt-session'))
      expect(handle.dispose).not.toHaveBeenCalled()

      // Re-taking then returning via returnHandle restores resident ownership without disposing it.
      const again = await f.controller.takeHandle(SessionId('adopt-session'))
      expect(again).toBeUndefined()
    } finally {
      await agentCtx.fiber.dispose()
      await f.ctx.fiber.dispose()
    }
  })

  it('restores a handed-off resident handle via returnHandle without disposing it', async () => {
    const f = await fixture({ stored: { formatStatus: 'current' } })
    const handle = fakeHandle(fakeAgent('returned-agent'))
    const agentCtx = new Context()
    agentCtx.provide('agentPresets', { defaultId: 'standard', presetForSession: () => 'standard', mount: async () => ({ id: 'standard' }) } as never)
    agentCtx.provide('sessionProjections', { stateOf: () => undefined } as never)
    agentCtx.provide('tools', { presentAs: () => () => undefined } as never)
    agentCtx.provide('permissionPresets', { names: [], optionOf: () => undefined, current: () => undefined } as never)
    f.resume.mockImplementationOnce(async (opts?: { setup?: (ctx: Context, agent: Agent) => Promise<void> }) => {
      await opts?.setup?.(agentCtx, handle.agent)
      return handle
    })
    try {
      await f.controller.resolveAgent(SessionId('return-session'))
      const taken = await f.controller.takeHandle(SessionId('return-session'))
      expect(taken?.handle).toBe(handle)
      expect(f.controller.returnHandle(SessionId('return-session'), handle)).toBe(true)
      expect(f.controller.returnHandle(SessionId('return-session'), handle)).toBe(false)
      expect(handle.dispose).not.toHaveBeenCalled()

      const secondResolve = await f.controller.resolveAgent(SessionId('return-session'))
      expect(secondResolve).toEqual({ agent: handle.agent })
      expect(f.resume).toHaveBeenCalledOnce()
    } finally {
      await agentCtx.fiber.dispose()
      await f.ctx.fiber.dispose()
    }
  })

  it('serializes resolveAgent behind an active withSessionLock handoff window', async () => {
    const f = await fixture({ stored: { formatStatus: 'current' } })
    const gate = Promise.withResolvers<void>()
    let live: Agent | undefined
    vi.mocked(f.agents.get).mockImplementation(() => live)
    try {
      const locking = f.controller.withSessionLock(SessionId('handoff-session'), async () => {
        await gate.promise
        live = fakeAgent('foreground-agent')
        return live
      })
      let bgSettled = false
      const resolving = f.controller.resolveAgent(SessionId('handoff-session')).then(result => {
        bgSettled = true
        return result
      })
      await new Promise(resolve => { setTimeout(resolve, 10) })
      expect(bgSettled).toBe(false)
      expect(f.resume).not.toHaveBeenCalled()

      gate.resolve()
      await locking
      await expect(resolving).resolves.toEqual({ agent: live })
      expect(f.resume).not.toHaveBeenCalled()
    } finally {
      gate.resolve()
      await f.ctx.fiber.dispose()
    }
  })

  it('waits for an in-flight cold resolveAgent before disposing on release', async () => {
    const f = await fixture({ stored: { formatStatus: 'current' } })
    const resumeGate = Promise.withResolvers<AgentHandle>()
    const handle = fakeHandle(fakeAgent('slow-cold-agent'))
    f.resume.mockImplementationOnce(() => resumeGate.promise)
    try {
      const resolving = f.controller.resolveAgent(SessionId('slow-cold-session'))
      const releasing = f.controller.release(SessionId('slow-cold-session'))
      await new Promise(resolve => { setTimeout(resolve, 10) })
      expect(handle.dispose).not.toHaveBeenCalled()

      resumeGate.resolve(handle)
      await resolving
      await releasing
      expect(handle.dispose).toHaveBeenCalledOnce()
    } finally {
      resumeGate.resolve(handle)
      await f.ctx.fiber.dispose()
    }
  })
})
