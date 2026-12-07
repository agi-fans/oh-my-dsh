import { describe, expect, it } from 'vitest'
import { Context } from '@deepseek-ai/cordis'
import type { Agent } from '@deepseek-ai/dsh-agent'
import { SessionId, SessionLogOffset, SESSION_FORMAT_VERSION } from '@deepseek-ai/dsh-session'
import SessionStore from '@deepseek-ai/dsh-session-store'
import { createUserMessage } from '@deepseek-ai/dsh-llm'
import BtwService, { btwSeed } from './btw.ts'
import { createTestSession } from '../test-support/session.ts'

describe('side consultation snapshot', () => {
  it('preserves an exact prefix and closes its open tail without changing the source', () => {
    const parent = createTestSession(SessionId('parent'))
    parent.append('agent-preset/selected', { agentPreset: 'code' })
    parent.append('turn/start', { turn: 1 })
    parent.append('step/start', { turn: 1, step: 1 })
    parent.append('user/message', createUserMessage({ content: [{ type: 'text', text: 'Original question' }], source: { kind: 'user' } }), { surfaceOp: 'append' })
    const before = parent.snapshotEvents()
    const seed = btwSeed(parent, SessionId('side'), '/workspace')
    expect(seed.slice(0, before.length)).toEqual(before)
    expect(parent.snapshotEvents()).toEqual(before)
    expect(seed.at(-1)).toMatchObject({ type: 'agent-preset/selected', data: { agentPreset: 'btw' } })
    const side = createTestSession(SessionId('side'), {
      seed,
      header: { id: SessionId('side'), version: SESSION_FORMAT_VERSION, createdAt: 1, parentSession: parent.id, isSeeded: true, origin: 'side', cwd: '/workspace', agentPreset: 'btw' },
      inheritedEventCount: SessionLogOffset(before.length),
    })
    expect(side.header.origin).toBe('side')
    expect(side.inheritedEventCount).toBe(before.length)
    expect(side.ownEvents().some(event => event.type === 'turn/end' && event.data.reason.kind === 'forked')).toBe(true)
    parent.append('step/end', { turn: 1, step: 1 })
    parent.append('turn/end', { turn: 1, reason: { kind: 'completed' } })
    expect(side.snapshotEvents()).toEqual(seed)
  })

  it('rejects nested side consultations when the parent session already has origin "side"', async () => {
    const ctx = new Context()
    await ctx.plugin(SessionStore)
    ctx.provide('agents', { create: async () => { throw new Error('unexpected') }, resume: async () => { throw new Error('unexpected') } } as never)
    ctx.provide('agentPresets', {} as never)
    ctx.provide('permissionPresets', {} as never)
    ctx.provide('sessionPersistence', {} as never)
    await ctx.plugin(BtwService)
    const side = createTestSession(SessionId('side-parent'), { meta: { origin: 'side', cwd: '/workspace', isSeeded: false } })
    const agent = { id: side.id, session: side } as unknown as Agent
    expect(() => ctx.omdshBtw.consult(agent, 'Nested?', { provider: 'p', model: 'm' }, new AbortController().signal, () => {}))
      .toThrow('Side consultations cannot be nested inside a side session.')
    await ctx.fiber.dispose()
  })
})
