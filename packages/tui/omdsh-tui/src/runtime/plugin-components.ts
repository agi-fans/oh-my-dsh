/** Bundle component inspection, per-row enablement, and component settings browsing. */

import type { Context } from '@deepseek-ai/cordis'
import type { BundleInfo, ChangeResult, PluginInfo, PluginManager } from '@deepseek-ai/dsh-plugin-manager'
import { confirmPrompt } from '../prompt-intents.ts'
import type { PluginSettingsEntry } from '../views/settings-list.ts'
import { editSettingsEntry, rawPluginSettingsEntries } from './plugin-settings.ts'
import { createPromptBrowser } from './prompt-browser.ts'
import { uiText, type UiLanguage } from '../locale/index.ts'
import type { TuiDocumentPosition, TuiPrompt } from '../definition.ts'

// Removing the command's own presentation or session owner during its awaited
// handler would make disposal wait for the operation that caused disposal.
const TERMINAL_OWNERS = new Set([
  'commands', 'agent', 'session', 'agent-preset-registry', 'tools', 'llm',
  'settings', 'config-editor', 'credentials', 'agent-default-model',
  'session-persistence', 'session-projection', 'authorization', 'approval',
  'user-questions', 'plan-mode', 'working-directory',
])

export function pluginReadOnly(row: PluginInfo): string | undefined {
  if (row.moduleName.startsWith('@agi-fans/') || TERMINAL_OWNERS.has(row.patchId ?? '')) return 'terminal-required'
  return row.readOnlyReason
}

export const RETIRED_BUNDLES = new Set([
  '@deepseek-ai/dsh-subagent-codex',
  '@deepseek-ai/dsh-subagent-claude-code',
])

export type BundleRowInfo = BundleInfo['rows'][number]

export interface PluginComponentPromptSurface {
  prompt(request: TuiPrompt): Promise<string | null>
  copyText?(text: string, label?: string): Promise<void> | void
  language(): UiLanguage
}

export interface PluginComponentSurface extends PluginComponentPromptSurface {
  pluginManager: PluginManager
  settingsCtx?: Context
}

export function localizedText(
  value: string | { readonly en?: string; readonly [locale: string]: string | undefined } | undefined,
  language: UiLanguage,
): string | undefined {
  if (typeof value === 'string') return value === '' ? undefined : value
  if (value === undefined) return undefined
  const locale = language === 'zh-CN' ? 'zh' : 'en'
  const text = value[language] ?? value[locale] ?? value.en
  return text === undefined || text === '' ? undefined : text
}

export function pluginForRow(rows: readonly PluginInfo[], row: BundleRowInfo): PluginInfo | undefined {
  if (row.entryId !== undefined) return rows.find(candidate => candidate.entryId === row.entryId)
  return rows.find(candidate => candidate.patchId === row.rowId && candidate.moduleName === row.moduleName)
}

export function settingsForRow(
  entries: readonly PluginSettingsEntry[],
  row: Pick<BundleRowInfo, 'rowId' | 'moduleName'>,
  live: PluginInfo | undefined,
): PluginSettingsEntry[] {
  const identities = new Set([
    row.rowId,
    row.moduleName,
    ...(live?.patchId === undefined ? [] : [live.patchId]),
    ...(live?.entryId === undefined ? [] : [String(live.entryId)]),
  ])
  return entries.filter(entry => entry.namespace !== undefined && identities.has(entry.namespace))
}

export function readOnlyReasonText(t: (text: string) => string, reason: string): string {
  return reason === 'terminal-required' ? t('Required by the terminal.') : reason
}

function pluginSettingLabel(entry: PluginSettingsEntry, t: (text: string) => string): string {
  return entry.rawLabel === true ? entry.label : t(entry.label)
}

function pluginSettingDescription(entry: PluginSettingsEntry, t: (text: string) => string): string {
  const detail = entry.summary ?? entry.description
  return entry.rawDescription === true || entry.rawValue === true ? detail : t(detail)
}

export function changeSummary(result: ChangeResult): string {
  const selection = result.application === 'cancelled' || result.application === 'failed' || result.enabled === undefined
    ? '' : result.enabled ? ' · enabled' : ' · disabled'
  const restart = result.application === 'restart-required' && result.restartReason !== undefined
    ? ` · restart required (${result.restartReason})` : ''
  return `${result.target}: ${result.application}${selection}${restart}`
}

export function bundleStatus(row: BundleInfo): string {
  if (row.availability === 'missing') return row.installed ? 'Package unavailable' : 'Not installed'
  return `Installed · ${row.enabled ? 'Enabled' : 'Disabled'}`
}

const list = { allowCustom: false, notify: false }

export async function browseRowSettings(
  surface: PluginComponentSurface,
  entries: readonly PluginSettingsEntry[],
  detail: string,
  signal: AbortSignal,
): Promise<void> {
  if (surface.settingsCtx === undefined || entries.length === 0) return
  if (entries.length === 1) {
    await editSettingsEntry(surface.settingsCtx, entries[0]!.id, signal)
    return
  }
  const browse = createPromptBrowser(request => surface.prompt(request))
  while (!signal.aborted) {
    const language = surface.language()
    const t = (text: string) => uiText(language, text)
    const id = await browse({ localize: ['title', 'question', 'options', 'actions'], ...list, filterable: entries.length > 6, title: 'Plugin settings',
      question: 'Choose a setting', detail,
      options: entries.map(entry => ({
        label: pluginSettingLabel(entry, t),
        value: entry.id,
        description: pluginSettingDescription(entry, t),
      })), signal })
    if (id === null || signal.aborted) return
    const entry = entries.find(candidate => candidate.id === id)
    if (entry !== undefined) {
      await editSettingsEntry(surface.settingsCtx, entry.id, signal)
    }
  }
}

async function inspectComponent(
  surface: PluginComponentSurface,
  bundleName: string,
  rowId: string,
  signal: AbortSignal,
): Promise<ChangeResult | undefined> {
  let position: TuiDocumentPosition | undefined
  while (!signal.aborted) {
    const bundle = (await surface.pluginManager.listBundles()).find(candidate => candidate.name === bundleName)
    if (bundle === undefined) return
    const row = bundle.rows.find(candidate => candidate.rowId === rowId)
    if (row === undefined) return
    const plugins = await surface.pluginManager.listPlugins()
    if (signal.aborted) return
    const live = pluginForRow(plugins, row)
    const language = surface.language()
    const t = (text: string) => uiText(language, text)
    const title = localizedText(row.meta?.title, language) ?? row.rowId
    const introduction = localizedText(row.meta?.description, language)
    const reason = live === undefined ? undefined : pluginReadOnly(live)
    const enabled = live?.enabled ?? false
    const allSettings = surface.settingsCtx === undefined ? [] : rawPluginSettingsEntries(surface.settingsCtx)
    const settings = settingsForRow(allSettings, row, live)
    const text = [
      `${t('Component')}  ${row.rowId}`,
      `${t('Module')}  ${row.moduleName}`,
      `${t('Status')}  ${t(enabled ? 'Enabled' : 'Disabled')}`,
      `${t('Load state')}  ${live?.fiberPhase ?? t('Not mounted')}`,
      ...(introduction === undefined ? [] : ['', introduction]),
      ...(reason === undefined ? [] : ['', `${t('Read-only')}  ${readOnlyReasonText(t, reason)}`]),
      ...(!bundle.enabled ? ['', t('Enable the bundle to manage its components.')]
        : live === undefined ? ['', t('This component is not mounted in this profile.')]
          : !enabled && settings.length === 0 && reason === undefined ? ['', t('Enable this component to configure its settings.')] : []),
      ...(live?.diagnostic === undefined ? [] : ['', t('Diagnostic'), live.diagnostic]),
      ...(row.meta?.error === undefined ? [] : ['', t('Diagnostic'), row.meta.error]),
    ].join('\n')
    const canToggle = bundle.enabled && live !== undefined && reason === undefined
    const action = await surface.prompt({ localize: ['options'], title, question: '',
      presentation: 'document', documentSource: { text }, allowCustom: false, notify: false, signal,
      ...(position === undefined ? {} : { documentPosition: position }),
      onDocumentPosition: value => { position = value },
      options: [{ label: 'Back', value: 'back' },
        ...(surface.copyText === undefined ? [] : [{ label: 'Copy details', value: 'copy' }]),
        ...(surface.settingsCtx !== undefined && settings.length > 0 ? [{ label: 'Open settings', value: 'settings' }] : []),
        ...(canToggle ? [{ label: live.enabled ? 'Disable' : 'Enable', value: 'toggle' }] : [])] })
    if (signal.aborted || action === null || action === 'back') return
    if (action === 'copy') await surface.copyText?.(text, t('Component'))
    if (action === 'settings' && surface.settingsCtx !== undefined && settings.length > 0) {
      await browseRowSettings(surface, settings, `${title} · ${row.moduleName}`, signal)
      continue
    }
    if (action === 'toggle' && canToggle) {
      const confirmed = await confirmPrompt(request => surface.prompt(request), { localize: ['title', 'options'],
        title: 'Component', question: title, acceptLabel: live.enabled ? 'Disable' : 'Enable', cancelLabel: null, signal })
      if (confirmed && !signal.aborted) {
        const currentPlugins = await surface.pluginManager.listPlugins()
        const current = pluginForRow(currentPlugins, row)
        if (signal.aborted || current === undefined || current.entryId !== live.entryId
          || current.enabled !== live.enabled || pluginReadOnly(current) !== undefined) return
        return surface.pluginManager.setPluginEnabled(current.entryId, !live.enabled)
      }
    }
  }
}

export async function browseBundleComponents(
  surface: PluginComponentSurface,
  bundleName: string,
  signal: AbortSignal,
): Promise<ChangeResult | undefined> {
  const browse = createPromptBrowser(request => surface.prompt(request))
  let result: ChangeResult | undefined
  while (!signal.aborted) {
    const bundle = (await surface.pluginManager.listBundles()).find(candidate => candidate.name === bundleName)
    if (bundle === undefined) return result
    const plugins = await surface.pluginManager.listPlugins()
    if (signal.aborted) return result
    const language = surface.language()
    const t = (text: string) => uiText(language, text)
    const id = await browse({ localize: ['title', 'question', 'actions'], ...list, filterable: bundle.rows.length > 6,
      title: bundleName, question: 'Choose a component to inspect',
      detail: [localizedText(bundle.meta?.description, language) ?? bundle.description, result === undefined ? undefined : changeSummary(result)].filter(Boolean).join('\n\n'),
      options: bundle.rows.map(row => {
        const live = pluginForRow(plugins, row)
        const title = localizedText(row.meta?.title, language) ?? row.rowId
        const description = localizedText(row.meta?.description, language)
        const status = t(live?.enabled ? 'Enabled' : 'Disabled')
        const phase = t(live?.fiberPhase ?? 'Not mounted')
        const readOnly = live === undefined ? undefined : pluginReadOnly(live)
        return {
          label: title, value: row.rowId,
          ...(description === undefined ? {} : { preview: description }),
          description: [
            title === row.rowId ? '' : row.rowId,
            status,
            phase,
            ...(readOnly === undefined ? [] : [`${t('Read-only')} · ${readOnlyReasonText(t, readOnly)}`]),
          ].filter(Boolean).join(' · '),
          badge: { label: status, tone: live?.enabled ? 'success' as const : 'muted' as const },
        }
      }), signal })
    if (id === null || signal.aborted) return result
    const row = bundle.rows.find(candidate => candidate.rowId === id)
    if (row === undefined) continue
    const change = await inspectComponent(surface, bundleName, row.rowId, signal)
    if (change !== undefined) result = change
  }
  return result
}
