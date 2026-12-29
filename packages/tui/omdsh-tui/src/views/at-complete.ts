/**
 * Unified `@` completion: project files, other sessions, and installed plugins.
 * Quoted `@"…` tokens stay file-only, matching the Harness web menu.
 */
import { activeAtToken, formatFileMention } from '@deepseek-ai/dsh-file-reference/grammar'
import type { FileReferenceCandidate } from '@deepseek-ai/dsh-file-reference/types'
import { formatPluginMention, isPluginPackageName } from '@deepseek-ai/dsh-plugin-manager/grammar'
import { SessionId } from '@deepseek-ai/dsh-session'
import { formatSessionReferenceMention } from '@deepseek-ai/dsh-session-reference'
import type { AutocompleteItem, SlashCommand } from './autocomplete.ts'
import {
  editorLineAt,
  searchPathSuggestions,
  type DirReader,
  type PathSearcher,
} from './path-complete.ts'

/** One session the `@` menu can insert as a canonical mention. */
export interface SessionMentionCandidate {
  sessionId: string
  label: string
  /** Presentation title preferred over {@link label}, e.g. a subagent's durable creation label. */
  displayTitle?: string
  cwd?: string
}

/** List other sessions for the live `@` token. */
export type SessionSearcher = (
  query: string,
  signal?: AbortSignal,
) => Promise<readonly SessionMentionCandidate[]>

/** List workspace files for the live `@` token through `ctx.fileReferences`. */
export type FileSearcher = (
  query: string,
  signal?: AbortSignal,
) => Promise<readonly FileReferenceCandidate[]>

/** One installed plugin or bundle the `@` menu can insert as a canonical mention. */
export interface PluginMentionCandidate {
  packageName: string
  label?: string
  description?: string
}

/** List installed plugins for the live `@` token. */
export type PluginSearcher = (
  query: string,
  signal?: AbortSignal,
) => Promise<readonly PluginMentionCandidate[]>

const WORKSPACE_HEADING: AutocompleteItem = { value: '', label: 'Workspace context', kind: 'heading' }
const FILE_HEADING: AutocompleteItem = { value: '', label: 'Files & folders', kind: 'heading' }
const SESSION_HEADING: AutocompleteItem = { value: '', label: 'Session conversations', kind: 'heading' }
const PLUGIN_HEADING: AutocompleteItem = { value: '', label: 'Plugins', kind: 'heading' }

/** Git status file lists used to expand `@diff`, `@staged`, and `@git` mentions. */
export interface AtGitContext {
  readonly changedFiles?: readonly string[]
  readonly stagedFiles?: readonly string[]
}

const AT_SHORTCUT_KEYWORDS = ['diff', 'changes', 'staged', 'git', 'status'] as const

/** True when an unquoted `@query` can match a workspace context shortcut. */
export function matchesAtShortcutQuery(query: string, quoted = false): boolean {
  if (filesOnlyAtQuery(query, quoted)) return false
  const normalized = query.trim().toLowerCase()
  if (normalized === '') return false
  return AT_SHORTCUT_KEYWORDS.some(keyword => keyword.startsWith(normalized))
}

function formatMentionBundle(paths: readonly string[]): string | undefined {
  const mentions = paths
    .slice(0, 12)
    .map(path => formatFileMention({ path, kind: 'file' }, false))
    .filter((value): value is string => value !== undefined)
  return mentions.length > 0 ? mentions.join(' ') : undefined
}

function gitContextItems(query: string, quoted: boolean, gitContext?: AtGitContext): AutocompleteItem[] {
  if (gitContext === undefined || !matchesAtShortcutQuery(query, quoted)) return []
  const normalized = query.trim().toLowerCase()
  const changed = gitContext.changedFiles ?? []
  const staged = gitContext.stagedFiles ?? []
  const changedBundle = formatMentionBundle(changed)
  const stagedBundle = formatMentionBundle(staged)
  const items: AutocompleteItem[] = []
  if ('diff'.startsWith(normalized) || 'changes'.startsWith(normalized)) {
    items.push({
      value: changedBundle ?? '`git diff HEAD`',
      label: '@diff',
      description: changed.length > 0
        ? `Mention ${changed.length} changed workspace file${changed.length === 1 ? '' : 's'}`
        : 'Reference working tree git diff',
      kind: 'path',
    })
  }
  if ('staged'.startsWith(normalized)) {
    items.push({
      value: stagedBundle ?? '`git diff --staged`',
      label: '@staged',
      description: staged.length > 0
        ? `Mention ${staged.length} staged file${staged.length === 1 ? '' : 's'}`
        : 'Reference staged git diff',
      kind: 'path',
    })
  }
  if ('git'.startsWith(normalized) || 'status'.startsWith(normalized)) {
    items.push({
      value: changedBundle ?? '`git status --short`',
      label: '@git',
      description: changed.length > 0
        ? `Mention ${changed.length} modified/untracked file${changed.length === 1 ? '' : 's'}`
        : 'Reference git workspace status',
      kind: 'path',
    })
  }
  return items
}

/** Quoted `@"` / `@'` tokens, or path fragments, stay file-only. */
export function filesOnlyAtQuery(raw: string, quoted = false): boolean {
  return quoted || raw.startsWith('"') || raw.startsWith("'") || raw.includes('/')
}

function basename(pathValue: string): string {
  const slash = pathValue.replaceAll('\\', '/').lastIndexOf('/')
  return slash < 0 ? pathValue : pathValue.slice(slash + 1)
}

function fileMentionItems(
  candidates: readonly FileReferenceCandidate[],
  quoted: boolean,
): AutocompleteItem[] {
  return candidates.flatMap((candidate) => {
    const value = formatFileMention(candidate, quoted)
    if (value === undefined) return []
    const name = basename(candidate.path)
    const directory = candidate.kind === 'directory'
    return [{
      value,
      label: name + (directory ? '/' : ''),
      ...(candidate.path === name ? {} : { description: candidate.path }),
      kind: 'path' as const,
    }]
  })
}

function sessionItems(candidates: readonly SessionMentionCandidate[]): AutocompleteItem[] {
  return candidates.map((candidate) => ({
    value: formatSessionReferenceMention({
      sessionId: SessionId(candidate.sessionId),
      label: candidate.displayTitle ?? candidate.label,
    }),
    label: candidate.displayTitle ?? candidate.label,
    ...(candidate.cwd === undefined ? {} : { description: candidate.cwd }),
    kind: 'session',
  }))
}

function pluginItems(candidates: readonly PluginMentionCandidate[]): AutocompleteItem[] {
  return candidates.flatMap((candidate) => {
    if (!isPluginPackageName(candidate.packageName)) return []
    const label = candidate.label && candidate.label.trim() !== '' ? candidate.label : candidate.packageName
    const description = candidate.description && candidate.description.trim() !== ''
      ? candidate.description
      : label === candidate.packageName ? undefined : candidate.packageName
    return [{
      value: formatPluginMention({
        packageName: candidate.packageName,
        ...(label === candidate.packageName ? {} : { label }),
      }),
      label,
      ...(description === undefined ? {} : { description }),
      kind: 'plugin' as const,
    }]
  })
}

function mergeAtItems(
  shortcuts: readonly AutocompleteItem[],
  files: readonly AutocompleteItem[],
  sessions: readonly AutocompleteItem[],
  plugins: readonly AutocompleteItem[],
): AutocompleteItem[] {
  const items: AutocompleteItem[] = []
  if (shortcuts.length > 0) items.push(WORKSPACE_HEADING, ...shortcuts)
  if (files.length > 0) items.push(FILE_HEADING, ...files)
  if (sessions.length > 0) items.push(SESSION_HEADING, ...sessions)
  if (plugins.length > 0) items.push(PLUGIN_HEADING, ...plugins)
  return items
}

function isAbortError(error: unknown): boolean {
  return (error as { name?: unknown }).name === 'AbortError'
}

/** `@` suggestions: files, sessions, and installed plugins with non-selectable headings. */
export async function searchAtSuggestions(
  text: string,
  cursor: number,
  opts: {
    cwd: string
    projectRoot: string
    home: string
    listDir: DirReader
    searchFiles: PathSearcher
    searchFileMentions?: FileSearcher
    searchSessions?: SessionSearcher
    searchPlugins?: PluginSearcher
    gitContext?: AtGitContext | Promise<AtGitContext>
    signal?: AbortSignal
  },
  commands: readonly SlashCommand[] = [],
): Promise<{ items: AutocompleteItem[]; prefix: string } | null> {
  const { line, col } = editorLineAt(text, cursor)
  const at = activeAtToken(line, col)
  if (at === undefined) return searchPathSuggestions(text, cursor, opts, commands)
  let files: AutocompleteItem[] = []
  if (opts.searchFileMentions !== undefined) {
    try {
      files = fileMentionItems(await opts.searchFileMentions(at.query, opts.signal), at.quoted)
    } catch (error) {
      if (isAbortError(error)) return null
      files = []
    }
  } else {
    files = (await searchPathSuggestions(text, cursor, opts, commands))?.items ?? []
  }
  let sessions: AutocompleteItem[] = []
  if (opts.searchSessions !== undefined && !filesOnlyAtQuery(at.query, at.quoted)) {
    try {
      sessions = sessionItems(await opts.searchSessions(at.query, opts.signal))
    } catch (error) {
      if (isAbortError(error)) return null
      sessions = []
    }
  }
  let plugins: AutocompleteItem[] = []
  if (opts.searchPlugins !== undefined && !filesOnlyAtQuery(at.query, at.quoted)) {
    try {
      plugins = pluginItems(await opts.searchPlugins(at.query, opts.signal))
    } catch (error) {
      if (isAbortError(error)) return null
      plugins = []
    }
  }
  const shortcuts = gitContextItems(at.query, at.quoted, await opts.gitContext)
  const items = mergeAtItems(shortcuts, files, sessions, plugins)
  if (items.length === 0) return null
  return { items, prefix: at.prefix }
}

/** First selectable autocomplete index at or after `from`, wrapping once. */
export function nextSelectableAutocompleteIndex(
  items: readonly AutocompleteItem[],
  from: number,
  dir: -1 | 1 = 1,
): number {
  if (items.length === 0) return 0
  const start = ((from % items.length) + items.length) % items.length
  for (let step = 0; step < items.length; step += 1) {
    const index = (start + step * dir + items.length * 2) % items.length
    if (items[index]?.kind !== 'heading') return index
  }
  return start
}
