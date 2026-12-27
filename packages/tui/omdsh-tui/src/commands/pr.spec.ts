import { execFileSync } from 'node:child_process'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import { Context } from '@deepseek-ai/cordis'
import type { Agent } from '@deepseek-ai/dsh-agent'
import Commands from '@deepseek-ai/dsh-commands'
import { SessionId } from '@deepseek-ai/dsh-session'
import SessionStore from '@deepseek-ai/dsh-session-store'
import type { ChangeRequestRef, ChangeRequestSnapshot, ForgeFailure, ForgeReadiness, ForgeReviewData, ForgeReviewThread } from '@deepseek-ai/dsh-experimental-forge/types'
import type { SessionChangeRequest } from '@deepseek-ai/dsh-experimental-forge-session/types'
import { createStoredSession } from '../test-support/session.ts'
import type { TuiPrompt, TuiService } from '../definition.ts'
import * as prCommand from './pr.ts'
import { detectGitBranch, fileDelta, parsePatchFiles, safePatchPath } from './pr.ts'

const ref: ChangeRequestRef = { repository: { forge: 'github', host: 'github.com', owner: 'owner', name: 'repo' }, number: 12 }
const url = 'https://github.com/owner/repo/pull/12'

const snapshot = (overrides: Partial<ChangeRequestSnapshot> = {}): ChangeRequestSnapshot => ({
  ref, url, title: 'Improve rendering', state: 'open', draft: false, stateChanges: [], author: 'alice',
  headBranch: 'feature', headSha: 'headsha', baseBranch: 'main', additions: 3, deletions: 1,
  mergeability: 'mergeable', mergeReady: true, mergeMethods: ['squash'], branchUpdates: [], reviewDecision: 'review-required',
  reviewers: [], reviewersTruncated: false, canRequestReviews: true,
  checks: [{ name: 'test', state: 'failure', url: 'https://example.test/check', workflow: 'CI', startedAt: null, completedAt: null, rerun: null }],
  checksRollup: 'failure', checksTruncated: false, canRerunChecks: true, unresolvedThreads: 1, threadsTruncated: false,
  closingIssues: [], closingIssuesTruncated: false, updatedAt: '2026-12-15T00:00:00Z', closedAt: null,
  ...overrides,
})

const thread: ForgeReviewThread = {
  id: 'thread-1' as ForgeReviewThread['id'], path: 'src/a.ts', side: 'R', subject: 'line',
  current: { commit: 'headsha', startLine: 3, endLine: 3 }, original: null, diffHunk: null, resolved: false,
  viewerCanReply: true, viewerCanResolve: true,
  comments: [{ id: 'comment-1' as never, author: { login: 'bob', avatarUrl: null, bot: false }, body: 'Please fix this edge case', createdAt: '2026-12-15T00:00:00Z', pending: false, url: null, viewerCanEdit: false, viewerCanDelete: false }],
}
const review: ForgeReviewData = { headSha: 'headsha', viewer: 'alice', threads: [thread], truncated: false, pendingReview: null, viewerCanReview: true, reviewEvents: [] }
const binding: SessionChangeRequest = { url, origin: 'created', ref, update: null }

async function harness(
  answers: readonly (string | null)[],
  options: { interactive?: boolean; snapshot?: ChangeRequestSnapshot; failure?: ForgeFailure; cwd?: string } = {},
) {
  const ctx = new Context()
  await ctx.plugin(SessionStore)
  await ctx.plugin(Commands)
  const session = createStoredSession(ctx, SessionId('pr-test'), options.cwd === undefined ? undefined : { meta: { cwd: options.cwd } })
  const requests: TuiPrompt[] = []
  const queue = [...answers]
  const prompt = vi.fn(async (request: TuiPrompt) => { requests.push(request); return queue.shift() ?? null })
  const insertText = vi.fn()
  const reviewFiles = vi.fn(async (request: { title: string; files: readonly { path: string }[]; read(index: number, mode: string, limit: number, signal: AbortSignal): Promise<unknown> }) => {
    await request.read(0, 'diff', 1024, new AbortController().signal)
  })
  ctx.provide('tui', {
    interactive: options.interactive ?? true,
    prefs: () => ({ uiLanguage: 'en' }),
    prompt, insertText, reviewFiles, notice: vi.fn(), copyText: vi.fn(),
  } as unknown as TuiService)
  const changeRequests = vi.fn(() => [binding])
  const forgeSession = { changeRequests, dismiss: vi.fn(), track: vi.fn(), discoverBranch: vi.fn(async () => {}), watch: vi.fn() }
  const fetchChecks = vi.fn(async () => options.failure ?? options.snapshot ?? snapshot())
  const diff = vi.fn(async () => 'diff --git a/src/a.ts b/src/a.ts\n--- a/src/a.ts\n+++ b/src/a.ts\n@@ -1 +1 @@\n-old\n+new\n')
  const readReview = vi.fn(async () => review)
  const readiness = vi.fn(async (): Promise<ForgeReadiness> => ({ state: 'ready', message: null, signIn: null }))
  const changeRequestFromUrl = vi.fn((input: string) => input === url ? ref : undefined)
  const changeRequestUrl = vi.fn(() => url)
  const forge = { readiness, changeRequestFromUrl, changeRequestUrl }
  const forgeStatus = { fetchChecks, refresh: vi.fn() }
  const forgeCode = { diff }
  const forgeReview = { read: readReview }
  const forgeActions: Record<string, unknown> = {}
  const forgeViewer = { sources: () => [], list: vi.fn() }
  ctx.provide('forge', forge as never)
  ctx.provide('forge:status', forgeStatus as never)
  ctx.provide('forge:code', forgeCode as never)
  ctx.provide('forge:review', forgeReview as never)
  ctx.provide('forge:actions', forgeActions as never)
  ctx.provide('forge:viewer', forgeViewer as never)
  ctx.provide('forgeSession', forgeSession as never)
  await ctx.plugin(prCommand)
  const agent = { id: session.id, session, status: 'idle', inbox: { nextTurn: [], nextStep: [] } } as unknown as Agent
  return { ctx, agent, requests, prompt, insertText, reviewFiles, forge, forgeStatus, forgeCode, forgeReview, forgeActions, forgeViewer, forgeSession, changeRequests, fetchChecks, diff, readReview, readiness, changeRequestFromUrl }
}

describe('/pr command', () => {
  it('splits unified diffs into readable per-file sections', () => {
    const files = parsePatchFiles('diff --git a/a.ts b/a.ts\n--- a/a.ts\n+++ b/a.ts\n@@ -1 +1 @@\n-a\n+b\ndiff --git a/b.ts b/b.ts\n--- a/b.ts\n+++ b/b.ts\n@@ -1 +1 @@\n-c\n+d\n')
    expect(files).toEqual([
      { path: 'a.ts', text: 'diff --git a/a.ts b/a.ts\n--- a/a.ts\n+++ b/a.ts\n@@ -1 +1 @@\n-a\n+b' },
      { path: 'b.ts', text: 'diff --git a/b.ts b/b.ts\n--- a/b.ts\n+++ b/b.ts\n@@ -1 +1 @@\n-c\n+d' },
    ])
    expect(parsePatchFiles('--- a/single.ts\n+++ b/single.ts\n@@ -1 +1 @@\n-a\n+b')).toEqual([
      { path: 'single.ts', text: '--- a/single.ts\n+++ b/single.ts\n@@ -1 +1 @@\n-a\n+b' },
    ])
    expect(parsePatchFiles('diff --git "a/dir/a file.ts" "b/dir/a file.ts"\n--- "a/dir/a file.ts"\n+++ "b/dir/a file.ts"')).toEqual([
      { path: 'dir/a file.ts', text: 'diff --git "a/dir/a file.ts" "b/dir/a file.ts"\n--- "a/dir/a file.ts"\n+++ "b/dir/a file.ts"' },
    ])
  })

  it('reports bound change requests in plain mode without prompting', async () => {
    const h = await harness([], { interactive: false })
    try {
      const result = await h.ctx.commands.execute(h.agent, '/pr', [], new AbortController().signal)
      expect(result?.result).toEqual({ kind: 'success', text: expect.stringContaining(`${url} · open`) })
      expect(h.prompt).not.toHaveBeenCalled()
      expect(h.fetchChecks).toHaveBeenCalledWith(ref, expect.any(AbortSignal))
    } finally { await h.ctx.fiber.dispose() }
  })

  it('quotes a selected review thread into the composer draft', async () => {
    const h = await harness(['pr:0', 'threads', 'quote:0', null, null])
    try {
      const result = await h.ctx.commands.execute(h.agent, '/pr', [], new AbortController().signal)
      expect(result?.result).toEqual({ kind: 'success', text: 'Quoted into the composer.' })
      expect(h.insertText).toHaveBeenCalledWith(expect.stringContaining('Please fix this edge case'))
      expect(h.insertText).toHaveBeenCalledWith(expect.stringContaining('src/a.ts:3'))
      expect(h.readReview).toHaveBeenCalledWith(ref, 'headsha', expect.any(AbortSignal))
    } finally { await h.ctx.fiber.dispose() }
  })

  it('opens PR diff through the shared review reader', async () => {
    const h = await harness(['pr:0', 'diff', 'back', null])
    try {
      const result = await h.ctx.commands.execute(h.agent, '/pr', [], new AbortController().signal)
      expect(result?.result).toEqual({ kind: 'success' })
      expect(h.reviewFiles).toHaveBeenCalledWith(expect.objectContaining({
        title: expect.stringContaining('PR #12'),
        files: [expect.objectContaining({ path: 'src/a.ts' })],
      }))
      expect(h.diff).toHaveBeenCalledWith(ref, 'headsha', expect.any(AbortSignal))
    } finally { await h.ctx.fiber.dispose() }
  })

  it('accepts a change request URL argument and binds it directly', async () => {
    const h = await harness([], { interactive: false })
    try {
      const result = await h.ctx.commands.execute(h.agent, `/pr ${url}`, [], new AbortController().signal)
      expect(result?.result).toEqual({ kind: 'success', text: expect.stringContaining(url) })
      expect(h.forgeSession.track).toHaveBeenCalledWith(h.agent.session, url)
      expect(h.fetchChecks).toHaveBeenCalledWith(ref, expect.any(AbortSignal))
    } finally { await h.ctx.fiber.dispose() }
  })

  it('retries an unavailable change request after Refresh instead of closing', async () => {
    const h = await harness(['pr:0', 'refresh', 'back', null])
    h.fetchChecks.mockResolvedValueOnce({ code: 'unavailable', message: 'temporarily offline' } as ForgeFailure).mockResolvedValue(snapshot())
    try {
      await h.ctx.commands.execute(h.agent, '/pr', [], new AbortController().signal)
      expect(h.requests.filter(request => request.title === 'Change request unavailable')).toHaveLength(1)
      expect(h.requests.some(request => request.title?.startsWith('PR #12'))).toBe(true)
      expect(h.fetchChecks.mock.calls.length).toBeGreaterThanOrEqual(2)
    } finally { await h.ctx.fiber.dispose() }
  })

  it('uses Alt+Y for quote actions so filterable lists keep typed q input', async () => {
    const h = await harness(['pr:0', 'threads', null, null, null])
    try {
      await h.ctx.commands.execute(h.agent, '/pr', [], new AbortController().signal)
      const threads = h.requests.find(request => request.question === 'Choose a thread to read or quote')
      expect(threads?.filterable).toBe(true)
      expect(threads?.actions).toEqual([{ key: 'Alt+Y', label: 'Quote to composer', valuePrefix: 'quote:' }])
    } finally { await h.ctx.fiber.dispose() }
  })

  it('reuses the freshly loaded list snapshot when entering details', async () => {
    const h = await harness(['pr:0', 'back', null])
    try {
      await h.ctx.commands.execute(h.agent, '/pr', [], new AbortController().signal)
      expect(h.fetchChecks).toHaveBeenCalledTimes(1)
    } finally { await h.ctx.fiber.dispose() }
  })

  it('aborts the whole PR flow when a nested prompt is superseded', async () => {
    const h = await harness([])
    h.prompt.mockImplementationOnce(async request => {
      request.onSuperseded?.('superseded')
      return null
    })
    try {
      const result = await h.ctx.commands.execute(h.agent, '/pr', [], new AbortController().signal)
      expect(result?.result).toEqual({ kind: 'success' })
      expect(h.prompt).toHaveBeenCalledTimes(1)
    } finally { await h.ctx.fiber.dispose() }
  })

  it('rejects unsafe patch paths and counts per-file changes', () => {
    expect(safePatchPath('src/a.ts')).toBe('src/a.ts')
    expect(safePatchPath('../secret.txt')).toBeUndefined()
    expect(safePatchPath('src/../outside.txt')).toBe('outside.txt')
    expect(safePatchPath('src/../../outside.txt')).toBeUndefined()
    expect(safePatchPath('/etc/passwd')).toBeUndefined()
    expect(safePatchPath('C:/Windows/system.ini')).toBeUndefined()
    expect(fileDelta('diff --git a/a b/a\n--- a/a\n+++ b/a\n@@ -1 +1 @@\n-old\n+new\n+more')).toEqual({ added: 2, deleted: 1 })
  })

  it('explains sign-in readiness when the host CLI is unauthenticated', async () => {
    const h = await harness(['pr:0', 'back', null], { failure: { code: 'unauthenticated', message: 'gh is not signed in' } })
    h.readiness.mockResolvedValue({ state: 'unauthenticated', message: 'Not signed in', signIn: { command: 'gh auth login' } })
    try {
      await h.ctx.commands.execute(h.agent, '/pr', [], new AbortController().signal)
      const unavailable = h.requests.find(request => request.title === 'Change request unavailable')
      expect(unavailable?.detail).toContain('gh is not signed in')
      expect(unavailable?.detail).toContain('Sign in: gh auth login')
      expect(unavailable?.detail).toContain('GH_TOKEN')
      expect(unavailable?.detail).toContain('GITHUB_TOKEN')
    } finally { await h.ctx.fiber.dispose() }
  })

  it('auto-detects current Git remote and branch for /pr discover', async () => {
    const repo = mkdtempSync(join(tmpdir(), 'omdsh-pr-git-'))
    try {
      execFileSync('git', ['init', '-b', 'feat/auto-discover', '--quiet'], { cwd: repo })
      execFileSync('git', ['remote', 'add', 'origin', 'https://github.com/owner/repo.git'], { cwd: repo })
      const detected = await detectGitBranch(repo, new AbortController().signal)
      expect(detected).toEqual({ remote: 'https://github.com/owner/repo.git', branch: 'feat/auto-discover' })

      const h = await harness([], { interactive: false, cwd: repo })
      try {
        const result = await h.ctx.commands.execute(h.agent, '/pr discover', [], new AbortController().signal)
        expect(result?.result).toMatchObject({ kind: 'success' })
        expect(h.forgeSession.discoverBranch).toHaveBeenCalledWith(h.agent.session, 'https://github.com/owner/repo.git', 'feat/auto-discover')
      } finally { await h.ctx.fiber.dispose() }
    } finally { rmSync(repo, { recursive: true, force: true }) }
  })

  it('supports Forge write actions (merge, auto-merge, update-branch, rerun, state change) and thread reply/resolve', async () => {
    const rich = snapshot({
      mergeMethods: ['squash', 'merge'],
      autoMerge: { enabled: false, method: null, enabledBy: null, canEnable: true, canDisable: false },
      branchUpdates: ['rebase'],
      stateChanges: ['draft', 'close'],
      checks: [{ name: 'test', state: 'failure', url: null, workflow: 'CI', startedAt: null, completedAt: null, rerun: 'job-1' as never }],
    })
    const h = await harness([
      'pr:0',
      'merge', 'squash', 'accept',
      'auto-merge-on', 'merge', 'accept',
      'update-branch', 'accept',
      'rerun-checks', 'accept',
      'state:draft', 'accept',
      'threads', '0', 'reply', 'Fixed in latest commit', 'resolve', 'back', null,
      'back', null,
    ], { snapshot: rich })
    const merge = vi.fn(async () => undefined)
    const setAutoMerge = vi.fn(async () => undefined)
    const updateBranch = vi.fn(async () => undefined)
    const rerunChecks = vi.fn(async () => undefined)
    const changeState = vi.fn(async () => undefined)
    const writeReview = vi.fn(async () => ({ ok: true as const }))
    Object.assign(h.forgeActions, { merge, setAutoMerge, updateBranch, rerunChecks, changeState })
    Object.assign(h.forgeReview, { write: writeReview })
    try {
      const result = await h.ctx.commands.execute(h.agent, '/pr', [], new AbortController().signal)
      expect(result?.result).toEqual({ kind: 'success' })
      expect(merge).toHaveBeenCalledWith(ref, { method: 'squash', headSha: 'headsha' }, expect.any(AbortSignal))
      expect(setAutoMerge).toHaveBeenCalledWith(ref, { enabled: true, method: 'merge', headSha: 'headsha' }, expect.any(AbortSignal))
      expect(updateBranch).toHaveBeenCalledWith(ref, { method: 'rebase', headSha: 'headsha' }, expect.any(AbortSignal))
      expect(rerunChecks).toHaveBeenCalledWith(ref, { headSha: 'headsha' }, expect.any(AbortSignal))
      expect(changeState).toHaveBeenCalledWith(ref, 'draft', expect.any(AbortSignal))
      expect(writeReview).toHaveBeenNthCalledWith(1, ref, {
        headSha: 'headsha', kind: 'reply', thread: thread.id, body: 'Fixed in latest commit', pending: false,
      }, expect.any(AbortSignal))
      expect(writeReview).toHaveBeenNthCalledWith(2, ref, {
        headSha: 'headsha', kind: 'resolve', thread: thread.id, resolved: true,
      }, expect.any(AbortSignal))
    } finally { await h.ctx.fiber.dispose() }
  })
})
