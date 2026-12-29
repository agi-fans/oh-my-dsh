import { describe, expect, it } from 'vitest'
import { resolveGitStatusFiles, resolveProjectContext, type GitRunner } from './project-context.ts'

describe('resolveProjectContext', () => {
  it('projects the worktree root, branch, modified files, and untracked files', async () => {
    const responses = new Map([
      ['rev-parse --show-toplevel', '/workspace/project\n'],
      ['symbolic-ref --quiet --short HEAD', 'main\n'],
      ['status --porcelain=v1 --untracked-files=normal', ' M src/a.ts\nA  src/b.ts\n?? notes.txt\n'],
    ])
    const runner: GitRunner = async (_cwd, args) => responses.get(args.join(' ')) ?? ''

    expect(await resolveProjectContext('/workspace/project/apps/app', undefined, runner)).toEqual({
      root: '/workspace/project',
      branch: 'main',
      modified: 2,
      untracked: 1,
      gitLabel: 'main *2 ?1',
    })
  })

  it('keeps the cwd and omits Git labels outside a repository', async () => {
    const runner: GitRunner = async () => { throw new Error('not a repository') }
    expect(await resolveProjectContext('/workspace/plain', undefined, runner)).toEqual({
      root: '/workspace/plain',
      modified: 0,
      untracked: 0,
    })
  })

  it('uses the short commit on a detached HEAD', async () => {
    const runner: GitRunner = async (_, args) => args[1] === '--show-toplevel' ? '/repo' : args[0] === 'rev-parse' ? 'abc123' : ''
    expect((await resolveProjectContext('/repo', undefined, runner)).gitLabel).toBe('abc123')
  })

  it('keeps unstaged, staged and renamed files distinct in shortcut suggestions', async () => {
    const runner: GitRunner = async (_, args) => args[0] === 'rev-parse' ? '/repo' : ' M unstaged.ts\nA  staged.ts\nR  old.ts -> new.ts\n?? notes.txt\n'
    expect(await resolveGitStatusFiles('/repo/app', undefined, runner)).toEqual({
      changedFiles: ['unstaged.ts', 'staged.ts', 'new.ts', 'notes.txt'],
      stagedFiles: ['staged.ts', 'new.ts'],
    })
  })

  it('does not launch follow-up commands after the directory or query is abandoned', async () => {
    for (const resolve of [resolveProjectContext, resolveGitStatusFiles]) {
      const controller = new AbortController()
      const calls: string[] = []
      await resolve('/repo', controller.signal, async (_, args, signal) => {
        expect(signal).toBe(controller.signal)
        calls.push(args.join(' '))
        controller.abort()
        return '/repo'
      })
      expect(calls).toEqual(['rev-parse --show-toplevel'])
    }
  })
})
