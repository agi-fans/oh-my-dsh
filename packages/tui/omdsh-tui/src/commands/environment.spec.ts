import { describe, expect, it, vi } from 'vitest'
import { Context } from '@deepseek-ai/cordis'
import type { Agent } from '@deepseek-ai/dsh-agent'
import CommandRuntime from '@deepseek-ai/dsh-commands'
import type { EnvironmentConfirmation, EnvironmentContext, EnvironmentRegistry } from '@deepseek-ai/dsh-environment'
import { SessionId } from '@deepseek-ai/dsh-session'
import SessionStore from '@deepseek-ai/dsh-session-store'
import { WorktreeSessionError, type ToolEnvironmentHost, type ToolEnvironmentSelection } from '@deepseek-ai/dsh-tool-environment'
import type { TuiPrompt, TuiService } from '../definition.ts'
import type { SessionRuntime } from '../session/session-controller.ts'
import { createStoredSession } from '../test-support/session.ts'
import * as commandEnv from './environment.ts'

interface HarnessOptions {
  withToolEnv?: boolean
  interactive?: boolean
  hosts?: readonly ToolEnvironmentHost[]
  initialSelection?: ToolEnvironmentSelection
  promptAnswers?: (string | null | ((request: TuiPrompt) => string | null))[]
  tree?: Readonly<Record<string, { name: string; path: string; hidden: boolean }[]>>
  confirmQuestion?: EnvironmentConfirmation
  worktreeLocked?: boolean
  defaultCwd?: string
  missingPaths?: readonly string[]
}

async function harness(options: HarnessOptions = {}) {
  const ctx = new Context()
  await ctx.plugin(SessionStore)
  await ctx.plugin(CommandRuntime)

  let selected: ToolEnvironmentSelection | undefined = options.initialSelection
  const hosts: readonly ToolEnvironmentHost[] = options.hosts ?? [
    { handle: 'local', displayName: 'Local machine', local: true, platform: process.platform },
    { handle: 'ssh-build', displayName: 'build', local: false },
  ]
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

  const set = vi.fn(async (_s: unknown, target: ToolEnvironmentSelection | undefined) => {
    if (options.worktreeLocked) throw new WorktreeSessionError()
    selected = target
    return target
  })

  if (options.withToolEnv !== false) {
    let trusted = options.confirmQuestion === undefined
    ctx.provide('toolEnvironments', {
      hosts: () => hosts,
      selectionOf: () => selected,
      set,
    } as never)

    const define = vi.fn((fn: (args: { base: string | null; path: string | null }, env: Pick<EnvironmentContext, 'fs' | 'path' | 'cwd'>) => Promise<unknown>) => {
      return async (_handle: unknown, args: { base: string | null; path: string | null }, runOptions: { signal: AbortSignal; confirm?: (q: EnvironmentConfirmation) => Promise<boolean> }) => {
        if (!trusted) {
          const accepted = await runOptions.confirm?.(options.confirmQuestion!)
          if (!accepted) throw new Error('ENVIRONMENT_SSH_HOST_KEY_UNTRUSTED')
          trusted = true
        }
        const tree = options.tree ?? {
          '/srv': [{ name: 'app', path: '/srv/app', hidden: false }],
          '/srv/app': [{ name: 'packages', path: '/srv/app/packages', hidden: false }],
        }
        const fakeEnv: Pick<EnvironmentContext, 'fs' | 'path' | 'cwd'> = {
          cwd: options.defaultCwd ?? '/srv',
          path: {
            resolve: (base: string, target: string) => target.startsWith('/') ? target : `${base.replace(/\/$/u, '')}/${target}`,
            dirname: (value: string) => {
              const parts = value.replace(/\/+$/u, '').split('/').filter(Boolean)
              return parts.length <= 1 ? '/' : '/' + parts.slice(0, -1).join('/')
            },
            join: (base: string, child: string) => `${base === '/' ? '' : base}/${child}`,
          } as never,
          fs: {
            stat: async (path: string) => {
              if (path === '/srv/missing' || options.missingPaths?.includes(path)) throw Object.assign(new Error('missing'), { code: 'ENOENT' })
              if (path === '/srv/file.txt') return { isDirectory: () => false }
              return { isDirectory: () => true }
            },
            realpath: async (path: string) => path,
            readdir: async (path: string) => (tree[path] ?? []).map(entry => ({ name: entry.name, isDirectory: () => true })),
          } as never,
        }
        return fn(args, fakeEnv)
      }
    })
    ctx.provide('environments', { handle: (id: string) => ({ id }), define } as unknown as EnvironmentRegistry)
  }

  await ctx.plugin(commandEnv)
  const execute = (line: string) => ctx.commands.execute(agent, line, [], new AbortController().signal)
  return { ctx, agent, prompt, notice, set, execute, selected: () => selected }
}

describe('/env command', () => {
  it('explains how to enable remote SSH environments when toolEnvironments is unmounted', async () => {
    const h = await harness({ withToolEnv: false })
    try {
      const result = await h.execute('/env')
      expect(result?.result).toMatchObject({
        kind: 'error',
        text: expect.stringContaining('Remote SSH environments (experimental)'),
      })
    } finally { await h.ctx.fiber.dispose() }
  })

  it('reports status in non-interactive mode and handles /env local and /env <host> <path>', async () => {
    const h = await harness({ interactive: false, initialSelection: { host: 'ssh-build', cwd: '/srv/app' } })
    try {
      const bareStatus = await h.execute('/env')
      expect(bareStatus?.result).toMatchObject({ kind: 'success', text: expect.stringContaining('ssh-build') })

      const switchedRemote = await h.execute('/env build /srv/app/packages')
      expect(switchedRemote?.result).toMatchObject({ kind: 'success', text: expect.stringContaining('/srv/app/packages') })
      expect(h.set).toHaveBeenCalledWith(h.agent.session, { host: 'ssh-build', cwd: '/srv/app/packages' })

      const switchedLocal = await h.execute('/env local')
      expect(switchedLocal?.result).toMatchObject({ kind: 'success', text: expect.stringContaining('local machine') })
      expect(h.set).toHaveBeenCalledWith(h.agent.session, undefined)
    } finally { await h.ctx.fiber.dispose() }
  })

  it('prompts for unknown SSH host keys before browsing and respects declined confirmation', async () => {
    const question: EnvironmentConfirmation = {
      hostname: 'build.example.com',
      port: 2222,
      keys: [{ type: 'ED25519', fingerprint: 'SHA256:abc123fingerprint' }],
      detail: 'build.example.com',
    }
    const declined = await harness({ confirmQuestion: question, promptAnswers: ['host:ssh-build', 'cancel', '@cancel'] })
    try {
      await declined.execute('/env')
      expect(declined.set).not.toHaveBeenCalled()
      expect(declined.prompt.mock.calls[1]![0].detail).toContain('SHA256:abc123fingerprint')
      expect(declined.prompt.mock.calls[2]![0].detail).toContain('ENVIRONMENT_SSH_HOST_KEY_UNTRUSTED')
    } finally { await declined.ctx.fiber.dispose() }

    const accepted = await harness({
      confirmQuestion: question,
      promptAnswers: ['host:ssh-build', 'accept', 'dir:/srv/app', '@use'],
    })
    try {
      await accepted.execute('/env')
      expect(accepted.set).toHaveBeenCalledWith(accepted.agent.session, { host: 'ssh-build', cwd: '/srv/app' })
      expect(accepted.notice).toHaveBeenCalledWith(expect.stringContaining('/srv/app'))
    } finally { await accepted.ctx.fiber.dispose() }
  })

  it('supports manual path entry, missing-directory validation, and surfaces WorktreeSessionError', async () => {
    const h = await harness({
      promptAnswers: ['host:ssh-build', '@input', '/srv/missing', '@input', '/srv/app', '@use'],
    })
    try {
      await h.execute('/env')
      const retryPrompt = h.prompt.mock.calls[3]![0]
      expect(retryPrompt.detail).toContain('Remote path is not a directory: /srv/missing')
      expect(h.set).toHaveBeenCalledWith(h.agent.session, { host: 'ssh-build', cwd: '/srv/app' })
    } finally { await h.ctx.fiber.dispose() }

    const locked = await harness({ worktreeLocked: true, interactive: false })
    try {
      const res = await locked.execute('/env build /srv/app')
      expect(res?.result).toMatchObject({ kind: 'error', text: expect.stringContaining('worktree') })
    } finally { await locked.ctx.fiber.dispose() }
  })

  it('falls back to the remote default directory or host list when the active remote directory no longer exists', async () => {
    const recovered = await harness({
      initialSelection: { host: 'ssh-build', cwd: '/srv/missing' },
      promptAnswers: ['host:ssh-build', '@use'],
    })
    try {
      await recovered.execute('/env')
      expect(recovered.prompt).toHaveBeenCalledTimes(2)
      expect(recovered.prompt.mock.calls[1]![0].detail).toContain('Remote path is not a directory: /srv/missing')
      expect(recovered.prompt.mock.calls[1]![0].detail).toContain('Current path: /srv')
      expect(recovered.set).toHaveBeenCalledWith(recovered.agent.session, { host: 'ssh-build', cwd: '/srv' })
    } finally { await recovered.ctx.fiber.dispose() }

    const bothMissing = await harness({
      initialSelection: { host: 'ssh-build', cwd: '/srv/missing' },
      defaultCwd: '/srv/gone',
      missingPaths: ['/srv/missing', '/srv/gone'],
      promptAnswers: ['host:ssh-build', '@cancel'],
    })
    try {
      await bothMissing.execute('/env')
      expect(bothMissing.prompt).toHaveBeenCalledTimes(2)
      expect(bothMissing.prompt.mock.calls[1]![0]).toMatchObject({
        title: 'Execution environment',
        detail: expect.stringContaining('Remote path is not a directory: /srv/gone'),
      })
      expect(bothMissing.set).not.toHaveBeenCalled()
    } finally { await bothMissing.ctx.fiber.dispose() }
  })
})
