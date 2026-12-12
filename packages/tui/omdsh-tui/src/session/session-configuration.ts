/** Agent-preset configuration and composition guards for one session. */

import type { Context } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/dsh-agent-preset-registry'
import { KNOWN_SESSION_EVENT_TYPES, type Session } from '@deepseek-ai/dsh-session'
import type {} from '@deepseek-ai/dsh-session-projection'

/**
 * Releases v0.5.0 through v0.11.0 wrote this private event. Keep it readable
 * inside omdsh while new sessions remain portable and never append it again.
 */
function registerLegacyOmdshSessionEvents(): void {
  (KNOWN_SESSION_EVENT_TYPES as Set<string>).add('omdsh/tools-selected')
}

registerLegacyOmdshSessionEvents()

/** Agent composition may change only before any model-visible history exists. */
export function isBlankSession(session: Session): boolean {
  if (session.deriveMessages().length > 0) return false
  return !session.snapshotEvents().some(event => event.type === 'request/header'
    || event.type === 'request/context'
    || event.type === 'turn/start'
    || event.type === 'step/start'
    || event.type === 'assistant/attempt'
    || event.type === 'tool/call'
    || event.type === 'tool/result')
}

/** Whether the session can still pick or change its Agent preset before the next turn. */
export function isAgentPresetSelectable(ctx: Context, session: Session): boolean {
  const selectable = ctx.get('sessionProjections')?.getProjections(session).values.agentPresetSelectable
  if (typeof selectable === 'boolean') return selectable
  return isBlankSession(session)
}

export function formatAgentPreset(id: string): string {
  if (id === 'standard') return 'Standard'
  if (id === 'code') return 'PTC'
  if (id === 'minimal') return 'Minimal'
  if (id === 'cordis') return 'Creator'
  return id
}
