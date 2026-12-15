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
import { fileDelta, parsePatchFiles, safePatchPath } from './pr.ts'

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
  options: { interactive?: boolean; snapshot?: ChangeRequestSnapshot; failure?: ForgeFailure } = {},
) {
  const ctx = new Context()
  await ctx.plugin(SessionStore)
  await ctx.plugin(Commands)
  const session = createStoredSession(ctx, SessionId('pr-test'))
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
  const forge = { fetchChecks, diff, readReview, readiness, changeRequestFromUrl, changeRequestUrl, viewerSources: () => [], listForViewer: vi.fn(), refresh: vi.fn() }
  ctx.provide('forge', forge as never)
  ctx.provide('forgeSession', forgeSession as never)
  await ctx.plugin(prCommand)
  const agent = { id: session.id, session, status: 'idle', inbox: { nextTurn: [], nextStep: [] } } as unknown as Agent
  return { ctx, agent, requests, prompt, insertText, reviewFiles, forge, forgeSession, changeRequests, fetchChecks, diff, readReview, readiness, changeRequestFromUrl }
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
})
