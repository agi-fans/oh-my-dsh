/**
 * `/resume` owns both session paths: a bare call opens the Session Library, a
 * content query searches this directory’s durable sessions, and an explicit id resumes it.
 * The retired `/sessions` entry point must not reappear.
 */
import { promptBrowserState } from '../runtime/prompt-browser.ts'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { readSessionLibrary, sessionLibraryPath, setSessionLabel, updateSessionLibrary } from '../session/session-library.ts'
import { Context } from '@deepseek-ai/cordis'
import type { Agent } from '@deepseek-ai/dsh-agent'
import CommandRuntime from '@deepseek-ai/dsh-commands'
import { SessionId } from '@deepseek-ai/dsh-session'
import SessionStore from '@deepseek-ai/dsh-session-store'
import { createStoredSession } from '../test-support/session.ts'
import { SessionSearchCursor, type SessionSearchHit, type SessionSearchPage, type SessionSearchRequest } from '@deepseek-ai/dsh-session-query'
import { createToolResultMessage, ToolCallId } from '@deepseek-ai/dsh-llm'
import * as commandSession from './session.ts'
import { extractSessionPlans } from './session.ts'
import type { TuiService, TuiPrompt, TuiRecentSession } from '../definition.ts'
import type { SessionRuntime } from '../session/session-controller.ts'

function hit(id: string, snippet: string, createdAt = 1_700_000_000_000): SessionSearchHit {
  return {
    header: { id: SessionId(id), createdAt, isSeeded: false },
    live: false,
    persisted: true,
    bestMatch: { snippet },
  } as unknown as SessionSearchHit
}

interface HarnessOptions {
  hits?: readonly SessionSearchHit[]
  titles?: ReadonlyMap<string, string>
  failSearch?: Error
  promptAnswer?: string | null
  omitQueryService?: boolean
  libraryRows?: readonly TuiRecentSession[]
  migration?: boolean
  interactive?: boolean
}

async function harness(options: HarnessOptions = {}) {
  const ctx = new Context()
  await ctx.plugin(SessionStore)
  await ctx.plugin(CommandRuntime)
  const prompt = vi.fn(async (_request: TuiPrompt): Promise<string | null> => options.promptAnswer ?? null)
  const resumeSession = vi.fn(async () => {})
  const openSessionTree = vi.fn(async () => {})
  const searchSessions = vi.fn(async (_request: SessionSearchRequest): Promise<SessionSearchPage<SessionSearchHit>> => {
    if (options.failSearch !== undefined) throw options.failSearch
    return { items: options.hits ?? [] }
  })
  const readTitleSnapshots = vi.fn(async (ids: readonly string[]) => ids.map((id) => {
    const title = options.titles?.get(id)
    return title === undefined
      ? { sessionId: id, status: 'rejected' as const, reason: new Error('no title') }
      : { sessionId: id, status: 'fulfilled' as const, value: { session: { id }, title: { title } } }
  }))
  const retryLastPrompt = vi.fn(async () => true)
  const continueGeneration = vi.fn(async () => {})
  const renameSession = vi.fn(async () => {})
  const output = vi.fn()
  ctx.provide('omdshSession', { refreshRecent: vi.fn(), retryLastPrompt, continueGeneration, resumeSession, renameSession, openSessionTree, recentSessions: options.libraryRows ?? [], sessionLibraryPath: sessionLibraryPath() } as unknown as SessionRuntime)
  ctx.provide('tui', { prompt, notice: vi.fn(), commandOutput: output, interactive: options.interactive ?? true } as unknown as TuiService)
  if (options.omitQueryService !== true) {
    ctx.provide('sessionQuery', { searchSessions, readTitleSnapshots } as never)
  }
  if (options.libraryRows !== undefined || options.hits !== undefined || options.migration) {
    const known = new Set([...(options.libraryRows ?? []).map(row => row.id), ...(options.migration ? ['old'] : [])])
    ctx.provide('sessionPersistence', {
      stat: async (id: unknown) => known.has(String(id))
        ? { formatStatus: options.migration && String(id) === 'old' ? 'migration-required' : 'current' }
        : undefined,
    } as never)
  }
  await ctx.plugin(commandSession)
  const session = createStoredSession(ctx, SessionId('session-search-test'))
  const agent = {
    id: session.id,
    session,
    status: 'idle',
    inbox: { nextTurn: [], nextStep: [] },
  } as unknown as Agent
  const execute = (line: string) => ctx.commands.execute(agent, line, [], new AbortController().signal)
  return { ctx, execute, retryLastPrompt, continueGeneration, prompt, output, resumeSession, renameSession, openSessionTree, searchSessions, agent }
}

describe('/resume library and search', () => {
  it('opens the original query after resume without a command result pulling focus back to the tail', async () => {
    const h = await harness({ hits: [hit('session-found', 'needle near the beginning')], promptAnswer: 'session-found' })
    const searchTranscript = vi.fn()
    Object.assign(h.ctx.tui, { searchTranscript })
    const execution = await h.execute('/resume needle')
    expect(execution?.result).toEqual({ kind: 'success' })
    expect(searchTranscript).toHaveBeenCalledWith('needle')
    expect(h.resumeSession.mock.invocationCallOrder[0]).toBeLessThan(searchTranscript.mock.invocationCallOrder[0]!)
    await h.ctx.fiber.dispose()
  })
  it('retains the resume receipt in line mode when a provider also exposes transcript search', async () => {
    const h = await harness({ hits: [hit('session-found', 'needle')], promptAnswer: 'session-found', interactive: false })
    const searchTranscript = vi.fn()
    Object.assign(h.ctx.tui, { searchTranscript })
    expect((await h.execute('/resume needle'))?.result).toEqual({ kind: 'success', text: 'Resumed session-found.' })
    expect(searchTranscript).not.toHaveBeenCalled()
    await h.ctx.fiber.dispose()
  })
  it('keeps the query and avoids a focused receipt when resume succeeds but the library refresh fails', async () => {
    const h = await harness({ hits: [hit('session-found', 'needle')], promptAnswer: 'session-found' })
    const searchTranscript = vi.fn()
    Object.assign(h.ctx.tui, { searchTranscript })
    h.resumeSession.mockImplementationOnce(async () => {
      Object.assign(h.ctx.omdshSession, { agent: { id: SessionId('session-found') } })
      throw new Error('directory unavailable')
    })
    try {
      expect((await h.execute('/resume needle'))?.result).toEqual({ kind: 'success' })
      expect(searchTranscript).toHaveBeenCalledWith('needle')
      expect(h.ctx.tui.notice).toHaveBeenCalledWith(expect.stringContaining('Session Library refresh failed: directory unavailable'), { level: 'error' })
      expect(h.output).not.toHaveBeenCalled()
    } finally { await h.ctx.fiber.dispose() }
  })
  it('scopes content search to the active working directory before pagination', async () => {
    const h = await harness({ hits: [] })
    const cwd = join(process.cwd(), 'active-project')
    h.ctx.provide('workingDirectory', { get: () => cwd } as never)
    await h.execute('/resume needle')
    expect(h.searchSessions).toHaveBeenCalledWith({
      query: 'needle', limit: 20, sessionFilters: [{ kind: 'cwd', values: [cwd] }],
    }, expect.anything())
    await h.ctx.fiber.dispose()
  })

  it('searches session content and resumes the chosen hit', async () => {
    const titles = new Map([['session-a', 'Fix the parser'], ['session-b', 'Add export flag']])
    const { execute, prompt, resumeSession, searchSessions } = await harness({
      hits: [hit('session-a', '…needle in the parser…'), hit('session-b', '…needle in export…')],
      titles,
      promptAnswer: 'session-b',
    })

    const execution = await execute('/resume needle')
    expect(searchSessions).toHaveBeenCalledWith({ query: 'needle', limit: 20, sessionFilters: [{ kind: 'cwd', values: [process.cwd()] }] }, expect.objectContaining({ signal: expect.anything() }))
    expect(prompt).toHaveBeenCalledTimes(1)
    const request = prompt.mock.calls[0]?.[0] as { title: string; options: readonly { label: string; value: string; preview: string }[] }
    expect(request.title).toBe('Session Library · Search')
    expect(request.options.map(option => [option.label, option.value, option.preview])).toEqual([
      ['Fix the parser', 'session-a', '…needle in the parser…'],
      ['Add export flag', 'session-b', '…needle in export…'],
    ])
    expect(resumeSession).toHaveBeenCalledWith(expect.anything(), 'session-b', expect.anything())
    expect(execution?.result).toMatchObject({ kind: 'success', text: 'Resumed session-b.' })
  })

  it('falls back to the snippet when a hit has no folded title', async () => {
    const { execute, prompt } = await harness({
      hits: [hit('session-a', '…only a snippet…')],
      promptAnswer: null,
    })

    await execute('/resume needle')
    const request = prompt.mock.calls[0]?.[0] as { options: readonly { label: string }[] }
    expect(request.options[0]?.label).toBe('…only a snippet…')
  })

  it('reports a query with no matches without opening a picker', async () => {
    const { execute, prompt, searchSessions } = await harness({ hits: [] })

    const execution = await execute('/resume nothing-here')
    expect(searchSessions).toHaveBeenCalledTimes(1)
    expect(prompt).not.toHaveBeenCalled()
    expect(execution?.result).toMatchObject({ kind: 'success' })
    expect((execution?.result as { text: string }).text).toContain('No sessions match')
  })

  it('surfaces a search backend failure instead of falling back to substring filtering', async () => {
    const { execute, prompt } = await harness({ failSearch: new Error('SESSION_QUERY_SEARCH_DISABLED'), libraryRows: [] })

    const execution = await execute('/resume needle')
    expect(prompt).not.toHaveBeenCalled()
    expect(execution?.result).toMatchObject({
      kind: 'error',
      text: expect.stringContaining('Session search failed: SESSION_QUERY_SEARCH_DISABLED'),
    })
  })

  it('reports missing search configuration as an error', async () => {
    const { execute } = await harness({ omitQueryService: true, libraryRows: [] })

    const execution = await execute('/resume needle')
    expect(execution?.result).toMatchObject({ kind: 'error', text: 'Session search is not configured.' })
  })

  it('keeps the bare library path when no argument is given', async () => {
    const { execute, searchSessions } = await harness({})

    const execution = await execute('/resume')
    expect(searchSessions).not.toHaveBeenCalled()
    expect(execution?.result).toMatchObject({ kind: 'error', text: 'Session persistence is not configured.' })
  })
})


const libraryRoots: string[] = []
afterEach(() => {
  vi.unstubAllEnvs()
  for (const root of libraryRoots.splice(0)) rmSync(root, { recursive: true, force: true })
})
function isolatedLibrary(): string {
  const root = mkdtempSync(join(tmpdir(), 'omdsh-session-command-'))
  libraryRoots.push(root)
  vi.stubEnv('OMDSH_HOME', root)
  return sessionLibraryPath()
}

describe('Session Library archive actions', () => {
  const rows = [{ id: 'session-a', title: 'Fix A', createdAt: 1 }, { id: 'session-b', title: 'Fix B', createdAt: 2 }]

  it('archives and restores from the picker while preserving pins, labels, rename and direct resume', async () => {
    const path = isolatedLibrary()
    setSessionLabel(path, 'turn:session-a:1', 'Checkpoint 🐳')
    const f = await harness({ libraryRows: rows })
    f.prompt.mockResolvedValueOnce('archive:session-a').mockResolvedValueOnce('view:')
      .mockResolvedValueOnce('pin:session-a').mockResolvedValueOnce('rename:session-a')
      .mockResolvedValueOnce('Renamed A').mockResolvedValueOnce('archive:session-a')
      .mockResolvedValueOnce('view:').mockResolvedValueOnce('session-a')
    expect((await f.execute('/resume'))?.result.kind).toBe('success')
    expect(f.prompt.mock.calls[0]![0].options?.map(row => row.value)).toEqual(['session-b', 'session-a'])
    expect(f.prompt.mock.calls[1]![0].options?.map(row => row.value)).toEqual(['session-b'])
    expect(f.prompt.mock.calls[2]![0]).toMatchObject({ title: 'Session Library · Archived', options: [{ value: 'session-a' }] })
    expect(f.prompt.mock.calls[2]![0].actions).toContainEqual({ key: 'Alt+A', label: 'restore', valuePrefix: 'archive:' })
    expect(f.renameSession).toHaveBeenCalledWith(f.agent, 'session-a', 'Renamed A', expect.any(AbortSignal))
    expect(f.resumeSession).toHaveBeenCalledWith(f.agent, 'session-a', expect.any(AbortSignal))
    expect(readSessionLibrary(path)).toEqual({ pinned: ['session-a'], archived: [], labels: { 'turn:session-a:1': 'Checkpoint 🐳' } })
    updateSessionLibrary(path, current => ({ ...current, archived: ['session-a'] }))
    f.prompt.mockClear()
    expect((await f.execute('/resume session-a'))?.result.kind).toBe('success')
    expect(f.prompt).not.toHaveBeenCalled()
    expect(readSessionLibrary(path).archived).toEqual(['session-a'])
  })

  it('keeps view switching available when every session is archived and cancellation preserves metadata', async () => {
    const path = isolatedLibrary()
    updateSessionLibrary(path, current => ({ ...current, archived: rows.map(row => row.id) }))
    const f = await harness({ libraryRows: rows })
    f.prompt.mockResolvedValueOnce('view:').mockResolvedValueOnce(null)
    await f.execute('/resume')
    expect(f.prompt.mock.calls[0]![0]).toMatchObject({ options: [], emptyText: expect.stringContaining('Alt+V') })
    expect(f.prompt.mock.calls[0]![0].actions).toContainEqual(expect.objectContaining({ key: 'Alt+V', scope: 'list' }))
    expect(f.prompt.mock.calls[1]![0].options).toHaveLength(2)
    expect(f.resumeSession).not.toHaveBeenCalled()
    expect(readSessionLibrary(path).archived).toEqual(['session-a', 'session-b'])
  })

  it('ignores actions for missing or hidden sessions', async () => {
    const path = isolatedLibrary()
    updateSessionLibrary(path, current => ({ ...current, archived: ['session-a'] }))
    const f = await harness({ libraryRows: rows })
    f.prompt.mockResolvedValueOnce('archive:session-a').mockResolvedValueOnce('pin:missing').mockResolvedValueOnce(null)
    await f.execute('/resume')
    expect(readSessionLibrary(path)).toEqual({ pinned: [], archived: ['session-a'], labels: {} })
  })

  it('forwards archive and restore through workspaceRegistry and surfaces active-session refusals', async () => {
    const path = isolatedLibrary()
    const f = await harness({ libraryRows: rows })
    const archivedSessionIds: SessionId[] = []
    const archiveSession = vi.fn(async (id: SessionId) => {
      if (id === SessionId('session-b')) throw new Error('Session has a running subagent.')
      archivedSessionIds.push(id)
    })
    const unarchiveSession = vi.fn(async (id: SessionId) => {
      const at = archivedSessionIds.indexOf(id)
      if (at >= 0) archivedSessionIds.splice(at, 1)
    })
    f.ctx.provide('workspaceRegistry', { archivedSessionIds, archiveSession, unarchiveSession } as never)
    f.prompt
      .mockResolvedValueOnce('archive:session-b')
      .mockResolvedValueOnce('archive:session-a')
      .mockResolvedValueOnce('view:')
      .mockResolvedValueOnce('archive:session-a')
      .mockResolvedValueOnce(null)
    await f.execute('/resume')
    expect(archiveSession).toHaveBeenCalledWith(SessionId('session-b'))
    expect(f.prompt.mock.calls[1]![0].detail).toContain('Session has a running subagent.')
    expect(archiveSession).toHaveBeenCalledWith(SessionId('session-a'))
    expect(unarchiveSession).toHaveBeenCalledWith(SessionId('session-a'))
    expect(readSessionLibrary(path).archived).toEqual([])
    await f.ctx.fiber.dispose()
  })
})

describe('stored session migration', () => {
  it('keeps explicit line-input resume compatible without an interactive confirmation', async () => {
    const h = await harness({ migration: true, interactive: false })
    expect((await h.execute('/resume old'))?.result.kind).toBe('success')
    expect(h.prompt).not.toHaveBeenCalled()
    expect(h.resumeSession).toHaveBeenCalledWith(h.agent, 'old', expect.any(AbortSignal))
  })
  it('labels migration-required rows and cancel leaves the session unopened', async () => {
    isolatedLibrary()
    const h = await harness({ migration: true, libraryRows: [{ id: 'old', title: 'Old session', createdAt: 1, formatStatus: 'migration-required' }] })
    h.prompt.mockResolvedValueOnce('old').mockResolvedValueOnce(null)
    await h.execute('/resume')
    expect(h.prompt.mock.calls[0]![0].options![0]!.description).toContain('migration required')
    expect(h.prompt.mock.calls[1]![0]).toMatchObject({ title: 'Migrate session', options: [{ value: 'accept' }] })
    expect(h.resumeSession).not.toHaveBeenCalled()
  })

  it.each(['/resume old', '/resume needle'])('confirms migration before %s', async line => {
    const h = await harness({ migration: true, hits: [hit('old', 'needle')], libraryRows: [] })
    if (line.endsWith('needle')) h.prompt.mockResolvedValueOnce('old')
    // The migrate row is a one-way door, so it answers `accept`.
    h.prompt.mockResolvedValueOnce('accept')
    expect((await h.execute(line))?.result.kind).toBe('success')
    expect(h.resumeSession).toHaveBeenCalledWith(h.agent, 'old', expect.any(AbortSignal))
  })
})


describe('Session Library content search', () => {
  it('searches from the library, keeps management actions, and returns to all sessions', async () => {
    isolatedLibrary()
    const h = await harness({ libraryRows: [{ id: 'session-a', title: 'A', createdAt: 1 }], hits: [hit('session-a', 'needle')] })
    h.prompt.mockResolvedValueOnce('search:').mockResolvedValueOnce('needle').mockResolvedValueOnce('pin:session-a').mockResolvedValueOnce('library:').mockResolvedValueOnce(null)
    await h.execute('/resume')
    expect(h.searchSessions).toHaveBeenCalledWith({ query: 'needle', limit: 20, sessionFilters: [{ kind: 'cwd', values: [process.cwd()] }] }, expect.anything())
    expect(h.prompt.mock.calls[2]![0]).toMatchObject({ title: 'Session Library · Search', actions: expect.arrayContaining([expect.objectContaining({ valuePrefix: 'archive:' }), expect.objectContaining({ valuePrefix: 'library:' })]) })
    expect(h.prompt.mock.calls[4]![0].title).toBe('Session Library')
    expect(h.resumeSession).not.toHaveBeenCalled()
    expect(readSessionLibrary(sessionLibraryPath()).pinned).toEqual(['session-a'])
  })
})


it('returns immediately after resuming a hit selected from library search', async () => {
  isolatedLibrary()
  const h = await harness({ libraryRows: [{ id: 'session-a', title: 'A', createdAt: 1 }], hits: [hit('session-a', 'needle')] })
  h.prompt.mockResolvedValueOnce('search:').mockResolvedValueOnce('needle').mockResolvedValueOnce('session-a')
  expect((await h.execute('/resume'))?.result).toMatchObject({ kind: 'success', text: 'Resumed session-a.' })
  expect(h.prompt).toHaveBeenCalledTimes(3)
  expect(h.resumeSession).toHaveBeenCalledTimes(1)
})

it('keeps empty-search feedback in the library', async () => {
  isolatedLibrary()
  const h = await harness({ libraryRows: [{ id: 'session-a', title: 'A', createdAt: 1 }], hits: [] })
  h.prompt.mockResolvedValueOnce('search:').mockResolvedValueOnce('needle').mockResolvedValueOnce(null)
  await h.execute('/resume')
  expect(h.prompt.mock.calls[2]![0].detail).toContain('No sessions match')
  expect(h.output).not.toHaveBeenCalled()
  expect(h.prompt.mock.calls[2]![0].title).toBe('Session Library')
  expect(h.resumeSession).not.toHaveBeenCalled()
})


it('refreshes renamed search hits from the session inventory without losing the matching snippet', async () => {
  isolatedLibrary()
  const rows = [{ id: 'session-a', title: 'Before', createdAt: 1 }]
  const h = await harness({ libraryRows: rows, hits: [hit('session-a', 'needle')] })
  h.renameSession.mockImplementation(async () => { rows[0]!.title = 'After' })
  h.prompt.mockResolvedValueOnce('rename:session-a').mockResolvedValueOnce('After').mockResolvedValueOnce(null)
  await h.execute('/resume needle')
  expect(h.prompt.mock.calls[2]![0].options).toContainEqual(expect.objectContaining({ label: 'After', preview: 'needle' }))
})


describe('continuation and explicit retry commands', () => {
  it('routes each operation to its own session API', async () => {
    const h = await harness()
    expect((await h.execute('/continue'))?.result.kind).toBe('success')
    expect(h.continueGeneration).toHaveBeenCalledWith(h.agent, undefined, expect.any(AbortSignal))
    expect(h.retryLastPrompt).not.toHaveBeenCalled()
    expect((await h.execute('/retry'))?.result).toMatchObject({ kind: 'success', text: expect.stringContaining('attachments') })
    expect(h.retryLastPrompt).toHaveBeenCalledWith(h.agent, expect.any(AbortSignal))
  })
  it('rejects extra arguments and reports missing human content', async () => {
    const h = await harness()
    for (const command of ['/continue', '/retry']) expect((await h.execute(command + ' extra'))?.result).toMatchObject({ kind: 'error', text: 'Usage: ' + command })
    expect(h.retryLastPrompt).not.toHaveBeenCalled()
    expect(h.continueGeneration).not.toHaveBeenCalled()
    h.retryLastPrompt.mockResolvedValueOnce(false)
    expect((await h.execute('/retry'))?.result).toMatchObject({ text: 'No human prompt is available to retry.' })
  })
})

it('keeps separate library filters through pinning, archived view and content search', async () => {
  isolatedLibrary()
  const h = await harness({ libraryRows: [{ id: 'session-a', title: 'Parser', createdAt: 1 }], hits: [hit('session-a', 'needle')] })
  h.prompt.mockImplementationOnce(async request => {
    Object.assign(promptBrowserState(request)!, { query: 'Parser', selected: 'session-a' })
    return 'pin:session-a'
  }).mockResolvedValueOnce('view:').mockResolvedValueOnce('view:').mockResolvedValueOnce('search:')
    .mockResolvedValueOnce('needle').mockResolvedValueOnce('library:').mockResolvedValueOnce(null)
  await h.execute('/resume')
  for (const index of [1, 3, 6]) expect(promptBrowserState(h.prompt.mock.calls[index]![0])).toMatchObject({ query: 'Parser', selected: 'session-a' })
  for (const index of [2, 5]) expect(promptBrowserState(h.prompt.mock.calls[index]![0])?.query).toBe('')
  expect(h.resumeSession).not.toHaveBeenCalled()
})


it('loads more session matches, keeps existing rows on failure and retries the same cursor', async () => {
  isolatedLibrary()
  const h = await harness({ hits: [hit('session-a', 'first')] })
  const cursor = SessionSearchCursor('page-two')
  h.searchSessions.mockResolvedValueOnce({ items: [hit('session-a', 'first')], nextCursor: cursor })
    .mockRejectedValueOnce(new Error('search offline'))
    .mockResolvedValueOnce({ items: [hit('session-a', 'updated'), hit('session-b', 'second')] })
  h.prompt.mockImplementationOnce(async request => {
    Object.assign(promptBrowserState(request)!, { query: 'session', selected: 'session-a' })
    return 'more:'
  }).mockResolvedValueOnce('more:')
  await h.execute('/resume needle')
  expect(h.prompt.mock.calls[1]![0]).toMatchObject({ detail: expect.stringContaining('search offline'), options: [expect.objectContaining({ value: 'session-a' })] })
  const loaded = h.prompt.mock.calls[2]![0]
  expect(loaded.options?.map(option => option.value)).toEqual(['session-a', 'session-b'])
  expect(loaded.actions?.some(action => action.valuePrefix === 'more:')).toBe(false)
  expect(promptBrowserState(loaded)).toEqual({ query: 'session', selected: 'session-a' })
  expect(h.searchSessions.mock.calls.slice(1).map(([request]) => request)).toEqual([
    { query: 'needle', limit: 20, sessionFilters: [{ kind: 'cwd', values: [process.cwd()] }], cursor }, { query: 'needle', limit: 20, sessionFilters: [{ kind: 'cwd', values: [process.cwd()] }], cursor },
  ])
})

it('returns to the filtered library after resume fails and can retry', async () => {
  isolatedLibrary()
  const h = await harness({ libraryRows: [{ id: 'session-a', title: 'A', createdAt: 1 }] })
  h.resumeSession.mockRejectedValueOnce(new Error('file temporarily unavailable'))
  h.prompt.mockImplementationOnce(async request => {
    Object.assign(promptBrowserState(request)!, { query: 'A', selected: 'session-a' })
    return 'session-a'
  }).mockResolvedValueOnce('session-a')
  expect((await h.execute('/resume'))?.result).toMatchObject({ kind: 'success', text: 'Resumed session-a.' })
  const retry = h.prompt.mock.calls[1]![0]
  expect(retry.detail).toContain('file temporarily unavailable')
  expect(promptBrowserState(retry)).toEqual({ query: 'A', selected: 'session-a' })
  expect(h.resumeSession).toHaveBeenCalledTimes(2)
})

it('returns from migration cancellation and can choose another session', async () => {
  isolatedLibrary()
  const h = await harness({ migration: true, libraryRows: [
    { id: 'old', title: 'Old', createdAt: 1, formatStatus: 'migration-required' },
    { id: 'session-a', title: 'A', createdAt: 2 },
  ] })
  for (const answer of ['old', null, 'session-a']) h.prompt.mockResolvedValueOnce(answer)
  await h.execute('/resume')
  expect(h.prompt.mock.calls[2]![0].title).toBe('Session Library')
  expect(h.resumeSession).toHaveBeenCalledTimes(1)
  expect(h.resumeSession).toHaveBeenCalledWith(h.agent, 'session-a', expect.any(AbortSignal))
})

it('does not reopen the library when a migration prompt is superseded', async () => {
  isolatedLibrary()
  const h = await harness({ migration: true, libraryRows: [{ id: 'old', title: 'Old', createdAt: 1, formatStatus: 'migration-required' }] })
  h.prompt.mockResolvedValueOnce('old').mockImplementationOnce(async request => { request.onSuperseded?.(''); return null })
  await h.execute('/resume')
  expect(h.prompt).toHaveBeenCalledTimes(2)
  expect(h.resumeSession).not.toHaveBeenCalled()
})


it('reports a resumed session when only the subsequent library refresh fails', async () => {
  isolatedLibrary()
  const h = await harness({ libraryRows: [{ id: 'session-a', title: 'A', createdAt: 1 }] })
  h.resumeSession.mockImplementationOnce(async () => {
    Object.assign(h.ctx.omdshSession, { agent: { id: SessionId('session-a') } })
    throw new Error('directory unavailable')
  })
  h.prompt.mockResolvedValueOnce('session-a')
  const result = await h.execute('/resume')
  expect(result?.result).toMatchObject({ kind: 'success', text: expect.stringContaining('Resumed session-a. Session Library refresh failed:') })
  expect(h.prompt).toHaveBeenCalledTimes(1)
  expect(h.resumeSession).toHaveBeenCalledTimes(1)
})

describe('Session Library workspace batch archival', () => {
  it('exposes Alt+X only in active library view and archives the exact confirmed session IDs with pin clearing', async () => {
    const library = isolatedLibrary()
    updateSessionLibrary(library, current => ({ ...current, pinned: ['session-a'] }))
    const archivedSessionIds: SessionId[] = []
    const archiveAllSessions = vi.fn(async () => [])
    const archiveSession = vi.fn(async (id: SessionId) => {
      archivedSessionIds.push(id)
    })
    const h = await harness({
      libraryRows: [{ id: 'session-a', title: 'Alpha', createdAt: 2 }, { id: 'session-b', title: 'Beta', createdAt: 1 }],
      hits: [hit('session-a', 'needle')],
    })
    h.ctx.provide('workspaceRegistry', { archivedSessionIds, archiveAllSessions, archiveSession } as never)
    h.prompt
      .mockResolvedValueOnce('view:')
      .mockResolvedValueOnce('view:')
      .mockResolvedValueOnce('archive-all:')
      .mockResolvedValueOnce('cancel')
      .mockResolvedValueOnce('archive-all:')
      .mockResolvedValueOnce('accept')
      .mockResolvedValueOnce(null)
    try {
      await h.execute('/resume')
      expect(h.prompt.mock.calls[0]![0].actions).toContainEqual({ key: 'Alt+X', label: 'archive workspace', valuePrefix: 'archive-all:', scope: 'list' })
      expect(h.prompt.mock.calls[1]![0].actions?.some(action => action.valuePrefix === 'archive-all:')).toBe(false)
      expect(h.prompt.mock.calls[3]![0]).toMatchObject({
        title: 'Archive workspace sessions',
        detail: expect.stringContaining('2 active sessions'),
        options: [
          { label: 'Archive all', value: 'accept', description: 'Move active workspace sessions to the archive view and clear their pins.' },
          { label: 'Keep active', value: 'cancel' },
        ],
      })
      expect(archiveAllSessions).not.toHaveBeenCalled()
      expect(archiveSession).toHaveBeenCalledTimes(2)
      expect(archiveSession).toHaveBeenCalledWith(SessionId('session-a'))
      expect(archiveSession).toHaveBeenCalledWith(SessionId('session-b'))
      expect(readSessionLibrary(library)).toEqual({ pinned: [], archived: ['session-a', 'session-b'], labels: {} })
      expect(h.prompt.mock.calls[6]![0].options).toEqual([])
      expect(h.prompt.mock.calls[6]![0].actions?.some(action => action.valuePrefix === 'archive-all:')).toBe(false)
    } finally { await h.ctx.fiber.dispose() }
  })

  it('archives only confirmed IDs even if an unlisted session is concurrently restored before or during archival', async () => {
    const library = isolatedLibrary()
    updateSessionLibrary(library, current => ({ ...current, pinned: ['session-a', 'session-b'] }))
    const archivedSessionIds: SessionId[] = [SessionId('session-concurrent')]
    const archiveAllSessions = vi.fn(async () => {
      archivedSessionIds.push(SessionId('session-a'), SessionId('session-b'), SessionId('session-concurrent'))
      return [SessionId('session-a'), SessionId('session-b'), SessionId('session-concurrent')]
    })
    const archiveSession = vi.fn(async (id: SessionId) => {
      if (id === SessionId('session-a')) {
        // Simulate a concurrent restore of an unlisted session right as archival begins.
        const index = archivedSessionIds.indexOf(SessionId('session-concurrent'))
        if (index >= 0) archivedSessionIds.splice(index, 1)
      }
      archivedSessionIds.push(id)
    })
    const h = await harness({
      libraryRows: [{ id: 'session-a', title: 'Alpha', createdAt: 2 }, { id: 'session-b', title: 'Beta', createdAt: 1 }],
    })
    h.ctx.provide('workspaceRegistry', {
      archivedSessionIds,
      resolveByPath: async () => ({ id: 'ws-1', sessionIds: [SessionId('session-a'), SessionId('session-b'), SessionId('session-concurrent')] }),
      archiveAllSessions,
      archiveSession,
    } as never)
    h.prompt.mockResolvedValueOnce('archive-all:').mockResolvedValueOnce('accept').mockResolvedValueOnce(null)
    try {
      await h.execute('/resume')
      expect(archiveAllSessions).not.toHaveBeenCalled()
      expect(archiveSession).toHaveBeenCalledTimes(2)
      expect(archiveSession).toHaveBeenCalledWith(SessionId('session-a'))
      expect(archiveSession).toHaveBeenCalledWith(SessionId('session-b'))
      expect(archivedSessionIds).not.toContain(SessionId('session-concurrent'))
      expect(readSessionLibrary(library)).toEqual({ pinned: [], archived: ['session-a', 'session-b'], labels: {} })
    } finally { await h.ctx.fiber.dispose() }
  })

  it('preserves refusing active sessions and surfaces their errors while archiving eligible sessions', async () => {
    const library = isolatedLibrary()
    updateSessionLibrary(library, current => ({ ...current, pinned: ['session-a', 'session-b'] }))
    const archivedSessionIds: SessionId[] = []
    const archiveSession = vi.fn(async (id: SessionId) => {
      if (id === 'session-a') throw new Error('session-a has a running turn')
      archivedSessionIds.push(id)
    })
    const h = await harness({
      libraryRows: [{ id: 'session-a', title: 'Alpha', createdAt: 2 }, { id: 'session-b', title: 'Beta', createdAt: 1 }],
    })
    h.ctx.provide('workspaceRegistry', { archivedSessionIds, archiveSession } as never)
    h.prompt.mockResolvedValueOnce('archive-all:').mockResolvedValueOnce('accept').mockResolvedValueOnce(null)
    try {
      await h.execute('/resume')
      expect(archiveSession).toHaveBeenCalledWith(SessionId('session-a'))
      expect(archiveSession).toHaveBeenCalledWith(SessionId('session-b'))
      expect(h.prompt.mock.calls[2]![0].detail).toContain('session-a has a running turn')
      expect(readSessionLibrary(library)).toEqual({ pinned: ['session-a'], archived: ['session-b'], labels: {} })
    } finally { await h.ctx.fiber.dispose() }
  })

  it('archives locally in sessionLibrary when workspaceRegistry is unavailable', async () => {
    const library = isolatedLibrary()
    updateSessionLibrary(library, current => ({ ...current, pinned: ['session-a'] }))
    const h = await harness({
      libraryRows: [{ id: 'session-a', title: 'Alpha', createdAt: 2 }, { id: 'session-b', title: 'Beta', createdAt: 1 }],
    })
    h.prompt.mockResolvedValueOnce('archive-all:').mockResolvedValueOnce('accept').mockResolvedValueOnce(null)
    try {
      await h.execute('/resume')
      expect(readSessionLibrary(library)).toEqual({ pinned: [], archived: ['session-a', 'session-b'], labels: {} })
    } finally { await h.ctx.fiber.dispose() }
  })
})

describe('/plans history reader', () => {
  it('extracts plans from direct tool calls and PTC dispatches and reopens them in the document reader', async () => {
    const h = await harness()
    try {
      const session = h.agent.session
      session.append('tool/call', {
        turn: 1, step: 1, callId: ToolCallId('plan-1'), name: 'exit_plan_mode',
        arguments: JSON.stringify({ plan: '# First Draft\n\nStep 1' }),
      })
      session.append('tool/result', {
        turn: 1, step: 1, message: createToolResultMessage({
          callId: ToolCallId('plan-1'), isError: true, content: [{ type: 'text', text: 'Keep planning' }],
        }),
      }, { surfaceOp: 'append' })
      session.append('tool/ptc-dispatch', {
        rootCallId: ToolCallId('ptc-1'), parentCallId: ToolCallId('ptc-1'), subCallId: ToolCallId('plan-2'),
        name: 'exit_plan_mode', arguments: { plan: '# Final Plan\n\n## Steps\n- Ship it' },
        isError: false, content: [{ type: 'text', text: 'Plan approved — plan mode exited' }],
      })

      const plans = extractSessionPlans(session.snapshotEvents())
      expect(plans).toHaveLength(2)
      expect(plans[0]).toMatchObject({ index: 1, title: 'First Draft', status: 'revised', turn: 1 })
      expect(plans[1]).toMatchObject({ index: 2, title: 'Final Plan', status: 'approved' })

      // Non-interactive list and latest
      Object.assign(h.ctx.tui, { interactive: false })
      const listed = await h.execute('/plans')
      expect(listed?.result).toMatchObject({ kind: 'success', text: expect.stringContaining('#2 · Final Plan (approved)') })
      const latest = await h.execute('/plans latest')
      expect(latest?.result).toMatchObject({ kind: 'success', text: '# Final Plan\n\n## Steps\n- Ship it' })

      // Interactive picker -> opens selected plan in full Markdown document reader
      Object.assign(h.ctx.tui, { interactive: true })
      h.prompt.mockResolvedValueOnce('2').mockResolvedValueOnce('close').mockResolvedValueOnce(null)
      const opened = await h.execute('/plans')
      expect(opened?.result).toEqual({ kind: 'success' })
      expect(h.prompt.mock.calls[0]![0]).toMatchObject({ title: 'Session Plans' })
      expect(h.prompt.mock.calls[1]![0]).toMatchObject({
        presentation: 'document',
        title: 'Plan #2 · Final Plan',
        detail: '# Final Plan\n\n## Steps\n- Ship it',
      })
    } finally { await h.ctx.fiber.dispose() }
  })

  it('prefers ctx.sessionSearch over legacy sessionQuery for /resume content search and supports Alt+N load more', async () => {
    const h = await harness({ libraryRows: [] })
    const search = vi.fn()
      .mockResolvedValueOnce({
        items: [{
          sessionId: SessionId('hit-1'),
          title: '中文检索测试',
          createdAt: 100,
          match: { field: 'response', seq: 1, time: 100, snippet: '命中了中文子串', highlights: [] },
        }],
        hasMore: true,
        complete: true,
      })
      .mockResolvedValueOnce({
        items: [{
          sessionId: SessionId('hit-2'),
          title: 'Second match',
          createdAt: 200,
          match: { field: 'prompt', seq: 2, time: 200, snippet: 'more中文子串', highlights: [] },
        }],
        hasMore: false,
        complete: true,
      })
    h.ctx.provide('sessionSearch', {
      capabilities: () => ({ enabled: true, fields: ['title', 'prompt', 'response'], maxLimit: 100 }),
      search,
    } as never)
    h.prompt.mockResolvedValueOnce('more:').mockResolvedValueOnce(null)
    try {
      await h.execute('/resume 中文子串')
      expect(search).toHaveBeenNthCalledWith(1, expect.objectContaining({ query: '中文子串', limit: 20 }), expect.anything())
      expect(search).toHaveBeenNthCalledWith(2, expect.objectContaining({ query: '中文子串', limit: 40 }), expect.anything())
      expect(h.prompt.mock.calls[0]![0].actions).toContainEqual(expect.objectContaining({ key: 'Alt+N', valuePrefix: 'more:' }))
      expect(h.prompt.mock.calls[1]![0].options?.map(option => option.value)).toEqual(['hit-2', 'hit-1'])
    } finally { await h.ctx.fiber.dispose() }
  })
})
