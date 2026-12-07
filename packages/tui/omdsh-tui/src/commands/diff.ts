/** Workspace change summary command registered through dsh-commands. */

import { execFile } from 'node:child_process'
import { resolve } from 'node:path'
import type { Context } from '@deepseek-ai/cordis'
import type { CommandInvocation, CommandResult } from '@deepseek-ai/dsh-commands'
import { registerCommands } from './registration.ts'
import { currentWorkingDirectory } from '../session/working-directory.ts'
import { SessionId } from '@deepseek-ai/dsh-session'
import { pluginRecordOf } from '@deepseek-ai/dsh-session-store'
import type { WorkspaceChangesSummary } from '@deepseek-ai/dsh-workspace-changes'
import { changedFiles, fileDocument, gitOutput, reviewFiles } from '../runtime/file-review.ts'

export const name = 'omdsh-command-diff'
export const inject = ['commands']

/** Maximum rows rendered before a summary is truncated. */
const DIFF_MAX_ROWS = 20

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
  const cwd = currentWorkingDirectory(ctx, invocation.agent.session)
  const git = gitRunner(cwd)
  try {
    const tui = ctx.get('tui')
    if (tui?.interactive === true) {
      const turn = /^turn(?:\s+(\d+))?$/u.exec(target)
      if (turn !== null) {
        return await reviewTurn(ctx, invocation, turn[1] === undefined ? undefined : Number(turn[1]))
      } else {
        // Git's changed-file lists use repository paths, even when the session
        // starts in a subdirectory. Keep diffs and host-file actions on that base.
        // Explicit user paths retain their session-cwd semantics.
        const root = target === ''
          ? (await gitOutput(cwd, ['rev-parse', '--show-toplevel'], invocation.signal)).replace(/\r?\n$/u, '')
          : cwd
        const files = target === '' ? await changedFiles(root, invocation.signal) : [{ path: target, label: target }]
        const paths = files.map(file => file.path)
        if (paths.length === 0) return { kind: 'success', text: 'No workspace changes.' }
        await reviewFiles(tui, 'Workspace changes · HEAD → working tree', root, files, async (index, signal) => {
          const path = paths[index] ?? ''
          let patch: string
          try { patch = await gitOutput(root, ['diff', 'HEAD', '--', path, ...(files[index]?.previousPath === undefined ? [] : [files[index]!.previousPath!])], signal) }
          catch { patch = (await gitOutput(root, ['diff', '--cached', '--', path], signal)) + (await gitOutput(root, ['diff', '--', path], signal)) }
          if (patch.trim() !== '') {
            const hunk = patch.search(/^@@ /mu)
            return { text: hunk < 0 ? patch : patch.slice(hunk), diff: true, status: 'HEAD → current workspace · staged and unstaged changes combined' }
          }
          const content = await fileDocument(resolve(root, path), signal)
          const untracked = files[index]?.status === '?' || (target !== '' && (await gitOutput(root, ['ls-files', '--others', '--exclude-standard', '-z', '--', path], signal)).length > 0)
          if (!untracked) return { text: '', status: 'No net changes from HEAD. Press V to view the current file.' }
          if (content.binary) return content.text
          const lines = content.text.replace(/\n$/u, '').split('\n')
          return { text: content.text === '' ? '' : `@@ -0,0 +1,${lines.length} @@\n${lines.map(line => '+' + line).join('\n')}`, diff: true,
            status: content.truncated ? 'New untracked file · comparison preview truncated; V opens the current file with Load more.' : 'New untracked file · all content added' }
        }, invocation.signal, target === '' ? undefined : 0)
      }
      return { kind: 'success' }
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
    description: 'Summarize the workspace changes, or show one file',
    input: { hint: '[path|turn [number]]' },
    handler: invocation => showDiff(ctx, { ...invocation, signal: AbortSignal.any([invocation.signal, closing.signal]) }),
  }], 'omdsh workspace commands')
}
