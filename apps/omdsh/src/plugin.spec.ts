import { spawnPnpm } from './test-support/pnpm.ts'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterEach, describe, expect, it } from 'vitest'
import { resolveProfileDir } from '@deepseek-ai/dsh-app-boot'
import {
  anchorPathSpec,
  incompatiblePeerMessage,
  PLUGIN_USAGE,
  rangeAccepts,
  reconcilePlugins,
  resolveFilesystemSpec,
  runPlugin,
} from './plugin.ts'
import { DEFAULT_PROFILE_BUNDLES, PRODUCT_BUNDLE, PROFILE_NAME } from './profile.ts'
import { withFileLock } from '@deepseek-ai/dsh-atomic-write'

const roots: string[] = []

function temp(name: string): string {
  const path = mkdtempSync(join(tmpdir(), name))
  roots.push(path)
  return path
}

afterEach(() => {
  for (const path of roots.splice(0)) rmSync(path, { recursive: true, force: true })
})

function writePackage(dir: string, manifest: Record<string, unknown>): void {
  mkdirSync(dir, { recursive: true })
  writeFileSync(join(dir, 'package.json'), JSON.stringify(manifest, undefined, 2) + '\n')
}

function profileManifest(dir: string): { dependencies?: Record<string, string>; dsh?: { profile?: { bundles?: string[] } } } {
  return JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8')) as {
    dependencies?: Record<string, string>
    dsh?: { profile?: { bundles?: string[] } }
  }
}

function installFake(
  profileDir: string,
  name: string,
  manifest: Record<string, unknown>,
): void {
  writePackage(join(profileDir, 'node_modules', name), manifest)
}

describe('plugin version ranges', () => {
  it('accepts the shipped prerelease against a matching caret', () => {
    expect(rangeAccepts('^0.1.0-rc.8', '0.1.0-rc.8')).toBe(true)
    expect(rangeAccepts('0.1.0-rc.8', '0.1.0-rc.8')).toBe(true)
    expect(rangeAccepts('^0.1.0', '0.1.0-rc.8')).toBe(false)
    expect(rangeAccepts('^1.0.0', '0.1.0-rc.8')).toBe(false)
    expect(rangeAccepts('workspace:^', '0.5.1')).toBe(true)
  })
})

describe('omdsh plugin', () => {
  it('waits for the shared profile write lock before starting pnpm', async () => {
    const home = temp('omdsh-plugin-lock-')
    const dir = resolveProfileDir(PROFILE_NAME, home)
    mkdirSync(dir, { recursive: true })
    const held = Promise.withResolvers<void>()
    const release = Promise.withResolvers<void>()
    const owner = withFileLock(join(dir, 'package.json'), async () => {
      held.resolve()
      await release.promise
    })
    await held.promise
    let calls = 0
    const operation = runPlugin(['list'], { environment: { OMDSH_HOME: home }, write: () => {}, runPnpm: () => { calls += 1; return { status: 0 } } })
    await new Promise(resolve => { setTimeout(resolve, 30) })
    expect(calls).toBe(0)
    release.resolve()
    await owner
    expect(await operation).toBe(0)
    expect(calls).toBe(1)
  })

  it('prints usage when invoked without pnpm arguments', async () => {
    const lines: string[] = []
    expect(await runPlugin([], { write: line => { lines.push(line) } })).toBe(0)
    expect(lines.join('')).toContain(PLUGIN_USAGE)
  })

  it('anchors relative filesystem specs to the invoking directory', () => {
    const source = resolve('/tmp/plugin-src')
    const checkout = resolve('/tmp/checkout')
    expect(anchorPathSpec('.', source)).toBe(source)
    expect(anchorPathSpec('file:../plugin', checkout)).toBe('file:' + resolve(checkout, '..', 'plugin'))
    expect(anchorPathSpec('@scope/dsh-example', checkout)).toBe('@scope/dsh-example')
  })

  it('walks parent directories for a missing ./path and fails when nothing exists', () => {
    const repoRoot = fileURLToPath(new URL('../../..', import.meta.url))
    const example = join(repoRoot, 'examples', 'hello')
    const fromApp = resolveFilesystemSpec('./examples/hello', join(repoRoot, 'apps', 'omdsh'))
    expect(fromApp.resolved).toBe(example)
    expect(fromApp.relocated?.to).toBe(example)
    expect(resolveFilesystemSpec('./examples/hello', repoRoot).resolved).toBe(example)
    expect(resolveFilesystemSpec('./no-such-plugin', repoRoot).missing).toMatch(/no-such-plugin$/u)
    expect(resolveFilesystemSpec('../missing-plugin', join(repoRoot, 'apps', 'omdsh')).missing)
      .toBe(join(repoRoot, 'apps', 'missing-plugin'))
  })

  it('forwards the checkout example when add runs from apps/omdsh', async () => {
    const repoRoot = fileURLToPath(new URL('../../..', import.meta.url))
    const home = temp('omdsh-plugin-from-app-')
    const lines: string[] = []
    const forwarded: string[] = []
    expect(await runPlugin(['add', './examples/hello'], {
      cwd: join(repoRoot, 'apps', 'omdsh'),
      environment: { OMDSH_HOME: home },
      write: line => { lines.push(line) },
      runPnpm: (args, cwd) => {
        forwarded.push(...args)
        const current = profileManifest(cwd)
        writePackage(cwd, {
          ...current,
          dependencies: { '@agi-fans/omdsh-plugin-hello': `link:${join(repoRoot, 'examples', 'hello')}` },
        })
        installFake(cwd, '@agi-fans/omdsh-plugin-hello', JSON.parse(
          readFileSync(join(repoRoot, 'examples', 'hello', 'package.json'), 'utf8'),
        ) as Record<string, unknown>)
        return { status: 0 }
      },
    })).toBe(0)
    expect(forwarded).toEqual(['add', join(repoRoot, 'examples', 'hello')])
    expect(lines.join('')).toContain('is missing; using')
    expect(profileManifest(resolveProfileDir(PROFILE_NAME, home)).dsh?.profile?.bundles)
      .toEqual([...DEFAULT_PROFILE_BUNDLES, '@agi-fans/omdsh-plugin-hello'])
  })

  it('rejects a missing filesystem spec before calling pnpm', async () => {
    const home = temp('omdsh-plugin-missing-')
    const calls: string[][] = []
    const lines: string[] = []
    expect(await runPlugin(['add', './no-such-plugin'], {
      cwd: temp('omdsh-plugin-missing-cwd-'),
      environment: { OMDSH_HOME: home },
      write: line => { lines.push(line) },
      runPnpm: (args) => {
        calls.push([...args])
        return { status: 0 }
      },
    })).toBe(2)
    expect(calls).toEqual([])
    expect(lines.join('')).toContain('does not exist')
    expect(existsSync(join(resolveProfileDir(PROFILE_NAME, home), 'package.json'))).toBe(false)
  })

  it('initializes the profile, installs a bundle, and leaves the product layer first', async () => {
    const home = temp('omdsh-plugin-add-')
    const dir = resolveProfileDir(PROFILE_NAME, home)
    const lines: string[] = []
    const code = await runPlugin(['add', '@scope/dsh-example'], {
      environment: { OMDSH_HOME: home },
      write: line => { lines.push(line) },
      runPnpm: (args, cwd) => {
        expect(args).toEqual(['add', '@scope/dsh-example'])
        expect(cwd).toBe(dir)
        const current = profileManifest(cwd)
        writePackage(cwd, {
          ...current,
          dependencies: { '@scope/dsh-example': '1.0.0' },
        })
        installFake(cwd, '@scope/dsh-example', {
          name: '@scope/dsh-example',
          dsh: { bundle: { patch: './cordis.patch.yml' } },
        })
        return { status: 0 }
      },
    })
    expect(code).toBe(0)
    expect(lines.join('')).toContain(`initialized profile ${PROFILE_NAME}`)
    expect(profileManifest(dir).dsh?.profile?.bundles).toEqual([...DEFAULT_PROFILE_BUNDLES, '@scope/dsh-example'])
  })

  it('installs a plain library without adding it as a layer', async () => {
    const home = temp('omdsh-plugin-lib-')
    const dir = resolveProfileDir(PROFILE_NAME, home)
    const lines: string[] = []
    expect(await runPlugin(['add', 'left-pad'], {
      environment: { OMDSH_HOME: home },
      write: line => { lines.push(line) },
      runPnpm: (_args, cwd) => {
        const current = profileManifest(cwd)
        writePackage(cwd, {
          ...current,
          dependencies: { 'left-pad': '1.0.0' },
        })
        installFake(cwd, 'left-pad', { name: 'left-pad', version: '1.0.0' })
        return { status: 0 }
      },
    })).toBe(0)
    expect(lines.join('')).toContain('declares no dsh.bundle')
    expect(profileManifest(dir).dsh?.profile?.bundles).toEqual([...DEFAULT_PROFILE_BUNDLES])
  })

  it('removes a user bundle and keeps the product bundle', async () => {
    const home = temp('omdsh-plugin-remove-')
    const dir = resolveProfileDir(PROFILE_NAME, home)
    await runPlugin(['add', '@scope/dsh-example'], {
      environment: { OMDSH_HOME: home },
      write: () => undefined,
      runPnpm: (_args, cwd) => {
        const current = profileManifest(cwd)
        writePackage(cwd, {
          ...current,
          dependencies: { '@scope/dsh-example': '1.0.0' },
        })
        installFake(cwd, '@scope/dsh-example', {
          name: '@scope/dsh-example',
          dsh: { bundle: { patch: './cordis.patch.yml' } },
        })
        return { status: 0 }
      },
    })
    expect(await runPlugin(['remove', '@scope/dsh-example'], {
      environment: { OMDSH_HOME: home },
      write: () => undefined,
      runPnpm: (_args, cwd) => {
        const current = profileManifest(cwd)
        writePackage(cwd, {
          ...current,
          dependencies: {},
        })
        return { status: 0 }
      },
    })).toBe(0)
    expect(profileManifest(dir).dsh?.profile?.bundles).toEqual([...DEFAULT_PROFILE_BUNDLES])
  })

  it('rejects an incompatible DSH peer and rolls back a failed add', async () => {
    const home = temp('omdsh-plugin-peer-')
    const dir = resolveProfileDir(PROFILE_NAME, home)
    const lines: string[] = []
    const verbs: string[][] = []
    expect(await runPlugin(['add', '@scope/old-bundle'], {
      environment: { OMDSH_HOME: home },
      write: line => { lines.push(line) },
      runPnpm: (args, cwd) => {
        verbs.push([...args])
        if (args[0] === 'add') {
          const current = profileManifest(cwd)
          writePackage(cwd, {
            ...current,
            dependencies: { '@scope/old-bundle': '1.0.0' },
          })
          installFake(cwd, '@scope/old-bundle', {
            name: '@scope/old-bundle',
            version: '1.0.0',
            peerDependencies: { '@deepseek-ai/dsh-agent': '^0.0.1' },
            dsh: { bundle: { patch: './cordis.patch.yml' } },
          })
        } else if (args[0] === 'remove') {
          const current = profileManifest(cwd)
          writePackage(cwd, { ...current, dependencies: {} })
        }
        return { status: 0 }
      },
    })).toBe(1)
    expect(lines.join('')).toMatch(/requires @deepseek-ai\/dsh-agent@\^0\.0\.1/u)
    expect(verbs).toEqual([['add', '@scope/old-bundle'], ['remove', '@scope/old-bundle']])
    expect(profileManifest(dir).dependencies ?? {}).toEqual({})
    expect(profileManifest(dir).dsh?.profile?.bundles).toEqual([...DEFAULT_PROFILE_BUNDLES])
  })

  it('prints usage from the bin without starting a session', () => {
    const appRoot = fileURLToPath(new URL('..', import.meta.url))
    const result = spawnPnpm(['exec', 'tsx', 'src/bin.ts', 'plugin'], {
      cwd: appRoot,
      encoding: 'utf8',
      timeout: 30_000,
    })
    expect(result.status).toBe(0)
    expect(result.stderr + result.stdout).toContain('omdsh plugin add')
    expect(result.stdout).not.toContain('Into the Unknown')
  })

  it('reports a missing pnpm as exit 127', async () => {
    const home = temp('omdsh-plugin-pnpm-')
    const error = Object.assign(new Error('not found'), { code: 'ENOENT' })
    const lines: string[] = []
    expect(await runPlugin(['add', '@scope/x'], {
      environment: { OMDSH_HOME: home },
      write: line => { lines.push(line) },
      runPnpm: () => ({ status: null, error }),
    })).toBe(127)
    expect(lines.join('')).toContain('pnpm not found')
  })

  it('does not treat the product bundle as a removable dependency', async () => {
    const home = temp('omdsh-plugin-product-')
    const dir = resolveProfileDir(PROFILE_NAME, home)
    await runPlugin(['add', '@scope/dsh-example'], {
      environment: { OMDSH_HOME: home },
      write: () => undefined,
      runPnpm: (_args, cwd) => {
        const current = profileManifest(cwd)
        writePackage(cwd, {
          ...current,
          dependencies: { '@scope/dsh-example': '1.0.0' },
        })
        installFake(cwd, '@scope/dsh-example', {
          name: '@scope/dsh-example',
          dsh: { bundle: { patch: './cordis.patch.yml' } },
        })
        return { status: 0 }
      },
    })
    const before = profileManifest(dir)
    reconcilePlugins(before, dir)
    expect(profileManifest(dir).dsh?.profile?.bundles?.[0]).toBe(PRODUCT_BUNDLE)
  })

  it('detects a nested core dependency against a fake install anchor', () => {
    const home = temp('omdsh-plugin-nested-')
    const dir = resolveProfileDir(PROFILE_NAME, home)
    const anchor = join(temp('omdsh-plugin-anchor-'), 'package.json')
    writePackage(join(anchor, '..'), {
      name: '@agi-fans/oh-my-dsh',
      dependencies: { '@deepseek-ai/dsh-agent': '0.1.0-rc.8' },
    })
    writePackage(dir, {
      name: 'dsh-profile-omdsh',
      dependencies: { '@scope/nested': '1.0.0' },
      dsh: { profile: { bundles: [PRODUCT_BUNDLE] } },
    })
    installFake(dir, '@scope/nested', {
      name: '@scope/nested',
      dependencies: { '@deepseek-ai/dsh-agent': '0.0.1' },
    })
    expect(incompatiblePeerMessage(dir, anchor)).toMatch(/would nest a copy/u)
  })

  it('lets a declared engines.dsh range decide over DSH peers', () => {
    const home = temp('omdsh-plugin-engines-ok-')
    const dir = resolveProfileDir(PROFILE_NAME, home)
    const anchor = join(temp('omdsh-plugin-anchor-'), 'package.json')
    writePackage(join(anchor, '..'), { name: '@agi-fans/oh-my-dsh', dependencies: {} })
    writePackage(dir, {
      name: 'dsh-profile-omdsh',
      dependencies: { '@scope/engines': '1.0.0' },
      dsh: { profile: { bundles: [PRODUCT_BUNDLE] } },
    })
    installFake(dir, '@scope/engines', {
      name: '@scope/engines',
      version: '1.0.0',
      engines: { dsh: '^0.3.0-alpha.0' },
      peerDependencies: { '@deepseek-ai/dsh-agent': '^0.0.1' },
    })
    expect(incompatiblePeerMessage(dir, anchor)).toBeUndefined()
  })

  it('reports an unsatisfied engines.dsh range instead of its peers', () => {
    const home = temp('omdsh-plugin-engines-miss-')
    const dir = resolveProfileDir(PROFILE_NAME, home)
    const anchor = join(temp('omdsh-plugin-anchor-'), 'package.json')
    writePackage(join(anchor, '..'), { name: '@agi-fans/oh-my-dsh', dependencies: {} })
    writePackage(dir, {
      name: 'dsh-profile-omdsh',
      dependencies: { '@scope/engines': '1.0.0' },
      dsh: { profile: { bundles: [PRODUCT_BUNDLE] } },
    })
    installFake(dir, '@scope/engines', {
      name: '@scope/engines',
      version: '1.0.0',
      engines: { dsh: '>=9' },
      peerDependencies: { '@deepseek-ai/dsh-agent': '^0.3.0-alpha.0' },
    })
    expect(incompatiblePeerMessage(dir, anchor)).toMatch(/requires engines\.dsh@>=9/u)
  })

  it('keeps read-only verbs side-effect free without initializing or re-enabling disabled bundles', async () => {
    const freshHome = temp('omdsh-plugin-ro-fresh-')
    const freshLines: string[] = []
    let freshPnpmCalls = 0
    expect(await runPlugin(['list'], {
      environment: { OMDSH_HOME: freshHome },
      write: line => { freshLines.push(line) },
      runPnpm: () => { freshPnpmCalls += 1; return { status: 0 } },
    })).toBe(0)
    expect(freshPnpmCalls).toBe(0)
    expect(existsSync(resolveProfileDir(PROFILE_NAME, freshHome))).toBe(false)
    expect(freshLines.join('')).toContain('is not initialized')

    const home = temp('omdsh-plugin-ro-disabled-')
    const dir = resolveProfileDir(PROFILE_NAME, home)
    writePackage(dir, {
      name: 'dsh-profile-omdsh',
      dependencies: { '@scope/disabled-bundle': '1.0.0' },
      dsh: { profile: { bundles: [...DEFAULT_PROFILE_BUNDLES] } },
    })
    installFake(dir, '@scope/disabled-bundle', {
      name: '@scope/disabled-bundle',
      version: '1.0.0',
      dsh: { bundle: { patch: './cordis.patch.yml' } },
    })
    let listCalls = 0
    expect(await runPlugin(['why', '@scope/disabled-bundle'], {
      environment: { OMDSH_HOME: home },
      write: () => {},
      runPnpm: (args) => {
        listCalls += 1
        expect(args).toEqual(['why', '@scope/disabled-bundle'])
        return { status: 0 }
      },
    })).toBe(0)
    expect(listCalls).toBe(1)
    expect(profileManifest(dir).dsh?.profile?.bundles).toEqual([...DEFAULT_PROFILE_BUNDLES])
  })

  it('preserves disabled installed bundles when adding another plugin and activates plain libs that gain dsh.bundle', async () => {
    const home = temp('omdsh-plugin-preserve-disabled-')
    const dir = resolveProfileDir(PROFILE_NAME, home)
    writePackage(dir, {
      name: 'dsh-profile-omdsh',
      dependencies: {
        '@scope/disabled-bundle': '1.0.0',
        'plain-helper': '1.0.0',
      },
      dsh: { profile: { bundles: [...DEFAULT_PROFILE_BUNDLES] } },
    })
    installFake(dir, '@scope/disabled-bundle', {
      name: '@scope/disabled-bundle',
      version: '1.0.0',
      dsh: { bundle: { patch: './cordis.patch.yml' } },
    })
    installFake(dir, 'plain-helper', { name: 'plain-helper', version: '1.0.0' })

    expect(await runPlugin(['add', '@scope/new-bundle'], {
      environment: { OMDSH_HOME: home },
      write: () => {},
      runPnpm: (_args, cwd) => {
        const current = profileManifest(cwd)
        writePackage(cwd, {
          ...current,
          dependencies: { ...current.dependencies, '@scope/new-bundle': '1.0.0' },
        })
        installFake(cwd, '@scope/new-bundle', {
          name: '@scope/new-bundle',
          version: '1.0.0',
          dsh: { bundle: { patch: './cordis.patch.yml' } },
        })
        return { status: 0 }
      },
    })).toBe(0)
    expect(profileManifest(dir).dsh?.profile?.bundles).toEqual([...DEFAULT_PROFILE_BUNDLES, '@scope/new-bundle'])

    // Direct call without beforePlainDeps must also leave disabled installed bundles disabled.
    reconcilePlugins(profileManifest(dir), dir)
    expect(profileManifest(dir).dsh?.profile?.bundles).toEqual([...DEFAULT_PROFILE_BUNDLES, '@scope/new-bundle'])

    // Updating a previously plain library that newly declares `dsh.bundle` activates it while keeping disabled ones off.
    expect(await runPlugin(['update', 'plain-helper'], {
      environment: { OMDSH_HOME: home },
      write: () => {},
      runPnpm: (_args, cwd) => {
        const current = profileManifest(cwd)
        writePackage(cwd, {
          ...current,
          dependencies: { ...current.dependencies, 'plain-helper': '2.0.0' },
        })
        installFake(cwd, 'plain-helper', {
          name: 'plain-helper',
          version: '2.0.0',
          dsh: { bundle: { patch: './cordis.patch.yml' } },
        })
        return { status: 0 }
      },
    })).toBe(0)
    expect(profileManifest(dir).dsh?.profile?.bundles).toEqual([
      ...DEFAULT_PROFILE_BUNDLES,
      '@scope/new-bundle',
      'plain-helper',
    ])
  })

  it.each([
    { verb: 'update', args: ['update', '@scope/bundle'], withLockfile: true },
    { verb: 'add-existing', args: ['add', '@scope/bundle@2.0.0'], withLockfile: false },
  ])('rolls back an incompatible upgrade ($verb, lockfile=$withLockfile) via manifest/lockfile restore and pnpm install', async ({ args, withLockfile }) => {
    const home = temp('omdsh-plugin-rollback-upgrade-')
    const dir = resolveProfileDir(PROFILE_NAME, home)
    const beforeManifest = {
      name: 'dsh-profile-omdsh',
      dependencies: { '@scope/bundle': '^1.0.0' },
      dsh: { profile: { bundles: [...DEFAULT_PROFILE_BUNDLES, '@scope/bundle'] } },
    }
    writePackage(dir, beforeManifest)
    const beforeManifestRaw = readFileSync(join(dir, 'package.json'), 'utf8')
    installFake(dir, '@scope/bundle', {
      name: '@scope/bundle',
      version: '1.0.0',
      dsh: { bundle: { patch: './cordis.patch.yml' } },
    })
    const lockPath = join(dir, 'pnpm-lock.yaml')
    if (withLockfile) writeFileSync(lockPath, 'lockfileVersion: "9.0"\n# before\n')

    const verbs: string[][] = []
    const lines: string[] = []
    expect(await runPlugin(args, {
      environment: { OMDSH_HOME: home },
      write: line => { lines.push(line) },
      runPnpm: (pnpmArgs, cwd) => {
        verbs.push([...pnpmArgs])
        if (pnpmArgs[0] !== 'install') {
          writePackage(cwd, { ...beforeManifest, dependencies: { '@scope/bundle': '^2.0.0' } })
          writeFileSync(lockPath, 'lockfileVersion: "9.0"\n# mutated\n')
          installFake(cwd, '@scope/bundle', {
            name: '@scope/bundle',
            version: '2.0.0',
            peerDependencies: { '@deepseek-ai/dsh-agent': '^0.0.1' },
            dsh: { bundle: { patch: './cordis.patch.yml' } },
          })
        } else {
          installFake(cwd, '@scope/bundle', {
            name: '@scope/bundle',
            version: '1.0.0',
            dsh: { bundle: { patch: './cordis.patch.yml' } },
          })
        }
        return { status: 0 }
      },
    })).toBe(1)

    expect(verbs).toEqual([args, withLockfile ? ['install', '--frozen-lockfile'] : ['install']])
    expect(readFileSync(join(dir, 'package.json'), 'utf8')).toBe(beforeManifestRaw)
    if (withLockfile) expect(readFileSync(lockPath, 'utf8')).toBe('lockfileVersion: "9.0"\n# before\n')
    else expect(existsSync(lockPath)).toBe(false)
    expect(lines.join('')).toContain('rolled back incompatible profile changes')
  })

  it('allows remove even when another installed dependency is incompatible', async () => {
    const home = temp('omdsh-plugin-remove-incompat-')
    const dir = resolveProfileDir(PROFILE_NAME, home)
    writePackage(dir, {
      name: 'dsh-profile-omdsh',
      dependencies: { '@scope/bad': '1.0.0', '@scope/remove-me': '1.0.0' },
      dsh: { profile: { bundles: [...DEFAULT_PROFILE_BUNDLES, '@scope/bad', '@scope/remove-me'] } },
    })
    installFake(dir, '@scope/bad', {
      name: '@scope/bad',
      version: '1.0.0',
      peerDependencies: { '@deepseek-ai/dsh-agent': '^0.0.1' },
      dsh: { bundle: { patch: './cordis.patch.yml' } },
    })
    installFake(dir, '@scope/remove-me', {
      name: '@scope/remove-me',
      version: '1.0.0',
      dsh: { bundle: { patch: './cordis.patch.yml' } },
    })

    expect(await runPlugin(['remove', '@scope/remove-me'], {
      environment: { OMDSH_HOME: home },
      write: () => {},
      runPnpm: (_args, cwd) => {
        writePackage(cwd, {
          ...profileManifest(cwd),
          dependencies: { '@scope/bad': '1.0.0' },
        })
        return { status: 0 }
      },
    })).toBe(0)
    expect(profileManifest(dir).dsh?.profile?.bundles).toEqual([...DEFAULT_PROFILE_BUNDLES, '@scope/bad'])
  })

  it('keeps disabled bundles disabled after install --offline when node_modules was missing beforehand', async () => {
    const home = temp('omdsh-plugin-offline-reinstall-')
    const dir = resolveProfileDir(PROFILE_NAME, home)
    writePackage(dir, {
      name: 'dsh-profile-omdsh',
      dependencies: { '@scope/disabled-bundle': '1.0.0' },
      dsh: { profile: { bundles: [...DEFAULT_PROFILE_BUNDLES] } },
    })
    // Simulate missing node_modules before `pnpm install --offline` restores it.
    expect(existsSync(join(dir, 'node_modules'))).toBe(false)
    expect(await runPlugin(['install', '--offline'], {
      environment: { OMDSH_HOME: home },
      write: () => {},
      runPnpm: (_args, cwd) => {
        installFake(cwd, '@scope/disabled-bundle', {
          name: '@scope/disabled-bundle',
          version: '1.0.0',
          dsh: { bundle: { patch: './cordis.patch.yml' } },
        })
        return { status: 0 }
      },
    })).toBe(0)
    expect(profileManifest(dir).dsh?.profile?.bundles).toEqual([...DEFAULT_PROFILE_BUNDLES])
  })

  it('treats audit --fix as mutating and supports help / help update without an initialized profile', async () => {
    const uninitializedHome = temp('omdsh-plugin-help-fresh-')
    const helpLines: string[] = []
    expect(await runPlugin(['help'], {
      environment: { OMDSH_HOME: uninitializedHome },
      write: line => { helpLines.push(line) },
      runPnpm: () => { throw new Error('should print PLUGIN_USAGE without invoking pnpm') },
    })).toBe(0)
    expect(helpLines.join('')).toContain('omdsh plugin add')
    expect(existsSync(resolveProfileDir(PROFILE_NAME, uninitializedHome))).toBe(false)

    const forwardedHelp: Array<{ args: readonly string[]; cwd: string }> = []
    const workspaceCwd = temp('omdsh-plugin-help-cwd-')
    expect(await runPlugin(['help', 'update'], {
      cwd: workspaceCwd,
      environment: { OMDSH_HOME: uninitializedHome },
      write: () => {},
      runPnpm: (args, dir) => {
        forwardedHelp.push({ args, cwd: dir })
        return { status: 0 }
      },
    })).toBe(0)
    expect(forwardedHelp).toEqual([{ args: ['help', 'update'], cwd: workspaceCwd }])
    expect(existsSync(resolveProfileDir(PROFILE_NAME, uninitializedHome))).toBe(false)

    // `audit --fix` runs peer checks and rolls back incompatible dependency changes instead of taking the read-only shortcut.
    const fixHome = temp('omdsh-plugin-audit-fix-')
    const dir = resolveProfileDir(PROFILE_NAME, fixHome)
    const beforeManifest = {
      name: 'dsh-profile-omdsh',
      dependencies: { '@scope/bundle': '^1.0.0' },
      dsh: { profile: { bundles: [...DEFAULT_PROFILE_BUNDLES, '@scope/bundle'] } },
    }
    writePackage(dir, beforeManifest)
    installFake(dir, '@scope/bundle', {
      name: '@scope/bundle',
      version: '1.0.0',
      dsh: { bundle: { patch: './cordis.patch.yml' } },
    })
    const calls: string[][] = []
    expect(await runPlugin(['audit', '--fix'], {
      environment: { OMDSH_HOME: fixHome },
      write: () => {},
      runPnpm: (args, cwd) => {
        calls.push([...args])
        if (args[0] === 'audit') {
          writePackage(cwd, { ...beforeManifest, dependencies: { '@scope/bundle': '^2.0.0' } })
          installFake(cwd, '@scope/bundle', {
            name: '@scope/bundle',
            version: '2.0.0',
            peerDependencies: { '@deepseek-ai/dsh-agent': '^0.0.1' },
            dsh: { bundle: { patch: './cordis.patch.yml' } },
          })
        }
        return { status: 0 }
      },
    })).toBe(1)
    expect(calls).toEqual([['audit', '--fix'], ['install']])
  })

  it('rolls back incompatible dependency changes even when a mutating pnpm command exits non-zero', async () => {
    const home = temp('omdsh-plugin-partial-nonzero-')
    const dir = resolveProfileDir(PROFILE_NAME, home)
    const beforeManifest = {
      name: 'dsh-profile-omdsh',
      dependencies: { '@scope/bundle': '^1.0.0' },
      dsh: { profile: { bundles: [...DEFAULT_PROFILE_BUNDLES, '@scope/bundle'] } },
    }
    writePackage(dir, beforeManifest)
    const beforeRaw = readFileSync(join(dir, 'package.json'), 'utf8')
    installFake(dir, '@scope/bundle', {
      name: '@scope/bundle',
      version: '1.0.0',
      dsh: { bundle: { patch: './cordis.patch.yml' } },
    })
    const calls: string[][] = []
    const lines: string[] = []
    expect(await runPlugin(['audit', '--fix=update'], {
      environment: { OMDSH_HOME: home },
      write: line => { lines.push(line) },
      runPnpm: (args, cwd) => {
        calls.push([...args])
        if (args[0] === 'audit') {
          writePackage(cwd, { ...beforeManifest, dependencies: { '@scope/bundle': '^2.0.0' } })
          installFake(cwd, '@scope/bundle', {
            name: '@scope/bundle',
            version: '2.0.0',
            peerDependencies: { '@deepseek-ai/dsh-agent': '^0.0.1' },
            dsh: { bundle: { patch: './cordis.patch.yml' } },
          })
          return { status: 1 }
        }
        installFake(cwd, '@scope/bundle', {
          name: '@scope/bundle',
          version: '1.0.0',
          dsh: { bundle: { patch: './cordis.patch.yml' } },
        })
        return { status: 0 }
      },
    })).toBe(1)
    expect(calls).toEqual([['audit', '--fix=update'], ['install']])
    expect(readFileSync(join(dir, 'package.json'), 'utf8')).toBe(beforeRaw)
    expect(lines.join('')).toContain('rolled back incompatible profile changes')
  })

  it('forwards --help flags and view/info/show registry queries without initializing an uninitialized profile', async () => {
    const uninitializedHome = temp('omdsh-plugin-uninit-routing-')
    const cwd = temp('omdsh-plugin-uninit-cwd-')
    const lines: string[] = []
    const calls: Array<{ args: readonly string[]; cwd: string }> = []
    for (const args of [
      ['update', '--help'],
      ['view', '--help'],
      ['view', '@scope/pkg'],
      ['info', '@scope/pkg'],
      ['show', '@scope/pkg'],
    ]) {
      expect(await runPlugin(args, {
        cwd,
        environment: { OMDSH_HOME: uninitializedHome },
        write: line => { lines.push(line) },
        runPnpm: (forwarded, targetDir) => {
          calls.push({ args: forwarded, cwd: targetDir })
          return { status: 0 }
        },
      })).toBe(0)
    }
    expect(calls).toEqual([
      { args: ['update', '--help'], cwd },
      { args: ['view', '--help'], cwd },
      { args: ['view', '@scope/pkg'], cwd },
      { args: ['info', '@scope/pkg'], cwd },
      { args: ['show', '@scope/pkg'], cwd },
    ])
    expect(lines.join('')).not.toContain('is not initialized')
    expect(existsSync(resolveProfileDir(PROFILE_NAME, uninitializedHome))).toBe(false)
  })

  it('reports rollback failure instead of success when lockfile-less reinstall leaves an incompatible version', async () => {
    const home = temp('omdsh-plugin-nolock-rollback-fail-')
    const dir = resolveProfileDir(PROFILE_NAME, home)
    const beforeManifest = {
      name: 'dsh-profile-omdsh',
      dependencies: { '@scope/bundle': '^1.0.0' },
      dsh: { profile: { bundles: [...DEFAULT_PROFILE_BUNDLES, '@scope/bundle'] } },
    }
    writePackage(dir, beforeManifest)
    installFake(dir, '@scope/bundle', {
      name: '@scope/bundle',
      version: '1.0.0',
      dsh: { bundle: { patch: './cordis.patch.yml' } },
    })

    const lines: string[] = []
    expect(await runPlugin(['update'], {
      environment: { OMDSH_HOME: home },
      write: line => { lines.push(line) },
      runPnpm: (_args, cwd) => {
        // Without a lockfile, both update and restored-manifest install resolve the incompatible 1.1.0 release.
        installFake(cwd, '@scope/bundle', {
          name: '@scope/bundle',
          version: '1.1.0',
          peerDependencies: { '@deepseek-ai/dsh-agent': '^0.0.1' },
          dsh: { bundle: { patch: './cordis.patch.yml' } },
        })
        return { status: 0 }
      },
    })).toBe(1)

    const output = lines.join('')
    expect(output).toContain('failed to roll back incompatible profile changes')
    expect(output).not.toContain('rolled back incompatible profile changes')
  })
})
