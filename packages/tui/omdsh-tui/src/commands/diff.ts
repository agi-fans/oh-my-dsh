/** Workspace change summary command registered through dsh-commands. */

import { execFile } from 'node:child_process'
import { rm } from 'node:fs/promises'
import { resolve } from 'node:path'
import type { Context } from '@deepseek-ai/cordis'
import type { CommandInvocation, CommandResult } from '@deepseek-ai/dsh-commands'
import { registerCommands } from './registration.ts'
import { currentWorkingDirectory } from '../session/working-directory.ts'
import { SessionId } from '@deepseek-ai/dsh-session'
import { pluginRecordOf } from '@deepseek-ai/dsh-session-store'
import type { WorkspaceChangesSummary } from '@deepseek-ai/dsh-workspace-changes'
import type { TuiFileReviewCustomAction } from '../definition.ts'
import { choosePrompt, confirmPrompt } from '../prompt-intents.ts'
import { changedFiles, fileDocument, gitOutput, reviewFiles, type ReviewFile } from '../runtime/file-review.ts'

export const name = 'omdsh-command-diff'
export const inject = ['commands']

/** Maximum rows rendered before a summary is truncated. */
const DIFF_MAX_ROWS = 20

/** Supported comparison scopes for `/diff`. */
export type DiffScope = 'uncommitted' | 'branch' | 'unstaged' | 'staged'

const DIFF_SCOPES: readonly DiffScope[] = ['uncommitted', 'branch', 'unstaged', 'staged']

/** Parse an explicit scope keyword, or return undefined when the argument is a path or turn selector. */
export function parseDiffScope(input: string): DiffScope | undefined {
  const lowered = input.trim().toLowerCase()
  return (DIFF_SCOPES as readonly string[]).includes(lowered) ? lowered as DiffScope : undefined
}

interface FileGitFlags {
  readonly staged: boolean
  readonly unstaged: boolean
  readonly untracked: boolean
}

export interface BranchBase {
  readonly ref: string
  readonly mergeBase: string
}

/** Resolve the merge-base commit between HEAD and the upstream or default branch. */
export async function resolveBranchBase(root: string, signal: AbortSignal): Promise<BranchBase | undefined> {
  const candidates: string[] = []
  try {
    const upstream = (await gitOutput(root, ['rev-parse', '--abbrev-ref', '--symbolic-full-name', '@{upstream}'], signal)).trim()
    if (upstream !== '') candidates.push(upstream)
  } catch { /* no upstream tracking branch */ }
  try {
    const originHead = (await gitOutput(root, ['symbolic-ref', '--short', 'refs/remotes/origin/HEAD'], signal)).trim()
    if (originHead !== '' && !candidates.includes(originHead)) candidates.push(originHead)
  } catch { /* origin/HEAD not set */ }
  for (const fallback of ['origin/main', 'origin/master', 'main', 'master']) {
    if (!candidates.includes(fallback)) candidates.push(fallback)
  }
  for (const ref of candidates) {
    try {
      const mergeBase = (await gitOutput(root, ['merge-base', 'HEAD', ref], signal)).trim()
      if (mergeBase !== '') return { ref, mergeBase }
    } catch { /* candidate does not exist or shares no history */ }
  }
  return undefined
}

async function readPorcelainFlags(root: string, signal: AbortSignal): Promise<{
  flags: Map<string, FileGitFlags>
  entries: { path: string; previousPath?: string; xy: string; kind: string }[]
}> {
  const status = await gitOutput(root, ['status', '--porcelain=v1', '-z', '--untracked-files=all'], signal)
  const records = status.split('\0')
  const flags = new Map<string, FileGitFlags>()
  const entries: { path: string; previousPath?: string; xy: string; kind: string }[] = []
  for (let at = 0; at < records.length; at++) {
    const record = records[at]!
    if (record.length < 4) continue
    const xy = record.slice(0, 2)
    const path = record.slice(3)
    const previousPath = /[RC]/u.test(xy) ? records[++at] : undefined
    const kind = xy === '??' ? '?' : xy.includes('U') || xy === 'AA' || xy === 'DD' ? 'U'
      : xy.includes('R') ? 'R' : xy.includes('D') ? 'D' : xy.includes('A') ? 'A' : xy.includes('C') ? 'C' : 'M'
    const untracked = xy === '??'
    const staged = !untracked && xy[0] !== ' '
    const unstaged = !untracked && xy[1] !== ' '
    flags.set(path, { staged, unstaged, untracked })
    entries.push({ path, xy, kind, ...(previousPath === undefined ? {} : { previousPath }) })
  }
  return { flags, entries }
}

function parseNullNumstat(numstat: string): Map<string, string> {
  const result = new Map<string, string>()
  const stats = numstat.split('\0')
  for (let at = 0; at < stats.length; at++) {
    const record = stats[at]!, match = /^(\d+|-)\t(\d+|-)\t(.*)$/su.exec(record)
    if (!match) continue
    let path = match[3]!
    if (path === '') { at++; path = stats[++at] ?? '' }
    result.set(path, match[1] === '-' ? 'binary' : `+${match[1]} −${match[2]}`)
  }
  return result
}

function scopeTitle(scope: DiffScope, branchBase?: BranchBase): string {
  switch (scope) {
    case 'uncommitted': return 'Workspace changes · HEAD → working tree'
    case 'staged': return 'Workspace changes · Staged (HEAD → index)'
    case 'unstaged': return 'Workspace changes · Unstaged (index → working tree)'
    case 'branch': return `Workspace changes · Branch (${branchBase?.ref ?? 'base'} → working tree)`
  }
}

export async function scopedChangedFiles(
  root: string,
  scope: DiffScope,
  signal: AbortSignal,
  branchBase?: BranchBase,
): Promise<{ files: ReviewFile[]; flags: Map<string, FileGitFlags>; branchBase?: BranchBase }> {
  const { flags, entries } = await readPorcelainFlags(root, signal)
  if (scope === 'uncommitted') {
    const files = await changedFiles(root, signal)
    return { files, flags }
  }
  if (scope === 'staged') {
    const numstat = parseNullNumstat(await gitOutput(root, ['diff', '--cached', '--numstat', '-z'], signal).catch(() => ''))
    const files: ReviewFile[] = entries
      .filter(entry => entry.xy !== '??' && entry.xy[0] !== ' ')
      .map(entry => {
        const delta = numstat.get(entry.path)
        return {
          path: entry.path,
          label: entry.path,
          status: entry.xy[0]!,
          description: delta === undefined ? 'staged' : `${delta} · staged`,
          ...(entry.previousPath === undefined ? {} : { previousPath: entry.previousPath }),
        }
      })
      .sort((a, b) => a.path.localeCompare(b.path, undefined, { numeric: true }))
    return { files, flags }
  }
  if (scope === 'unstaged') {
    const numstat = parseNullNumstat(await gitOutput(root, ['diff', '--numstat', '-z'], signal).catch(() => ''))
    const files: ReviewFile[] = entries
      .filter(entry => entry.xy === '??' || entry.xy[1] !== ' ')
      .map(entry => {
        const untracked = entry.xy === '??'
        const delta = numstat.get(entry.path)
        const tag = untracked ? 'untracked' : 'working tree'
        return {
          path: entry.path,
          label: entry.path,
          status: untracked ? '?' : entry.xy[1]!,
          description: delta === undefined ? tag : `${delta} · ${tag}`,
        }
      })
      .sort((a, b) => a.path.localeCompare(b.path, undefined, { numeric: true }))
    return { files, flags }
  }
  const resolvedBase = branchBase ?? await resolveBranchBase(root, signal)
  if (resolvedBase === undefined) {
    throw new Error('Could not find an upstream or default base branch (main/master) for branch comparison.')
  }
  const nameStatus = await gitOutput(root, ['diff', resolvedBase.mergeBase, '--name-status', '-z'], signal)
  const numstat = parseNullNumstat(await gitOutput(root, ['diff', resolvedBase.mergeBase, '--numstat', '-z'], signal).catch(() => ''))
  const tokens = nameStatus.split('\0')
  const files: ReviewFile[] = []
  const seen = new Set<string>()
  for (let at = 0; at < tokens.length; at++) {
    const rawStatus = tokens[at]
    if (rawStatus === undefined || rawStatus === '') continue
    const code = rawStatus[0]!
    if (code === 'R' || code === 'C') {
      const previousPath = tokens[++at]
      const path = tokens[++at]
      if (path === undefined || path === '') continue
      seen.add(path)
      const delta = numstat.get(path)
      files.push({
        path,
        label: path,
        status: code,
        description: delta === undefined ? `vs ${resolvedBase.ref}` : `${delta} · vs ${resolvedBase.ref}`,
        ...(previousPath === undefined ? {} : { previousPath }),
      })
    } else {
      const path = tokens[++at]
      if (path === undefined || path === '') continue
      seen.add(path)
      const delta = numstat.get(path)
      files.push({
        path,
        label: path,
        status: code,
        description: delta === undefined ? `vs ${resolvedBase.ref}` : `${delta} · vs ${resolvedBase.ref}`,
      })
    }
  }
  for (const entry of entries) {
    if (entry.xy === '??' && !seen.has(entry.path)) {
      files.push({ path: entry.path, label: entry.path, status: '?', description: 'untracked' })
    }
  }
  files.sort((a, b) => a.path.localeCompare(b.path, undefined, { numeric: true }))
  return { files, flags, branchBase: resolvedBase }
}

async function readScopedPatch(
  root: string,
  scope: DiffScope,
  file: ReviewFile,
  signal: AbortSignal,
  branchBase?: BranchBase,
  explicitTarget = false,
): Promise<{ text: string; diff?: true; status?: string } | string> {
  const path = file.path
  const extraPaths = file.previousPath === undefined ? [] : [file.previousPath]
  let patch = ''
  let statusLine = ''
  if (scope === 'staged') {
    patch = await gitOutput(root, ['diff', '--cached', '--', path, ...extraPaths], signal)
    statusLine = 'HEAD → index · staged changes only'
  } else if (scope === 'unstaged') {
    patch = await gitOutput(root, ['diff', '--', path, ...extraPaths], signal)
    statusLine = 'index → working tree · unstaged changes only'
  } else if (scope === 'branch' && branchBase !== undefined) {
    patch = await gitOutput(root, ['diff', branchBase.mergeBase, '--', path, ...extraPaths], signal)
    statusLine = `${branchBase.ref} (${branchBase.mergeBase.slice(0, 7)}) → working tree`
  } else {
    try { patch = await gitOutput(root, ['diff', 'HEAD', '--', path, ...extraPaths], signal) }
    catch { patch = (await gitOutput(root, ['diff', '--cached', '--', path], signal)) + (await gitOutput(root, ['diff', '--', path], signal)) }
    statusLine = 'HEAD → current workspace · staged and unstaged changes combined'
  }
  if (patch.trim() !== '') {
    const hunk = patch.search(/^@@ /mu)
    return { text: hunk < 0 ? patch : patch.slice(hunk), diff: true, status: statusLine }
  }
  if (scope === 'staged') return { text: '', status: 'No staged changes in this file. Press V to view the current file.' }
  const content = await fileDocument(resolve(root, path), signal)
  const untracked = file.status === '?' || (explicitTarget && (await gitOutput(root, ['ls-files', '--others', '--exclude-standard', '-z', '--', path], signal)).length > 0)
  if (!untracked) return { text: '', status: 'No net changes in this scope. Press V to view the current file.' }
  if (content.binary) return content.text
  const lines = content.text.replace(/\n$/u, '').split('\n')
  return {
    text: content.text === '' ? '' : `@@ -0,0 +1,${lines.length} @@\n${lines.map(line => '+' + line).join('\n')}`,
    diff: true,
    status: content.truncated ? 'New untracked file · comparison preview truncated; V opens the current file with Load more.' : 'New untracked file · all content added',
  }
}

async function gitStageFile(root: string, file: ReviewFile, signal: AbortSignal): Promise<void> {
  const paths = file.previousPath === undefined ? [file.path] : [file.path, file.previousPath]
  await gitOutput(root, ['add', '--', ...paths], signal)
}

async function gitUnstageFile(root: string, file: ReviewFile, signal: AbortSignal): Promise<void> {
  const paths = file.previousPath === undefined ? [file.path] : [file.path, file.previousPath]
  try {
    await gitOutput(root, ['reset', 'HEAD', '--', ...paths], signal)
  } catch {
    await gitOutput(root, ['rm', '--cached', '--', ...paths], signal)
  }
}

async function gitStageAll(root: string, signal: AbortSignal): Promise<void> {
  await gitOutput(root, ['add', '-A'], signal)
}

async function gitUnstageAll(root: string, signal: AbortSignal): Promise<void> {
  try {
    await gitOutput(root, ['reset', 'HEAD'], signal)
  } catch {
    await gitOutput(root, ['rm', '--cached', '-r', '.'], signal)
  }
}

/** Git invocation bound to one working directory. */
type GitRunner = (args: readonly string[]) => Promise<string>

/** One tracked file's line delta in the working tree. */
export interface FileChange {
  path: string
  added: number
  removed: number
  /** Binary files report `-` for both counts. */
  binary: boolean
}

/**
 * Parse `git diff --numstat` output.
 * @param output - raw stdout, one `added\tremoved\tpath` row per file.
 * @returns parsed changes in git's order.
 */
export function parseNumstat(output: string): FileChange[] {
  const changes: FileChange[] = []
  for (const line of output.split('\n')) {
    if (line.trim() === '') continue
    const [added, removed, ...rest] = line.split('\t')
    const path = rest.join('\t').trim()
    if (path === '') continue
    const binary = added === '-' || removed === '-'
    changes.push({
      path,
      added: binary ? 0 : Number.parseInt(added ?? '0', 10) || 0,
      removed: binary ? 0 : Number.parseInt(removed ?? '0', 10) || 0,
      binary,
    })
  }
  return changes
}

/**
 * Collect untracked paths from `git status --porcelain` output.
 * @param output - raw stdout; only `??` rows are considered.
 * @returns untracked paths in git's order.
 */
export function untrackedFromStatus(output: string): string[] {
  return output.split('\n')
    .filter(line => line.startsWith('?? '))
    .map(line => line.slice(3).trim())
    .filter(path => path !== '')
}

/**
 * Render the workspace change summary as Markdown.
 * @param changes - tracked file deltas.
 * @param untracked - untracked paths.
 * @returns a Markdown summary, or a no-change notice.
 */
export function formatChangeSummary(
  changes: readonly FileChange[],
  untracked: readonly string[],
): string {
  if (changes.length === 0 && untracked.length === 0) return 'No workspace changes.'
  const added = changes.reduce((total, change) => total + change.added, 0)
  const removed = changes.reduce((total, change) => total + change.removed, 0)
  const lines = [
    `Workspace changes · ${changes.length} tracked · ${untracked.length} untracked · +${added} −${removed}`,
  ]
  if (changes.length > 0) {
    lines.push('', '| File | + | − |', '|---|---|---|')
    for (const change of changes.slice(0, DIFF_MAX_ROWS)) {
      lines.push(`| \`${change.path}\` | ${change.binary ? '—' : change.added} | ${change.binary ? '—' : change.removed} |`)
    }
    if (changes.length > DIFF_MAX_ROWS) lines.push('', `…and ${changes.length - DIFF_MAX_ROWS} more tracked files.`)
  }
  if (untracked.length > 0) {
    lines.push('', '**Untracked**')
    for (const path of untracked.slice(0, DIFF_MAX_ROWS)) lines.push(`- \`${path}\``)
    if (untracked.length > DIFF_MAX_ROWS) lines.push(`- …and ${untracked.length - DIFF_MAX_ROWS} more.`)
  }
  return lines.join('\n')
}

function gitRunner(cwd: string): GitRunner {
  return (args) => new Promise((resolvePromise, reject) => {
    execFile('git', [...args], { cwd, timeout: 5_000, maxBuffer: 4 * 1024 * 1024 }, (error, stdout) => {
      if (error !== null) reject(error)
      else resolvePromise(stdout)
    })
  })
}

async function reviewTurn(ctx: Context, invocation: Pick<CommandInvocation, 'agent' | 'signal'>, turn?: number, initial?: number): Promise<CommandResult> {
  const tui = ctx.get('tui')
  if (tui?.interactive !== true || invocation.signal.aborted) return { kind: 'success' }
  const events = invocation.agent.session.snapshotEvents()
  const event = events.findLast((event): event is Extract<import('@deepseek-ai/dsh-session').SessionEvent, { type: 'workspace/changes' }> => event.type === 'workspace/changes'
    && (turn === undefined || event.data.turn === turn))
  const service = ctx.get('workspaceChanges')
  let summary = event === undefined ? undefined : service?.summary(invocation.agent.id, event.seq)
  if (summary === undefined && event !== undefined) {
    for (let index = events.length - 1; index >= 0; index -= 1) {
      const record = pluginRecordOf(events[index]!)
      if (record?.type === 'plugin:omdsh/workspace-changes'
        && typeof record.data === 'object'
        && record.data !== null
        && (record.data as { turn?: unknown }).turn === event.data.turn
        && typeof (record.data as { summary?: unknown }).summary === 'object'
        && (record.data as { summary?: unknown }).summary !== null) {
        summary = (record.data as { summary: WorkspaceChangesSummary }).summary
        break
      }
    }
  }
  if (event === undefined || summary === undefined) return { kind: 'error', text: 'This turn has no retained file comparison. Use /diff to review the current workspace.' }
  await reviewFiles(tui, `Turn ${summary.turn} changes`, summary.cwd,
    summary.files.map(file => ({ path: file.path, label: file.display, description: `+${file.added} −${file.deleted}` })), async (index, signal) => {
      const diff = await service?.diff(invocation.agent.id, event.seq, index, signal)
      if (diff === undefined) {
        return 'This turn comparison is no longer retained. Press V to view the current workspace file; it may differ from this turn.'
      }
      if (diff.kind !== 'text') return diff.kind === 'binary' ? 'Binary file; open the original to inspect it.' : 'File exceeds the turn comparison limit.'
      return { text: diff.hunks.map(hunk => `@@ -${hunk.oldStart},${hunk.oldLines} +${hunk.newStart},${hunk.newLines} @@\n${hunk.lines.join('\n')}`).join('\n'), diff: true,
        ...(diff.coarse ? { status: 'Comparison time limit reached; complete replacement shown.' } : {}) }
    }, invocation.signal, initial)
  return { kind: 'success' }
}

async function showDiff(ctx: Context, invocation: CommandInvocation): Promise<CommandResult> {
  const target = invocation.rawInput.trim()
  const scopeArg = parseDiffScope(target)
  const cwd = currentWorkingDirectory(ctx, invocation.agent.session)
  const git = gitRunner(cwd)
  try {
    const tui = ctx.get('tui')
    if (tui?.interactive === true) {
      const turn = /^turn(?:\s+(\d+))?$/u.exec(target)
      if (turn !== null) {
        return await reviewTurn(ctx, invocation, turn[1] === undefined ? undefined : Number(turn[1]))
      }
      const explicitFile = target !== '' && scopeArg === undefined
      // Git's changed-file lists use repository paths, even when the session
      // starts in a subdirectory. Keep diffs and host-file actions on that base.
      // Explicit user paths retain their session-cwd semantics.
      const root = explicitFile
        ? cwd
        : (await gitOutput(cwd, ['rev-parse', '--show-toplevel'], invocation.signal)).replace(/\r?\n$/u, '')
      if (explicitFile) {
        const files: ReviewFile[] = [{ path: target, label: target }]
        await reviewFiles(tui, 'Workspace changes · HEAD → working tree', root, files, async (index, signal) => {
          return await readScopedPatch(root, 'uncommitted', files[index]!, signal, undefined, true)
        }, invocation.signal, 0)
        return { kind: 'success' }
      }
      let scope: DiffScope = scopeArg ?? 'uncommitted'
      let branchBase: BranchBase | undefined
      let loaded = await scopedChangedFiles(root, scope, invocation.signal)
      branchBase = loaded.branchBase
      if (loaded.files.length === 0) {
        return { kind: 'success', text: scope === 'uncommitted' ? 'No workspace changes.' : `No ${scope} changes.` }
      }
      let initial: number | undefined
      while (!invocation.signal.aborted) {
        let pendingModal: { kind: 'scope' } | { kind: 'restore'; file: ReviewFile; untracked: boolean } | undefined
        const currentFilesRef = { files: loaded.files, flags: loaded.flags }
        const refreshCurrent = async (keepPath?: string) => {
          loaded = await scopedChangedFiles(root, scope, invocation.signal, branchBase)
          branchBase = loaded.branchBase
          currentFilesRef.files = loaded.files
          currentFilesRef.flags = loaded.flags
          const nextIndex = keepPath === undefined ? 0 : loaded.files.findIndex(item => item.path === keepPath)
          return nextIndex >= 0 ? nextIndex : Math.max(0, Math.min(0, loaded.files.length - 1))
        }
        await reviewFiles(
          tui,
          scopeTitle(scope, branchBase),
          root,
          currentFilesRef.files,
          async (index, signal) => {
            const file = currentFilesRef.files[index]
            if (file === undefined) return 'No file selected.'
            return await readScopedPatch(root, scope, file, signal, branchBase, false)
          },
          invocation.signal,
          initial,
          true,
          {
            customActions: (index): readonly TuiFileReviewCustomAction[] => {
              const actions: TuiFileReviewCustomAction[] = [{ id: 'scope', key: 'c', label: 'Switch diff scope' }]
              const file = index >= 0 ? currentFilesRef.files[index] : undefined
              const flag = file === undefined ? undefined : currentFilesRef.flags.get(file.path)
              if (file !== undefined && flag !== undefined) {
                if (flag.unstaged || flag.untracked) actions.push({ id: 'stage', key: 's', label: 'Stage file' })
                if (flag.staged) actions.push({ id: 'unstage', key: 'u', label: 'Unstage file' })
                if (flag.unstaged) actions.push({ id: 'restore', key: 'x', label: 'Restore file' })
                else if (flag.untracked) actions.push({ id: 'restore', key: 'x', label: 'Delete untracked file' })
              }
              const hasAnyUnstaged = [...currentFilesRef.flags.values()].some(item => item.unstaged || item.untracked)
              const hasAnyStaged = [...currentFilesRef.flags.values()].some(item => item.staged)
              if (hasAnyUnstaged) actions.push({ id: 'stage-all', key: 'shift+s', label: 'Stage all changes' })
              if (hasAnyStaged) actions.push({ id: 'unstage-all', key: 'shift+u', label: 'Unstage all changes' })
              return actions
            },
            onCustomAction: async (id, index) => {
              if (id === 'scope') {
                pendingModal = { kind: 'scope' }
                return { close: true }
              }
              const file = index >= 0 ? currentFilesRef.files[index] : undefined
              if (id === 'restore' && file !== undefined) {
                const flag = currentFilesRef.flags.get(file.path)
                pendingModal = { kind: 'restore', file, untracked: flag?.untracked === true }
                return { close: true }
              }
              if (id === 'stage' && file !== undefined) {
                await gitStageFile(root, file, invocation.signal)
                const selected = await refreshCurrent(file.path)
                return { files: loaded.files, selected, reload: true, notice: `Staged ${file.path}.` }
              }
              if (id === 'unstage' && file !== undefined) {
                await gitUnstageFile(root, file, invocation.signal)
                const selected = await refreshCurrent(file.path)
                return { files: loaded.files, selected, reload: true, notice: `Unstaged ${file.path}.` }
              }
              if (id === 'stage-all') {
                await gitStageAll(root, invocation.signal)
                const selected = await refreshCurrent(file?.path)
                return { files: loaded.files, selected, reload: true, notice: 'Staged all workspace changes.' }
              }
              if (id === 'unstage-all') {
                await gitUnstageAll(root, invocation.signal)
                const selected = await refreshCurrent(file?.path)
                return { files: loaded.files, selected, reload: true, notice: 'Unstaged all staged changes.' }
              }
              return undefined
            },
          },
        )
        if (pendingModal === undefined || invocation.signal.aborted) break
        if (pendingModal.kind === 'scope') {
          const picked = await tui.prompt(choosePrompt({
            localize: ['title', 'question', 'options'],
            title: 'Diff scope',
            question: 'Choose which changes to compare',
            initialValue: scope,
            options: [
              { label: 'Uncommitted', value: 'uncommitted', description: 'HEAD → working tree (staged, unstaged, and untracked)' },
              { label: 'Branch changes', value: 'branch', description: 'Merge-base against upstream/default branch → working tree' },
              { label: 'Unstaged', value: 'unstaged', description: 'Index → working tree (plus untracked files)' },
              { label: 'Staged', value: 'staged', description: 'HEAD → index (staged changes only)' },
            ],
            signal: invocation.signal,
          }))
          if (picked !== null && !invocation.signal.aborted) {
            const nextScope = parseDiffScope(picked)
            if (nextScope !== undefined) {
              try {
                const nextLoaded = await scopedChangedFiles(root, nextScope, invocation.signal)
                scope = nextScope
                branchBase = nextLoaded.branchBase
                loaded = nextLoaded
                initial = undefined
              } catch (error) {
                tui.notice(error instanceof Error ? error.message : String(error), { level: 'error' })
              }
            }
          }
          continue
        }
        if (pendingModal.kind === 'restore') {
          const { file, untracked } = pendingModal
          const ok = await confirmPrompt(request => tui.prompt({ ...request, signal: invocation.signal }), {
            localize: ['title', 'options'],
            title: untracked ? 'Delete untracked file' : 'Restore file',
            question: untracked
              ? `Permanently delete untracked file “${file.path}”?`
              : `Discard unstaged changes in “${file.path}”?`,
            detail: 'This operation cannot be undone.',
            acceptLabel: untracked ? 'Delete file' : 'Restore file',
            cancelLabel: 'Cancel',
            signal: invocation.signal,
          })
          if (ok && !invocation.signal.aborted) {
            if (untracked) await rm(resolve(root, file.path), { force: true })
            else await gitOutput(root, ['checkout', '--', file.path], invocation.signal)
            tui.notice(untracked ? `Deleted ${file.path}.` : `Restored ${file.path}.`)
            loaded = await scopedChangedFiles(root, scope, invocation.signal, branchBase)
            branchBase = loaded.branchBase
            if (loaded.files.length === 0) break
            initial = undefined
          }
          continue
        }
      }
      return { kind: 'success' }
    }
    if (scopeArg !== undefined) {
      const root = (await gitOutput(cwd, ['rev-parse', '--show-toplevel'], invocation.signal)).replace(/\r?\n$/u, '')
      if (scopeArg === 'staged') {
        const numstat = await git(['diff', '--cached', '--numstat'])
        return { kind: 'success', text: formatChangeSummary(parseNumstat(numstat), []) }
      }
      if (scopeArg === 'unstaged') {
        const [numstat, status] = await Promise.all([git(['diff', '--numstat']), git(['status', '--porcelain'])])
        return { kind: 'success', text: formatChangeSummary(parseNumstat(numstat), untrackedFromStatus(status)) }
      }
      if (scopeArg === 'branch') {
        const base = await resolveBranchBase(root, invocation.signal)
        if (base === undefined) return { kind: 'error', text: 'Could not find an upstream or default base branch (main/master) for branch comparison.' }
        const [numstat, status] = await Promise.all([git(['diff', base.mergeBase, '--numstat']), git(['status', '--porcelain'])])
        return { kind: 'success', text: formatChangeSummary(parseNumstat(numstat), untrackedFromStatus(status)) }
      }
      // uncommitted
      let numstat: string
      try { numstat = await git(['diff', 'HEAD', '--numstat']) }
      catch { numstat = await git(['diff', '--cached', '--numstat']) }
      const status = await git(['status', '--porcelain'])
      return { kind: 'success', text: formatChangeSummary(parseNumstat(numstat), untrackedFromStatus(status)) }
    }
    if (target !== '') {
      const patch = await git(['diff', '--', target])
      if (patch.trim() === '') return { kind: 'success', text: `No unstaged changes in ${target}.` }
      return { kind: 'success', text: `Diff · ${target}\n\n\`\`\`diff\n${patch.trimEnd()}\n\`\`\`` }
    }
    const [numstat, status] = await Promise.all([
      git(['diff', '--numstat']),
      git(['status', '--porcelain']),
    ])
    return {
      kind: 'success',
      text: formatChangeSummary(parseNumstat(numstat), untrackedFromStatus(status)),
    }
  } catch (error: unknown) {
    return { kind: 'error', text: 'git diff failed: ' + (error instanceof Error ? error.message : String(error)) }
  }
}

export function apply(ctx: Context): void {
  const closing = new AbortController()
  ctx.effect(() => () => { closing.abort() })
  ctx.inject(['tui', 'agents'], ctx => {
    ctx.effect(() => {
      const lifetime = new AbortController()
      const off = ctx.tui.setWorkspaceReviewHandler?.(async request => {
        const signal = AbortSignal.any([request.signal, lifetime.signal])
        signal.throwIfAborted()
        const agent = ctx.agents.get(SessionId(request.sessionId))
        if (agent === undefined) throw new Error('This session is no longer available.')
        const result = await reviewTurn(ctx, { agent, signal }, request.turn, request.file)
        if (result.kind === 'error') throw new Error(result.text)
      })
      return () => { lifetime.abort(); off?.() }
    })
  })
  registerCommands(ctx, [{
    name: 'diff',
    description: 'Review workspace changes by scope, stage/restore files, or inspect one file or turn',
    input: { hint: '[branch|uncommitted|unstaged|staged|path|turn [number]]' },
    handler: invocation => showDiff(ctx, { ...invocation, signal: AbortSignal.any([invocation.signal, closing.signal]) }),
  }], 'omdsh workspace commands')
}
