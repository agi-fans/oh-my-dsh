import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { spawnSync } from 'node:child_process'
import { createRequire } from 'node:module'
import { pathToFileURL } from 'node:url'
import { afterEach, describe, expect, it } from 'vitest'
import { executableAvailable, formatDoctorReport, runDoctor, type DoctorOptions } from './doctor.ts'
import { INSTALL_ANCHOR, PRODUCT_BUNDLE } from './profile.ts'

const roots: string[] = []
function fixture(): { cwd: string; home: string; options: DoctorOptions } {
  const root = mkdtempSync(join(tmpdir(), 'omdsh-doctor-'))
  roots.push(root)
  const cwd = join(root, 'workspace'), home = join(root, 'home')
  mkdirSync(cwd); mkdirSync(home)
  return { cwd, home, options: { version: '0.20.0', cwd, environment: { OMDSH_HOME: home, PATH: process.env.PATH }, tty: false } }
}

function snapshot(dir: string): Record<string, string> {
  const result: Record<string, string> = {}
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const path = join(dir, entry.name)
    if (entry.isDirectory()) Object.assign(result, snapshot(path))
    else if (entry.isFile()) result[path] = `${statSync(path).mode}:${readFileSync(path).toString('base64')}`
  }
  return result
}

afterEach(() => { for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true }) })

describe('doctor', () => {
  it('inspects shipped defaults without initializing a missing Profile or contacting services', async () => {
    const { home, options } = fixture()
    const report = await runDoctor(options)
    expect(report.schemaVersion).toBe(1)
    expect(report.checks.find(check => check.id === 'profile')?.status).toBe('not-configured')
    expect(report.checks.find(check => check.id === 'bundle:0')?.status).toBe('ok')
    expect(report.checks.find(check => check.id === 'bundle:1')?.status).toBe('ok')
    expect(report.checks.find(check => check.id === 'bundle:2')?.status).toBe('ok')
    expect(report.checks.filter(check => check.id.startsWith('plugin:')).length).toBeGreaterThan(20)
    expect(report.checks.filter(check => check.status === 'failed')).toEqual([])
    expect(report.checks.find(check => check.id === 'model-auth')?.status).toBe('not-checked')
    expect(report.checks.find(check => check.id === 'terminal-capabilities')?.status).toBe('not-checked')
    expect(existsSync(join(home, 'profiles'))).toBe(false)
  })

  it('continues independent checks after malformed layers and never prints their payloads', async () => {
    const { cwd, home, options } = fixture()
    const secret = 'private-key-should-never-appear'
    mkdirSync(join(cwd, '.dsh'))
    writeFileSync(join(cwd, '.dsh', 'mcp.json'), `{${secret}`)
    writeFileSync(join(home, 'lsp.json'), `{${secret}`)
    const dir = join(home, 'profiles', 'omdsh'); mkdirSync(dir, { recursive: true })
    writeFileSync(join(dir, 'package.json'), `{${secret}`)
    writeFileSync(join(home, 'cordis.patch.yml'), `- insert: [${secret}`)
    writeFileSync(join(home, '.credentials.yaml'), `version: 1\nrefs:\n  DEEPSEEK_API_KEY: ${secret}\n`, { mode: 0o600 })
    options.environment!.DEEPSEEK_API_KEY = secret
    const before = snapshot(home)
    const report = await runDoctor(options)
    expect(report.checks.find(check => check.id === 'mcp-config')?.status).toBe('failed')
    expect(report.checks.find(check => check.id === 'lsp-config')?.status).toBe('failed')
    expect(report.checks.find(check => check.id === 'home-patch')?.status).toBe('failed')
    expect(report.checks.find(check => check.id === 'profile')?.status).toBe('failed')
    expect(report.checks.find(check => check.id === 'composition-coverage')?.status).toBe('not-checked')
    expect(report.checks.find(check => check.id === 'deepseek-env')?.status).toBe('ok')
    expect(JSON.stringify(report) + formatDoctorReport(report)).not.toContain(secret)
    expect(snapshot(home)).toEqual(before)
  })

  it('resolves Profile plugins without executing their JavaScript or rewriting retired bundle selections', async () => {
    const { home, options } = fixture()
    const dir = join(home, 'profiles', 'omdsh'), plugin = join(dir, 'node_modules', 'doctor-fixture')
    mkdirSync(plugin, { recursive: true })
    writeFileSync(join(plugin, 'package.json'), JSON.stringify({ name: 'doctor-fixture', version: '1.0.0', type: 'module', exports: './index.js' }))
    writeFileSync(join(plugin, 'index.js'), 'throw new Error("Doctor must never import a configured plugin")')
    writeFileSync(join(dir, 'package.json'), JSON.stringify({ dependencies: { 'doctor-fixture': '1.0.0' }, dsh: { profile: { bundles: [PRODUCT_BUNDLE, '@deepseek-ai/dsh-bundle-reasoning-translate'] } } }))
    writeFileSync(join(dir, 'cordis.patch.yml'), '- insert:\n  - id: doctor-fixture\n    name: doctor-fixture\n')
    const before = snapshot(home)
    const report = await runDoctor(options)
    expect(report.checks.find(check => check.summary.startsWith('doctor-fixture:'))?.status).toBe('ok')
    expect(report.checks.find(check => check.id === 'bundle:1')?.status).toBe('failed')
    expect(snapshot(home)).toEqual(before)
  })

  it('distinguishes missing commands from valid server configuration and unchecked connections', async () => {
    const { home, options } = fixture()
    writeFileSync(join(home, 'mcp.json'), JSON.stringify({ mcpServers: {
      local: { command: 'definitely-missing-omdsh-doctor-server', env: { SECRET: 'hidden' } },
      remote: { url: 'https://localhost.invalid/?token=hidden' },
    } }))
    writeFileSync(join(home, 'lsp.json'), JSON.stringify({ servers: { ts: { command: 'definitely-missing-omdsh-doctor-lsp', extensionToLanguage: { '.ts': 'typescript' } } } }))
    const report = await runDoctor(options)
    expect(report.checks.find(check => check.id === 'mcp-config')?.status).toBe('ok')
    expect(report.checks.find(check => check.id === 'lsp-config')?.status).toBe('ok')
    expect(report.checks.filter(check => /^(mcp|lsp):.*:executable$/u.test(check.id)).map(check => check.status).sort()).toEqual(['failed', 'failed', 'not-checked'])
    expect(report.checks.filter(check => check.id.endsWith(':connection')).every(check => check.status === 'not-checked')).toBe(true)
    expect(JSON.stringify(report)).not.toContain('hidden')
  })

  it('does not inspect disabled credential stores or treat dynamic server environments as executable lookup failures', async () => {
    const { home, options } = fixture()
    const dir = join(home, 'profiles', 'omdsh'); mkdirSync(dir, { recursive: true })
    writeFileSync(join(dir, 'package.json'), JSON.stringify({ dsh: { profile: { bundles: [PRODUCT_BUNDLE] } } }))
    writeFileSync(join(dir, 'cordis.patch.yml'), '- id: credentials\n  disabled: true\n- insert:\n  - id: dynamic-mcp\n    name: "@deepseek-ai/dsh-mcp-client"\n    config:\n      command: node\n      env:\n        PATH: !!js process.env.PATH\n')
    writeFileSync(join(home, '.credentials.yaml'), 'invalid and must not be read')
    const report = await runDoctor(options)
    expect(report.checks.find(check => check.id === 'credentials')?.status).toBe('not-configured')
    expect(report.checks.filter(check => check.id.endsWith(':executable')).map(check => check.status)).toEqual(['not-checked'])
    expect(report.checks.filter(check => check.status === 'failed')).toEqual([])
  })

  it('classifies invalid credentials documents and unsafe POSIX permissions with exact file path and remedy', async () => {
    const { home, options } = fixture()
    const store = join(home, '.credentials.yaml')
    writeFileSync(store, 'version: 99\nrefs: {}\n', { mode: 0o600 })
    const invalidVersion = await runDoctor(options)
    expect(invalidVersion.checks.find(check => check.id === 'default-credentials')).toMatchObject({
      status: 'failed',
      summary: expect.stringContaining('unsupported document version'),
      remedy: expect.stringContaining(store),
    })
    expect(invalidVersion.checks.find(check => check.id === 'default-credentials')?.summary).toContain(store)

    writeFileSync(store, 'version: 1\nrefs: [broken\n', { mode: 0o600 })
    const syntax = await runDoctor(options)
    expect(syntax.checks.find(check => check.id === 'default-credentials')).toMatchObject({
      status: 'failed',
      summary: expect.stringContaining('invalid YAML syntax'),
    })

    if (process.platform !== 'win32') {
      writeFileSync(store, 'version: 1\nrefs: {}\n')
      chmodSync(store, 0o644)
      const perms = await runDoctor(options)
      expect(perms.checks.find(check => check.id === 'default-credentials')).toMatchObject({
        status: 'failed',
        summary: expect.stringContaining('unsafe permissions'),
        remedy: expect.stringContaining('chmod 600'),
      })
    }
  })

  it.each([
    '22.19.0',
    '24.18.0',
    '24.22.2',
    '24.22.3-rc.1',
    '24.23.0-alpha.1',
    '25.0.0',
    '26.13.0',
    '26.13.1-beta.1',
    '27.0.0-nightly.1',
    '24.22.3.4',
    '24.22',
    '24.022.3',
    '24.22.3+',
    'not-a-version',
  ])('rejects unsupported or invalid Node %s', async nodeVersion => {
    const { options } = fixture()
    expect((await runDoctor({ ...options, nodeVersion })).checks.find(check => check.id === 'node')?.status).toBe('failed')
  })

  it.each([
    '24.22.3',
    'v24.22.3',
    '24.22.3+custom',
    'v24.22.3+build.1',
    '24.23.0',
    '26.13.1',
    'v26.13.1+pkg.1',
    '27.0.0',
  ])('accepts supported Node %s', async nodeVersion => {
    const { options } = fixture()
    expect((await runDoctor({ ...options, nodeVersion })).checks.find(check => check.id === 'node')?.status).toBe('ok')
  })

  it('diagnoses legacy imageMaxBytes, oversized imageTargetBytes, and dynamic !!js expressions without modifying files', async () => {
    const { home, options } = fixture()
    const dir = join(home, 'profiles', 'omdsh')
    mkdirSync(dir, { recursive: true })
    writeFileSync(join(dir, 'package.json'), JSON.stringify({ dsh: { profile: { bundles: [PRODUCT_BUNDLE] } } }))
    const patchPath = join(dir, 'cordis.patch.yml')
    writeFileSync(patchPath, [
      '- id: llm-deepseek',
      '  config:',
      '    models:',
      '      - id: deepseek-vl',
      '        inputModalities: [text, image]',
      '        imageMaxBytes: 40000000',
      '',
    ].join('\n'))
    const before = snapshot(home)
    const report = await runDoctor(options)
    const check = report.checks.find(item => item.id === 'deepseek-image-limit')
    expect(check?.status).toBe('failed')
    expect(check?.summary).toContain('32 MiB')
    expect(check?.summary).toContain('imageMaxBytes')
    expect(snapshot(home)).toEqual(before)

    // Oversize imageTargetBytes directly in config is also caught.
    writeFileSync(patchPath, [
      '- id: llm-deepseek',
      '  config:',
      '    models:',
      '      - id: deepseek-vl',
      '        inputModalities: [text, image]',
      '        imageTargetBytes: 40000000',
      '',
    ].join('\n'))
    const targetReport = await runDoctor(options)
    const targetCheck = targetReport.checks.find(item => item.id === 'deepseek-image-limit')
    expect(targetCheck?.status).toBe('failed')
    expect(targetCheck?.summary).toContain('imageTargetBytes')
    expect(targetCheck?.summary).toContain('32 MiB')

    // A higher home patch overriding the bad lower layer clears the effective failure.
    writeFileSync(join(home, 'cordis.patch.yml'), [
      '- id: llm-deepseek',
      '  config:',
      '    models:',
      '      - id: deepseek-vl',
      '        inputModalities: [text, image]',
      '        imageTargetBytes: 512000',
      '',
    ].join('\n'))
    expect((await runDoctor(options)).checks.find(item => item.id === 'deepseek-image-limit')).toBeUndefined()

    // Dynamic !!js referencing legacy imageMaxBytes surfaces a manual-migration diagnostic.
    rmSync(join(home, 'cordis.patch.yml'))
    writeFileSync(patchPath, [
      '- id: llm-deepseek',
      '  config: !!js "({ models: [{ id: \'deepseek-vl\', inputModalities: [\'text\', \'image\'], imageMaxBytes: 512000 }] })"',
      '',
    ].join('\n'))
    const dynamicCheck = (await runDoctor(options)).checks.find(item => item.id === 'deepseek-image-limit')
    expect(dynamicCheck?.status).toBe('not-checked')
    expect(dynamicCheck?.summary).toContain('!!js')

    // Field-level dynamic !!js on imageTargetBytes or imageMaxBytes also surfaces not-checked.
    writeFileSync(patchPath, [
      '- id: llm-deepseek',
      '  config:',
      '    models:',
      '      - id: deepseek-vl',
      '        inputModalities: [text, image]',
      '        imageTargetBytes: !!js "40000000"',
      '',
    ].join('\n'))
    const fieldTargetCheck = (await runDoctor(options)).checks.find(item => item.id === 'deepseek-image-limit')
    expect(fieldTargetCheck?.status).toBe('not-checked')
    expect(fieldTargetCheck?.summary).toContain('!!js')
  })

  it('reports unsupported terminal capabilities without emitting control sequences', async () => {
    const { options } = fixture()
    const output = formatDoctorReport(await runDoctor({ ...options, tty: true }))
    expect(output).toContain('[ok] terminal:')
    expect(output).toContain('[not-checked] terminal-capabilities:')
    expect(output).not.toContain('\x1b')
  })

  it('uses Windows PATHEXT lookup without invoking an executable', () => {
    const { cwd } = fixture()
    writeFileSync(join(cwd, 'fixture.exe'), 'not an executable')
    expect(executableAvailable('fixture', cwd, { PATH: cwd, PATHEXT: '.EXE' }, 'win32')).toBe(true)
    expect(executableAvailable('missing', cwd, { PATH: cwd }, 'win32')).toBe(false)
  })

  it.runIf(process.platform !== 'win32')('rejects executable files without POSIX execute permission', () => {
    const { cwd } = fixture()
    const file = join(cwd, 'fixture')
    writeFileSync(file, '#!/bin/sh\nexit 0', { mode: 0o600 })
    expect(executableAvailable('fixture', cwd, { PATH: cwd }, process.platform)).toBe(false)
    chmodSync(file, 0o700)
    expect(executableAvailable('fixture', cwd, { PATH: cwd }, process.platform)).toBe(true)
  })

  it('runs the real CLI with clean JSON, diagnostic exit codes and no Profile writes', () => {
    const { cwd, home } = fixture()
    const env = { ...process.env, OMDSH_HOME: home, DSH_HOME: home }
    const script = join(INSTALL_ANCHOR, '..', 'src', 'bin.ts')
    const loader = pathToFileURL(createRequire(import.meta.url).resolve('tsx/esm')).href
    const result = spawnSync(process.execPath, ['--import', loader, script, 'doctor', '--json'], { cwd, env, encoding: 'utf8', timeout: 15_000 })
    expect(result.error).toBeUndefined()
    expect(result.status, result.stderr + JSON.stringify(JSON.parse(result.stdout).checks.filter((check: { status: string }) => check.status === 'failed'))).toBe(0)
    const report = JSON.parse(result.stdout)
    expect(report.schemaVersion).toBe(1)
    expect(result.stdout).not.toContain('\x1b')
    expect(existsSync(join(home, 'profiles'))).toBe(false)
    mkdirSync(join(cwd, '.dsh'))
    writeFileSync(join(cwd, '.dsh', 'mcp.json'), '{not json')
    const failed = spawnSync(process.execPath, ['--import', loader, script, 'doctor', '--json'], { cwd, env, encoding: 'utf8', timeout: 15_000 })
    expect(failed.status, failed.stderr).toBe(1)
    expect(JSON.parse(failed.stdout).checks.find((check: { id: string }) => check.id === 'mcp-config').status).toBe('failed')
  })

  it('honors injected options.environment for terminal-images detection', async () => {
    const { cwd, home } = fixture()
    const base = { version: '0.1.0', cwd, nodeVersion: 'v24.22.3', platform: process.platform, tty: true }
    const enabled = await runDoctor({ ...base, environment: { ...process.env, OMDSH_HOME: home, OMDSH_IMAGE_PROTOCOL: 'kitty' } })
    expect(enabled.checks.find(check => check.id === 'terminal-images')).toMatchObject({ status: 'ok', summary: expect.stringContaining('kitty') })
    const disabled = await runDoctor({ ...base, environment: { PATH: process.env.PATH, OMDSH_HOME: home, OMDSH_IMAGE_PROTOCOL: 'none' } })
    expect(disabled.checks.find(check => check.id === 'terminal-images')?.status).toBe('not-configured')
  })

  it('loads $OMDSH_HOME/.env before resolving home paths and honors project .env OMDSH_HOME in the CLI', () => {
    const { cwd, home } = fixture()
    const unrelatedDsh = mkdtempSync(join(tmpdir(), 'omdsh-doctor-dsh-'))
    roots.push(unrelatedDsh)
    const script = join(INSTALL_ANCHOR, '..', 'src', 'bin.ts')
    const loader = pathToFileURL(createRequire(import.meta.url).resolve('tsx/esm')).href

    // Explicit OMDSH_HOME must read $OMDSH_HOME/.env and ignore an unrelated broken DSH_HOME/.env.
    writeFileSync(join(home, '.env'), 'DEEPSEEK_API_KEY=from-omdsh-env\n')
    writeFileSync(join(unrelatedDsh, '.env'), 'PATH=/must/not/load\n')
    const baseEnv: NodeJS.ProcessEnv = { ...process.env, OMDSH_HOME: home, DSH_HOME: unrelatedDsh }
    delete baseEnv.DEEPSEEK_API_KEY
    const withOmdshHome = spawnSync(process.execPath, ['--import', loader, script, 'doctor', '--json'], { cwd, env: baseEnv, encoding: 'utf8', timeout: 15_000 })
    expect(withOmdshHome.status, withOmdshHome.stderr + withOmdshHome.stdout).toBe(0)
    const omdshReport = JSON.parse(withOmdshHome.stdout)
    expect(omdshReport.checks.find((check: { id: string }) => check.id === 'environment')?.status).toBe('ok')
    expect(omdshReport.checks.find((check: { id: string }) => check.id === 'deepseek-env')?.status).toBe('ok')
    expect(existsSync(join(home, 'profiles'))).toBe(false)

    // Project .env setting OMDSH_HOME must guide doctor's home lookup without mutating disk.
    const cleanDsh = mkdtempSync(join(tmpdir(), 'omdsh-doctor-clean-dsh-'))
    roots.push(cleanDsh)
    writeFileSync(join(home, 'cordis.patch.yml'), '- invalid: [broken\n')
    writeFileSync(join(cwd, '.env'), `OMDSH_HOME=${home}\n`)
    const projectEnv: NodeJS.ProcessEnv = { ...process.env, DSH_HOME: cleanDsh }
    delete projectEnv.OMDSH_HOME
    const withProjectEnv = spawnSync(process.execPath, ['--import', loader, script, 'doctor', '--json'], { cwd, env: projectEnv, encoding: 'utf8', timeout: 15_000 })
    expect(withProjectEnv.status, withProjectEnv.stderr).toBe(1)
    const projectReport = JSON.parse(withProjectEnv.stdout)
    expect(projectReport.checks.find((check: { id: string }) => check.id === 'home-patch')?.status).toBe('failed')
    expect(existsSync(join(home, 'profiles'))).toBe(false)
  })

  it('reports OAR runtime and Antigravity CLI readiness without writing or running probes', async () => {
    const { home, options } = fixture()
    const userHome = mkdtempSync(join(tmpdir(), 'omdsh-doctor-user-'))
    roots.push(userHome)
    options.environment = { OMDSH_HOME: home, HOME: userHome, USERPROFILE: userHome, PATH: '' }
    const profile = join(home, 'profiles', 'omdsh')
    mkdirSync(profile, { recursive: true })
    writeFileSync(join(profile, 'package.json'), JSON.stringify({ dsh: { profile: { bundles: [PRODUCT_BUNDLE] } } }))
    writeFileSync(join(profile, 'cordis.patch.yml'), [
      '- id: subagent-oar-codex',
      '  disabled: true',
      '- id: subagent-oar-claude',
      '  disabled: true',
      '- id: subagent-oar-antigravity',
      '  disabled: false',
      '',
    ].join('\n'))
    const before = snapshot(home)
    const missing = await runDoctor(options)
    const missingCheck = missing.checks.find(check => check.id === 'oar-runtime:antigravity')
    expect(missingCheck?.status).toBe('not-configured')
    expect(missingCheck?.summary).toContain('neither agy')
    expect(missingCheck?.remedy).toContain('Antigravity CLI')
    const output = formatDoctorReport(missing)
    expect(output).toContain('[not-configured] oar-runtime:antigravity:')
    expect(output).toContain('Fix: Install the Antigravity CLI')
    expect(snapshot(home)).toEqual(before)

    const cliDir = join(userHome, '.local', 'bin')
    mkdirSync(cliDir, { recursive: true })
    const agy = join(cliDir, process.platform === 'win32' ? 'agy.exe' : 'agy')
    writeFileSync(agy, '#!/bin/sh\nexit 0\n')
    chmodSync(agy, 0o755)
    const ready = await runDoctor(options)
    expect(ready.checks.find(check => check.id === 'oar-runtime:antigravity')).toMatchObject({
      status: 'ok',
      summary: expect.stringContaining('bridge'),
    })
  })
})
