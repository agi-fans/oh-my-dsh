import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import { Context } from '@deepseek-ai/cordis'
import type { Agent } from '@deepseek-ai/dsh-agent'
import CommandRuntime from '@deepseek-ai/dsh-commands'
import type { ExecHostConfirmation, ExecHostContext, ExecHostRegistry } from '@deepseek-ai/dsh-exec-host'
import { SessionId } from '@deepseek-ai/dsh-session'
import SessionStore from '@deepseek-ai/dsh-session-store'
import type { AllowedHost } from '@deepseek-ai/dsh-exec-host-policy'
import type { TuiPrompt, TuiService } from '../definition.ts'
import type { SessionRuntime } from '../session/session-controller.ts'
import { createStoredSession } from '../test-support/session.ts'
import * as commandEnv from './environment.ts'
import { applyEnvironmentSpec, formatExecHostError, parseEnvSpec } from './environment.ts'

interface HarnessOptions {
  withToolEnv?: boolean
  interactive?: boolean
  remoteHosts?: readonly { handle: string; displayName: string }[]
  initialSelection?: AllowedHost
  promptAnswers?: (string | null | ((request: TuiPrompt) => string | null))[]
  tree?: Readonly<Record<string, { name: string; path: string; hidden: boolean }[]>>
  confirmQuestion?: ExecHostConfirmation
  worktreeLocked?: boolean
  defaultCwd?: string
  missingPaths?: readonly string[]
  capabilities?: (handle: unknown, options: { signal: AbortSignal; progress?: { stage(s: string): void; log(l: string, m: string): void } }) => Promise<unknown>
}

async function harness(options: HarnessOptions = {}) {
  const ctx = new Context()
  await ctx.plugin(SessionStore)
  await ctx.plugin(CommandRuntime)

  let selected: AllowedHost = options.initialSelection ?? { kind: 'local' }
  let allowed: readonly AllowedHost[] = [selected]
  const remoteHosts = options.remoteHosts ?? [
    { handle: 'ssh-build', displayName: 'build' },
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

  const setAllowedHosts = vi.fn((_s: unknown, hosts: readonly AllowedHost[]) => {
    allowed = hosts
  })
  const setCurrentHost = vi.fn(async (_a: unknown, target: AllowedHost) => {
    if (options.worktreeLocked) throw new Error('Cannot switch execution hosts while the session is in a worktree (WORKTREE_HOST_UNSUPPORTED).')
    selected = target
  })

  if (options.withToolEnv !== false) {
    let trusted = options.confirmQuestion === undefined
    ctx.provide('execHostPolicy', {
      localAlias: 'local',
      canSwitchHosts: () => allowed.length > 1,
      allowedHosts: () => allowed,
      setAllowedHosts,
      currentHost: () => selected,
      setCurrentHost,
    } as never)

    const define = vi.fn((fn: (args: { base: string | null; path: string | null }, env: Pick<ExecHostContext, 'fs' | 'path' | 'cwd'>) => Promise<unknown>) => {
      return async (_handle: unknown, args: { base: string | null; path: string | null }, runOptions: { signal: AbortSignal; confirm?: (q: ExecHostConfirmation) => Promise<boolean> }) => {
        if (!trusted) {
          const accepted = await runOptions.confirm?.(options.confirmQuestion!)
          if (!accepted) throw new Error('EXEC_HOST_SSH_HOST_KEY_UNTRUSTED')
          trusted = true
        }
        const tree = options.tree ?? {
          '/srv': [{ name: 'app', path: '/srv/app', hidden: false }],
          '/srv/app': [{ name: 'packages', path: '/srv/app/packages', hidden: false }],
        }
        const fakeEnv: Pick<ExecHostContext, 'fs' | 'path' | 'cwd'> = {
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
    ctx.provide('execHosts', {
      list: () => remoteHosts,
      handle: (id: string) => ({ id }),
      define,
      ...(options.capabilities === undefined ? {} : { capabilities: options.capabilities }),
    } as unknown as ExecHostRegistry)
  }

  await ctx.plugin(commandEnv)
  const execute = (line: string) => ctx.commands.execute(agent, line, [], new AbortController().signal)
  return { ctx, agent, prompt, notice, setAllowedHosts, setCurrentHost, execute, selected: () => selected, allowed: () => allowed }
}

describe('/env command', () => {
  it('explains how to enable remote SSH environments when execHostPolicy is unmounted', async () => {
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
    const h = await harness({ interactive: false, initialSelection: { kind: 'exec-host', id: 'ssh-build', cwd: '/srv/app' } })
    try {
      const bareStatus = await h.execute('/env')
      expect(bareStatus?.result).toMatchObject({ kind: 'success', text: expect.stringContaining('ssh-build') })

      const switchedRemote = await h.execute('/env build /srv/app/packages')
      expect(switchedRemote?.result).toMatchObject({ kind: 'success', text: expect.stringContaining('/srv/app/packages') })
      expect(h.setAllowedHosts).toHaveBeenCalledWith(h.agent.session, [{ kind: 'exec-host', id: 'ssh-build', cwd: '/srv/app/packages' }])
      expect(h.setCurrentHost).toHaveBeenCalledWith(h.agent, { kind: 'exec-host', id: 'ssh-build', cwd: '/srv/app/packages' }, expect.any(AbortSignal))

      const switchedLocal = await h.execute('/env local')
      expect(switchedLocal?.result).toMatchObject({ kind: 'success', text: expect.stringContaining('local machine') })
      expect(h.setAllowedHosts).toHaveBeenCalledWith(h.agent.session, [{ kind: 'local' }])
      expect(h.setCurrentHost).toHaveBeenCalledWith(h.agent, { kind: 'local' }, expect.any(AbortSignal))
    } finally { await h.ctx.fiber.dispose() }
  })

  it('prompts for unknown SSH host keys before browsing and respects declined confirmation', async () => {
    const question: ExecHostConfirmation = {
      hostname: 'build.example.com',
      port: 2222,
      keys: [{ type: 'ED25519', fingerprint: 'SHA256:abc123fingerprint' }],
      detail: 'build.example.com',
    }
    const declined = await harness({ confirmQuestion: question, promptAnswers: ['host:ssh-build', 'cancel', '@cancel'] })
    try {
      await declined.execute('/env')
      expect(declined.setCurrentHost).not.toHaveBeenCalled()
      expect(declined.prompt.mock.calls[1]![0].detail).toContain('SHA256:abc123fingerprint')
      expect(declined.prompt.mock.calls[2]![0].detail).toContain('EXEC_HOST_SSH_HOST_KEY_UNTRUSTED')
    } finally { await declined.ctx.fiber.dispose() }

    const accepted = await harness({
      confirmQuestion: question,
      promptAnswers: ['host:ssh-build', 'accept', 'dir:/srv/app', '@use'],
    })
    try {
      await accepted.execute('/env')
      expect(accepted.setCurrentHost).toHaveBeenCalledWith(accepted.agent, { kind: 'exec-host', id: 'ssh-build', cwd: '/srv/app' }, expect.any(AbortSignal))
      expect(accepted.notice).toHaveBeenCalledWith(expect.stringContaining('/srv/app'))
    } finally { await accepted.ctx.fiber.dispose() }
  })

  it('supports manual path entry, missing-directory validation, and rolls back allowedHosts on worktree rejection', async () => {
    const h = await harness({
      promptAnswers: ['host:ssh-build', '@input', '/srv/missing', '@input', '/srv/app', '@use'],
    })
    try {
      await h.execute('/env')
      const retryPrompt = h.prompt.mock.calls[3]![0]
      expect(retryPrompt.detail).toContain('Remote path is not a directory: /srv/missing')
      expect(h.setCurrentHost).toHaveBeenCalledWith(h.agent, { kind: 'exec-host', id: 'ssh-build', cwd: '/srv/app' }, expect.any(AbortSignal))
    } finally { await h.ctx.fiber.dispose() }

    const locked = await harness({ worktreeLocked: true, interactive: false })
    try {
      const res = await locked.execute('/env build /srv/app')
      expect(res?.result).toMatchObject({ kind: 'error', text: expect.stringContaining('worktree') })
      expect(locked.allowed()).toEqual([{ kind: 'local' }])
    } finally { await locked.ctx.fiber.dispose() }
  })

  it('falls back to the remote default directory or host list when the active remote directory no longer exists', async () => {
    const recovered = await harness({
      initialSelection: { kind: 'exec-host', id: 'ssh-build', cwd: '/srv/missing' },
      promptAnswers: ['host:ssh-build', '@use'],
    })
    try {
      await recovered.execute('/env')
      expect(recovered.prompt).toHaveBeenCalledTimes(2)
      expect(recovered.prompt.mock.calls[1]![0].detail).toContain('Remote path is not a directory: /srv/missing')
      expect(recovered.prompt.mock.calls[1]![0].detail).toContain('Current path: /srv')
      expect(recovered.setCurrentHost).toHaveBeenCalledWith(recovered.agent, { kind: 'exec-host', id: 'ssh-build', cwd: '/srv' }, expect.any(AbortSignal))
    } finally { await recovered.ctx.fiber.dispose() }

    const bothMissing = await harness({
      initialSelection: { kind: 'exec-host', id: 'ssh-build', cwd: '/srv/missing' },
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
      expect(bothMissing.setCurrentHost).not.toHaveBeenCalled()
    } finally { await bothMissing.ctx.fiber.dispose() }
  })

  it('lists Workspace v3 directories in /env status when the session environment has multiple folders', async () => {
    const h = await harness({ interactive: false })
    h.ctx.provide('workspaceRegistry', {
      environments: {
        get: (id: string) => id === 'env-1'
          ? { id: 'env-1', resources: [{ kind: 'dir', path: '/repo/main' }, { kind: 'dir', path: '/repo/shared' }], createdAt: '', updatedAt: '' }
          : undefined,
      },
      resolveBySession: () => ({ defaultEnvironmentId: 'env-1' }),
    } as never)
    try {
      const result = await h.execute('/env status')
      expect(result?.result).toMatchObject({ kind: 'success' })
      const text = result?.result.kind === 'success' ? result.result.text : ''
      expect(text).toContain('Workspace directories:')
      expect(text).toContain('`/repo/main`, `/repo/shared`')
    } finally { await h.ctx.fiber.dispose() }
  })

  it('filters remote hosts whose handle collides with localAlias', async () => {
    const h = await harness({
      interactive: false,
      remoteHosts: [
        { handle: 'local', displayName: 'local-shadow' },
        { handle: 'ssh-build', displayName: 'build' },
      ],
    })
    try {
      const result = await h.execute('/env status')
      const text = result?.result.kind === 'success' ? result.result.text : ''
      expect(text).not.toContain('local-shadow')
      expect(text).toContain('ssh-build')
    } finally { await h.ctx.fiber.dispose() }
  })

  it('supports multi-host /env allow and reports model switching in /env status', async () => {
    const h = await harness({
      interactive: false,
      remoteHosts: [
        { handle: 'ssh-build', displayName: 'build' },
        { handle: 'ssh-gpu', displayName: 'gpu' },
      ],
    })
    try {
      const res = await h.execute('/env allow local build:/srv/app')
      expect(res?.result).toMatchObject({
        kind: 'success',
        text: expect.stringContaining('Model switching (list_host / change_host) is enabled'),
      })
      expect(h.allowed()).toEqual([
        { kind: 'local' },
        { kind: 'exec-host', id: 'ssh-build', cwd: '/srv/app' },
      ])
      // Current host stayed local because local remained in allowedHosts.
      expect(h.selected()).toEqual({ kind: 'local' })

      const status = await h.execute('/env status')
      const statusText = status?.result.kind === 'success' ? status.result.text : ''
      expect(statusText).toContain('enabled (`list_host`, `change_host`)')
      expect(statusText).toContain('Allowed hosts (2)')
      expect(statusText).toContain('| `ssh-build` | build | remote | allowed |')

      // Removing local switches active host to the remaining allowed remote host.
      const remoteOnly = await h.execute('/env allow build:/srv/app gpu:/srv')
      expect(remoteOnly?.result).toMatchObject({ kind: 'success' })
      expect(h.allowed()).toEqual([
        { kind: 'exec-host', id: 'ssh-build', cwd: '/srv/app' },
        { kind: 'exec-host', id: 'ssh-gpu', cwd: '/srv' },
      ])
      expect(h.selected()).toEqual({ kind: 'exec-host', id: 'ssh-build', cwd: '/srv/app' })
    } finally { await h.ctx.fiber.dispose() }
  })

  it('manages multi-host allowlists interactively through the @allow toggle flow', async () => {
    const h = await harness({
      promptAnswers: ['@allow', 'host:ssh-build', 'dir:/srv/app', '@use', '@apply'],
    })
    try {
      await h.execute('/env')
      expect(h.allowed()).toEqual([
        { kind: 'local' },
        { kind: 'exec-host', id: 'ssh-build', cwd: '/srv/app' },
      ])
      expect(h.notice).toHaveBeenCalledWith(expect.stringContaining('Model switching (list_host / change_host) is enabled'))
    } finally { await h.ctx.fiber.dispose() }
  })

  it('reports live SSH connection stages and classified bootstrap guidance on failure', async () => {
    const h = await harness({
      interactive: true,
      capabilities: async (_handle, options) => {
        options.progress?.stage('node')
        options.progress?.log('info', 'Checking remote node on PATH')
        await new Promise(resolve => setTimeout(resolve, 160))
        throw Object.assign(new Error('node not found in PATH'), { code: 'EXEC_HOST_SSH_NODE_NOT_FOUND' })
      },
    })
    let progressPrompt: TuiPrompt | undefined
    h.prompt.mockImplementation(async (request: TuiPrompt) => {
      if (request.presentation === 'progress') {
        progressPrompt = request
        return await new Promise<string | null>(resolve => {
          request.signal?.addEventListener('abort', () => resolve(null), { once: true })
        })
      }
      return null
    })
    try {
      const result = await h.execute('/env build /srv/app')
      expect(progressPrompt?.title).toBe('Connecting to build')
      expect(progressPrompt?.refreshDocument?.()).toContain('Preparing remote Node.js runtime…')
      expect(progressPrompt?.refreshDocument?.()).toContain('Checking remote node on PATH')
      expect(result?.result).toMatchObject({
        kind: 'error',
        text: expect.stringContaining('ssh.node'),
      })
      const text = result?.result.kind === 'error' ? result.result.text : ''
      expect(text).toContain('Checking remote node on PATH')
    } finally { await h.ctx.fiber.dispose() }
  })

  it('parses colon specs including Windows paths and formats classified error codes', async () => {
    expect(parseEnvSpec('build:/srv/app')).toEqual({ hostToken: 'build', path: '/srv/app' })
    expect(parseEnvSpec('build:C:\\work\\repo')).toEqual({ hostToken: 'build', path: 'C:\\work\\repo' })
    expect(parseEnvSpec('local')).toEqual({ hostToken: 'local' })

    const t = (source: string, values?: Record<string, string | number>) =>
      source.replace(/\{(\w+)\}/gu, (_, key: string) => String(values?.[key] ?? ''))
    const guidance = formatExecHostError(
      Object.assign(new Error('bwrap unavailable'), { code: 'SANDBOX_UNAVAILABLE' }),
      'build',
      t,
      ['sandbox probe failed'],
    )
    expect(guidance).toContain('bwrap')
    expect(guidance).toContain('/permission')
    expect(guidance).toContain('sandbox probe failed')

    const h = await harness({ interactive: false })
    try {
      const applied = await applyEnvironmentSpec(h.ctx, h.agent, 'build:/srv/app', new AbortController().signal, { interactive: false })
      expect(applied.host).toEqual({ kind: 'exec-host', id: 'ssh-build', cwd: '/srv/app' })
      expect(h.selected()).toEqual({ kind: 'exec-host', id: 'ssh-build', cwd: '/srv/app' })
    } finally { await h.ctx.fiber.dispose() }
  })

  it('manages Workspace v3 directories via /env dirs even when remote SSH environments are disabled', async () => {
    const rootDir = mkdtempSync(join(tmpdir(), 'omdsh-env-dirs-root-'))
    const extraDir = mkdtempSync(join(tmpdir(), 'omdsh-env-dirs-extra-'))
    const h = await harness({ withToolEnv: false, interactive: false })
    let resources: Array<{ kind: 'dir'; path: string }> = [{ kind: 'dir', path: rootDir }]
    const setResources = vi.fn(async (_id: string, next: readonly { kind: 'dir'; path: string }[]) => {
      resources = [...next]
      return { id: 'env-1', resources, createdAt: '', updatedAt: '' }
    })
    h.ctx.provide('workspaceRegistry', {
      environments: {
        get: (id: string) => id === 'env-1' ? { id: 'env-1', resources, createdAt: '', updatedAt: '' } : undefined,
        setResources,
      },
      resolveBySession: () => ({ defaultEnvironmentId: 'env-1' }),
    } as never)
    try {
      const added = await h.execute(`/env dirs add ${extraDir}`)
      expect(added?.result).toMatchObject({ kind: 'success', text: expect.stringContaining(extraDir) })
      expect(setResources).toHaveBeenCalledWith('env-1', [
        { kind: 'dir', path: rootDir },
        { kind: 'dir', path: extraDir },
      ])

      const listed = await h.execute('/env dirs list')
      expect(listed?.result).toMatchObject({ kind: 'success', text: expect.stringContaining(extraDir) })

      const primaryBlocked = await h.execute(`/env dirs remove ${rootDir}`)
      expect(primaryBlocked?.result).toMatchObject({ kind: 'error', text: expect.stringContaining('main workspace directory') })

      const removed = await h.execute(`/env dirs remove ${extraDir}`)
      expect(removed?.result).toMatchObject({ kind: 'success', text: expect.stringContaining('Removed workspace directory') })
      expect(resources).toEqual([{ kind: 'dir', path: rootDir }])
    } finally {
      await h.ctx.fiber.dispose()
      rmSync(rootDir, { recursive: true, force: true })
      rmSync(extraDir, { recursive: true, force: true })
    }
  })
})
