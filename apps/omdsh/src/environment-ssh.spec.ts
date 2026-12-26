import { createHash, generateKeyPairSync } from 'node:crypto'
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { Context } from '@deepseek-ai/cordis'
import type { Agent } from '@deepseek-ai/dsh-agent'
import CommandRuntime from '@deepseek-ai/dsh-commands'
import ExecHostRegistry from '@deepseek-ai/dsh-exec-host'
import * as ExecHostSshConfig from '@deepseek-ai/dsh-exec-host-ssh-config'
import FsLocal from '@deepseek-ai/dsh-fs-local'
import { ToolCallId } from '@deepseek-ai/dsh-llm'
import { SessionId, buildSessionHeader, checkSessionLog, type SessionEvent } from '@deepseek-ai/dsh-session'
import { ArraySessionData } from '@deepseek-ai/dsh-session-data'
import SessionProjectionRegistry from '@deepseek-ai/dsh-session-projection'
import SessionStore from '@deepseek-ai/dsh-session-store'
import SubprocessLocal from '@deepseek-ai/dsh-subprocess-local'
import SystemPrompt from '@deepseek-ai/dsh-system-prompt'
import * as ExecHostPolicy from '@deepseek-ai/dsh-exec-host-policy'
import * as ToolRegistryNative from '@deepseek-ai/dsh-tool-registry-native'
import ToolsService from '@deepseek-ai/dsh-tools'
import WorkingDirectoryService from '@deepseek-ai/dsh-working-directory'
import * as commandEnv from '../../../packages/tui/omdsh-tui/src/commands/environment.ts'
import * as toolPresentation from '../../../packages/tui/omdsh-tui/src/runtime/tool-presentation.ts'
import { attachLocalEnvironmentFallback } from './local-environment-fallback.ts'
import { createStoredSession, ensureSessionData } from './test-support/session.ts'
import type { Block } from '../../../packages/tui/omdsh-tui/src/views/transcript-types.ts'
import { blockFileAction } from '../../../packages/tui/omdsh-tui/src/views/file-actions.ts'
import type { TuiPrompt, TuiService } from '@agi-fans/dsh-tui'

const roots: string[] = []
afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true })
})

function tempRoot(): string {
  const dir = mkdtempSync(join(tmpdir(), 'omdsh-env-ssh-'))
  roots.push(dir)
  return dir
}

function fakeOpenSshScript(): string {
  return `import { spawn } from 'node:child_process'
import { createHash } from 'node:crypto'
import { appendFileSync, existsSync, readFileSync } from 'node:fs'

const [tool, statePath, ...words] = process.argv.slice(2)
const args = tool === 'ssh' && words[0] === '-F' ? words.slice(2) : words
const state = JSON.parse(readFileSync(statePath, 'utf8'))
const entryName = state.port === '22' ? state.hostname : '[' + state.hostname + ']:' + state.port
const fail = (message, code) => { process.stderr.write(message + '\\n'); process.exit(code) }
const recorded = file => existsSync(file)
  ? readFileSync(file, 'utf8').split('\\n').filter(line => line.trim() !== '').map(line => line.split(' '))
  : []

if (tool === 'ssh') {
  if (args[0] === '-G') {
    process.stdout.write([
      'hostname ' + state.hostname,
      'port ' + state.port,
      'userknownhostsfile ' + state.userKnownHosts,
      'globalknownhostsfile none',
    ].join('\\n') + '\\n')
  } else {
    const options = new Map()
    let index = 0
    for (; index < args.length && args[index] !== '--'; index++) {
      if (args[index] === '-o') {
        const pair = args[++index]
        const eq = pair.indexOf('=')
        options.set(pair.slice(0, eq), pair.slice(eq + 1))
      }
    }
    const files = [...options.get('UserKnownHostsFile').matchAll(/"([^"]*)"/g)].map(match => match[1])
    if (options.get('StrictHostKeyChecking') === 'accept-new' && options.get('PreferredAuthentications') === 'none') {
      appendFileSync(files[0], entryName + ' ' + state.keyType + ' ' + state.keyBase64 + '\\n')
      fail('Permission denied (none).', 255)
    }
    const entries = files.flatMap(recorded).filter(fields => fields[0] === entryName)
    if (entries.length === 0) fail('Host key verification failed.', 255)
    if (!entries.some(fields => fields[1] === state.keyType && fields[2] === state.keyBase64)) {
      fail('Host key changed.', 255)
    }
    const child = spawn('/bin/sh', ['-c', args[index + 2]], { stdio: 'inherit' })
    child.on('exit', code => process.exit(code ?? 1))
  }
} else if (tool === 'keygen') {
  if (args[0] === '-F') {
    const lines = recorded(args[3]).filter(fields => fields[0] === args[1])
    process.stdout.write(lines.map(fields => fields.join(' ') + '\\n').join(''))
    process.exitCode = lines.length > 0 ? 0 : 1
  } else {
    const [host, type, key] = readFileSync(0, 'utf8').trim().split(' ')
    const digest = createHash('sha256').update(Buffer.from(key, 'base64')).digest('base64').replace(/=+$/, '')
    process.stdout.write('256 SHA256:' + digest + ' ' + host + ' (' + type.replace(/^ssh-/, '').toUpperCase() + ')\\n')
  }
} else {
  fail('unknown tool ' + tool, 2)
}
`
}

describe.skipIf(process.platform === 'win32')('opt-in SSH environment composition (offline OpenSSH)', () => {
  it('discovers SSH hosts, confirms host keys, switches tool environments cleanly, and blocks local file actions for remote calls', async () => {
    const root = tempRoot()
    const localWorkspace = join(root, 'local-workspace')
    const remoteDir = join(root, 'remote', 'srv', 'app')
    const sshConfig = join(root, 'ssh_config')
    const userKnownHosts = join(root, 'user_known_hosts')
    const knownHostsFile = join(root, 'state', 'exec-host-ssh', 'known_hosts')
    const daemonPath = join(root, 'remote-daemon.js')
    const statePath = join(root, 'fake-ssh-state.json')
    const scriptPath = join(root, 'fake-openssh.mjs')
    const fakeSsh = join(root, 'fake-ssh.sh')
    const fakeKeygen = join(root, 'fake-ssh-keygen.sh')

    mkdirSync(localWorkspace, { recursive: true })
    mkdirSync(remoteDir, { recursive: true })
    writeFileSync(sshConfig, 'Host build\n  HostName build.internal\n  User builder\n')
    const rawKey = generateKeyPairSync('ed25519').publicKey.export({ type: 'spki', format: 'der' }).toString('base64')
    const expectedFingerprint = `SHA256:${createHash('sha256').update(Buffer.from(rawKey, 'base64')).digest('base64').replace(/=+$/, '')}`
    writeFileSync(statePath, JSON.stringify({
      hostname: 'build.internal',
      port: '22',
      userKnownHosts,
      keyType: 'ssh-ed25519',
      keyBase64: rawKey,
    }))
    writeFileSync(scriptPath, fakeOpenSshScript())
    writeFileSync(fakeSsh, `#!/bin/sh\nexec ${JSON.stringify(process.execPath)} ${JSON.stringify(scriptPath)} ssh ${JSON.stringify(statePath)} "$@"\n`)
    writeFileSync(fakeKeygen, `#!/bin/sh\nexec ${JSON.stringify(process.execPath)} ${JSON.stringify(scriptPath)} keygen ${JSON.stringify(statePath)} "$@"\n`)
    chmodSync(fakeSsh, 0o755)
    chmodSync(fakeKeygen, 0o755)

    const ctx = new Context()
    ensureSessionData(ctx)
    await ctx.plugin(FsLocal)
    await ctx.plugin(SubprocessLocal)
    await ctx.plugin(SessionStore)
    await ctx.plugin(SessionProjectionRegistry)
    await ctx.plugin(SystemPrompt)
    await ctx.plugin(WorkingDirectoryService, { defaultDirectory: localWorkspace })
    await ctx.plugin(ToolsService)
    await ctx.plugin(ToolRegistryNative)
    await ctx.plugin(CommandRuntime)
    await ctx.plugin(ExecHostRegistry)
    await ctx.plugin(ExecHostSshConfig, {
      file: sshConfig,
      ssh: {
        ssh: [fakeSsh],
        sshKeygen: [fakeKeygen],
        node: process.execPath,
        daemonPath,
        knownHostsFile,
        bootstrap: {
          downloadStallTimeoutMs: 500,
          ripgrep: {
            sources: ['http://127.0.0.1:1'],
            downloadTimeoutMs: 500,
            setupTimeoutMs: 1_000,
          },
        },
      },
    } as never)
    await ctx.plugin(ExecHostPolicy, { style: 'switch' })
    await ctx.plugin(toolPresentation)

    const prompts: TuiPrompt[] = []
    ctx.provide('tui', {
      interactive: true,
      prefs: () => ({ uiLanguage: 'en' }),
      notice: vi.fn(),
      prompt: vi.fn(async (request: TuiPrompt) => {
        prompts.push(request)
        if (request.presentation === 'progress') {
          return await new Promise<string | null>(resolve => {
            if (request.signal?.aborted) { resolve(null); return }
            request.signal?.addEventListener('abort', () => resolve(null), { once: true })
          })
        }
        return request.title === 'Trust SSH host key' ? 'accept' : null
      }),
    } as unknown as TuiService)
    ctx.provide('omdshSession', { assertActive: vi.fn(), controls: () => ({ agentPreset: 'standard' }) } as never)
    await ctx.plugin(commandEnv)

    try {
      expect(ctx.execHosts.list()).toContainEqual({ handle: 'ssh-build', displayName: 'build' })

      const id = SessionId('env-ssh-e2e')
      const header = buildSessionHeader(id, { cwd: localWorkspace, isSeeded: false })
      const session = ctx.sessions.prepare(new ArraySessionData(checkSessionLog(id, header, [], undefined, 'snapshot'), ctx.sessionData), { mode: 'create' })
      ctx.effect(() => ctx.sessions.enter(session))
      ctx.sessions.announce(session)
      const agent = { ctx, id: session.id, session, status: 'idle', inbox: { nextTurn: [], nextStep: [] } } as unknown as Agent

      const switched = await ctx.commands.execute(agent, `/env build ${remoteDir}`, [], new AbortController().signal)
      expect(switched?.result).toMatchObject({ kind: 'success', text: expect.stringContaining(realpathSync(remoteDir)) })

      expect(prompts.some(p => p.title === 'Trust SSH host key' && (p.detail ?? '').includes(expectedFingerprint))).toBe(true)
      expect(existsSync(knownHostsFile)).toBe(true)
      expect(readFileSync(knownHostsFile, 'utf8')).toContain('build.internal')
      expect(ctx.workingDirectory.get(session)).toBe(localWorkspace)
      expect(ctx.execHostPolicy.currentHost(session)).toEqual({ kind: 'exec-host', id: 'ssh-build', cwd: realpathSync(remoteDir) })
      expect(ctx.execHostPolicy.canSwitchHosts(session)).toBe(false)

      const remoteCallEvent = {
        type: 'tool/call',
        seq: session.snapshotEvents().length + 1,
        time: Date.now(),
        data: { turn: 1, step: 1, callId: 'c1', name: 'read', arguments: JSON.stringify({ path: 'src/index.ts' }) },
      } as unknown as SessionEvent
      ctx.tools.register({
        name: 'read',
        description: 'Read',
        parameters: { type: 'object', properties: { path: { type: 'string' } } },
        presentCall: () => ({ card: 'generic', title: 'Read', locations: [{ path: 'src/index.ts', line: 1 }] }),
        presentResult: () => ({ card: 'read', path: 'src/index.ts', offset: 1, totalLines: 1, lines: [{ number: 1, text: 'x' }] }),
        output: { schema: { type: 'object' }, render: () => [] },
        execute: async () => ({}),
      })
      const presentation = ctx.tuiToolPresentation.event(agent, remoteCallEvent)
      expect(presentation).toMatchObject({ cwd: realpathSync(remoteDir), remoteHost: 'ssh-build' })
      expect(blockFileAction({
        kind: 'tool',
        callId: 'c1',
        name: 'read',
        args: '{}',
        output: 'x',
        status: 'ok',
        presentation,
      } as Block)).toBeUndefined()

      await ctx.commands.execute(agent, '/env local', [], new AbortController().signal)
      expect(ctx.execHostPolicy.currentHost(session)).toEqual({ kind: 'local' })
      expect(ctx.workingDirectory.get(session)).toBe(localWorkspace)
    } finally {
      await ctx.fiber.dispose()
    }
  }, 30_000)

  it('persists a local transition on resume ensure when SSH plugins are unmounted so replay keeps new calls local', async () => {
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
      const id = SessionId('env-ssh-disabled-replay')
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

  it('persists a local workspace-root/change once on turn execution when execHostPolicy is unmounted', async () => {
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
