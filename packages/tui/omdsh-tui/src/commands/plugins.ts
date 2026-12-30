/** Native profile management over the published Harness transaction service. */

import { randomUUID } from 'node:crypto'
import type { Context } from '@deepseek-ai/cordis'
import type { CommandInvocation, CommandResult } from '@deepseek-ai/dsh-commands'
import type { BundleInfo, ChangeResult, PluginInfo, PluginInstallRequestId, PluginUpdateResult } from '@deepseek-ai/dsh-plugin-manager'
// The market service declares itself on Context; the type import is what makes
// `ctx.get('pluginMarket')` typed, and it is what keeps the dependency honest.
import type PluginMarket from '@deepseek-ai/dsh-plugin-market'
import { OFFICIAL_CONNECTOR_CATALOG } from '@deepseek-ai/dsh-official-bundles'
import { getDshRuntimeVersion } from '@deepseek-ai/dsh-app-boot'
import type { ConnectorAccountButton, ConnectorAccountEntry } from '@deepseek-ai/dsh-client-ui-connector-account/types'
import { connectorAccountsOf, connectorText } from '../runtime/connector-accounts.ts'
import type ConnectorAccounts from '../runtime/connector-accounts.ts'
import { startCreator } from './session-configuration.ts'
import { registerCommands } from './registration.ts'
import { askPrompt, confirmPrompt } from '../prompt-intents.ts'
import { editSettingsEntry, pluginSettingsEntries } from '../runtime/plugin-settings.ts'
import { readReference } from '../runtime/reference-reader.ts'
import { createPromptBrowser } from '../runtime/prompt-browser.ts'
import { resolveUiLanguage, uiText, uiTextScoped } from '../locale/index.ts'
import type { TuiDocumentPosition, TuiPrompt } from '../definition.ts'
import { openExternal } from './open-external.ts'

export const name = 'omdsh-command-plugins'
export const inject = ['commands', 'pluginManager', 'tui']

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

function changeSummary(result: ChangeResult): string {
  const selection = result.application === 'cancelled' || result.application === 'failed' || result.enabled === undefined
    ? '' : result.enabled ? ' · enabled' : ' · disabled'
  const restart = result.application === 'restart-required' && result.restartReason !== undefined
    ? ` · restart required (${result.restartReason})` : ''
  return `${result.target}: ${result.application}${selection}${restart}`
}

export function changeText(result: ChangeResult): string {
  return [
    changeSummary(result),
    ...(result.error === undefined ? [] : [result.error.diagnostic ?? result.error.code]),
    ...(result.error?.incompatible ?? []).map(item => `${item.name}@${item.version}: DSH ${item.runtimeVersion} rejects ${JSON.stringify(item.requirements)}`),
    ...(result.warnings ?? []),
    ...(result.packageResult === undefined ? [] : [result.packageResult.output, `Full installation log: ${result.packageResult.logPath}`]),
  ].filter(Boolean).join('\n')
}

/** Keep the observed outcome beside the operation, with full logs on demand. */
function changeFeedback(result: ChangeResult | undefined): Pick<TuiPrompt, 'detail' | 'actions'> {
  if (result === undefined) return {}
  const restoreNote = result.warnings?.find(item => item.startsWith('Restored ') || item.startsWith('Could not restore '))
  return {
    detail: [changeSummary(result), restoreNote].filter(Boolean).join(' · '),
    actions: [{ key: 'Alt+D', label: 'details', valuePrefix: 'result:', scope: 'list' }],
  }
}

function mergeUpdateOutcome(outcome: PluginUpdateResult): ChangeResult {
  const summary = `Update ${outcome.from} → ${outcome.to} (${outcome.step})`
  const restoreNote = outcome.restore === undefined ? undefined
    : outcome.restore.application === 'applied' || outcome.restore.application === 'restart-required'
      ? `Restored ${outcome.from}`
      : `Could not restore ${outcome.from} (${outcome.restore.application})`
  const restoreLog = outcome.restore?.packageResult === undefined ? [] : [`Restore log (${outcome.from}): ${outcome.restore.packageResult.logPath}`]
  return {
    ...outcome.result,
    warnings: [summary, ...(restoreNote === undefined ? [] : [restoreNote]), ...(outcome.result.warnings ?? []), ...(outcome.restore?.warnings ?? []), ...restoreLog],
  }
}

async function readChangeDetails(ctx: Context, result: ChangeResult | undefined, signal: AbortSignal, promptRequest?: (request: TuiPrompt) => Promise<string | null>): Promise<void> {
  if (result === undefined || signal.aborted) return
  const ask = promptRequest ?? ((request: TuiPrompt) => ctx.tui.prompt(request))
  const text = changeText(result)
  if (ctx.tui.interactive === false) { ctx.tui.commandOutput('/plugins', text); return }
  let position: TuiDocumentPosition | undefined
  while (!signal.aborted) {
    const action = await ask({ localize: ['options'], title: result.target, question: '',
      presentation: 'document', documentSource: { text }, allowCustom: false, notify: false, signal,
      ...(position === undefined ? {} : { documentPosition: position }),
      onDocumentPosition: value => { position = value },
      options: [{ label: 'Back', value: 'back' },
        ...(ctx.tui.copyText === undefined ? [] : [{ label: 'Copy details', value: 'copy' }])],
    })
    if (signal.aborted || action !== 'copy') return
    await ctx.tui.copyText?.(text, result.target)
  }
}

function bundleStatus(row: BundleInfo): string {
  if (row.availability === 'missing') return row.installed ? 'Package unavailable' : 'Not installed'
  return `Installed · ${row.enabled ? 'Enabled' : 'Disabled'}`
}

const list = { filterable: true, allowCustom: false, notify: false }

async function install(ctx: Context, spec: string, signal: AbortSignal, approvedBuilds?: string[], saveExact = false, promptRequest?: (request: TuiPrompt) => Promise<string | null>): Promise<ChangeResult> {
  signal.throwIfAborted()
  const requestId = randomUUID() as PluginInstallRequestId
  const promptAbort = new AbortController()
  let detail = 'Installing into this profile. Esc or Ctrl+C cancels; applying a finished installation cannot be cancelled.'
  const cancel = (): void => { void Promise.resolve(ctx.get('pluginManager')?.cancelInstall(requestId)).catch(() => {}) }
  signal.addEventListener('abort', cancel, { once: true })
  const off = ctx.on('plugin-manager/install-state', progress => {
    if (progress.requestId !== requestId) return
    const attempt = progress.attempt
    detail = `Plugin ${progress.phase}${attempt === undefined ? '' : ` · ${attempt.index}/${attempt.total} · ${attempt.registry ?? 'configured registry'}`}\n\nEsc or Ctrl+C cancels.`
    if (progress.phase === 'applying') promptAbort.abort()
  })
  const operation = ctx.pluginManager.installBundle(spec, { requestId, saveExact, ...(approvedBuilds === undefined ? {} : { approvedBuilds }) })
  // The installer owns cancellation through restoration, even after the
  // prompt closes. Never abandon its promise or report cancellation early.
  const ask = promptRequest ?? ((request: TuiPrompt) => ctx.tui.prompt(request))
  const prompt = ask({ localize: ['title'],
    title: 'Install plugin', question: spec, presentation: 'progress',
    detail, refreshDocument: () => detail, notify: false,
    allowCustom: false, signal: AbortSignal.any([signal, promptAbort.signal]),
  }).then(() => { if (!promptAbort.signal.aborted) cancel() }, () => { if (!promptAbort.signal.aborted) cancel() })
  try { return await operation }
  finally { promptAbort.abort(); await prompt; off(); signal.removeEventListener('abort', cancel) }
}

async function confirmInstall(ctx: Context, spec: string, signal: AbortSignal, saveExact = false, warning?: string, promptRequest?: (request: TuiPrompt) => Promise<string | null>): Promise<ChangeResult | undefined> {
  const inspected = await ctx.pluginManager.inspect(spec, undefined, signal)
  if (inspected.status === 'refused') { await readReference(ctx.tui, spec, inspected.reason, signal); return }
  const ask = promptRequest ?? ((request: TuiPrompt) => ctx.tui.prompt(request))
  const consent = await confirmPrompt(ask, { localize: ['title', 'options', 'actions'],
    title: 'Install bundle',
    question: inspected.name ?? spec,
    detail: [
      `${inspected.version ?? ''} ${inspected.description ?? ''}`.trim(),
      'Installed Host code runs with your user permissions and affects all sessions in this profile.',
      warning ?? '',
    ].filter(Boolean).join('\n\n'),
    acceptLabel: 'Install and enable',
    // Nothing to put opposite "install": the reader either proceeds or leaves.
    cancelLabel: null,
    signal,
  })
  if (!consent || signal.aborted) return
  let result = await install(ctx, spec, signal, undefined, saveExact, promptRequest)
  if (result.pendingBuilds?.length && !signal.aborted) {
    const approved = await confirmPrompt(ask, { localize: ['title', 'options', 'actions'],
      title: 'Dependency scripts',
      question: 'Allow these scripts and retry?',
      detail: `${changeSummary(result)}\n\n${result.pendingBuilds.join('\n')}\nPermission persists by package name in this profile. Scripts run with your user permissions.`,
      acceptLabel: 'Allow scripts and retry',
      cancelLabel: null,
      signal,
    })
    if (approved && !signal.aborted) result = await install(ctx, spec, signal, result.pendingBuilds, saveExact, promptRequest)
  }
  return result
}

async function update(
  ctx: Context,
  name: string,
  version: string,
  options: { registry?: string | null; spec?: string },
  signal: AbortSignal,
): Promise<ChangeResult> {
  signal.throwIfAborted()
  const requestId = randomUUID() as PluginInstallRequestId
  const promptAbort = new AbortController()
  let cancelledByUser = false
  let detail = 'Updating bundle in this profile. Esc or Ctrl+C cancels while the target version is installing.'
  const cancel = (): void => { void Promise.resolve(ctx.get('pluginManager')?.cancelInstall(requestId)).catch(() => {}) }
  const onAbort = (): void => { cancelledByUser = true; cancel() }
  signal.addEventListener('abort', onAbort, { once: true })
  const offUpdate = ctx.on('plugin-manager/update-state', progress => {
    if (progress.requestId !== requestId) return
    if (cancelledByUser && progress.step === 'installing') { cancel(); return }
    detail = `Update ${progress.step} · ${name} → ${version}\n\nEsc or Ctrl+C cancels while installing.`
  })
  const offInstall = ctx.on('plugin-manager/install-state', progress => {
    if (progress.requestId !== requestId) return
    if (cancelledByUser && progress.phase === 'installing') { cancel(); return }
    const attempt = progress.attempt
    detail = `Plugin ${progress.phase}${attempt === undefined ? '' : ` · ${attempt.index}/${attempt.total} · ${attempt.registry ?? 'configured registry'}`}\n\nEsc or Ctrl+C cancels.`
    if (progress.phase === 'applying') promptAbort.abort()
  })
  const operation = ctx.pluginManager.updateBundle(name, version, { ...options, requestId })
  const prompt = ctx.tui.prompt({ localize: ['title'],
    title: 'Update bundle', question: `${name} → ${version}`, presentation: 'progress',
    detail, refreshDocument: () => detail, notify: false,
    allowCustom: false, signal: AbortSignal.any([signal, promptAbort.signal]),
  }).then(
    () => { if (!promptAbort.signal.aborted) { cancelledByUser = true; cancel() } },
    () => { if (!promptAbort.signal.aborted) { cancelledByUser = true; cancel() } },
  )
  try { return mergeUpdateOutcome(await operation) }
  finally { promptAbort.abort(); await prompt; offUpdate(); offInstall(); signal.removeEventListener('abort', onAbort) }
}

async function confirmUpdate(
  ctx: Context,
  name: string,
  from: string | undefined,
  version: string,
  options: { registry?: string | null; spec?: string },
  signal: AbortSignal,
): Promise<ChangeResult | undefined> {
  const t = (text: string) => uiText(resolveUiLanguage(ctx.tui.prefs?.().uiLanguage), text)
  const consent = await confirmPrompt(request => ctx.tui.prompt(request), { localize: ['title', 'options', 'actions'],
    title: 'Update bundle',
    question: from === undefined ? `${name} → ${version}` : `${name} (${from} → ${version})`,
    detail: t('Installed Host code runs with your user permissions and affects all sessions in this profile.'),
    acceptLabel: 'Update',
    cancelLabel: null,
    signal,
  })
  if (!consent || signal.aborted) return
  return update(ctx, name, version, options, signal)
}

async function chooseBundleUpdate(ctx: Context, row: BundleInfo, signal: AbortSignal): Promise<ChangeResult | undefined> {
  const language = resolveUiLanguage(ctx.tui.prefs?.().uiLanguage)
  const t = (text: string) => uiText(language, text)
  if (row.update === 'registry') {
    const listed = await ctx.pluginManager.listVersions(row.name, undefined, signal)
    if (signal.aborted) return
    if (listed.status === 'refused') {
      await readReference(ctx.tui, `${row.name} · ${t('Update')}`, listed.reason, signal)
      return
    }
    if (listed.versions.length === 0) {
      await readReference(ctx.tui, `${row.name} · ${t('Update')}`, t('No newer versions are published.'), signal)
      return
    }
    const target = await ctx.tui.prompt({ localize: ['title', 'question', 'actions'], ...list,
      title: 'Update bundle',
      question: 'Choose a newer version',
      detail: [
        `${t('Current')}: ${listed.installed}`,
        ...(listed.omitted > 0 ? [t('{count} older versions omitted.').replace('{count}', String(listed.omitted))] : []),
      ].join(' · '),
      options: listed.versions.map(item => ({
        label: item.version,
        value: item.version,
        disabled: !item.bundle || item.incompatible !== undefined,
        description: [
          ...item.tags,
          item.prerelease ? t('Prerelease') : '',
          item.deprecated === undefined ? '' : t('Deprecated'),
          !item.bundle ? t('Not a bundle') : '',
          item.incompatible === undefined ? '' : t('Incompatible'),
        ].filter(Boolean).join(' · '),
        ...(item.deprecated !== undefined ? { preview: item.deprecated }
          : item.incompatible !== undefined ? { preview: `${item.incompatible.name}@${item.incompatible.version}: DSH ${item.incompatible.runtimeVersion} rejects ${JSON.stringify(item.incompatible.requirements)}` } : {}),
      })),
      signal,
    })
    if (target === null || signal.aborted) return
    return confirmUpdate(ctx, row.name, listed.installed, target, { registry: listed.registry }, signal)
  }
  if (row.update === 'git') {
    const spec = await ctx.tui.prompt(askPrompt({ localize: ['title', 'question', 'actions'],
      title: 'Update bundle',
      question: 'Git URL pinned to the target commit',
      ...(row.source === undefined ? {} : { detail: `${t('Current')}: ${row.source}`, initialInput: row.source }),
      signal,
    }))
    if (spec === null || spec.trim() === '' || signal.aborted) return
    const version = await ctx.tui.prompt(askPrompt({ localize: ['title', 'question', 'actions'],
      title: 'Update bundle',
      question: 'Target package version',
      ...(row.version === undefined ? {} : { detail: `${t('Current')}: ${row.version}` }),
      signal,
    }))
    if (version === null || version.trim() === '' || signal.aborted) return
    return confirmUpdate(ctx, row.name, row.version, version.trim(), { spec: spec.trim() }, signal)
  }
  return undefined
}

/** Index text in the reader's language when the index offers one. */
function marketText(text: { readonly en: string } | string): string {
  return typeof text === 'string' ? text : text.en
}

async function discover(ctx: Context, signal: AbortSignal, onSuperseded: () => void): Promise<void> {
  const prompt = (request: TuiPrompt) => ctx.tui.prompt({ dismissLabel: 'Back', ...request, signal: request.signal ?? signal, onSuperseded })
  const market: PluginMarket | undefined = ctx.get('pluginMarket')
  const t = (text: string) => uiText(resolveUiLanguage(ctx.tui.prefs?.().uiLanguage), text)
  if (market === undefined) {
    await readReference(ctx.tui, t('Discover plugins'), t('The plugin market is not mounted in this profile.'), signal)
    return
  }
  const searchPrompt = (query: string) => prompt(askPrompt({ localize: ['title', 'question', 'actions'],
    title: 'Discover plugins', question: 'Search the plugin indexes (empty lists everything)', initialInput: query, signal }))
  const initialQuery = await searchPrompt('')
  if (initialQuery === null || signal.aborted) return
  let query = initialQuery
  type Page = Awaited<ReturnType<PluginMarket['search']>>
  let entries: { page: Page; entry: Page['entries'][number] }[] = []
  const pages = new Map<string, Page>()
  const failures = new Map<string, { offset: number; message: string }>()
  let diagnostic = '', result: ChangeResult | undefined
  const load = async (mode: 'first' | 'refresh' | 'more' | 'retry' = 'first'): Promise<void> => {
    const sources = market.listIndexes()
    const usable = sources.filter(source => source.error === undefined)
    for (const url of pages.keys()) if (!usable.some(source => source.url === url)) pages.delete(url)
    for (const url of failures.keys()) if (!usable.some(source => source.url === url)) failures.delete(url)
    const requests = usable.flatMap(source => {
      const previous = pages.get(source.url)
      const failure = failures.get(source.url)
      const offset = mode === 'more' ? previous?.nextOffset
        : mode === 'retry' ? failure?.offset : 0
      return offset == null ? [] : [{ url: source.url, offset, previous }]
    })
    // The published search API has no per-request abort. Dismissal abandons
    // this read, and only the winning result may update the browser state.
    const dismissed = new AbortController()
    const readSignal = AbortSignal.any([signal, dismissed.signal])
    const progressEnd = new AbortController()
    let progress: Promise<unknown> | undefined
    let stop!: () => void
    const stopped = new Promise<null>(resolve => { stop = () => resolve(null) })
    readSignal.addEventListener('abort', stop, { once: true })
    if (readSignal.aborted) stop()
    const timer = setTimeout(() => {
      if (readSignal.aborted) return
      progress = prompt({ localize: true, title: 'Discover plugins', question: 'Loading plugins…',
        detail: t('Esc returns to the results.'), presentation: 'progress', allowCustom: false, notify: false,
        signal: AbortSignal.any([readSignal, progressEnd.signal]),
      }).then(() => { if (!progressEnd.signal.aborted) dismissed.abort() }, () => dismissed.abort())
    }, 150)
    try {
      const operation = Promise.allSettled(requests.map(async ({ url, offset, previous }) => {
        const queryOptions = { ...(query.trim() === '' ? {} : { text: query.trim() }), sort: { kind: 'relevance' as const }, limit: 20 }
        let page = await market.search(url, { ...queryOptions, offset,
          ...(mode === 'refresh' || (mode === 'retry' && offset === 0) ? { refresh: true } : {}),
          ...(offset > 0 && previous !== undefined ? { fetchedAt: previous.fetchedAt } : {}),
        })
        if (readSignal.aborted) return page
        if (offset > 0 && previous !== undefined) {
          if (page.fetchedAt === previous.fetchedAt) page = { ...page, entries: [...previous.entries, ...page.entries] }
          else page = await market.search(url, { ...queryOptions, offset: 0, fetchedAt: page.fetchedAt })
        }
        return page
      }))
      const settled = await Promise.race([operation, stopped])
      if (signal.aborted) return
      if (settled === null || readSignal.aborted) {
        diagnostic = t('Loading cancelled. Refresh to try again.')
        return
      }
      settled.forEach((response, index) => {
        const request = requests[index]!
        if (response.status === 'fulfilled') {
          pages.set(request.url, response.value)
          failures.delete(request.url)
        } else failures.set(request.url, { offset: request.offset,
          message: response.reason instanceof Error ? response.reason.message : String(response.reason) })
      })
      entries = [...pages.values()].flatMap(page => page.entries.map(entry => ({ page, entry })))
      diagnostic = sources.length === 0 ? t('No plugin index sources are configured. Add one in Settings to browse a market.')
        : [...sources.filter(source => source.error !== undefined).map(source => `${source.url} · ${source.error}`),
          ...[...failures].map(([url, failure]) => `${url} · ${failure.message}`)].join('\n')
    } finally {
      clearTimeout(timer)
      progressEnd.abort()
      await progress
      readSignal.removeEventListener('abort', stop)
    }
  }
  const manageMarketIndexes = async (): Promise<boolean> => {
    if (typeof market.setIndexes !== 'function') {
      diagnostic = t('Plugin market index editing is unavailable in this profile.')
      return false
    }
    let changed = false
    let sourceDiagnostic = ''
    while (!signal.aborted) {
      const current = market.listIndexes()
      const choice = await browse({
        localize: ['title', 'question', 'actions'], ...list,
        title: 'Plugin market sources',
        question: t('Add or remove plugin index URLs'),
        detail: [
          current.length === 0 ? t('No plugin index sources are configured yet.') : t('{count} configured sources').replace('{count}', String(current.length)),
          sourceDiagnostic,
        ].filter(Boolean).join('\n'),
        options: [
          { label: t('Add index URL…'), value: '@add', description: t('Add an HTTPS or Git plugin index URL') },
          ...current.map((source, index) => ({
            label: source.url,
            value: `remove:${index}`,
            description: source.error === undefined ? t('Select to remove') : `${source.error} · ${t('Select to remove')}`,
          })),
          { label: t('Back'), value: '@back' },
        ],
        signal,
      })
      if (choice === null || choice === '@back' || signal.aborted) break
      sourceDiagnostic = ''
      if (choice === '@add') {
        const entered = await prompt(askPrompt({
          localize: ['title', 'question'],
          title: 'Add index URL',
          question: t('Enter a plugin market index URL'),
          signal,
        }))
        if (entered === null || entered.trim() === '' || signal.aborted) continue
        try {
          await market.setIndexes([...current.map(item => item.url), entered.trim()])
          changed = true
          sourceDiagnostic = t('Index source added.')
        } catch (error) {
          sourceDiagnostic = error instanceof Error ? error.message : String(error)
        }
        continue
      }
      if (choice.startsWith('remove:')) {
        const index = Number(choice.slice('remove:'.length))
        const target = current[index]
        if (target === undefined) continue
        const confirmed = await confirmPrompt(prompt, {
          localize: ['title', 'options', 'actions'],
          title: 'Remove index source',
          question: target.url,
          detail: t('Remove this plugin market index source from your profile?'),
          acceptLabel: 'Remove',
          cancelLabel: 'Keep',
          signal,
        })
        if (!confirmed || signal.aborted) continue
        try {
          await market.setIndexes(current.filter((_, at) => at !== index).map(item => item.url))
          changed = true
          sourceDiagnostic = t('Index source removed.')
        } catch (error) {
          sourceDiagnostic = error instanceof Error ? error.message : String(error)
        }
      }
    }
    return changed
  }

  const browse = createPromptBrowser(prompt)
  await load()
  while (!signal.aborted) {
    const feedback = changeFeedback(result)
    const total = [...pages.values()].reduce((sum, page) => sum + page.total, 0)
    const count = pages.size === 0 ? '' : t('Showing {loaded} of {total} plugins').replace('{loaded}', String(entries.length)).replace('{total}', String(total))
    const chosen = await browse({ localize: ['title', 'actions'], ...list,
      title: 'Discover plugins', question: query,
      detail: [count, diagnostic, feedback.detail].filter(Boolean).join('\n'), emptyText: t('No matching plugins.'),
      options: entries.map(({ page, entry }) => {
        const version = entry.versions.find(item => item.version === entry.defaultVersion) ?? entry.versions[0]
        const installStatus = entry.installation.status === 'installed' ? t('Installed')
          : entry.installation.status === 'update-available'
            ? (entry.installation.installedVersion === undefined ? t('Update available') : `${t('Update available')} (${entry.installation.installedVersion})`)
            : entry.installation.status === 'different-version'
              ? (entry.installation.installedVersion === undefined ? t('Installed') : `${t('Installed')} (${entry.installation.installedVersion})`)
              : entry.installation.status === 'provided' ? t('Included with omdsh') : ''
        return {
          label: entry.name, value: JSON.stringify([page.url, entry.name]),
          description: [entry.defaultVersion ?? '', marketText(page.title),
            installStatus,
            version?.compatibility.compatible === false ? t('Incompatible') : '',
          ].filter(Boolean).join(' · '),
          ...(entry.description === undefined ? {} : { preview: marketText(entry.description) }),
        }
      }),
      actions: [
        { key: 'Alt+S', label: 'search', valuePrefix: 'search:', scope: 'list' },
        { key: 'Alt+R', label: 'refresh', valuePrefix: 'refresh:', scope: 'list' },
        ...(typeof market.setIndexes === 'function' ? [{ key: 'Alt+U', label: 'sources', valuePrefix: 'sources:', scope: 'list' as const }] : []),
        ...([...pages.values()].some(page => page.nextOffset !== null) ? [{ key: 'Alt+N', label: 'load more', valuePrefix: 'more:', scope: 'list' as const }] : []),
        ...(failures.size > 0 ? [{ key: 'Alt+T', label: 'retry', valuePrefix: 'retry:', scope: 'list' as const }] : []),
        ...(feedback.actions ?? []),
      ], signal,
    }, query)
    if (chosen === null || signal.aborted) return
    if (chosen === 'result:') { await readChangeDetails(ctx, result, signal); continue }
    if (chosen === 'sources:') {
      if (await manageMarketIndexes()) {
        entries = []; pages.clear(); failures.clear(); result = undefined
        await load('refresh')
      }
      continue
    }
    if (chosen === 'search:') {
      const next = await searchPrompt(query)
      if (next === null || signal.aborted) continue
      if (next !== query) { entries = []; pages.clear(); failures.clear(); result = undefined }
      query = next
      await load()
      continue
    }
    if (chosen === 'refresh:') { await load('refresh'); continue }
    if (chosen === 'more:') { await load('more'); continue }
    if (chosen === 'retry:') { await load('retry'); continue }
    const picked = entries.find(({ page, entry }) => JSON.stringify([page.url, entry.name]) === chosen)
    if (picked === undefined) continue
    if (picked.entry.installation.status === 'provided') {
      diagnostic = t('{name} is included with omdsh. Open /plugins → Bundles to enable or disable it.').replace('{name}', picked.entry.name)
      continue
    }
    const version = picked.entry.versions.find(item => item.version === picked.entry.defaultVersion) ?? picked.entry.versions[0]
    if (version === undefined) { diagnostic = `${picked.entry.name} lists no version.`; continue }
    if (picked.entry.installation.status === 'installed') {
      diagnostic = t('{name} {version} is already installed. Open /plugins → Bundles to manage it.').replace('{name}', picked.entry.name).replace('{version}', version.version)
      continue
    }
    if (version.compatibility.compatible === false) {
      diagnostic = `${picked.entry.name} ${version.version} requires ${Object.entries(version.compatibility.requirements).map(([key, value]) => `${key} ${value}`).join(', ')}.`
      continue
    }
    if (picked.entry.installation.status === 'different-version') {
      diagnostic = t('{name} is installed at {current}. Uninstall it in /plugins → Bundles before installing {target}.')
        .replace('{name}', picked.entry.name)
        .replace('{current}', picked.entry.installation.installedVersion ?? t('another version'))
        .replace('{target}', version.version)
      continue
    }
    try {
      if (picked.entry.installation.status === 'update-available') {
        if (typeof ctx.pluginManager.updateBundle !== 'function') {
          diagnostic = t('{name} cannot be updated automatically from this source. Reinstall it from /plugins → Bundles.').replace('{name}', picked.entry.name)
          continue
        }
        const gitUpdate = version.source?.type === 'git'
        if (gitUpdate && !version.update) {
          diagnostic = t('{name} cannot be updated automatically from this source. Reinstall it from /plugins → Bundles.').replace('{name}', picked.entry.name)
          continue
        }
        const change = await confirmUpdate(
          ctx,
          picked.entry.name,
          picked.entry.installation.installedVersion,
          version.version,
          gitUpdate ? { spec: version.install.spec } : version.install.registry === undefined ? {} : { registry: version.install.registry },
          signal,
        )
        if (change !== undefined) { result = change; await load() }
        continue
      }
      const change = await confirmInstall(ctx, version.install.spec, signal, true)
      if (change !== undefined) { result = change; await load() }
    } catch (error) { diagnostic = error instanceof Error ? error.message : String(error) }
  }
}

async function inspectPluginEntry(ctx: Context, row: PluginInfo, signal: AbortSignal): Promise<ChangeResult | undefined> {
  const language = resolveUiLanguage(ctx.tui.prefs?.().uiLanguage)
  const t = (text: string) => uiText(language, text)
  const description = row.meta?.description
  const introduction = typeof description === 'string' ? description : description?.[language] ?? description?.en
  const reason = pluginReadOnly(row)
  const text = [
    `${t('Module')}  ${row.moduleName}`,
    `${t('Plugin entry')}  ${row.patchId ?? row.entryId}`,
    `${t('Status')}  ${t(row.enabled ? 'Enabled' : 'Disabled')}`,
    `${t('Load state')}  ${row.fiberPhase ?? t('Not mounted')}`,
    ...(introduction === undefined ? [] : ['', introduction]),
    ...(reason === undefined ? [] : ['', `${t('Read-only')}  ${reason === 'terminal-required' ? t('Required by the terminal.') : reason}`]),
    ...(row.diagnostic === undefined ? [] : ['', t('Diagnostic'), row.diagnostic]),
    ...(row.meta?.error === undefined ? [] : ['', t('Diagnostic'), row.meta.error]),
  ].join('\n')
  let position: TuiDocumentPosition | undefined
  while (!signal.aborted) {
    const action = await ctx.tui.prompt({ localize: ['options'], title: row.moduleName, question: '',
      presentation: 'document', documentSource: { text }, allowCustom: false, notify: false, signal,
      ...(position === undefined ? {} : { documentPosition: position }),
      onDocumentPosition: value => { position = value },
      options: [{ label: 'Back', value: 'back' },
        ...(ctx.tui.copyText === undefined ? [] : [{ label: 'Copy details', value: 'copy' }]),
        ...(reason === undefined ? [{ label: row.enabled ? 'Disable' : 'Enable', value: 'toggle' }] : [])] })
    if (signal.aborted || action === null || action === 'back') return
    if (action === 'copy') await ctx.tui.copyText?.(text, t('Plugin entry'))
    if (action === 'toggle' && reason === undefined) {
      const confirmed = await confirmPrompt(request => ctx.tui.prompt(request), { localize: ['title', 'options'],
        title: 'Plugin entry', question: row.moduleName, acceptLabel: row.enabled ? 'Disable' : 'Enable', cancelLabel: null, signal })
      if (confirmed && !signal.aborted) {
        const current = (await ctx.pluginManager.listPlugins()).find(item => item.entryId === row.entryId)
        if (signal.aborted || current === undefined || current.enabled !== row.enabled || pluginReadOnly(current) !== undefined) return
        return ctx.pluginManager.setPluginEnabled(row.entryId, !row.enabled)
      }
    }
  }
}

/** Retired bundled Codex/Claude providers no longer shipped by omdsh. */
const RETIRED_BUNDLES = new Set([
  '@deepseek-ai/dsh-subagent-codex',
  '@deepseek-ai/dsh-subagent-claude-code',
])

async function browseBundles(ctx: Context, signal: AbortSignal): Promise<void> {
  const browse = createPromptBrowser(request => ctx.tui.prompt(request))
  const language = resolveUiLanguage(ctx.tui.prefs?.().uiLanguage)
  let result: ChangeResult | undefined
  while (!signal.aborted) {
    const rows = (await ctx.pluginManager.listBundles()).filter(row => !RETIRED_BUNDLES.has(row.name) || row.availability === 'profile')
    const selected = await browse({ localize: ['title', 'question', 'actions'], ...list, ...changeFeedback(result), title: 'Bundles', question: 'Choose a bundle',
      options: rows.map(row => ({
        label: row.name, value: row.name,
        description: [
          row.version ?? row.installTarget?.version ?? '',
          uiText(language, bundleStatus(row)),
          ...(row.error === undefined ? [] : [row.error.diagnostic ?? row.error.code]),
        ].filter(Boolean).join(' · '),
      })), signal })
    if (selected === null || signal.aborted) return
    if (selected === 'result:') { await readChangeDetails(ctx, result, signal); continue }
    if (!rows.some(row => row.name === selected)) continue
    let choice: string | null = null
    while (!signal.aborted) {
      const row = (await ctx.pluginManager.listBundles()).find(row => row.name === selected && (!RETIRED_BUNDLES.has(row.name) || row.availability === 'profile'))
      if (row === undefined || signal.aborted) break
      const ownership = row.availability === 'installation'
        ? 'Included with omdsh. Use Enable or Disable to manage this bundle. It updates with omdsh and cannot be uninstalled separately.'
        : row.installed ? 'Installed in this profile. Uninstall unloads the bundle and removes its package from this profile.' : undefined
      const language = resolveUiLanguage(ctx.tui.prefs?.().uiLanguage)
      const detail = [ownership, row.description].filter(Boolean).join('\n\n')
      const canReadDetail = typeof ctx.pluginManager.readBundleDetail === 'function'
        && (row.availability !== 'missing' || row.installTarget !== undefined)
      const canUpdate = row.readOnlyReason === undefined && row.update !== undefined && typeof ctx.pluginManager.updateBundle === 'function'
      choice = await ctx.tui.prompt({ localize: ['question', 'options', 'actions'], title: row.name, question: 'Manage bundle', ...changeFeedback(result),
        detail: [detail, row.readOnlyReason, changeFeedback(result).detail].filter(Boolean).join('\n\n'),
        ...(choice === null ? {} : { initialValue: choice }),
        options: [
          ...(canReadDetail ? [{ label: 'Details', value: 'detail', group: 'Info' }] : []),
          ...(row.readOnlyReason === undefined ? [
            ...(row.installTarget === undefined || row.availability === 'installation' ? [] : [{ label: row.availability === 'missing' ? 'Install' : 'Reinstall', value: 'install', group: 'Actions' }]),
            ...(canUpdate ? [{ label: 'Update', value: 'update', group: 'Actions' }] : []),
            ...(row.availability === 'missing' || row.error !== undefined && !row.enabled ? [] : [{ label: row.enabled ? 'Disable' : 'Enable', value: 'toggle', group: 'Actions' }]),
            ...(row.removable ? [{ label: row.installed ? 'Uninstall' : 'Remove from profile', value: 'remove', group: 'Danger zone', tone: 'danger' as const }] : []),
          ] : []),
        ], dismissLabel: 'Back', allowCustom: false, notify: false, signal })
      if (signal.aborted || choice === null) break
      if (choice === 'result:') { await readChangeDetails(ctx, result, signal); continue }
      if (choice === 'detail' && canReadDetail) {
        try {
          const doc = await ctx.pluginManager.readBundleDetail(row.name, language)
          if (signal.aborted) break
          const markdown = doc.status === 'found' ? doc.markdown : uiText(language, 'No README or detail document is available for this bundle.')
          await readReference(ctx.tui, `${row.name} · ${uiText(language, 'Details')}`, markdown, signal)
        } catch (error) {
          if (signal.aborted) break
          await readReference(ctx.tui, `${row.name} · ${uiText(language, 'Details')}`, error instanceof Error ? error.message : String(error), signal)
        }
        continue
      }
      if (choice === 'install' && row.installTarget !== undefined) result = await confirmInstall(ctx, row.installTarget.spec, signal, true) ?? result
      if (choice === 'update' && canUpdate) result = await chooseBundleUpdate(ctx, row, signal) ?? result
      if (choice === 'toggle') result = await ctx.pluginManager.setBundleEnabled(row.name, !row.enabled)
      if (choice === 'remove' && row.removable) {
        const consent = await confirmPrompt(request => ctx.tui.prompt(request), { localize: ['title', 'options', 'actions'],
          title: row.installed ? 'Uninstall bundle' : 'Remove bundle from profile',
          question: row.name,
          detail: row.installed
            ? 'Unload this bundle and remove its package for every session using this profile.'
            : 'Remove this bundle from the profile selection. No installed package is removed.',
          acceptLabel: row.installed ? 'Uninstall' : 'Remove from profile',
          cancelLabel: null,
          signal,
        })
        if (consent && !signal.aborted) result = await ctx.pluginManager.removeBundle(row.name)
      }
    }
  }
}

function connectorTitle(entry: (typeof OFFICIAL_CONNECTOR_CATALOG)[number], language: string): string {
  return connectorText(entry.meta.title, language)
}

function connectorDescription(entry: (typeof OFFICIAL_CONNECTOR_CATALOG)[number], language: string): string {
  return connectorText(entry.meta.description, language)
}

function connectorAccountButtons(account: ConnectorAccountEntry | undefined): ConnectorAccountButton[] {
  if (account === undefined) return []
  return [
    ...account.display.buttons,
    ...account.display.notes.flatMap(note => note.button === undefined ? [] : [note.button]),
  ]
}

async function browseConnectors(ctx: Context, outerSignal: AbortSignal, onSuperseded: () => void): Promise<void> {
  const lifetime = new AbortController()
  const signal = AbortSignal.any([outerSignal, lifetime.signal])
  const superseded = (): void => { lifetime.abort(); onSuperseded() }
  const prompt = (request: TuiPrompt): Promise<string | null> => ctx.tui.prompt({
    ...request, signal, notify: false, onSuperseded: superseded,
  })
  const browse = createPromptBrowser(prompt)
  const accounts = connectorAccountsOf(ctx)
  const watchAbort = new AbortController()
  const watchTask = accounts === undefined ? undefined : (async () => {
    try {
      for await (const _view of accounts.watch(AbortSignal.any([signal, watchAbort.signal]))) { /* prompt refresh reads entries() */ }
    } catch {
      // Aborting the panel closes the watcher.
    }
  })()
  let result: ChangeResult | undefined
  try {
    while (!signal.aborted) {
      const language = resolveUiLanguage(ctx.tui.prefs?.().uiLanguage)
      const t = (source: string, values?: Readonly<Record<string, string | number>>): string => uiTextScoped(language, 'connectors', source, values)
      const bundles = await ctx.pluginManager.listBundles()
      if (signal.aborted) return
      const feedback = changeFeedback(result)
      const detail = (): string => [
        t('Official connectors are installed on demand. Installing may download a native CLI and store account data outside the workspace.'),
        changeFeedback(result).detail,
      ].filter(Boolean).join('\n\n')
      const options = (): NonNullable<TuiPrompt['options']> => {
        const entries = accounts?.entries() ?? []
        return OFFICIAL_CONNECTOR_CATALOG.map(entry => {
          const row = bundles.find(bundle => bundle.name === entry.packageName)
          const account = entries.find(candidate => candidate.packageName === entry.packageName)
          const status = [
            row === undefined ? t('Not installed') : uiText(language, bundleStatus(row)),
            account === undefined ? '' : connectorText(account.display.status, language),
          ].filter(Boolean).join(' · ')
          return {
            label: connectorTitle(entry, language), value: entry.packageName,
            badge: {
              label: status,
              tone: row === undefined ? 'muted' as const : row.error !== undefined ? 'error' as const : row.enabled ? 'success' as const : 'muted' as const,
            },
            preview: connectorDescription(entry, language),
          }
        })
      }
      const selected = await browse({ localize: ['actions'], ...list, ...feedback,
        title: t('Connectors'),
        question: t('Choose a connector to install or manage'),
        detail: detail(), refreshDocument: detail,
        options: options(), refreshOptions: options, dismissLabel: t('Back'), signal })
      if (selected === null || signal.aborted) return
      if (selected === 'result:') { await readChangeDetails(ctx, result, signal, prompt); continue }
      const catalog = OFFICIAL_CONNECTOR_CATALOG.find(entry => entry.packageName === selected)
      if (catalog === undefined) continue
      const next = await manageConnector(ctx, catalog, accounts, signal, result, onSuperseded)
      if (next !== undefined) result = next
    }
  } finally {
    watchAbort.abort()
    await watchTask?.catch(() => undefined)
    lifetime.abort()
  }
}

async function manageConnector(
  ctx: Context,
  catalog: (typeof OFFICIAL_CONNECTOR_CATALOG)[number],
  accounts: ConnectorAccounts | undefined,
  outerSignal: AbortSignal,
  initial: ChangeResult | undefined,
  onSuperseded: () => void,
): Promise<ChangeResult | undefined> {
  const lifetime = new AbortController()
  const signal = AbortSignal.any([outerSignal, lifetime.signal])
  const superseded = (): void => { lifetime.abort(); onSuperseded() }
  const prompt = (request: TuiPrompt): Promise<string | null> => ctx.tui.prompt({
    ...request, signal, notify: false, onSuperseded: superseded,
  })
  const browse = createPromptBrowser(prompt)
  const referenceSurface = {
    prompt,
    ...(ctx.tui.copyText === undefined ? {} : { copyText: (text: string, label?: string) => ctx.tui.copyText!(text, label) }),
  }
  let result = initial
  let diagnostic = ''
  const opened = new Set<string>()
  const autoOpen = (account: ConnectorAccountEntry | undefined): void => {
    const operation = account?.operation
    if (operation?.authorizationUrl === undefined) return
    const key = `${String(operation.id)}:${operation.authorizationUrl}`
    if (opened.has(key)) return
    opened.add(key)
    openExternal(operation.authorizationUrl)
  }
  const existing = accounts?.entries().find(candidate => candidate.packageName === catalog.packageName)
  if (existing?.operation?.authorizationUrl !== undefined) opened.add(`${String(existing.operation.id)}:${existing.operation.authorizationUrl}`)
  const watchAbort = new AbortController()
  const watchTask = accounts === undefined ? undefined : (async () => {
    try {
      for await (const view of accounts.watch(AbortSignal.any([signal, watchAbort.signal]))) {
        autoOpen(view.accounts.find(candidate => candidate.packageName === catalog.packageName))
      }
    } catch {
      // Aborting the panel closes the watcher.
    }
  })()
  try {
    while (!signal.aborted) {
      const language = resolveUiLanguage(ctx.tui.prefs?.().uiLanguage)
      const t = (source: string, values?: Readonly<Record<string, string | number>>): string => uiTextScoped(language, 'connectors', source, values)
      const bundles = await ctx.pluginManager.listBundles()
      if (signal.aborted) return result
      const row = bundles.find(bundle => bundle.name === catalog.packageName)
      const title = connectorTitle(catalog, language)
      const currentAccount = (): ConnectorAccountEntry | undefined => accounts?.entries().find(candidate => candidate.packageName === catalog.packageName)
      const platformSupported = catalog.platforms === undefined || catalog.platforms.includes(process.platform)
      const detail = (): string => {
        const account = currentAccount()
        const display = account?.display
        const authUrl = account?.operation?.authorizationUrl
        const lines: string[] = [connectorDescription(catalog, language)]
        lines.push(`${t('Status')}: ${row === undefined ? t('Not installed') : uiText(language, bundleStatus(row))}${row?.version === undefined ? '' : ` · v${row.version}`}`)
        if (!platformSupported) lines.push(t('This connector does not support this host platform ({platform}).', { platform: process.platform }))
        if (row?.error !== undefined) lines.push(`${t('Error')}: ${row.error.diagnostic ?? row.error.code}`)
        lines.push('', t('Installing a connector may download a native CLI and require build-script approval. Credentials are stored by the vendor CLI or keychain outside the workspace and are shared with your terminal; sandboxed token refreshes may request approval.'))
        if (account !== undefined && display !== undefined) {
          lines.push('', `${connectorText(account.copy.title, language)}: ${[
            connectorText(display.status, language),
            display.badge === undefined ? '' : connectorText(display.badge, language),
          ].filter(Boolean).join(' · ')}`)
          if (display.detail !== undefined) lines.push(connectorText(display.detail, language))
          for (const note of display.notes) lines.push(connectorText(note.text, language))
          if (display.failure !== undefined) {
            lines.push(connectorText(display.failure.text, language))
            if (display.failure.details !== undefined) lines.push(...display.failure.details)
          }
          if (account.result?.notice !== undefined) lines.push(connectorText(account.result.notice, language))
          if (authUrl !== undefined) lines.push(`${t('Authorization URL')}: ${authUrl}`)
          lines.push(connectorText(account.copy.hint, language))
        }
        const feedback = changeFeedback(result)
        if (feedback.detail !== undefined) lines.push('', feedback.detail)
        if (diagnostic !== '') lines.push('', diagnostic)
        return lines.join('\n')
      }
      const options = (): NonNullable<TuiPrompt['options']> => {
        const account = currentAccount()
        const buttons = connectorAccountButtons(account)
        const authUrl = account?.operation?.authorizationUrl
        const connectorGroup = t('Connector')
        const accountGroup = t('Account')
        const actionGroup = t('Actions')
        const list: Array<NonNullable<TuiPrompt['options']>[number]> = []
        if (platformSupported && row?.installed !== true && row?.availability !== 'installation') {
          list.push({
            label: t('Install'), value: 'install', group: connectorGroup,
            preview: `${catalog.packageName}@${getDshRuntimeVersion()}`,
            submitLabel: t('Install'),
          })
        }
        if (row !== undefined) {
          if (row.availability !== 'missing' || row.enabled) {
            list.push({
              label: t(row.enabled ? 'Disable' : 'Enable'), value: 'toggle', group: connectorGroup,
              preview: t(row.enabled ? 'Unload this connector and withdraw its tools without removing the package.' : 'Load this connector and expose its tools.'),
              submitLabel: t(row.enabled ? 'Disable' : 'Enable'),
            })
          }
          if (row.readOnlyReason === undefined && typeof ctx.pluginManager.readBundleDetail === 'function') {
            list.push({ label: t('Details'), value: 'detail', group: connectorGroup, preview: t('Read the bundle documentation.') })
          }
          if (row.removable) {
            list.push({
              label: t(row.installed ? 'Uninstall' : 'Remove from profile'), value: 'remove', group: connectorGroup,
              tone: 'danger' as const,
              preview: t(row.installed ? 'Unload this connector and remove its package from this profile.' : 'Remove this connector from the profile selection.'),
              submitLabel: t(row.installed ? 'Uninstall' : 'Remove'),
            })
          }
        }
        buttons.forEach((button, index) => {
          list.push({ label: connectorText(button.label, language), value: `account:${index}`, group: accountGroup })
        })
        if (authUrl !== undefined) {
          list.push({ label: t('Open authorization page'), value: 'open-link', group: accountGroup, preview: authUrl })
          if (ctx.tui.copyText !== undefined) list.push({ label: t('Copy authorization link'), value: 'copy-link', group: accountGroup, preview: authUrl })
        }
        if (accounts !== undefined) list.push({ label: t('Refresh'), value: 'refresh', group: actionGroup, preview: t('Re-read connector status and account state.') })
        return list
      }
      const chosen = await browse({ localize: ['actions'], ...list, ...changeFeedback(result),
        title, question: t('Manage this connector'), detail: detail(), refreshDocument: detail,
        options: options(), refreshOptions: options, dismissLabel: t('Back'), signal })
      if (chosen === null || signal.aborted) return result
      if (chosen === 'result:') { await readChangeDetails(ctx, result, signal, prompt); continue }
      if (chosen === 'install') {
        if (!platformSupported) continue
        const spec = `${catalog.packageName}@${getDshRuntimeVersion()}`
        try {
          result = await confirmInstall(ctx, spec, signal, true, t('This connector may download a native CLI and ask to approve its build/install scripts. Its credentials may be stored in the host CLI or keychain outside the workspace and shared with your terminal; sandboxed refreshes may require approval.'), prompt) ?? result
        } catch (error) {
          if (!signal.aborted) diagnostic = error instanceof Error ? error.message : String(error)
          continue
        }
        if (signal.aborted) return result
        diagnostic = result?.application === 'failed' || result?.error !== undefined ? changeText(result) : ''
        accounts?.refresh()
        continue
      }
      if (chosen === 'toggle' && row !== undefined) {
        result = await ctx.pluginManager.setBundleEnabled(catalog.packageName, !row.enabled)
        accounts?.refresh()
        continue
      }
      if (chosen === 'detail' && row !== undefined) {
        try {
          const doc = await ctx.pluginManager.readBundleDetail!(catalog.packageName, language)
          if (signal.aborted) return result
          const markdown = doc.status === 'found' ? doc.markdown : t('No README or detail document is available for this bundle.')
          await readReference(referenceSurface, `${title} · ${t('Details')}`, markdown, signal)
        } catch (error) {
          if (!signal.aborted) diagnostic = error instanceof Error ? error.message : String(error)
        }
        continue
      }
      if (chosen === 'remove' && row !== undefined && row.removable) {
        const consent = await confirmPrompt(prompt, { localize: ['title', 'options', 'actions'],
          title: t(row.installed ? 'Uninstall connector' : 'Remove connector from profile'),
          question: title,
          detail: t(row.installed
            ? 'Unload this connector and remove its package for every session using this profile. Native login and user settings are kept.'
            : 'Remove this connector from the profile selection. No installed package is removed.'),
          acceptLabel: t(row.installed ? 'Uninstall' : 'Remove from profile'),
          cancelLabel: null,
          signal,
        })
        if (consent && !signal.aborted) {
          result = await ctx.pluginManager.removeBundle(catalog.packageName)
          accounts?.refresh()
        }
        continue
      }
      if (chosen === 'open-link') {
        const url = currentAccount()?.operation?.authorizationUrl
        if (url !== undefined) openExternal(url)
        continue
      }
      if (chosen === 'copy-link') {
        const url = currentAccount()?.operation?.authorizationUrl
        if (url !== undefined) await ctx.tui.copyText?.(url, t('Authorization URL'))
        continue
      }
      if (chosen === 'refresh') { accounts?.refresh(); diagnostic = ''; continue }
      if (chosen.startsWith('account:')) {
        const account = currentAccount()
        const buttons = connectorAccountButtons(account)
        const button = buttons[Number(chosen.slice(8))]
        if (account === undefined || accounts === undefined || button === undefined) continue
        if (button.confirm !== undefined) {
          const confirmed = await confirmPrompt(prompt, {
            title: connectorText(button.confirm.title, language),
            question: connectorText(button.confirm.body, language),
            acceptLabel: connectorText(button.confirm.label, language),
            cancelLabel: t('Cancel'),
            signal,
          })
          if (!confirmed || signal.aborted) continue
        }
        try {
          if (button.command.kind === 'start') {
            const id = await accounts.start(account.key, button.command.operation)
            const current = currentAccount()
            if (current?.operation?.id === id) autoOpen(current)
          } else if (button.command.kind === 'cancel') {
            if (account.operation !== undefined) await accounts.cancel(account.key, account.operation.id)
          } else {
            const url = currentAccount()?.operation?.authorizationUrl
            if (url !== undefined) openExternal(url)
          }
          diagnostic = ''
        } catch (error) {
          if (!signal.aborted) diagnostic = error instanceof Error ? error.message : String(error)
        }
        continue
      }
    }
    return result
  } finally {
    watchAbort.abort()
    await watchTask?.catch(() => undefined)
    lifetime.abort()
  }
}

async function manage(ctx: Context, invocation: CommandInvocation, signal: AbortSignal, configurationCtx?: Context): Promise<CommandResult> {
  if (invocation.rawInput.trim() !== '') return { kind: 'error', text: 'Usage: /plugins' }
  if (invocation.agent.status === 'running') return { kind: 'error', text: 'Wait for the current turn to finish before managing plugins.' }
  const navigation = new AbortController()
  signal = AbortSignal.any([signal, navigation.signal])
  const onSuperseded = (): void => navigation.abort()
  const browse = createPromptBrowser(request => ctx.tui.prompt({ ...request, onSuperseded }))
  let result: ChangeResult | undefined
  while (!signal.aborted) {
    const runtime = ctx.get('omdshSession')
    const creator = runtime === undefined ? undefined : (await runtime.agentPresets()).find(preset => preset.id === 'cordis')
    if (signal.aborted) break
    const action = await browse({ localize: true, ...list, ...changeFeedback(result), title: 'Plugins', question: 'Manage this profile',
      detail: [uiText(resolveUiLanguage(ctx.tui.prefs?.().uiLanguage), 'Changes affect every session using this profile. Package replacements may require a restart.'), changeFeedback(result).detail].filter(Boolean).join('\n\n'),
      options: [
        ...(configurationCtx === undefined ? [] : [{ label: 'Configure plugins', value: 'configure', description: 'Shell, subagents, web providers and installed plugin settings.' }]),
        ...(runtime === undefined ? [] : [{ label: 'Let the agent create a plugin', value: 'creator', disabled: creator === undefined || creator.broken !== undefined, description: creator === undefined ? 'Creator is unavailable in this profile.' : creator.broken ?? 'Start Creator without changing your default Agent preset.' }]),
        { label: 'Plugin entries', value: 'entries' },
        { label: 'Bundles', value: 'bundles' },
        { label: 'Connectors', value: 'connectors', description: 'Install, enable, and connect official third-party connectors.' },
        { label: 'Discover', value: 'discover', description: 'Browse the plugin indexes this profile configures and install an entry.' },
        { label: 'Install bundle', value: 'install' },
      ], signal })
    if (action === null) break
    if (action === 'result:') { await readChangeDetails(ctx, result, signal); continue }
    if (action === 'creator') return startCreator(ctx, { ...invocation, signal })
    if (action === 'configure') {
      if (configurationCtx === undefined) continue
      while (!signal.aborted) {
        const entries = pluginSettingsEntries(configurationCtx).filter(entry => ['tools', 'agent', 'integrations', 'advanced'].includes(entry.section ?? 'advanced'))
        const language = resolveUiLanguage(ctx.tui.prefs?.().uiLanguage)
        const t = (text: string) => uiText(language, text)
        const groupLabel = (section: string | undefined): string => section === 'tools' ? t('Tools')
          : section === 'agent' ? t('Agents') : section === 'integrations' ? t('Integrations') : t('Other settings')
        const groupOrder = [t('Tools'), t('Agents'), t('Integrations'), t('Other settings'), t('Additional fields'), t('Plugin configuration')]
        const groupRank = (group: string | undefined): number => {
          const index = group === undefined ? -1 : groupOrder.indexOf(group)
          return index < 0 ? groupOrder.length : index
        }
        const options = entries.map(entry => {
          const detail = entry.summary ?? entry.description
          const advanced = entry.section === 'advanced'
          const primary = advanced ? entries.find(other => other.section !== 'advanced' && other.id === entry.namespace) : undefined
          const baseLabel = entry.rawLabel === true ? entry.label : t(entry.label)
          const label = advanced
            ? `${t('Advanced')} · ${primary === undefined ? baseLabel : primary.rawLabel === true ? primary.label : t(primary.label)}`
            : baseLabel
          return {
            label,
            value: entry.id,
            group: advanced ? t(entry.subgroup ?? 'Plugin configuration') : groupLabel(entry.section),
            description: entry.rawDescription === true || entry.rawValue === true ? detail : t(detail),
          }
        }).sort((left, right) => groupRank(left.group) - groupRank(right.group))
        const id = await browse({ localize: ['title', 'question', 'actions'], ...list, title: 'Plugin settings', question: 'Choose a plugin to configure',
          options, signal })
        if (id === null || signal.aborted) break
        if (entries.some(entry => entry.id === id)) await editSettingsEntry(configurationCtx, id, signal)
      }
      continue
    }
    if (action === 'discover') { await discover(ctx, signal, onSuperseded); continue }
    if (action === 'entries') {
      let entryResult: ChangeResult | undefined
      while (!signal.aborted) {
        const rows = await ctx.pluginManager.listPlugins()
        if (signal.aborted) break
        const language = resolveUiLanguage(ctx.tui.prefs?.().uiLanguage)
        const t = (text: string) => uiText(language, text)
        const id = await browse({ localize: ['title', 'question', 'actions'], ...list, ...changeFeedback(entryResult), title: 'Plugin entries', question: 'Choose an entry to inspect',
          options: rows.map(row => {
            const readOnly = pluginReadOnly(row)
            return {
              label: row.patchId ?? String(row.entryId), value: String(row.entryId),
              description: [
                t(row.enabled ? 'Enabled' : 'Disabled'),
                t(row.fiberPhase ?? 'not mounted'),
                row.moduleName,
                ...(readOnly === undefined ? [] : [readOnly]),
              ].join(' · '),
            }
          }), signal })
        if (id === 'result:') { await readChangeDetails(ctx, entryResult, signal); continue }
        const row = rows.find(row => row.entryId === id)
        if (row === undefined || signal.aborted) break
        const change = await inspectPluginEntry(ctx, row, signal)
        if (change !== undefined) entryResult = change
      }
    } else if (action === 'bundles') {
      await browseBundles(ctx, signal)
    } else if (action === 'connectors') {
      await browseConnectors(ctx, signal, onSuperseded)
    } else if (action === 'install') {
      const spec = await ctx.tui.prompt(askPrompt({ localize: ['title', 'question', 'actions'], title: 'Install bundle', question: 'Package name, version, Git URL, or absolute path', signal }))
      if (spec === null || spec.trim() === '' || signal.aborted) continue
      result = await confirmInstall(ctx, spec.trim(), signal) ?? result
    }
  }
  return { kind: 'success' }
}

export function apply(ctx: Context): void {
  const closing = new AbortController()
  const configurations = new Map<string, { ctx: Context; signal: AbortSignal }>()
  // Configuration is optional. Each editor receives the services declared by its scope.
  for (const services of [['settings'], ['settings', 'credentials']]) {
    const key = services.join(',')
    ctx.inject(services, configurationCtx => {
      const lifetime = new AbortController()
      configurations.set(key, { ctx: configurationCtx, signal: lifetime.signal })
      configurationCtx.effect(() => () => { configurations.delete(key); lifetime.abort() })
    })
  }
  registerCommands(ctx, [{ name: 'plugins', description: 'Manage profile plugins and bundles', handler: async invocation => {
    const configuration = configurations.get('settings,credentials') ?? configurations.get('settings')
    const signal = AbortSignal.any([invocation.signal, closing.signal, ...(configuration === undefined ? [] : [configuration.signal])])
    try { return await manage(ctx, invocation, signal, configuration?.ctx) }
    catch (error) { return { kind: 'error', text: error instanceof Error ? error.message : String(error) } }
  } }], 'omdsh plugin commands')
  ctx.effect(() => () => { closing.abort() })
}
