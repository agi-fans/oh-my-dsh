/** Pull/merge request inspection and review quoting over the Harness Forge services. */

import { posix } from 'node:path'
import type { Context } from '@deepseek-ai/cordis'
import type { CommandInvocation, CommandResult } from '@deepseek-ai/dsh-commands'
import type {} from '@deepseek-ai/dsh-experimental-forge'
import type {} from '@deepseek-ai/dsh-experimental-forge-session'
import type {
  ChangeRequestCheck,
  ChangeRequestRef,
  ChangeRequestSnapshot,
  ForgeFailure,
  ForgeReadiness,
  ForgeReviewThread,
} from '@deepseek-ai/dsh-experimental-forge/types'
import type { SessionChangeRequest } from '@deepseek-ai/dsh-experimental-forge-session/types'
import { askPrompt } from '../prompt-intents.ts'
import type { TuiPrompt } from '../definition.ts'
import { createPromptBrowser } from '../runtime/prompt-browser.ts'
import { readReference } from '../runtime/reference-reader.ts'
import { reviewFiles } from '../runtime/file-review.ts'
import { currentWorkingDirectory } from '../session/working-directory.ts'
import { resolveUiLanguage, uiTextScoped } from '../locale/index.ts'
import { registerCommands } from './registration.ts'
import { openExternal } from './open-external.ts'

export const name = 'omdsh-command-pr'
export const inject = ['commands', 'tui']

const failure = (error: unknown): string => error instanceof Error ? error.message : String(error)

/** One file reconstructed from a unified patch for the shared file reader. */
export interface PatchFile {
  path: string
  text: string
}

/**
 * Split a unified patch into its per-file sections.
 * @param patch - unified diff text from a forge provider.
 * @returns file sections in patch order; a patch with no file headers is kept as one section.
 */
export function parsePatchFiles(patch: string): PatchFile[] {
  const lines = patch.split('\n')
  if (lines.length > 0 && lines.at(-1) === '') lines.pop()
  const files: PatchFile[] = []
  let current: { path: string; lines: string[] } | undefined
  for (const line of lines) {
    if (line.startsWith('diff --git ')) {
      const path = patchHeaderPath(line)
      if (path !== undefined) {
        if (current !== undefined) files.push({ path: current.path, text: current.lines.join('\n') })
        current = { path, lines: [line] }
        continue
      }
    }
    if (current !== undefined) current.lines.push(line)
  }
  if (current !== undefined) files.push({ path: current.path, text: current.lines.join('\n') })
  if (files.length > 0) return files
  const name = /^\+\+\+ b\/(.+)$/mu.exec(patch) ?? /^--- a\/(.+)$/mu.exec(patch)
  return [{ path: name?.[1] ?? 'patch', text: patch }]
}

function unquoteGitPath(path: string): string {
  return path.startsWith('"') && path.endsWith('"')
    ? path.slice(1, -1).replace(/\\(["\\])/gu, '$1')
    : path
}

function patchHeaderPath(line: string): string | undefined {
  const quoted = /^diff --git "a\/(.+)" "b\/(.+)"$/u.exec(line)
  if (quoted !== null) return unquoteGitPath(`"${quoted[2]}"`)
  const header = /^diff --git a\/(.+?) b\/(.+)$/u.exec(line)
  return header === null ? undefined : header[2] ?? header[1]
}

/** Normalize a patch path and reject absolute or parent-escaping paths before host file actions. */
export function safePatchPath(path: string): string | undefined {
  const normalized = posix.normalize(path.replace(/\\/gu, '/')).replace(/^\.\/+/u, '')
  if (normalized === '' || normalized === '.' || normalized === '..' || normalized.startsWith('../') || normalized.startsWith('/') || /^[A-Za-z]:\//u.test(normalized)) return undefined
  return normalized
}

export function fileDelta(text: string): { added: number; deleted: number } {
  let added = 0, deleted = 0
  for (const line of text.split('\n')) {
    if (line.startsWith('+') && !line.startsWith('+++')) added += 1
    else if (line.startsWith('-') && !line.startsWith('---')) deleted += 1
  }
  return { added, deleted }
}

function isFailure(value: object): value is ForgeFailure {
  return 'code' in value
}

function checkSymbol(state: ChangeRequestCheck['state']): string {
  switch (state) {
    case 'success': return '✓'
    case 'failure': return '✗'
    case 'pending': return '…'
    case 'cancelled': return '⊘'
    case 'skipped': return '–'
    case 'neutral': return '·'
  }
}

function snapshotSummary(snapshot: ChangeRequestSnapshot | ForgeFailure | undefined): string {
  if (snapshot === undefined) return 'status pending'
  if (isFailure(snapshot)) return `${snapshot.code}: ${snapshot.message}`
  const state = snapshot.state === 'open' && snapshot.draft ? 'draft' : snapshot.state
  const review = snapshot.reviewDecision === 'none' ? '' : ` · review ${snapshot.reviewDecision}`
  const merge = snapshot.mergeReady ? ' · merge ready' : snapshot.mergeability === 'conflicting' ? ' · conflicting' : ''
  return `${state} · checks ${snapshot.checksRollup} · threads ${snapshot.unresolvedThreads}${review}${merge}`
}

function snapshotDetail(snapshot: ChangeRequestSnapshot): string {
  return [
    `#${snapshot.ref.number} · ${snapshot.title}`,
    `${snapshot.state}${snapshot.draft ? ' (draft)' : ''} · ${snapshot.headBranch} → ${snapshot.baseBranch} · +${snapshot.additions} −${snapshot.deletions}`,
    `Checks: ${snapshot.checksRollup}${snapshot.checksTruncated ? ' (truncated)' : ''} · Review: ${snapshot.reviewDecision} · Unresolved threads: ${snapshot.unresolvedThreads}${snapshot.threadsTruncated ? '+' : ''}`,
    `Mergeability: ${snapshot.mergeability}${snapshot.mergeReady ? ' · ready to merge' : ''}`,
    ...(snapshot.author === null ? [] : [`Author: ${snapshot.author}`]),
    snapshot.url,
  ].join('\n')
}

function readinessText(readiness: ForgeReadiness): string {
  if (readiness.state === 'ready') return ''
  return [readiness.message, readiness.signIn === null ? '' : `Sign in: ${readiness.signIn.command}`].filter(Boolean).join('\n')
}

function threadTitle(thread: ForgeReviewThread): string {
  const anchor = thread.current ?? thread.original
  const position = anchor === null ? '' : `:${thread.side === 'L' ? anchor.startLine : anchor.endLine}`
  return `${thread.resolved ? '✓' : '●'} ${thread.path}${position}`
}

function threadDetail(thread: ForgeReviewThread): string {
  return [
    `${threadTitle(thread)}${thread.subject === 'file' ? ' (file)' : ''}`,
    ...(thread.diffHunk === null ? [] : ['', '```diff', thread.diffHunk, '```']),
    '',
    ...thread.comments.flatMap(comment => [
      `${comment.author?.login ?? 'unknown'} · ${comment.createdAt}${comment.pending ? ' · pending' : ''}`,
      comment.body,
      '',
    ]),
  ].join('\n').trimEnd()
}

function quoteThread(snapshot: ChangeRequestSnapshot, thread: ForgeReviewThread): string {
  const comments = thread.comments.map(comment => `> ${comment.author?.login ?? 'unknown'}: ${comment.body.replace(/\n/gu, '\n> ')}`).join('\n>\n')
  return `PR #${snapshot.ref.number} ${snapshot.title} · ${threadTitle(thread)}\n${comments}\n`
}

function quoteCheck(snapshot: ChangeRequestSnapshot, check: ChangeRequestCheck): string {
  return `PR #${snapshot.ref.number} ${snapshot.title} · check ${checkSymbol(check.state)} ${check.name}${check.url === null ? '' : `\n${check.url}`}\n`
}

function commandFor(ctx: Context, invocation: CommandInvocation, signal: AbortSignal, t: (source: string) => string): Promise<CommandResult> {
  return handlePr(ctx, invocation, signal, t)
}

async function handlePr(
  ctx: Context,
  invocation: CommandInvocation,
  outerSignal: AbortSignal,
  t: (source: string) => string,
): Promise<CommandResult> {
  const forge = ctx.get('forge')
  const forgeSession = ctx.get('forgeSession')
  if (forge === undefined || forgeSession === undefined) {
    return { kind: 'error', text: t('Forge integration is not enabled. Turn on "Forge PR/MR integration (experimental)" under /settings → Plugins → Optional features.') }
  }
  const session = invocation.agent.session
  const tui = ctx.tui
  const lifetime = new AbortController()
  const signal = AbortSignal.any([outerSignal, lifetime.signal])
  const interactive = tui.interactive === true
  const prompt = (request: TuiPrompt): Promise<string | null> => tui.prompt({
    ...request, signal, notify: false, onSuperseded: () => lifetime.abort(),
  })
  const browse = createPromptBrowser(prompt)
  const snapshots = new Map<string, ChangeRequestSnapshot | ForgeFailure>()
  let diagnostic = ''
  let readinessCache = new Map<string, string>()

  const loadBinding = async (item: SessionChangeRequest): Promise<void> => {
    if (item.ref === null) return
    try {
      snapshots.set(item.url, await forge.fetchChecks(item.ref, signal))
    } catch (error) {
      snapshots.set(item.url, { code: 'unavailable', message: failure(error) })
    }
  }

  const refreshBindings = async (): Promise<SessionChangeRequest[]> => {
    const list = forgeSession.changeRequests(session)
    await Promise.all(list.map(loadBinding))
    if (signal.aborted) return list
    return list
  }

  const readinessFor = async (forgeName: string, host: string): Promise<string> => {
    const key = `${forgeName}:${host}`
    if (!readinessCache.has(key)) {
      try {
        const readiness = await forge.readiness({ forge: forgeName, host }, signal)
        const message = readiness.state === 'ready' ? '' : readinessText(readiness)
        const note = forgeName === 'github' && message !== ''
          ? t('GitHub access uses the gh auth login credential store; GH_TOKEN and GITHUB_TOKEN are ignored.')
          : ''
        readinessCache.set(key, [message, note].filter(Boolean).join('\n'))
      } catch (error) {
        readinessCache.set(key, failure(error))
      }
    }
    return readinessCache.get(key) ?? ''
  }
  const readiness = (ref: ChangeRequestRef): Promise<string> => readinessFor(ref.repository.forge, ref.repository.host)

  const quote = (text: string): CommandResult => {
    if (tui.insertText === undefined) return { kind: 'error', text: t('Composer quoting is unavailable in this profile.') }
    tui.insertText(text)
    return { kind: 'success', text: t('Quoted into the composer.') }
  }

  const tuiPrompt = {
    prompt,
    ...(tui.copyText === undefined ? {} : { copyText: (text: string, label?: string) => tui.copyText!(text, label) }),
  }
  const fileReviewSurface = {
    prompt,
    notice: (text: string, options?: Parameters<typeof tui.notice>[1]) => tui.notice(text, options),
    ...(tui.openFileInEditor === undefined ? {} : { openFileInEditor: (path: string) => tui.openFileInEditor!(path) }),
    ...(tui.insertText === undefined ? {} : { insertText: (text: string) => tui.insertText!(text) }),
    ...(tui.reviewFiles === undefined ? {} : { reviewFiles: (request: Parameters<NonNullable<typeof tui.reviewFiles>>[0]) => tui.reviewFiles!(request) }),
  }

  const openDiff = async (snapshot: ChangeRequestSnapshot): Promise<string> => {
    const patch = await forge.diff(snapshot.ref, snapshot.headSha, signal)
    if (typeof patch !== 'string') return patch.message
    const files = parsePatchFiles(patch).flatMap(file => {
      const path = safePatchPath(file.path)
      return path === undefined ? [] : [{ path, text: file.text }]
    })
    if (files.length === 0) return t('The diff contains no safe workspace file paths.')
    const cwd = currentWorkingDirectory(ctx, session)
    await reviewFiles(fileReviewSurface, `PR #${snapshot.ref.number} · ${snapshot.title}`, cwd,
      files.map(file => {
        const delta = fileDelta(file.text)
        return { path: file.path, label: file.path, description: `+${delta.added} −${delta.deleted}` }
      }),
      async (index, readSignal) => {
        readSignal.throwIfAborted()
        return { text: files[index]?.text ?? '', diff: true, status: `PR #${snapshot.ref.number} · ${snapshot.headBranch} → ${snapshot.baseBranch}` }
      }, signal)
    return ''
  }

  const openChecks = async (snapshot: ChangeRequestSnapshot): Promise<CommandResult | undefined> => {
    const checks = snapshot.checks
    if (checks.length === 0) return { kind: 'error', text: t('This change request has no status checks.') }
    while (!signal.aborted) {
      const chosen = await browse({
        localize: ['title', 'question', 'actions'], title: `Checks · #${snapshot.ref.number}`, question: t('Choose a check to open or quote'),
        detail: snapshotDetail(snapshot), filterable: checks.length > 8,
        options: checks.map((check, index) => ({
          label: `${checkSymbol(check.state)} ${check.name}`, value: String(index),
          description: [check.state, check.workflow ?? '', check.url ?? ''].filter(Boolean).join(' · '),
        })),
        actions: [{ key: 'Alt+Y', label: t('Quote to composer'), valuePrefix: 'quote:' }],
      })
      if (chosen === null || signal.aborted) return
      if (chosen.startsWith('quote:')) {
        const check = checks[Number(chosen.slice(6))]
        if (check !== undefined) return quote(quoteCheck(snapshot, check))
        continue
      }
      const check = checks[Number(chosen)]
      if (check === undefined) continue
      if (check.url !== null) openExternal(check.url)
      else await readReference(tuiPrompt, `${checkSymbol(check.state)} ${check.name}`, [check.state, check.workflow ?? '', check.url ?? ''].filter(Boolean).join('\n'), signal)
    }
    return undefined
  }

  const openThreads = async (snapshot: ChangeRequestSnapshot): Promise<CommandResult | undefined> => {
    const review = await forge.readReview(snapshot.ref, snapshot.headSha, signal)
    if (isFailure(review)) return { kind: 'error', text: review.message }
    if (review.threads.length === 0) return { kind: 'error', text: t('This change request has no review threads.') }
    while (!signal.aborted) {
      const chosen = await browse({
        localize: ['title', 'question', 'actions'], title: `Review threads · #${snapshot.ref.number}`, question: t('Choose a thread to read or quote'),
        detail: [snapshotDetail(snapshot), review.truncated ? t('Thread list is truncated.') : ''].filter(Boolean).join('\n\n'),
        filterable: true,
        options: review.threads.map((thread, index) => ({
          label: threadTitle(thread), value: String(index),
          description: thread.comments.at(-1) === undefined ? '' : `${thread.comments.at(-1)!.author?.login ?? 'unknown'}: ${thread.comments.at(-1)!.body.replace(/\s+/gu, ' ').slice(0, 120)}`,
          preview: threadDetail(thread),
        })),
        actions: [{ key: 'Alt+Y', label: t('Quote to composer'), valuePrefix: 'quote:' }],
      })
      if (chosen === null || signal.aborted) return
      if (chosen.startsWith('quote:')) {
        const thread = review.threads[Number(chosen.slice(6))]
        if (thread !== undefined) return quote(quoteThread(snapshot, thread))
        continue
      }
      const thread = review.threads[Number(chosen)]
      if (thread !== undefined) await readReference(tuiPrompt, `Thread · ${thread.path}`, threadDetail(thread), signal)
    }
    return undefined
  }

  const openDetails = async (item: SessionChangeRequest): Promise<CommandResult | undefined> => {
    if (item.ref === null) return undefined
    let fresh: ChangeRequestSnapshot | ForgeFailure | undefined = snapshots.get(item.url)
    while (!signal.aborted) {
      if (fresh === undefined) {
        try {
          fresh = await forge.fetchChecks(item.ref, signal)
        } catch (error) {
          if (signal.aborted) return undefined
          fresh = { code: 'unavailable', message: failure(error) }
        }
        snapshots.set(item.url, fresh)
      }
      if (isFailure(fresh)) {
        const hint = await readiness(item.ref)
        const action = await browse({
          localize: ['title', 'question', 'options'], title: t('Change request unavailable'), question: t('Could not read this change request'),
          detail: [fresh.message, hint, diagnostic].filter(Boolean).join('\n\n'),
          options: [{ label: t('Back'), value: 'back' }, { label: t('Refresh'), value: 'refresh' }],
        })
        if (action === null || action === 'back' || signal.aborted) return undefined
        if (action === 'refresh') { readinessCache.clear(); fresh = undefined }
        continue
      }
      const actions = [
        { label: t('View diff'), value: 'diff' },
        { label: t('Checks'), value: 'checks', description: `${fresh.checksRollup} · ${fresh.checks.length}` },
        { label: t('Review threads'), value: 'threads', description: `${fresh.unresolvedThreads} unresolved` },
        ...(fresh.url === '' ? [] : [{ label: t('Open in browser'), value: 'open' }]),
        { label: t('Dismiss from session'), value: 'dismiss' },
        { label: t('Refresh'), value: 'refresh' },
        { label: t('Back'), value: 'back' },
      ]
      const choice = await browse({
        title: `PR #${fresh.ref.number} · ${fresh.title}`, question: t('Choose an action'),
        detail: [snapshotDetail(fresh), diagnostic].filter(Boolean).join('\n\n'), options: actions,
      })
      if (choice === null || choice === 'back' || signal.aborted) return undefined
      diagnostic = ''
      if (choice === 'open') { openExternal(fresh.url); continue }
      if (choice === 'dismiss') { forgeSession.dismiss(session, item.url); return undefined }
      if (choice === 'refresh') { readinessCache.clear(); fresh = undefined; continue }
      if (choice === 'diff') {
        try {
          const error = await openDiff(fresh)
          if (error !== '') diagnostic = error
        } catch (error) { if (!signal.aborted) diagnostic = failure(error) }
        continue
      }
      if (choice === 'checks') {
        try {
          const answer = await openChecks(fresh)
          if (answer !== undefined && answer.kind === 'success') {
            if (answer.text !== undefined) tui.notice?.(answer.text)
            return answer
          }
          if (answer?.kind === 'error') diagnostic = answer.text
        } catch (error) { if (!signal.aborted) diagnostic = failure(error) }
        continue
      }
      if (choice === 'threads') {
        try {
          const answer = await openThreads(fresh)
          if (answer !== undefined && answer.kind === 'success') {
            if (answer.text !== undefined) tui.notice?.(answer.text)
            return answer
          }
          if (answer?.kind === 'error') diagnostic = answer.text
        } catch (error) { if (!signal.aborted) diagnostic = failure(error) }
        continue
      }
    }
    return undefined
  }

  const openViewer = async (): Promise<CommandResult | undefined> => {
    const sources = forge.viewerSources()
    if (sources.length === 0) return { kind: 'error', text: t('No forge provider exposes viewer lists on this host.') }
    const choices = sources.flatMap(source => [...source.filters].flatMap(filter => source.hosts.map(host => ({ source, filter, host }))))
    while (!signal.aborted) {
      const picked = await browse({
        title: t('My reviews & change requests'), question: t('Choose a list'),
        detail: [diagnostic].filter(Boolean).join('\n\n'),
        options: [
          ...choices.map((choice, index) => ({
            label: `${choice.source.forge} · ${choice.filter} · ${choice.host}`, value: String(index),
            description: `${choice.filter} on ${choice.host}`,
          })),
          { label: t('Back'), value: 'back' },
        ],
      })
      if (picked === null || picked === 'back' || signal.aborted) return
      const choice = choices[Number(picked)]
      if (choice === undefined) continue
      let result: Awaited<ReturnType<typeof forge.listForViewer>>
      try {
        result = await forge.listForViewer(choice.source.forge, {
          host: choice.host, filter: choice.filter, repository: null,
          limit: Math.min(20, choice.source.maxItems), state: 'open', order: 'updated', author: null,
        }, signal)
      } catch (error) {
        if (signal.aborted) return undefined
        diagnostic = failure(error)
        continue
      }
      if (isFailure(result)) {
        const hint = await readinessFor(choice.source.forge, choice.host)
        diagnostic = [result.message, hint].filter(Boolean).join('\n')
        continue
      }
      if (result.items.length === 0) { diagnostic = t('No open change requests in this list.'); continue }
      const chosen = await browse({
        title: t('My reviews & change requests'), question: `${result.viewer} · ${result.items.length}/${result.total}`,
        detail: [diagnostic].filter(Boolean).join('\n\n'), filterable: true,
        options: [
          ...result.items.map((item, index) => ({
            label: `#${item.ref.number} · ${item.title}`, value: String(index),
            description: `${item.state} · checks ${item.checksRollup} · ${item.ref.repository.owner}/${item.ref.repository.name}`,
            preview: item.url,
          })),
          { label: t('Back'), value: 'back' },
        ],
      })
      if (chosen === null || chosen === 'back' || signal.aborted) return
      const item = result.items[Number(chosen)]
      if (item === undefined) continue
      try { forgeSession.track(session, item.url) } catch (error) { diagnostic = failure(error); continue }
      const bound = forgeSession.changeRequests(session).find(candidate => candidate.url === item.url)
      if (bound !== undefined) {
        const answer = await openDetails(bound)
        if (answer !== undefined) return answer
      }
      return { kind: 'success' }
    }
    return undefined
  }

  const runList = async (): Promise<CommandResult> => {
    let bindings = await refreshBindings()
    if (!interactive) {
      if (bindings.length === 0) return { kind: 'success', text: t('No change requests are bound to this session. Track a URL, discover the current branch, or use My reviews.') }
      return { kind: 'success', text: bindings.map(item => `${item.url} · ${snapshotSummary(snapshots.get(item.url))}`).join('\n') }
    }
    while (!signal.aborted) {
      const options = [
        ...bindings.map((item, index) => {
          const snapshot = snapshots.get(item.url)
          const ref = item.ref
          const title = snapshot !== undefined && !isFailure(snapshot) ? snapshot.title : item.url
          const label = ref === null ? title : `#${ref.number} · ${title}`
          return {
            label, value: `pr:${index}`,
            description: ref === null ? `${t('No provider serves this URL')} · ${snapshotSummary(snapshot)}` : snapshotSummary(snapshot),
            preview: item.url,
          }
        }),
        { label: t('Track URL'), value: 'track' },
        { label: t('Discover branch'), value: 'discover' },
        { label: t('My reviews'), value: 'viewer' },
        { label: t('Refresh'), value: 'refresh' },
      ]
      const chosen = await browse({
        title: t('Pull requests & merge requests'),
        question: t('Change requests bound to this session'),
        detail: [
          t('Read-only review view. Diff, checks, and review threads stay on this host; quoting puts a reference in your composer draft.'),
          diagnostic,
        ].filter(Boolean).join('\n\n'),
        options, emptyText: t('No change requests are bound to this session. Track a URL, discover the current branch, or use My reviews.'),
      })
      if (chosen === null || signal.aborted) return { kind: 'success' }
      diagnostic = ''
      if (chosen === 'refresh') { bindings = await refreshBindings(); continue }
      if (chosen === 'track') {
        const input = await prompt(askPrompt({ localize: ['title', 'question'], title: t('Track change request'), question: t('Paste a pull request or merge request URL') }))
        if (input !== null && input.trim() !== '' && !signal.aborted) {
          try { forgeSession.track(session, input.trim()); bindings = await refreshBindings() }
          catch (error) { diagnostic = failure(error) }
        }
        continue
      }
      if (chosen === 'discover') {
        const remote = await prompt(askPrompt({ localize: ['title', 'question'], title: t('Discover branch'), question: t('Remote URL (for example https://github.com/owner/repo.git)') }))
        if (remote === null || remote.trim() === '' || signal.aborted) continue
        const branch = await prompt(askPrompt({ localize: ['title', 'question'], title: t('Discover branch'), question: t('Branch name') }))
        if (branch === null || branch.trim() === '' || signal.aborted) continue
        try { await forgeSession.discoverBranch(session, remote.trim(), branch.trim()); bindings = await refreshBindings() }
        catch (error) { diagnostic = failure(error) }
        continue
      }
      if (chosen === 'viewer') {
        if (!interactive) return { kind: 'error', text: t('My reviews require an interactive terminal.') }
        const result = await openViewer()
        if (result !== undefined) return result
        bindings = forgeSession.changeRequests(session)
        continue
      }
      if (chosen.startsWith('pr:')) {
        const item = bindings[Number(chosen.slice(3))]
        if (item === undefined) continue
        if (!interactive) {
          const snapshot = snapshots.get(item.url)
          diagnostic = `${item.url} · ${snapshotSummary(snapshot)}`
          continue
        }
        const answer = await openDetails(item)
        if (answer !== undefined) return answer
        bindings = forgeSession.changeRequests(session)
      }
    }
    return { kind: 'success' }
  }

  const target = invocation.rawInput.trim()
  if (target !== '') {
    const ref = forge.changeRequestFromUrl(target)
    if (ref === undefined) return { kind: 'error', text: t('Not a change request URL recognized by a configured forge provider.') }
    try { forgeSession.track(session, target) }
    catch (error) { return { kind: 'error', text: failure(error) } }
    const bindings = await refreshBindings()
    const canonical = forge.changeRequestUrl(ref)
    const item = bindings.find(candidate => candidate.url === canonical || candidate.url === target) ?? bindings.at(-1)
    if (item === undefined) return { kind: 'error', text: t('The change request could not be bound.') }
    if (!interactive) return { kind: 'success', text: `${item.url} · ${snapshotSummary(snapshots.get(item.url))}` }
    const answer = await openDetails(item)
    return answer ?? { kind: 'success' }
  }
  return runList()
}

export function apply(ctx: Context): void {
  const closing = new AbortController()
  const handlers = [{
    name: 'pr',
    description: 'Inspect pull requests and merge requests bound to this session',
    handler: (invocation: CommandInvocation) => {
      const language = resolveUiLanguage(ctx.tui.prefs?.().uiLanguage)
      const t = (source: string): string => uiTextScoped(language, 'forge', source)
      const signal = AbortSignal.any([invocation.signal, closing.signal])
      return commandFor(ctx, invocation, signal, t)
    },
  }]
  registerCommands(ctx, [
    ...handlers,
    { name: 'mr', description: 'Inspect merge requests bound to this session', handler: handlers[0]!.handler },
  ], 'omdsh PR commands')
  ctx.effect(() => () => { closing.abort() })
}
