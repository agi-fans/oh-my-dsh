/** In-memory Session construction helpers for unit and contract tests. */

import { Context } from '@deepseek-ai/cordis'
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
import {
  appendInheritedSeedMarker,
  ArraySessionData,
  SessionDataService,
  type ReadonlySessionData,
  type SessionData,
  type SessionDataCreateOptions,
  type SessionDataReadOptions,
  type SessionDataWriteOptions,
} from '@deepseek-ai/dsh-session-data'
import { Session as SessionClass } from '@deepseek-ai/dsh-session-store'

export class MemorySessionDataService extends SessionDataService {
  protected override createData(header: SessionHeader, options: SessionDataCreateOptions): Promise<SessionData> {
    return Promise.resolve().then(() => {
      const log = checkSessionLog(header.id, header, options.seed, options.inheritedEventCount, 'snapshot')
      if (options.parentSource !== undefined) appendInheritedSeedMarker(log)
      return new ArraySessionData(log, this)
    })
  }

  override open(id: SessionId, options: SessionDataWriteOptions): Promise<SessionData>
  override open(id: SessionId, options: SessionDataReadOptions): Promise<ReadonlySessionData>
  override open(id: SessionId): Promise<SessionData> {
    return Promise.reject(new Error(`Session "${id}" is not persisted in MemorySessionDataService.`))
  }
}

const detachedSessionData = new MemorySessionDataService(new Context())

/** Ensure `ctx.sessionData` is mounted for tests creating sessions or projections. */
export function ensureSessionData(ctx: Context): SessionDataService {
  return ctx.get('sessionData') ?? new MemorySessionDataService(ctx)
}

export interface TestSessionOptions {
  seed?: readonly SessionEvent[]
  header?: SessionHeader
  meta?: SessionHeaderMeta
  inheritedEventCount?: SessionLogOffset
  mode?: SessionConstructionOptions['mode']
  ctx?: Context
  sessionData?: SessionDataService
}

function createTestSessionData(id: SessionId, options: TestSessionOptions = {}): ArraySessionData {
  const header = options.header ?? buildSessionHeader(id, options.meta)
  const service = options.sessionData ?? (options.ctx === undefined ? detachedSessionData : ensureSessionData(options.ctx))
  return new ArraySessionData(checkSessionLog(id, header, options.seed, options.inheritedEventCount, 'snapshot'), service)
}

/** Construct a detached in-memory Session without entering a store. */
export function createTestSession(id: SessionId, options: TestSessionOptions = {}): Session {
  return SessionClass.fromData(createTestSessionData(id, options), { mode: options.mode ?? 'create' })
}

/** Prepare, enter, and announce an in-memory Session inside `ctx.sessions`. */
export function createStoredSession(ctx: Context, id: SessionId, options: TestSessionOptions = {}): Session {
  const data = createTestSessionData(id, { ...options, sessionData: options.sessionData ?? ensureSessionData(ctx) })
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
