import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { initProfile, loadOptionalPatches, PROFILE_PATCH_FILENAME } from '@deepseek-ai/dsh-app-boot'
import { parseDocument } from 'yaml'
import {
  AUTO_REVIEW_BUNDLE,
  composeLaunch,
  DEFAULT_PROFILE_BUNDLES,
  ensureOmdshProfile,
  ensureProductBundleFirst,
  prepareProfile,
  PRODUCT_BUNDLE,
  PROFILE_NAME,
  PROFILE_PATCH_LABEL,
  PROFILE_ROOT_FILENAME,
  RETIRED_PROFILE_ROWS,
  stripRetiredProfilePatches,
} from './profile.ts'
import { migrateRetiredProfileRowsFile, migrateRetiredProfileRowsYaml } from './profile-patch-migration.ts'
import { FEATURE_BLOCK_BEGIN, FEATURE_BLOCK_END, defaultFeatureStates, renderFeatureBlock, replaceFeatureBlock } from '../../../packages/tui/omdsh-tui/src/session/feature-toggles.ts'

const roots: string[] = []

function temp(name: string): string {
  const path = mkdtempSync(join(tmpdir(), name))
  roots.push(path)
  return path
}

afterEach(() => {
  for (const path of roots.splice(0)) rmSync(path, { recursive: true, force: true })
})

describe('omdsh profile', () => {
  it('initializes the omdsh profile with the shipped default bundles and product first', () => {
    const home = temp('omdsh-profile-init-')
    const dir = ensureOmdshProfile(home)
    expect(dir).toBe(join(home, 'profiles', PROFILE_NAME))
    const manifest = JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8')) as {
      dsh?: { profile?: { bundles?: string[] } }
    }
    expect(manifest.dsh?.profile?.bundles).toEqual([...DEFAULT_PROFILE_BUNDLES])
    expect(existsSync(join(dir, PROFILE_PATCH_FILENAME))).toBe(true)
  })

  it('seeds Follow UI only on fresh profiles and leaves the home layer last', () => {
    const home = temp('omdsh-profile-language-')
    const dir = ensureOmdshProfile(home)
    expect(loadOptionalPatches('omdsh', join(dir, PROFILE_PATCH_FILENAME))).toEqual([
      { id: 'agent-behavior', config: { language: 'follow-ui' } },
    ])
    writeFileSync(join(home, PROFILE_PATCH_FILENAME), '- id: agent-behavior\n  config:\n    language: en\n')
    const composition = composeLaunch(temp('omdsh-profile-language-cwd-'), { OMDSH_HOME: home })
    expect(composition.patches.at(-1)).toEqual({ id: 'agent-behavior', config: { language: 'en' } })
  })

  it.each([undefined, 'auto', 'en', 'zh-CN'])('preserves existing profile language %s', language => {
    const home = temp('omdsh-profile-language-existing-')
    const dir = join(home, 'profiles', PROFILE_NAME)
    initProfile(dir, [PRODUCT_BUNDLE])
    const path = join(dir, PROFILE_PATCH_FILENAME)
    if (language !== undefined) writeFileSync(path, `- id: agent-behavior\n  config:\n    language: ${language}\n`)
    const before = readFileSync(path, 'utf8')
    ensureOmdshProfile(home)
    expect(readFileSync(path, 'utf8')).toBe(before)
  })

  it('preserves a user patch even when the profile manifest is absent', () => {
    const home = temp('omdsh-profile-patch-only-')
    const dir = join(home, 'profiles', PROFILE_NAME)
    mkdirSync(dir, { recursive: true })
    const path = join(dir, PROFILE_PATCH_FILENAME)
    writeFileSync(path, '- id: agent-behavior\n  config:\n    language: zh-CN\n')
    const before = readFileSync(path, 'utf8')
    ensureOmdshProfile(home)
    expect(readFileSync(path, 'utf8')).toBe(before)
  })

  it('ignores retired integration patch rows without rewriting the user files', () => {
    const home = temp('omdsh-profile-retired-oar-')
    const dir = ensureOmdshProfile(home)
    const patchPath = join(dir, PROFILE_PATCH_FILENAME)
    const profilePatch = [
      '# >>> omdsh feature toggles >>>',
      '- id: subagent-oar-antigravity',
      '  disabled: false',
      '- id: tool-subagent-oar',
      '  disabled: false',
      '- id: exec-host',
      '  disabled: false',
      '- id: exec-host-policy',
      '  disabled: false',
      '- id: tool-exec-host',
      '  disabled: false',
      '- id: environment',
      '  disabled: false',
      '- id: hook-settings',
      '  config:',
      '    bridge: codex',
      '- id: plugin-market',
      '  config:',
      '    indexes: []',
      '- id: tool-plugin-market',
      '  disabled: false',
      '# <<< omdsh feature toggles <<<',
      '- id: agent-behavior',
      '  config:',
      '    language: en',
      '',
    ].join('\n')
    const homePatch = '- id: oar-runtimes\n  disabled: true\n'
    writeFileSync(patchPath, profilePatch)
    writeFileSync(join(home, PROFILE_PATCH_FILENAME), homePatch)
    const composed = composeLaunch(temp('omdsh-profile-retired-cwd-'), { OMDSH_HOME: home })
    const profileLayer = composed.layers.find(layer => layer.label === PROFILE_PATCH_LABEL)?.patches ?? []
    expect(profileLayer).toEqual(expect.arrayContaining([{ id: 'agent-behavior', config: { language: 'en' } }]))
    expect(profileLayer.some(patch => typeof patch.id === 'string' && RETIRED_PROFILE_ROWS.has(patch.id))).toBe(false)
    expect(composed.layers.find(layer => layer.label === PROFILE_PATCH_FILENAME)?.patches).toEqual([])
    expect(composed.patches.some(patch => typeof patch.id === 'string' && (RETIRED_PROFILE_ROWS.has(patch.id) || patch.id.startsWith('subagent-oar-')))).toBe(false)
    expect(readFileSync(patchPath, 'utf8')).toContain('- id: subagent-oar-antigravity')
    expect(readFileSync(patchPath, 'utf8')).toContain('- id: exec-host-policy')
    expect(readFileSync(patchPath, 'utf8')).toContain('- id: hook-settings')
    expect(readFileSync(patchPath, 'utf8')).toContain('- id: plugin-market')
    expect(readFileSync(join(home, PROFILE_PATCH_FILENAME), 'utf8')).toBe(homePatch)
  })

  it('migrates retired rows out of writable patch files while preserving comments and other rows', async () => {
    const source = [
      '# keep this comment',
      '- id: subagent-oar-codex',
      '  config:',
      '    model: custom',
      '- id: tool-exec-host',
      '  disabled: false',
      '- id: environment',
      '  disabled: false',
      '- id: hook-settings',
      '  config:',
      '    bridge: codex',
      '- id: plugin-market',
      '  config:',
      '    indexes: []',
      '- id: tool-plugin-market',
      '  disabled: false',
      '- id: "quoted-row"',
      '  disabled: true',
      '- id: agent-behavior',
      '  config:',
      '    language: en',
      '',
    ].join('\n')
    const migrated = migrateRetiredProfileRowsYaml(source)
    expect(migrated.changed).toBe(true)
    expect(migrated.output).toContain('# keep this comment')
    expect(migrated.output).toContain('- id: "quoted-row"')
    expect(migrated.output).toContain('id: agent-behavior')
    expect(migrated.output).not.toContain('subagent-oar-codex')
    expect(migrated.output).not.toContain('tool-exec-host')
    expect(migrated.output).not.toContain('id: environment')
    expect(migrated.output).not.toContain('hook-settings')
    expect(migrated.output).not.toContain('plugin-market')

    const home = temp('omdsh-profile-retired-migration-')
    const dir = ensureOmdshProfile(home)
    const patchPath = join(dir, PROFILE_PATCH_FILENAME)
    writeFileSync(patchPath, source)
    expect(await migrateRetiredProfileRowsFile(patchPath, { lockPath: join(dir, 'package.json') })).toEqual({ migrated: true })
    expect(readFileSync(patchPath, 'utf8')).toBe(migrated.output)
    expect(await migrateRetiredProfileRowsFile(patchPath)).toEqual({ migrated: false })
  })

  it('rewrites the legacy tmux-settings name on retained multiplexer rows in files and memory', async () => {
    const source = [
      '# keep the user choice',
      '- id: tmux-context',
      '  name: "@agi-fans/dsh-tui/tmux-settings"',
      '  config:',
      '    enabled: false',
      '- insert:',
      '    - id: tmux-context',
      '      name: "@agi-fans/dsh-tui/tmux-settings"',
      '      config:',
      '        enabled: true',
      '',
    ].join('\n')
    const migrated = migrateRetiredProfileRowsYaml(source)
    expect(migrated.changed).toBe(true)
    expect(migrated.output).toContain('# keep the user choice')
    expect(migrated.output).toContain('@agi-fans/dsh-tui/multiplexer-settings')
    expect(migrated.output).not.toContain('@agi-fans/dsh-tui/tmux-settings')
    expect(migrated.output).toContain('enabled: false')
    expect(parseDocument(migrated.output).errors).toEqual([])

    const home = temp('omdsh-profile-multiplexer-name-')
    const dir = ensureOmdshProfile(home)
    const patchPath = join(dir, PROFILE_PATCH_FILENAME)
    writeFileSync(patchPath, source)
    expect(await migrateRetiredProfileRowsFile(patchPath, { lockPath: join(dir, 'package.json') })).toEqual({ migrated: true })
    expect(readFileSync(patchPath, 'utf8')).toBe(migrated.output)

    expect(stripRetiredProfilePatches([
      { id: 'tmux-context', name: '@agi-fans/dsh-tui/tmux-settings', config: { enabled: false } },
      { insert: [{ id: 'tmux-context', name: '@agi-fans/dsh-tui/tmux-settings', config: { enabled: true } }] },
    ])).toEqual([
      { id: 'tmux-context', name: '@agi-fans/dsh-tui/multiplexer-settings', config: { enabled: false } },
      { insert: [{ id: 'tmux-context', name: '@agi-fans/dsh-tui/multiplexer-settings', config: { enabled: true } }] },
    ])
  })

  it('keeps tail feature-block markers after config rows and survives a later feature write', () => {
    const source = [
      '- id: agent-behavior',
      '  config:',
      '    language: en',
      '',
      FEATURE_BLOCK_BEGIN,
      '- id: exec-host-policy',
      '  disabled: false',
      FEATURE_BLOCK_END,
      '',
    ].join('\n')
    const migrated = migrateRetiredProfileRowsYaml(source)
    expect(migrated.changed).toBe(true)
    expect(migrated.output).toContain('agent-behavior')
    expect(migrated.output).not.toContain('exec-host-policy')
    expect(migrated.output.indexOf('agent-behavior')).toBeLessThan(migrated.output.indexOf(FEATURE_BLOCK_BEGIN))
    const next = replaceFeatureBlock(migrated.output, renderFeatureBlock({ ...defaultFeatureStates(), timeline: true }))
    expect(next).toContain('agent-behavior')
    expect(next).toContain('- id: timeline\n  disabled: false')
    expect(parseDocument(next).errors).toEqual([])
  })

  it('turns files with only retired rows or an emptied feature block into a valid writable empty patch', () => {
    for (const source of [
      '- id: subagent-oar-codex\n  disabled: false\n',
      `${FEATURE_BLOCK_BEGIN}\n- id: exec-host-policy\n  disabled: false\n${FEATURE_BLOCK_END}\n`,
    ]) {
      const migrated = migrateRetiredProfileRowsYaml(source)
      expect(migrated.changed).toBe(true)
      expect(migrated.output.trim()).toBe('[]')
      expect(parseDocument(migrated.output).errors).toEqual([])
      const next = replaceFeatureBlock(migrated.output, renderFeatureBlock({ ...defaultFeatureStates(), timeline: true }))
      expect(next).toContain(FEATURE_BLOCK_BEGIN)
      expect(next).toContain('- id: timeline\n  disabled: false')
      expect(parseDocument(next).errors).toEqual([])
    }
  })

  it('preserves empty insert-block comments and filters retired insert rows in memory', () => {
    const source = [
      '# top',
      '- id: keep',
      '  disabled: true',
      '# user comment on insert',
      '- insert:',
      '    # nested retired row comment',
      '    - id: subagent-oar-antigravity',
      '      disabled: false',
      '',
    ].join('\n')
    const migrated = migrateRetiredProfileRowsYaml(source)
    expect(migrated.changed).toBe(true)
    expect(migrated.output).toContain('# top')
    expect(migrated.output).toContain('id: keep')
    expect(migrated.output).toContain('# user comment on insert')
    expect(migrated.output.indexOf('# user comment on insert')).toBeLessThan(migrated.output.indexOf('# nested retired row comment'))
    expect(migrated.output).not.toContain('subagent-oar-antigravity')
    expect(parseDocument(migrated.output).errors).toEqual([])
    expect(stripRetiredProfilePatches([{ insert: [{ id: 'subagent-oar-codex' }, { id: 'agent-behavior' }] }]))
      .toEqual([{ insert: [{ id: 'agent-behavior' }] }])
    expect(stripRetiredProfilePatches([{ insert: [{ id: 'subagent-oar-codex' }] }])).toEqual([])
  })

  it('drops retired bundled subagent layers while keeping user layers', () => {
    const home = temp('omdsh-profile-legacy-subagents-')
    const dir = ensureOmdshProfile(home)
    writeFileSync(join(dir, 'package.json'), JSON.stringify({
      name: 'dsh-profile-omdsh',
      private: true,
      dependencies: {},
      dsh: { profile: { bundles: [PRODUCT_BUNDLE, '@deepseek-ai/dsh-subagent-codex', '@scope/extra', '@deepseek-ai/dsh-subagent-claude-code'] } },
    }, undefined, 2) + '\n')
    ensureProductBundleFirst(dir)
    const manifest = JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8')) as {
      dsh?: { profile?: { bundles?: string[] } }
    }
    expect(manifest.dsh?.profile?.bundles).toEqual([PRODUCT_BUNDLE, '@scope/extra'])
  })

  it('restores a dropped product bundle without reordering user layers', () => {
    const home = temp('omdsh-profile-heal-')
    const dir = ensureOmdshProfile(home)
    writeFileSync(join(dir, 'package.json'), JSON.stringify({
      name: 'dsh-profile-omdsh',
      private: true,
      dependencies: {},
      dsh: { profile: { bundles: ['@scope/extra'] } },
    }, undefined, 2) + '\n')
    ensureProductBundleFirst(dir)
    const manifest = JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8')) as {
      dsh?: { profile?: { bundles?: string[] } }
    }
    expect(manifest.dsh?.profile?.bundles).toEqual([PRODUCT_BUNDLE, '@scope/extra'])
  })

  it('rewrites the empty profile root and overlays only the MCP and LSP patches', () => {
    const cwd = temp('omdsh-profile-cwd-')
    const home = temp('omdsh-profile-root-')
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
    const profile = prepareProfile(home)
    expect(readFileSync(join(profile.dir, PROFILE_ROOT_FILENAME), 'utf8')).toMatch(/^# omdsh profile root/u)
    expect(readFileSync(join(profile.dir, PROFILE_ROOT_FILENAME), 'utf8')).toMatch(/\n\[\]\n$/u)
    const composed = composeLaunch(cwd, { OMDSH_HOME: home })
    // Agent presets ship as product-bundle patch entries, so the launch has no
    // layer above the Profile patch except the MCP inserts then the LSP ones.
    expect(composed.layers.map(layer => layer.label)).toEqual([
      ...DEFAULT_PROFILE_BUNDLES,
      PROFILE_PATCH_LABEL,
      'mcp.json',
      'lsp.json',
    ])
    // `overlays` is what a reconciliation re-derives from the Profile facts: the
    // flattened tail of the layer list, unchanged and in layer order.
    const mcp = composed.layers.at(-2)
    const lsp = composed.layers.at(-1)
    expect(mcp?.label).toBe('mcp.json')
    expect(lsp?.label).toBe('lsp.json')
    expect(composed.overlays).toEqual([...(mcp?.patches ?? []), ...(lsp?.patches ?? [])])
    expect(composed.patches.slice(-composed.overlays.length)).toEqual(composed.overlays)
    expect(composed.overlays.flatMap(patch => (patch as { insert?: Array<{ id?: string }> }).insert ?? [])
      .map(row => row.id)).toEqual(['mcp-memory', 'lsp', 'lsp-stdio', 'tool-lsp'])
  })

  it('loads a user bundle layer after the product bundle', () => {
    const home = temp('omdsh-profile-user-')
    const dir = ensureOmdshProfile(home)
    const bundleDir = join(dir, 'node_modules', '@scope', 'dsh-example')
    mkdirSync(bundleDir, { recursive: true })
    writeFileSync(join(bundleDir, 'package.json'), JSON.stringify({
      name: '@scope/dsh-example',
      dsh: { bundle: { patch: './cordis.patch.yml' } },
    }, undefined, 2) + '\n')
    writeFileSync(join(bundleDir, 'cordis.patch.yml'), '- insert:\n    - id: example\n      name: \'@scope/dsh-example\'\n')
    writeFileSync(join(dir, 'package.json'), JSON.stringify({
      name: 'dsh-profile-omdsh',
      private: true,
      dependencies: { '@scope/dsh-example': '1.0.0' },
      dsh: { profile: { bundles: [PRODUCT_BUNDLE, '@scope/dsh-example'] } },
    }, undefined, 2) + '\n')
    const composed = composeLaunch(temp('omdsh-profile-user-cwd-'), { OMDSH_HOME: home })
    expect(composed.layers.map(layer => layer.label).slice(0, 2)).toEqual([PRODUCT_BUNDLE, '@scope/dsh-example'])
    expect(composed.patches).toEqual(expect.arrayContaining([
      expect.objectContaining({ insert: [expect.objectContaining({ id: 'example', name: '@scope/dsh-example' })] }),
    ]))
  })

  it('seeds shipped default bundles and retainOnArchive once without overriding user opt-outs', () => {
    const home = temp('omdsh-profile-worktree-')
    const dir = join(home, 'profiles', PROFILE_NAME)
    const bundleDir = join(dir, 'node_modules', '@scope', 'dsh-example')
    mkdirSync(bundleDir, { recursive: true })
    writeFileSync(join(bundleDir, 'package.json'), JSON.stringify({
      name: '@scope/dsh-example',
      dsh: { bundle: { patch: './cordis.patch.yml' } },
    }, undefined, 2) + '\n')
    writeFileSync(join(bundleDir, 'cordis.patch.yml'), '- insert:\n    - id: example\n      name: \'@scope/dsh-example\'\n')
    initProfile(dir, [PRODUCT_BUNDLE, '@scope/dsh-example'])
    writeFileSync(join(dir, PROFILE_PATCH_FILENAME), '- id: agent-behavior\n  config:\n    language: follow-ui\n')

    prepareProfile(home)
    const readBundles = () => (JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8')) as {
      dsh?: { profile?: { bundles?: string[] } }
    }).dsh?.profile?.bundles
    expect(readBundles()).toEqual([...DEFAULT_PROFILE_BUNDLES, '@scope/dsh-example'])
    const patchPath = join(dir, PROFILE_PATCH_FILENAME)
    expect(loadOptionalPatches('omdsh', patchPath)).toEqual([
      { id: 'agent-behavior', config: { language: 'follow-ui' } },
      { id: 'worktree', name: '@deepseek-ai/dsh-experimental-worktree', config: { retainOnArchive: true } },
    ])

    // Disabling a shipped default bundle or resetting retainOnArchive stays intact on subsequent launches.
    writeFileSync(join(dir, 'package.json'), JSON.stringify({
      name: 'dsh-profile-omdsh',
      private: true,
      dependencies: { '@scope/dsh-example': '1.0.0' },
      dsh: { profile: { bundles: [PRODUCT_BUNDLE, AUTO_REVIEW_BUNDLE, '@scope/dsh-example'] } },
    }, undefined, 2) + '\n')
    writeFileSync(patchPath, '- id: agent-behavior\n  config:\n    language: follow-ui\n')
    prepareProfile(home)
    expect(readBundles()).toEqual([PRODUCT_BUNDLE, AUTO_REVIEW_BUNDLE, '@scope/dsh-example'])
    expect(loadOptionalPatches('omdsh', patchPath)).toEqual([
      { id: 'agent-behavior', config: { language: 'follow-ui' } },
    ])
  })

  it('places the profile under OMDSH_HOME rather than DSH_HOME', () => {
    const omdsh = temp('omdsh-profile-omdsh-')
    const dsh = temp('omdsh-profile-dsh-')
    const dir = ensureOmdshProfile(omdsh)
    expect(dir.startsWith(omdsh)).toBe(true)
    expect(existsSync(join(dsh, 'profiles', PROFILE_NAME, 'package.json'))).toBe(false)
    mkdirSync(join(dsh, 'profiles', PROFILE_NAME), { recursive: true })
    expect(composeLaunch(temp('omdsh-profile-home-cwd-'), {
      OMDSH_HOME: omdsh,
      DSH_HOME: dsh,
    }).profile.dir).toBe(dir)
  })
})
