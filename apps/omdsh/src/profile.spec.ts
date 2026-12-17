import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { initProfile, loadOptionalPatches, PROFILE_PATCH_FILENAME } from '@deepseek-ai/dsh-app-boot'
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
} from './profile.ts'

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
