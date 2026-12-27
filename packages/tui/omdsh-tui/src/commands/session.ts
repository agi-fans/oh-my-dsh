/** Session lifecycle and inspection commands registered through dsh-commands. */

import { createPromptBrowser } from '../runtime/prompt-browser.ts'
import type { Context } from '@deepseek-ai/cordis'
import type { CommandInvocation, CommandResult } from '@deepseek-ai/dsh-commands'
import { SessionId, type SessionEvent } from '@deepseek-ai/dsh-session'
import type { TuiRecentSession, TuiService } from '../definition.ts'
import type { SessionSearchHit, SessionSearchCursor } from '@deepseek-ai/dsh-session-query'
import type {} from '@deepseek-ai/dsh-session-search'
import type {} from '@deepseek-ai/dsh-session-persistence'
import type {} from '@deepseek-ai/dsh-tool-todo'
import type {} from '@deepseek-ai/dsh-workspace'
import type {} from '../runtime/session-runtime.ts'
import { registerCommands } from './registration.ts'
import { askPrompt, confirmPrompt } from '../prompt-intents.ts'
import { formatRelativeAge } from '../chrome/relative-time.ts'
import { formatPermission } from '../chrome/status-line.ts'
import { formatAgentPreset } from '../session/session-configuration.ts'
import { readSessionLibrary, sortSessionRows, togglePinnedSession, updateSessionLibrary } from '../session/session-library.ts'
import { contextOverviewDetails, type ContextOverview } from '../session/context-diagnostics.ts'
import { workspaceDirectories } from '../session/working-directory.ts'
import { canResumeQueue } from '../session/message-queue.ts'
import { readReference } from '../runtime/reference-reader.ts'
import { currentWorkingDirectory } from '../session/working-directory.ts'
import { resolveUiLanguage, uiText } from '../locale/index.ts'

export const name = 'omdsh-command-session'
export const inject = ['commands', 'omdshSession', 'tui']

/** Cross-session search page size shown in one Session Library prompt. */
const SESSION_SEARCH_LIMIT = 20

async function newSession(ctx: Context, invocation: CommandInvocation): Promise<CommandResult> {
  if (invocation.rawInput.trim() !== '') return { kind: 'error', text: 'Usage: /new' }
  if (invocation.agent.status === 'running') {
    return { kind: 'error', text: 'Finish or interrupt the active turn before starting a new session.' }
  }
  await ctx.omdshSession.newSession(invocation.agent)
  return { kind: 'success', text: 'Started a new session.' }
}

async function resumeSession(ctx: Context, invocation: CommandInvocation, search?: { query: string; rows: readonly TuiRecentSession[]; nextCursor?: SessionSearchCursor; nextLimit?: number }): Promise<CommandResult> {
  if (ctx.get('sessionPersistence') === undefined) return { kind: 'error', text: 'Session persistence is not configured.' }
  if (invocation.agent.status === 'running') {
    return { kind: 'error', text: 'Finish or interrupt the active turn before resuming another session.' }
  }
  const abort = new AbortController()
  invocation = { ...invocation, signal: AbortSignal.any([invocation.signal, abort.signal]) }
  const prompt: TuiService['prompt'] = request => ctx.tui.prompt({ ...request, signal: invocation.signal, onSuperseded: () => abort.abort() })
  await ctx.omdshSession.refreshRecent()
  const id = search === undefined ? invocation.rawInput.trim() : ''
  if (id !== '' && search === undefined) {
    const stored = await ctx.get('sessionPersistence')?.stat(SessionId(id))
    if (stored === undefined) {
      // A non-session argument is a content query; the merged command opens
      // the same searchable library instead of failing an ID lookup.
      if (/^session-[0-9a-z-]+$/u.test(id)) return { kind: 'error', text: `Session ${id} was not found.` }
      const result = await findSessions(ctx, invocation)
      return result.kind === 'rows' ? resumeSession(ctx, invocation, result) : result
    }
  }
  if (id === '') {
    const libraryPath = ctx.omdshSession.sessionLibraryPath
    const browse = createPromptBrowser(prompt)
    let archivedView = false
    let searchDiagnostic = ''
    let selectedId: string | undefined
    while (!invocation.signal.aborted) {
      const library = readSessionLibrary(libraryPath)
      const archivedIds = new Set<string>([...library.archived, ...(ctx.get('workspaceRegistry')?.archivedSessionIds ?? [])])
      const inventory = new Map(ctx.omdshSession.recentSessions.map(row => [row.id, row]))
      const source = search === undefined ? ctx.omdshSession.recentSessions : search.rows.map(row => ({ ...row, ...inventory.get(row.id), ...(row.preview === undefined ? {} : { preview: row.preview }) }))
      const recent = sortSessionRows(source.filter(row => archivedIds.has(row.id) === archivedView), library.pinned)
      if ((search?.rows ?? ctx.omdshSession.recentSessions).length === 0) {
        return { kind: 'success', text: uiText(resolveUiLanguage(ctx.tui.prefs?.().uiLanguage), 'No durable sessions found.') }
      }
      const answer = await browse({ localize: ['title', 'question', 'actions'],
        title: `Session Library${search === undefined ? '' : ' · Search'}${archivedView ? ' · Archived' : ''}`,
        detail: [searchDiagnostic, search === undefined ? '' : `Content search: ${search.query} · ${search.rows.length} matches loaded`].filter(Boolean).join('\n'),
        notify: false,
        ...(selectedId === undefined ? {} : { initialValue: selectedId }),
        question: '',
        // Filtering can empty the list even when the library is not empty.
        emptyText: archivedView ? 'No archived sessions. Alt+V returns to active sessions.' : 'No active sessions. Alt+V shows archived sessions.',
        options: recent.map(row => ({
          label: `${library.pinned.includes(row.id) ? '◆ ' : ''}${row.title}`,
          value: row.id,
          ...(row.preview === undefined ? {} : { preview: row.preview }),
          description: [
            ...(library.pinned.includes(row.id) ? ['pinned'] : []),
            formatRelativeAge(row.updatedAt ?? row.createdAt),
            ...(row.eventCount === undefined ? [] : [`${row.eventCount} events`]),
            ...(row.formatStatus === 'migration-required' ? ['migration required'] : []),
          ].join(' · '),
          ...(row.status === undefined
            ? {}
            : {
                badge: {
                  label: row.status,
                  tone: row.status === 'done'
                    ? 'success' as const
                    : row.status === 'failed'
                      ? 'error' as const
                      : 'warning' as const,
                },
              }),
        })),
        actions: [
          ...(search?.nextCursor === undefined && search?.nextLimit === undefined ? [] : [{ key: 'Alt+N', label: 'load more', valuePrefix: 'more:', scope: 'list' as const }]),
          ...(search === undefined ? [] : [{ key: 'Alt+L', label: 'all sessions', valuePrefix: 'library:', scope: 'list' as const }]),
          ...(ctx.get('sessionSearch') === undefined && ctx.get('sessionQuery') === undefined ? [] : [{ key: 'Alt+S', label: 'search content', valuePrefix: 'search:', scope: 'list' as const }]),
          { key: 'Alt+R', label: 'rename', valuePrefix: 'rename:' },
          { key: 'Alt+P', label: 'pin/unpin', valuePrefix: 'pin:' },
          { key: 'Alt+A', label: archivedView ? 'restore' : 'archive', valuePrefix: 'archive:' },
          ...(archivedView || search !== undefined || recent.length === 0 ? [] : [{ key: 'Alt+X', label: 'archive workspace', valuePrefix: 'archive-all:', scope: 'list' as const }]),
          { key: 'Alt+V', label: archivedView ? 'active sessions' : 'archived sessions', valuePrefix: 'view:', scope: 'list' },
        ],
        presentation: 'card',
        filterable: true,
        allowCustom: false,
        signal: invocation.signal,
      }, JSON.stringify([search?.query, archivedView]))
      if (answer === null || invocation.signal.aborted) return { kind: 'success' }
      invocation.signal.throwIfAborted()
      if (answer === 'more:' && (search?.nextCursor !== undefined || search?.nextLimit !== undefined)) {
        const page = await findSessions(ctx, { ...invocation, rawInput: search.query }, search.nextCursor, search.nextLimit)
        if (page.kind === 'rows') {
          search = { ...page, rows: [...new Map([...search.rows, ...page.rows].map(row => [row.id, row])).values()] }
          searchDiagnostic = ''
        } else searchDiagnostic = page.text ?? ''
        continue
      }
      if (answer === 'library:') { searchDiagnostic = ''; search = undefined; archivedView = false; selectedId = undefined; continue }
      if (answer === 'search:') {
        const query = await prompt(askPrompt({ localize: ['title', 'question', 'actions'], title: 'Search session content', question: 'Enter search text', initialInput: search?.query ?? '', signal: invocation.signal }))
        if (query === null || query.trim() === '') continue
        const result = await findSessions(ctx, { ...invocation, rawInput: query })
        if (result.kind === 'rows') { searchDiagnostic = ''; search = result; archivedView = false; selectedId = undefined; continue }
        if (result.text !== undefined) {
          searchDiagnostic = result.text
          continue
        }
        continue
      }
      if (answer === 'view:') { archivedView = !archivedView; continue }
      if (answer === 'archive-all:' && !archivedView && search === undefined) {
        if (recent.length === 0) continue
        const language = resolveUiLanguage(ctx.tui.prefs?.().uiLanguage)
        const confirmed = await confirmPrompt(prompt, {
          localize: ['title', 'question', 'options', 'actions'],
          title: 'Archive workspace sessions',
          question: 'Archive all active sessions in this workspace?',
          detail: recent.length === 1
            ? uiText(language, '1 active session will move to the archive view and have its pin cleared.')
            : uiText(language, '{count} active sessions will move to the archive view and have their pins cleared.', { count: recent.length }),
          acceptLabel: 'Archive all',
          acceptDescription: 'Move active workspace sessions to the archive view and clear their pins.',
          cancelLabel: 'Keep active',
          signal: invocation.signal,
        })
        if (!confirmed || invocation.signal.aborted) continue
        try {
          const { archivedIds, diagnostic } = await archiveWorkspaceSessions(
            ctx,
            libraryPath,
            recent,
          )
          searchDiagnostic = diagnostic
          const archivedSet = new Set(archivedIds)
          if (selectedId !== undefined && archivedSet.has(selectedId)) selectedId = undefined
        } catch (error) {
          searchDiagnostic = error instanceof Error ? error.message : String(error)
        }
        continue
      }
      if (answer.startsWith('pin:') || answer.startsWith('archive:')) {
        const [action, ...parts] = answer.split(':')
        const target = parts.join(':')
        if (!recent.some(row => row.id === target)) continue
        selectedId = target
        if (action === 'archive') {
          const registry = ctx.get('workspaceRegistry')
          if (registry !== undefined) {
            try {
              if (archivedView) await registry.unarchiveSession(SessionId(target))
              else await registry.archiveSession(SessionId(target))
            } catch (error) {
              searchDiagnostic = error instanceof Error ? error.message : String(error)
              continue
            }
          }
          searchDiagnostic = ''
        }
        updateSessionLibrary(libraryPath, current => action === 'pin'
          ? { ...current, pinned: togglePinnedSession(current.pinned, target) }
          : { ...current, archived: archivedView ? current.archived.filter(id => id !== target) : [...new Set([...current.archived, target])] })
        if (action === 'archive') await ctx.omdshSession.refreshRecent()
        continue
      }
      if (answer.startsWith('rename:')) {
        const target = answer.slice('rename:'.length)
        const row = recent.find(item => item.id === target)
        if (row === undefined) continue
        selectedId = target
        const title = await prompt(askPrompt({ localize: ['title', 'question', 'actions'],
          title: 'Rename Session',
          question: `New title for “${row.title}”`,
          initialInput: row.title,
          signal: invocation.signal,
        }))
        if (title !== null && !invocation.signal.aborted) {
          try { await ctx.omdshSession.renameSession(invocation.agent, target, title, invocation.signal); searchDiagnostic = '' }
          catch (error) { searchDiagnostic = error instanceof Error ? error.message : String(error) }
        }
        continue
      }
      selectedId = answer
      if (answer === invocation.agent.id) { searchDiagnostic = 'That session is already active.'; continue }
      const resumed = await resumeStoredSession(ctx, invocation, answer, prompt, search?.query)
      if (resumed.opened) return resumed.result
      searchDiagnostic = resumed.result.text ?? ''
    }
    return { kind: 'success' }
  }
  if (id === invocation.agent.id) return { kind: 'success', text: 'That session is already active.' }
  return (await resumeStoredSession(ctx, invocation, id, prompt)).result
}

async function resumeStoredSession(ctx: Context, invocation: CommandInvocation, id: string, prompt: TuiService['prompt'], query?: string): Promise<{ result: CommandResult; opened: boolean }> {
  const language = resolveUiLanguage(ctx.tui.prefs?.().uiLanguage)
  try {
    const stored = await ctx.get('sessionPersistence')?.stat(SessionId(id))
    if (stored?.formatStatus === 'migration-required' && ctx.tui.interactive === true) {
      const migrate = await confirmPrompt(prompt, { localize: ['title', 'options', 'actions'],
        title: 'Migrate session',
        question: ctx.omdshSession.recentSessions.find(row => row.id === id)?.title ?? id,
        detail: 'Opening this session writes a current-format generation and retains the historical source. Browsing the Session Library does not migrate it.',
        acceptLabel: 'Migrate and resume',
        cancelLabel: null,
        signal: invocation.signal,
      })
      if (!migrate || invocation.signal.aborted) return { result: { kind: 'success' }, opened: false }
    }
    await ctx.omdshSession.resumeSession(invocation.agent, id, invocation.signal)
    if (query !== undefined && ctx.tui.interactive === true && ctx.tui.searchTranscript !== undefined) {
      ctx.tui.searchTranscript(query)
      return { result: { kind: 'success' }, opened: true }
    }
    return { result: { kind: 'success', text: uiText(language, 'Resumed {id}.', { id }) }, opened: true }
  } catch (error: unknown) {
    if (ctx.omdshSession.agent?.id === id) {
      const text = uiText(language, 'Resumed {id}. Session Library refresh failed: {error}', { id, error: error instanceof Error ? error.message : String(error) })
      if (query !== undefined && ctx.tui.interactive === true && ctx.tui.searchTranscript !== undefined) {
        ctx.tui.notice(text, { level: 'error' })
        ctx.tui.searchTranscript(query)
        return { result: { kind: 'success' }, opened: true }
      }
      return { result: { kind: 'success', text }, opened: true }
    }
    if (invocation.signal.aborted) return { result: { kind: 'error', text: 'Resume cancelled.' }, opened: false }
    return { result: { kind: 'error', text: 'Resume failed: ' + (error instanceof Error ? error.message : String(error)) }, opened: false }
  }
}

type SessionSearchResult = CommandResult | { kind: 'rows'; query: string; rows: readonly TuiRecentSession[]; nextCursor?: SessionSearchCursor; nextLimit?: number }

/** Archive the exact confirmed active sessions and clear their Session Library pins. */
async function archiveWorkspaceSessions(
  ctx: Context,
  libraryPath: string,
  recent: readonly TuiRecentSession[],
): Promise<{ archivedIds: string[]; diagnostic: string }> {
  const registry = ctx.get('workspaceRegistry')
  const archivedIds: string[] = []
  const errors: string[] = []
  if (registry !== undefined && typeof registry.archiveSession === 'function') {
    for (const row of recent) {
      try {
        await registry.archiveSession(SessionId(row.id))
        archivedIds.push(row.id)
      } catch (error) {
        errors.push(error instanceof Error ? error.message : String(error))
      }
    }
  } else {
    archivedIds.push(...recent.map(row => row.id))
  }
  if (archivedIds.length > 0) {
    const archivedSet = new Set(archivedIds)
    updateSessionLibrary(libraryPath, current => ({
      ...current,
      pinned: current.pinned.filter(id => !archivedSet.has(id)),
      archived: [...new Set([...current.archived, ...archivedIds])],
    }))
    await ctx.omdshSession.refreshRecent()
  }
  return { archivedIds, diagnostic: errors.join(' · ') }
}

/** Read session content without replacing the active conversation. */
async function findSessions(ctx: Context, invocation: CommandInvocation, cursor?: SessionSearchCursor, limitOverride?: number): Promise<SessionSearchResult> {
  if (invocation.agent.status === 'running') {
    return { kind: 'error', text: 'Finish or interrupt the active turn before resuming another session.' }
  }
  const query = invocation.rawInput.trim()
  const cwd = currentWorkingDirectory(ctx, invocation.agent.session)
  const sessionSearch = ctx.get('sessionSearch')
  if (sessionSearch !== undefined && sessionSearch.capabilities().enabled) {
    const maxLimit = Math.max(1, sessionSearch.capabilities().maxLimit)
    const limit = Math.min(limitOverride ?? SESSION_SEARCH_LIMIT, maxLimit)
    try {
      const result = await sessionSearch.search({
        query,
        scope: { kind: 'workspace', paths: [cwd] },
        limit,
      }, { signal: invocation.signal })
      if (result.items.length === 0) return { kind: 'success', text: `No sessions match “${query}”.` }
      const nextLimit = result.hasMore && limit < maxLimit ? Math.min(limit * 2, maxLimit) : undefined
      return {
        kind: 'rows',
        query,
        ...(nextLimit === undefined ? {} : { nextLimit }),
        rows: result.items.map(hit => ({
          id: hit.sessionId,
          title: hit.title ?? hit.match.snippet,
          preview: hit.match.snippet,
          createdAt: hit.createdAt,
        })),
      }
    } catch (error: unknown) {
      if (invocation.signal.aborted) return { kind: 'error', text: 'Search cancelled.' }
      return { kind: 'error', text: 'Session search failed: ' + (error instanceof Error ? error.message : String(error)) }
    }
  }
  const sessionQuery = ctx.get('sessionQuery')
  if (sessionQuery === undefined) return { kind: 'error', text: 'Session search is not configured.' }
  let hits: readonly SessionSearchHit[]
  let nextCursor: SessionSearchCursor | undefined
  try {
    const page = await sessionQuery.searchSessions({
      query, limit: SESSION_SEARCH_LIMIT,
      sessionFilters: [{ kind: 'cwd', values: [cwd] }],
      ...(cursor === undefined ? {} : { cursor }),
    }, { signal: invocation.signal })
    hits = page.items
    nextCursor = page.nextCursor
  } catch (error: unknown) {
    if (invocation.signal.aborted) return { kind: 'error', text: 'Search cancelled.' }
    return { kind: 'error', text: 'Session search failed: ' + (error instanceof Error ? error.message : String(error)) }
  }
  if (hits.length === 0 && cursor === undefined) return { kind: 'success', text: `No sessions match “${query}”.` }
  const titles = new Map<string, string>()
  try {
    for (const result of await sessionQuery.readTitleSnapshots(hits.map(hit => hit.header.id), invocation.signal)) {
      if (result.status === 'fulfilled' && result.value.title !== undefined) {
        titles.set(result.sessionId, result.value.title.title)
      }
    }
  } catch { /* title folding is best-effort; the snippet still identifies the hit */ }
  return { kind: 'rows', query, ...(nextCursor === undefined ? {} : { nextCursor }), rows: hits.map(hit => ({
    id: hit.header.id,
    title: titles.get(hit.header.id) ?? hit.bestMatch.snippet,
    preview: hit.bestMatch.snippet,
    createdAt: hit.header.createdAt,
  })) }
}

function contextSnapshot(ctx: Context, invocation: CommandInvocation): ContextOverview {
  const stats = ctx.omdshSession.stats(invocation.agent)
  const selection = ctx.omdshSession.selection(invocation.agent)
  const reasoning = ctx.omdshSession.reasoningEffort(invocation.agent)
  const controls = ctx.omdshSession.controls(invocation.agent)
  const workflow = controls.plan?.pending === true
    ? controls.plan.active ? 'Plan → Default (pending)' : 'Plan (pending)'
    : controls.plan?.active === true ? 'Plan' : 'Default'
  const dirs = workspaceDirectories(ctx, invocation.agent.session)
  return {
    ...ctx.omdshSession.contextDiagnostics(invocation.agent),
    sessionId: invocation.agent.id, model: `${selection.provider}/${selection.model}`,
    ...(reasoning === undefined ? {} : { reasoning }),
    agent: formatAgentPreset(controls.agentPreset ?? 'standard'), workflow,
    ...(controls.permission === undefined ? {} : { access: formatPermission(controls.permission) }),
    ...(controls.environment === undefined ? {} : { environment: `${controls.environment.displayName ?? controls.environment.host} · ${controls.environment.cwd}` }),
    ...(dirs.length > 1 ? { workspaceDirectories: dirs } : {}),
    turns: stats.turns, steps: stats.steps, inputTokens: stats.inputTokens, outputTokens: stats.outputTokens,
    followUp: invocation.agent.inbox.nextTurn.length, steering: invocation.agent.inbox.nextStep.length,
  }
}

async function retry(ctx: Context, invocation: CommandInvocation): Promise<CommandResult> {
  if (invocation.rawInput.trim() !== '') return { kind: 'error', text: 'Usage: /retry' }
  const resent = await ctx.omdshSession.retryLastPrompt(invocation.agent, invocation.signal)
  return { kind: 'success', text: resent ? 'Re-sent the last human prompt with its attachments as a new turn.' : 'No human prompt is available to retry.' }
}

async function showContext(ctx: Context, invocation: CommandInvocation): Promise<CommandResult> {
  if (invocation.rawInput.trim() !== '') return { kind: 'error', text: 'Usage: /context' }
  const read = (): ContextOverview => contextSnapshot(ctx, invocation)
  if (ctx.tui.interactive !== true || ctx.tui.openContext === undefined) {
    return { kind: 'success', text: contextOverviewDetails(read()) }
  }
  const abort = new AbortController()
  const signal = AbortSignal.any([invocation.signal, abort.signal])
  const onSuperseded = (): void => { abort.abort() }
  while (!signal.aborted) {
    const action = await ctx.tui.openContext({ read, signal, onSuperseded,
      canCompact: ctx.commands.list(invocation.agent).some(command => command.name === 'compact') })
    if (signal.aborted || action === null) break
    if (action === 'details') {
      await readReference({ prompt: request => ctx.tui.prompt({ ...request, onSuperseded }),
        ...(ctx.tui.copyText === undefined ? {} : { copyText: (text, label) => ctx.tui.copyText!(text, label) }),
      }, 'Context · Details', contextOverviewDetails(read()), signal)
    } else if (action === 'copy') {
      await ctx.tui.copyText?.(invocation.agent.id, 'Session ID')
    } else if (action === 'compact') {
      const result = await ctx.commands.execute(invocation.agent, '/compact', [], signal)
      return result?.result ?? { kind: 'error', text: 'Context compaction is unavailable.' }
    } else break
  }
  return { kind: 'success' }
}



/** One plan submitted through `exit_plan_mode` in the session log. */
export interface SessionPlanRecord {
  readonly index: number
  readonly callId: string
  readonly title: string
  readonly plan: string
  readonly turn?: number
  readonly time: number
  readonly status: 'approved' | 'revised' | 'dismissed' | 'pending'
}

function firstMarkdownHeading(markdown: string): string | undefined {
  for (const line of markdown.split('\n')) {
    const match = /^#{1,6}\s+(.+?)\s*$/u.exec(line)
    if (match !== null) return match[1]
  }
  return undefined
}

function planTextFromArgs(raw: unknown): string | undefined {
  if (typeof raw === 'string') {
    try {
      const parsed = JSON.parse(raw) as unknown
      if (typeof parsed === 'object' && parsed !== null && typeof (parsed as { plan?: unknown }).plan === 'string') {
        const text = (parsed as { plan: string }).plan.trim()
        return text === '' ? undefined : text
      }
    } catch { return undefined }
    return undefined
  }
  if (typeof raw === 'object' && raw !== null && typeof (raw as { plan?: unknown }).plan === 'string') {
    const text = (raw as { plan: string }).plan.trim()
    return text === '' ? undefined : text
  }
  return undefined
}

function planStatusFromResult(isError: boolean | undefined, content: readonly unknown[] | undefined): SessionPlanRecord['status'] {
  if (isError === true) return 'revised'
  const text = (content ?? [])
    .map(part => (typeof part === 'object' && part !== null && 'text' in part && typeof (part as { text?: unknown }).text === 'string' ? (part as { text: string }).text : ''))
    .join('\n')
  if (/dismissed/iu.test(text) || /"approved"\s*:\s*false/u.test(text)) return 'dismissed'
  return 'approved'
}

/** Extract all plans submitted via `exit_plan_mode` (direct calls and PTC dispatches) in chronological order. */
export function extractSessionPlans(events: readonly SessionEvent[]): SessionPlanRecord[] {
  const results = new Map<string, SessionPlanRecord['status']>()
  for (const event of events) {
    if (event.type !== 'tool/result') continue
    const msg = event.data.message as {
      toolCallId?: unknown
      callId?: unknown
      isError?: boolean
      content?: readonly unknown[]
    }
    const msgCallId = typeof msg.toolCallId === 'string' ? msg.toolCallId : typeof msg.callId === 'string' ? msg.callId : undefined
    if (msgCallId !== undefined) {
      results.set(msgCallId, planStatusFromResult(event.data.error !== undefined || msg.isError === true, msg.content))
    }
    if (Array.isArray(msg.content)) {
      for (const part of msg.content) {
        if (typeof part === 'object' && part !== null && (part as { type?: unknown }).type === 'tool-result') {
          const resultPart = part as { callId?: unknown; toolCallId?: unknown; isError?: boolean; content?: readonly unknown[] }
          const id = typeof resultPart.callId === 'string' ? resultPart.callId : typeof resultPart.toolCallId === 'string' ? resultPart.toolCallId : undefined
          if (id !== undefined) {
            results.set(id, planStatusFromResult(resultPart.isError, resultPart.content))
          }
        }
      }
    }
  }
  const plans: SessionPlanRecord[] = []
  for (const event of events) {
    if (event.type === 'tool/call' && event.data.name === 'exit_plan_mode') {
      const plan = planTextFromArgs(event.data.arguments)
      if (plan === undefined) continue
      const callId = String(event.data.callId)
      plans.push({
        index: plans.length + 1,
        callId,
        title: firstMarkdownHeading(plan) ?? `Plan #${plans.length + 1}`,
        plan,
        ...(typeof event.data.turn === 'number' ? { turn: event.data.turn } : {}),
        time: event.time,
        status: results.get(callId) ?? 'pending',
      })
    } else if (event.type === 'tool/ptc-dispatch' && event.data.name === 'exit_plan_mode') {
      const plan = planTextFromArgs(event.data.arguments)
      if (plan === undefined) continue
      const callId = String(event.data.subCallId)
      plans.push({
        index: plans.length + 1,
        callId,
        title: firstMarkdownHeading(plan) ?? `Plan #${plans.length + 1}`,
        plan,
        time: event.time,
        status: planStatusFromResult(event.data.isError, event.data.content),
      })
    }
  }
  return plans
}

function planStatusBadge(status: SessionPlanRecord['status']): { label: string; tone: 'success' | 'warning' | 'error' | 'muted' } {
  switch (status) {
    case 'approved': return { label: 'approved', tone: 'success' }
    case 'revised': return { label: 'revision requested', tone: 'warning' }
    case 'dismissed': return { label: 'dismissed', tone: 'muted' }
    case 'pending': return { label: 'pending', tone: 'warning' }
  }
}

async function showPlans(ctx: Context, invocation: CommandInvocation): Promise<CommandResult> {
  const language = resolveUiLanguage(ctx.tui.prefs?.().uiLanguage)
  const plans = extractSessionPlans(invocation.agent.session.snapshotEvents())
  if (plans.length === 0) {
    return { kind: 'success', text: uiText(language, 'No plans have been submitted in this session.') }
  }
  const arg = invocation.rawInput.trim()
  let target: SessionPlanRecord | undefined
  if (arg === 'latest') {
    target = plans.at(-1)
  } else if (/^[1-9]\d*$/u.test(arg)) {
    target = plans[Number(arg) - 1]
    if (target === undefined) {
      return { kind: 'error', text: uiText(language, 'Plan #{number} was not found. This session has {count} submitted plans.', { number: arg, count: plans.length }) }
    }
  } else if (arg !== '') {
    return { kind: 'error', text: 'Usage: /plans [latest|number]' }
  }
  if (ctx.tui.interactive !== true) {
    if (target !== undefined || plans.length === 1) {
      return { kind: 'success', text: (target ?? plans[0]!).plan }
    }
    const rows = [...plans].reverse().map(item =>
      `- #${item.index} · ${item.title} (${item.status}${item.turn === undefined ? '' : ` · turn ${item.turn}`})`,
    )
    return { kind: 'success', text: `Submitted plans (${plans.length})\n\n${rows.join('\n')}` }
  }
  const abort = new AbortController()
  const signal = AbortSignal.any([invocation.signal, abort.signal])
  const prompt: TuiService['prompt'] = request => ctx.tui.prompt({ ...request, signal, onSuperseded: () => abort.abort() })
  const readerSurface = {
    prompt,
    ...(ctx.tui.copyText === undefined ? {} : { copyText: (text: string, label?: string) => ctx.tui.copyText!(text, label) }),
  }
  if (target !== undefined || plans.length === 1) {
    const plan = target ?? plans[0]!
    await readReference(readerSurface, `Plan #${plan.index} · ${plan.title}`, plan.plan, signal)
    return { kind: 'success' }
  }
  const browse = createPromptBrowser(prompt)
  const ordered = [...plans].reverse()
  while (!signal.aborted) {
    const chosen = await browse({
      localize: ['title', 'question'],
      title: 'Session Plans',
      question: 'Choose a submitted plan to read',
      presentation: 'card',
      filterable: true,
      allowCustom: false,
      notify: false,
      signal,
      options: ordered.map(item => ({
        label: `#${item.index} · ${item.title}`,
        value: String(item.index),
        description: [
          ...(item.turn === undefined ? [] : [`turn ${item.turn}`]),
          formatRelativeAge(item.time),
        ].join(' · '),
        badge: planStatusBadge(item.status),
        preview: item.plan,
        previewFormat: 'markdown' as const,
      })),
    })
    if (chosen === null || signal.aborted) break
    const selected = plans[Number(chosen) - 1]
    if (selected !== undefined) {
      await readReference(readerSurface, `Plan #${selected.index} · ${selected.title}`, selected.plan, signal)
    }
  }
  return { kind: 'success' }
}

export function apply(ctx: Context): void {
  registerCommands(ctx, [
    { name: 'queue', description: 'Review, edit, delete, reorder, or resume pending messages', input: { hint: '[resume]' }, handler: async invocation => {
      const arg = invocation.rawInput.trim()
      if (arg === '') {
        await ctx.omdshSession.openQueue(invocation.signal, invocation.agent)
        return { kind: 'success' }
      }
      if (arg.toLowerCase() === 'resume') {
        if (invocation.agent.status === 'running') return { kind: 'error', text: 'A turn is already running.' }
        if (!canResumeQueue(invocation.agent)) return { kind: 'error', text: 'No queued messages to resume.' }
        invocation.agent.wake()
        return { kind: 'success', text: 'Resumed queued messages.' }
      }
      return { kind: 'error', text: 'Usage: /queue [resume]' }
    } },

    { name: 'context', description: 'Inspect context usage and session details', handler: invocation => showContext(ctx, invocation) },
    { name: 'plans', description: 'Reopen submitted plan documents from this session', input: { hint: '[latest|number]' }, handler: invocation => showPlans(ctx, invocation) },
    { name: 'new', description: 'Start a new session', handler: invocation => newSession(ctx, invocation) },
    {
      name: 'resume',
      description: 'Open the Session Library, search session content, or resume by ID',
      input: { hint: '[session-id|query]' },
      handler: invocation => resumeSession(ctx, invocation),
    },
    { name: 'continue', description: 'Continue an eligible failed generation without resending the prompt', handler: async invocation => {
      if (invocation.rawInput.trim() !== '') return { kind: 'error', text: 'Usage: /continue' }
      await ctx.omdshSession.continueGeneration(invocation.agent, undefined, invocation.signal)
      return { kind: 'success' }
    } },
    { name: 'retry', description: 'Resend the last human prompt with its attachments', handler: invocation => retry(ctx, invocation) },
  ], 'omdsh session commands')
}
