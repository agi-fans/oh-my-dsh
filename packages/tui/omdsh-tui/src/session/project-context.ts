/** Read-only Git workspace projection used by composer and workspace commands. */

import { execFile } from 'node:child_process'
import { promisify } from 'node:util'

export interface ProjectContext {
  /** Git worktree root, or the supplied cwd outside a repository. */
  root: string
  branch?: string
  modified: number
  untracked: number
  /** Compact composer label such as `main *3 ?2`. */
  gitLabel?: string
}

export type GitRunner = (cwd: string, args: readonly string[], signal?: AbortSignal) => Promise<string>

const execute = promisify(execFile)
const runGit: GitRunner = async (cwd, args, signal) => {
  const { stdout } = await execute('git', ['--no-optional-locks', '-C', cwd, ...args], {
    encoding: 'utf8', windowsHide: true, signal,
  })
  return stdout
}

const STATUS_ARGS = ['status', '--porcelain=v1', '--untracked-files=normal'] as const

async function attempt(runner: GitRunner, cwd: string, args: readonly string[], signal?: AbortSignal): Promise<string | undefined> {
  if (signal?.aborted) return undefined
  try {
    // Leading spaces are significant in the two-column porcelain status.
    const value = (await runner(cwd, args, signal)).replace(/[\r\n]+$/u, '')
    return value === '' ? undefined : value
  } catch {
    return undefined
  }
}

/** Resolve a cwd to its worktree root, branch, and compact dirty counters. */
export async function resolveProjectContext(cwd: string, signal?: AbortSignal, runner: GitRunner = runGit): Promise<ProjectContext> {
  const root = await attempt(runner, cwd, ['rev-parse', '--show-toplevel'], signal)
  if (root === undefined) return { root: cwd, modified: 0, untracked: 0 }

  const [branchName, status] = await Promise.all([
    attempt(runner, root, ['symbolic-ref', '--quiet', '--short', 'HEAD'], signal)
      .then(name => name ?? attempt(runner, root, ['rev-parse', '--short', 'HEAD'], signal)),
    attempt(runner, root, STATUS_ARGS, signal),
  ])
  const branch = branchName ?? 'detached'
  let modified = 0
  let untracked = 0
  for (const row of (status ?? '').split('\n')) {
    if (row === '') continue
    const code = row.slice(0, 2)
    if (code === '??') untracked += 1
    else if (code !== '!!') modified += 1
  }
  const gitLabel = branch
    + (modified > 0 ? ` *${modified}` : '')
    + (untracked > 0 ? ` ?${untracked}` : '')
  return { root, branch, modified, untracked, gitLabel }
}

/** Resolve workspace-relative changed and staged file paths from Git status. */
export async function resolveGitStatusFiles(cwd: string, signal?: AbortSignal, runner: GitRunner = runGit): Promise<{ changedFiles: string[]; stagedFiles: string[] }> {
  const root = await attempt(runner, cwd, ['rev-parse', '--show-toplevel'], signal)
  const raw = root === undefined ? undefined : await attempt(runner, root, STATUS_ARGS, signal)
  const changedFiles: string[] = []
  const stagedFiles: string[] = []
  if (raw === undefined || signal?.aborted) return { changedFiles, stagedFiles }
  for (const row of raw.split('\n')) {
    if (row.length < 4) continue
    const code = row.slice(0, 2)
    if (code === '!!') continue
    let file = row.slice(3).trim()
    const arrow = file.lastIndexOf(' -> ')
    if (arrow >= 0) file = file.slice(arrow + 4).trim()
    file = file.replace(/^"(.*)"$/u, '$1')
    if (file === '') continue
    changedFiles.push(file)
    const indexCode = code[0] ?? ' '
    if (indexCode !== ' ' && indexCode !== '?' && indexCode !== '!') {
      stagedFiles.push(file)
    }
  }
  return { changedFiles, stagedFiles }
}
