/** Settings UI for OAR-backed external subagents, backed by the profile config editor. */

import type { Context } from '@deepseek-ai/cordis'
import type { PromptSummaryRow, TuiPrompt } from '../definition.ts'
import type { PluginSettingsEntry } from '../views/settings-list.ts'
import { askPrompt, choosePrompt, confirmPrompt } from '../prompt-intents.ts'
import { resolveUiLanguage, uiText } from '../locale/index.ts'

export interface OarRuntimeSpec {
  readonly id: string
  readonly entryId: string
  readonly providerName: string
  readonly runtime: string
  readonly label: string
  readonly display: string
  readonly binary: string
  readonly supportsLaunchArgs: boolean
  readonly bundled?: boolean
}

export const OAR_RUNTIMES: readonly OarRuntimeSpec[] = [
  { id: 'codex', entryId: 'subagent-oar-codex', providerName: 'oar-codex', runtime: 'codex', label: 'Codex (OAR)', display: 'Codex', binary: 'codex', supportsLaunchArgs: true },
  { id: 'claude', entryId: 'subagent-oar-claude', providerName: 'oar-claude', runtime: 'claude', label: 'Claude Code (OAR)', display: 'Claude Code', binary: 'claude', supportsLaunchArgs: true },
  { id: 'antigravity', entryId: 'subagent-oar-antigravity', providerName: 'oar-antigravity', runtime: 'antigravity', label: 'Antigravity (OAR)', display: 'Antigravity', binary: process.platform === 'win32' ? 'agy_acp_server.exe' : 'agy_acp_server.par', supportsLaunchArgs: true },
  { id: 'grok', entryId: 'subagent-oar-grok', providerName: 'oar-grok', runtime: 'grok', label: 'Grok (OAR)', display: 'Grok', binary: 'grok', supportsLaunchArgs: true },
  { id: 'kimi', entryId: 'subagent-oar-kimi', providerName: 'oar-kimi', runtime: 'kimi', label: 'Kimi Code (OAR)', display: 'Kimi Code', binary: 'kimi', supportsLaunchArgs: true },
  { id: 'opencode', entryId: 'subagent-oar-opencode', providerName: 'oar-opencode', runtime: 'opencode', label: 'OpenCode (OAR)', display: 'OpenCode', binary: 'opencode', supportsLaunchArgs: true },
  { id: 'pi', entryId: 'subagent-oar-pi', providerName: 'oar-pi', runtime: 'pi', label: 'Pi (OAR)', display: 'Pi', binary: 'Pi SDK', supportsLaunchArgs: false, bundled: true },
]

interface OarConfigEntry {
  readonly fiber?: unknown
  readonly options: { readonly id: string; readonly name?: string; readonly config?: Record<string, unknown> }
}

interface OarConfigEditor {
  entries(): OarConfigEntry[]
  edit(entry: OarConfigEntry, change: (current: Record<string, unknown>, inherited: Record<string, unknown>) => Record<string, unknown>): Promise<void>
}

const object = (value: unknown): Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value) ? value as Record<string, unknown> : {}

const stringValue = (value: unknown): string | undefined =>
  typeof value === 'string' && value.trim() !== '' ? value : undefined

const launchArgs = (value: unknown): string[] =>
  Array.isArray(value) ? value.filter((item): item is string => typeof item === 'string') : []

const editorOf = (ctx: Context): OarConfigEditor | undefined =>
  ctx.get('configEditor') as OarConfigEditor | undefined

const entryById = (editor: OarConfigEditor, id: string): OarConfigEntry | undefined =>
  editor.entries().find(entry => entry.options.id === id)

const entryOf = (editor: OarConfigEditor, spec: OarRuntimeSpec): OarConfigEntry | undefined =>
  entryById(editor, spec.entryId)

export const OAR_GROUP_ID = 'oar:runtimes'
const CORE_FEATURE = 'subagent-oar'
const EXPERIMENTAL_FEATURE = 'subagent-oar-experimental'

function featureStatesOf(ctx: Context): Readonly<Record<string, boolean>> | undefined {
  return ctx.tui.featureStates?.()
}

function coreFeatureOn(ctx: Context, editor: OarConfigEditor): boolean {
  const states = featureStatesOf(ctx)
  if (states !== undefined && states[CORE_FEATURE] !== undefined) return states[CORE_FEATURE] === true
  return entryById(editor, 'subagent-oar-codex')?.fiber !== undefined
    || entryById(editor, 'subagent-oar-claude')?.fiber !== undefined
}

function experimentalFeatureOn(ctx: Context, editor: OarConfigEditor): boolean {
  const states = featureStatesOf(ctx)
  if (states !== undefined && states[EXPERIMENTAL_FEATURE] !== undefined) return states[EXPERIMENTAL_FEATURE] === true
  return OAR_RUNTIMES.slice(2).some(spec => entryOf(editor, spec)?.fiber !== undefined)
}

async function setFeatureEnabled(ctx: Context, id: string, enabled: boolean, errorText: string): Promise<void> {
  const setFeature = ctx.tui.setFeature?.bind(ctx.tui)
  if (setFeature === undefined) throw new Error(errorText)
  if (!await setFeature(id, enabled)) throw new Error(errorText)
}

async function waitForCondition(check: () => boolean, signal: AbortSignal, timeoutMs = 2_000): Promise<boolean> {
  const deadline = Date.now() + timeoutMs
  while (!signal.aborted) {
    if (check()) return true
    if (Date.now() >= deadline) return false
    await new Promise<void>((resolve) => {
      const onAbort = (): void => { clearTimeout(timer); resolve() }
      const timer = setTimeout(() => { signal.removeEventListener('abort', onAbort); resolve() }, 50)
      signal.addEventListener('abort', onAbort, { once: true })
    })
  }
  return false
}

function waitForRuntimes(editor: OarConfigEditor, specs: readonly OarRuntimeSpec[], active: boolean, signal: AbortSignal): Promise<boolean> {
  return waitForCondition(() => {
    const present = specs.filter(spec => entryOf(editor, spec) !== undefined)
    return present.length > 0 && present.every(spec => (entryOf(editor, spec)?.fiber !== undefined) === active)
  }, signal)
}

function featuresSwitchable(ctx: Context, writable: boolean): boolean {
  return writable && ctx.tui.setFeature !== undefined && featureStatesOf(ctx) !== undefined
}

function stripQuotes(value: string): string {
  return value.startsWith('"') && value.endsWith('"') ? value.slice(1, -1) : value
}

function flagValue(args: readonly string[], flag: string): string | undefined {
  for (let index = 0; index < args.length; index++) {
    const arg = args[index]!
    if (arg === flag) return args[index + 1]
    if (arg.startsWith(`${flag}=`)) return arg.slice(flag.length + 1)
  }
  return undefined
}

function hasFlag(args: readonly string[], flag: string): boolean {
  return args.some(arg => arg === flag || arg.startsWith(`${flag}=`))
}

function riskyLaunchArgs(spec: OarRuntimeSpec, args: readonly string[]): boolean {
  if (spec.runtime === 'claude') {
    if (hasFlag(args, '--dangerously-skip-permissions')) return true
    const mode = flagValue(args, '--permission-mode')
    if (mode === undefined || mode.trim() === '' || mode === 'bypassPermissions') return true
    return flagValue(args, '--permission-prompts') !== 'none'
  }
  if (spec.runtime === 'codex') return args.some(arg => /danger-full-access|dangerously-bypass/iu.test(arg))
  return args.some(arg => /danger|bypass|skip[-_]permissions|full[-_]access|yolo|auto[-_]approve/iu.test(arg))
}

function permissionsSummary(spec: OarRuntimeSpec, args: readonly string[], t: (source: string, values?: Record<string, string | number>) => string): {
  value: string
  tone: NonNullable<PromptSummaryRow['tone']>
} {
  if (spec.runtime === 'claude') {
    if (hasFlag(args, '--dangerously-skip-permissions')) return { value: t('Permission bypass flag'), tone: 'error' }
    const mode = flagValue(args, '--permission-mode')
    const prompts = flagValue(args, '--permission-prompts')
    if (mode === undefined || mode.trim() === '') return { value: t('OAR default (permission bypass)'), tone: 'error' }
    if (mode === 'bypassPermissions') return { value: mode, tone: 'error' }
    if (prompts !== 'none') return { value: t('{mode} · prompts enabled', { mode }), tone: 'warning' }
    return { value: t('{mode} · no prompts', { mode }), tone: mode === 'dontAsk' || mode === 'plan' ? 'default' : 'warning' }
  }
  if (spec.runtime !== 'codex') {
    if (spec.bundled === true) return { value: t('In-process SDK · auto-trusts cwd'), tone: 'warning' }
    const base = t('OAR auto-approve (YOLO)')
    return { value: args.length === 0 ? base : `${base} · ${t('Custom launch arguments')}`, tone: 'warning' }
  }
  if (args.some(arg => /danger-full-access|dangerously-bypass/iu.test(arg))) {
    return { value: t('Full access'), tone: 'error' }
  }
  if (args.length === 0) return { value: t('Native CLI default'), tone: 'warning' }
  const sandboxArg = args.flatMap((arg, index) => arg === '-c' && args[index + 1]?.startsWith('sandbox_mode=')
    ? [args[index + 1]!] : [arg]).find(arg => arg.startsWith('sandbox_mode='))
  if (sandboxArg !== undefined) {
    return { value: t('sandbox {mode}', { mode: stripQuotes(sandboxArg.slice('sandbox_mode='.length)) }), tone: 'default' }
  }
  return { value: t('Custom launch arguments'), tone: 'warning' }
}

function runtimeDescription(spec: OarRuntimeSpec, t: (source: string, values?: Record<string, string | number>) => string): string {
  if (spec.bundled === true) return t('Delegate one-shot tasks to the bundled {runtime} SDK through OAR. Runs in-process, auto-trusts the workspace, and has no DSH sandbox or approval prompt.', { runtime: spec.runtime })
  if (spec.runtime === 'antigravity') return t('Delegate one-shot tasks to the local Antigravity ACP server through OAR. OAR enables YOLO mode and auto-approves permission requests; requires {binary} or OAR_ANTIGRAVITY_BIN.', { binary: spec.binary })
  if (spec.runtime === 'claude' || spec.runtime === 'codex') return t('Delegate one-shot tasks to the local {binary} CLI through OAR. Uses native login, tools, and settings; requires {binary} on PATH.', { binary: spec.binary })
  return t('Delegate one-shot tasks to the local {binary} CLI through OAR. OAR enables YOLO / auto-approve mode; requires {binary} on PATH.', { binary: spec.binary })
}

export function oarSettingsEntries(ctx: Context): PluginSettingsEntry[] {
  const editor = editorOf(ctx)
  if (editor === undefined) return []
  const language = resolveUiLanguage(ctx.tui.prefs?.().uiLanguage)
  const t = (source: string, values?: Record<string, string | number>): string => uiText(language, source, values)
  const available = OAR_RUNTIMES.filter(spec => entryOf(editor, spec) !== undefined)
  if (available.length === 0) return []
  const activeCount = available.filter(spec => entryOf(editor, spec)?.fiber !== undefined).length
  const extraActive = experimentalFeatureOn(ctx, editor)
  return [{
    id: OAR_GROUP_ID,
    label: t('External agents (OAR)'),
    section: 'integrations' as const,
    subgroup: 'Agents',
    fields: [],
    rawLabel: true,
    rawDescription: true,
    rawValue: true,
    behavior: t('Profile · Switches apply live when supported'),
    summary: t('{count} of {total} enabled', { count: activeCount, total: available.length }),
    summaryTone: activeCount === available.length ? 'success' as const : extraActive ? 'warning' as const : 'muted' as const,
    keywords: ['oar', 'runtimes', 'switches', 'subagent', 'external agents', 'subagent_oar', ...OAR_RUNTIMES.flatMap(spec => [spec.id, spec.display, spec.binary])],
    description: t('Manage OAR external agent runtimes and switches together. Codex and Claude Code are enabled by default; additional runtimes use OAR auto-approve / YOLO, and Pi runs in-process without a DSH sandbox.'),
  }]
}

export async function openOarSettings(ctx: Context, id: OarRuntimeSpec['id'], signal: AbortSignal): Promise<void> {
  const spec = OAR_RUNTIMES.find(runtime => runtime.id === id)
  const editor = editorOf(ctx)
  if (spec === undefined || editor === undefined) return
  const language = resolveUiLanguage(ctx.tui.prefs?.().uiLanguage)
  const t = (source: string, values?: Record<string, string | number>): string => uiText(language, source, values)
  const lifetime = new AbortController()
  const owned = AbortSignal.any([signal, lifetime.signal])
  const prompt = (request: TuiPrompt): Promise<string | null> =>
    ctx.tui.prompt({ ...request, signal: owned, notify: false, onSuperseded: () => lifetime.abort() })
  let outcome = ''
  let selected: string | undefined
  try {
    while (!owned.aborted) {
      const entry = entryOf(editor, spec)
      if (entry === undefined) return
      const active = entry.fiber !== undefined
      const writable = (ctx.get('settings') as { writable?: boolean } | undefined)?.writable !== false
      const editable = active && writable
      const config = object(entry.options.config)
      const model = stringValue(config.model)
      const effort = stringValue(config.effort)
      const timeout = typeof config.timeoutMs === 'number' ? config.timeoutMs : undefined
      const args = launchArgs(config.launchArgs)
      const env = object(config.env)
      const permission = permissionsSummary(spec, args, t)
      const summary: PromptSummaryRow[] = [
        { label: t('Status'), value: active ? (writable ? t('Enabled') : t('Read only')) : t('Disabled'), tone: active ? (writable ? 'success' : 'muted') : 'muted' },
        { label: t('Runtime'), value: spec.bundled === true ? `${spec.runtime} · ${t('bundled SDK')}` : `${spec.runtime} · ${spec.binary}`, tone: 'muted' },
        { label: t('Model'), value: model ?? t('Native settings'), tone: model === undefined ? 'muted' : 'default' },
        { label: t('Reasoning effort'), value: effort ?? t('Native settings'), tone: effort === undefined ? 'muted' : 'default' },
        { label: t('Timeout'), value: timeout === undefined ? t('Parent cancellation only') : `${timeout} ms`, tone: timeout === undefined ? 'muted' : 'default' },
        { label: t('Permissions'), value: permission.value, tone: permission.tone },
      ]
      const stateNotice = !writable ? t('This profile is read-only.')
        : !active ? t('Disabled in this profile.') : ''
      const options: NonNullable<TuiPrompt['options']>[number][] = active ? [
        { label: t('Model'), value: 'model', group: t('Configuration'), badge: { label: model ?? t('Native settings'), tone: 'muted' }, preview: t('Native model id fixed for every delegation. Leave empty to inherit your local CLI model.'), disabled: !editable },
        { label: t('Reasoning effort'), value: 'effort', group: t('Configuration'), badge: { label: effort ?? t('Native settings'), tone: 'muted' }, preview: t('Native reasoning effort where supported. Leave empty to inherit.'), disabled: !editable },
        { label: t('Timeout'), value: 'timeout', group: t('Configuration'), badge: { label: timeout === undefined ? t('Parent cancellation only') : `${timeout} ms`, tone: 'muted' }, preview: t('Optional turn deadline in milliseconds after startup. Leave empty to rely on parent cancellation.'), disabled: !editable },
        ...(spec.supportsLaunchArgs ? [{ label: t('Launch arguments'), value: 'launchArgs', group: t('Advanced'), badge: { label: t('{count} arguments', { count: args.length }), tone: 'muted' as const }, preview: t('JSON array of native CLI arguments, including permission flags. Leave empty to restore the default arguments.'), disabled: !editable }] : []),
        { label: t('Environment overrides'), value: 'env', group: t('Advanced'), badge: { label: Object.keys(env).length === 0 ? t('None') : t('{count} variables', { count: Object.keys(env).length }), tone: 'muted' }, preview: t('JSON object applied after credential scrubbing. Use null to remove an inherited variable.'), disabled: !editable },
        { label: t('Back'), value: 'back', tone: 'muted' },
      ] : [{ label: t('Back'), value: 'back', tone: 'muted' }]
      const choice = await prompt(choosePrompt({
        title: spec.label,
        question: t('Configure {name}', { name: spec.display }),
        summary,
        detail: outcome !== '' ? outcome : stateNotice !== '' ? stateNotice
          : t('Uses the selected OAR runtime with its native login and settings. Changes write to the profile patch and reload the provider.'),
        options,
        ...(selected === undefined ? {} : { initialValue: selected }),
        dismissLabel: t('Back'),
        signal: owned,
      }))
      if (choice === null || choice === 'back' || owned.aborted) return
      selected = choice
      outcome = ''
      if (!editable) continue
      const save = async (change: (next: Record<string, unknown>, inherited: Record<string, unknown>) => void): Promise<boolean> => {
        const current = entryOf(editor, spec)
        if (current === undefined) { outcome = t('This runtime is no longer active.'); return false }
        try {
          await editor.edit(current, (raw, inherited) => {
            const next = { ...object(raw) }
            change(next, object(inherited))
            return next
          })
          return true
        } catch (error) {
          outcome = error instanceof Error ? error.message : String(error)
          return false
        }
      }
      const ask = async (question: string, detail: string, initialInput: string): Promise<string | null> =>
        prompt(askPrompt({ title: spec.label, question, detail, initialInput, signal: owned }))
      if (choice === 'model') {
        const raw = await ask(t('Model'), t('Leave empty to inherit your local CLI model.'), model ?? '')
        if (raw === null) continue
        const value = raw.trim()
        if (await save(next => { if (value === '') delete next.model; else next.model = value })) outcome = t('Model updated.')
      } else if (choice === 'effort') {
        const raw = await ask(t('Reasoning effort'), t('Leave empty to inherit your local CLI effort.'), effort ?? '')
        if (raw === null) continue
        const value = raw.trim()
        if (await save(next => { if (value === '') delete next.effort; else next.effort = value })) outcome = t('Reasoning effort updated.')
      } else if (choice === 'timeout') {
        const raw = await ask(t('Timeout'), t('Milliseconds after startup; leave empty to rely on parent cancellation.'), timeout === undefined ? '' : String(timeout))
        if (raw === null) continue
        const value = raw.trim()
        if (value !== '' && (!/^\d+$/u.test(value) || Number(value) <= 0 || !Number.isSafeInteger(Number(value)))) {
          outcome = t('Enter a positive whole number of milliseconds.')
          continue
        }
        if (value !== '' && Number(value) > 2_147_483_647) {
          outcome = t('Timeout must not exceed 2147483647 ms.')
          continue
        }
        if (await save(next => { if (value === '') delete next.timeoutMs; else next.timeoutMs = Number(value) })) outcome = t('Timeout updated.')
      } else if (choice === 'launchArgs') {
        const raw = await ask(t('Launch arguments'), t('Enter a JSON array of strings. This replaces the entire array, including permission flags. Leave empty to restore the default arguments.'), JSON.stringify(args))
        if (raw === null) continue
        if (raw.trim() === '') {
          const restored = await save((next, inherited) => {
            const defaults = launchArgs(inherited.launchArgs)
            if (defaults.length === 0) delete next.launchArgs
            else next.launchArgs = defaults
          })
          if (restored) outcome = t('Launch arguments restored to defaults.')
          continue
        }
        let parsed: unknown
        try { parsed = JSON.parse(raw.trim()) } catch { outcome = t('Enter valid JSON.'); continue }
        if (!Array.isArray(parsed) || parsed.some(item => typeof item !== 'string')) { outcome = t('Launch arguments must be a JSON array of strings.'); continue }
        if (riskyLaunchArgs(spec, parsed)) {
          const confirmed = await confirmPrompt(prompt, {
            title: spec.label,
            question: t('Save risky launch arguments?'),
            detail: t('These launch arguments can grant the external CLI broad permissions without a DSH approval prompt. Save them only if you intend this access.'),
            acceptLabel: t('Save anyway'),
            cancelLabel: t('Cancel'),
            signal: owned,
          })
          if (!confirmed || owned.aborted) continue
        }
        if (await save(next => { next.launchArgs = parsed })) outcome = t('Launch arguments updated.')
      } else if (choice === 'env') {
        const raw = await ask(t('Environment overrides'), t('Enter a JSON object with string or null values. This replaces the entire override object.'), JSON.stringify(env))
        if (raw === null) continue
        let parsed: unknown
        try { parsed = raw.trim() === '' ? {} : JSON.parse(raw.trim()) } catch { outcome = t('Enter valid JSON.'); continue }
        if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)
          || Object.values(parsed as Record<string, unknown>).some(value => value !== null && typeof value !== 'string')) {
          outcome = t('Environment overrides must be a JSON object with string or null values.'); continue
        }
        if (await save(next => {
          if (Object.keys(parsed as Record<string, unknown>).length === 0) delete next.env
          else next.env = parsed
        })) outcome = t('Environment overrides updated.')
      }
    }
  } finally {
    lifetime.abort()
  }
}


/** External agents hub: one entry for runtime switches, runtime pages and permission-safe enablement. */
export async function openOarGroupSettings(ctx: Context, signal: AbortSignal): Promise<void> {
  const editor = editorOf(ctx)
  if (editor === undefined) return
  const language = resolveUiLanguage(ctx.tui.prefs?.().uiLanguage)
  const t = (source: string, values?: Record<string, string | number>): string => uiText(language, source, values)
  const lifetime = new AbortController()
  const owned = AbortSignal.any([signal, lifetime.signal])
  const prompt = (request: TuiPrompt): Promise<string | null> =>
    ctx.tui.prompt({ ...request, signal: owned, notify: false, onSuperseded: () => lifetime.abort() })
  let outcome = ''
  let selected: string | undefined
  const additionalConfirmation = (alsoCore: boolean): Promise<boolean> => confirmPrompt(prompt, {
    title: t('Enable additional agents?'),
    question: t('Enable Antigravity, Grok, Kimi Code, OpenCode, and Pi?'),
    detail: `${t('OAR runs the CLI runtimes in YOLO / auto-approve mode, and Pi runs in-process with the workspace auto-trusted and no DSH sandbox. Enable them only if you intend this permission boundary.')}${alsoCore ? ` ${t('This also enables Codex and Claude Code.')}` : ''}`,
    acceptLabel: t('Enable'),
    cancelLabel: t('Cancel'),
    signal: owned,
  })
  try {
    while (!owned.aborted) {
      const coreOn = coreFeatureOn(ctx, editor)
      const experimentalOn = experimentalFeatureOn(ctx, editor)
      const writable = (ctx.get('settings') as { writable?: boolean } | undefined)?.writable !== false
      const switchable = featuresSwitchable(ctx, writable)
      const available = OAR_RUNTIMES.filter(spec => entryOf(editor, spec) !== undefined)
      if (available.length === 0) return
      const coreSpecs = available.filter(spec => spec.runtime === 'codex' || spec.runtime === 'claude')
      const extraSpecs = available.filter(spec => spec.runtime !== 'codex' && spec.runtime !== 'claude')
      const activeSpecs = available.filter(spec => entryOf(editor, spec)?.fiber !== undefined)
      const coreActive = coreOn ? coreSpecs.filter(spec => entryOf(editor, spec)?.fiber !== undefined) : []
      const extraActive = experimentalOn ? extraSpecs.filter(spec => entryOf(editor, spec)?.fiber !== undefined) : []
      const summary: PromptSummaryRow[] = [
        {
          label: t('Status'),
          value: coreOn ? t('Enabled · {active}/{total} active', { active: activeSpecs.length, total: available.length }) : t('Disabled'),
          tone: coreOn ? 'success' : 'muted',
        },
        { label: t('Default agents'), value: coreOn ? coreActive.map(spec => spec.display).join(', ') || t('Enabled') : t('Disabled'), tone: coreOn ? 'default' : 'muted' },
        { label: t('Additional agents'), value: experimentalOn ? extraActive.map(spec => spec.display).join(', ') || t('Enabled') : t('Off'), tone: experimentalOn ? 'warning' : 'muted' },
      ]
      const options: NonNullable<TuiPrompt['options']>[number][] = []
      const runtimeOption = (spec: OarRuntimeSpec, extra: boolean) => {
        const config = object(entryOf(editor, spec)?.options.config)
        const model = stringValue(config.model)
        return {
          label: spec.display,
          value: `runtime:${spec.id}`,
          group: t(extra ? 'Additional agents' : 'Default agents'),
          badge: { label: model ?? t('Native settings'), tone: extra ? 'warning' as const : 'muted' as const },
          preview: runtimeDescription(spec, t),
          submitLabel: t('Configure'),
        }
      }
      if (!coreOn) {
        if (switchable) {
          options.push({
            label: t('Enable Codex & Claude Code'),
            value: 'enable-core',
            group: t('Default agents'),
            badge: { label: t('Off'), tone: 'muted' },
            preview: t('Enable Codex and Claude Code OAR providers and subagent_oar.'),
            submitLabel: t('Enable'),
          })
          if (extraSpecs.length > 0) {
            options.push({
              label: t('Enable all {count} agents', { count: available.length }),
              value: 'enable-all',
              group: t('Additional agents'),
              badge: { label: t('Off'), tone: 'muted' },
              preview: t('Enable Antigravity, Grok, Kimi Code, OpenCode, and Pi together. OAR auto-approves the CLI runtimes and runs Pi in-process without a DSH sandbox.'),
              submitLabel: t('Enable'),
            })
          }
        }
      } else {
        for (const spec of coreActive) options.push(runtimeOption(spec, false))
        if (experimentalOn) {
          for (const spec of extraActive) options.push(runtimeOption(spec, true))
        } else if (extraSpecs.length > 0 && switchable) {
          options.push({
            label: t('Enable additional agents'),
            value: 'enable-experimental',
            group: t('Additional agents'),
            badge: { label: t('Off'), tone: 'muted' },
            preview: t('Enable Antigravity, Grok, Kimi Code, OpenCode, and Pi together. OAR auto-approves the CLI runtimes and runs Pi in-process without a DSH sandbox.'),
            submitLabel: t('Enable'),
          })
        }
        if (switchable) {
          if (experimentalOn) {
            options.push({
              label: t('Disable additional agents'),
              value: 'disable-experimental',
              group: t('Manage'),
              tone: 'muted',
              badge: { label: t('On'), tone: 'warning' },
              preview: t('Unload the additional OAR runtimes without changing Codex or Claude Code.'),
              submitLabel: t('Disable'),
            })
          }
          options.push({
            label: t('Disable external agents'),
            value: 'disable-core',
            group: t('Manage'),
            tone: 'danger',
            badge: { label: t('On'), tone: 'success' },
            preview: t('Unload subagent_oar and all OAR runtimes.'),
            submitLabel: t('Disable'),
          })
        }
      }
      options.push({ label: t('Back'), value: 'back', tone: 'muted' })
      const choice = await prompt(choosePrompt({
        title: t('External agents (OAR)'),
        question: t('Manage OAR runtimes and switches'),
        summary,
        detail: outcome !== '' ? outcome
          : !writable ? t('This profile is read-only.')
            : !switchable && !coreOn ? t('Feature toggles are not available in this profile.')
              : t('Codex and Claude Code are enabled by default. Additional runtimes use OAR auto-approve / YOLO for CLI agents, and Pi runs in-process without a DSH sandbox.'),
        options,
        ...(selected === undefined ? {} : { initialValue: selected }),
        dismissLabel: t('Back'),
        signal: owned,
      }))
      if (choice === null || choice === 'back' || owned.aborted) return
      selected = choice
      outcome = ''
      if (choice.startsWith('runtime:')) {
        await openOarSettings(ctx, choice.slice('runtime:'.length), owned)
        continue
      }
      if (!switchable) { outcome = t('Feature toggles are not available in this profile.'); continue }
      try {
        if (choice === 'enable-core') {
          await setFeatureEnabled(ctx, CORE_FEATURE, true, t('Could not update the profile feature patch.'))
          const ready = await waitForRuntimes(editor, coreSpecs, true, owned)
          outcome = ready ? t('External agents enabled.') : t('External agents enabled in the profile. Restart or reload omdsh to apply.')
          selected = undefined
        } else if (choice === 'enable-all') {
          const confirmed = await additionalConfirmation(!coreOn)
          if (!confirmed || owned.aborted) continue
          await setFeatureEnabled(ctx, EXPERIMENTAL_FEATURE, true, t('Could not update the profile feature patch.'))
          const ready = await waitForRuntimes(editor, available, true, owned)
          outcome = ready ? t('Additional agents enabled.') : t('Additional agents enabled in the profile. Restart or reload omdsh to apply.')
          selected = undefined
        } else if (choice === 'enable-experimental' || choice === 'disable-experimental') {
          const next = choice === 'enable-experimental'
          if (next) {
            const confirmed = await additionalConfirmation(!coreOn)
            if (!confirmed || owned.aborted) continue
          }
          await setFeatureEnabled(ctx, EXPERIMENTAL_FEATURE, next, t('Could not update the profile feature patch.'))
          const ready = await waitForRuntimes(editor, extraSpecs, next, owned)
          outcome = ready ? t(next ? 'Additional agents enabled.' : 'Additional agents disabled.')
            : t('OAR runtime switches saved. Restart or reload omdsh to apply.')
          selected = undefined
        } else if (choice === 'disable-core') {
          await setFeatureEnabled(ctx, CORE_FEATURE, false, t('Could not update the profile feature patch.'))
          const ready = await waitForRuntimes(editor, experimentalOn ? available : coreSpecs, false, owned)
          outcome = ready ? t('External agents disabled.') : t('OAR runtime switches saved. Restart or reload omdsh to apply.')
          selected = undefined
        }
      } catch (error) {
        outcome = error instanceof Error ? error.message : String(error)
      }
    }
  } finally {
    lifetime.abort()
  }
}
