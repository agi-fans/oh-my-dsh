/** Schema-driven configuration using path edits and revision-checked writes. */

import type { Context } from '@deepseek-ai/cordis'
import { randomUUID } from 'node:crypto'
import { isDeepStrictEqual } from 'node:util'
import { credentialRef } from '@deepseek-ai/dsh-credentials'
import type {} from '@deepseek-ai/dsh-llm'
import type { SettingsDescriptor, SettingsPathOp } from '@deepseek-ai/dsh-settings'
import type { BundleInfo } from '@deepseek-ai/dsh-plugin-manager'
import z from '@deepseek-ai/schemastery'

import type { PluginSettingsEntry } from '../views/settings-list.ts'
import { editSettingsDraft } from './settings-draft.ts'
import { BTW_PRESET } from './btw-policy.ts'
import { accountSettingsEntry, openAccountSettings } from './account-settings.ts'
import { CUA_SETTINGS_FIELDS, CUA_SETTINGS_ID, cuaSettingsEntry, openCuaSettings } from './cua-settings.ts'
import { MCP_MANAGER_NS, MCP_SETTINGS_ID, mcpSettingsEntry, openMcpSettings } from './mcp-settings.ts'
import { modelSettingsEntry, openModelSettings } from './model-settings.ts'
import { SUBAGENT_SETTINGS_FIELDS, openSubagentSettings, subagentSettingsEntry } from './subagent-settings.ts'
import { WEB_SETTINGS_FIELDS, openWebSettings, webSettingsEntry } from './web-settings.ts'
import { formatAgentPreset } from '../session/session-configuration.ts'
import type {} from '@deepseek-ai/dsh-agent-preset-registry'
import type {} from '@deepseek-ai/dsh-permission-presets'
import type { TuiDocumentPosition, TuiPrompt, TuiService } from '../definition.ts'
import { externalAgentDiagnostic, externalAgentGuide, externalAgentSummary } from '../session/external-agents.ts'
import { resolveUiLanguage, uiText, uiTextScoped, type UiLanguage } from '../locale/index.ts'
import { readReference } from './reference-reader.ts'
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
  fields: { timeoutMs: 'Default timeout', maxTimeoutMs: 'Maximum timeout', maxOutputBytes: 'Output limit', maxSpillBytes: 'Retained output limit', graceMs: 'Shutdown grace' },
  help: {
    timeoutMs: 'Used when a command has no explicit timeout, capped by Maximum timeout. Accepts ms, s, m or h. Applies to new commands.',
    maxTimeoutMs: 'Caps both default and requested command timeouts. A larger default is clamped to this limit. Applies to new commands.',
    maxOutputBytes: 'Default in-memory limit for each output stream; overflow spills to a temporary file. A command can override its stdout limit. Accepts B, KB, KiB, MB, MiB, GB or GiB.',
    maxSpillBytes: 'Maximum bytes retained in each stream’s spill file. The in-memory tail has its own Output limit; a spill file may omit excess output. Applies to new commands.',
    graceMs: 'Time allowed for a process to stop before forced termination. Applies to new commands; must not exceed 2147483647 ms.',
  } }


// Presentation only: values, validation, inheritance and writes belong to each live schema.
const PRODUCT_FORMS: Record<string, ProductForm> = {
  permission: { label: 'Default access', behavior: 'Profile · Saves immediately · New sessions', section: 'general', subgroup: 'Session controls', fields: { defaultPreset: 'Default access' }, effect: 'Applies to new sessions only. Use /permission to change this session.' },
  'agent-preset-registry': { label: 'Default Agent preset', behavior: 'Profile · Saves immediately · New sessions', section: 'presets', subgroup: 'New sessions', fields: { selectedDefault: 'Default Agent preset' }, effect: 'Applies to new sessions only. Use /agent to change a blank session.' },
  'agent-loop': { label: 'Tool parallelism', section: 'tools', staged: true, fields: { maxParallelToolCalls: 'Parallel tool calls' },
    help: { maxParallelToolCalls: 'Maximum parallel-safe tool calls in one step. Other calls remain serial. Applies to subsequent tool batches; does not change subagent capacity.' } },
  bash: SHELL_FORM,
  pwsh: SHELL_FORM,
  'file-recovery': { label: 'File recovery snapshots', behavior: 'Profile · Saves immediately · Next turn', section: 'tools', fields: { enabled: 'Snapshots' }, inline: 'enabled', effect: 'Keeps private file contents. Changes apply to the next Turn; existing snapshots remain readable.' },
  worktree: { label: 'Keep worktrees when archiving', behavior: 'Profile · Saves immediately · Applies now', section: 'tools', fields: { retainOnArchive: 'Keep worktrees when archiving' }, inline: 'retainOnArchive',
    effect: 'When off, archiving a session removes its clean, unreferenced Git worktree checkout while keeping the branch.' },
  'tmux-context': { label: 'Tmux location context', behavior: 'Profile · Saves immediately · Next turn', section: 'tools',
    fields: { enabled: 'Tmux location context', refreshIntervalMs: 'Minimum refresh interval' }, inline: 'enabled',
    effect: 'When enabled inside a real tmux pane, appends session, window, pane and layout context when the pane layout changes.' },
  'hook-settings': { label: 'Command hooks', section: 'integrations', fields: { bridge: 'Hook compatibility', configPath: 'Configuration file' }, inline: 'bridge' },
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
  tui: ['uiLanguage', 'theme', 'colors', 'motion', 'mathMode', 'mermaidMode', 'hideThinking', 'showFileChanges', 'editor', 'terminalTitle', 'terminalState', 'busyEnter', 'pasteProtection', 'copyOnSelect', 'mouseInteraction', 'checkUpdates', 'startupChangelog', 'notifications', 'notificationFocus', 'notificationThreshold', 'statusBar', 'foldDensity', 'expandTools', 'statusPreset'],
  'agent-behavior': ['language'],
  // A deployment without the working-directory service may still set these in
  // its profile; normal sessions always run in the Session's current directory.
  bash: ['cwd'],
  pwsh: ['cwd'],
  [MCP_MANAGER_NS]: ['servers'],
  'subagent-codex': ['model', 'permissionMode', 'env'],
  'subagent-claude-code': ['model', 'permissionMode', 'env'],
}

const NATIVE_INTEGRATIONS = [
  { id: 'integration:codex', label: 'Codex', bundle: '@deepseek-ai/dsh-subagent-codex' },
  { id: 'integration:claude', label: 'Claude Code', bundle: '@deepseek-ai/dsh-subagent-claude-code' },
] as const

export function nativeIntegrationId(bundle: string): string | undefined {
  return NATIVE_INTEGRATIONS.find(item => item.bundle === bundle)?.id
}

/** A failed user action needs acknowledgement before its covering form reopens. */
export async function showSettingsError(tui: Pick<TuiService, 'notice' | 'prompt'>, detail: string, signal?: AbortSignal): Promise<void> {
  if (signal?.aborted) return
  tui.notice(detail, { level: 'error' })
  await tui.prompt({ localize: true, title: 'Settings', question: 'Could not change configuration', detail,
    options: [{ label: 'Return to settings' }], allowCustom: false, notify: false,
    ...(signal === undefined ? {} : { signal }) })
}

/** Inspect registration in place and retain the last complete snapshot on refresh failure. */
export async function showIntegrationStatus(ctx: Context, bundle: string, signal: AbortSignal): Promise<void> {
  const manager = ctx.get('pluginManager')
  if (manager === undefined || signal.aborted) return
  const language = resolveUiLanguage(ctx.tui.prefs?.().uiLanguage)
  const t = (text: string) => uiText(language, text)
  const title = `${NATIVE_INTEGRATIONS.find(item => item.bundle === bundle)?.label ?? bundle} · ${t('Installation status')}`
  let text = '', error = '', position: TuiDocumentPosition | undefined
  const refresh = async (): Promise<void> => {
    try {
      const [bundles, plugins] = await Promise.all([manager.listBundles(), manager.listPlugins()])
      if (signal.aborted) return
      const row = bundles.find(row => row.name === bundle)
      text = row === undefined ? t('This integration is no longer registered in this profile.') : externalAgentDiagnostic(row, plugins, language)
      error = ''
    } catch {
      error = t(text === '' ? 'Could not load installation status. Use Refresh to try again.'
        : 'Could not refresh installation status. Showing the last loaded state.')
    }
  }
  await refresh()
  if (ctx.tui.interactive === false) {
    if (!signal.aborted) ctx.tui.commandOutput(title, [error, text].filter(Boolean).join('\n\n'))
    return
  }
  while (!signal.aborted) {
    const detail = [error, text].filter(Boolean).join('\n\n')
    const action = await ctx.tui.prompt({ title, question: '', detail, localize: ['options'],
      presentation: 'document', allowCustom: false, notify: false, signal,
      ...(position === undefined ? {} : { documentPosition: position }),
      onDocumentPosition: value => { position = value },
      options: [{ label: 'Back', value: 'back' }, { label: 'Refresh', value: 'refresh' },
        ...(ctx.tui.copyText === undefined ? [] : [{ label: 'Copy details', value: 'copy' }])] })
    if (signal.aborted || action === null || action === 'back') return
    if (action === 'refresh') await refresh()
    if (action === 'copy') await ctx.tui.copyText?.(detail, title)
  }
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

function fieldDescription(section: SettingsDescriptor, field: ConfigField, fields: ConfigField[], human = false, language: UiLanguage = 'en'): string {
  const help = fieldHelp(field)
  return `${fieldSummary(section, field, fields, human, language)}${help === undefined ? '' : ` · ${help}`}`
}

export function parseConfigValue(field: ConfigField, text: string): unknown {
  const value: unknown = field.schema.type === 'string' ? text : JSON.parse(text)
  field.schema(value)
  return value
}

const list = { presentation: 'card' as const, filterable: true, allowCustom: false, notify: false }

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
    for (const [unit, factor] of [['GiB', 1024 ** 3], ['MiB', 1024 ** 2], ['KiB', 1024]] as const) if (value !== 0 && value % factor === 0) return `${value / factor} ${unit}`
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

export function pluginSettingsEntries(ctx: Context, bundles?: readonly BundleInfo[]): PluginSettingsEntry[] {
  const language = resolveUiLanguage(ctx.tui.prefs?.().uiLanguage)
  const t = (text: string, values?: Readonly<Record<string, string | number>>): string => uiText(language, text, values)
  const s = (text: string, values?: Readonly<Record<string, string | number>>): string => scoped(language, text, values)
  const cuaEntries = cuaSettingsEntry(ctx)
  const webEntries = webSettingsEntry(ctx)
  const subagentEntries = subagentSettingsEntry(ctx)
  const entries: PluginSettingsEntry[] = ctx.settings.describe({ redactSecrets: true }).flatMap(section => {
    const fields = configFields(new z(section.schema as Partial<z>))
    const ns = String(section.ns), cuaOwned = cuaEntries.length > 0 && Object.hasOwn(CUA_SETTINGS_FIELDS, ns), webOwned = webEntries.length > 0 && Object.hasOwn(WEB_SETTINGS_FIELDS, ns)
    const subagentOwned = subagentEntries.length > 0 && Object.hasOwn(SUBAGENT_SETTINGS_FIELDS, ns)
    const form = !cuaOwned && !subagentOwned && !webOwned && Object.hasOwn(PRODUCT_FORMS, ns) ? PRODUCT_FORMS[ns] : undefined
    const paths = fields.map(field => field.path.join('.'))
    const claimed = [...(Object.hasOwn(DEDICATED_FIELDS, ns) ? DEDICATED_FIELDS[ns] ?? [] : []), ...Object.keys(form?.fields ?? {}), ...(cuaOwned ? CUA_SETTINGS_FIELDS[ns] ?? [] : []), ...(webOwned ? WEB_SETTINGS_FIELDS[ns] ?? [] : []), ...(subagentOwned ? SUBAGENT_SETTINGS_FIELDS[ns] ?? [] : [])]
    const owned = paths.filter(path => Object.hasOwn(form?.fields ?? {}, path))
    const advanced = section.autoGenerate === false && !cuaOwned && !webOwned && !subagentOwned ? [] : paths.filter(path => !claimed.some(claim => path === claim || path.startsWith(`${claim}.`)))
    const writable = ctx.settings.writable ? 'Edits apply live to this profile.' : 'This profile is read-only.'
    const formEffect = ctx.settings.writable && form?.staged ? 'Edit the draft, then Apply to save.' : writable
    const defaultPreset = ctx.get('agentPresets')?.defaultId
    const summary = (ns === 'agent-preset-registry' ? (defaultPreset === undefined ? undefined : formatAgentPreset(defaultPreset)) : ns === 'permission' ? ctx.get('permissionPresets')?.defaultPreset : undefined) ?? fields.filter(field => owned.includes(field.path.join('.')) && !field.secret && !field.protected
      && configValue(section.value, field.path) !== undefined).slice(0, 2)
      .map(field => `${form?.fields[field.path.join('.')]}: ${Array.isArray(configValue(section.value, field.path)) ? `${(configValue(section.value, field.path) as unknown[]).length} selected` : fieldDisplay(field, configValue(section.value, field.path))}`).join(' · ')
    const field = fields.find(field => field.path.join('.') === form?.inline)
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
    return [
      ...(form === undefined || owned.length === 0 ? [] : [{ id: ns, namespace: ns, label: t(form.label), rawLabel: true, rawDescription: true,
        section: form.section, fields: owned,
        ...(inline === undefined ? { rawValue: true } : { inline }), ...(form.subgroup === undefined ? {} : { subgroup: form.subgroup }), behavior: !ctx.settings.writable ? 'Profile · Read only' : form.behavior ?? (form.staged ? 'Profile · Apply to save' : 'Profile · Saves on confirmation'), summary, keywords: Object.values(form.fields), rawKeywords: owned,
        description: `${form.effect === undefined ? '' : `${t(form.effect)} `}${field === undefined ? '' : `${fieldDescription(section, field, fields, false, language)} · `}${t(formEffect)}` }]),
      ...(advanced.length === 0 ? [] : [{ id: `advanced:${ns}`, namespace: ns, rawLabel: true, rawDescription: true, rawValue: true,
        label: String(section.ns).replace(/[-_]+/gu, ' ').replace(/^./u, first => first.toUpperCase()), section: 'advanced' as const, subgroup: form === undefined ? 'Plugin configuration' : 'Additional fields', fields: advanced,
        behavior: ctx.settings.writable ? 'Profile · Saves on confirmation' : 'Profile · Read only', summary: s('{count} fields', { count: advanced.length }), summaryTone: 'muted' as const, keywords: [], rawKeywords: advanced,
        description: `${ns} · ${s('{count} fields', { count: advanced.length })} · ${t(writable)}` }]),
    ]
  })
  if (ctx.get('pluginManager') !== undefined) entries.push(...NATIVE_INTEGRATIONS.map(item => {
    const bundle = bundles?.find(bundle => bundle.name === item.bundle)
    return { id: item.id, label: item.label, section: 'integrations' as const, subgroup: 'Agents', fields: [],
      summary: bundles === undefined ? 'Details' : bundle === undefined || bundle.availability === 'missing' ? 'Unavailable' : bundle.error !== undefined ? 'Load error' : bundle.enabled ? 'Enabled' : 'Disabled',
      summaryTone: (bundles === undefined ? 'muted' : bundle === undefined || bundle.availability === 'missing' ? 'warning' : bundle.error !== undefined ? 'error' : bundle.enabled ? 'success' : 'muted') as 'success' | 'warning' | 'error' | 'muted',
      description: 'Provider model, permissions and profile enablement. Native login has not been checked; Installation status reports registration.' }
  }))
  return [...entries, ...cuaEntries, ...accountSettingsEntry(ctx), ...modelSettingsEntry(ctx), ...mcpSettingsEntry(ctx), ...webEntries, ...subagentEntries]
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

/** Route a product row to its original owner; installation remains in /plugins. */
export async function editSettingsEntry(ctx: Context, id: string, signal: AbortSignal, resetOnly = false): Promise<void> {
  if (id === CUA_SETTINGS_ID) { await openCuaSettings(ctx, signal); return }
  if (id === 'subagents:settings') { await openSubagentSettings(ctx, signal, resetOnly); return }
  if (id === 'web:settings') { await openWebSettings(ctx, signal); return }
  if (id === MCP_SETTINGS_ID) { await openMcpSettings(ctx, signal, resetOnly); return }
  if (id === 'account:deepseek') { await openAccountSettings(ctx, signal); return }
  if (id === 'models:providers') { await openModelSettings(ctx, signal); return }
  const native = NATIVE_INTEGRATIONS.find(item => item.id === id)
  if (native !== undefined) {
    const manager = ctx.get('pluginManager')
    if (manager === undefined) return
    let selected: string | undefined
    let outcome = ''
    while (!signal.aborted) {
      const row = (await manager.listBundles()).find(row => row.name === native.bundle)
      if (row === undefined || row.availability === 'missing') { await showSettingsError(ctx.tui, `${native.label} is unavailable. Open /plugins → Bundles to install or repair its package.`, signal); return }
      const ns = row.rows.find(item => item.moduleName === row.name)?.rowId
      const configurable = ns !== undefined && ctx.get('settings')?.describe({ redactSecrets: true }).some(section => section.ns === ns)
      const language = resolveUiLanguage(ctx.tui.prefs?.().uiLanguage)
      const runtimeLines = externalAgentSummary(row.name, language)?.split('\n') ?? []
      const initialAction = selected ?? (row.enabled ? 'check' : 'toggle')
      const action = await ctx.tui.prompt({ localize: true, allowCustom: false, title: native.label, question: '',
        initialValue: initialAction,
        summary: [
          { label: 'Status', value: row.enabled ? 'Enabled' : 'Disabled', tone: row.enabled ? 'success' : 'muted' },
          ...(runtimeLines[0] === undefined ? [] : [{ label: 'Runtime', value: runtimeLines[0], tone: 'muted' as const }]),
        ],
        detail: [outcome, runtimeLines[1], row.error === undefined ? undefined : uiText(language, 'Load error. Open Installation status for details.')].filter(Boolean).join('\n\n'),
        options: [
          { label: row.enabled ? 'Disable integration' : 'Enable integration', value: 'toggle', group: 'Enablement', ...(row.enabled ? { tone: 'danger' as const } : {}), preview: uiText(language, row.enabled ? 'Unload the native provider and withdraw its subagent tool. Saved configuration is kept.' : 'Load the native provider and expose its subagent tool without restarting.'), submitLabel: row.enabled ? 'Disable' : 'Enable' },
          ...(configurable ? [{ label: 'Model', value: 'field:model', group: 'Configuration', preview: uiText(language, 'Choose the native model route used by delegated tasks.') }, { label: 'Permissions', value: 'field:permissionMode', group: 'Configuration', preview: uiText(language, 'Choose how the native child agent asks for or applies permissions.') }] : []),
          ...(configurable ? [{ label: 'Restore inherited model or permissions…', value: 'restore', group: 'Configuration', preview: uiText(language, 'Remove a profile override for the model or permission mode.') }] : []),
          { label: 'Installation status', value: 'check', group: 'Diagnostics', preview: uiText(language, 'Inspect package registration and component mount state.') },
          { label: 'Usage notes', value: 'guide', group: 'Diagnostics', preview: uiText(language, 'Read how delegation, login, and permissions work.') },
        ], dismissLabel: 'Back', notify: false, signal })
      if (action === null || signal.aborted) return
      selected = action
      if (action === 'toggle') {
        const result = await manager.setBundleEnabled(row.name, !row.enabled)
        outcome = `${native.label}: ${result.application}.`
        if (result.error !== undefined || result.application === 'failed') await showSettingsError(ctx.tui, result.error?.diagnostic ?? result.error?.code ?? 'Could not change integration.', signal)
        else outcome = `${native.label}: ${result.application}${result.enabled === undefined ? '' : result.enabled ? ' · enabled' : ' · disabled'}.`
      }
      if (action.startsWith('field:') && configurable && ns !== undefined) await editPluginSettings(ctx, ns, signal, [action.slice(6)], { label: native.label, fields: { model: 'Model', permissionMode: 'Permissions' } })
      if (action === 'restore' && configurable && ns !== undefined) await editPluginSettings(ctx, ns, signal, ['model', 'permissionMode'], { label: native.label, fields: { model: 'Model', permissionMode: 'Permissions' } }, true)
      if (action === 'check') await showIntegrationStatus(ctx, row.name, signal)
      if (action === 'guide') await readReference(ctx.tui, `${native.label} · ${uiText(language, 'Usage notes')}`, externalAgentGuide(row.name)!, signal)
    }
    return
  }
  const entry = pluginSettingsEntries(ctx).find(entry => entry.id === id)
  if (entry?.namespace === undefined) return
  const form = entry.section === 'advanced' ? undefined : PRODUCT_FORMS[entry.namespace]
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
          if (form === SHELL_FORM) {
            if (typeof value !== 'number' || !Number.isFinite(value) || value <= 0) throw new Error('Enter a positive finite number.')
            if (key === 'graceMs' && value > 2_147_483_647) throw new Error('Shutdown grace must not exceed 2147483647 ms.')
          }
        } }
    }), signal, resetOnly)
    return
  }
  await editPluginSettings(ctx, entry.namespace, signal, entry.fields, form, resetOnly)
}

/** Restore only the chosen owner fields, fenced to the configuration shown by the confirmation. */
export async function resetSettingsControl(ctx: Context, id: string, entry: PluginSettingsEntry | undefined, signal: AbortSignal, label = entry?.label ?? id): Promise<void> {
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
  const detail = `${inherited}\n${s('Only these Profile overrides will be removed.')}`
  const choice = await ctx.tui.prompt({ title: t('Restore inherited setting'), question: t(label),
    detail, options: [{ label: t('Restore inherited value'), value: 'restore' }], allowCustom: false, notify: false, signal })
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
  ctx.tui.notice(s('Inherited setting restored.'), { transient: true })
}

export async function editPluginSettings(ctx: Context, ns: string, signal: AbortSignal, allowedFields?: readonly string[], presentation?: Pick<ProductForm, 'label' | 'fields'>, resetOnly = false): Promise<void> {
  let focusedPath: string | undefined
  const directField = presentation !== undefined && allowedFields?.length === 1 && ['subagent-codex', 'subagent-claude-code', 'permission', 'agent-preset-registry'].includes(ns)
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
    let selected = directField && !resetOnly ? '0' : await ctx.tui.prompt({ ...list, ...(currentIndex < 0 ? {} : { initialValue: String(currentIndex) }), title,
      question: t(resetOnly ? 'Choose a setting to restore' : 'Choose a setting'),
      options: fieldOptions().concat(presentation !== undefined && !resetOnly
        ? [{ label: t('Restore inherited setting…'), value: 'restore', group: t('Actions'), preview: t('Remove a selected Profile override.') }]
        : []), dismissLabel: t('Back'), signal })
    if (selected === null) break
    const restore = resetOnly || selected === 'restore'
    if (selected === 'restore') selected = await ctx.tui.prompt({ ...list, title, question: t('Choose a setting to restore'),
      options: fieldOptions(), dismissLabel: t('Back'), signal })
    if (selected === null || signal.aborted) continue
    const field = fields[Number(selected)]
    if (field === undefined || field.protected) continue
    focusedPath = field.path.join('.')
    if (!ctx.settings.writable) { await showSettingsError(ctx.tui, 'This profile is read-only.', signal); continue }
    const label = fieldLabel(field)
    const action = presentation !== undefined && !restore ? 'set' : await ctx.tui.prompt({
      title: label,
      question: t(restore ? 'Restore inherited value?' : 'Set a value or restore inheritance'),
      detail: field.secret
        ? t('Secret values are never shown. Reset removes the profile value and its paired credential reference; inherited credentials may still apply.')
        : [
          s('Current: {value}', { value: fieldValueLabel(field, configValue(section.value, field.path), presentation !== undefined, language) }),
          s('Inherited: {value}', { value: fieldValueLabel(field, configValue(section.base, field.path), presentation !== undefined, language) }),
        ].join('\n'),
      options: [...(restore ? [] : [{ label: t('Set value'), value: 'set' }]), { label: t('Reset to inherited'), value: 'reset' }],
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
        const chosen = await ctx.tui.prompt({ ...list, title: label, question: t('Choose access for new sessions'),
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
        const chosen = await ctx.tui.prompt({ ...list, title: label, question: t('Choose the default for new sessions'),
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
      ctx.tui.notice(`${presentation === undefined ? `${ns}.${field.path.join('.')}` : label}: ${s(action === 'reset' ? 'inherited value restored' : 'saved')}.`, { transient: true })
      if (directField && !resetOnly) return
    } catch (error) {
      // Secret validation messages may echo their input.
      await showSettingsError(ctx.tui, field.secret ? 'Could not save the secret. Refresh the field and check its format or credential storage.' : error instanceof Error ? error.message : String(error), signal)
    }
  }
}

async function saveValue(ctx: Context, section: SettingsDescriptor, field: ConfigField, value: unknown): Promise<void> {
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
