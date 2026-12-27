import { EventEmitter } from 'node:events'
import { spawnSync } from 'node:child_process'
import { createRequire } from 'node:module'
import { spawnPnpm } from './test-support/pnpm.ts'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterEach, describe, expect, it } from 'vitest'
import {
  DEFAULT_PROFILE_BUNDLES,
  dumpErrorMessage,
  dumpOmdshConfig,
  homePatchPath,
  loadBootPatches,
  prepareLaunchEnvironment,
  PRODUCT_BUNDLE,
  PROFILE_PATCH_LABEL,
  writeAll,
} from './composition.ts'
import { composeLaunch } from './profile.ts'
import type { Context } from '@deepseek-ai/cordis'
import { interpolate } from '@deepseek-ai/cordis-plugin-loader'

const appRoot = fileURLToPath(new URL('..', import.meta.url))

const roots: string[] = []

function temp(name: string): string {
  const path = mkdtempSync(join(tmpdir(), name))
  roots.push(path)
  return path
}

interface PresetPluginRow {
  id?: string
  name?: string
  group?: boolean
  isolate?: Record<string, unknown>
  disabled?: unknown
  /** A plain row keeps its options here; a `cordis:group` keeps its children here. */
  config?: Record<string, unknown> | PresetPluginRow[]
}

/** The shipped `<id>` preset's top-level plugin rows, as the composition mounts them. */
function presetPlugins(id: string): PresetPluginRow[] {
  const patches = loadBootPatches(temp('omdsh-preset-cwd-'), { OMDSH_HOME: temp('omdsh-preset-home-') })
  const rows = patches.flatMap(patch => (patch as { insert?: PresetPluginRow[] }).insert ?? [])
  const declared = rows.filter(row => row.name === '@deepseek-ai/dsh-agent-preset')
  const preset = declared.find(row => (row.config as { id?: string })?.id === id)
  expect(preset, `shipped ${id} preset row`).toBeDefined()
  const plugins = (preset?.config as { plugins?: PresetPluginRow[] } | undefined)?.plugins
  expect(Array.isArray(plugins), `shipped ${id} preset plugins`).toBe(true)
  return plugins ?? []
}

/** Every row of a preset, including the children nested in a `cordis:group`. */
function pluginTree(plugins: PresetPluginRow[]): PresetPluginRow[] {
  const all: PresetPluginRow[] = []
  for (const plugin of plugins) {
    all.push(plugin)
    if (Array.isArray(plugin.config)) all.push(...pluginTree(plugin.config))
  }
  return all
}

/** Row-level `disabled` is a `!!js` expression the loader evaluates at activation. */
function active(row: PresetPluginRow | undefined): boolean {
  return row?.disabled === undefined || interpolate({} as Context, row.disabled) !== true
}

afterEach(() => {
  for (const path of roots.splice(0)) rmSync(path, { recursive: true, force: true })
})

describe('boot patch assembly', () => {
  it('skips a missing home patch and still includes MCP inserts', () => {
    const cwd = temp('omdsh-compose-project-')
    const home = temp('omdsh-compose-home-')
    mkdirSync(join(cwd, '.dsh'), { recursive: true })
    writeFileSync(join(cwd, '.dsh', 'mcp.json'), JSON.stringify({
      mcpServers: { memory: { command: 'memory-server' } },
    }))
    const layers = composeLaunch(cwd, { OMDSH_HOME: home }).layers
    expect(layers.map(layer => layer.label)).toEqual([
      ...DEFAULT_PROFILE_BUNDLES,
      PROFILE_PATCH_LABEL,
      'mcp.json',
    ])
    expect(loadBootPatches(cwd, { OMDSH_HOME: home })).toEqual(expect.arrayContaining([
      expect.objectContaining({ insert: expect.arrayContaining([expect.objectContaining({ id: 'tui' })]) }),
      expect.objectContaining({ insert: [expect.objectContaining({ id: 'mcp-memory' })] }),
    ]))
  })

  it('mounts exactly one shell stack for the running platform', () => {
    const patches = loadBootPatches(temp('omdsh-shell-cwd-'), { OMDSH_HOME: temp('omdsh-shell-home-') })
    const rows = patches.flatMap((patch) => {
      const inserted = (patch as { insert?: Array<{ id?: string; disabled?: unknown }> }).insert
      return Array.isArray(inserted) ? inserted : [patch as { id?: string; disabled?: unknown }]
    })
    // Row-level `disabled` is a `!!js` expression node the loader evaluates at
    // activation; evaluating it here pins the same decision per platform.
    const active = (id: string): boolean => {
      const row = rows.find(candidate => candidate.id === id)
      if (row === undefined) return false
      const disabled = row.disabled
      return disabled === undefined || interpolate({} as Context, disabled) !== true
    }
    expect(active('bash')).not.toBe(active('pwsh'))
    expect(active('tool-bash')).not.toBe(active('tool-pwsh'))
    if (process.platform === 'win32') {
      expect(active('pwsh')).toBe(true)
      expect(active('tool-pwsh')).toBe(true)
    } else {
      expect(active('bash')).toBe(true)
      expect(active('tool-bash')).toBe(true)
    }
  })

  it('inserts the language-server trio after MCP inserts', () => {
    const cwd = temp('omdsh-compose-project-')
    const home = temp('omdsh-compose-home-')
    mkdirSync(join(cwd, '.dsh'), { recursive: true })
    writeFileSync(join(cwd, '.dsh', 'mcp.json'), JSON.stringify({
      mcpServers: { memory: { command: 'memory-server' } },
    }))
    writeFileSync(join(cwd, '.dsh', 'lsp.json'), JSON.stringify({
      servers: {
        typescript: {
          command: 'typescript-language-server',
          args: ['--stdio'],
          extensionToLanguage: { '.ts': 'typescript' },
        },
      },
    }))
    expect(composeLaunch(cwd, { OMDSH_HOME: home }).layers.map(layer => layer.label)).toEqual([
      ...DEFAULT_PROFILE_BUNDLES,
      PROFILE_PATCH_LABEL,
      'mcp.json',
      'lsp.json',
    ])
    const lsp = loadBootPatches(cwd, { OMDSH_HOME: home })
      .flatMap(patch => (patch as { insert?: { id?: string }[] }).insert ?? [])
    expect(lsp.map(row => row.id)).toEqual(expect.arrayContaining(['lsp', 'lsp-stdio', 'tool-lsp']))
  })

  it('applies a home cordis.patch.yml before MCP inserts', () => {
    const cwd = temp('omdsh-compose-project-')
    const home = temp('omdsh-compose-home-')
    writeFileSync(join(home, 'cordis.patch.yml'), '- id: tui\n  disabled: true\n')
    mkdirSync(join(cwd, '.dsh'), { recursive: true })
    writeFileSync(join(cwd, '.dsh', 'mcp.json'), JSON.stringify({
      mcpServers: { memory: { command: 'memory-server' } },
    }))
    expect(composeLaunch(cwd, { OMDSH_HOME: home }).layers.map(layer => layer.label)).toEqual([
      ...DEFAULT_PROFILE_BUNDLES,
      PROFILE_PATCH_LABEL,
      'cordis.patch.yml',
      'mcp.json',
    ])
    const patches = loadBootPatches(cwd, { OMDSH_HOME: home })
    const homeIndex = patches.findIndex(patch => !('insert' in patch) && (patch as { id?: string }).id === 'tui')
    const mcpIndex = patches.findIndex(patch => 'insert' in patch
      && Array.isArray((patch as { insert?: { id?: string }[] }).insert)
      && (patch as { insert: { id?: string }[] }).insert.some(row => row.id === 'mcp-memory'))
    expect(homeIndex).toBeGreaterThan(0)
    expect(mcpIndex).toBeGreaterThan(homeIndex)
  })

  it('fails loud when the home patch file is present but not a list', () => {
    const home = temp('omdsh-compose-bad-')
    writeFileSync(join(home, 'cordis.patch.yml'), '')
    expect(() => loadBootPatches(temp('omdsh-compose-cwd-'), { OMDSH_HOME: home })).toThrow(/omdsh:/u)
    expect(() => dumpOmdshConfig(temp('omdsh-compose-dump-bad-'), { OMDSH_HOME: home })).toThrow(/omdsh:/u)
  })

  it('fails loud when the home patch parses but is not an array', () => {
    const home = temp('omdsh-compose-map-')
    writeFileSync(join(home, 'cordis.patch.yml'), 'foo: bar\n')
    expect(() => loadBootPatches(temp('omdsh-compose-map-cwd-'), { OMDSH_HOME: home })).toThrow(/top-level YAML array/u)
  })

  it('fails loud when the home patch is syntactically invalid YAML', () => {
    const home = temp('omdsh-compose-yaml-')
    writeFileSync(join(home, 'cordis.patch.yml'), ':\n  - [')
    expect(() => loadBootPatches(temp('omdsh-compose-yaml-cwd-'), { OMDSH_HOME: home })).toThrow(/omdsh:/u)
  })

  it('prefers OMDSH_HOME over DSH_HOME for the home patch path', () => {
    expect(homePatchPath({ OMDSH_HOME: '/tmp/omdsh-home', DSH_HOME: '/tmp/dsh-home' }))
      .toBe(join('/tmp/omdsh-home', 'cordis.patch.yml'))
    expect(homePatchPath({ DSH_HOME: '/tmp/dsh-home' })).toBe(join('/tmp/dsh-home', 'cordis.patch.yml'))
  })

  it('labels dump failures without a stack prefix', () => {
    expect(dumpErrorMessage(new Error('omdsh: must be a top-level YAML array of loader patch entries')))
      .toBe('omdsh: must be a top-level YAML array of loader patch entries')
    expect(dumpErrorMessage('broken')).toBe('omdsh: broken')
  })

  it('dumps the shipped tree with labeled user layers', () => {
    const home = temp('omdsh-compose-dump-')
    writeFileSync(join(home, 'cordis.patch.yml'), '- id: tui\n  disabled: true\n')
    const dump = dumpOmdshConfig(temp('omdsh-compose-dump-cwd-'), { OMDSH_HOME: home })
    expect(dump).toContain(PRODUCT_BUNDLE)
    expect(dump).toContain('cordis.patch.yml')
    expect(dump).toContain('id: tui')
    expect(dump).toMatch(/disabled:\s*true/u)
    expect(dump).toContain('name: \'@agi-fans/dsh-tui\'')
    expect(dump).toContain("name: '@agi-fans/oh-my-dsh/agent-behavior'")
    // Presets ship as product-bundle patch rows, so the dump prints each one.
    for (const preset of ['standard', 'code', 'minimal', 'cordis']) {
      expect(dump, preset).toContain(`id: preset-${preset}`)
    }
    expect(dump).not.toContain('mcp.json')
  })

  it('updates the provider output fallback without replacing its model catalog', () => {
    const patches = loadBootPatches(temp('omdsh-model-limits-cwd-'), {
      OMDSH_HOME: temp('omdsh-model-limits-home-'),
    })
    const product = patches[0] as { insert?: Array<{ id?: string; config?: unknown }> }
    const deepseek = product.insert?.find(entry => entry.id === 'llm-deepseek')

    expect(deepseek?.config).toEqual({ maxTokens: 384_000 })
    expect(deepseek?.config).not.toHaveProperty('models')
  })

  it('labels both home and MCP layers in the dump', () => {
    const cwd = temp('omdsh-compose-both-')
    const home = temp('omdsh-compose-both-home-')
    writeFileSync(join(home, 'cordis.patch.yml'), '- id: tui\n  disabled: true\n')
    mkdirSync(join(cwd, '.dsh'), { recursive: true })
    writeFileSync(join(cwd, '.dsh', 'mcp.json'), JSON.stringify({
      mcpServers: { memory: { command: 'memory-server' } },
    }))
    const dump = dumpOmdshConfig(cwd, { OMDSH_HOME: home })
    expect(dump).toContain(PRODUCT_BUNDLE)
    expect(dump).toContain('cordis.patch.yml')
    expect(dump).toContain('mcp.json')
    expect(dump).toContain('mcp-memory')
  })

  it('uses the same layered .env for dump and boot patches', () => {
    const cwd = temp('omdsh-env-cwd-')
    const home = temp('omdsh-env-home-')
    writeFileSync(join(home, 'cordis.patch.yml'), '- id: tui\n  disabled: true\n')
    mkdirSync(join(cwd, '.dsh'), { recursive: true })
    writeFileSync(join(cwd, '.dsh', 'mcp.json'), JSON.stringify({
      mcpServers: {
        web: { url: 'https://example.test/mcp', headers: { Authorization: 'Bearer ${MCP_TOKEN}' } },
      },
    }))
    writeFileSync(join(cwd, '.env'), `OMDSH_HOME=${home}\nMCP_TOKEN=from-env\n`)
    const previousHome = process.env.OMDSH_HOME
    const previousToken = process.env.MCP_TOKEN
    delete process.env.OMDSH_HOME
    delete process.env.MCP_TOKEN
    try {
      prepareLaunchEnvironment(cwd)
      const patches = loadBootPatches(cwd)
      const dump = dumpOmdshConfig(cwd)
      expect(patches).toEqual(expect.arrayContaining([
        { id: 'tui', disabled: true },
        expect.objectContaining({
          insert: [expect.objectContaining({
            config: expect.objectContaining({ headers: { Authorization: 'Bearer from-env' } }),
          })],
        }),
      ]))
      expect(dump).toContain(PRODUCT_BUNDLE)
      expect(dump).toContain('cordis.patch.yml')
      expect(dump).toContain('mcp.json')
      expect(dump).toMatch(/disabled:\s*true/u)
    } finally {
      if (previousHome === undefined) delete process.env.OMDSH_HOME
      else process.env.OMDSH_HOME = previousHome
      if (previousToken === undefined) delete process.env.MCP_TOKEN
      else process.env.MCP_TOKEN = previousToken
    }
  })

  it('loads $OMDSH_HOME/.env cleanly without inheriting DSH_HOME/.env or leaking DSH_HOME', () => {
    const cwd = temp('omdsh-env-omdsh-home-cwd-')
    const home = temp('omdsh-env-omdsh-home-')
    const unrelatedDsh = temp('omdsh-env-other-dsh-')
    writeFileSync(join(home, '.env'), 'DEEPSEEK_API_KEY=from-omdsh-home\nDEEPSEEK_BASE_URL=https://omdsh-home.invalid/v1\n')
    writeFileSync(join(unrelatedDsh, '.env'), 'UNRELATED_VAR=should-not-load\n')
    const hadOmdsh = Object.hasOwn(process.env, 'OMDSH_HOME')
    const prevOmdsh = process.env.OMDSH_HOME
    const hadDsh = Object.hasOwn(process.env, 'DSH_HOME')
    const prevDsh = process.env.DSH_HOME
    const hadApiKey = Object.hasOwn(process.env, 'DEEPSEEK_API_KEY')
    const prevApiKey = process.env.DEEPSEEK_API_KEY
    const hadBaseUrl = Object.hasOwn(process.env, 'DEEPSEEK_BASE_URL')
    const prevBaseUrl = process.env.DEEPSEEK_BASE_URL
    const prevUnrelated = process.env.UNRELATED_VAR
    process.env.OMDSH_HOME = home
    delete process.env.DSH_HOME
    delete process.env.DEEPSEEK_API_KEY
    delete process.env.DEEPSEEK_BASE_URL
    delete process.env.UNRELATED_VAR
    try {
      const snapshot = prepareLaunchEnvironment(cwd)
      expect(process.env.DEEPSEEK_API_KEY).toBe('from-omdsh-home')
      expect(process.env.DEEPSEEK_BASE_URL).toBe('https://omdsh-home.invalid/v1')
      expect(process.env.UNRELATED_VAR).toBeUndefined()
      expect(Object.hasOwn(process.env, 'DSH_HOME')).toBe(false)
      expect(snapshot.get('DEEPSEEK_API_KEY')).toEqual({ value: 'from-omdsh-home', source: 'user-env', path: join(home, '.env') })
      expect(snapshot.get('DSH_HOME')).toBeUndefined()

      process.env.DSH_HOME = unrelatedDsh
      delete process.env.DEEPSEEK_API_KEY
      delete process.env.DEEPSEEK_BASE_URL
      const withSeparateDsh = prepareLaunchEnvironment(cwd)
      expect(process.env.DEEPSEEK_API_KEY).toBe('from-omdsh-home')
      expect(process.env.UNRELATED_VAR).toBeUndefined()
      expect(process.env.DSH_HOME).toBe(unrelatedDsh)
      expect(withSeparateDsh.get('DSH_HOME')).toEqual({ value: unrelatedDsh, source: 'process' })
      expect(withSeparateDsh.getFrom('DSH_HOME', ['user-env'])).toBeUndefined()
    } finally {
      if (hadOmdsh) process.env.OMDSH_HOME = prevOmdsh; else delete process.env.OMDSH_HOME
      if (hadDsh) process.env.DSH_HOME = prevDsh; else delete process.env.DSH_HOME
      if (hadApiKey) process.env.DEEPSEEK_API_KEY = prevApiKey; else delete process.env.DEEPSEEK_API_KEY
      if (hadBaseUrl) process.env.DEEPSEEK_BASE_URL = prevBaseUrl; else delete process.env.DEEPSEEK_BASE_URL
      if (prevUnrelated === undefined) delete process.env.UNRELATED_VAR; else process.env.UNRELATED_VAR = prevUnrelated
    }
  })

  it('waits for drain before finishing a backed-up write', async () => {
    const stream = new EventEmitter() as EventEmitter & { write: (text: string) => boolean }
    let drained = false
    stream.write = () => {
      queueMicrotask(() => {
        drained = true
        stream.emit('drain')
      })
      return false
    }
    await writeAll(stream as unknown as Parameters<typeof writeAll>[0], 'hello')
    expect(drained).toBe(true)
  })

  it('prints the composed tree from the bin and exits 0 without booting a session', () => {
    const home = temp('omdsh-dump-bin-')
    const result = spawnPnpm(['exec', 'tsx', 'src/bin.ts', '--dump-config'], {
      cwd: appRoot,
      encoding: 'utf8',
      env: { ...process.env, OMDSH_HOME: home },
      timeout: 30_000,
    })
    expect(result.status).toBe(0)
    expect(result.stdout).toContain(PRODUCT_BUNDLE)
    expect(result.stdout).toContain('@agi-fans/dsh-tui')
    expect(result.stdout).not.toContain('Into the Unknown')
  })

  it('lets a project .env choose the home used by --dump-config', () => {
    const cwd = temp('omdsh-dump-env-cwd-')
    const home = temp('omdsh-dump-env-home-')
    writeFileSync(join(home, 'cordis.patch.yml'), '- id: tui\n  disabled: true\n')
    writeFileSync(join(cwd, '.env'), `OMDSH_HOME=${home}\n`)
    const env = { ...process.env }
    delete env.OMDSH_HOME
    delete env.DSH_HOME
    const result = spawnSync(process.execPath, [join(appRoot, 'node_modules', 'tsx', 'dist', 'cli.mjs'), join(appRoot, 'src/bin.ts'), '--dump-config'], {
      cwd,
      encoding: 'utf8',
      env,
      timeout: 30_000,
    })
    expect(result.status).toBe(0)
    expect(result.stdout).toContain('cordis.patch.yml')
    expect(result.stdout).toMatch(/disabled:\s*true/u)
  })

  it('exits 1 with one labelled line when the home patch is invalid', () => {
    const home = temp('omdsh-dump-bin-bad-')
    writeFileSync(join(home, 'cordis.patch.yml'), '')
    const result = spawnPnpm(['exec', 'tsx', 'src/bin.ts', '--dump-config'], {
      cwd: appRoot,
      encoding: 'utf8',
      env: { ...process.env, OMDSH_HOME: home },
      timeout: 30_000,
    })
    expect(result.status).toBe(1)
    expect(result.stderr).toMatch(/^omdsh: /u)
    expect(result.stderr).not.toContain('at dumpOmdshConfig')
  })
})

describe('dsh spine expansion', () => {
  const EXPANDED_IDS = [
    'system-prompt', 'tools', 'skill', 'skill-filesystem', 'llm-retry', 'goal', 'tool-goal',
    'goal-round-driver', 'jobs', 'shell-env', 'tool-bash', 'agent-instructions',
    'tool-skill', 'tool-jobs', 'agent-loop',
  ]
  const FOUNDATION_IDS = ['timer', 'llm', 'session', 'session-projection', 'session-title', 'agent']

  function productRows(): Array<{ id?: string; name?: string; config?: unknown }> {
    const patches = loadBootPatches(temp('omdsh-spine-cwd-'), { OMDSH_HOME: temp('omdsh-spine-home-') })
    const product = patches[0] as { insert?: Array<{ id?: string; name?: string; config?: unknown }> }
    return product.insert ?? []
  }

  it('resolves every shipped DeepSeek plugin to an existing published entry', () => {
    const require = createRequire(import.meta.url)
    const manifest = JSON.parse(readFileSync(join(appRoot, 'package.json'), 'utf8')) as {
      optionalDependencies?: Record<string, string>
    }
    const optionalPackages = new Set(Object.keys(manifest.optionalDependencies ?? {}))
    const rows = [...productRows(), ...['minimal', 'standard', 'code', 'cordis'].flatMap(presetPlugins)]
    const names = new Set(pluginTree(rows as PresetPluginRow[])
      .filter((row) => {
        if (row.name === undefined) return false
        const pkg = row.name.split('/').slice(0, 2).join('/')
        // Platform-scoped optional native providers are omitted by npm/pnpm on other OSes.
        return !(optionalPackages.has(pkg) && !active(row))
      })
      .map(row => row.name)
      .filter((name): name is string => name?.startsWith('@deepseek-ai/') === true))
    expect(names.size).toBeGreaterThan(0)
    for (const name of names) {
      expect(existsSync(require.resolve(name)), name).toBe(true)
    }
  })

  it('replaces the spine row with exactly the explicit expansion rows', () => {
    const rows = productRows()
    expect(rows.some(row => row.id === 'spine')).toBe(false)
    expect(rows.some(row => row.name === '@deepseek-ai/dsh-agent-spine-demo')).toBe(false)
    const ids = rows.map(row => row.id)
    for (const id of [...FOUNDATION_IDS, ...EXPANDED_IDS]) expect(ids).toContain(id)
    const expanded = rows.filter(row => EXPANDED_IDS.includes(row.id ?? ''))
    expect(expanded).toHaveLength(EXPANDED_IDS.length)
    expect(new Set(expanded.map(row => row.id))).toHaveLength(EXPANDED_IDS.length)
    for (const row of expanded) expect(row.name, `row ${row.id}`).toBeTruthy()
  })

  it('leaves the writer-only feedback service out of the shipped profile', () => {
    // `/rate` was the only consumer and it recorded judgments nothing read. With
    // it gone, mounting the service would be a write path with no reader.
    const rows = productRows()
    expect(rows.some(entry => entry.id === 'message-feedback')).toBe(false)
    expect(rows.some(entry => entry.id === 'tui-command-rate')).toBe(false)
    expect(rows.some(entry => entry.id === 'session-persistence')).toBe(true)
  })

  it('mounts durable reminders with a background session controller', () => {
    const rows = productRows()
    expect(rows.find(entry => entry.id === 'schedule')?.name).toBe('@deepseek-ai/dsh-schedule')
    expect(rows.find(entry => entry.id === 'tool-schedule')?.name).toBe('@deepseek-ai/dsh-tool-schedule')
    expect(rows.find(entry => entry.id === 'session-controller')?.name).toBe('@agi-fans/oh-my-dsh/session-controller')
    expect(rows.some(entry => entry.id === 'storage-domain')).toBe(true)
  })

  it('mounts the per-turn changed-file summarizer next to the workspace row', () => {
    const row = productRows().find(entry => entry.id === 'workspace-changes')
    expect(row?.name).toBe('@deepseek-ai/dsh-workspace-changes')
    // The plugin observes turns through the `subprocess` service it injects.
    // Row order is irrelevant: Cordis defers a row's activation until its
    // injects are satisfied, so this only asserts the dependency is mounted.
    expect(productRows().some(entry => entry.id === 'subprocess')).toBe(true)
  })

  it('offers timed questions with an explicit default wait', () => {
    const row = productRows().find(entry => entry.id === 'tool-ask-user')
    expect(row?.config).toEqual({ mode: 'timed', timeout: 120 })
    const runtime = productRows().find(entry => entry.id === 'ptc-runtime')
    expect((runtime?.config as { timeoutMs?: number })?.timeoutMs).toBeGreaterThan(120_000)
  })

  it('maps each expansion row id to its owning package', () => {
    const rows = productRows()
    const row = (id: string) => rows.find(entry => entry.id === id)
    const expected: Record<string, string> = {
      'system-prompt': '@deepseek-ai/dsh-system-prompt',
      'tools': '@deepseek-ai/dsh-tools',
      'skill': '@deepseek-ai/dsh-skill',
      'skill-filesystem': '@deepseek-ai/dsh-skill-filesystem',
      'upstream-skills': '@deepseek-ai/dsh-upstream-skills',
      'llm-retry': '@deepseek-ai/dsh-llm-retry',
      'goal': '@deepseek-ai/dsh-goal',
      'tool-goal': '@deepseek-ai/dsh-tool-goal',
      'goal-round-driver': '@deepseek-ai/dsh-goal-round-driver',
      'jobs': '@deepseek-ai/dsh-jobs-local',
      'shell-env': '@deepseek-ai/dsh-shell-env',
      'tool-bash': '@deepseek-ai/dsh-tool-bash',
      'agent-instructions': '@deepseek-ai/dsh-agent-instructions',
      'working-directory': '@deepseek-ai/dsh-working-directory',
      'working-directory-context': '@deepseek-ai/dsh-working-directory-context',
      'tool-skill': '@deepseek-ai/dsh-tool-skill',
      'tool-jobs': '@deepseek-ai/dsh-tool-jobs',
      'agent-loop': '@deepseek-ai/dsh-agent-loop',
    }
    for (const [id, name] of Object.entries(expected)) expect(row(id)?.name, id).toBe(name)
  })

  it('keeps the spine registration order (agent-instructions before tool-skill)', () => {
    const rows = productRows()
    const index = (id: string) => rows.findIndex(row => row.id === id)
    expect(index('agent-instructions')).toBeGreaterThanOrEqual(0)
    expect(index('agent-instructions')).toBeLessThan(index('tool-skill'))
    expect(index('skill')).toBeGreaterThanOrEqual(0)
    expect(index('skill')).toBeLessThan(index('upstream-skills'))
    expect(index('system-prompt')).toBeLessThan(index('working-directory-context'))
    expect(index('working-directory')).toBeLessThan(index('working-directory-context'))
  })

  it('preserves the forwarded spine configuration on the owning rows', () => {
    const rows = productRows()
    const row = (id: string) => rows.find(entry => entry.id === id)
    // Root tool registry plugins own native vs PTC dispatch and lookup.
    expect(row('tools')?.config).toBeUndefined()
    expect(row('tool-registry-native')?.name).toBe('@deepseek-ai/dsh-tool-registry-native')
    expect(row('agent-instructions')?.config).toEqual({ maxBytes: 65536 })
    expect(row('agent-loop')?.config).toBeUndefined()
    expect(row('skill-filesystem')?.config).toHaveProperty('dshHome')
    expect(row('shell-env')?.config).toHaveProperty('dshHome')
  })

  it('mounts the LLM title provider and the workspace storage chain', () => {
    const rows = productRows()
    const row = (id: string) => rows.find(entry => entry.id === id)
    expect(row('session')?.name).toBe('@deepseek-ai/dsh-session-store')
    expect(row('session-data-persisted')?.name).toBe('@deepseek-ai/dsh-session-data-persisted')
    // The all-prompts provider summarizes the first prompt and refreshes
    // automatic titles when later messages materially shift the topic.
    expect(row('session-title-llm')?.name).toBe('@deepseek-ai/dsh-session-title-all-prompts-llm')
    expect(row('session-title-llm')?.config).toMatchObject({ maxOutputTokens: 4096 })
    // The registry's injects resolve through this exact mount chain; the
    // order matters (backend before domain, domain before its consumers).
    const chain = ['session-persistence', 'storage', 'storage-json', 'storage-domain', 'session-projection-cache', 'workspace']
    const positions = chain.map(id => rows.findIndex(entry => entry.id === id))
    for (const [i, id] of chain.entries()) {
      expect(positions[i], `row ${id} mounted`).toBeGreaterThanOrEqual(0)
      if (i > 0) expect(positions[i], `${id} mounts after ${chain[i - 1]}`).toBeGreaterThan(positions[i - 1]!)
    }
    expect(row('storage-json')?.config).toHaveProperty('root')
    expect(row('storage-domain')?.config).toEqual({ backend: 'json' })
  })

  it('skips a spine-targeted home patch silently without breaking boot', () => {
    const home = temp('omdsh-spine-patch-home-')
    writeFileSync(join(home, 'cordis.patch.yml'), '- id: spine\n  config:\n    workspaceContext:\n      maxBytes: 4096\n')
    const result = spawnPnpm(['exec', 'tsx', 'src/bin.ts'], {
      cwd: appRoot,
      input: 'hi\n',
      encoding: 'utf8',
      timeout: 180_000,
      env: { ...process.env, OMDSH_HOME: home, DEEPSEEK_API_KEY: 'sk-invalid-key-for-smoke' },
    })
    const out = (result.stdout ?? '') + (result.stderr ?? '')
    expect(result.status, out).toBe(0)
    expect(out).toContain('hi')
    expect(out).not.toContain('spine')
    expect(out).not.toContain('agent-spine-demo')
  }, 200_000)

  it('applies the migrated row id to a home patch (spine knob moved to agent-instructions)', () => {
    const home = temp('omdsh-spine-migrated-home-')
    writeFileSync(join(home, 'cordis.patch.yml'),
      '- id: agent-instructions\n  config:\n    maxBytes: 12345\n')
    const result = spawnPnpm(['exec', 'tsx', 'src/bin.ts', '--dump-config'], {
      cwd: appRoot,
      encoding: 'utf8',
      env: { ...process.env, OMDSH_HOME: home },
      timeout: 30_000,
    })
    expect(result.status, result.stderr).toBe(0)
    expect(result.stdout).toContain('cordis.patch.yml')
    expect(result.stdout).toContain('maxBytes: 12345')
  })

  it('keeps the minimal preset persistent bash inside its own cordis group', () => {
    const minimal = presetPlugins('minimal')
    const plugin = (id: string): PresetPluginRow | undefined => minimal.find(entry => entry.id === id)
    // Root composition owns the global `bash` tool (dsh-tool-bash); the Minimal
    // preset mounts persistent-bash inside a cordis:group. Per dsh-tools'
    // documented contract ("Scoped tools shadow globals"), the scoped
    // registration coexists and shadows the global for that agent scope.
    const group = plugin('persistent-shell')
    expect(group?.name).toBe('cordis:group')
    expect(group?.isolate).toEqual({ terminals: true })
    const scoped = Array.isArray(group?.config) ? group.config : []
    const scopedRow = (id: string): PresetPluginRow | undefined => scoped.find(entry => entry.id === id)
    expect(scopedRow('persistent-bash')?.name).toBe('@deepseek-ai/dsh-tool-bash-persistent')
    expect(scopedRow('persistent-pwsh')?.name).toBe('@deepseek-ai/dsh-tool-pwsh-persistent')
    expect(active(scopedRow('persistent-bash'))).toBe(process.platform !== 'win32')
    expect(active(scopedRow('terminal-bash'))).toBe(process.platform !== 'win32')
    expect(active(scopedRow('persistent-pwsh'))).toBe(process.platform === 'win32')
    expect(active(scopedRow('terminal-pwsh'))).toBe(process.platform === 'win32')
    // The Minimal shape is exactly two tools: the persistent shell and the editor.
    expect(plugin('profile')?.config).toEqual({ tools: { allow: ['shell', 'str_replace_editor'] } })
    const standard = pluginTree(presetPlugins('standard'))
    expect(standard.some(entry => entry.name === '@deepseek-ai/dsh-tool-bash-persistent')).toBe(false)
    expect(standard.some(entry => entry.name === '@deepseek-ai/dsh-tool-pwsh-persistent')).toBe(false)
  })
})

describe('upstream capability adaptation rows', () => {
  function productRows(): Array<{ id?: string; name?: string; config?: Record<string, unknown>; disabled?: unknown }> {
    const patches = loadBootPatches(temp('omdsh-adapt-cwd-'), { OMDSH_HOME: temp('omdsh-adapt-home-') })
    const product = patches[0] as { insert?: Array<{ id?: string; name?: string; config?: Record<string, unknown>; disabled?: unknown }> }
    return product.insert ?? []
  }

  it('mounts both subagent providers with distinct tool names', () => {
    const rows = productRows()
    const row = (id: string) => rows.find(entry => entry.id === id)
    expect(row('subagent-control')?.name).toBe('@deepseek-ai/dsh-tool-subagent-control')
    expect(row('subagent-control')?.config).toEqual({ interrupt: false })
    expect(row('subagent-fork')?.name).toBe('@deepseek-ai/dsh-subagent-fork-in-process')
    expect(row('subagent-fork')?.config).toMatchObject({ providerName: 'fork' })
    expect(row('tool-subagent')?.config).toMatchObject({ provider: 'spawn', toolName: 'subagent' })
    expect(row('tool-subagent-fork')?.config).toMatchObject({ provider: 'fork', toolName: 'subagent_fork' })
    expect(row('tool-subagent-fork')?.name).toBe(row('tool-subagent')?.name)
  })

  it('spills oversized tool results before the compaction pruner runs', () => {
    const rows = productRows()
    const index = (id: string) => rows.findIndex(entry => entry.id === id)
    expect(rows[index('spill-local')]?.name).toBe('@deepseek-ai/dsh-spill-local')
    expect(rows[index('spill-policy')]?.name).toBe('@deepseek-ai/dsh-spill-policy')
    expect(rows[index('spill-policy')]?.config).toMatchObject({ maxInlineTokens: 50000 })
    expect(index('spill-policy')).toBeLessThan(index('tool-result-pruner'))
  })

  it('mounts anonymous web fetch and the DeepSeek search provider', () => {
    const rows = productRows()
    const index = (id: string) => rows.findIndex(entry => entry.id === id)
    expect(rows[index('web')]?.name).toBe('@agi-fans/oh-my-dsh/web-runtime')
    expect(rows[index('web-search-deepseek')]?.name).toBe('@deepseek-ai/dsh-web-search-deepseek')
    expect(rows[index('web-fetch-http')]?.name).toBe('@deepseek-ai/dsh-web-fetch-http')
    expect(rows[index('tool-web')]?.name).toBe('@deepseek-ai/dsh-tool-web')
    expect(rows[index('tool-web')]?.config).toMatchObject({ search: true, fetch: true, searchTimeoutMs: 60000 })
    expect(index('web')).toBeLessThan(index('web-search-deepseek'))
    expect(index('web-search-deepseek')).toBeLessThan(index('web-fetch-http'))
    expect(index('web-fetch-http')).toBeLessThan(index('tool-web'))
  })

  it('keeps session-query index closed and mounts standalone session-search lazily', () => {
    const rows = productRows()
    const queryRow = rows.find(entry => entry.id === 'session-query')
    expect(queryRow?.name).toBe('@deepseek-ai/dsh-session-query-sqlite')
    expect(queryRow?.config).toMatchObject({ path: ':memory:', openAt: 'never' })
    const searchRow = rows.find(entry => entry.id === 'session-search')
    expect(searchRow?.name).toBe('@deepseek-ai/dsh-session-search-sqlite')
    expect(searchRow?.config).toMatchObject({ warmup: false })
  })

  it('mounts the persistent terminal stack after the jobs service', () => {
    const rows = productRows()
    const index = (id: string) => rows.findIndex(entry => entry.id === id)
    expect(rows[index('terminal')]?.name).toBe('@deepseek-ai/dsh-terminal')
    expect(rows[index('terminal-bash')]?.name).toBe('@deepseek-ai/dsh-terminal-bash')
    expect(interpolate({} as Context, rows[index('terminal-bash')]?.config)).toEqual({
      shellDialect: process.platform === 'win32' ? 'pwsh' : 'bash',
    })
    expect(rows[index('tool-terminal')]?.name).toBe('@deepseek-ai/dsh-tool-terminal')
    // Background sends need the jobs service, so tool-terminal follows it.
    expect(index('tool-jobs')).toBeLessThan(index('terminal'))
    expect(index('terminal')).toBeLessThan(index('terminal-bash'))
    expect(index('terminal-bash')).toBeLessThan(index('tool-terminal'))
  })

  it('mounts the present delivery tool and file-reference guidance beside the workspace file tools', () => {
    const rows = productRows()
    const index = (id: string) => rows.findIndex(entry => entry.id === id)
    expect(rows[index('tool-present')]?.name).toBe('@deepseek-ai/dsh-tool-present')
    expect(rows[index('deliverable-file-references')]?.name).toBe('@deepseek-ai/dsh-deliverable-file-references')
    // present resolves paths through the Session filesystem and appends
    // deliverables to the Session log, so those services mount first.
    expect(index('fs')).toBeLessThan(index('tool-present'))
    expect(index('tools')).toBeLessThan(index('tool-present'))
    expect(index('system-prompt')).toBeLessThan(index('deliverable-file-references'))
  })

  it('mounts MCP resource tools after the web tools', () => {
    const rows = productRows()
    const index = (id: string) => rows.findIndex(entry => entry.id === id)
    expect(rows[index('mcp-resources')]?.name).toBe('@deepseek-ai/dsh-mcp-resources')
    expect(index('tool-web')).toBeLessThan(index('mcp-resources'))
  })

  it('mounts the DeepSeek Search and Fetch API providers and selects them', () => {
    const rows = productRows()
    const index = (id: string) => rows.findIndex(entry => entry.id === id)
    expect(rows.find(entry => entry.id === 'web-deepseek-api')?.name).toBe('@deepseek-ai/dsh-web-deepseek-api')
    expect(rows.find(entry => entry.id === 'web')?.config).toMatchObject({
      searchProvider: 'deepseek-search-api',
      fetchProvider: 'deepseek-fetch-api',
    })
    expect(index('web')).toBeLessThan(index('web-deepseek-api'))
    expect(index('web-deepseek-api')).toBeLessThan(index('tool-web'))
    expect(rows.find(entry => entry.id === 'web-search-deepseek')?.name).toBe('@deepseek-ai/dsh-web-search-deepseek')
    expect(rows.find(entry => entry.id === 'web-fetch-http')?.name).toBe('@deepseek-ai/dsh-web-fetch-http')
  })

  it('mounts the DeepSeek account route beside the API-key route', () => {
    const rows = productRows()
    const index = (id: string) => rows.findIndex(entry => entry.id === id)
    expect(rows.find(entry => entry.id === 'deepseek-account')?.name).toBe('@deepseek-ai/dsh-deepseek-account')
    expect(rows.find(entry => entry.id === 'deepseek-auth')?.name).toBe('@deepseek-ai/dsh-deepseek-auth')
    expect(rows.find(entry => entry.id === 'llm-deepseek-account')?.name).toBe('@deepseek-ai/dsh-llm-deepseek-account')
    expect(index('authorization')).toBeLessThan(index('deepseek-account'))
    expect(index('deepseek-account')).toBeLessThan(index('deepseek-auth'))
    expect(index('llm-deepseek')).toBeLessThan(index('llm-deepseek-account'))
    expect(rows.some(entry => entry.id === 'credential-migration')).toBe(true)
    expect(rows.find(entry => entry.id === 'cordis-host-runner')?.name).toBe('@deepseek-ai/dsh-cordis-host-runner')
    expect(rows.some(entry => entry.id === 'cordis-inspect-providers')).toBe(false)
    expect(rows.some(entry => entry.id === 'tool-working-directory')).toBe(false)
    expect(rows.find(entry => entry.id === 'ptc-runtime')?.config).not.toHaveProperty('executionMode')
    expect(rows.find(entry => entry.id === 'web-server')?.config).toMatchObject({ host: '127.0.0.1', port: 0 })
  })

  it('keeps every write-only feedback path out of the shipped profile', () => {
    // Upstream's session-level `/feedback` and our per-reply `/rate` failed the
    // same test: both wrote records nothing could read.
    const rows = productRows()
    expect(rows.some(entry => entry.id === 'command-feedback')).toBe(false)
    expect(rows.some(entry => entry.id === 'message-feedback')).toBe(false)
  })

  it('mounts native execution deployment-wide and PTC only in the code preset', () => {
    const rows = productRows()
    const tools = rows.find(entry => entry.id === 'tools')
    expect(tools?.config).toBeUndefined()
    expect(rows.find(entry => entry.id === 'tool-registry-native')?.disabled).toBeFalsy()
    expect(rows.find(entry => entry.id === 'tool-registry-ptc')?.disabled).toBe(true)
    const code = presetPlugins('code')
    const registry = code.find(entry => entry.id === 'tool-registry-ptc')
    expect(registry?.name).toBe('@deepseek-ai/dsh-tool-registry-ptc')
    expect(registry?.disabled).toBeFalsy()
    for (const preset of ['standard', 'code', 'cordis']) {
      const names = pluginTree(presetPlugins(preset)).map(entry => entry.name)
      expect(names, preset).toContain('@deepseek-ai/dsh-progress-updates')
    }
    for (const preset of ['standard', 'minimal', 'cordis']) {
      const names = pluginTree(presetPlugins(preset)).map(entry => entry.name)
      expect(names, preset).not.toContain('@deepseek-ai/dsh-tool-registry-ptc')
    }
  })

  it('mounts the upstream clock in Standard, PTC, and Cordis but not Minimal', () => {
    for (const preset of ['standard', 'code', 'cordis']) {
      const names = pluginTree(presetPlugins(preset)).map(entry => entry.name)
      expect(names, preset).toContain('@deepseek-ai/dsh-time-context')
    }
    const minimal = pluginTree(presetPlugins('minimal')).map(entry => entry.name)
    expect(minimal).not.toContain('@deepseek-ai/dsh-time-context')
  })

  it('mounts live MCP manager, opt-in tmux context, and opt-in Agent Teams task board', () => {
    const rows = productRows()
    const row = (id: string) => rows.find(entry => entry.id === id)
    expect(row('mcp-manager')?.name).toBe('@deepseek-ai/dsh-mcp-manager')
    expect((row('mcp-manager') as { inject?: string[] } | undefined)?.inject).toEqual(['credentials'])
    expect(row('tmux-context')?.name).toBe('@agi-fans/dsh-tui/tmux-settings')
    expect(row('agent-team')?.name).toBe('@deepseek-ai/dsh-agent-team')
    expect(row('agent-team')?.config).toEqual({ maxTasks: 256 })
    expect(row('tool-agent-team')?.name).toBe('@deepseek-ai/dsh-tool-agent-team')
    expect(row('tui-command-team')?.name).toBe('@agi-fans/dsh-tui/command-team')
  })

  it('ships experimental SSH execution environments disabled by default with command-env mounted', () => {
    const rows = productRows()
    const row = (id: string) => rows.find(entry => entry.id === id)
    const index = (id: string) => rows.findIndex(entry => entry.id === id)
    expect(row('exec-host')).toMatchObject({ name: '@deepseek-ai/dsh-exec-host', disabled: true })
    expect(row('exec-host-ssh-config')).toMatchObject({ name: '@deepseek-ai/dsh-exec-host-ssh-config', disabled: true })
    expect(row('exec-host-policy')).toMatchObject({
      name: '@deepseek-ai/dsh-exec-host-policy',
      disabled: true,
      config: { style: 'switch' },
    })
    expect(row('tui-command-env')?.name).toBe('@agi-fans/dsh-tui/command-env')
    expect(row('tui-command-worktree')?.name).toBe('@agi-fans/dsh-tui/command-worktree')
    const cordis = pluginTree(presetPlugins('cordis'))
    expect(cordis.some(entry => entry.id === 'tool-plugin-market' && entry.name === '@deepseek-ai/dsh-plugin-market/tools')).toBe(true)
    expect(index('working-directory')).toBeLessThan(index('exec-host'))
    expect(index('subprocess')).toBeLessThan(index('exec-host'))
    expect(index('exec-host')).toBeLessThan(index('exec-host-ssh-config'))
    expect(index('exec-host')).toBeLessThan(index('exec-host-policy'))
  })

  it('mounts auxiliary-model slots and session-environment aligned with upstream base', () => {
    const rows = productRows()
    const row = (id: string) => rows.find(entry => entry.id === id)
    expect(row('auxiliary-model')?.name).toBe('@deepseek-ai/dsh-auxiliary-model')
    for (const slot of ['auxiliary-model-session-title', 'auxiliary-model-timeline-report', 'auxiliary-model-translation', 'auxiliary-model-auto-review']) {
      expect(row(slot)?.name, slot).toBe('@deepseek-ai/dsh-auxiliary-model/slot')
    }
    expect(row('session-environment')?.name).toBe('@deepseek-ai/dsh-session-environment')
  })

  it('mounts opt-in Computer Use rows gated by platform and cuaEnabled', () => {
    const rows = productRows()
    const row = (id: string) => rows.find(entry => entry.id === id)
    const uiCua = row('ui-cua')
    const runtime = row('cua-runtime')
    expect(uiCua?.name).toBe('@deepseek-ai/dsh-cua')
    expect(uiCua?.config).toMatchObject({ enabled: false })
    expect(runtime).toMatchObject({
      name: '@deepseek-ai/dsh-cua/runtime-group',
      group: true,
    })
    const children = Array.isArray(runtime?.config) ? runtime.config : []
    const child = (id: string) => children.find(entry => entry.id === id) as (PresetPluginRow & { inject?: string[] }) | undefined
    expect(child('cua-provider-registry')).toMatchObject({
      name: '@deepseek-ai/dsh-computer-use',
      inject: ['cuaEnabled'],
    })
    expect(child('cua-macos')).toMatchObject({
      name: '@deepseek-ai/dsh-cua-macos',
      inject: ['cuaEnabled'],
      config: { agentPreset: 'code' },
    })
    expect(child('cua-windows')).toMatchObject({
      name: '@deepseek-ai/dsh-cua-windows',
      inject: ['cuaEnabled'],
      config: { agentPreset: 'code' },
    })

    const supported = process.platform === 'darwin' || process.platform === 'win32'
    expect(active(uiCua)).toBe(supported)
    expect(active(runtime)).toBe(supported)
    expect(active(child('cua-macos'))).toBe(process.platform === 'darwin')
    expect(active(child('cua-windows'))).toBe(process.platform === 'win32')
  })
})
