/**
 * Settings overlay: cycleable terminal, Agent, and status-line preferences.
 * Pure — the provider owns live application of the selected values.
 * @module @agi-fans/dsh-tui
 */

import { resolveUiLanguage, uiText } from '../locale/index.ts'
import { TERMINAL_TITLE_MODES, TERMINAL_STATE_MODES, type TerminalTitleMode, type TerminalStateMode } from '../runtime/terminal-state.ts'
import type { EditorChoice, EditorId } from '../input/editor-discovery.ts'
import type { KeyEvent } from '../input/keys.ts'
import { STARTUP_CHANGELOG_MODES, type StartupChangelogMode } from '../session/release-notes.ts'
import {
  STATUS_DENSITIES,
  STATUS_ITEM_IDS,
  isStatusItemId,
  isStatusMetaId,
  resolveStatusBarConfig,
  statusBarDocument,
  statusItemVisible,
  toggleStatusItem,
  type ResolvedStatusBarConfig,
  type StatusBarConfig,
  type StatusBarInput,
  type StatusDensity,
  type StatusItemId,
  type StatusPreset,
} from '../chrome/status-config.ts'
import { BOX, THEME_NAMES, type Theme, type ThemeColor, type ThemeName, isThemeName } from '../chrome/theme.ts'
import { padToWidth, truncateToWidth, visibleWidth, wrapTextStable } from '../chrome/width.ts'
import type { TuiAgentBehaviorSettings } from '../definition.ts'
import {
  MOTION_MODES,
  NOTIFICATION_MODES,
  resolveNotificationMode,
  type CollapseTiming,
  type FoldedReplies,
  type LegacyNotificationThreshold,
  type MotionMode,
  type NotificationMode,
  type PerformanceUsageMode,
  type StoredNotificationMode,
  type TranscriptViewMode,
} from '../session/tui-settings.ts'
import { MATH_MODES, type MathMode } from '../chrome/math.ts'
import { MERMAID_MODES, type MermaidMode } from '../chrome/mermaid.ts'
import type { FoldDensity } from '../session/fold-policy.ts'
import type { HotkeyRow } from './hotkey-format.ts'
import { listNavigation } from './list-navigation.ts'
import { renderListRowWithValue, type ListRow } from './list-view.ts'
import { FEATURE_TOGGLES, applyFeatureToggle, type FeatureStates } from '../session/feature-toggles.ts'
import { rankSearchResults } from '../input/fuzzy-search.ts'
import { moveGraphemeLeft } from '../chrome/grapheme.ts'

/** One cycleable row in the overlay. */
export interface SettingItem {
  id: string
  label: string
  description: string
  /** Scope and save behavior shown at the fixed description boundary. */
  behavior?: string
  value: string
  values: readonly string[]
  /** Preview fragment this row controls, when it is a footer item. */
  sample?: string
  /** Theme token used to paint the color value. */
  swatch?: ThemeColor
  hidden?: boolean
  group?: string
  /** Heading within the owning settings category. */
  subgroup?: string
  keywords?: readonly string[]
  action?: string
  resettable?: boolean
  /** Fields carrying runtime or plugin data; rendered verbatim instead of through the UI dictionary. */
  rawLabel?: boolean
  rawDescription?: boolean
  rawValue?: boolean
  /** Tone of the right-aligned value when the row is not selected. */
  summaryTone?: 'success' | 'warning' | 'error' | 'muted'
  /** Search terms that are field paths or other raw data; never translated. */
  rawKeywords?: readonly string[]
}

/** Active plugin configuration available through the Settings overlay. */
export interface PluginSettingsEntry {
  id: string
  label: string
  description: string
  behavior?: string
  section?: 'general' | 'models' | 'agent' | 'tools' | 'integrations' | 'advanced'
  /** Heading within the owning settings category. */
  subgroup?: string
  namespace?: string
  fields?: readonly string[]
  summary?: string
  /** Tone of the right-aligned summary when the row is not selected. */
  summaryTone?: 'success' | 'warning' | 'error' | 'muted'
  keywords?: readonly string[]
  /** Fields carrying runtime or plugin data; rendered verbatim instead of through the UI dictionary. */
  rawLabel?: boolean
  rawDescription?: boolean
  rawValue?: boolean
  /** Whether Ctrl+R reset is available for this dedicated entry. */
  resettable?: boolean
  /** Schema-derived choices and the revision actually displayed to the user. */
  inline?: {
    path: readonly string[]
    revision: number
    value: string
    choices: readonly { label: string; value: string }[]
  }
}

/** Session-local TUI prefs the overlay can change. */
export interface TuiPrefs {
  uiLanguage?: 'auto' | 'zh-CN' | 'en'
  theme: ThemeName
  colors: boolean
  motion?: MotionMode
  mathMode?: MathMode
  mermaidMode?: MermaidMode
  /** Transcript starts with thinking collapsed to one line. */
  hideThinking?: boolean
  showFileChanges?: boolean
  foldedReplies?: FoldedReplies
  transcriptView?: TranscriptViewMode
  collapseTiming?: CollapseTiming
  performanceUsage?: PerformanceUsageMode
  editor?: EditorId
  terminalTitle?: TerminalTitleMode
  terminalState?: TerminalStateMode
  busyEnter?: 'queue' | 'steer'
  pasteProtection?: boolean
  copyOnSelect?: boolean
  mouseInteraction?: 'auto' | 'tui' | 'native'
  /** Legacy input; ignored by the turn presentation. */
  foldDensity?: FoldDensity
  /** Legacy input; ignored by the turn presentation. */
  expandTools?: boolean
  checkUpdates?: boolean
  startupChangelog?: StartupChangelogMode
  notifications?: StoredNotificationMode
  /** Legacy input; {@link resolveNotificationMode} folds it onto `notifications`. */
  notificationFocus?: 'always' | 'unfocused' | undefined
  /** Legacy input from when the minimum turn duration was adjustable. */
  notificationThreshold?: LegacyNotificationThreshold
  statusBar?: StatusBarInput
  /** Read-only migration input for settings written before status-line customization. */
  statusPreset?: StatusPreset
}

/** Live overlay state. */
export interface SettingsState {
  selected: number
  prefs: TuiPrefs
  /** Product-owned Agent settings are absent when no host binding is mounted. */
  agent?: TuiAgentBehaviorSettings
  /** Optional-feature state; absent when no feature registry was supplied. */
  features?: FeatureStates
  plugins?: readonly PluginSettingsEntry[]
  editors?: readonly EditorChoice[]
  /** Footer item currently attached to the up/down reorder gesture. */
  search?: string
  searchOrigin?: string
  actions?: readonly SettingItem[]
}

/** Outcome of one key against the overlay. */
export type SettingsCommand =
  | { kind: 'update'; state: SettingsState }
  | { kind: 'apply'; domain: 'tui' | 'agent' | 'features'; state: SettingsState }
  | { kind: 'close' }
  | { kind: 'open-plugin'; id: string }
  | { kind: 'set-plugin'; entry: PluginSettingsEntry; value: string }
  | { kind: 'reset'; id: string; label: string; entry?: PluginSettingsEntry }
  | { kind: 'open-command'; name: string }
  | { kind: 'ignore' }

const COLOR_VALUES = ['on', 'off'] as const
const STARTUP_CHANGELOG_VALUES = [...STARTUP_CHANGELOG_MODES]
const AGENT_LANGUAGE_VALUES = ['Follow UI', 'Auto', 'Simplified Chinese', 'English'] as const
const AGENT_LANGUAGE_LABELS: Record<TuiAgentBehaviorSettings['language'], typeof AGENT_LANGUAGE_VALUES[number]> = {
  'follow-ui': 'Follow UI',
  auto: 'Auto',
  'zh-CN': 'Simplified Chinese',
  en: 'English',
}
const AGENT_LANGUAGE_IDS = Object.fromEntries(
  Object.entries(AGENT_LANGUAGE_LABELS).map(([id, label]) => [label, id]),
) as Record<typeof AGENT_LANGUAGE_VALUES[number], TuiAgentBehaviorSettings['language']>
const TRANSCRIPT_VIEW_LABELS: Record<TranscriptViewMode, string> = {
  compact: 'Compact steps', standard: 'Standard steps', detailed: 'Detailed steps', verbose: 'Verbose steps',
}
const COLLAPSE_TIMING_LABELS: Record<CollapseTiming, string> = {
  completion: 'After answer', 'next-input': 'Next message',
}
const PERFORMANCE_USAGE_LABELS: Record<PerformanceUsageMode, string> = {
  compact: 'Compact summary', detailed: 'Detailed summary',
}
const STATUS_ITEM_CONTROLS = 'Enter toggles this preference; width may hide enabled items.'
const STATUS_ITEM_COPY: Record<StatusItemId, { label: string; description: string; sample: string }> = {
  model: { label: 'Model', description: `Model name on the first footer line. ${STATUS_ITEM_CONTROLS}`, sample: 'deepseek' },
  effort: { label: 'Effort', description: `Reasoning effort on the first footer line. ${STATUS_ITEM_CONTROLS}`, sample: 'max' },
  path: { label: 'Path', description: `Workspace path on the right of the first footer line. ${STATUS_ITEM_CONTROLS}`, sample: '~/project' },
  git: { label: 'Git', description: `Git branch on the first footer line. A dirty worktree stays warning. ${STATUS_ITEM_CONTROLS}`, sample: 'main *1' },
  session: { label: 'Session', description: `Session title on the first footer line. Hidden by default at Minimal and Standard. ${STATUS_ITEM_CONTROLS}`, sample: 'Fix the parser' },
  context: { label: 'Context', description: `Context occupancy, on the left of the second line. Its representation follows the density. ${STATUS_ITEM_CONTROLS}`, sample: 'Ctx 1.6%' },
  cache: { label: 'Cache', description: `Prompt-cache hit rate, beside occupancy on the left. Cache-hit percentages stay on the success color. ${STATUS_ITEM_CONTROLS}`, sample: 'Cache 99%' },
  tokens: { label: 'Tokens', description: `Input and output token counts, on the right with the other cost figures. ${STATUS_ITEM_CONTROLS}`, sample: '5.9M in' },
  speed: { label: 'Latency / speed', description: `TTFT and tokens per second, on the right of the metrics line. ${STATUS_ITEM_CONTROLS}`, sample: 'TTFT 1.2s' },
  durations: { label: 'Duration', description: `LLM and tool time, on the left of the totals line. Appears when the metrics line fits. ${STATUS_ITEM_CONTROLS}`, sample: 'LLM 16m51s' },
  counts: { label: 'Turns / steps', description: `Turn and step counts, on the right of the totals line. Appears when the metrics line fits. ${STATUS_ITEM_CONTROLS}`, sample: '3 turns' },
}


function statusItemRow(config: ResolvedStatusBarConfig, id: StatusItemId): SettingItem {
  const visible = statusItemVisible(config, id)
  const copy = STATUS_ITEM_COPY[id]
  return {
    id: `statusItem:${id}`,
    label: copy.label,
    keywords: [id, copy.sample, ...(id === 'counts' ? ['Activity'] : id === 'durations' ? ['Time'] : [])],
    description: !config.enabled && !isStatusMetaId(id)
      ? 'Session metrics are off. Enable them to display this item.' : copy.description,
    sample: copy.sample,
    value: visible ? 'shown' : 'hidden',
    values: ['shown', 'hidden'],
    hidden: !visible,
  }
}

function generalSettingItems(prefs: TuiPrefs, editors: readonly EditorChoice[] = [{ id: 'auto', label: 'Auto' }]): SettingItem[] {
  return [
    {
      id: 'theme',
      label: 'Theme',
      description: 'Color palette',
      value: prefs.theme,
      values: THEME_NAMES,
    },
    {
      id: 'colors',
      label: 'Color',
      description: 'SGR styling',
      value: prefs.colors ? 'on' : 'off',
      values: COLOR_VALUES,
    },
    {
      id: 'motion',
      label: 'Motion',
      description: 'Full adds smooth streaming and a working shimmer; Reduced keeps smooth streaming without the shimmer; Off follows provider chunks with static activity marks',
      value: prefs.motion ?? 'full',
      values: MOTION_MODES,
    },
    {
      id: 'mathMode',
      label: 'Math in replies',
      description: 'Auto formats supported formulas as terminal text; Source keeps the original LaTeX. Copy and export retain the source.',
      value: prefs.mathMode ?? 'auto',
      values: MATH_MODES,
    },
    {
      id: 'mermaidMode',
      label: 'Mermaid in replies',
      description: 'Auto draws complete diagrams that fit; Source shows Mermaid code. Unsupported or incomplete diagrams retain their source.',
      value: prefs.mermaidMode ?? 'auto',
      values: MERMAID_MODES,
    },
    {
      id: 'hideThinking',
      label: 'Thinking in turns',
      description: 'Hidden (default) folds thinking to one line; Shown opens it. Ctrl+O browses individual items; Ctrl+T changes the default.',
      value: prefs.hideThinking !== false ? 'hidden' : 'shown',
      values: ['shown', 'hidden'],
    },
    {
      id: 'editor',
      label: 'Editor',
      description: 'Open files and edit prompts with this app. Save and close the file to return.',
      value: editors.find(editor => editor.id === (prefs.editor ?? 'auto'))?.label ?? prefs.editor ?? 'Auto',
      values: editors.map(editor => editor.label),
    },
    {
      id: 'mouseInteraction',
      label: 'Mouse interaction',
      description: 'Auto supports scrolling and text selection, respecting tmux mouse off. Native leaves the mouse to the terminal; TUI overrides the tmux preference.',
      value: prefs.mouseInteraction ?? 'auto',
      values: ['auto', 'tui', 'native'],
    },
    {
      id: 'busyEnter',
      label: 'Send behavior while busy',
      description: 'What Enter does while the agent is running: Queue waits for the next turn; Steer guides the next model step. Cmd/Ctrl+Enter uses the other behavior. Explicit Queue and Steer shortcuts keep their meaning.',
      value: prefs.busyEnter === 'steer' ? 'Steer' : 'Queue',
      values: ['Queue', 'Steer'],
    },
    {
      id: 'pasteProtection',
      label: 'Paste protection',
      description: 'Treat rapid text and Enter keys as a paste when the terminal does not mark pasted input.',
      value: prefs.pasteProtection === false ? 'off' : 'on',
      values: COLOR_VALUES,
    },
    {
      id: 'copyOnSelect',
      label: 'Copy on select',
      description: 'Copy selected text when the mouse is released. With this off, use Alt+C, Enter, or right-click to copy.',
      value: prefs.copyOnSelect === false ? 'off' : 'on',
      values: COLOR_VALUES,
    },
    {
      id: 'terminalTitle', label: 'Terminal title', description: 'Status and session, session only, status and workspace, or Off. Changes the terminal tab title.', value: prefs.terminalTitle ?? 'status', values: TERMINAL_TITLE_MODES,
    },
    {
      id: 'terminalState', label: 'Terminal status', description: 'Show activity and progress in the terminal. Auto detects lifecycle support, On forces it, and Off clears both.', value: prefs.terminalState ?? 'auto', values: TERMINAL_STATE_MODES,
    },
    {
      id: 'checkUpdates',
      label: 'Update checks',
      description: 'Check npm once a day and notify when a newer release is available',
      value: prefs.checkUpdates === false ? 'off' : 'on',
      values: COLOR_VALUES,
    },
    {
      id: 'startupChangelog',
      label: 'Release notes',
      description: 'Show new release notes once after an upgrade',
      value: prefs.startupChangelog ?? 'summary',
      values: STARTUP_CHANGELOG_VALUES,
    },
    {
      id: 'notifications',
      label: 'Notifications',
      description: 'Notify when input is required. Away reports long turns after the terminal loses focus. Always reports every turn.',
      value: resolveNotificationMode(prefs.notifications, prefs.notificationFocus),
      values: NOTIFICATION_MODES,
    },
  ]
}

function agentSettingItems(agent: TuiAgentBehaviorSettings | undefined): SettingItem[] {
  if (agent === undefined) return []
  return [{
    id: 'agentLanguage',
    group: 'Language',
    label: 'Response language',
    description: 'Preferred language for replies, questions and plans',
    value: AGENT_LANGUAGE_LABELS[agent.language],
    values: AGENT_LANGUAGE_VALUES,
  }]
}

/** Rows for the Terminal → Status line → Customize items subpage. */
export function statusItemRows(prefs: TuiPrefs): SettingItem[] {
  const statusBar = resolveStatusBarConfig(prefs.statusBar, prefs.statusPreset)
  // Each part has one fixed place, so the rows below are a list of what
  // appears rather than a layout to assemble: Space shows or hides, and
  // nothing has to be dragged into a column.
  return STATUS_ITEM_IDS.map(id => statusItemRow(statusBar, id))
}

function statusSettingItems(prefs: TuiPrefs): SettingItem[] {
  const statusBar = resolveStatusBarConfig(prefs.statusBar, prefs.statusPreset)
  const shown = STATUS_ITEM_IDS.filter(id => statusItemVisible(statusBar, id)).length
  return [
    {
      id: 'statusEnabled',
      label: 'Session metrics',
      keywords: ['Telemetry'],
      description: 'Show session metrics below the model and workspace line. The first line stays visible.',
      value: statusBar.enabled ? 'on' : 'off',
      values: COLOR_VALUES,
    },
    {
      id: 'statusDensity',
      label: 'Density',
      description: 'Minimal: context and cache. Standard: adds latency and speed. Verbose: adds tokens and totals. Item overrides stay in effect.',
      value: statusBar.density,
      values: STATUS_DENSITIES,
    },
    {
      id: 'statusCustomize',
      label: 'Customize items…',
      description: 'Show or hide individual footer items on top of the density, or restore the layout.',
      keywords: ['Status line', ...STATUS_ITEM_IDS],
      value: `${shown}/${STATUS_ITEM_IDS.length}`,
      values: [],
      action: 'status-items',
      resettable: false,
    },
  ]
}

/**
 * Optional-feature rows. A feature's value cycles on/off like any other row,
 * but the write lands in the Profile patch rather than this row's volatile
 * config, so it is applied through the `features` apply domain instead.
 */
function featureSettingItems(features: FeatureStates, plugins?: readonly PluginSettingsEntry[]): SettingItem[] {
  const ownedPanels = new Set((plugins ?? []).map(entry => entry.id))
  return FEATURE_TOGGLES
    .filter(feature => feature.panelId === undefined || !ownedPanels.has(feature.panelId))
    .map(feature => ({
      id: `feature:${feature.id}`,
      group: feature.group,
      label: feature.label,
      description: feature.description, behavior: 'Profile · Applies live when supported',
      value: features[feature.id] === false ? 'off' : 'on',
      values: COLOR_VALUES,
      summaryTone: features[feature.id] === false ? 'muted' : 'success',
    }))
}

/** Product-owned rows shown in `/settings` (OMP settings-list cycle widgets). */
export function tuiSettingItems(
  prefs: TuiPrefs,
  agent?: TuiAgentBehaviorSettings,
  features?: FeatureStates,
  plugins?: readonly PluginSettingsEntry[],
  editors?: readonly EditorChoice[],
  actions?: readonly SettingItem[],
): SettingItem[] {
  return settingGroups({ prefs, ...(agent === undefined ? {} : { agent }), ...(features === undefined ? {} : { features }),
    ...(plugins === undefined ? {} : { plugins }), ...(editors === undefined ? {} : { editors }),
    ...(actions === undefined ? {} : { actions }) }).flatMap(group => group.items)
}




/** Apply one cycled value back onto the prefs record. */
export function applySettingValue(prefs: TuiPrefs, id: string, value: string): TuiPrefs {
  if (id === 'uiLanguage' && ['auto', 'zh-CN', 'en'].includes(value)) return { ...prefs, uiLanguage: value as NonNullable<TuiPrefs['uiLanguage']> }
  if (id === 'theme' && isThemeName(value)) return { ...prefs, theme: value }
  if (id === 'colors') return { ...prefs, colors: value === 'on' }
  if (id === 'motion' && MOTION_MODES.includes(value as MotionMode)) return { ...prefs, motion: value as MotionMode }
  if (id === 'mathMode' && MATH_MODES.includes(value as MathMode)) return { ...prefs, mathMode: value as MathMode }
  if (id === 'mermaidMode' && MERMAID_MODES.includes(value as MermaidMode)) return { ...prefs, mermaidMode: value as MermaidMode }
  if (id === 'hideThinking') return { ...prefs, hideThinking: value === 'hidden' }
  if (id === 'showFileChanges') return { ...prefs, showFileChanges: value === 'on' }
  if (id === 'foldedReplies') return { ...prefs, foldedReplies: value === 'Final answer only' ? 'final' : 'all' }
  if (id === 'transcriptView') {
    const mode = (Object.entries(TRANSCRIPT_VIEW_LABELS) as [TranscriptViewMode, string][]).find(([, label]) => label === value)?.[0]
    if (mode !== undefined) return { ...prefs, transcriptView: mode }
  }
  if (id === 'collapseTiming') {
    const timing = (Object.entries(COLLAPSE_TIMING_LABELS) as [CollapseTiming, string][]).find(([, label]) => label === value)?.[0]
    if (timing !== undefined) return { ...prefs, collapseTiming: timing }
  }
  if (id === 'performanceUsage') {
    const mode = (Object.entries(PERFORMANCE_USAGE_LABELS) as [PerformanceUsageMode, string][]).find(([, label]) => label === value)?.[0]
    if (mode !== undefined) return { ...prefs, performanceUsage: mode }
  }
  if (id === 'busyEnter') return { ...prefs, busyEnter: value === 'Steer' ? 'steer' : 'queue' }
  if (id === 'pasteProtection') return { ...prefs, pasteProtection: value === 'on' }
  if (id === 'copyOnSelect') return { ...prefs, copyOnSelect: value === 'on' }
  if (id === 'mouseInteraction' && ['auto', 'tui', 'native'].includes(value)) {
    return { ...prefs, mouseInteraction: value as NonNullable<TuiPrefs['mouseInteraction']> }
  }
  if (id === 'terminalTitle' && TERMINAL_TITLE_MODES.includes(value as TerminalTitleMode)) return { ...prefs, terminalTitle: value as TerminalTitleMode }
  if (id === 'terminalState' && TERMINAL_STATE_MODES.includes(value as TerminalStateMode)) return { ...prefs, terminalState: value as TerminalStateMode }
  if (id === 'checkUpdates') return { ...prefs, checkUpdates: value === 'on' }
  if (id === 'startupChangelog' && STARTUP_CHANGELOG_MODES.includes(value as StartupChangelogMode)) {
    return { ...prefs, startupChangelog: value as StartupChangelogMode }
  }
  if (id === 'notifications' && NOTIFICATION_MODES.includes(value as NotificationMode)) {
    return { ...prefs, notifications: value as NotificationMode }
  }
  /**
   * The status line is one document: a density, plus the parts hidden on top of
   * it. Row identity decides which field moves — there is no per-item colour or
   * column left to write, and `enabled` survives only as "telemetry off".
   */
  const statusBar = storedStatusBar(prefs)
  if (id === 'statusDensity' && STATUS_DENSITIES.includes(value as StatusDensity)) {
    return { ...prefs, statusBar: { ...statusBar, density: value as StatusDensity } }
  }
  if (id === 'statusEnabled') return { ...prefs, statusBar: { ...statusBar, enabled: value === 'on' } }
  if (id.startsWith('statusItem:')) {
    const item = id.slice('statusItem:'.length)
    if (!isStatusItemId(item)) return prefs
    if (value !== 'shown' && value !== 'hidden' && value !== 'off') return prefs
    const resolved = resolveStatusBarConfig(statusBar)
    if (statusItemVisible(resolved, item) === (value === 'shown')) return prefs
    return { ...prefs, statusBar: toggleStatusItem(statusBar, item) }
  }
  return prefs
}

/**
 * The document as it stands, ready for one edit.
 *
 * The narrowing is read from the *stored* document, not reconstructed from what
 * the footer is showing. Reconstructing it turned every part the density happens
 * to omit into an explicit hiding: pressing Space on one row then silently made
 * a different density show less, which is the drift this replaced.
 */
function storedStatusBar(prefs: TuiPrefs): StatusBarConfig {
  return statusBarDocument(resolveStatusBarConfig(prefs.statusBar, prefs.statusPreset))
}

function adjacentValue(current: string, values: readonly string[], direction: 1 | -1): string {
  const index = values.indexOf(current)
  return values[(index + direction + values.length) % values.length] ?? values[0] ?? current
}

/** Open the overlay on the current prefs, optionally focused on one row. */
export function createSettings(
  prefs: TuiPrefs,
  focusId?: string,
  agent?: TuiAgentBehaviorSettings,
  features?: FeatureStates,
  plugins?: readonly PluginSettingsEntry[],
  editors?: readonly EditorChoice[],
  actions?: readonly SettingItem[],
): SettingsState {
  const items = tuiSettingItems(prefs, agent, features, plugins, editors, actions)
  const focused = focusId === undefined ? 0 : items.findIndex((item) => item.id === focusId)
  return {
    prefs,
    selected: focused >= 0 ? focused : 0,
    ...(agent === undefined ? {} : { agent }),
    ...(features === undefined ? {} : { features }),
    ...(plugins === undefined ? {} : { plugins }),
    ...(editors === undefined ? {} : { editors }),
    ...(actions === undefined ? {} : { actions }),
  }
}







interface SettingsSection {
  id: 'general' | 'models' | 'features' | 'terminal'
  label: string
  start: number
  end: number
}

function groupSettingItems(items: readonly SettingItem[], headings: readonly string[], fallback: string): SettingItem[] {
  const order = new Map(headings.map((heading, index) => [heading, index]))
  return items.map(item => ({ ...item, group: item.subgroup ?? item.group ?? fallback }))
    .sort((a, b) => (order.get(a.group) ?? order.size) - (order.get(b.group) ?? order.size))
}

function settingGroups(state: Omit<SettingsState, 'selected'>): { id: SettingsSection['id']; label: string; items: SettingItem[] }[] {
  const owned = (section: PluginSettingsEntry['section'], heading?: string): SettingItem[] => (state.plugins ?? [])
    .filter(entry => (entry.section ?? 'advanced') === section)
    .map(entry => {
      const group = entry.subgroup ?? heading
      return { ...entry, id: `plugin:${entry.id}`, value: entry.inline?.value ?? entry.summary ?? 'Configure',
        values: entry.inline?.choices.map(choice => choice.label) ?? [], resettable: entry.resettable ?? (entry.fields?.length ?? 0) > 0,
        ...(entry.summaryTone === undefined ? {} : { summaryTone: entry.summaryTone }),
        ...(group === undefined ? {} : { group }) }
    })
  const actions = (group: string): SettingItem[] => (state.actions ?? []).filter(item => item.group === group)
    .map(({ group: category, ...item }) => {
      const heading = item.subgroup ?? (category === 'Input' ? category : undefined)
      return heading === undefined ? item : { ...item, group: heading }
    })
  const modelItems = groupSettingItems(
    [...owned('models'), ...actions('Models'), ...(state.actions ?? []).filter(item => item.group === undefined)],
    ['Model selection', 'Accounts and API keys', 'Connection settings'], 'Connection settings')
  return [
    {
      id: 'general' as const,
      label: 'General',
      items: [
        ...groupSettingItems([
          { id: 'uiLanguage', group: 'Language', label: 'UI language', description: 'Changes interface text immediately. Auto follows the terminal locale.',
            behavior: 'Profile · Saves immediately · Applies now', value: state.prefs.uiLanguage ?? 'auto', values: ['auto', 'zh-CN', 'en'], resettable: true },
          ...agentSettingItems(state.agent).map(item => ({ ...item, resettable: true, behavior: 'Profile · Saves immediately · Next turn',
            description: `${item.description}. Saved in this profile; applies from the next turn.` })),
          { id: 'transcriptView', group: 'Session preferences', label: 'Work steps display',
            description: 'How much work-step detail to show. Compact hides settled thought previews; Detailed and Verbose show thinking expanded inside visible work steps; Verbose never folds completed turns.',
            behavior: 'Profile · Saves immediately · Applies now',
            value: TRANSCRIPT_VIEW_LABELS[state.prefs.transcriptView ?? 'standard'],
            values: Object.values(TRANSCRIPT_VIEW_LABELS), resettable: true },
          { id: 'collapseTiming', group: 'Session preferences', label: 'When work steps collapse',
            description: 'Choose when completed turns fold their work steps: right after the answer, or when the next message is sent.',
            behavior: 'Profile · Saves immediately · Applies now',
            value: COLLAPSE_TIMING_LABELS[state.prefs.collapseTiming ?? 'completion'],
            values: Object.values(COLLAPSE_TIMING_LABELS), resettable: true },
          { id: 'foldedReplies', group: 'Session preferences', label: 'Replies after collapse',
            description: "When work details are folded, keep every assistant reply or only the turn's final answer. Expanded turns still show every reply.",
            behavior: 'Profile · Saves immediately · Applies now',
            value: state.prefs.foldedReplies === 'final' ? 'Final answer only' : 'All replies',
            values: ['All replies', 'Final answer only'], resettable: true },
          { id: 'performanceUsage', group: 'Session preferences', label: 'Performance & usage',
            description: 'Show per-turn token usage at the end of each completed turn, or keep the transcript compact.',
            behavior: 'Profile · Saves immediately · Applies now',
            value: PERFORMANCE_USAGE_LABELS[state.prefs.performanceUsage ?? 'compact'],
            values: Object.values(PERFORMANCE_USAGE_LABELS), resettable: true },
          { id: 'showFileChanges', group: 'Session preferences', label: 'File change summary', description: 'Show changed-file summaries. Click a summary or file to review its turn.',
            behavior: 'Profile · Saves immediately · Applies now', value: state.prefs.showFileChanges !== false ? 'on' : 'off', values: COLOR_VALUES, resettable: true },
          ...owned('general'), ...actions('General'),
        ], ['Language', 'Session controls', 'Session preferences', 'Other settings'], 'Other settings'),
      ],
    },
    { id: 'models' as const, label: 'Models', items: modelItems },
    { id: 'features' as const, label: 'Features', items: groupSettingItems(
      [...owned('tools', 'Tools'), ...owned('agent', 'Agents'), ...owned('integrations', 'Integrations'),
        ...(state.features === undefined ? [] : featureSettingItems(state.features, state.plugins)),
        ...actions('Features'), ...actions('Plugins')],
      ['Tools', 'Agents', 'Integrations', 'Plugins'], 'Tools') },
    { id: 'terminal' as const, label: 'Terminal', items: [...generalSettingItems(state.prefs, state.editors).map(item => ({ ...item,
      behavior: ['checkUpdates', 'startupChangelog'].includes(item.id) ? 'Profile · Saves immediately · Next launch' : 'Profile · Saves immediately',
      resettable: true, group: ['theme', 'colors', 'motion', 'mathMode', 'mermaidMode', 'hideThinking', 'terminalTitle', 'terminalState'].includes(item.id) ? 'Appearance'
        : ['editor', 'mouseInteraction', 'busyEnter', 'pasteProtection', 'copyOnSelect'].includes(item.id) ? 'Input'
          : ['checkUpdates', 'startupChangelog'].includes(item.id) ? 'Startup' : 'Notifications',
    })), ...actions('Input')].sort((a, b) => ['Appearance', 'Input', 'Notifications', 'Startup'].indexOf(a.group ?? '') - ['Appearance', 'Input', 'Notifications', 'Startup'].indexOf(b.group ?? '')).concat(
      statusSettingItems(state.prefs).map(item => ({ ...item, behavior: 'Profile · Saves immediately · Applies now', resettable: item.action === undefined, group: 'Status line' }))) },
  ].filter(group => group.items.length > 0)
}

function settingSections(state: SettingsState): SettingsSection[] {
  let start = 0
  return settingGroups(state).map(group => {
    const section = { id: group.id, label: group.label, start, end: start + group.items.length }
    start = section.end
    return section
  })
}

function selectedSection(state: SettingsState): SettingsSection {
  const sections = settingSections(state)
  return sections.find(section => state.selected >= section.start && state.selected < section.end)
    ?? sections[0] as SettingsSection
}

interface SettingsMatch { item: SettingItem; index: number; section: string }

function settingsMatches(state: SettingsState): readonly SettingsMatch[] {
  let index = 0
  const rows = settingGroups(state).flatMap(group => group.items.map(item => ({ item, index: index++, section: group.label })))
  const language = resolveUiLanguage(state.prefs.uiLanguage)
  return rankSearchResults(rows, state.search ?? '', row => [
    row.item.label, row.item.description, row.section, row.item.group ?? '',
    uiText(language, row.item.group ?? ''),
    ...(row.item.rawLabel === true ? [] : [uiText(language, row.item.label)]),
    uiText(language, row.section),
    ...(row.item.keywords ?? []).flatMap(word => [word, uiText(language, word)]),
    ...(row.item.rawKeywords ?? []),
  ])
}

function searchSettings(state: SettingsState, query: string): SettingsState {
  const next = { ...state, search: query }
  const rows = settingsMatches(next)
  return { ...next, selected: rows.find(row => row.index === state.selected)?.index ?? rows[0]?.index ?? state.selected }
}

/** Preserve selection and a cross-category search when live configuration refreshes. */
export function refreshSettings(state: SettingsState, next: SettingsState): SettingsState {
  const id = tuiSettingItems(state.prefs, state.agent, state.features, state.plugins, state.editors, state.actions)[state.selected]?.id
  const selected = tuiSettingItems(next.prefs, next.agent, next.features, next.plugins, next.editors, next.actions).findIndex(item => item.id === id)
  const updated = { ...next, selected: selected < 0 ? next.selected : selected,
    ...(state.searchOrigin === undefined ? {} : { searchOrigin: state.searchOrigin }) }
  return state.search === undefined ? updated : searchSettings(updated, state.search)
}

function moveSelected(state: SettingsState, next: number): SettingsState {
  if (state.search !== undefined) {
    const rows = settingsMatches(state), current = rows.findIndex(row => row.index === state.selected)
    const index = rows[Math.max(0, Math.min(rows.length - 1, current + next - state.selected))]?.index
    return index === undefined ? state : { ...state, selected: index }
  }
  const section = selectedSection(state)
  const selected = Math.max(section.start, Math.min(next, section.end - 1))
  if (selected === state.selected) return state
  return { ...state, selected }
}

function moveSection(state: SettingsState, direction: 1 | -1): SettingsState {
  const sections = settingSections(state)
  const active = selectedSection(state)
  const current = sections.findIndex(section => section.id === active.id)
  const next = (current + direction + sections.length) % sections.length
  const { search: _, searchOrigin: __, ...browse } = state
  return { ...browse, selected: sections[next]?.start ?? 0 }
}

function cycleSelected(state: SettingsState, direction: 1 | -1 = 1): SettingsCommand {
  const items = tuiSettingItems(state.prefs, state.agent, state.features, state.plugins, state.editors, state.actions)
  const item = items[state.selected]
  if (item === undefined) return { kind: 'ignore' }
  if (item.action !== undefined) return { kind: 'ignore' }
  if (item.id.startsWith('plugin:')) {
    const entry = state.plugins?.find(entry => `plugin:${entry.id}` === item.id)
    const choices = entry?.inline?.choices
    if (entry === undefined || choices === undefined || choices.length === 0) return { kind: 'ignore' }
    const current = choices.findIndex(choice => choice.label === item.value)
    const next = current < 0 ? direction === 1 ? 0 : choices.length - 1 : (current + direction + choices.length) % choices.length
    return { kind: 'set-plugin', entry, value: choices[next]!.value }
  }
  const value = adjacentValue(item.value, item.values, direction)
  if (item.id === 'editor') {
    const editor = state.editors?.find(choice => choice.label === value)?.id ?? 'auto'
    return { kind: 'apply', domain: 'tui', state: { ...state, prefs: { ...state.prefs, editor } } }
  }
  if (item.id.startsWith('feature:') && state.features !== undefined) {
    const id = item.id.slice('feature:'.length)
    return {
      kind: 'apply',
      domain: 'features',
      state: { ...state, features: applyFeatureToggle(state.features, id, value === 'on') },
    }
  }
  if (item.id === 'agentLanguage' && state.agent !== undefined) {
    const language = AGENT_LANGUAGE_IDS[value as typeof AGENT_LANGUAGE_VALUES[number]]
    if (language === undefined) return { kind: 'ignore' }
    return { kind: 'apply', domain: 'agent', state: { ...state, agent: { language } } }
  }
  return {
    kind: 'apply',
    domain: 'tui',
    state: { ...state, prefs: applySettingValue(state.prefs, item.id, value) },
  }
}

/** Apply one decoded event to the overlay. */
export function applySettingsEvent(state: SettingsState, event: KeyEvent): SettingsCommand {
  {
    if (event.type === 'text' && (state.search !== undefined || event.value !== ' ')) {
      const origin = tuiSettingItems(state.prefs, state.agent, state.features, state.plugins, state.editors, state.actions)[state.selected]?.id
      const searching = state.search === undefined ? { ...state, search: '', ...(origin === undefined ? {} : { searchOrigin: origin }) } : state
      return { kind: 'update', state: searchSettings(searching, (searching.search ?? '') + (event.value === '/' && state.search === undefined ? '' : event.value.replace(/[\r\n]/gu, ' '))) }
    }
    if (state.search !== undefined && event.type === 'key') {
      if (event.id === 'escape' || event.id === 'ctrl+c') {
        if (state.search !== '') return { kind: 'update', state: searchSettings(state, '') }
        const { search: _, searchOrigin, ...browse } = state
        const index = tuiSettingItems(state.prefs, state.agent, state.features, state.plugins, state.editors, state.actions).findIndex(item => item.id === searchOrigin)
        return { kind: 'update', state: { ...browse, selected: index < 0 ? state.selected : index } }
      }
      if (event.id === 'backspace' || event.id === 'shift+backspace' || event.id === 'ctrl+u') return { kind: 'update', state: searchSettings(state,
        event.id === 'ctrl+u' ? '' : state.search.slice(0, moveGraphemeLeft(state.search, state.search.length))) }
      if (event.id === 'home' || event.id === 'end') {
        const rows = settingsMatches(state)
        return { kind: 'update', state: { ...state, selected: (event.id === 'home' ? rows[0] : rows.at(-1))?.index ?? state.selected } }
      }
      if (settingsMatches(state).length === 0 && ['enter', 'left', 'right', 'ctrl+r'].includes(event.id)) return { kind: 'ignore' }
    }
    const selected = tuiSettingItems(state.prefs, state.agent, state.features, state.plugins, state.editors, state.actions)[state.selected]
    if (event.type === 'key' && event.id === 'ctrl+r' && selected?.resettable) {
      const entry = state.plugins?.find(entry => `plugin:${entry.id}` === selected.id)
      return { kind: 'reset', id: selected.id, label: selected.label, ...(entry === undefined ? {} : { entry }) }
    }
    if (selected?.action !== undefined && event.type === 'key' && event.id === 'enter') return { kind: 'open-command', name: selected.action }
  }
  if ((event.type === 'key' && event.id === 'enter') || (event.type === 'text' && event.value === ' ')) {
    const selected = tuiSettingItems(state.prefs, state.agent, state.features, state.plugins, state.editors, state.actions)[state.selected]
    if (selected?.id.startsWith('plugin:') && selected.values.length === 0) return { kind: 'open-plugin', id: selected.id.slice('plugin:'.length) }
  }
  if (event.type === 'text' && event.value === ' ') return cycleSelected(state)
  if (event.type !== 'key') return { kind: 'ignore' }
  switch (event.id) {
    case 'enter':
      return cycleSelected(state)
    case 'right':
      return cycleSelected(state)
    case 'left':
      return cycleSelected(state, -1)
    // This overlay keeps three keys that a plain list would spend on movement:
    // `tab` switches section, and `home`/`end` jump to the edge of the current
    // section rather than of the whole list, which is the only reading that makes
    // sense when the rows above belong to another category.
    case 'tab':
      return { kind: 'update', state: moveSection(state, 1) }
    case 'shift+tab':
      return { kind: 'update', state: moveSection(state, -1) }
    case 'home':
      return { kind: 'update', state: moveSelected(state, selectedSection(state).start) }
    case 'end':
      return { kind: 'update', state: moveSelected(state, selectedSection(state).end - 1) }
    default: {
      const navigation = listNavigation(event)
      if (navigation.kind === 'close') return { kind: 'close' }
      if (navigation.kind === 'move') return { kind: 'update', state: moveSelected(state, state.selected + navigation.delta) }
      return { kind: 'ignore' }
    }
  }
}

/** First overlay-local row that paints a setting item. */
export const SETTINGS_ITEM_ROW = 3

// Every key `applySettingsEvent` accepts. Rows whose first word is the footer
// label are also printed by the overlay's bottom hint.
const HOTKEY_NAVIGATE: HotkeyRow = { keys: '↑↓', action: 'Navigate rows' }
const HOTKEY_CHANGE: HotkeyRow = { keys: '←→', action: 'Change the selected value' }
const HOTKEY_TOGGLE: HotkeyRow = { keys: 'Space', action: 'Toggle — show or hide a status item, or cycle other rows' }
const HOTKEY_MOVE: HotkeyRow = { keys: 'Enter', action: 'Change — open configuration, or cycle other rows' }
const HOTKEY_SECTION: HotkeyRow = { keys: 'Tab / Shift+Tab', action: 'Switch section' }
const HOTKEY_EDGE: HotkeyRow = { keys: 'Home / End', action: 'Jump to the section edges' }
const HOTKEY_CLOSE: HotkeyRow = { keys: 'Esc', action: 'Clear search, return to browsing, or close the overlay' }
const HOTKEY_CANCEL: HotkeyRow = { keys: 'Ctrl+C', action: 'Close the overlay' }

/** Keys the settings overlay accepts; `/help` and its bottom hint read this list. */
export const SETTINGS_HOTKEYS: readonly HotkeyRow[] = [
  HOTKEY_NAVIGATE,
  HOTKEY_CHANGE,
  HOTKEY_TOGGLE,
  HOTKEY_MOVE,
  HOTKEY_SECTION,
  HOTKEY_EDGE,
  { keys: '/ or Text', action: 'Search across all categories' },
  { keys: 'Backspace / Ctrl+U', action: 'Edit or clear the settings search' },
  { keys: 'Ctrl+R', action: 'Restore inheritance for the selected setting' },
  HOTKEY_CLOSE,
  HOTKEY_CANCEL,
]

/** Bottom hint for the overlay; the grabbed-row state swaps in its own gestures. */
function settingsHints(): string {
  return '↑↓ select · ←→ change · Tab sections · / search · Ctrl+R reset · Esc back'
}

function fit(text: string, width: number): string {
  if (width <= 0) return ''
  return padToWidth(truncateToWidth(text, width), width)
}

function border(theme: Theme, text: string): string {
  return theme.fg('border', text)
}

function topBorder(theme: Theme, width: number): string {
  const inner = Math.max(0, width - 2)
  const title = truncateToWidth(' ' + theme.text('Settings') + ' ', Math.max(0, inner - 2))
  const fill = Math.max(0, inner - 1 - visibleWidth(title))
  return border(theme, BOX.topLeft + BOX.horizontal)
    + theme.bold(theme.fg('accent', title))
    + border(theme, BOX.horizontal.repeat(fill) + BOX.topRight)
}

function divider(theme: Theme, width: number, label?: string): string {
  const inner = Math.max(0, width - 2)
  const title = label === undefined ? '' : truncateToWidth(` ${label} `, inner)
  return border(theme, BOX.teeRight + title + BOX.horizontal.repeat(Math.max(0, inner - visibleWidth(title))) + BOX.teeLeft)
}

function bottomBorder(theme: Theme, width: number): string {
  return border(theme, BOX.bottomLeft + BOX.horizontal.repeat(Math.max(0, width - 2)) + BOX.bottomRight)
}

function framedRow(theme: Theme, content: string, width: number): string {
  const inner = Math.max(0, width - 4)
  return border(theme, BOX.vertical) + ' ' + fit(content, inner) + ' ' + border(theme, BOX.vertical)
}

function renderSectionTabs(
  active: SettingsSection['id'],
  sections: readonly SettingsSection[],
  theme: Theme,
  width: number,
): string {
  const tab = (id: SettingsSection['id'], label: string): string => id === active
    ? theme.bold(theme.fg('accent', `● ${theme.text(label)}`))
    : theme.fg('muted', `○ ${theme.text(label)}`)
  const all = ' ' + sections.map(section => tab(section.id, section.label)).join('    ')
  const current = sections.findIndex(section => section.id === active)
  return framedRow(theme, visibleWidth(all) <= width - 4 ? all
    : ` ‹ ${tab(active, sections[current]?.label ?? active)} · ${current + 1}/${sections.length} ›` , width)
}

/**
 * Docked height for the settings panel above the live status footer.
 *
 * Capped so tall terminals keep the conversation visible above the panel and
 * avoid an empty canyon between items and their description, while holding one
 * steady height across section tabs so `Tab` never bounces the top border.
 */
export function settingsPanelHeight(height: number, footerRows = 2): number {
  const ceiling = Math.max(1, height - footerRows - 1)
  if (ceiling <= 10) return ceiling
  const preferred = Math.max(12, Math.min(20, Math.floor(height * 0.55)))
  return Math.min(preferred, Math.max(10, height - footerRows - 3))
}

/** Docked settings panel with stable chrome and section tabs above the live footer. */
export function renderSettings(
  state: SettingsState,
  theme: Theme,
  width: number,
  height: number = 20,
  notice?: string,
): { lines: string[]; cursor: { row: number; column: number }; cursorVisible: boolean } {
  const items = tuiSettingItems(state.prefs, state.agent, state.features, state.plugins, state.editors, state.actions)
  const index = Math.max(0, Math.min(state.selected, Math.max(0, items.length - 1)))
  const viewState = index === state.selected ? state : { ...state, selected: index }
  const sections = settingSections(viewState)
  const section = selectedSection(viewState)
  const active = section.id
  const sectionStart = section.start
  const sectionEnd = section.end
  const sectionItems = items.slice(sectionStart, sectionEnd)
  const matches = state.search === undefined ? undefined : settingsMatches(state)
  const searchRows = matches === undefined ? 0 : 1
  const descriptionRows = height - searchRows >= 13 ? 2 : height - searchRows >= 10 ? 1 : 0
  type Row = { item: SettingItem; index: number; section?: string } | { group: string }
  let previousGroup: string | undefined
  const rows: readonly Row[] = matches ?? sectionItems.flatMap<Row>((item, offset) => {
    const heading = item.group !== undefined && item.group !== previousGroup ? [{ group: item.group }] : []
    previousGroup = item.group
    return [...heading, { item, index: sectionStart + offset }]
  })
  const viewportHeight = Math.max(1, height - 6 - descriptionRows - searchRows)
  const localSelection = rows.findIndex(row => 'item' in row && row.index === index)
  const visibleCount = Math.min(viewportHeight, rows.length)
  const start = Math.max(0, Math.min(
    localSelection - Math.floor(visibleCount / 2),
    rows.length - visibleCount,
  ))
  const visibleItems = rows.slice(start, start + visibleCount)
  const selected = matches?.length === 0 ? undefined : items[index]
  const lines = [topBorder(theme, width), renderSectionTabs(active, sections, theme, width)]
  let searchCursorColumn = 2
  if (matches !== undefined) {
    const queryText = state.search || theme.text('type to filter')
    const searchText = theme.text('Search: {query} · {count} matches', { query: queryText, count: matches.length })
    const prefix = theme.text('Search: {query} · {count} matches', { query: '\0', count: matches.length }).split('\0')[0] ?? ''
    searchCursorColumn = Math.min(Math.max(2, width - 3), 2 + visibleWidth(prefix + (state.search ?? '')))
    lines.push(framedRow(theme, searchText, width))
  }
  lines.push(divider(theme, width))
  const displayedItems = matches === undefined ? sectionItems : matches.map(entry => entry.item)
  const sampleItems = displayedItems.filter(item => item.sample !== undefined)
  const samplePrimary = sampleItems.length === 0 ? undefined
    : Math.max(...sampleItems.map(item => visibleWidth(item.rawLabel === true ? item.label : theme.text(item.label))))
  let cursorRow = SETTINGS_ITEM_ROW + searchRows
  for (let row = 0; row < viewportHeight; row += 1) {
    const entry = visibleItems[row]
    if (entry === undefined) {
      lines.push(framedRow(theme, row === 0 && matches?.length === 0 ? theme.fg('muted', theme.text('No matching settings')) : '', width))
      continue
    }
    if ('group' in entry) { lines.push(framedRow(theme, theme.fg('dim', truncateToWidth(` ─ ${theme.text(entry.group)}`, Math.max(1, width - 4))), width)); continue }
    const item = entry.item
    const selectedRow = entry.index === index
    if (selectedRow) cursorRow = lines.length
    const edge = start > 0 && row === 0 ? 'up'
      : start + visibleCount < rows.length && row === viewportHeight - 1 ? 'down' : undefined
    const rowItem = entry.section === undefined ? item
      : item.rawLabel === true
        ? { ...item, label: `${item.label} · ${theme.text(entry.section)}` }
        : { ...item, label: `${item.label} · ${entry.section}` }
    lines.push(framedRow(theme, renderSettingRow(
      rowItem,
      selectedRow,
      theme,
      Math.max(1, width - 4),
      edge,
      false,
      item.sample === undefined ? undefined : samplePrimary,
    ), width))
  }
  lines.push(divider(theme, width, selected === undefined ? undefined : theme.text(selected.behavior ?? 'Open to configure')))
  const description = selected === undefined ? '' : selected.rawDescription === true ? selected.description : theme.text(selected.description)
  const descriptionLines = wrapTextStable(description, Math.max(1, width - 8)).slice(0, descriptionRows)
  for (let row = 0; row < descriptionRows; row += 1) {
    const text = descriptionLines[row] ?? ''
    lines.push(framedRow(theme, text === '' ? '' : '  ' + theme.fg('muted', text), width))
  }
  const fullHint = matches !== undefined ? 'Type filter · ↑↓ select · ←→ change · Enter edit · Tab sections · Esc clear/back'
    : selected?.action !== undefined ? 'Enter open · Tab sections · / search · Esc back'
      : selected?.id.startsWith('plugin:') === true
        ? `${selected.values.length > 0 ? '←→ / Enter change' : 'Enter configure'} · Tab sections · / search${selected.resettable ? ' · Ctrl+R reset' : ''} · Esc back`
        : selected?.id.startsWith('statusItem:') === true
          ? 'Space show/hide · / search · Ctrl+R reset · Esc back'
          : selected?.resettable === false ? '←→ change · Tab sections · / search · Esc back' : settingsHints()
  const hints = notice !== undefined && notice !== ''
    ? theme.fg('accent', notice)
    : theme.fg('dim', theme.text(width < 60
      ? matches !== undefined ? 'Type filter · ↑↓ · Esc clear/back' : 'Tab sections · / search · Esc back'
      : fullHint))
  lines.push(framedRow(theme, hints, width), bottomBorder(theme, width))
  return {
    lines,
    cursor: matches !== undefined ? { row: 2, column: searchCursorColumn } : { row: cursorRow, column: 2 },
    cursorVisible: matches !== undefined,
  }
}

function renderSettingRow(
  item: SettingItem,
  selected: boolean,
  theme: Theme,
  width: number,
  edge?: 'up' | 'down',
  moving = false,
  primaryWidth?: number,
): string {
  // A colour value keeps its swatch tone only when the row is not selected;
  // selection has to win, or the reader cannot tell which row the cursor is on.
  const displayValue = item.id === 'uiLanguage'
    ? ({ auto: 'Auto', 'zh-CN': '简体中文', en: 'English' } as Record<string, string>)[item.value] ?? item.value
    : item.id.startsWith('statusItem:') ? item.value === 'shown' ? 'On' : 'Off'
      : item.value === 'on' ? 'On' : item.value === 'off' ? 'Off' : item.value
  const rawValue = moving ? theme.text('moving') : item.rawValue === true ? displayValue : theme.text(displayValue)
  const booleanTone = displayValue === 'On' ? 'success' as const : displayValue === 'Off' ? 'muted' as const : undefined
  const valueTone = selected ? undefined : (item.summaryTone ?? item.swatch ?? booleanTone)
  const row: ListRow = {
    label: item.rawLabel === true ? item.label : theme.text(item.label),
    ...(item.sample === undefined ? {} : { description: item.sample }),
    secondary: item.hidden === true,
    value: rawValue,
    ...(valueTone === undefined ? {} : { valueTone }),
  }
  return renderListRowWithValue(row, theme, width, primaryWidth ?? visibleWidth(row.label), {
    selected,
    ...(edge === undefined ? {} : { edge }),
    ...(moving ? { moving } : {}),
  })
}
