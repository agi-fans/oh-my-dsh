import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { spawnSync } from 'node:child_process'
import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  antigravityAcpServerArguments,
  parseAntigravityBridgeInvocation,
  readAntigravityBridgeVersion,
} from './oar-antigravity-bridge.ts'
import {
  antigravityBridgeLauncherPath,
  configureAntigravityBridge,
  findAntigravityCli,
  isAntigravityBridgeCommand,
  renderAntigravityBridgeLauncher,
} from './oar-antigravity.ts'

const roots: string[] = []
function tempRoot(): string {
  const root = mkdtempSync(join(tmpdir(), 'omdsh-antigravity-'))
  roots.push(root)
  return root
}
function executable(dir: string, name: string, body: string): string {
  mkdirSync(dir, { recursive: true })
  const path = join(dir, name)
  writeFileSync(path, body)
  chmodSync(path, 0o755)
  return path
}
const AGY = process.platform === 'win32' ? 'agy.exe' : 'agy'
const LEGACY = process.platform === 'win32' ? 'agy_acp_server.exe' : 'agy_acp_server.par'

afterEach(() => { for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true }) })

describe('Antigravity ACP bridge', () => {
  it('parses the embedded CLI path and adapts OAR arguments', () => {
    expect(parseAntigravityBridgeInvocation(['--agy', '/opt/agy', '--version'])).toEqual({ agy: '/opt/agy', args: ['--version'] })
    expect(parseAntigravityBridgeInvocation(['--uid=', '--foo'])).toEqual({ agy: 'agy', args: ['--uid=', '--foo'] })
    expect(antigravityAcpServerArguments(['--uid=', '--dangerously-skip-permissions'])).toEqual(['acp', '--process-per-session', '--dangerously-skip-permissions'])
  })

  it('answers the version probe in the legacy build-label format', () => {
    const writes: string[] = []
    const spy = vi.spyOn(process.stdout, 'write').mockImplementation(((chunk: string | Uint8Array) => {
      writes.push(String(chunk))
      return true
    }) as never)
    try {
      const code = readAntigravityBridgeVersion({ agy: process.execPath, args: [] })
      expect(code).toBe(0)
      expect(writes.join('')).toMatch(/^Build label: v\d+/u)
    } finally { spy.mockRestore() }
  })

  it('renders platform launchers that pass the CLI and bridge arguments', () => {
    const posix = renderAntigravityBridgeLauncher({
      platform: 'darwin', nodePath: '/usr/local/bin/node', bridgeScript: '/pkg/lib/bridge.js', agy: "/Users/me/O'Brien/agy",
    })
    expect(posix).toContain('#!/bin/sh')
    expect(posix).toContain("'/usr/local/bin/node' '/pkg/lib/bridge.js' --agy '/Users/me/O'\\''Brien/agy' \"$@\"")
    const windows = renderAntigravityBridgeLauncher({
      platform: 'win32', nodePath: 'C:\\Program Files\\node.exe', bridgeScript: 'C:\\omdsh\\bridge.js', agy: 'C:\\Users\\me\\agy.exe',
    })
    expect(windows).toContain('@echo off')
    expect(windows).toContain('"C:\\Program Files\\node.exe" "C:\\omdsh\\bridge.js" --agy "C:\\Users\\me\\agy.exe" %*')
  })

  it('configures OAR for the agy CLI, preferring explicit overrides and the legacy server', () => {
    const root = tempRoot()
    const bin = join(root, 'bin')
    const home = join(root, 'home')
    const agy = executable(bin, AGY, '#!/bin/sh\n')
    const environment: NodeJS.ProcessEnv = { OMDSH_HOME: home, PATH: bin }
    const setup = configureAntigravityBridge(environment, { home, nodePath: process.execPath, bridgeScript: '/pkg/bridge.js' })
    expect(setup).toMatchObject({ kind: 'configured', agy })
    const launcher = antigravityBridgeLauncherPath(environment)
    expect(environment.OAR_ANTIGRAVITY_BIN).toBe(launcher)
    expect(existsSync(launcher)).toBe(true)
    const content = readFileSync(launcher, 'utf8')
    expect(content).toContain('/pkg/bridge.js')
    expect(content).toContain(agy)
    expect(isAntigravityBridgeCommand(launcher, environment)).toBe(true)

    const pinned: NodeJS.ProcessEnv = { OMDSH_HOME: home, PATH: bin, OAR_ANTIGRAVITY_BIN: '/custom/agy' }
    expect(configureAntigravityBridge(pinned, { home })).toEqual({ kind: 'already-configured', command: '/custom/agy' })
    expect(pinned.OAR_ANTIGRAVITY_BIN).toBe('/custom/agy')

    const legacyBin = join(root, 'legacy')
    const legacy = executable(legacyBin, LEGACY, 'old server')
    const legacyEnv: NodeJS.ProcessEnv = { OMDSH_HOME: home, PATH: legacyBin }
    expect(configureAntigravityBridge(legacyEnv, { home })).toEqual({ kind: 'legacy-available', command: legacy })
    expect(legacyEnv.OAR_ANTIGRAVITY_BIN).toBeUndefined()

    const missingEnv: NodeJS.ProcessEnv = { OMDSH_HOME: home, PATH: join(root, 'empty') }
    expect(configureAntigravityBridge(missingEnv, { home })).toEqual({ kind: 'agy-missing' })
    expect(missingEnv.OAR_ANTIGRAVITY_BIN).toBeUndefined()
  })

  it('finds the per-user Antigravity CLI fallback without PATH entries', () => {
    const root = tempRoot()
    const home = join(root, 'home')
    const fallback = executable(join(home, '.local', 'bin'), AGY, '#!/bin/sh\n')
    expect(findAntigravityCli({ PATH: '' }, process.platform, { home })).toBe(fallback)
  })

  it('runs the generated POSIX launcher against the real bridge version path', () => {
    if (process.platform === 'win32') return
    const root = tempRoot()
    const bin = join(root, 'bin')
    const home = join(root, 'home')
    executable(bin, AGY, '#!/bin/sh\n')
    const environment: NodeJS.ProcessEnv = { OMDSH_HOME: home, PATH: bin }
    executable(bin, AGY, '#!/bin/sh\nif [ "$1" = "--version" ]; then echo 9.9.9; fi\n')
    const setup = configureAntigravityBridge(environment, { home, nodePath: process.execPath })
    expect(setup.kind).toBe('configured')
    const result = spawnSync(antigravityBridgeLauncherPath(environment), ['--version'], { encoding: 'utf8' })
    expect(result.status).toBe(0)
    expect(result.stdout).toBe('Build label: 9.9.9\n')
  })
})
