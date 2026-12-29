import { uiText, type UiLanguage } from '../locale/index.ts'
import type { TuiArgumentOption, TuiCommand } from '../definition.ts'
/**
 * Slash-command autocomplete: OMP-style leading-`/` matching, ranking, and
 * completion apply. Pure — the provider owns popup selection and execution.
 * @module @agi-fans/dsh-tui
 */

import type { Theme } from '../chrome/theme.ts'
import { truncateToWidth } from '../chrome/width.ts'
import { rankSearchResults, subsequencePenalty } from '../input/fuzzy-search.ts'
import {
  listPrimaryColumnWidth,
  listVisibleRange,
  renderListCounter,
  renderListRow,
  renderListRowWithValue,
  type ListRow,
} from './list-view.ts'

/** One argument token a slash command can complete. */
export interface SlashArgument {
  value: string
  aliases?: readonly string[]
  description: string
}

/** One slash command the editor can complete and the TUI can run. */
export interface SlashCommand extends TuiCommand {
  aliases?: readonly string[]
  arguments?: readonly SlashArgument[]
  /** Free-form argument usage contributed by a runtime command plugin. */
  inputHint?: string
  /**
   * Live candidates for this command's argument.
   *
   * Static `arguments` describe a fixed vocabulary; this reports one that lives
   * in runtime state — the models on offer, the sessions that exist — so the
   * reader completes the line instead of opening a picker to choose from it.
   */
  complete?: (prefix: string) => readonly TuiArgumentOption[]
}

/** One ranked suggestion shown in the popup. */
export interface AutocompleteItem {
  value: string
  label: string
  description?: string
  skill?: TuiCommand['skill']
  /** Argument, path, session, and plugin rows paint without a leading `/`. */
  kind?: 'command' | 'argument' | 'path' | 'session' | 'plugin' | 'heading'
}

const HELP_ARGUMENTS: readonly SlashArgument[] = [
  { value: 'full', description: 'Include every keyboard shortcut' },
]

/** Built-in session-surface commands (no extra backend required). */
export const BUILTIN_SLASH_COMMANDS: readonly SlashCommand[] = [
  { name: 'help', aliases: ['h', '?'], description: 'Show commands and essential shortcuts', arguments: HELP_ARGUMENTS },
  { name: 'settings', aliases: ['set'], description: 'Open settings' },
  { name: 'copy', description: 'Copy the last reply, a code block, a command, or tool output' },
  { name: 'tools', description: 'Show tools visible to the agent' },
  { name: 'clear', description: 'Clear the transcript display' },
  { name: 'quit', aliases: ['q', 'exit'], description: 'Quit the application' },
]

// Task groups affect discovery only; command registration stays in Harness.
export const COMMAND_GROUPS: readonly { label: string; names: readonly string[] }[] = [
  { label: 'Session', names: ['new', 'resume', 'continue', 'retry', 'clear'] },
  { label: 'Model and access', names: ['model', 'plan', 'plans', 'permission', 'agent', 'env', 'worktree', 'login', 'logout'] },
  { label: 'Files and output', names: ['diff', 'pr', 'mr', 'attach', 'copy', 'export'] },
  { label: 'Tasks', names: ['queue', 'btw', 'side', 'questions', 'jobs', 'goal', 'team', 'compact', 'schedule'] },
  { label: 'Settings and integrations', names: ['settings', 'mcp', 'plugins'] },
  { label: 'Diagnostics', names: ['context', 'trajectory', 'tools', 'changelog'] },
  { label: 'Application', names: ['help', 'quit'] },
]
export const COMMON_COMMANDS = ['model', 'plan', 'permission', 'resume', 'diff', 'settings', 'new', 'help']

/** Visible popup rows (OMP editor default). */
export const AUTOCOMPLETE_MAX_VISIBLE = 5

/** Index of the `/` that opens a leading slash command, or null. */
export function findLeadingSlashCommandStart(text: string): number | null {
  const trimmed = text.trimStart()
  if (!trimmed.startsWith('/')) return null
  return text.length - trimmed.length
}

/**
 * Source range of a leading `/name` token, matching {@link parseSlashInput}.
 * Null for prose, multiline input, or an absolute-path lookalike (`/tmp/foo`).
 */
export function leadingSlashCommandNameRange(text: string): { start: number; end: number } | null {
  if (text.includes('\n')) return null
  const start = findLeadingSlashCommandStart(text)
  if (start === null) return null
  const token = text.slice(start)
  if (token.slice(1).includes('/')) return null
  const body = token.slice(1)
  const sep = body.search(/[\s:]/u)
  return { start, end: start + 1 + (sep === -1 ? body.length : sep) }
}

/** Subsequence match (`cr` hits `code-review`). */
export function fuzzyMatch(query: string, target: string): boolean {
  return subsequencePenalty(query, target) !== undefined
}

/**
 * Rank a fuzzy hit. Exact > starts-with > contains > tight subsequence.
 */
export function fuzzyScore(query: string, target: string): number {
  if (query.length === 0) return 1
  if (target === query) return 100
  if (target.startsWith(query)) return 80
  if (target.includes(query)) return 60
  const penalty = subsequencePenalty(query, target)
  return penalty === undefined ? 0 : Math.max(1, 40 - penalty)
}

/**
 * Score a typed prefix against a command name or alias. Prefix matches share
 * one flat rank so registry order is preserved (OMP `/set` vs `/settings`).
 */
export function scoreCommandTextMatch(lowerPrefix: string, lowerTarget: string): number {
  if (lowerPrefix.length === 0) return 1
  if (lowerPrefix === lowerTarget) return 1000
  if (lowerTarget.startsWith(lowerPrefix)) return 900
  return fuzzyScore(lowerPrefix, lowerTarget)
}

function namesOf(value: string, aliases?: readonly string[]): string[] {
  return [value, ...(aliases ?? [])]
}

interface NamedMatch {
  value: string
  aliases?: readonly string[]
  names?: readonly { label: string; lower: string }[]
  description: string
  skill?: TuiCommand['skill']
  searchFields?: readonly string[]
}

function buildNamedCompletions(
  entries: readonly NamedMatch[],
  lowerPrefix: string,
  kind: 'command' | 'argument',
): AutocompleteItem[] {
  if (kind === 'argument' && lowerPrefix.includes(' ')) return []
  return entries
    .flatMap((entry) => {
      let best: (AutocompleteItem & { score: number }) | undefined
      if (entry.names !== undefined) {
        for (const name of entry.names) {
          const score = scoreCommandTextMatch(lowerPrefix, name.lower)
          if (score === 0) continue
          if (best !== undefined && score <= best.score) continue
          const item: AutocompleteItem & { score: number } = {
            value: entry.value,
            label: name.label,
            kind,
            score,
          }
          if (entry.description !== '') item.description = entry.description
          best = item
        }
      } else {
        for (const name of namesOf(entry.value, entry.aliases)) {
          const score = scoreCommandTextMatch(lowerPrefix, name.toLowerCase())
          if (score === 0) continue
          if (best !== undefined && score <= best.score) continue
          const item: AutocompleteItem & { score: number } = {
            value: entry.value,
            label: name,
            kind,
            score,
          }
          if (entry.description !== '') item.description = entry.description
          best = item
        }
      }
      if (kind === 'command' && lowerPrefix.length >= 2 && best === undefined && rankSearchResults([entry], lowerPrefix, item => item.searchFields ?? [item.description]).length > 0) {
        best = { value: entry.value, label: entry.value, kind, score: 50, description: entry.description }
      }
      return best === undefined ? [] : [{ ...best, ...(entry.skill === undefined ? {} : { skill: entry.skill }) }]
    })
    .sort((a, b) => b.score - a.score)
    .map(({ score: _score, ...rest }) => rest)
}

/** Search terms aid discovery while command names remain the executable vocabulary. */
const COMMAND_KEYWORDS: Readonly<Record<string, readonly string[]>> = {
  model: ['model', 'provider', '模型', '供应商'],
  permission: ['access', 'permissions', '权限', '访问'],
  resume: ['session', 'history', '会话', '历史', '恢复'],
  new: ['session', '会话', '新建'],
  context: ['context', 'usage', '上下文', '用量'],
  diff: ['changes', 'files', '差异', '修改', '文件'],
  plan: ['planning', '计划', '规划'],
  plans: ['plan', 'history', '计划', '历史'],
  worktree: ['git', 'branch', '工作树', '分支'],
  env: ['environment', 'ssh', 'dirs', 'workspace', '环境', '目录'],
  login: ['account', 'credentials', '登录', '账户', '密钥'],
  settings: ['preferences', '设置', '配置'],
  plugins: ['extensions', '插件', '扩展'],
  queue: ['messages', '消息', '队列'],
  copy: ['clipboard', '复制', '剪贴板'],
  help: ['shortcuts', '帮助', '快捷键'],
}

interface PreparedSlashCommands {
  entries: readonly NamedMatch[]
  sorted: readonly NamedMatch[]
}

const preparedSlashCommandCache = new WeakMap<readonly SlashCommand[], Map<UiLanguage, PreparedSlashCommands>>()

function preparedSlashCommands(commands: readonly SlashCommand[], language: UiLanguage): PreparedSlashCommands {
  let byLanguage = preparedSlashCommandCache.get(commands)
  let prepared = byLanguage?.get(language)
  if (prepared !== undefined) return prepared
  // Stable wrapper objects allow fuzzy-search's WeakMap candidate index to hit across keystrokes.
  const entries: NamedMatch[] = commands.map((command) => {
    const description = uiText(language, command.description)
    const names = namesOf(command.name, command.aliases).map(label => ({ label, lower: label.toLowerCase() }))
    return {
      value: command.name,
      ...(command.aliases === undefined ? {} : { aliases: command.aliases }),
      names,
      description,
      searchFields: [description, command.description, ...(COMMAND_KEYWORDS[command.name] ?? [])],
      ...(command.skill === undefined ? {} : { skill: command.skill }),
    }
  })
  const rank = (name: string): number => {
    const i = COMMON_COMMANDS.indexOf(name)
    return i < 0 ? COMMON_COMMANDS.length : i
  }
  const sorted = [...entries].sort((a, b) => rank(a.value) - rank(b.value))
  prepared = { entries, sorted }
  if (byLanguage === undefined) {
    byLanguage = new Map()
    preparedSlashCommandCache.set(commands, byLanguage)
  }
  byLanguage.set(language, prepared)
  return prepared
}

/** Ranked command-name completions for a prefix (no leading slash). */
export function buildSlashCommandCompletions(
  commands: readonly SlashCommand[],
  lowerPrefix: string,
  language: UiLanguage = 'en',
): AutocompleteItem[] {
  const prepared = preparedSlashCommands(commands, language)
  return buildNamedCompletions(
    lowerPrefix === '' ? prepared.sorted : prepared.entries,
    lowerPrefix.trim().replace(/^\//u, ''),
    'command',
  )
}

/** Ranked argument completions for the token after `/name `. */
export function buildSlashArgumentCompletions(
  args: readonly SlashArgument[],
  lowerPrefix: string,
): AutocompleteItem[] {
  return buildNamedCompletions(args, lowerPrefix, 'argument')
}

export function argumentHint(command: SlashCommand): string {
  if (command.inputHint !== undefined && command.inputHint !== '') return ' ' + command.inputHint
  const args = command.arguments
  if (args === undefined || args.length === 0) return ''
  return ' [' + args.map((arg) => arg.value).join('|') + ']'
}

/** Dim ghost text after the caret for `/name ` argument state. */
export function slashInlineHint(
  text: string,
  cursor: number,
  commands: readonly SlashCommand[] = BUILTIN_SLASH_COMMANDS,
): string | null {
  if (cursor !== text.length || text.includes('\n')) return null
  const start = findLeadingSlashCommandStart(text)
  if (start === null) return null
  const token = text.slice(start)
  if (token.slice(1).includes('/')) return null
  const space = token.indexOf(' ')
  if (space === -1) return null
  const command = resolveSlashCommand(token.slice(1, space), commands)
  const args = command?.arguments
  if (args === undefined || args.length === 0) return null
  const prefix = token.slice(space + 1)
  if (prefix.includes(' ')) return null
  if (prefix === '') return args.map((arg) => arg.value).join('|')
  const lower = prefix.toLowerCase()
  for (const arg of args) {
    for (const name of [arg.value, ...(arg.aliases ?? [])]) {
      if (!name.toLowerCase().startsWith(lower)) continue
      const remaining = name.slice(prefix.length)
      return remaining === '' ? null : remaining
    }
  }
  return null
}

/** Suggestions for the live buffer, or null when the cursor is not in a command token. */
export function slashSuggestions(
  text: string,
  cursor: number,
  commands: readonly SlashCommand[] = BUILTIN_SLASH_COMMANDS,
  language: UiLanguage = 'en',
): { items: AutocompleteItem[]; prefix: string } | null {
  const before = text.slice(0, cursor)
  if (text.includes('\n')) return null
  const start = findLeadingSlashCommandStart(before)
  if (start === null) return null
  const token = before.slice(start)
  const space = token.indexOf(' ')
  if (token.slice(1, space === -1 ? undefined : space).includes('/')) return null
  if (space === -1) {
    const items = buildSlashCommandCompletions(commands, token.slice(1).toLowerCase(), language)
    if (items.length === 0) return null
    return { items, prefix: before }
  }
  const command = resolveSlashCommand(token.slice(1, space), commands)
  const prefix = token.slice(space + 1)
  const lower = prefix.toLowerCase()
  // A live vocabulary wins over a static one: the static list says what the
  // argument means, the live one says what it can be right now.
  if (command?.complete !== undefined) {
    const items: AutocompleteItem[] = []
    for (const option of command.complete(prefix)) {
      if (![option.value, option.label ?? '', option.description ?? ''].some(text => fuzzyMatch(lower, text.toLowerCase()))) continue
      items.push({
        value: option.value,
        label: option.label ?? option.value,
        ...(option.description === undefined ? {} : { description: option.description }),
        kind: 'argument',
      })
    }
    return items.length === 0 ? null : { items, prefix: before }
  }
  const args = command?.arguments
  if (args === undefined || args.length === 0) return null
  const items = buildSlashArgumentCompletions(args, lower)
  if (items.length === 0) return null
  return { items, prefix: before }
}

/** Replace the command name or complete argument query with the selected completion. */
export function applySlashCompletion(
  text: string,
  cursor: number,
  item: AutocompleteItem,
): { text: string; cursor: number } {
  const before = text.slice(0, cursor)
  const start = findLeadingSlashCommandStart(before)
  if (start === null) return { text, cursor }
  if (item.kind === 'argument') {
    const space = before.slice(start).indexOf(' ')
    if (space === -1) return { text, cursor }
    const argStart = start + space + 1
    const insert = item.value.endsWith(' ') ? item.value : item.value + ' '
    return { text: text.slice(0, argStart) + insert, cursor: argStart + insert.length }
  }
  const name = text.slice(start + 1)
  const separator = name.search(/[\s:]/u)
  const after = separator < 0 ? '' : name.slice(separator).replace(/^[\s:]+/u, '')
  const insert = `/${item.value} `
  return { text: text.slice(0, start) + insert + after, cursor: start + insert.length }
}

/** Parse a submitted line as `/name args`. Null when the line is not a slash command. */
export function parseSlashInput(text: string): { name: string; args: string } | null {
  if (text.includes('\n')) return null
  const trimmed = text.trim()
  if (!trimmed.startsWith('/')) return null
  const body = trimmed.slice(1)
  if (body === '') return { name: '', args: '' }
  const sep = body.search(/[\s:]/)
  if (sep === -1) return { name: body, args: '' }
  return { name: body.slice(0, sep), args: body.slice(sep + 1).trim() }
}

/** Resolve a typed name or alias to a catalog entry. */
export function resolveSlashCommand(
  name: string,
  commands: readonly SlashCommand[] = BUILTIN_SLASH_COMMANDS,
): SlashCommand | undefined {
  const lower = name.toLowerCase()
  return commands.find((command) => command.name === lower || (command.aliases ?? []).includes(lower))
}

function helpCell(value: string): string {
  return value.replace(/\s+/gu, ' ').trim()
}

function helpRows(commands: readonly SlashCommand[], language: UiLanguage): string[] {
  if (commands.length === 0) return []
  return commands.map((command) => {
    const names = [command.name, ...(command.aliases ?? [])]
      .map((name, index) => `\`${helpCell(`/${name}${index === 0 ? argumentHint(command) : ''}`)}\``)
      .join(', ')
    return `- ${names} — ${helpCell(uiText(language, command.description))}`
  })
}

/** Grouped Markdown command directory rendered by the command-output surface. */
export function formatHelpText(
  commands: readonly SlashCommand[] = BUILTIN_SLASH_COMMANDS,
  language: UiLanguage = 'en',
): string {
  const isSkill = (command: SlashCommand): boolean => command.skill !== undefined
  const skills = commands.filter(isSkill)
  const core = commands.filter(command => !isSkill(command))
  const lines = [`Commands · ${core.length} core${skills.length === 0 ? '' : ` · ${skills.length} skills`}`]
  const assigned = new Set(COMMAND_GROUPS.flatMap(group => group.names))
  const groups = [...COMMAND_GROUPS.map(group => ({ label: group.label, commands: core.filter(command => group.names.includes(command.name)) })),
    { label: 'Extensions', commands: core.filter(command => !assigned.has(command.name)) }]
  for (const group of groups) {
    if (group.commands.length > 0) lines.push('', `**${uiText(language, group.label)} · ${group.commands.length}**`, ...helpRows(group.commands, language))
  }
  if (skills.length > 0) {
    lines.push(
      '',
      `**${uiText(language, 'Skills')} · ${skills.length}**`,
      '',
      uiText(language, 'Type `/` and a skill name to find and invoke it. User only skills require an explicit request.'),
    )
  }
  return lines.join('\n')
}

/** Visible item-index window around `selected` (counter row is not included). */
export function autocompleteVisibleRange(
  count: number,
  selected: number,
): { start: number; end: number } {
  return listVisibleRange(count, selected, AUTOCOMPLETE_MAX_VISIBLE)
}

/**
 * Contiguous UTF-16 ranges inside `text` matched by `query` (exact case-insensitive
 * substring first, otherwise greedy subsequence). Returns `[]` when `query` is
 * empty, does not match, or lowercase mapping shifts UTF-16 offsets.
 */
export function matchHighlightRanges(query: string, text: string): Array<readonly [number, number]> {
  const lowerNeedle = query.trim().toLowerCase()
  if (lowerNeedle === '' || text === '') return []
  const lowerText = text.toLowerCase()
  if (lowerText.length !== text.length) return []
  const direct = lowerText.indexOf(lowerNeedle)
  if (direct >= 0) {
    const startCode = text.charCodeAt(direct)
    const end = direct + lowerNeedle.length
    const endCode = end < text.length ? text.charCodeAt(end) : 0
    if ((startCode < 0xdc00 || startCode > 0xdfff) && (endCode < 0xdc00 || endCode > 0xdfff)) {
      return [[direct, end]]
    }
  }
  const needleChars = Array.from(lowerNeedle)
  const ranges: Array<[number, number]> = []
  let needleIndex = 0
  for (let offset = 0; offset < text.length && needleIndex < needleChars.length;) {
    const cp = text.codePointAt(offset) ?? 0
    const ch = String.fromCodePoint(cp)
    if (ch.toLowerCase() === needleChars[needleIndex]) {
      const nextOffset = offset + ch.length
      const prev = ranges[ranges.length - 1]
      if (prev !== undefined && prev[1] === offset) prev[1] = nextOffset
      else ranges.push([offset, nextOffset])
      needleIndex += 1
    }
    offset += ch.length
  }
  return needleIndex === needleChars.length ? ranges : []
}

function paintHighlightedText(
  text: string,
  ranges: readonly (readonly [number, number])[],
  paintMatch: (chunk: string) => string,
  paintPlain?: (chunk: string) => string,
): string {
  if (ranges.length === 0) return paintPlain === undefined ? text : paintPlain(text)
  let out = ''
  let cursor = 0
  for (const [start, end] of ranges) {
    if (start > cursor) {
      const plain = text.slice(cursor, start)
      out += paintPlain === undefined ? plain : paintPlain(plain)
    }
    out += paintMatch(text.slice(start, end))
    cursor = end
  }
  if (cursor < text.length) {
    const tail = text.slice(cursor)
    out += paintPlain === undefined ? tail : paintPlain(tail)
  }
  return out
}

/**
 * Popup rows: cursor + name + description, windowed around the selection.
 *
 * Drawn through the shared list row so the cursor cell, the description gap and
 * the `(n/total)` footnote are the same ones every other list in the TUI uses.
 */
export function renderAutocomplete(
  items: readonly AutocompleteItem[],
  selected: number,
  theme: Theme,
  width: number,
  query?: string,
): string[] {
  if (items.length === 0 || width <= 0) return []
  const index = Math.max(0, Math.min(selected, items.length - 1))
  const { start, end } = autocompleteVisibleRange(items.length, index)
  const lines: string[] = []
  const atQuery = query?.trim().replaceAll('\\', '/') ?? ''
  const primaryWidth = listPrimaryColumnWidth(
    items.flatMap(item => item.kind === 'heading' ? [] : [{ label: autocompleteLabel(item) }]),
    width,
  )
  for (let at = start; at < end; at += 1) {
    const item = items[at]
    if (item === undefined) continue
    if (item.kind === 'heading') {
      lines.push(renderListRow({ label: theme.text(item.label), heading: true }, theme, width, { selected: false }))
      continue
    }
    const bare = item.kind === 'argument' || item.kind === 'path' || item.kind === 'session' || item.kind === 'plugin'
    const rawLabel = autocompleteLabel(item)
    const isAtItem = item.kind === 'path' || item.kind === 'session' || item.kind === 'plugin'
    const slash = atQuery.lastIndexOf('/')
    const labelNeedle = !isAtItem || atQuery === '' ? ''
      : item.kind === 'path' && slash >= 0 ? atQuery.slice(slash + 1) : atQuery
    const labelRanges = labelNeedle === '' ? [] : matchHighlightRanges(labelNeedle, rawLabel)
    const isSelected = at === index
    const label = labelRanges.length === 0
      ? rawLabel
      : paintHighlightedText(
        rawLabel,
        labelRanges,
        chunk => isSelected ? theme.underline(chunk) : theme.bold(theme.fg('accent', chunk)),
      )
    let description: string | undefined
    let dimDescription: boolean | undefined
    if (item.skill !== undefined) {
      description = theme.text(item.skill.userOnly ? 'User only' : 'Skill') + (item.description ? ' · ' + item.description : '')
    } else if (item.description !== undefined && item.description !== '') {
      if (bare && isAtItem && atQuery !== '') {
        const base = item.description.length - rawLabel.length
        const descRanges = item.kind === 'path' && slash < 0 && labelRanges.length > 0 && item.description.endsWith(rawLabel)
          ? labelRanges.map(([s, e]) => [s + base, e + base] as const)
          : matchHighlightRanges(atQuery, item.description)
        if (descRanges.length > 0) {
          description = paintHighlightedText(item.description, descRanges, chunk => theme.bold(chunk), chunk => theme.fg('muted', chunk))
          dimDescription = false
        } else {
          description = item.description
        }
      } else {
        description = bare ? item.description : theme.text(item.description)
      }
    }
    const row: ListRow = {
      label,
      ...(bare ? {} : { tone: 'accent' as const }),
      ...(description === undefined ? {} : { description }),
    }
    lines.push(renderListRowWithValue(row, theme, width, primaryWidth, {
      selected: isSelected,
      ...(dimDescription === undefined ? {} : { dimDescription }),
    }))
  }
  const pathMode = items.some(item => item.kind === 'path' || item.kind === 'session' || item.kind === 'plugin')
  if (pathMode) {
    const choices = items.filter(item => item.kind !== 'heading')
    const ordinal = choices.indexOf(items[index]!) + 1
    const position = ordinal > 0 && choices.length > 1 ? `${ordinal}/${choices.length} · ` : ''
    lines.push(theme.fg('dim', truncateToWidth(
      '  ' + position + theme.text('↑↓ select · Tab insert · Enter send · Esc close'),
      width,
    )))
  } else if (items.length > AUTOCOMPLETE_MAX_VISIBLE) {
    lines.push(renderListCounter(theme, index, items.length, width))
  }
  return lines
}

/** A completion's primary column: paths and arguments keep their bare text. */
function autocompleteLabel(item: AutocompleteItem): string {
  return item.kind === 'argument' || item.kind === 'path' || item.kind === 'session' || item.kind === 'plugin' ? item.label : '/' + item.label
}
