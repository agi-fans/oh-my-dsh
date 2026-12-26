import { describe, expect, it, vi } from 'vitest'
import { Context } from '@deepseek-ai/cordis'
import type { Agent } from '@deepseek-ai/dsh-agent'
import CommandRuntime from '@deepseek-ai/dsh-commands'
import { JobId, type JobView } from '@deepseek-ai/dsh-jobs'
import { createScope, type Scope } from '@deepseek-ai/dsh-scope'
import { SessionId } from '@deepseek-ai/dsh-session'
import SessionStore from '@deepseek-ai/dsh-session-store'
import { createStoredSession } from '../test-support/session.ts'
import type { TuiService } from '../definition.ts'
import * as commandJobs from './jobs.ts'
import { jobsText } from './jobs.ts'

function snapshot(overrides: Partial<JobView> = {}): JobView {
  return {
    id: JobId('bash-1'),
    kind: 'bash',
    label: 'pnpm test',
    status: 'running',
    startedAt: 1_000,
    output: { total: 0, earliest: 0 },
    ...overrides,
  }
}

interface JobsHarness {
  ctx: Context
  scope: Scope
  agent: Agent
  kill: ReturnType<typeof vi.fn>
  list: ReturnType<typeof vi.fn>
  readAt: ReturnType<typeof vi.fn>
}

async function jobsHarness(jobs: readonly JobView[]): Promise<JobsHarness> {
  const ctx = new Context()
  await ctx.plugin(SessionStore)
  await ctx.plugin(CommandRuntime)
  const kill = vi.fn(() => 'requested' as const)
  const list = vi.fn(() => [...jobs])
  const readAt = vi.fn(() => ({ chunks: [], next: 0, lossy: false }))
  ctx.provide('tui', {} as unknown as TuiService)
  ctx.provide('jobs', { list, kill, readAt, events: { subscribe: () => () => {} } } as never)
  const session = createStoredSession(ctx, SessionId('jobs-command-test'))
  const agent = { id: session.id, session, status: 'idle', inbox: { nextTurn: [], nextStep: [] } } as unknown as Agent
  let scope!: Scope
  await ctx.plugin(Object.assign((inner: Context) => {
    scope = createScope(inner, agent)
    Object.defineProperty(scope.ctx, 'agent', { configurable: true, value: agent })
  }, { inject: ['commands'] }))
  await scope.ctx.plugin(commandJobs)
  return { ctx, scope, agent, kill, list, readAt }
}

async function run(ctx: Context, agent: Agent, line: string) {
  const execution = await ctx.commands.execute(agent, line, [], new AbortController().signal)
  return execution?.result
}

describe('jobs command', () => {
  it('lists this session’s jobs with status and elapsed time', async () => {
    const { ctx, agent, list } = await jobsHarness([
      snapshot({ startedAt: 0 }),
      snapshot({
        id: JobId('bash-2'),
        label: 'pnpm build',
        status: 'completed',
        detail: 'exit code: 0',
        startedAt: 0,
        finishedAt: 42_000,
      }),
    ])
    const result = await run(ctx, agent, '/jobs')
    expect(result?.kind).toBe('success')
    expect(list).toHaveBeenCalledWith(agent.session.id)
    const text = result?.kind === 'success' ? result.text : ''
    expect(text).toContain('Jobs · 1 running · 1 finished')
    expect(text).toContain('| `bash-1` | running')
    expect(text).toContain('| `bash-2` | completed · 42s · exit code: 0 | pnpm build |')
    expect(text).toContain('`/jobs <id>` replays a run')
    expect(text).toContain('`/jobs kill <id>` stops a running job.')
  })

  it('reports an empty session without a table', async () => {
    const { ctx, agent } = await jobsHarness([])
    const result = await run(ctx, agent, '/jobs')
    expect(result).toEqual({ kind: 'success', text: 'No background jobs in this session.' })
  })

  it('stops one job by id and reports an already-finished job', async () => {
    const { ctx, agent, kill } = await jobsHarness([snapshot()])
    expect(await run(ctx, agent, '/jobs kill bash-1')).toEqual({ kind: 'success', text: 'Stopping bash-1.' })
    expect(kill).toHaveBeenCalledWith(JobId('bash-1'), agent.session.id, 'stopped from /jobs')
    kill.mockReturnValueOnce('already-finished' as never)
    expect(await run(ctx, agent, '/jobs kill bash-1'))
      .toEqual({ kind: 'success', text: 'bash-1 has already finished.' })
  })

  it('rejects unknown subcommands and a missing id', async () => {
    const { ctx, agent } = await jobsHarness([snapshot()])
    expect(await run(ctx, agent, '/jobs kill bash-1 extra')).toEqual({ kind: 'error', text: 'Usage: /jobs kill <id>' })
    expect(await run(ctx, agent, '/jobs kill')).toEqual({ kind: 'error', text: 'Usage: /jobs kill <id>' })
  })

  it('surfaces a registry rejection as an error result', async () => {
    const { ctx, agent, kill } = await jobsHarness([snapshot()])
    kill.mockImplementationOnce(() => { throw new Error('unknown job: bash-9') })
    expect(await run(ctx, agent, '/jobs kill bash-9'))
      .toEqual({ kind: 'error', text: 'unknown job: bash-9' })
  })
})

describe('replaying one run', () => {
  it('replays the observer-only narration and leaves model output alone', async () => {
    // `log` is the channel the Harness documents as producer narration that only
    // observers see; `stdout` feeds the model's consuming cursor.
    const { ctx, agent, readAt } = await jobsHarness([snapshot({ kind: 'workflow', label: 'migrate', status: 'completed' })])
    readAt.mockReturnValueOnce({
      chunks: [
        { at: 0, text: 'phase 1: survey\n', channel: 'log' },
        { at: 16, text: 'raw model output\n', channel: 'stdout' },
        { at: 33, text: 'phase 2: patch\n', channel: 'log' },
      ],
      next: 48,
      lossy: false,
    } as never)
    const result = await run(ctx, agent, '/jobs bash-1')
    expect(readAt).toHaveBeenCalledWith(JobId('bash-1'), 0, agent.session.id)
    const text = result?.kind === 'success' ? result.text : ''
    expect(text).toContain('phase 1: survey')
    expect(text).toContain('phase 2: patch')
    expect(text).not.toContain('raw model output')
  })

  it('says when retention dropped the head instead of starting mid-run', async () => {
    const { ctx, agent, readAt } = await jobsHarness([snapshot({ kind: 'workflow' })])
    readAt.mockReturnValueOnce({ chunks: [{ at: 0, text: 'phase 9\n', channel: 'log' }], next: 8, lossy: true } as never)
    const text = await run(ctx, agent, '/jobs bash-1')
    expect(text?.kind === 'success' ? text.text : '').toContain('no longer retained')
  })

  it('explains a run that only wrote model-facing output', async () => {
    const { ctx, agent, readAt } = await jobsHarness([snapshot()])
    readAt.mockReturnValueOnce({ chunks: [{ at: 0, text: 'output', channel: 'stdout' }], next: 6, lossy: false } as never)
    const text = await run(ctx, agent, '/jobs bash-1')
    expect(text?.kind === 'success' ? text.text : '').toContain('stays with the model')
  })

  it('rejects an id this session does not own', async () => {
    const { ctx, agent } = await jobsHarness([snapshot()])
    expect(await run(ctx, agent, '/jobs bash-9')).toEqual({ kind: 'error', text: 'No job bash-9 in this session.' })
  })
})

describe('jobsText', () => {
  it('renders a running job without a finish time against the injected clock', () => {
    const text = jobsText([snapshot({ startedAt: 0 })], 134_000)
    expect(text).toContain('| `bash-1` | running · 2m14s | pnpm test |')
  })

  it('escapes a pipe in a job label so the table stays valid', () => {
    const text = jobsText([snapshot({ label: 'grep a|b' })], 1_000)
    expect(text).toContain('grep a\\|b')
  })

  it('prefers job description over raw command label in table and replay header', async () => {
    const described = snapshot({
      label: 'pnpm --filter @agi-fans/dsh-tui test',
      description: 'Run TUI test suite',
    })
    expect(jobsText([described], 1_000)).toContain('| `bash-1` | running · 0s | Run TUI test suite |')
    const { ctx, agent, readAt } = await jobsHarness([described])
    readAt.mockReturnValueOnce({ chunks: [{ at: 0, text: 'running\n', channel: 'log' }], next: 8, lossy: false } as never)
    const result = await run(ctx, agent, '/jobs bash-1')
    const output = result?.kind === 'success' ? result.text : ''
    expect(output).toContain('Run TUI test suite · running')
    expect(output).toContain('`pnpm --filter @agi-fans/dsh-tui test`')
    await ctx.fiber.dispose()
  })
})


it('unloading the command cancels a visible browser before draining its handler', async () => {
  const h = await jobsHarness([snapshot()])
  let entered!: () => void
  const visible = new Promise<void>(resolve => { entered = resolve })
  const prompt = vi.fn((request: import('../definition.ts').TuiPrompt) => new Promise<string | null>(resolve => {
    request.signal!.addEventListener('abort', () => resolve(null), { once: true })
    entered()
  }))
  Object.assign(h.ctx.tui, { interactive: true, prompt })
  const execution = run(h.ctx, h.agent, '/jobs')
  await visible
  await h.scope.ctx.fiber.dispose()
  await expect(execution).resolves.toMatchObject({ kind: 'success' })
  expect(prompt.mock.calls[0]![0].signal?.aborted).toBe(true)
  await h.ctx.fiber.dispose()
})
