import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Context } from '@deepseek-ai/cordis'
import type { Agent } from '@deepseek-ai/dsh-agent'
import CommandRuntime from '@deepseek-ai/dsh-commands'
import { SessionId } from '@deepseek-ai/dsh-session'
import SessionStore from '@deepseek-ai/dsh-session-store'
import { createStoredSession } from '../test-support/session.ts'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { TuiService } from '../definition.ts'
import * as startupNotices from './startup-notices.ts'

const roots: string[] = []

afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true })
  vi.unstubAllGlobals()
})

describe('startup notices plugin', () => {
  it('registers /changelog and presents unseen release notes after session startup', async () => {
    const root = mkdtempSync(join(tmpdir(), 'omdsh-startup-notices-'))
    roots.push(root)
    const changelogPath = join(root, 'CHANGELOG.md')
    const markerDir = join(root, 'omdsh')
    mkdirSync(markerDir)
    writeFileSync(join(markerDir, 'last-changelog-version'), '0.2.0\n')
    writeFileSync(changelogPath, '# Changelog\n\n## [0.3.0] - 2026-08-16\n\n### Fixed\n\n- Fixed startup.\n')
    const ctx = new Context()
    await ctx.plugin(SessionStore)
    await ctx.plugin(CommandRuntime)
    const notice = vi.fn()
    const answers = ['0.3.0', 'sections', '1', null, null]
    const prompt = vi.fn(async () => answers.shift() ?? null)
    ctx.provide('tui', {
      notice,
      prompt,
      interactive: true,
      prefs: () => ({ theme: 'dark', colors: true, expandTools: false, checkUpdates: false, startupChangelog: 'summary' }),
    } as unknown as TuiService)
    await ctx.plugin(startupNotices, { currentVersion: '0.3.0', changelogPath, dshHome: root })
    const session = createStoredSession(ctx, SessionId('startup-notices-test'))
    const agent = { id: session.id, session, status: 'idle' } as unknown as Agent

    await ctx.omdshStartup.afterSessionStart()
    expect(notice).toHaveBeenCalledWith("What's New · v0.3.0\n1 fix · /changelog for details")
    const result = await ctx.commands.execute(agent, '/changelog', [], new AbortController().signal)
    expect(prompt).toHaveBeenCalledWith(expect.objectContaining({ title: 'Changelog', filterable: true, options: [expect.objectContaining({ label: 'v0.3.0', description: '2026-08-16 · 1 fixed' })] }))
    expect(result?.result).toEqual({ kind: 'success' })
    expect(prompt).toHaveBeenNthCalledWith(4, expect.objectContaining({ title: 'Changelog · v0.3.0', question: 'Fixed', detail: '### Fixed\n\n- Fixed startup.' }))
    expect(prompt).toHaveBeenCalledTimes(5)
    await ctx.commands.execute(agent, '/changelog full', [], new AbortController().signal)
    expect(prompt).toHaveBeenLastCalledWith(expect.objectContaining({ title: 'Changelog', presentation: 'document' }))

    await ctx.fiber.dispose()
  })

  it('answers /changelog as text when nothing can open a reader', async () => {
    // A pipe has no reader and no one to close it: awaiting a prompt there hung
    // the command after EOF and ate the next line when the pipe stayed open.
    const root = mkdtempSync(join(tmpdir(), 'omdsh-changelog-pipe-'))
    roots.push(root)
    const changelogPath = join(root, 'CHANGELOG.md')
    writeFileSync(changelogPath, '# Changelog\n\n## [0.3.0] - 2026-08-16\n\n### Fixed\n\n- Fixed startup.\n')
    mkdirSync(join(root, 'profiles'), { recursive: true })
    const ctx = new Context()
    await ctx.plugin(SessionStore)
    await ctx.plugin(CommandRuntime)
    const prompt = vi.fn(() => Promise.resolve(null))
    ctx.provide('tui', {
      notice: vi.fn(),
      prompt,
      prefs: () => ({ theme: 'dark', colors: false, expandTools: false, checkUpdates: false, startupChangelog: 'off' }),
    } as unknown as TuiService)
    await ctx.plugin(startupNotices, { currentVersion: '0.3.0', changelogPath, dshHome: root })
    const session = createStoredSession(ctx, SessionId('changelog-pipe'))
    const agent = { id: session.id, session, status: 'idle' } as unknown as Agent
    const result = await ctx.commands.execute(agent, '/changelog', [], new AbortController().signal)
    expect(prompt).not.toHaveBeenCalled()
    expect(result?.result).toMatchObject({ kind: 'success', text: expect.stringContaining('## [0.3.0]') })
    await ctx.fiber.dispose()
  })

  it('checks npm after startup and presents a non-blocking upgrade command', async () => {
    const root = mkdtempSync(join(tmpdir(), 'omdsh-update-notice-'))
    roots.push(root)
    const changelogPath = join(root, 'CHANGELOG.md')
    writeFileSync(changelogPath, '# Changelog\n\n## [0.3.0] - 2026-08-16\n')
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ version: '0.3.1' }), { status: 200 })))
    const ctx = new Context()
    await ctx.plugin(SessionStore)
    await ctx.plugin(CommandRuntime)
    const notice = vi.fn()
    const prompt = vi.fn(() => Promise.resolve(null))
    ctx.provide('tui', {
      notice,
      prompt,
      interactive: true,
      prefs: () => ({ theme: 'dark', colors: true, expandTools: false, checkUpdates: true, startupChangelog: 'summary' }),
    } as unknown as TuiService)
    await ctx.plugin(startupNotices, {
      currentVersion: '0.3.0',
      changelogPath,
      dshHome: root,
      packageName: '@agi-fans/oh-my-dsh',
    })

    await ctx.omdshStartup.afterSessionStart()

    expect(notice).toHaveBeenCalledWith(
      'Update available · 0.3.0 → 0.3.1\nnpm install --global @agi-fans/oh-my-dsh@latest',
    )
    await ctx.fiber.dispose()
  })

  it('renders expanded startup notes through the markdown command-output surface', async () => {
    const root = mkdtempSync(join(tmpdir(), 'omdsh-expanded-notes-'))
    roots.push(root)
    const changelogPath = join(root, 'CHANGELOG.md')
    const markerDir = join(root, 'omdsh')
    mkdirSync(markerDir)
    writeFileSync(join(markerDir, 'last-changelog-version'), '0.2.0\n')
    writeFileSync(changelogPath, '# Changelog\n\n## [0.3.0] - 2026-08-16\n\n### Added\n\n- Added updates.\n')
    const ctx = new Context()
    await ctx.plugin(SessionStore)
    await ctx.plugin(CommandRuntime)
    const commandOutput = vi.fn()
    ctx.provide('tui', {
      notice: vi.fn(),
      commandOutput,
      prefs: () => ({ theme: 'dark', colors: true, expandTools: false, checkUpdates: false, startupChangelog: 'expanded' }),
    } as unknown as TuiService)
    await ctx.plugin(startupNotices, { currentVersion: '0.3.0', changelogPath, dshHome: root })

    await ctx.omdshStartup.afterSessionStart()

    expect(commandOutput).toHaveBeenCalledWith('What\'s New', expect.stringContaining('## [0.3.0]'))
    await ctx.fiber.dispose()
  })

  it('emits a non-blocking warning notice when keybindings.json cannot be parsed', async () => {
    const root = mkdtempSync(join(tmpdir(), 'omdsh-keybindings-warning-'))
    roots.push(root)
    const changelogPath = join(root, 'CHANGELOG.md')
    writeFileSync(changelogPath, '# Changelog\n')
    const keyDir = join(root, 'omdsh')
    mkdirSync(keyDir, { recursive: true })
    writeFileSync(join(keyDir, 'keybindings.json'), '{ invalid json')
    const ctx = new Context()
    await ctx.plugin(SessionStore)
    await ctx.plugin(CommandRuntime)
    const notice = vi.fn()
    ctx.provide('tui', {
      notice,
      prefs: () => ({ theme: 'dark', colors: true, expandTools: false, checkUpdates: false, startupChangelog: 'off' }),
    } as unknown as TuiService)
    await ctx.plugin(startupNotices, { currentVersion: '0.3.0', changelogPath, dshHome: root })

    await ctx.omdshStartup.afterSessionStart()

    expect(notice).toHaveBeenCalledWith(expect.stringContaining('Invalid keybindings file'), { level: 'error' })
    await ctx.fiber.dispose()
  })
})
