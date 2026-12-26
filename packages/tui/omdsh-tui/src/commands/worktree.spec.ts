import { describe, expect, it, vi } from 'vitest'
import { Context } from '@deepseek-ai/cordis'
import type { Agent } from '@deepseek-ai/dsh-agent'
import CommandRuntime from '@deepseek-ai/dsh-commands'
import { SessionId } from '@deepseek-ai/dsh-session'
import SessionStore from '@deepseek-ai/dsh-session-store'
import type { TuiPrompt, TuiService } from '../definition.ts'
import type { SessionRuntime } from '../session/session-controller.ts'
import { createStoredSession } from '../test-support/session.ts'
import * as commandWorktree from './worktree.ts'
import type { WorktreeStateLike } from './worktree.ts'

interface WorktreeFixtureOptions {
  interactive?: boolean
  state?: WorktreeStateLike
  source?: { root: string; branch?: string | null; blocker?: string | null }
  answers?: (string | null | ((request: TuiPrompt) => string | null))[]
}

async function fixture(options: WorktreeFixtureOptions = {}) {
  const ctx = new Context()
  await ctx.plugin(SessionStore)
  await ctx.plugin(CommandRuntime)
  const session = createStoredSession(ctx, SessionId('worktree-test'))
  const agent = { id: session.id, session, status: 'idle', inbox: { nextTurn: [], nextStep: [] } } as unknown as Agent
  const answers = [...(options.answers ?? [])]
  const requests: TuiPrompt[] = []
  const prompt = vi.fn(async (request: TuiPrompt) => {
    requests.push(request)
    const next = answers.shift()
    return typeof next === 'function' ? next(request) : (next ?? null)
  })
  const notice = vi.fn()
  ctx.provide('omdshSession', { assertActive: vi.fn(), controls: () => ({ agentPreset: 'standard' }) } as unknown as SessionRuntime)
  ctx.provide('tui', {
    interactive: options.interactive ?? true,
    prompt,
    notice,
    prefs: () => ({ uiLanguage: 'en' }),
  } as unknown as TuiService)

  const state: {
    worktree: WorktreeStateLike['worktree']
    request: WorktreeStateLike['request']
    missing: WorktreeStateLike['missing']
  } = {
    worktree: options.state?.worktree ?? null,
    request: options.state?.request ?? null,
    missing: options.state?.missing ?? null,
  }
  const create = vi.fn(async (_a: unknown, req: { name?: string; from?: string; fetch?: boolean }) => {
    const branch = req.name ?? 'wt-auto'
    const result = { branch, path: `/repo/.agents/worktrees/${branch}`, repositoryRoot: '/repo' }
    state.worktree = { ...result, from: req.from ?? null }
    return result
  })
  const enter = vi.fn(async (_a: unknown, req: { name: string }) => {
    const result = { branch: req.name, path: `/repo/.agents/worktrees/${req.name}`, repositoryRoot: '/repo' }
    state.worktree = result
    return result
  })
  const exit = vi.fn(async () => {
    const root = state.worktree?.repositoryRoot ?? '/repo'
    state.worktree = null
    return { path: root, branch: 'main', repositoryRoot: root }
  })
  const continueInProject = vi.fn(async () => {
    state.worktree = null
    state.missing = null
  })
  const restoreMissing = vi.fn(async () => {
    if (state.missing) {
      state.worktree = { ...state.missing }
      state.missing = null
    }
  })
  const cancel = vi.fn(() => {
    state.request = null
  })
  ctx.provide('worktrees', {
    sessionState: vi.fn(() => ({ ...state })),
    inspectSource: vi.fn(async () => options.source ?? { root: '/repo', branch: 'main' }),
    checkMissing: vi.fn(async () => state.missing ?? null),
    baseBranches: vi.fn(async () => ({
      current: { ref: 'refs/heads/main', name: 'main' },
      local: [{ ref: 'refs/heads/main', name: 'main' }, { ref: 'refs/heads/develop', name: 'develop' }],
      remotes: [{ name: 'origin', branches: [{ ref: 'refs/remotes/origin/main', name: 'main' }] }],
    })),
    create,
    enter,
    exit,
    continueInProject,
    restoreMissing,
    cancel,
  } as never)

  await ctx.plugin(commandWorktree)
  const execute = (line: string) => ctx.commands.execute(agent, line, [], new AbortController().signal)
  return { ctx, agent, requests, prompt, notice, execute, create, enter, exit, continueInProject, restoreMissing, cancel }
}

describe('/worktree command', () => {
  it('supports status, create, enter, and exit subcommands', async () => {
    const f = await fixture({ interactive: false })
    try {
      const initial = await f.execute('/worktree status')
      expect(initial?.result).toMatchObject({ kind: 'success', text: expect.stringContaining('Source checkout') })

      const created = await f.execute('/worktree create feat-new main')
      expect(created?.result).toMatchObject({ kind: 'success', text: expect.stringContaining('feat-new') })
      expect(f.create).toHaveBeenCalledWith(f.agent, { name: 'feat-new', from: 'main' }, expect.any(AbortSignal))

      const activeStatus = await f.execute('/worktree')
      expect(activeStatus?.result).toMatchObject({ kind: 'success', text: expect.stringContaining('/repo/.agents/worktrees/feat-new') })

      const left = await f.execute('/worktree exit')
      expect(left?.result).toMatchObject({ kind: 'success', text: expect.stringContaining('/repo') })
      expect(f.exit).toHaveBeenCalledTimes(1)

      const entered = await f.execute('/worktree enter feat-a')
      expect(entered?.result).toMatchObject({ kind: 'success', text: expect.stringContaining('feat-a') })
      expect(f.enter).toHaveBeenCalledWith(f.agent, { name: 'feat-a' }, expect.any(AbortSignal))
    } finally { await f.ctx.fiber.dispose() }
  })

  it('restores missing worktrees and cancels pending requests', async () => {
    const f = await fixture({
      interactive: false,
      state: {
        request: { name: 'queued-wt', from: 'main' },
        missing: { branch: 'gone-wt', path: '/repo/.agents/worktrees/gone-wt', repositoryRoot: '/repo' },
      },
    })
    try {
      const restored = await f.execute('/worktree restore')
      expect(restored?.result).toMatchObject({ kind: 'success', text: expect.stringContaining('Restored') })
      expect(f.restoreMissing).toHaveBeenCalledTimes(1)

      const cancelled = await f.execute('/worktree cancel')
      expect(cancelled?.result).toMatchObject({ kind: 'success', text: expect.stringContaining('Cancelled') })
      expect(f.cancel).toHaveBeenCalledTimes(1)
    } finally { await f.ctx.fiber.dispose() }
  })

  it('walks through interactive create with base branch picker and branch naming', async () => {
    const f = await fixture({
      interactive: true,
      answers: ['create', 'local:refs/heads/develop', 'feature/ui', null],
    })
    try {
      const res = await f.execute('/worktree')
      expect(res?.result).toMatchObject({ kind: 'success' })
      expect(f.create).toHaveBeenCalledWith(f.agent, { name: 'feature/ui', from: 'refs/heads/develop' }, expect.any(AbortSignal))
      expect(f.requests[1]?.options?.map(option => option.value)).toEqual(expect.arrayContaining(['@head', 'local:refs/heads/main', 'local:refs/heads/develop']))
    } finally { await f.ctx.fiber.dispose() }
  })
})
