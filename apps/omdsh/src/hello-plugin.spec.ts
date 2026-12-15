import { runTool } from './test-support/pnpm.ts'
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { afterEach, describe, expect, it } from 'vitest'
import { Context } from '@deepseek-ai/cordis'
import type { Agent } from '@deepseek-ai/dsh-agent'
import CommandRuntime from '@deepseek-ai/dsh-commands'
import { resolveProfileDir } from '@deepseek-ai/dsh-app-boot'
import { SessionId } from '@deepseek-ai/dsh-session'
import SessionStore from '@deepseek-ai/dsh-session-store'
import { createStoredSession } from './test-support/session.ts'
import { dumpOmdshConfig } from './composition.ts'
import { runPlugin } from './plugin.ts'
import { DEFAULT_PROFILE_BUNDLES, PROFILE_NAME } from './profile.ts'

const repoRoot = fileURLToPath(new URL('../../..', import.meta.url))
const exampleDir = join(repoRoot, 'examples', 'hello')
const exampleName = '@agi-fans/omdsh-plugin-hello'
const appDir = fileURLToPath(new URL('..', import.meta.url))
const tuiDir = join(repoRoot, 'packages', 'tui', 'omdsh-tui')
const appManifest = JSON.parse(readFileSync(join(appDir, 'package.json'), 'utf8')) as {
  dependencies?: Record<string, string>
}

async function ensureBuilt(cwd: string): Promise<void> {
  if (existsSync(join(cwd, 'lib'))) return
  await runTool('pnpm', ['run', 'build'], {
    cwd,
    encoding: 'utf8',
    timeout: 60_000,
  })
}

async function packedArchive(cwd: string, packDir: string): Promise<string> {
  await ensureBuilt(cwd)
  const manifest = JSON.parse(readFileSync(join(cwd, 'package.json'), 'utf8')) as {
    dependencies?: Record<string, string>
  }
  if (manifest.dependencies?.['@agi-fans/dsh-tui'] === 'workspace:^') {
    const tui = JSON.parse(readFileSync(join(tuiDir, 'package.json'), 'utf8')) as { version: string }
    manifest.dependencies['@agi-fans/dsh-tui'] = `^${tui.version}`
  }
  // Stage a copy so pack cannot run workspace prepack (it deletes lib/).
  const stage = temp('omdsh-pack-stage-')
  writeFileSync(join(stage, 'package.json'), JSON.stringify(manifest))
  for (const name of ['lib', 'config', 'LICENSE', 'README.md']) {
    const from = join(cwd, name)
    if (existsSync(from)) cpSync(from, join(stage, name), { recursive: true })
  }
  const packed = await runTool('npm', ['pack', '--ignore-scripts', '--pack-destination', packDir], {
    cwd: stage,
    encoding: 'utf8',
    timeout: 60_000,
  })
  return join(packDir, basename(packed.stdout.trim().split('\n').at(-1) ?? ''))
}

const roots: string[] = []

function temp(name: string): string {
  const path = mkdtempSync(join(tmpdir(), name))
  roots.push(path)
  return path
}

afterEach(() => {
  for (const path of roots.splice(0)) rmSync(path, { recursive: true, force: true })
})

describe('examples/hello bundle', () => {
  it('registers /hello on the host command registry', async () => {
    const hello = await import(pathToFileURL(join(exampleDir, 'index.js')).href) as {
      apply: (ctx: Context) => void
    }
    const ctx = new Context()
    await ctx.plugin(SessionStore)
    await ctx.plugin(CommandRuntime)
    const fiber = await ctx.plugin(hello)
    const session = createStoredSession(ctx, SessionId('hello-plugin-test'))
    const agent = { id: session.id, session, status: 'idle' } as unknown as Agent
    expect(ctx.commands.list(agent).map(command => command.name)).toContain('hello')
    expect(ctx.commands.list(agent).find(command => command.name === 'hello')?.description)
      .toBe('Confirm the example omdsh plugin is mounted')
    await fiber.dispose()
    await ctx.fiber.dispose()
  })

  it('installs through omdsh plugin add and appears in the dump', async () => {
    const home = temp('omdsh-hello-add-')
    const lines: string[] = []
    const code = await runPlugin(['add', './examples/hello'], {
      cwd: repoRoot,
      environment: { ...process.env, OMDSH_HOME: home },
      write: line => { lines.push(line) },
    })
    const dir = resolveProfileDir(PROFILE_NAME, home)
    const manifest = JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8')) as {
      dependencies?: Record<string, string>
      dsh?: { profile?: { bundles?: string[] } }
    }
    const dump = dumpOmdshConfig(temp('omdsh-hello-dump-cwd-'), { OMDSH_HOME: home })
    expect(code, lines.join('')).toBe(0)
    expect(manifest.dsh?.profile?.bundles).toEqual([...DEFAULT_PROFILE_BUNDLES, exampleName])
    expect(manifest.dependencies?.[exampleName]).toMatch(/examples\/hello/u)
    expect(dump).toContain(exampleName)
    expect(dump).toContain('id: omdsh-hello')
  }, 60_000)

  it('prints the example layer from the bin after a real add', async () => {
    const home = temp('omdsh-hello-bin-')
    const added = await runPlugin(['add', exampleDir], {
      cwd: repoRoot,
      environment: { ...process.env, OMDSH_HOME: home },
      write: () => undefined,
    })
    expect(added).toBe(0)
    const result = await runTool('pnpm', ['exec', 'tsx', 'src/bin.ts', '--dump-config'], {
      cwd: fileURLToPath(new URL('..', import.meta.url)),
      encoding: 'utf8',
      env: { ...process.env, OMDSH_HOME: home },
      timeout: 30_000,
    })
    expect(result.stdout).toContain(exampleName)
    expect(result.stdout).toContain('id: omdsh-hello')
    expect(result.stdout).not.toContain('Into the Unknown')
  }, 60_000)

  it('ships the Loader runtime required to resolve Profile-installed bundles', () => {
    expect(appManifest.dependencies?.['node-addon-require-builtin']).toBe('^0.1.10')
  })

  it('boots a Profile-installed command from the packed application', async () => {
    const packDir = temp('omdsh-hello-pack-')
    const installDir = temp('omdsh-hello-install-')
    const home = temp('omdsh-hello-packed-home-')
    for (const cwd of [tuiDir, appDir]) await ensureBuilt(cwd)
    const [tuiArchive, appArchive] = await Promise.all([packedArchive(tuiDir, packDir), packedArchive(appDir, packDir)])
    // A cold Windows runner installs the packed dependency tree well past the
    // POSIX budget, so this step gets its own generous bound.
    const installArgs = ['install', '--no-audit', '--no-fund', '--prefix', installDir, appArchive, tuiArchive]
    try {
      // Reuse the npm metadata cache when it already knows every pinned package.
      await runTool('npm', [...installArgs.slice(0, 3), '--prefer-offline', ...installArgs.slice(3)], {
        encoding: 'utf8',
        timeout: 90_000,
      })
    } catch {
      // A stale cached packument may not list a newly published DSH version; revalidate online once.
      rmSync(installDir, { recursive: true, force: true })
      mkdirSync(installDir, { recursive: true })
      await runTool('npm', [...installArgs.slice(0, 3), '--prefer-online', ...installArgs.slice(3)], {
        encoding: 'utf8',
        timeout: 420_000,
      })
    }
    const bin = join(installDir, 'node_modules', '.bin', process.platform === 'win32' ? 'omdsh.cmd' : 'omdsh')
    await runTool(bin, ['plugin', 'add', exampleDir], {
      cwd: repoRoot,
      encoding: 'utf8',
      env: { ...process.env, OMDSH_HOME: home },
      timeout: 60_000,
    })
    const launched = await runTool(bin, [], {
      cwd: repoRoot,
      input: '/hello\n',
      encoding: 'utf8',
      env: { ...process.env, OMDSH_HOME: home },
      timeout: 60_000,
    })
    expect(launched.stdout).toContain('Hello from @agi-fans/omdsh-plugin-hello.')
  }, 720_000)
})
