import { describe, expect, it } from 'vitest'
import { Context } from '@deepseek-ai/cordis'
import { KNOWN_SESSION_EVENT_TYPES, SessionId } from '@deepseek-ai/dsh-session'
import { createTestSession } from '../test-support/session.ts'
import {
  formatAgentPreset,
  isAgentPresetSelectable,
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

  it('reads agentPresetSelectable projection when available and falls back to blank-session check otherwise', () => {
    const ctx = new Context()
    const blank = createTestSession(SessionId('selectable-blank'))
    const nonBlank = createTestSession(SessionId('selectable-unrecorded'))
    nonBlank.append('turn/start', { turn: 1 })

    expect(isAgentPresetSelectable(ctx, blank)).toBe(true)
    expect(isAgentPresetSelectable(ctx, nonBlank)).toBe(false)

    let selectable = true
    ctx.provide('sessionProjections', {
      getProjections: () => ({ values: { agentPresetSelectable: selectable } }),
    } as never)
    expect(isAgentPresetSelectable(ctx, nonBlank)).toBe(true)

    selectable = false
    expect(isAgentPresetSelectable(ctx, blank)).toBe(false)
  })

  it('uses stable product labels for shipped concepts', () => {
    expect(['standard', 'code', 'minimal', 'cordis'].map(formatAgentPreset))
      .toEqual(['Standard', 'PTC', 'Minimal', 'Creator'])
  })
})
