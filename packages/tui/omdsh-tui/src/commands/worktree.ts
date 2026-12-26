/** Human controls for Harness Git worktrees: create, enter, leave, restore, and inspect. */

import type { Context } from '@deepseek-ai/cordis'
import type { Agent } from '@deepseek-ai/dsh-agent'
import type { CommandInvocation, CommandResult } from '@deepseek-ai/dsh-commands'
import type { Session } from '@deepseek-ai/dsh-session'
import { askPrompt, choosePrompt, confirmPrompt } from '../prompt-intents.ts'
import { resolveUiLanguage, uiText } from '../locale/index.ts'
import { currentWorkingDirectory } from '../session/working-directory.ts'
import { registerCommands } from './registration.ts'

export const name = 'omdsh-command-worktree'
export const inject = ['commands', 'tui']

type TranslateFn = (source: string, values?: Record<string, string | number>) => string

export interface WorktreeBranchOption {
  readonly ref: string
  readonly name: string
  readonly remote?: string
}

export interface WorktreeBasesLike {
  readonly current?: WorktreeBranchOption | null
  readonly local?: readonly WorktreeBranchOption[]
  readonly remotes?: readonly { readonly name: string; readonly repository?: string; readonly branches: readonly WorktreeBranchOption[] }[]
}

export interface WorktreeStateLike {
  readonly request?: { readonly from: string | null; readonly name: string | null } | null
  readonly worktree?: {
    readonly path: string
    readonly branch: string
    readonly from?: string | null
    readonly baseCommit?: string
    readonly repositoryRoot: string
  } | null
  readonly missing?: {
    readonly path: string
    readonly branch: string
    readonly repositoryRoot: string
  } | null
}

export interface WorktreeServiceLike {
  sessionState?(session: Session): WorktreeStateLike | undefined
  inspectSource?(session: Session, signal: AbortSignal): Promise<{ readonly root: string; readonly branch?: string | null; readonly blocker?: string | null } | undefined>
  checkMissing?(session: Session, signal: AbortSignal): Promise<{ readonly path: string; readonly branch: string; readonly repositoryRoot: string } | null>
  baseBranches?(session: Session, query: string, signal: AbortSignal): Promise<WorktreeBasesLike>
  create(agent: Agent, request: { readonly name?: string; readonly from?: string; readonly fetch?: boolean }, signal?: AbortSignal): Promise<{ readonly path: string; readonly branch: string; readonly repositoryRoot: string }>
  enter(agent: Agent, request: { readonly name: string }, signal?: AbortSignal): Promise<{ readonly path: string; readonly branch?: string; readonly repositoryRoot: string }>
  exit(agent: Agent, signal?: AbortSignal): Promise<{ readonly path: string; readonly branch?: string; readonly repositoryRoot: string }>
  request?(session: Session, from: string | null, name: string | null, signal: AbortSignal): Promise<void>
  cancel?(session: Session): void
  restoreMissing?(agent: Agent, signal: AbortSignal): Promise<void>
  continueInProject?(agent: Agent, signal: AbortSignal): Promise<void>
}

function worktreesOf(ctx: Context): WorktreeServiceLike | undefined {
  return (ctx.get as (key: string) => unknown)('worktrees') as WorktreeServiceLike | undefined
}

function translator(ctx: Context): TranslateFn {
  const language = resolveUiLanguage(ctx.get('tui')?.prefs?.()?.uiLanguage)
  return (source, values) => uiText(language, source, values)
}

function failure(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

async function formatWorktreeStatus(
  ctx: Context,
  worktrees: WorktreeServiceLike,
  session: Session,
  signal: AbortSignal,
  t: TranslateFn,
): Promise<string> {
  const cwd = currentWorkingDirectory(ctx, session)
  const state = worktrees.sessionState?.(session)
  const missing = state?.missing ?? (await worktrees.checkMissing?.(session, signal).catch(() => null))
  const source = await worktrees.inspectSource?.(session, signal).catch(() => undefined)
  const lines = [
    '## ' + t('Git worktree'),
    '',
    `- **${t('Working directory')}:** \`${cwd}\``,
  ]
  if (missing !== null && missing !== undefined) {
    lines.push(`- **${t('Status')}:** ${t('Worktree directory missing on disk')} (\`${missing.path}\` · \`${missing.branch}\`)`)
    lines.push(`- **${t('Source repository')}:** \`${missing.repositoryRoot}\``)
  } else if (state?.worktree !== null && state?.worktree !== undefined) {
    lines.push(`- **${t('Status')}:** ${t('Active worktree')}`)
    lines.push(`- **${t('Branch')}:** \`${state.worktree.branch}\``)
    lines.push(`- **${t('Path')}:** \`${state.worktree.path}\``)
    if (state.worktree.from) lines.push(`- **${t('Base')}:** \`${state.worktree.from}\``)
    lines.push(`- **${t('Source repository')}:** \`${state.worktree.repositoryRoot}\``)
  } else if (state?.request !== null && state?.request !== undefined) {
    lines.push(`- **${t('Status')}:** ${t('Worktree requested (created on next turn)')}`)
    lines.push(`- **${t('Base')}:** \`${state.request.from ?? 'HEAD'}\``)
    if (state.request.name) lines.push(`- **${t('Branch')}:** \`${state.request.name}\``)
  } else if (source !== undefined) {
    lines.push(`- **${t('Status')}:** ${t('Source checkout')}`)
    if (source.branch) lines.push(`- **${t('Branch')}:** \`${source.branch}\``)
    lines.push(`- **${t('Source repository')}:** \`${source.root}\``)
    if (source.blocker) lines.push(`- **${t('Blocker')}:** ${source.blocker}`)
  } else {
    lines.push(`- **${t('Status')}:** ${t('Not in a Git repository or no active worktree')}`)
  }
  return lines.join('\n')
}

async function pickBaseBranch(
  ctx: Context,
  worktrees: WorktreeServiceLike,
  session: Session,
  signal: AbortSignal,
  t: TranslateFn,
): Promise<{ from?: string; fetch?: boolean } | null> {
  let bases: WorktreeBasesLike | undefined
  try {
    bases = await worktrees.baseBranches?.(session, '', signal)
  } catch {
    bases = undefined
  }
  const options: { label: string; value: string; description?: string }[] = [
    { label: t('Current HEAD'), value: '@head', description: bases?.current?.name ?? 'HEAD' },
  ]
  const seen = new Set<string>()
  for (const branch of bases?.local ?? []) {
    if (seen.has(branch.ref)) continue
    seen.add(branch.ref)
    options.push({ label: branch.name, value: `local:${branch.ref}`, description: t('Local branch') })
  }
  for (const remote of bases?.remotes ?? []) {
    for (const branch of remote.branches) {
      if (seen.has(branch.ref)) continue
      seen.add(branch.ref)
      options.push({
        label: `${remote.name}/${branch.name}`,
        value: `remote:${branch.ref}`,
        description: remote.repository ? `${remote.repository} · ${t('fetches before creation')}` : t('Remote branch · fetches before creation'),
      })
    }
  }
  options.push({ label: t('Enter ref…'), value: '@custom', description: t('Branch, tag, or commit') })
  options.push({ label: t('Back'), value: '@back' })
  const picked = await ctx.tui.prompt(choosePrompt({
    localize: ['actions'],
    title: t('Base branch'),
    question: t('Choose the starting branch or commit for the new worktree'),
    filterable: options.length > 6,
    initialValue: '@head',
    options,
    signal,
  }))
  if (picked === null || picked === '@back' || signal.aborted) return null
  if (picked === '@head') return {}
  if (picked === '@custom') {
    const custom = await ctx.tui.prompt(askPrompt({
      localize: ['actions'],
      title: t('Base ref'),
      question: t('Enter a local branch, tag, or commit'),
      signal,
    }))
    if (custom === null || custom.trim() === '' || signal.aborted) return null
    return { from: custom.trim() }
  }
  if (picked.startsWith('remote:')) return { from: picked.slice('remote:'.length), fetch: true }
  if (picked.startsWith('local:')) return { from: picked.slice('local:'.length) }
  return {}
}

export async function handleWorktreeCommand(ctx: Context, invocation: CommandInvocation): Promise<CommandResult> {
  const t = translator(ctx)
  const worktrees = worktreesOf(ctx)
  if (worktrees === undefined) {
    return { kind: 'error', text: t('Git worktree service is not mounted in this profile.') }
  }
  const { agent, signal } = invocation
  const raw = invocation.rawInput.trim()
  const tokens = raw === '' ? [] : raw.split(/\s+/u)
  const sub = (tokens[0] ?? '').toLowerCase()

  try {
    if (sub === 'status' || (sub === '' && ctx.tui.interactive !== true)) {
      return { kind: 'success', text: await formatWorktreeStatus(ctx, worktrees, agent.session, signal, t) }
    }
    if (agent.status === 'running') {
      return { kind: 'error', text: t('Finish or interrupt the active turn before changing Git worktrees.') }
    }
    if (sub === 'create') {
      const nameArg = tokens[1]
      const fromArg = tokens[2]
      const created = await worktrees.create(agent, {
        ...(nameArg === undefined ? {} : { name: nameArg }),
        ...(fromArg === undefined ? {} : { from: fromArg }),
      }, signal)
      return {
        kind: 'success',
        text: t('Created and entered worktree `{branch}` at `{path}`.', { branch: created.branch, path: created.path }),
      }
    }
    if (sub === 'enter') {
      const target = tokens[1]
      if (target === undefined || target === '') return { kind: 'error', text: t('Usage: /worktree enter <name>') }
      const entered = await worktrees.enter(agent, { name: target }, signal)
      return {
        kind: 'success',
        text: t('Entered worktree at `{path}`.', { path: entered.path }),
      }
    }
    if (sub === 'exit' || sub === 'leave' || sub === 'continue') {
      const missing = await worktrees.checkMissing?.(agent.session, signal).catch(() => null)
      if (missing !== null && missing !== undefined && typeof worktrees.continueInProject === 'function') {
        await worktrees.continueInProject(agent, signal)
        return { kind: 'success', text: t('Returned to the source project checkout (`{path}`).', { path: missing.repositoryRoot }) }
      }
      const left = await worktrees.exit(agent, signal)
      return { kind: 'success', text: t('Returned to the source project checkout (`{path}`).', { path: left.repositoryRoot }) }
    }
    if (sub === 'restore') {
      if (typeof worktrees.restoreMissing !== 'function') {
        return { kind: 'error', text: t('Worktree restoration is unavailable in this profile.') }
      }
      await worktrees.restoreMissing(agent, signal)
      return { kind: 'success', text: t('Restored the removed Git worktree.') }
    }
    if (sub === 'cancel') {
      if (typeof worktrees.cancel !== 'function') {
        return { kind: 'error', text: t('No pending worktree request to cancel.') }
      }
      worktrees.cancel(agent.session)
      return { kind: 'success', text: t('Cancelled the pending worktree request.') }
    }
    if (sub !== '') {
      return { kind: 'error', text: t('Usage: /worktree [status|create [branch [from]]|enter <name>|exit|restore|cancel]') }
    }

    let diagnostic = ''
    while (!signal.aborted) {
      const state = worktrees.sessionState?.(agent.session)
      const missing = state?.missing ?? (await worktrees.checkMissing?.(agent.session, signal).catch(() => null))
      const inWorktree = state?.worktree !== null && state?.worktree !== undefined
      const pendingRequest = state?.request !== null && state?.request !== undefined
      const statusSummary = await formatWorktreeStatus(ctx, worktrees, agent.session, signal, t)
      const options: { label: string; value: string; description?: string }[] = []
      if (missing !== null && missing !== undefined) {
        if (typeof worktrees.restoreMissing === 'function') {
          options.push({ label: t('Restore worktree'), value: 'restore', description: missing.path })
        }
        if (typeof worktrees.continueInProject === 'function') {
          options.push({ label: t('Continue in source project'), value: 'continue', description: missing.repositoryRoot })
        }
      } else if (inWorktree) {
        options.push({ label: t('Leave worktree'), value: 'exit', description: state.worktree!.repositoryRoot })
      } else {
        options.push({ label: t('Create & enter worktree'), value: 'create', description: t('Create an isolated Git branch and checkout now') })
        options.push({ label: t('Enter existing worktree…'), value: 'enter', description: t('Switch into a worktree already in .agents/worktrees') })
        if (pendingRequest && typeof worktrees.cancel === 'function') {
          options.push({ label: t('Cancel pending worktree request'), value: 'cancel', description: state.request!.name ?? state.request!.from ?? 'HEAD' })
        }
      }
      options.push({ label: t('Close'), value: '@close' })

      const action = await ctx.tui.prompt(choosePrompt({
        localize: ['actions'],
        title: t('Git worktree'),
        question: t('Manage an isolated Git worktree for this session'),
        detail: [statusSummary, diagnostic].filter(Boolean).join('\n\n'),
        options,
        signal,
      }))
      if (action === null || action === '@close' || signal.aborted) return { kind: 'success' }
      diagnostic = ''
      try {
        if (action === 'restore' && typeof worktrees.restoreMissing === 'function') {
          await worktrees.restoreMissing(agent, signal)
          ctx.tui.notice(t('Restored the removed Git worktree.'))
          return { kind: 'success' }
        }
        if (action === 'continue' && typeof worktrees.continueInProject === 'function') {
          await worktrees.continueInProject(agent, signal)
          ctx.tui.notice(t('Returned to the source project checkout (`{path}`).', { path: missing!.repositoryRoot }))
          return { kind: 'success' }
        }
        if (action === 'exit') {
          const ok = await confirmPrompt(request => ctx.tui.prompt(request), {
            localize: ['title', 'options', 'actions'],
            title: 'Leave worktree',
            question: t('Return this session to the source repository checkout?'),
            detail: state?.worktree?.repositoryRoot ?? '',
            acceptLabel: 'Leave worktree',
            cancelLabel: 'Stay',
            signal,
          })
          if (!ok || signal.aborted) continue
          const left = await worktrees.exit(agent, signal)
          ctx.tui.notice(t('Returned to the source project checkout (`{path}`).', { path: left.repositoryRoot }))
          return { kind: 'success' }
        }
        if (action === 'cancel' && typeof worktrees.cancel === 'function') {
          worktrees.cancel(agent.session)
          diagnostic = t('Cancelled the pending worktree request.')
          continue
        }
        if (action === 'enter') {
          const entered = await ctx.tui.prompt(askPrompt({
            localize: ['actions'],
            title: t('Enter worktree'),
            question: t('Enter the worktree name inside .agents/worktrees'),
            signal,
          }))
          if (entered === null || entered.trim() === '' || signal.aborted) continue
          const res = await worktrees.enter(agent, { name: entered.trim() }, signal)
          ctx.tui.notice(t('Entered worktree at `{path}`.', { path: res.path }))
          return { kind: 'success' }
        }
        if (action === 'create') {
          const base = await pickBaseBranch(ctx, worktrees, agent.session, signal, t)
          if (base === null || signal.aborted) continue
          const branchName = await ctx.tui.prompt(askPrompt({
            localize: ['actions'],
            title: t('New branch name'),
            question: t('Enter a new branch name (leave empty to auto-generate)'),
            signal,
          }))
          if (branchName === null || signal.aborted) continue
          const created = await worktrees.create(agent, {
            ...base,
            ...(branchName.trim() === '' ? {} : { name: branchName.trim() }),
          }, signal)
          ctx.tui.notice(t('Created and entered worktree `{branch}` at `{path}`.', { branch: created.branch, path: created.path }))
          return { kind: 'success' }
        }
      } catch (error) {
        if (signal.aborted) return { kind: 'success' }
        diagnostic = failure(error)
      }
    }
    return { kind: 'success' }
  } catch (error) {
    if (signal.aborted) return { kind: 'success' }
    return { kind: 'error', text: failure(error) }
  }
}

export function apply(ctx: Context): void {
  registerCommands(ctx, [
    {
      name: 'worktree',
      description: 'Create, enter, leave, restore, or inspect a Git worktree for this session',
      input: { hint: '[status|create [branch [from]]|enter <name>|exit|restore|cancel]' },
      handler: invocation => handleWorktreeCommand(ctx, invocation),
    },
  ], 'omdsh worktree command')
}
