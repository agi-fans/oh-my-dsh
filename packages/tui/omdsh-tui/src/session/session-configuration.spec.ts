import { describe, expect, it } from 'vitest'
import { KNOWN_SESSION_EVENT_TYPES, SessionId } from '@deepseek-ai/dsh-session'
import { createTestSession } from '../test-support/session.ts'
import {
  formatAgentPreset,
  isBlankSession,
} from './session-configuration.ts'

describe('session configuration', () => {
  it('keeps legacy private events readable inside omdsh', () => {
    expect(KNOWN_SESSION_EVENT_TYPES.has('omdsh/tools-selected')).toBe(true)
  })

  it('locks composition only after model work begins', () => {
    const session = createTestSession(SessionId('configuration-blank'))
    expect(isBlankSession(session)).toBe(true)
    session.append('plan/mode', { active: true })
    expect(isBlankSession(session)).toBe(true)
    session.append('turn/start', { turn: 1 })
    expect(isBlankSession(session)).toBe(false)
  })

  it('uses stable product labels for shipped concepts', () => {
    expect(['standard', 'code', 'minimal', 'cordis'].map(formatAgentPreset))
      .toEqual(['Standard', 'PTC', 'Minimal', 'Creator'])
  })
})
