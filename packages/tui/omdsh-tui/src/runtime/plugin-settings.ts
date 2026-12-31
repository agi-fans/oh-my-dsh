/** Schema-driven configuration using path edits and revision-checked writes. */

import type { Context } from '@deepseek-ai/cordis'
import { randomUUID } from 'node:crypto'
import { isDeepStrictEqual } from 'node:util'
import { credentialRef } from '@deepseek-ai/dsh-credentials'
import type {} from '@deepseek-ai/dsh-llm'
import type { SettingsDescriptor, SettingsPathOp } from '@deepseek-ai/dsh-settings'
import z from '@deepseek-ai/schemastery'

import type { PluginSettingsEntry } from '../views/settings-list.ts'
import { editSettingsDraft } from './settings-draft.ts'
import { BTW_PRESET } from './btw-policy.ts'
import { accountSettingsEntry, openAccountSettings } from './account-settings.ts'
import { AUXILIARY_SETTINGS_ID, auxiliaryModelSettingsEntry, openAuxiliaryModelSettings } from './auxiliary-model-settings.ts'
import { CUA_SETTINGS_FIELDS, CUA_SETTINGS_ID, cuaSettingsEntry, openCuaSettings } from './cua-settings.ts'
import { FORGE_SETTINGS_ID, forgeSettingsEntry, openForgeSettings } from './forge-settings.ts'
import { MCP_MANAGER_NS, MCP_SETTINGS_ID, mcpSettingsEntry, openMcpSettings } from './mcp-settings.ts'
import { modelSettingsEntry, openModelSettings } from './model-settings.ts'
import { SUBAGENT_SETTINGS_FIELDS, openSubagentSettings, subagentSettingsEntry } from './subagent-settings.ts'
import { TIMELINE_SETTINGS_ID, openTimelineSettings, timelineSettingsEntry } from './timeline-settings.ts'
import { WEB_SETTINGS_FIELDS, openWebSettings, webSettingsEntry } from './web-settings.ts'
import { formatAgentPreset } from '../session/session-configuration.ts'
import type {} from '@deepseek-ai/dsh-agent-preset-registry'
import type {} from '@deepseek-ai/dsh-permission-presets'
import type { TuiPrompt, TuiService } from '../definition.ts'
import { resolveUiLanguage, uiText, uiTextScoped, type UiLanguage } from '../locale/index.ts'
import { preferencePaths } from './settings-preferences.ts'
import { isStatusItemId, resolveStatusBarConfig, statusItemVisible } from '../chrome/status-config.ts'

interface ProductForm {
  label: string
  section: NonNullable<PluginSettingsEntry['section']>
  subgroup?: string
  fields: Record<string, string>
  inline?: string
  effect?: string
  staged?: boolean
  behavior?: string
  help?: Record<string, string>
}

const SHELL_FORM: ProductForm = { label: 'Shell', section: 'tools', staged: true,
  effect: 'Default command timeout and output limit.',
  fields: { timeoutMs: 'Default timeout', maxOutputBytes: 'Output limit' },
  help: {
    timeoutMs: 'Used when a command has no explicit timeout. Accepts ms, s, m or h. Applies to new commands.',
    maxOutputBytes: 'Default in-memory limit for each output stream; overflow spills to a temporary file. A command can override its stdout limit. Accepts B, KB, KiB, MB, MiB, GB or GiB.',
  } }


// Presentation only: values, validation, inheritance and writes belong to each live schema.
const PRODUCT_FORMS: Record<string, ProductForm> = {
  permission: { label: 'Default access', behavior: 'Profile · Saves immediately · New sessions', section: 'general', subgroup: 'Session controls', fields: { defaultPreset: 'Default access' }, effect: 'Applies to new sessions only. Use /permission to change this session.' },
  'agent-preset-registry': { label: 'Default Agent preset', behavior: 'Profile · Saves immediately · New sessions', section: 'general', subgroup: 'Session controls', fields: { selectedDefault: 'Default Agent preset' }, effect: 'Applies to new sessions only. Use /agent to change a blank session.' },
  'agent-loop': { label: 'Parallel tool calls', behavior: 'Profile · Saves immediately · Next turn', section: 'tools', fields: { maxParallelToolCalls: 'Parallel tool calls' },
    effect: 'Max tool calls the agent can run at the same time in one step.',
    help: { maxParallelToolCalls: 'Maximum parallel-safe tool calls in one step. Other calls remain serial. Applies to subsequent tool batches; does not change subagent capacity.' } },
  bash: SHELL_FORM,
  pwsh: SHELL_FORM,
  'file-recovery': { label: 'File recovery snapshots', behavior: 'Profile · Saves immediately · Next turn', section: 'tools', fields: { enabled: 'Snapshots' }, inline: 'enabled', effect: 'Save file snapshots before each turn so you can undo edits with Alt+R.' },
  worktree: { label: 'Keep worktrees on archive', behavior: 'Profile · Saves immediately · Applies now', section: 'tools', fields: { retainOnArchive: 'Keep worktrees on archive' }, inline: 'retainOnArchive',
    effect: 'Keep session Git worktrees when archiving a session; turn off to delete clean ones.' },
  'tmux-context': { label: 'Terminal pane context', behavior: 'Profile · Saves immediately · Next turn', section: 'tools',
    fields: { enabled: 'Terminal pane context' }, inline: 'enabled',
    effect: 'Share your tmux, Herdr, or Zellij pane layout with the agent when it changes.' },
  'agent-team': { label: 'Agent team', behavior: 'Profile · Saves immediately · New sessions', section: 'agent',
    fields: { defaultEnabled: 'Agent team' }, inline: 'defaultEnabled',
    effect: 'Start new sessions with the shared /team task board enabled. Use /team for the current session.' },
  web: { label: 'Web providers', section: 'integrations', fields: { searchProvider: 'Search provider', fetchProvider: 'Fetch provider' },
    effect: 'Default: deepseek-search-api and deepseek-fetch-api. Fallbacks: deepseek-official (Messages) and http (local). With more than one provider installed, an empty value is ambiguous.' },
  'web-deepseek-api': { label: 'Web search · API', section: 'integrations',
    fields: { count: 'Results per search', searchBilling: 'Search billing', fetchBilling: 'Fetch billing', searchRequestsPerSecond: 'Search rate limit', sendOriginalQuestion: 'Send original question', searchBaseURL: 'Search endpoint', searchApiKeyEnv: 'Search API key reference', fetchBaseURL: 'Fetch endpoint', fetchApiKeyEnv: 'Fetch API key reference' },
    effect: 'Default search and fetch provider: one direct DeepSeek API request without an auxiliary model turn, billed to the selected account or API key.' },
  'web-search-deepseek': { label: 'Web search · Messages', section: 'integrations',
    fields: { maxTokens: 'Token limit', maxUses: 'Search limit', apiKey: 'API key', apiKeyEnv: 'API key reference', baseURL: 'Endpoint', model: 'Model', apiVersion: 'API version' },
    effect: 'Fallback search provider: one auxiliary Messages turn. Select it under Web providers.' },
}

// Already represented by dedicated controls, or accepted solely for migration.
const DEDICATED_FIELDS: Record<string, readonly string[]> = {
  tui: ['uiLanguage', 'theme', 'colors', 'motion', 'mathMode', 'mermaidMode', 'hideThinking', 'showFileChanges', 'foldedReplies', 'transcriptView', 'collapseTiming', 'performanceUsage', 'editor', 'terminalTitle', 'terminalState', 'busyEnter', 'pasteProtection', 'copyOnSelect', 'mouseInteraction', 'checkUpdates', 'startupChangelog', 'notifications', 'notificationFocus', 'notificationThreshold', 'statusBar', 'foldDensity', 'expandTools', 'statusPreset'],
  'agent-behavior': ['language'],
  // A deployment without the working-directory service may still set these in
  // its profile; normal sessions always run in the Session's current directory.
  bash: ['cwd'],
  pwsh: ['cwd'],
  [MCP_MANAGER_NS]: ['servers'],
}

/** Built-in host/model namespaces owned by dedicated non-plugin settings surfaces. */
const DEDICATED_CUSTOM_PAGES = new Set([
  'tui', 'agent-behavior', 'permission', 'agent-preset-registry',
  'llm-deepseek', 'llm-deepseek-account', 'llm-pi-ai', 'agent-default-model',
  'auxiliary-model', 'auxiliary-model-session-title', 'auxiliary-model-timeline-report', 'auxiliary-model-auto-review',
])

/** A failed user action needs acknowledgement before its covering form reopens. */
export async function showSettingsError(tui: Pick<TuiService, 'notice' | 'prompt'>, detail: string, signal?: AbortSignal): Promise<void> {
  if (signal?.aborted) return
  tui.notice(detail, { level: 'error' })
  await tui.prompt({ localize: true, title: 'Settings', question: 'Could not change configuration', detail,
    options: [{ label: 'Return to settings' }], allowCustom: false, notify: false,
    ...(signal === undefined ? {} : { signal }) })
}

export interface ConfigField {
  path: string[]
  schema: z
  secret: boolean
  /** Compound values containing secrets must be edited through their owner's form. */
  protected: boolean
}

function containsSecret(schema: z, seen = new Set<z>()): boolean {
  if (seen.has(schema)) return false
  seen.add(schema)
  return schema.meta.role === 'secret' || [schema.inner, ...schema.list ?? [], ...Object.values(schema.dict ?? {})]
    .some(child => child !== undefined && containsSecret(child, seen))
}

/** Flatten ordinary objects while retaining arrays and unions as atomic fields. */
export function configFields(schema: z, path: string[] = []): ConfigField[] {
  if (schema.meta.hidden || schema.meta.disabled || schema.meta.badges?.some(badge => badge.text === 'deprecated')) return []
  if (schema.type === 'object') return Object.entries(schema.dict ?? {}).flatMap(([key, child]) => configFields(child, [...path, key]))
  if (schema.type === 'intersect') return (schema.list ?? []).flatMap(child => configFields(child, path))
  if (path.length === 0) return []
  const secret = schema.meta.role === 'secret'
  return [{ path, schema, secret, protected: !secret && containsSecret(schema) }]
}

export function configValue(value: unknown, path: readonly string[]): unknown {
  for (const key of path) {
    if (value === null || typeof value !== 'object') return undefined
    value = (value as Record<string, unknown>)[key]
  }
  return value
}

function hasOverride(value: unknown, path: readonly string[]): boolean {
  for (const key of path) {
    if (value === null || typeof value !== 'object' || !Object.hasOwn(value, key)) return false
    value = (value as Record<string, unknown>)[key]
  }
  return true
}

function display(value: unknown): string {
  return value === undefined ? 'not set' : typeof value === 'string' ? value : JSON.stringify(value)
}

function scoped(language: UiLanguage, source: string, values?: Readonly<Record<string, string | number>>): string {
  return uiTextScoped(language, 'plugin-settings', source, values)
}

function displayValue(value: unknown, language: UiLanguage): string {
  return value === undefined ? scoped(language, 'not set') : display(value)
}

function fieldValueLabel(field: ConfigField, value: unknown, human: boolean, language: UiLanguage): string {
  if (human) return typeof value === 'boolean' ? uiText(language, value ? 'On' : 'Off') : fieldDisplay(field, value)
  return displayValue(value, language)
}

function credentialPath(field: ConfigField, fields: ConfigField[]): string[] | undefined {
  const path = [...field.path.slice(0, -1), 'apiKeyEnv']
  return field.secret && field.path.at(-1) === 'apiKey' && fields.some(item => item.path.join('.') === path.join('.')) ? path : undefined
}

function fieldSummary(section: SettingsDescriptor, field: ConfigField, fields: ConfigField[], human = false, language: UiLanguage = 'en'): string {
  const refPath = credentialPath(field, fields)
  const reference = refPath === undefined ? undefined : configValue(section.value, refPath)
  const inline = section.secrets?.find(secret => secret.path.join('.') === field.path.join('.'))?.set
  const value = field.secret
    ? `${scoped(language, 'secret')} · ${inline ? scoped(language, 'configured') : typeof reference === 'string' && reference !== '' ? scoped(language, 'credential reference configured') : scoped(language, 'not set')}`
    : field.protected ? `${scoped(language, 'protected')} · ${scoped(language, 'use /login or the owner configuration')}`
      : fieldValueLabel(field, configValue(section.value, field.path), human, language)
  const override = hasOverride(section.user, field.path) || refPath !== undefined && hasOverride(section.user, refPath)
  return `${value} · ${override ? scoped(language, 'profile override') : scoped(language, 'inherited')}`
}

function fieldHelp(field: ConfigField): string | undefined {
  const help = field.schema.meta.description
  return typeof help === 'string' && help !== '' ? help : undefined
}

export function parseConfigValue(field: ConfigField, text: string): unknown {
  const value: unknown = field.schema.type === 'string' ? text : JSON.parse(text)
  field.schema(value)
  return value
}

const list = { presentation: 'card' as const, allowCustom: false, notify: false }

function constantValues(field: ConfigField): unknown[] | undefined {
  return field.schema.type === 'boolean' ? [true, false] : field.schema.type === 'union'
    && field.schema.list?.every(child => child.type === 'const') ? field.schema.list.map(child => child.value) : undefined
}

function choiceLabel(value: unknown): string {
  return typeof value === 'boolean' ? value ? 'On' : 'Off' : display(value)
}

/** Human units are presentation only; owner schemas still validate the stored numbers. */
export function fieldDisplay(field: ConfigField, value: unknown): string {
  if (value === undefined || value === null) return '—'
  if (typeof value === 'boolean') return choiceLabel(value)
  if (typeof value !== 'number') return display(value)
  const name = field.path.at(-1) ?? ''
  if (name.endsWith('Ms')) return value !== 0 && value % 60_000 === 0 ? `${value / 60_000}m` : value !== 0 && value % 1000 === 0 ? `${value / 1000}s` : `${value}ms`
  if (name.endsWith('Bytes')) {
    for (const [unit, factor] of [['GiB', 1024 ** 3], ['MiB', 1024 ** 2], ['KiB', 1024], ['GB', 1000 ** 3], ['MB', 1000 ** 2], ['KB', 1000]] as const) if (value !== 0 && value % factor === 0) return `${value / factor} ${unit}`
    return `${value} B`
  }
  return display(value)
}

function parseProductValue(field: ConfigField, text: string): unknown {
  if (field.schema.type === 'number') {
    const match = /^\s*(\d+(?:\.\d+)?)\s*([a-z]+)\s*$/iu.exec(text)
    const factors: Record<string, number> = (field.path.at(-1) ?? '').endsWith('Ms') ? { ms: 1, s: 1000, m: 60_000, h: 3_600_000 }
      : (field.path.at(-1) ?? '').endsWith('Bytes') ? { b: 1, kb: 1000, mb: 1000 ** 2, gb: 1000 ** 3, kib: 1024, mib: 1024 ** 2, gib: 1024 ** 3 } : {}
    const factor = match === null ? undefined : factors[match[2]!.toLowerCase()]
    if (match !== null && factor !== undefined) { const value = Number(match[1]) * factor; field.schema(value); return value }
  }
  return parseConfigValue(field, text)
}

const SHELL_NUMERIC_FIELDS: ReadonlySet<string> = new Set(['timeoutMs', 'maxTimeoutMs', 'maxOutputBytes', 'maxSpillBytes', 'graceMs'])

/** Validate Shell executor fields consistently from curated forms and advanced plugin entries. */
function validateShellFieldValue(ns: string, field: Pick<ConfigField, 'path'>, value: unknown): void {
  if (ns !== 'bash' && ns !== 'pwsh') return
  const key = field.path.length === 1 ? field.path[0] : undefined
  if (key === undefined || !SHELL_NUMERIC_FIELDS.has(key)) return
  if (typeof value !== 'number' || !Number.isFinite(value) || value <= 0) throw new Error('Enter a positive finite number.')
  if (key === 'graceMs' && value > 2_147_483_647) throw new Error('Shutdown grace must not exceed 2147483647 ms.')
}

/** Curated product settings shown in `/settings`. Never dumps raw plugin schemas. */
export function pluginSettingsEntries(ctx: Context): PluginSettingsEntry[] {
  const language = resolveUiLanguage(ctx.tui.prefs?.().uiLanguage)
  const t = (text: string, values?: Readonly<Record<string, string | number>>): string => uiText(language, text, values)
  // `ctx.settings.describe()` re-reads and composes profile overlays synchronously;
  // snapshot once and share across every settings-entry builder.
  const sections = ctx.settings.describe({ redactSecrets: true })
  const cuaEntries = cuaSettingsEntry(ctx, sections)
  const webEntries = webSettingsEntry(ctx, sections)
  const subagentEntries = subagentSettingsEntry(ctx, sections)
  const forgeEntries = forgeSettingsEntry(ctx, sections)
  const timelineEntries = timelineSettingsEntry(ctx, sections)
  const entries: PluginSettingsEntry[] = sections.flatMap(section => {
    const fields = configFields(new z(section.schema as Partial<z>))
    const ns = String(section.ns)
    const cuaOwned = cuaEntries.length > 0 && Object.hasOwn(CUA_SETTINGS_FIELDS, ns)
    const webOwned = webEntries.length > 0 && Object.hasOwn(WEB_SETTINGS_FIELDS, ns)
    const subagentOwned = subagentEntries.length > 0 && Object.hasOwn(SUBAGENT_SETTINGS_FIELDS, ns)
    const form = !cuaOwned && !subagentOwned && !webOwned && Object.hasOwn(PRODUCT_FORMS, ns) ? PRODUCT_FORMS[ns] : undefined
    if (form === undefined) return []
    const paths = fields.map(field => field.path.join('.'))
    const owned = paths.filter(path => Object.hasOwn(form.fields, path))
    if (owned.length === 0) return []
    const writable = ctx.settings.writable ? 'Edits apply live to this profile.' : 'This profile is read-only.'
    const formEffect = ctx.settings.writable && form.staged ? 'Edit the draft, then Apply to save.' : writable
    const defaultPreset = ctx.get('agentPresets')?.defaultId
    const summary = (ns === 'agent-preset-registry' ? (defaultPreset === undefined ? undefined : formatAgentPreset(defaultPreset)) : ns === 'permission' ? ctx.get('permissionPresets')?.defaultPreset : undefined) ?? fields.filter(field => owned.includes(field.path.join('.')) && !field.secret && !field.protected
      && configValue(section.value, field.path) !== undefined).slice(0, 2)
      .map(field => Array.isArray(configValue(section.value, field.path)) ? `${(configValue(section.value, field.path) as unknown[]).length} selected` : fieldDisplay(field, configValue(section.value, field.path))).join(' · ')
    const field = fields.find(field => field.path.join('.') === form.inline)
    const values = field === undefined || field.secret || field.protected ? undefined : constantValues(field)
    // A field with a schema default is already in effect, so the row shows that
    // value rather than "not set": the reader's choice is what the schema says it
    // is, and an unset override is not a third state.
    const effective = field === undefined ? undefined
      : configValue(section.value, field.path) ?? field.schema.meta.default
    const inline = field === undefined || values === undefined || values.length === 0 ? undefined : {
      path: field.path, revision: section.revision, value: choiceLabel(effective),
      choices: ctx.settings.writable ? values.map(value => ({ label: choiceLabel(value), value: JSON.stringify(value) })) : [],
    }
    const summaryTone = inline === undefined ? undefined
      : inline.value === 'On' ? 'success' as const
        : inline.value === 'Off' ? 'muted' as const : undefined
    return [{
      id: ns, namespace: ns, label: t(form.label), rawLabel: true, rawDescription: true,
      section: form.section, fields: owned,
      ...(inline === undefined ? { rawValue: true } : { inline }),
      ...(summaryTone === undefined ? {} : { summaryTone }),
      ...(form.subgroup === undefined ? {} : { subgroup: form.subgroup }),
      behavior: !ctx.settings.writable ? 'Profile · Read only' : form.behavior ?? (form.staged ? 'Profile · Apply to save' : 'Profile · Saves on confirmation'),
      summary, keywords: Object.values(form.fields), rawKeywords: owned,
      description: form.effect !== undefined
        ? `${t(form.effect)}${ctx.settings.writable ? '' : ` ${t('This profile is read-only.')}`}`
        : t(formEffect),
    }]
  })
  return [
    ...entries,
    ...cuaEntries,
    ...accountSettingsEntry(ctx),
    ...auxiliaryModelSettingsEntry(ctx, sections),
    ...modelSettingsEntry(ctx, sections),
    ...mcpSettingsEntry(ctx, sections),
    ...webEntries,
    ...subagentEntries,
    ...forgeEntries,
    ...timelineEntries,
  ]
}

/**
 * Full raw plugin configuration entries for `/plugins` (`Configure plugins`,
 * bundle `Settings`, component `Open settings`, and `Plugin entries`).
 * Exposes every live schema field of each configurable plugin namespace,
 * including fields also surfaced through curated `/settings` forms and
 * custom-page (`autoGenerate: false`) plugin namespaces.
 */
export function rawPluginSettingsEntries(ctx: Context): PluginSettingsEntry[] {
  const language = resolveUiLanguage(ctx.tui.prefs?.().uiLanguage)
  const t = (text: string, values?: Readonly<Record<string, string | number>>): string => uiText(language, text, values)
  const s = (text: string, values?: Readonly<Record<string, string | number>>): string => scoped(language, text, values)
  const sections = ctx.settings.describe({ redactSecrets: true })
  const writable = ctx.settings.writable ? 'Edits apply live to this profile.' : 'This profile is read-only.'
  return sections.flatMap(section => {
    const ns = String(section.ns)
    if (DEDICATED_CUSTOM_PAGES.has(ns)) return []
    const fields = configFields(new z(section.schema as Partial<z>))
    const dedicated = Object.hasOwn(DEDICATED_FIELDS, ns) ? DEDICATED_FIELDS[ns] ?? [] : []
    const paths = fields
      .map(field => field.path.join('.'))
      .filter(path => !dedicated.some(claim => path === claim || path.startsWith(`${claim}.`)))
    if (paths.length === 0) return []
    return [{
      id: `raw:${ns}`,
      namespace: ns,
      rawLabel: true,
      rawDescription: true,
      rawValue: true,
      label: ns,
      section: 'advanced' as const,
      subgroup: 'Plugin configuration',
      fields: paths,
      behavior: ctx.settings.writable ? 'Profile · Saves on confirmation' : 'Profile · Read only',
      summary: s('{count} fields', { count: paths.length }),
      summaryTone: 'muted' as const,
      keywords: [],
      rawKeywords: paths,
      description: `${s('{count} fields', { count: paths.length })} · ${t(writable)}`,
    }]
  })
}

/** Write the displayed snapshot's revision; a concurrent change must never be silently overwritten. */
export async function setSettingsEntry(ctx: Context, entry: PluginSettingsEntry, choice: string, signal: AbortSignal): Promise<void> {
  signal.throwIfAborted()
  const inline = entry.inline
  if (!ctx.settings.writable) throw new Error('This profile is read-only.')
  if (entry.namespace === undefined || inline === undefined || !inline.choices.some(item => item.value === choice)) throw new Error('This setting is no longer editable. Refresh and retry.')
  const section = ctx.settings.describe({ redactSecrets: true }).find(item => item.ns === entry.namespace)
  if (section === undefined || section.revision !== inline.revision) throw new Error('Configuration changed. Refresh and retry.')
  const form = Object.hasOwn(PRODUCT_FORMS, entry.namespace) ? PRODUCT_FORMS[entry.namespace] : undefined
  const field = configFields(new z(section.schema as Partial<z>)).find(field => field.path.join('.') === inline.path.join('.') && field.path.join('.') === form?.inline)
  if (field === undefined || field.secret || field.protected) throw new Error('This setting is no longer editable. Refresh and retry.')
  await saveValue(ctx, section, field, parseConfigValue(field, choice))
  ctx.tui.notice(`${form?.fields[field.path.join('.')] ?? entry.label}: saved.`, { transient: true })
}

/** Route a product row or raw plugin row to its owner; installation remains in /plugins. */
export async function editSettingsEntry(
  ctx: Context,
  id: string,
  signal: AbortSignal,
  resetOnly = false,
): Promise<void> {
  if (id === CUA_SETTINGS_ID) { await openCuaSettings(ctx, signal); return }
  if (id === FORGE_SETTINGS_ID) { await openForgeSettings(ctx, signal); return }
  if (id === TIMELINE_SETTINGS_ID) { await openTimelineSettings(ctx, signal); return }
  if (id === 'subagents:settings') { await openSubagentSettings(ctx, signal, resetOnly); return }
  if (id === 'web:settings') { await openWebSettings(ctx, signal); return }
  if (id === MCP_SETTINGS_ID) { await openMcpSettings(ctx, signal, resetOnly); return }
  if (id === 'account:deepseek') { await openAccountSettings(ctx, signal); return }
  if (id === AUXILIARY_SETTINGS_ID) { await openAuxiliaryModelSettings(ctx, signal, resetOnly); return }
  if (id === 'models:providers') { await openModelSettings(ctx, signal); return }
  if (id.startsWith('raw:')) {
    const rawEntry = rawPluginSettingsEntries(ctx).find(entry => entry.id === id)
    if (rawEntry?.namespace === undefined) return
    await editPluginSettings(ctx, rawEntry.namespace, signal, rawEntry.fields, undefined, resetOnly)
    return
  }
  const entry = pluginSettingsEntries(ctx).find(entry => entry.id === id)
  if (entry?.namespace === undefined) return
  const form = PRODUCT_FORMS[entry.namespace]
  if (form?.staged) {
    const section = ctx.settings.describe({ redactSecrets: true }).find(section => section.ns === entry.namespace)
    if (section === undefined) return
    const fields = configFields(new z(section.schema as Partial<z>)).filter(field => entry.fields?.includes(field.path.join('.')) && !field.secret && !field.protected)
    await editSettingsDraft(ctx, section, form.label, fields.map(field => {
      const key = field.path[0]!
      return { key, label: form.fields[key]!, help: form.help?.[key] ?? '', defaultValue: field.schema.meta.default,
        parse: (raw: string) => parseProductValue(field, raw), format: (value: unknown) => fieldDisplay(field, value),
        validate: (value: unknown) => {
          field.schema(value)
          // The published Shell schema is broader than the executor's runtime
          // checks. Reject unusable drafts before they can break the next command.
          if (form === SHELL_FORM) validateShellFieldValue(section.ns, field, value)
        } }
    }), signal, resetOnly)
    return
  }
  await editPluginSettings(ctx, entry.namespace, signal, entry.fields, form, resetOnly)
}

/** Restore only the chosen owner fields, fenced to the configuration shown by the confirmation. */
export async function resetSettingsControl(
  ctx: Context,
  id: string,
  entry: PluginSettingsEntry | undefined,
  signal: AbortSignal,
  label = entry?.label ?? id,
): Promise<void> {
  if (entry !== undefined && entry.inline === undefined) { await editSettingsEntry(ctx, entry.id, signal, true); return }
  const ns = entry?.namespace ?? (id === 'agentLanguage' ? 'agent-behavior' : 'tui')
  const paths = entry?.inline === undefined ? id === 'agentLanguage' ? [['language']] : preferencePaths(id) : [[...entry.inline.path]]
  const item = id.startsWith('statusItem:') ? id.slice('statusItem:'.length) : undefined
  if (paths === undefined && !isStatusItemId(item) || !ctx.settings.writable) throw new Error('This setting cannot be restored in this profile.')
  const section = ctx.settings.describe({ redactSecrets: true }).find(section => section.ns === ns)
  if (section === undefined || entry?.inline !== undefined && section.revision !== entry.inline.revision) throw new Error('Configuration changed. Refresh and retry.')
  const revision = section.revision
  const fields = configFields(new z(section.schema as Partial<z>))
  const status = resolveStatusBarConfig(configValue(section.base, ['statusBar']) as never, configValue(section.base, ['statusPreset']) as never)
  const language = resolveUiLanguage(ctx.tui.prefs?.().uiLanguage)
  const t = (text: string, values?: Readonly<Record<string, string | number>>): string => uiText(language, text, values)
  const s = (text: string, values?: Readonly<Record<string, string | number>>): string => scoped(language, text, values)
  const inherited = isStatusItemId(item) ? s(statusItemVisible(status, item) ? 'Shown' : 'Hidden')
    : id === 'statusReset' ? [
      s('Context: {value}', { value: s(status.contextStyle) }),
      s('Telemetry: {count} items', { count: status.groups.length }),
      s('Header: {count} items', { count: status.meta.length }),
    ].join('\n') : paths!.map(path => {
    let value = configValue(section.base, path)
    if (path[0] === 'statusBar') value = configValue(status, path.slice(1))
    const field = fields.find(field => field.path.join('.') === path.join('.'))
    if (value === undefined) value = field?.schema.meta.default
    return `${path[0] === 'statusBar' && path.length === 1 ? s('Layout') : t(label)}: ${displayValue(value, language)}`
  }).join('\n')
  const detail = `${inherited}`
  const choice = await ctx.tui.prompt({ title: t('Reset to default'), question: t('Reset {label} to default?', { label: t(label) }),
    detail, options: [{ label: t('Reset to default'), value: 'restore' }], allowCustom: false, notify: false, signal })
  if (choice !== 'restore' || signal.aborted) return
  if (entry?.inline !== undefined) {
    const field = configFields(new z(section.schema as Partial<z>)).find(field => field.path.join('.') === entry.inline!.path.join('.'))
    if (field === undefined || field.secret || field.protected) throw new Error('This setting is no longer editable.')
  }
  const changes: SettingsPathOp[] = paths?.map(path => ({ op: 'unset', path })) ?? []
  if (isStatusItemId(item)) {
    for (const field of ['hidden', 'shown']) {
      const path = ['statusBar', field]
      const override = configValue(section.user, path)
      if (!Array.isArray(override)) continue
      const base = configValue(section.base, path)
      const inherited = Array.isArray(base) ? base : []
      const restore = inherited.includes(item)
      if (override.includes(item) === restore) continue
      const next = override.filter(value => value !== item)
      if (restore) next.push(item)
      changes.push(isDeepStrictEqual(next, inherited) ? { op: 'unset', path } : { op: 'set', path, value: next })
    }
  }
  if (changes.length > 0) await ctx.settings.mutate(ns, changes, revision)
  ctx.tui.notice(s('Reset to default.'), { transient: true })
}

export async function editPluginSettings(ctx: Context, ns: string, signal: AbortSignal, allowedFields?: readonly string[], presentation?: Pick<ProductForm, 'label' | 'fields'>, resetOnly = false): Promise<void> {
  let focusedPath: string | undefined
  const directField = presentation !== undefined && allowedFields?.length === 1 && ['permission', 'agent-preset-registry', 'agent-loop'].includes(ns)
  while (!signal.aborted) {
    // Re-read after every write; never carry a stale editor into another field.
    const descriptor = ctx.settings.describe({ redactSecrets: true }).find(item => item.ns === ns)
    if (descriptor === undefined) { await showSettingsError(ctx.tui, `No editable configuration for ${ns}.`, signal); return }
    const section = { ...descriptor }
    const language = resolveUiLanguage(ctx.tui.prefs?.().uiLanguage)
    const t = (text: string, values?: Readonly<Record<string, string | number>>): string => uiText(language, text, values)
    const s = (text: string, values?: Readonly<Record<string, string | number>>): string => scoped(language, text, values)
    const fields = configFields(new z(section.schema as Partial<z>)).filter(field => allowedFields === undefined || allowedFields.includes(field.path.join('.')))
    const currentIndex = fields.findIndex(field => field.path.join('.') === focusedPath)
    const fieldLabel = (field: ConfigField): string => {
      const product = presentation?.fields[field.path.join('.')]
      return product === undefined ? field.path.join('.') : t(product)
    }
    const title = presentation?.label === undefined ? String(section.ns) : t(presentation.label)
    const fieldOptions = (): NonNullable<TuiPrompt['options']> => fields.map((field, index) => {
      const help = fieldHelp(field)
      const refPath = credentialPath(field, fields)
      const override = hasOverride(section.user, field.path) || refPath !== undefined && hasOverride(section.user, refPath)
      return {
        label: fieldLabel(field), value: String(index),
        badge: { label: fieldSummary(section, field, fields, presentation !== undefined, language), tone: override ? 'warning' as const : 'muted' as const },
        ...(help === undefined ? {} : { preview: help }),
      }
    })
    let selected = directField && !resetOnly ? '0'
      : resetOnly && fields.length === 1 ? '0'
        : await ctx.tui.prompt({ ...list, filterable: fields.length > 6, ...(currentIndex < 0 ? {} : { initialValue: String(currentIndex) }), title,
          question: t(resetOnly ? 'Reset which setting?' : 'Choose a setting'),
          options: fieldOptions().concat(presentation !== undefined && !resetOnly
            ? [{ label: t('Reset to default'), value: 'restore', group: t('Actions') }]
            : []), dismissLabel: t('Back'), signal })
    if (selected === null) break
    const restore = resetOnly || selected === 'restore'
    if (selected === 'restore') {
      selected = fields.length === 1 ? '0' : await ctx.tui.prompt({ ...list, filterable: fields.length > 6, title, question: t('Reset which setting?'),
        options: fieldOptions(), dismissLabel: t('Back'), signal })
    }
    if (selected === null || signal.aborted) continue
    const field = fields[Number(selected)]
    if (field === undefined || field.protected) continue
    focusedPath = field.path.join('.')
    if (!ctx.settings.writable) { await showSettingsError(ctx.tui, 'This profile is read-only.', signal); continue }
    const label = fieldLabel(field)
    const action = presentation !== undefined && !restore ? 'set' : await ctx.tui.prompt({
      title: label,
      question: t(restore ? 'Reset to default?' : 'Edit or reset'),
      detail: field.secret
        ? t('Secret values are hidden. Reset removes this profile’s saved key.')
        : [
          s('Current: {value}', { value: fieldValueLabel(field, configValue(section.value, field.path), presentation !== undefined, language) }),
          s('Default: {value}', { value: fieldValueLabel(field, configValue(section.base, field.path) ?? field.schema.meta.default, presentation !== undefined, language) }),
        ].join(' · '),
      options: [...(restore ? [] : [{ label: t('Set value'), value: 'set' }]), { label: t('Reset to default'), value: 'reset' }],
      allowCustom: false, notify: false, signal,
    })
    if (action === null || signal.aborted) continue
    try {
      if (action === 'reset') {
        const refPath = credentialPath(field, fields)
        await ctx.settings.mutate(ns, [{ op: 'unset', path: field.path }, ...(refPath === undefined ? [] : [{ op: 'unset' as const, path: refPath }])], section.revision)
      }
      else if (section.ns === 'permission' && field.path.join('.') === 'defaultPreset') {
        const permissions = ctx.get('permissionPresets')
        if (permissions === undefined) throw new Error('Permission presets are unavailable.')
        const catalog = permissions.catalog()
        const chosen = await ctx.tui.prompt({ ...list, filterable: catalog.defaultOptions.length > 6, title: label, question: t('Choose access for new sessions'),
          detail: t('The current session keeps its access level.'), initialValue: catalog.defaultPreset,
          options: catalog.defaultOptions.map(option => ({
            label: t(option.name), value: option.value,
            preview: option.description === undefined ? option.value : t(option.description),
          })), dismissLabel: t('Back'), signal })
        if (chosen === null || signal.aborted) return
        if (!permissions.catalog().defaultOptions.some(option => option.value === chosen)) throw new Error('That default access level is unavailable.')
        await saveValue(ctx, section, field, chosen)
      }
      else if (section.ns === 'agent-preset-registry' && field.path.join('.') === 'selectedDefault') {
        const registry = ctx.get('agentPresets')
        if (registry === undefined) throw new Error('Agent presets are unavailable.')
        const presets = (await registry.list()).filter(preset => preset.broken === undefined && preset.id !== BTW_PRESET)
        const chosen = await ctx.tui.prompt({ ...list, filterable: presets.length > 6, title: label, question: t('Choose the default for new sessions'),
          detail: t('Existing sessions keep their preset.'), ...(registry.defaultId === undefined ? {} : { initialValue: registry.defaultId }),
          options: presets.map(preset => ({
            label: preset.name ?? formatAgentPreset(preset.id), value: preset.id,
            preview: preset.description ?? preset.id,
          })), dismissLabel: t('Back'), signal })
        if (chosen === null || signal.aborted) return
        if (!presets.some(preset => preset.id === chosen)) throw new Error('That Agent preset is unavailable.')
        await saveValue(ctx, section, field, chosen)
      }
      else {
        const constants = constantValues(field)
        const current = configValue(section.value, field.path)
        const unitHelp = field.schema.type !== 'number' ? '' : (field.path.at(-1) ?? '').endsWith('Ms') ? 'Use milliseconds, or units such as 30s and 2m.'
          : (field.path.at(-1) ?? '').endsWith('Bytes') ? 'Use bytes, or units such as 512 KiB and 2 MiB.' : ''
        const question = field.schema.type === 'string' || presentation !== undefined && field.schema.type === 'number'
          ? t('Enter a value') : constants === undefined ? t('Enter a JSON value') : t('Choose a value')
        const detail = presentation === undefined ? field.schema.toString() : [
          s('Current: {value}', { value: fieldValueLabel(field, current, true, language) }),
          field.schema.meta.description,
          unitHelp,
        ].filter(Boolean).join('\n')
        const text = await ctx.tui.prompt({ title: label, question,
          ...(field.secret ? {} : { detail }), secret: field.secret,
          ...(constants === undefined ? { submitLabel: t('save') } : {}),
          ...(field.secret ? {} : constants === undefined ? { initialInput: current === undefined ? '' : presentation !== undefined && field.schema.type === 'number' ? fieldDisplay(field, current) : field.schema.type === 'string' ? String(current) : JSON.stringify(current) }
            : { initialValue: JSON.stringify(current) }),
          ...(constants === undefined ? { allowCustom: true } : { allowCustom: false, options: constants.map(value => ({
            label: presentation !== undefined && typeof value === 'boolean' ? t(value ? 'On' : 'Off') : display(value),
            value: JSON.stringify(value),
          })) }), notify: false, signal })
        if (text === null || signal.aborted) { if (directField) return; continue }
        const value = presentation === undefined ? parseConfigValue(field, text) : parseProductValue(field, text)
        await saveValue(ctx, section, field, value)
      }
      ctx.tui.notice(`${presentation === undefined ? `${ns}.${field.path.join('.')}` : label}: ${s(action === 'reset' ? 'reset to default' : 'saved')}.`, { transient: true })
      if (directField && !resetOnly) return
      if (resetOnly && fields.length === 1) return
    } catch (error) {
      // Secret validation messages may echo their input.
      await showSettingsError(ctx.tui, field.secret ? 'Could not save the secret. Refresh the field and check its format or credential storage.' : error instanceof Error ? error.message : String(error), signal)
    }
  }
}

async function saveValue(ctx: Context, section: SettingsDescriptor, field: ConfigField, value: unknown): Promise<void> {
  validateShellFieldValue(section.ns, field, value)
  const fields = configFields(new z(section.schema as Partial<z>))
  const envPath = credentialPath(field, fields)
  if (envPath !== undefined) {
    // Persist the key through Harness credentials; the profile holds only the
    // reference. A fresh slot avoids changing an existing key if the fenced
    // profile write loses a race after credential storage finishes.
    if (ctx.settings.describe({ redactSecrets: true }).find(item => item.ns === section.ns)?.revision !== section.revision) throw new Error('Configuration changed. Refresh and retry.')
    const ref = credentialRef(`OMDSH_${[section.ns, ...field.path.slice(0, -1)].join('_').toUpperCase().replace(/[^A-Z0-9]+/gu, '_')}_API_KEY_${randomUUID().replace(/-/gu, '').toUpperCase()}`)
    await ctx.credentials.set(ref, String(value))
    try {
      await ctx.settings.mutate(section.ns, [{ op: 'unset', path: field.path }, { op: 'set', path: envPath, value: String(ref) }], section.revision)
    } catch (error) { await ctx.credentials.unset(ref); throw error }
  } else await ctx.settings.mutate(section.ns, [{ op: 'set', path: field.path, value }], section.revision)
}
