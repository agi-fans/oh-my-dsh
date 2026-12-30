import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import { Context } from '@deepseek-ai/cordis'
import type { Agent } from '@deepseek-ai/dsh-agent'
import CommandRuntime from '@deepseek-ai/dsh-commands'
import { SessionId } from '@deepseek-ai/dsh-session'
import SessionStore from '@deepseek-ai/dsh-session-store'
import type { TuiPrompt, TuiService } from '../definition.ts'
import type { SessionRuntime } from '../session/session-controller.ts'
import { createStoredSession } from '../test-support/session.ts'
import * as commandEnv from './environment.ts'

interface HarnessOptions {
  interactive?: boolean
  promptAnswers?: (string | null | ((request: TuiPrompt) => string | null))[]
  workspaceDirs?: readonly string[]
}

async function harness(options: HarnessOptions = {}) {
  const ctx = new Context()
  await ctx.plugin(SessionStore)
  await ctx.plugin(CommandRuntime)
  const answers = [...(options.promptAnswers ?? [])]
  const prompt = vi.fn(async (request: TuiPrompt) => {
    const next = answers.shift()
    return typeof next === 'function' ? next(request) : (next ?? null)
  })
  const notice = vi.fn()
  const session = createStoredSession(ctx, SessionId('env-test'))
  const agent = { id: session.id, session, status: 'idle', inbox: { nextTurn: [], nextStep: [] } } as unknown as Agent
  ctx.provide('omdshSession', { assertActive: vi.fn(), controls: () => ({ agentPreset: 'standard' }) } as unknown as SessionRuntime)
  ctx.provide('tui', {
    prompt,
    notice,
    interactive: options.interactive ?? true,
    prefs: () => ({ uiLanguage: 'en' }),
  } as unknown as TuiService)
  if (options.workspaceDirs !== undefined) {
    const resources = options.workspaceDirs.map(path => ({ kind: 'dir' as const, path }))
    ctx.provide('workspaceRegistry', {
      environments: {
        get: (id: string) => id === 'env-1' ? { id: 'env-1', resources, createdAt: '', updatedAt: '' } : undefined,
        setResources: vi.fn(async (_id: string, next: readonly { kind: 'dir'; path: string }[]) => {
          resources.splice(0, resources.length, ...next)
          return { id: 'env-1', resources, createdAt: '', updatedAt: '' }
        }),
      },
      resolveBySession: () => ({ defaultEnvironmentId: 'env-1' }),
    } as never)
  }
  await ctx.plugin(commandEnv)
  const execute = (line: string) => ctx.commands.execute(agent, line, [], new AbortController().signal)
  return { ctx, agent, prompt, notice, execute }
}

describe('/env command', () => {
  it('lists workspace directories for bare /env and /env status when non-interactive', async () => {
    const h = await harness({ interactive: false, workspaceDirs: ['/repo/main', '/repo/shared'] })
    try {
      for (const line of ['/env status', '/env']) {
        const result = await h.execute(line)
        expect(result?.result).toMatchObject({ kind: 'success' })
        const text = result?.result.kind === 'success' ? result.result.text : ''
        expect(text).toContain('Workspace directories')
        expect(text).toContain('- `/repo/main` (main)')
        expect(text).toContain('- `/repo/shared`')
      }
    } finally { await h.ctx.fiber.dispose() }
  })

  it('manages Workspace v3 directories via /env dirs', async () => {
    const rootDir = mkdtempSync(join(tmpdir(), 'omdsh-env-dirs-root-'))
    const extraDir = mkdtempSync(join(tmpdir(), 'omdsh-env-dirs-extra-'))
    const h = await harness({ interactive: false, workspaceDirs: [rootDir] })
    try {
      const added = await h.execute(`/env dirs add ${extraDir}`)
      expect(added?.result).toMatchObject({ kind: 'success', text: expect.stringContaining(extraDir) })

      const listed = await h.execute('/env dirs list')
      expect(listed?.result).toMatchObject({ kind: 'success', text: expect.stringContaining(extraDir) })

      const primaryBlocked = await h.execute(`/env dirs remove ${rootDir}`)
      expect(primaryBlocked?.result).toMatchObject({ kind: 'error', text: expect.stringContaining('main workspace directory') })

      const removed = await h.execute(`/env dirs remove ${extraDir}`)
      expect(removed?.result).toMatchObject({ kind: 'success', text: expect.stringContaining('Removed workspace directory') })

      const listedAfter = await h.execute('/env dirs list')
      expect(listedAfter?.result).toMatchObject({ kind: 'success', text: expect.not.stringContaining(extraDir) })
    } finally {
      await h.ctx.fiber.dispose()
      rmSync(rootDir, { recursive: true, force: true })
      rmSync(extraDir, { recursive: true, force: true })
    }
  })

  it('opens the workspace directory manager from bare /env interactively', async () => {
    const h = await harness({ interactive: true, workspaceDirs: ['/repo/main'], promptAnswers: [null] })
    try {
      const result = await h.execute('/env')
      expect(result?.result).toMatchObject({ kind: 'success' })
      expect(h.prompt).toHaveBeenCalledTimes(1)
      expect(h.prompt.mock.calls[0]![0].title).toBe('Workspace directories')
    } finally { await h.ctx.fiber.dispose() }
  })

  it('rejects removed host switching syntax and reports unavailable directory management', async () => {
    const h = await harness({ interactive: false })
    try {
      const removed = await h.execute('/env build /srv/app')
      expect(removed?.result).toMatchObject({ kind: 'error', text: expect.stringContaining('Usage: /env [dirs') })
      const unavailable = await h.execute('/env dirs list')
      expect(unavailable?.result).toMatchObject({ kind: 'error', text: expect.stringContaining('Workspace directory management is unavailable') })
    } finally { await h.ctx.fiber.dispose() }
  })
})
