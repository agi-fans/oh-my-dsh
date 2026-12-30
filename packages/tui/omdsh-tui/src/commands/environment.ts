/** Manage local workspace directories for the current session. */

import { homedir } from 'node:os'
import { resolve } from 'node:path'
import type { Context } from '@deepseek-ai/cordis'
import type { CommandInvocation, CommandResult } from '@deepseek-ai/dsh-commands'
import { askPrompt, choosePrompt, confirmPrompt } from '../prompt-intents.ts'
import { resolveUiLanguage, uiText } from '../locale/index.ts'
import { currentWorkingDirectory, sessionEnvironmentId, workspaceDirectories } from '../session/working-directory.ts'
import { registerCommands } from './registration.ts'

export const name = 'omdsh-command-env'
export const inject = ['commands', 'tui', 'omdshSession']

type TranslateFn = (source: string, values?: Record<string, string | number>) => string

function translator(ctx: Context): TranslateFn {
  const language = resolveUiLanguage(ctx.get('tui')?.prefs?.()?.uiLanguage)
  return (source, values) => uiText(language, source, values)
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

function expandLocalPath(cwd: string, raw: string): string {
  const trimmed = raw.trim().replace(/^["']|["']$/gu, '')
  const expanded = trimmed === '~'
    ? homedir()
    : trimmed.startsWith('~/')
      ? `${homedir()}/${trimmed.slice(2)}`
      : trimmed
  return resolve(cwd, expanded)
}

function formatWorkspaceDirsMarkdown(dirs: readonly string[], t: TranslateFn): string {
  if (dirs.length === 0) return t('No workspace directories recorded.')
  return [
    '## ' + t('Workspace directories'),
    '',
    ...dirs.map((dir, index) => index === 0 ? `- \`${dir}\` (${t('main')})` : `- \`${dir}\``),
  ].join('\n')
}

async function handleWorkspaceDirsCommand(
  ctx: Context,
  invocation: CommandInvocation,
  rest: string,
  t: TranslateFn,
): Promise<CommandResult> {
  const environments = ctx.get('workspaceRegistry')?.environments
  const envId = sessionEnvironmentId(ctx, invocation.agent.session)
  if (environments === undefined || envId === undefined) {
    return { kind: 'error', text: t('Workspace directory management is unavailable for this session.') }
  }
  const cwd = currentWorkingDirectory(ctx, invocation.agent.session)
  const readDirs = (): readonly string[] => workspaceDirectories(ctx, invocation.agent.session)
  const formatDirsMarkdown = (): string => formatWorkspaceDirsMarkdown(readDirs(), t)
  const addDirectory = async (input: string): Promise<string> => {
    const current = environments.get(envId)
    if (current === undefined) throw new Error(t('Workspace environment was not found.'))
    const target = expandLocalPath(cwd, input)
    const next = await environments.setResources(envId, [...current.resources, { kind: 'dir', path: target }])
    const added = next.resources.at(-1)?.path ?? target
    return t('Added workspace directory `{path}` ({count} total). Writable on the next model turn.', {
      path: added,
      count: next.resources.length,
    })
  }
  const removeDirectory = async (input: string): Promise<string> => {
    const current = environments.get(envId)
    if (current === undefined) throw new Error(t('Workspace environment was not found.'))
    const resolved = expandLocalPath(cwd, input)
    const index = current.resources.findIndex(resource => resource.path === input.trim() || resource.path === resolved)
    if (index < 0) throw new Error(t('Directory is not part of this workspace environment: {path}', { path: input.trim() }))
    if (index === 0) throw new Error(t('Cannot remove the main workspace directory.'))
    const removed = current.resources[index]!.path
    const next = await environments.setResources(envId, current.resources.filter((_, at) => at !== index))
    return t('Removed workspace directory `{path}` ({count} remaining).', {
      path: removed,
      count: next.resources.length,
    })
  }

  const trimmed = rest.trim()
  if (trimmed !== '') {
    const space = trimmed.search(/\s/u)
    const action = (space < 0 ? trimmed : trimmed.slice(0, space)).toLowerCase()
    const pathArg = space < 0 ? '' : trimmed.slice(space).trim()
    if (action === 'list' || action === 'status') return { kind: 'success', text: formatDirsMarkdown() }
    if (action === 'add' && pathArg !== '') {
      return { kind: 'success', text: await addDirectory(pathArg) }
    }
    if ((action === 'remove' || action === 'rm') && pathArg !== '') {
      return { kind: 'success', text: await removeDirectory(pathArg) }
    }
    return { kind: 'error', text: t('Usage: /env dirs [list|add <path>|remove <path>]') }
  }
  if (ctx.tui.interactive !== true) return { kind: 'success', text: formatDirsMarkdown() }

  let diagnostic = ''
  while (!invocation.signal.aborted) {
    const dirs = readDirs()
    const choice = await ctx.tui.prompt(choosePrompt({
      localize: ['actions'],
      title: t('Workspace directories'),
      question: t('Manage directories exposed and writable in this workspace'),
      detail: [
        t('Additional directories become writable in Workspace write mode and visible to the model on the next turn.'),
        diagnostic,
      ].filter(Boolean).join('\n'),
      options: [
        { label: t('Add directory…'), value: '@add', description: t('Add another local folder to this workspace environment') },
        ...dirs.map((dir, index) => ({
          label: index === 0 ? `${dir} (${t('main')})` : dir,
          value: `dir:${index}`,
          description: index === 0 ? t('Main workspace directory (cannot be removed)') : t('Select to remove from this workspace'),
          ...(index === 0 ? { disabled: true } : {}),
        })),
        { label: t('Back'), value: '@back' },
      ],
      signal: invocation.signal,
    }))
    if (choice === null || choice === '@back' || invocation.signal.aborted) return { kind: 'success' }
    diagnostic = ''
    if (choice === '@add') {
      const entered = await ctx.tui.prompt(askPrompt({
        localize: ['actions'],
        title: t('Add workspace directory'),
        question: t('Enter an absolute or relative local directory path'),
        initialInput: cwd,
        signal: invocation.signal,
      }))
      if (entered === null || entered.trim() === '' || invocation.signal.aborted) continue
      try {
        diagnostic = await addDirectory(entered)
      } catch (error) {
        diagnostic = errorMessage(error)
      }
      continue
    }
    if (choice.startsWith('dir:')) {
      const index = Number(choice.slice('dir:'.length))
      const target = dirs[index]
      if (target === undefined || index === 0) continue
      const confirmed = await confirmPrompt(request => ctx.tui.prompt(request), {
        localize: ['title', 'options', 'actions'],
        title: 'Remove workspace directory',
        question: target,
        detail: t('Remove this additional directory from the workspace environment? Files on disk are untouched.'),
        acceptLabel: 'Remove',
        cancelLabel: 'Keep',
        signal: invocation.signal,
      })
      if (!confirmed || invocation.signal.aborted) continue
      try {
        diagnostic = await removeDirectory(target)
      } catch (error) {
        diagnostic = errorMessage(error)
      }
    }
  }
  return { kind: 'success' }
}

export async function handleEnvCommand(ctx: Context, invocation: CommandInvocation): Promise<CommandResult> {
  const t = translator(ctx)
  const raw = invocation.rawInput.trim()
  const firstSpace = raw.search(/\s/u)
  const lead = (firstSpace < 0 ? raw : raw.slice(0, firstSpace)).toLowerCase()
  const leadRest = firstSpace < 0 ? '' : raw.slice(firstSpace).trim()
  try {
    if (lead === 'dirs') return await handleWorkspaceDirsCommand(ctx, invocation, leadRest, t)
    if (raw === '' || raw.toLowerCase() === 'status') {
      if (raw === '' && ctx.tui.interactive === true) {
        return await handleWorkspaceDirsCommand(ctx, invocation, '', t)
      }
      return {
        kind: 'success',
        text: formatWorkspaceDirsMarkdown(workspaceDirectories(ctx, invocation.agent.session), t),
      }
    }
    return { kind: 'error', text: t('Usage: /env [dirs [list|add <path>|remove <path>]|status]') }
  } catch (error) {
    if (invocation.signal.aborted) return { kind: 'success' }
    return { kind: 'error', text: errorMessage(error) }
  }
}

export function apply(ctx: Context): void {
  registerCommands(ctx, [
    {
      name: 'env',
      description: 'Manage local workspace directories and show environment status',
      input: { hint: '[dirs [list|add <path>|remove <path>]|status]' },
      handler: invocation => handleEnvCommand(ctx, invocation),
    },
  ], 'omdsh environment command')
}
