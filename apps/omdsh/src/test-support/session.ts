/** In-memory Session construction helpers for app-level integration specs. */

import type { Context } from '@deepseek-ai/cordis'
import {
  buildSessionHeader,
  checkSessionLog,
  type Session,
  type SessionConstructionOptions,
  type SessionEvent,
  type SessionHeader,
  type SessionHeaderMeta,
  type SessionId,
  type SessionLogOffset,
} from '@deepseek-ai/dsh-session'
import { ArraySessionData } from '@deepseek-ai/dsh-session-data'
import '@deepseek-ai/dsh-session-store'

export interface TestSessionOptions {
  seed?: readonly SessionEvent[]
  header?: SessionHeader
  meta?: SessionHeaderMeta
  inheritedEventCount?: SessionLogOffset
  mode?: SessionConstructionOptions['mode']
}

/** Prepare, enter, and announce an in-memory Session inside `ctx.sessions`. */
export function createStoredSession(ctx: Context, id: SessionId, options: TestSessionOptions = {}): Session {
  const header = options.header ?? buildSessionHeader(id, options.meta)
  const data = new ArraySessionData(checkSessionLog(id, header, options.seed, options.inheritedEventCount, 'snapshot'))
  const session = ctx.sessions.prepare(data, { mode: options.mode ?? 'create' })
  const detach = ctx.sessions.enter(session)
  try {
    ctx.sessions.announce(session)
  } catch (error) {
    detach()
    throw error
  }
  ctx.effect(() => detach)
  return session
}
