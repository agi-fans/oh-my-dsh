import { mkdirSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { Context } from '@deepseek-ai/cordis'
import type { Agent } from '@deepseek-ai/dsh-agent'
import FsLocal from '@deepseek-ai/dsh-fs-local'
import { ToolCallId } from '@deepseek-ai/dsh-llm'
import { SessionId, buildSessionHeader, checkSessionLog, type SessionEvent } from '@deepseek-ai/dsh-session'
import { ArraySessionData } from '@deepseek-ai/dsh-session-data'
import SessionProjectionRegistry from '@deepseek-ai/dsh-session-projection'
import SessionStore from '@deepseek-ai/dsh-session-store'
import SystemPrompt from '@deepseek-ai/dsh-system-prompt'
import * as ToolRegistryNative from '@deepseek-ai/dsh-tool-registry-native'
import ToolsService from '@deepseek-ai/dsh-tools'
import WorkingDirectoryService from '@deepseek-ai/dsh-working-directory'
import * as toolPresentation from '../../../packages/tui/omdsh-tui/src/runtime/tool-presentation.ts'
import { attachLocalEnvironmentFallback } from './local-environment-fallback.ts'
import { createStoredSession, ensureSessionData } from './test-support/session.ts'
import type { Block } from '../../../packages/tui/omdsh-tui/src/views/transcript-types.ts'
import { blockFileAction } from '../../../packages/tui/omdsh-tui/src/views/file-actions.ts'

const roots: string[] = []
afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true })
})

function tempRoot(): string {
  const dir = mkdtempSync(join(tmpdir(), 'omdsh-local-fallback-'))
  roots.push(dir)
  return dir
}

describe('local environment fallback for historical remote sessions', () => {
  it('persists a local transition on resume ensure so replay keeps new calls local', async () => {
    const root = tempRoot()
    const localWorkspace = join(root, 'local-workspace')
    mkdirSync(localWorkspace, { recursive: true })

    const ctx = new Context()
    ensureSessionData(ctx)
    await ctx.plugin(FsLocal)
    await ctx.plugin(SessionStore)
    await ctx.plugin(SessionProjectionRegistry)
    await ctx.plugin(SystemPrompt)
    await ctx.plugin(WorkingDirectoryService, { defaultDirectory: localWorkspace })
    await ctx.plugin(ToolsService)
    await ctx.plugin(ToolRegistryNative)
    await ctx.plugin(toolPresentation)
    ctx.tools.register({
      name: 'read',
      description: 'Read',
      parameters: { type: 'object', properties: { path: { type: 'string' } } },
      presentCall: () => ({ card: 'generic', title: 'Read', locations: [{ path: 'src/index.ts', line: 1 }] }),
      presentResult: () => ({ card: 'read', path: 'src/index.ts', offset: 1, totalLines: 1, lines: [{ number: 1, text: 'x' }] }),
      output: { schema: { type: 'object' }, render: () => [] },
      execute: async () => ({}),
    })
    const off = attachLocalEnvironmentFallback(ctx)

    try {
      const id = SessionId('remote-disabled-replay')
      const header = buildSessionHeader(id, { cwd: localWorkspace, isSeeded: false })
      const priorEvents = [
        { type: 'workspace-root/change', seq: 0, time: 1, data: { cwd: localWorkspace, host: { id: 'ssh-build', cwd: '/srv/app' } } },
        { type: 'tool/call', seq: 1, time: 2, data: { turn: 1, step: 1, callId: 'c1', name: 'read', arguments: '{}' } },
      ] as unknown as SessionEvent[]
      const session = ctx.sessions.prepare(new ArraySessionData(checkSessionLog(id, header, priorEvents, undefined, 'snapshot'), ctx.sessionData), { mode: 'restore' })
      ctx.effect(() => ctx.sessions.enter(session))
      ctx.sessions.announce(session)
      const agent = { ctx, id: session.id, session, status: 'idle', inbox: { nextTurn: [], nextStep: [] } } as unknown as Agent

      expect(ctx.workingDirectory.host(session)).toEqual({ id: 'ssh-build', cwd: '/srv/app' })
      const beforeEnsure = session.snapshotEvents().length

      await ctx.workingDirectory.ensure(agent, new AbortController().signal)
      expect(ctx.workingDirectory.host(session)).toBeUndefined()
      expect(session.snapshotEvents()).toHaveLength(beforeEnsure + 1)
      expect(session.snapshotEvents().at(-1)).toMatchObject({ type: 'workspace-root/change', data: { cwd: localWorkspace } })

      const localCall = session.append('tool/call', { turn: 2, step: 1, callId: ToolCallId('c2'), name: 'read', arguments: '{}' })
      const replay = ctx.tuiToolPresentation.session(agent, session.snapshotEvents())
      expect(replay.get(1)).toMatchObject({ cwd: '/srv/app', remoteHost: 'ssh-build' })
      const localCard = replay.get(localCall.seq)
      expect(localCard).toMatchObject({ cwd: localWorkspace })
      expect(localCard?.remoteHost).toBeUndefined()
      expect(blockFileAction({
        kind: 'tool',
        callId: 'c2',
        name: 'read',
        args: '{}',
        output: 'x',
        status: 'ok',
        presentation: localCard,
      } as Block)).toBeTruthy()
    } finally {
      off()
      await ctx.fiber.dispose()
    }
  })

  it('persists a local workspace-root/change once on turn execution without remote execution support', async () => {
    const ctx = new Context()
    await ctx.plugin(SessionStore)
    const session = createStoredSession(ctx, SessionId('env-local-fallback'))
    session.append('workspace-root/change', { cwd: '/local', host: { id: 'ssh-build', cwd: '/srv/app' } })
    const remoteCall = session.append('tool/call', { turn: 1, step: 1, callId: ToolCallId('c1'), name: 'read', arguments: '{}' })
    const agent = { id: session.id, session, status: 'idle', inbox: { nextTurn: [], nextStep: [] } } as unknown as Agent
    ctx.provide('tools', { get: () => ({ presentCall: () => ({ card: 'generic' as const, title: 'Read', locations: [{ path: 'a.ts' }] }) }) } as never)
    ctx.provide('workingDirectory', {
      get: () => '/local',
      defaultDirectory: '/local',
      host: (target: typeof session) => {
        const change = target.snapshotEvents().findLast(event => event.type === 'workspace-root/change')
        return change?.type === 'workspace-root/change' ? change.data.host : undefined
      },
    } as never)
    const off = attachLocalEnvironmentFallback(ctx)
    try {
      const bridge = toolPresentation.createToolPresentationBridge(ctx)
      const countChanges = () => session.snapshotEvents().filter(event => event.type === 'workspace-root/change').length
      expect(countChanges()).toBe(1)

      await ctx.waterfall('working-directory/access', { agent, path: null, signal: new AbortController().signal }, async () => '/local')
      expect(countChanges()).toBe(2)
      expect(session.snapshotEvents().at(-1)).toMatchObject({ type: 'workspace-root/change', data: { cwd: '/local' } })

      await ctx.waterfall('working-directory/access', { agent, path: null, signal: new AbortController().signal }, async () => '/local')
      expect(countChanges()).toBe(2)

      const localCall = session.append('tool/call', { turn: 2, step: 1, callId: ToolCallId('c2'), name: 'read', arguments: '{}' })
      const replay = bridge.session(agent, session.snapshotEvents())
      expect(replay.get(remoteCall.seq)).toMatchObject({ cwd: '/srv/app', remoteHost: 'ssh-build' })
      expect(replay.get(localCall.seq)).toEqual({ cwd: '/local', call: { card: 'generic', title: 'Read', locations: [{ path: 'a.ts' }] } })
    } finally {
      off()
      await ctx.fiber.dispose()
    }
  })
})
