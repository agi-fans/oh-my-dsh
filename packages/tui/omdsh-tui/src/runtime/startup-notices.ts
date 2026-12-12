import { choosePrompt } from '../prompt-intents.ts'
import { readReference } from './reference-reader.ts'
/** Startup release notes and update-notification Cordis plugin. */

import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import type { Context } from '@deepseek-ai/cordis'
import type { CommandInvocation, CommandResult } from '@deepseek-ai/dsh-commands'
import { registerCommands } from '../commands/registration.ts'
import type { TuiService } from '../definition.ts'
import { changelogText, parseChangelog, resolveStartupChangelog } from '../session/release-notes.ts'
import { APP_VERSION, PACKAGE_NAME } from '../session/package-metadata.ts'
import { checkForUpdate, type UpdateCheckCache } from '../session/update-check.ts'
import { loadKeybindingsWithDiagnostics } from '../input/keybindings-config.ts'

export const name = 'omdsh-startup-notices'
export const inject = ['commands', 'tui']

export interface Config {
  currentVersion?: string
  changelogPath?: string
  dshHome?: string
  packageName?: string
  keybindingsPath?: string
}

interface ResolvedConfig {
  currentVersion: string
  changelogPath: string
  dshHome: string
  packageName: string
  keybindingsPath: string
}

export interface OmdshStartupService {
  /** Present one-time notices after the active session has replaced the startup transcript. */
  afterSessionStart(): Promise<void>
}

declare module '@deepseek-ai/cordis' {
  interface Context {
    omdshStartup: OmdshStartupService
  }
}

function errorCode(error: unknown): string | undefined {
  return typeof error === 'object' && error !== null && 'code' in error
    ? String((error as { code?: unknown }).code)
    : undefined
}

async function readOptional(path: string): Promise<string | undefined> {
  try {
    return await readFile(path, 'utf8')
  } catch (error: unknown) {
    if (errorCode(error) === 'ENOENT') return undefined
    throw error
  }
}

async function readUpdateCache(path: string): Promise<UpdateCheckCache | undefined> {
  const content = await readOptional(path)
  if (content === undefined) return undefined
  try {
    const value = JSON.parse(content) as Partial<UpdateCheckCache>
    return typeof value.checkedAt === 'number' && typeof value.latestVersion === 'string'
      ? { checkedAt: value.checkedAt, latestVersion: value.latestVersion }
      : undefined
  } catch {
    return undefined
  }
}

async function fetchLatestVersion(packageName: string): Promise<string> {
  const response = await fetch(`https://registry.npmjs.org/${encodeURIComponent(packageName)}/latest`, {
    signal: AbortSignal.timeout(5_000),
  })
  if (!response.ok) throw new Error(`npm registry returned ${response.status}`)
  const body = await response.json() as { version?: unknown }
  if (typeof body.version !== 'string') throw new Error('npm registry response has no version')
  return body.version
}

class StartupNotices implements OmdshStartupService {
  readonly #tui: TuiService
  readonly #config: ResolvedConfig

  constructor(tui: TuiService, config: ResolvedConfig) {
    this.#tui = tui
    this.#config = config
  }

  async afterSessionStart(): Promise<void> {
    const prefs = this.#tui.prefs()
    const stateDir = join(this.#config.dshHome, 'omdsh')
    try {
      const mode = prefs.startupChangelog ?? 'summary'
      const markerPath = join(stateDir, 'last-changelog-version')
      const changelog = await readFile(this.#config.changelogPath, 'utf8')
      const notice = await resolveStartupChangelog({
        changelog,
        currentVersion: this.#config.currentVersion,
        mode,
        readMarker: async () => (await readOptional(markerPath))?.trim() || undefined,
        writeMarker: async (version) => {
          await mkdir(stateDir, { recursive: true })
          await writeFile(markerPath, version + '\n', { encoding: 'utf8', mode: 0o600 })
        },
      })
      if (notice !== undefined) {
        if (mode === 'expanded') this.#tui.commandOutput("What's New", notice)
        else this.#tui.notice(notice)
      }
    } catch {
      // Release notes are helpful, but must never make session startup fail.
    }
    if (prefs.checkUpdates === true) {
      try {
        const packageName = this.#config.packageName
        const cachePath = join(stateDir, 'update-check.json')
        const latest = await checkForUpdate({
          currentVersion: this.#config.currentVersion,
          now: Date.now(),
          maxAgeMs: 24 * 60 * 60 * 1_000,
          readCache: () => readUpdateCache(cachePath),
          writeCache: async (cache) => {
            await mkdir(stateDir, { recursive: true })
            await writeFile(cachePath, JSON.stringify(cache) + '\n', { encoding: 'utf8', mode: 0o600 })
          },
          fetchLatest: () => fetchLatestVersion(packageName),
        })
        if (latest !== undefined) {
          this.#tui.notice(
            `Update available · ${this.#config.currentVersion} → ${latest}\n`
            + `npm install --global ${packageName}@latest`,
          )
        }
      } catch {
        // Network and cache failures stay silent so startup remains dependable.
      }
    }
    try {
      const { warning } = loadKeybindingsWithDiagnostics(this.#config.keybindingsPath)
      if (warning !== undefined) this.#tui.notice(warning, { level: 'error' })
    } catch {
      // Never block session startup on diagnostic formatting errors.
    }
  }
}

async function showChangelog(tui: TuiService, config: ResolvedConfig, invocation: CommandInvocation): Promise<CommandResult> {
  const input = invocation.rawInput.trim().toLowerCase()
  if (input !== '' && input !== 'full') return { kind: 'error', text: 'Usage: /changelog [full]' }
  try {
    const changelog = await readFile(config.changelogPath, 'utf8')
    if (tui.interactive !== true) return { kind: 'success', text: changelogText(changelog, input === 'full') }
    const abort = new AbortController()
    const signal = AbortSignal.any([invocation.signal, abort.signal])
    const surface = {
      prompt: (request: Parameters<TuiService['prompt']>[0]) => tui.prompt({ ...request, signal, onSuperseded: () => { abort.abort() } }),
      ...(tui.copyText === undefined ? {} : { copyText: (text: string, label?: string) => tui.copyText!(text, label) }),
    }
    const entries = parseChangelog(changelog)
    if (input === 'full' || entries.length === 0) {
      await readReference(surface, 'Changelog', changelogText(changelog, true), signal)
      return { kind: 'success' }
    }
    let selected = entries[0]!.version
    while (!signal.aborted) {
      const answer = await surface.prompt(choosePrompt({ localize: ['title', 'question'], title: 'Changelog', question: 'Choose a release', filterable: true, initialValue: selected,
        options: entries.map(entry => ({ label: `v${entry.version}`, value: entry.version,
          description: [entry.markdown.split('\n')[0]?.match(/\d{4}-\d{2}-\d{2}/u)?.[0],
            ...Object.entries(entry.categoryCounts).map(([category, count]) => `${count} ${category.toLowerCase()}`)].filter(Boolean).join(' · '),
        })),
      }))
      if (answer === null || signal.aborted) break
      const entry = entries.find(item => item.version === answer)
      if (entry === undefined) break
      selected = entry.version
      await readReference(surface, `Changelog · v${entry.version}`, entry.markdown, signal)
    }
    return { kind: 'success' }
  } catch (error: unknown) {
    return { kind: 'error', text: 'Changelog unavailable: ' + (error instanceof Error ? error.message : String(error)) }
  }
}

export function apply(ctx: Context, config: Config = {}): void {
  const tui = ctx.get('tui') as TuiService | undefined
  if (tui === undefined) throw new Error('omdsh-startup-notices: the tui provider must be mounted')
  const dshHome = config.dshHome ?? process.env.OMDSH_HOME ?? process.env.DSH_HOME ?? join(homedir(), '.dsh')
  const resolved: ResolvedConfig = {
    currentVersion: config.currentVersion ?? APP_VERSION,
    changelogPath: config.changelogPath ?? fileURLToPath(new URL('../CHANGELOG.md', import.meta.url)),
    dshHome,
    packageName: config.packageName ?? PACKAGE_NAME,
    keybindingsPath: config.keybindingsPath ?? join(dshHome, 'omdsh', 'keybindings.json'),
  }
  registerCommands(ctx, [{
    name: 'changelog',
    description: 'Show recent release notes',
    input: { hint: '[full]' },
    handler: invocation => showChangelog(tui, resolved, invocation),
  }], 'omdsh changelog command')
  ctx.provide('omdshStartup', new StartupNotices(tui, resolved))
}
