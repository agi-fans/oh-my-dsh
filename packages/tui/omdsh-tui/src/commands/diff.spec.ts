import { execFileSync } from 'node:child_process'
import { mkdir, mkdtemp, realpath, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import { Context } from '@deepseek-ai/cordis'
import type { Agent } from '@deepseek-ai/dsh-agent'
import CommandRuntime from '@deepseek-ai/dsh-commands'
import { SessionId } from '@deepseek-ai/dsh-session'
import SessionStore from '@deepseek-ai/dsh-session-store'
import { createStoredSession } from '../test-support/session.ts'
import * as commandDiff from './diff.ts'
import { formatChangeSummary, parseDiffScope, parseNumstat, scopedChangedFiles, untrackedFromStatus } from './diff.ts'

describe('parseNumstat', () => {
  it('parses added/removed counts and skips blank lines', () => {
    expect(parseNumstat('12\t3\tsrc/a.ts\n\n0\t7\tsrc/b.ts\n')).toEqual([
      { path: 'src/a.ts', added: 12, removed: 3, binary: false },
      { path: 'src/b.ts', added: 0, removed: 7, binary: false },
    ])
  })

  it('marks binary rows and keeps rename paths intact', () => {
    expect(parseNumstat('-\t-\tlogo.png\n1\t1\tsrc/{old => new}.ts\n')).toEqual([
      { path: 'logo.png', added: 0, removed: 0, binary: true },
      { path: 'src/{old => new}.ts', added: 1, removed: 1, binary: false },
    ])
  })

  it('ignores rows without a path', () => {
    expect(parseNumstat('\t\t\n')).toEqual([])
  })
})

describe('untrackedFromStatus', () => {
  it('collects only untracked rows', () => {
    const status = [
      ' M src/a.ts',
      '?? src/new.ts',
      'A  src/staged.ts',
      '?? docs/plan.md',
    ].join('\n')
    expect(untrackedFromStatus(status)).toEqual(['src/new.ts', 'docs/plan.md'])
  })
})

describe('formatChangeSummary', () => {
  it('reports a clean workspace', () => {
    expect(formatChangeSummary([], [])).toBe('No workspace changes.')
  })

  it('renders a table plus untracked list', () => {
    const text = formatChangeSummary(
      [{ path: 'src/a.ts', added: 12, removed: 3, binary: false }],
      ['docs/plan.md'],
    )
    expect(text).toContain('Workspace changes · 1 tracked · 1 untracked · +12 −3')
    expect(text).toContain('| `src/a.ts` | 12 | 3 |')
    expect(text).toContain('- `docs/plan.md`')
  })

  it('shows a dash for binary counts and truncates long lists', () => {
    const changes = [
      { path: 'logo.png', added: 0, removed: 0, binary: true },
      ...Array.from({ length: 25 }, (_, i) => ({ path: `f${i}.ts`, added: 1, removed: 1, binary: false })),
    ]
    const text = formatChangeSummary(changes, [])
    expect(text).toContain('| `logo.png` | — | — |')
    expect(text).toContain('more tracked files.')
    expect(text).not.toContain('f24.ts')
  })
})

describe('collect-only diff command', () => {
  it('registers /diff without touching commit or staging', async () => {
    const ctx = new Context()
    await ctx.plugin(SessionStore)
    await ctx.plugin(CommandRuntime)
    const fiber = await ctx.plugin(commandDiff)
    const session = createStoredSession(ctx, SessionId('command-diff-test'))
    const agent = { id: session.id, session, status: 'idle' } as unknown as Agent

    expect(ctx.commands.list(agent).map(command => command.name)).toEqual(['diff'])
    expect(session.snapshotEvents().filter(event => event.type === 'command/run')).toEqual([])

    await fiber.dispose()
    expect(ctx.commands.list(agent)).toEqual([])
    await ctx.fiber.dispose()
  })
})

describe('interactive turn comparison', () => {
  it('uses the retained turn snapshot, not the current working tree', async () => {
    const ctx = new Context()
    await ctx.plugin(SessionStore)
    await ctx.plugin(CommandRuntime)
    const session = createStoredSession(ctx, SessionId('turn-diff'))
    session.append('workspace/changes', { turn: 4, cwd: '/snapshot', files: [] } as never)
    const retained = session.snapshotEvents().at(-1)!
    const requests: import('../definition.ts').TuiPrompt[] = []
    const answers = ['0', null, null]
    ctx.provide('tui', { interactive: true, notice: () => {}, prompt: async (request: import('../definition.ts').TuiPrompt) => { requests.push(request); return answers.shift() ?? null } } as never)
    const calls: unknown[][] = []
    ctx.provide('workspaceChanges', {
      summary: () => ({ turn: 4, cwd: '/snapshot', files: [{ path: 'removed.txt', display: 'removed.txt', added: 0, deleted: 1 }] }),
      diff: async (...args: unknown[]) => { calls.push(args); return { kind: 'text', hunks: [{ oldStart: 1, oldLines: 1, newStart: 1, newLines: 0, lines: ['-original'] }] } },
    } as never)
    await ctx.plugin(commandDiff)
    try {
      const result = await ctx.commands.execute({ id: session.id, session, status: 'idle' } as unknown as Agent, '/diff turn 4', [], new AbortController().signal)
      expect(result?.result).toEqual({ kind: 'success' })
      expect(requests[1]!.documentSource).toMatchObject({ diff: true, text: expect.stringContaining('-original') })
      expect(calls[0]!.slice(0, 3)).toEqual([session.id, retained.seq, 0])
    } finally { await ctx.fiber.dispose() }
  })
})

describe('interactive workspace comparison from a subdirectory', () => {
  const cases = ['unstaged', 'staged', 'untracked', 'unborn'].flatMap(state =>
    ['CHANGELOG.md', 'apps/omdsh/local.txt'].map(path => ({ state, path, target: '' })))
  cases.push({ state: 'unstaged', path: 'CHANGELOG.md', target: '../../CHANGELOG.md' },
    { state: 'unstaged', path: 'apps/omdsh/local.txt', target: 'local.txt' })
  it.each(cases)('previews and edits $state file $path (target "$target") at its actual location', async ({ state, path, target }) => {
    const root = await realpath(await mkdtemp(join(tmpdir(), 'omdsh-diff-')))
    const cwd = join(root, 'apps', 'omdsh')
    const ctx = new Context()
    try {
      await mkdir(cwd, { recursive: true })
      execFileSync('git', ['init', '--quiet'], { cwd: root })
      if (state !== 'unborn') {
        if (state !== 'untracked') {
          await writeFile(join(root, 'CHANGELOG.md'), 'Before\n')
          await writeFile(join(cwd, 'local.txt'), 'Before\n')
          execFileSync('git', ['add', '.'], { cwd: root })
        }
        execFileSync('git', ['-c', 'user.name=Test', '-c', 'user.email=test@example.com', 'commit', '--allow-empty', '-qm', 'fixture'], { cwd: root })
      }
      await writeFile(join(root, 'CHANGELOG.md'), 'Root changelog contents')
      await writeFile(join(cwd, 'local.txt'), 'Nested file contents')
      if (state === 'staged' || state === 'unborn') execFileSync('git', ['add', '.'], { cwd: root })
      await ctx.plugin(SessionStore)
      await ctx.plugin(CommandRuntime)
      const session = createStoredSession(ctx, SessionId('nested-diff'), { meta: { cwd } })
      const requests: import('../definition.ts').TuiPrompt[] = []
      const openFileInEditor = vi.fn()
      const expected = path === 'CHANGELOG.md' ? 'Root changelog contents' : 'Nested file contents'
      ctx.provide('tui', { interactive: true, notice: () => {}, openFileInEditor,
        prompt: async (request: import('../definition.ts').TuiPrompt) => {
          requests.push(request)
          const documentStart = target === '' ? 2 : 1
          if (target === '' && requests.length === 1) return request.options?.find(option => option.label === path)?.value ?? null
          if (requests.length === documentStart) return 'preview'
          if (requests.length === documentStart + 1) return 'editor'
          return null
        },
      } as never)
      await ctx.plugin(commandDiff)
      const result = await ctx.commands.execute({ id: session.id, session, status: 'idle' } as unknown as Agent, `/diff ${target}`, [], new AbortController().signal)
      expect(result?.result).toEqual({ kind: 'success' })
      const documentStart = target === '' ? 1 : 0
      expect(requests[documentStart]?.documentSource?.text).toContain(expected)
      expect(requests[documentStart + 1]?.documentSource?.text).toContain(expected)
      expect(openFileInEditor).toHaveBeenCalledWith(join(root, path))
    } finally {
      await ctx.fiber.dispose()
      await rm(root, { recursive: true, force: true })
    }
  })
})


it('does not substitute a current file for a missing historical comparison', async () => {
  const root = await mkdtemp(join(tmpdir(), 'omdsh-missing-diff-'))
  const ctx = new Context()
  try {
    await writeFile(join(root, 'current.txt'), 'This content belongs to a later turn')
    await ctx.plugin(SessionStore); await ctx.plugin(CommandRuntime)
    const session = createStoredSession(ctx, SessionId('missing-diff'))
    session.append('workspace/changes', { turn: 1, cwd: root, files: [] } as never)
    ctx.provide('workspaceChanges', { summary: () => ({ turn: 1, cwd: root, files: [{ path: 'current.txt', display: 'current.txt', added: 1, deleted: 0 }] }), diff: async () => undefined } as never)
    let comparison: unknown, source: unknown
    ctx.provide('tui', { interactive: true, notice: () => {}, prompt: vi.fn(),
      reviewFiles: async (request: import('../definition.ts').TuiFileReview) => {
        comparison = await request.read(0, 'diff', 131072, request.signal)
        source = await request.read(0, 'source', 131072, request.signal)
      } } as never)
    await ctx.plugin(commandDiff)
    await ctx.commands.execute({ id: session.id, session, status: 'idle' } as unknown as Agent, '/diff turn 1', [], new AbortController().signal)
    expect(comparison).toEqual({ message: expect.stringContaining('no longer retained') })
    expect(source).toMatchObject({ source: { text: 'This content belongs to a later turn' } })
  } finally { await ctx.fiber.dispose(); await rm(root, { recursive: true, force: true }) }
})


it.each(['command', 'agents'])('binds Changed clicks to the retained turn comparison and cancels on %s unload', async owner => {
  const ctx = new Context()
  await ctx.plugin(SessionStore)
  await ctx.plugin(CommandRuntime)
  const session = createStoredSession(ctx, SessionId('click-diff'))
  session.append('workspace/changes', { turn: 4, cwd: '/snapshot', files: [] } as never)
  const retained = session.snapshotEvents().at(-1)!
  session.append('workspace/changes', { turn: 5, cwd: '/later', files: [] } as never)
  const agent = { id: session.id, session, status: 'idle' } as unknown as Agent
  const agents = await ctx.plugin((scope: Context) => { scope.provide('agents', { get: (id: string) => id === session.id ? agent : undefined } as never) })
  let handler: Parameters<NonNullable<import('../definition.ts').TuiService['setWorkspaceReviewHandler']>>[0] | undefined
  const off = vi.fn()
  const requests: import('../definition.ts').TuiFileReview[] = []
  ctx.provide('tui', { interactive: true, notice: () => {}, prompt: vi.fn(),
    setWorkspaceReviewHandler: (callback: typeof handler) => { handler = callback; return off },
    reviewFiles: async (request: import('../definition.ts').TuiFileReview) => { requests.push(request) },
  } as never)
  const diff = vi.fn(async () => ({ kind: 'text', hunks: [{ oldStart: 1, oldLines: 1, newStart: 1, newLines: 1, lines: ['-original', '+recorded'] }] }))
  ctx.provide('workspaceChanges', { summary: (_id: string, seq: number) => seq === retained.seq ? { turn: 4, cwd: '/snapshot', files: [
    { path: 'a.ts', display: 'a.ts', added: 1, deleted: 1 }, { path: 'b.ts', display: 'b.ts', added: 1, deleted: 1 },
  ] } : undefined, diff } as never)
  const fiber = await ctx.plugin(commandDiff)
  try {
    await vi.waitFor(() => expect(handler).toBeTypeOf('function'))
    const signal = new AbortController().signal
    await handler!({ sessionId: session.id, turn: 4, file: 1, signal })
    expect(requests[0]).toMatchObject({ title: 'Turn 4 changes', initial: 1 })
    expect(await requests[0]!.read(1, 'diff', 100, signal)).toMatchObject({ source: { diff: true, text: expect.stringContaining('+recorded') } })
    expect(diff.mock.calls[0]).toEqual([session.id, retained.seq, 1, signal])
    await expect(handler!({ sessionId: session.id, turn: 99, signal })).rejects.toThrow('no retained file comparison')
    expect((await ctx.commands.execute(agent, '/diff turn 99', [], signal))?.result).toEqual({ kind: 'error', text: 'This turn has no retained file comparison. Use /diff to review the current workspace.' })
    await expect(handler!({ sessionId: 'missing', turn: 4, signal })).rejects.toThrow('no longer available')
    const abort = new AbortController(); abort.abort()
    await expect(handler!({ sessionId: session.id, turn: 4, signal: abort.signal })).rejects.toThrow()
    await (owner === 'command' ? fiber : agents).dispose()
    expect(off).toHaveBeenCalledTimes(1)
    expect(requests[0]!.signal.aborted).toBe(true)
    await expect(handler!({ sessionId: session.id, turn: 4, signal })).rejects.toThrow()
  } finally { await ctx.fiber.dispose() }
})

describe('/diff scopes and Git write actions', () => {
  it('parses scope keywords and separates staged, unstaged, and branch comparisons', async () => {
    expect(parseDiffScope('branch')).toBe('branch')
    expect(parseDiffScope('staged')).toBe('staged')
    expect(parseDiffScope('unstaged')).toBe('unstaged')
    expect(parseDiffScope('uncommitted')).toBe('uncommitted')
    expect(parseDiffScope('src/app.ts')).toBeUndefined()

    const root = await realpath(await mkdtemp(join(tmpdir(), 'omdsh-diff-scope-')))
    try {
      execFileSync('git', ['init', '-b', 'main', '--quiet'], { cwd: root })
      await writeFile(join(root, 'base.txt'), 'v1\n')
      execFileSync('git', ['add', '.'], { cwd: root })
      execFileSync('git', ['-c', 'user.name=Test', '-c', 'user.email=test@example.com', 'commit', '-qm', 'init'], { cwd: root })
      execFileSync('git', ['checkout', '-qb', 'feat'], { cwd: root })
      await writeFile(join(root, 'branch-only.txt'), 'committed on feat\n')
      execFileSync('git', ['add', 'branch-only.txt'], { cwd: root })
      execFileSync('git', ['-c', 'user.name=Test', '-c', 'user.email=test@example.com', 'commit', '-qm', 'feat commit'], { cwd: root })

      await writeFile(join(root, 'staged.txt'), 'staged content\n')
      execFileSync('git', ['add', 'staged.txt'], { cwd: root })
      await writeFile(join(root, 'base.txt'), 'v2 unstaged\n')

      const signal = new AbortController().signal
      const staged = await scopedChangedFiles(root, 'staged', signal)
      expect(staged.files.map(file => file.path)).toEqual(['staged.txt'])

      const unstaged = await scopedChangedFiles(root, 'unstaged', signal)
      expect(unstaged.files.map(file => file.path)).toEqual(['base.txt'])

      const branch = await scopedChangedFiles(root, 'branch', signal)
      expect(branch.files.map(file => file.path)).toEqual(['base.txt', 'branch-only.txt', 'staged.txt'])
    } finally {
      await rm(root, { recursive: true, force: true })
    }
  })

  it('stages, unstages, and restores files interactively through /diff', async () => {
    const root = await realpath(await mkdtemp(join(tmpdir(), 'omdsh-diff-write-')))
    const ctx = new Context()
    try {
      execFileSync('git', ['init', '-b', 'main', '--quiet'], { cwd: root })
      await writeFile(join(root, 'a.txt'), 'original\n')
      execFileSync('git', ['add', '.'], { cwd: root })
      execFileSync('git', ['-c', 'user.name=Test', '-c', 'user.email=test@example.com', 'commit', '-qm', 'init'], { cwd: root })
      await writeFile(join(root, 'a.txt'), 'modified\n')

      await ctx.plugin(SessionStore)
      await ctx.plugin(CommandRuntime)
      const session = createStoredSession(ctx, SessionId('diff-write'), { meta: { cwd: root } })
      const answers = ['0', 'custom:stage', 'custom:unstage', 'custom:restore', 'accept', null]
      ctx.provide('tui', {
        interactive: true,
        notice: vi.fn(),
        prompt: vi.fn(async () => answers.shift() ?? null),
      } as never)
      await ctx.plugin(commandDiff)

      const res = await ctx.commands.execute({ id: session.id, session, status: 'idle' } as unknown as Agent, '/diff', [], new AbortController().signal)
      expect(res?.result).toEqual({ kind: 'success' })
      expect(execFileSync('git', ['status', '--porcelain'], { cwd: root, encoding: 'utf8' }).trim()).toBe('')
    } finally {
      await ctx.fiber.dispose()
      await rm(root, { recursive: true, force: true })
    }
  })
})
