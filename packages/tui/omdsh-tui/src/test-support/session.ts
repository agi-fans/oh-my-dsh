/** In-memory Session construction helpers for unit and contract tests. */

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
import { Session as SessionClass } from '@deepseek-ai/dsh-session-store'

export interface TestSessionOptions {
  seed?: readonly SessionEvent[]
  header?: SessionHeader
  meta?: SessionHeaderMeta
  inheritedEventCount?: SessionLogOffset
  mode?: SessionConstructionOptions['mode']
}

function createTestSessionData(id: SessionId, options: TestSessionOptions = {}): ArraySessionData {
  const header = options.header ?? buildSessionHeader(id, options.meta)
  return new ArraySessionData(checkSessionLog(id, header, options.seed, options.inheritedEventCount, 'snapshot'))
}

/** Construct a detached in-memory Session without entering a store. */
export function createTestSession(id: SessionId, options: TestSessionOptions = {}): Session {
  return SessionClass.fromData(createTestSessionData(id, options), { mode: options.mode ?? 'create' })
}

/** Prepare, enter, and announce an in-memory Session inside `ctx.sessions`. */
export function createStoredSession(ctx: Context, id: SessionId, options: TestSessionOptions = {}): Session {
  const session = ctx.sessions.prepare(createTestSessionData(id, options), { mode: options.mode ?? 'create' })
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
