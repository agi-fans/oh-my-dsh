/** Unified Forge PR/MR toggle and curated host settings over the Profile patch and Harness forge namespaces. */
import type { Context } from '@deepseek-ai/cordis'
import type { SettingsDescriptor } from '@deepseek-ai/dsh-settings'
import z from '@deepseek-ai/schemastery'
import type { PromptSummaryRow } from '../definition.ts'
import type { PluginSettingsEntry } from '../views/settings-list.ts'
import { askPrompt, choosePrompt, type PromptChoice } from '../prompt-intents.ts'
import { resolveUiLanguage, uiText } from '../locale/index.ts'

export const FORGE_SETTINGS_ID = 'forge:settings'
export const FORGE_GITHUB_NS = 'forge-github'
export const FORGE_GITLAB_NS = 'forge-gitlab'

const object = (value: unknown): Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value) ? value as Record<string, unknown> : {}
const describe = (ctx: Context, ns: string): SettingsDescriptor | undefined =>
  ctx.settings.describe({ redactSecrets: true }).find(section => section.ns === ns)
const errorText = (error: unknown): string => error instanceof Error ? error.message : String(error)
const t = (ctx: Context, source: string, values?: Record<string, string | number>): string =>
  uiText(resolveUiLanguage(ctx.tui.prefs().uiLanguage), source, values)

function readHosts(section: SettingsDescriptor | undefined, fallback: readonly string[]): string[] {
  if (section === undefined) return []
  const value = object(section.value).hosts
  if (Array.isArray(value) && value.every(item => typeof item === 'string')) return value
  const schemaDefault = new z(section.schema as Partial<z>).dict?.hosts?.meta.default
  if (Array.isArray(schemaDefault) && schemaDefault.every(item => typeof item === 'string')) return schemaDefault
  return [...fallback]
}

async function waitForLoader(ctx: Context): Promise<void> {
  const loader = ctx.get('loader') as { await?: () => Promise<void> } | undefined
  if (typeof loader?.await === 'function') await loader.await()
}

export function forgeSettingsEntry(ctx: Context, sections?: readonly SettingsDescriptor[]): PluginSettingsEntry[] {
  const features = ctx.tui.featureStates?.()
  const snapshot = sections ?? ctx.settings.describe({ redactSecrets: true })
  const github = snapshot.find(section => section.ns === FORGE_GITHUB_NS)
  const gitlab = snapshot.find(section => section.ns === FORGE_GITLAB_NS)
  if (features === undefined && github === undefined && gitlab === undefined) return []

  const enabled = features?.forge ?? (github !== undefined || gitlab !== undefined)
  const mounted = github !== undefined || gitlab !== undefined
  const hosts = [...readHosts(github, ['github.com']), ...readHosts(gitlab, ['gitlab.com'])]
  const summary = !enabled
    ? t(ctx, 'Off')
    : !mounted
      ? t(ctx, 'On · Restart required')
      : hosts.length === 0
        ? t(ctx, 'On')
        : hosts.length <= 2
          ? `${t(ctx, 'On')} · ${hosts.join(', ')}`
          : t(ctx, 'On · {count} hosts', { count: hosts.length })

  return [{
    id: FORGE_SETTINGS_ID,
    label: 'Forge PR/MR',
    section: 'integrations',
    fields: [],
    rawValue: true,
    behavior: ctx.settings.writable || ctx.tui.setFeature !== undefined
      ? 'Profile · Saves immediately'
      : 'Profile · Read only',
    summary,
    summaryTone: !enabled ? 'muted' : !mounted ? 'warning' : 'success',
    keywords: ['forge', 'pr', 'mr', 'github', 'gitlab', 'pull request', 'merge request', 'hosts'],
    description: 'Review and act on GitHub/GitLab PRs and MRs via /pr (requires gh or glab).',
  }]
}

async function editHostList(
  ctx: Context,
  ns: string,
  label: string,
  example: string,
  fallback: readonly string[],
  signal: AbortSignal,
): Promise<string> {
  const initialSection = describe(ctx, ns)
  if (initialSection === undefined) return ''
  let input = readHosts(initialSection, fallback).join(', ')
  let error = ''
  while (!signal.aborted) {
    const raw = await ctx.tui.prompt(askPrompt({
      title: t(ctx, 'Forge PR/MR'),
      question: t(ctx, label),
      submitLabel: t(ctx, 'save'),
      detail: error !== ''
        ? error
        : t(ctx, 'Comma-separated hostnames (e.g. {example}). Leave empty to reset to default.', { example }),
      initialInput: input,
      signal,
    }))
    if (raw === null || signal.aborted) return ''
    input = raw
    try {
      const section = describe(ctx, ns)
      if (section === undefined) throw new Error(t(ctx, 'These settings are no longer available.'))
      if (!ctx.settings.writable) throw new Error(t(ctx, 'This profile is read-only.'))
      const parsed = [...new Set(raw.split(/[\s,]+/u).map(item => item.trim()).filter(Boolean))]
      if (parsed.length === 0) {
        await ctx.settings.mutate(ns, [{ op: 'unset', path: ['hosts'] }], section.revision)
        return t(ctx, '{label}: restored default.', { label: t(ctx, label) })
      }
      new z(section.schema as Partial<z>).dict?.hosts?.(parsed)
      await ctx.settings.mutate(ns, [{ op: 'set', path: ['hosts'], value: parsed }], section.revision)
      return t(ctx, '{label}: saved.', { label: t(ctx, label) })
    } catch (cause) {
      error = errorText(cause)
    }
  }
  return ''
}

export async function openForgeSettings(ctx: Context, signal: AbortSignal): Promise<void> {
  let selected: string | undefined
  let outcome = ''

  while (!signal.aborted) {
    const features = ctx.tui.featureStates?.()
    const snapshot = ctx.settings.describe({ redactSecrets: true })
    const github = snapshot.find(section => section.ns === FORGE_GITHUB_NS)
    const gitlab = snapshot.find(section => section.ns === FORGE_GITLAB_NS)
    const enabled = features?.forge ?? (github !== undefined || gitlab !== undefined)
    const mounted = github !== undefined || gitlab !== undefined
    const canToggle = ctx.tui.setFeature !== undefined
    const canEdit = ctx.settings.writable

    const githubHosts = readHosts(github, ['github.com'])
    const gitlabHosts = readHosts(gitlab, ['gitlab.com'])

    const summary: PromptSummaryRow[] = [
      { label: t(ctx, 'Status'), value: t(ctx, enabled ? 'Enabled' : 'Disabled'), tone: enabled ? 'success' : 'muted' },
      ...(enabled && github !== undefined ? [{ label: t(ctx, 'GitHub hosts'), value: githubHosts.join(', ') }] : []),
      ...(enabled && gitlab !== undefined ? [{ label: t(ctx, 'GitLab hosts'), value: gitlabHosts.join(', ') }] : []),
    ]

    const detailLines = [
      outcome,
      ...(!enabled ? [t(ctx, 'Off by default. Requires the gh or glab CLI. Enable it to inspect pull requests and merge requests through /pr and configure custom hosts.')] : []),
      ...(enabled && !mounted ? [t(ctx, 'Enabled in profile. Reload or restart to mount Forge and configure custom hosts.')] : []),
    ].filter(Boolean)

    const options: PromptChoice[] = []
    if (enabled && github !== undefined) {
      options.push({
        label: t(ctx, 'GitHub hosts'),
        value: 'github-hosts',
        group: t(ctx, 'Hosts'),
        badge: { label: githubHosts.join(', '), tone: 'muted' },
        preview: t(ctx, 'GitHub hostnames served through the gh CLI, including GitHub Enterprise Server.'),
        ...(canEdit ? {} : { disabled: true }),
      })
    }
    if (enabled && gitlab !== undefined) {
      options.push({
        label: t(ctx, 'GitLab hosts'),
        value: 'gitlab-hosts',
        group: t(ctx, 'Hosts'),
        badge: { label: gitlabHosts.join(', '), tone: 'muted' },
        preview: t(ctx, 'GitLab hostnames served through the glab CLI, including self-hosted instances.'),
        ...(canEdit ? {} : { disabled: true }),
      })
    }
    if (canToggle) {
      options.push({
        label: t(ctx, enabled ? 'Disable Forge PR/MR' : 'Enable Forge PR/MR'),
        value: 'toggle-enabled',
        group: t(ctx, 'Enable / disable'),
        preview: t(ctx, enabled
          ? 'Disable the Forge plugin entries in this profile and withdraw /pr.'
          : 'Enable the Forge plugin entries in this profile. Applies live when supported.'),
        submitLabel: t(ctx, enabled ? 'Disable' : 'Enable'),
        ...(enabled ? { tone: 'danger' as const } : {}),
      })
    }
    options.push({ label: t(ctx, 'Back'), value: 'back', tone: 'muted' })

    const defaultSelection = !enabled ? 'toggle-enabled'
      : github !== undefined ? 'github-hosts'
        : gitlab !== undefined ? 'gitlab-hosts'
          : canToggle ? 'toggle-enabled' : 'back'
    const initialValue = selected !== undefined && options.some(option => option.value === selected)
      ? selected : defaultSelection

    const choice = await ctx.tui.prompt(choosePrompt({
      title: t(ctx, 'Forge PR/MR'),
      question: '',
      summary,
      detail: detailLines.join('\n\n'),
      options,
      initialValue,
      dismissLabel: t(ctx, 'Back'),
      signal,
    }))
    if (choice === null || choice === 'back' || signal.aborted) return
    selected = choice
    outcome = ''

    try {
      if (choice === 'toggle-enabled' && canToggle) {
        const next = !enabled
        const ok = await ctx.tui.setFeature!('forge', next)
        if (!ok) {
          outcome = t(ctx, 'Could not update the profile patch.')
          continue
        }
        await waitForLoader(ctx)
        selected = undefined
        if (next) {
          const liveSnapshot = ctx.settings.describe({ redactSecrets: true })
          const liveMounted = liveSnapshot.some(section => section.ns === FORGE_GITHUB_NS || section.ns === FORGE_GITLAB_NS)
          outcome = t(ctx, liveMounted
            ? 'Forge PR/MR enabled.'
            : 'Forge PR/MR enabled. Reload or restart to mount it.')
        } else {
          outcome = t(ctx, 'Forge PR/MR disabled.')
        }
      } else if (choice === 'github-hosts' && canEdit) {
        outcome = await editHostList(ctx, FORGE_GITHUB_NS, 'GitHub hosts', 'github.com, github.enterprise.com', ['github.com'], signal)
      } else if (choice === 'gitlab-hosts' && canEdit) {
        outcome = await editHostList(ctx, FORGE_GITLAB_NS, 'GitLab hosts', 'gitlab.com, gitlab.internal.example', ['gitlab.com'], signal)
      }
    } catch (cause) {
      outcome = errorText(cause)
    }
  }
}
