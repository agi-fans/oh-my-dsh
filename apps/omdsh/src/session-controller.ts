/**
 * Host session controller for background consumers.
 *
 * `dsh-schedule` resolves the Session that owns a due reminder through
 * `sessionController.resolveAgent`. A live Session returns its Agent; a cold
 * one is resumed here with its recorded Agent preset and the current default
 * model, then kept resident so delivery can append the reminder and flush it.
 * Resuming never activates or replaces the TUI's visible Session.
 * @module @agi-fans/oh-my-dsh/session-controller
 */

import type { Context } from '@deepseek-ai/cordis'
import type { Agent, AgentHandle } from '@deepseek-ai/dsh-agent'
import type {} from '@deepseek-ai/dsh-agent-default-model'
import type {} from '@deepseek-ai/dsh-agent-preset-registry'
import { SessionId } from '@deepseek-ai/dsh-session'
import type {} from '@deepseek-ai/dsh-session-projection'
import { configureAgentContext } from '@agi-fans/dsh-tui/agent-profile'

export const name = 'omdsh-session-controller'
export const inject = [
  'agents',
  'sessions',
  'sessionPersistence',
  'agentDefaultModel',
  'agentPresets',
  'sessionProjections',
]

/** The narrow surface background plugins (currently Schedule delivery) consume. */
export interface OmdshSessionController {
  /**
   * Resolve one Session to a live Agent, resuming it when it is cold.
   * @param sessionId - persisted or live Session identity.
   * @returns the Agent, or a delivery-blocking error.
   */
  resolveAgent(sessionId: SessionId): Promise<{ agent: Agent } | { error: Error }>
  /**
   * Flush and dispose a background cold-resumed AgentHandle if held here so
   * another owner (such as foreground resume or rename) can acquire its lock.
   */
  release(sessionId: SessionId): Promise<void>
  /**
   * Transfer ownership of a resident background AgentHandle (including any
   * currently running turn) without disposing or aborting it.
   */
  takeHandle(
    sessionId: SessionId,
    adopt?: (agentCtx: Context, agent: Agent) => Promise<void> | void,
  ): Promise<{ handle: AgentHandle; agentPreset: string } | undefined>
  /**
   * Return an unused handed-off background handle if a foreground switch failed
   * before activating it, preserving any active background turn.
   */
  returnHandle(sessionId: SessionId, handle: AgentHandle): boolean
  /**
   * Serialize acquire, handoff, and background resolution operations for one
   * Session so concurrent owners never race on the single-writer lock.
   */
  withSessionLock<T>(sessionId: SessionId, task: () => Promise<T>): Promise<T>
}

interface ResidentHandle {
  handle: AgentHandle
  agentCtx: Context
  agentPreset: string
}

export function apply(ctx: Context): void {
  let disposed = false
  const handles = new Map<string, ResidentHandle>()
  const handedOff = new WeakMap<AgentHandle, ResidentHandle>()
  const locks = new Map<string, Promise<void>>()

  const withSessionLock = async <T>(sessionId: SessionId, task: () => Promise<T>): Promise<T> => {
    const key = String(sessionId)
    const previous = locks.get(key) ?? Promise.resolve()
    let releaseLock!: () => void
    const current = new Promise<void>(resolve => { releaseLock = resolve })
    const chained = previous.catch(() => {}).then(() => current)
    locks.set(key, chained)
    await previous.catch(() => {})
    try {
      return await task()
    } finally {
      releaseLock()
      if (locks.get(key) === chained) locks.delete(key)
    }
  }

  const resume = async (sessionId: SessionId): Promise<{ agent: Agent } | { error: Error }> => {
    const persistence = ctx.get('sessionPersistence')
    if (persistence === undefined) return { error: new Error('Session persistence is unavailable.') }
    const stored = await persistence.stat(sessionId)
    if (stored === undefined) return { error: new Error(`Session ${sessionId} was not found.`) }
    if (stored.formatStatus === 'migration-required') {
      return { error: new Error(`Session ${sessionId} requires migration before it can receive this reminder.`) }
    }
    const selected = ctx.agentDefaultModel.currentSelection()
    try {
      let agentCtx!: Context
      let agentPreset = ''
      const handle = await ctx.agents.resume({
        resumeSessionId: sessionId,
        agentOptions: selected,
        setup: async (scopedCtx, agent) => {
          agentCtx = scopedCtx
          const configured = await configureAgentContext(scopedCtx, agent)
          agentPreset = configured.agentPreset
        },
      })
      if (disposed) {
        await handle.dispose().catch(() => {})
        return { error: new Error('Session controller is disposed.') }
      }
      handles.set(String(sessionId), { handle, agentCtx, agentPreset })
      return { agent: handle.agent }
    } catch (error) {
      return { error: error instanceof Error ? error : new Error(String(error)) }
    }
  }

  const controller: OmdshSessionController = {
    withSessionLock,
    async resolveAgent(sessionId: SessionId) {
      return withSessionLock(sessionId, async () => {
        if (disposed) return { error: new Error('Session controller is disposed.') }
        const live = ctx.agents.get(sessionId)
        if (live !== undefined) return { agent: live }
        const resident = handles.get(String(sessionId))
        if (resident !== undefined) return { agent: resident.handle.agent }
        return resume(sessionId)
      })
    },
    async takeHandle(sessionId, adopt) {
      const key = String(sessionId)
      const resident = handles.get(key)
      if (resident === undefined) return undefined
      await adopt?.(resident.agentCtx, resident.handle.agent)
      handedOff.set(resident.handle, resident)
      handles.delete(key)
      return { handle: resident.handle, agentPreset: resident.agentPreset }
    },
    returnHandle(sessionId, handle) {
      if (disposed) return false
      const key = String(sessionId)
      if (handles.has(key)) return false
      const resident = handedOff.get(handle)
      if (resident === undefined) return false
      handedOff.delete(handle)
      handles.set(key, resident)
      return true
    },
    async release(sessionId: SessionId) {
      return withSessionLock(sessionId, async () => {
        const key = String(sessionId)
        const resident = handles.get(key)
        if (resident === undefined) return
        handles.delete(key)
        const sessions = ctx.get('sessions')
        if (typeof sessions?.flush === 'function') {
          await sessions.flush(resident.handle.agent.session).catch(() => {})
        }
        await resident.handle.dispose()
      })
    },
  }

  ctx.provide('sessionController', controller)
  ctx.effect(() => async () => {
    disposed = true
    await Promise.allSettled([...locks.values()])
    const owned = [...handles.values()]
    handles.clear()
    for (const entry of owned) await entry.handle.dispose().catch(() => {})
  }, 'omdsh background session controller')
}
