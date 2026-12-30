import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { createOarRuntimeService } from './oar-runtimes.ts'

const roots: string[] = []
afterEach(() => { for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true }) })

describe('OAR runtime service', () => {
  it('maps OAR probes, sign-in state, install plans, and install results', async () => {
    const root = mkdtempSync(join(tmpdir(), 'omdsh-oar-service-'))
    roots.push(root)
    const runtime = {
      installation: vi.fn(async () => ({ kind: 'available' as const, via: 'executable' as const, command: '/bin/codex', version: '1.0.0' })),
      authStatus: vi.fn(async () => ({ kind: 'logged_in' as const, account: { email: 'dev@example.com', method: 'chatgpt' }, source: 'codex' })),
      installLines: [{ line: 'v1', description: 'Codex 1' }],
      installPlan: vi.fn(async () => ({
        kind: 'plan' as const,
        steps: [{ command: ['sh', '-c', 'curl install'], display: 'curl install' }],
        source: 'https://example.invalid/docs',
        network: true as const,
        privileges: false as const,
      })),
      install: vi.fn(async () => ({
        kind: 'installed' as const,
        installation: { kind: 'available' as const, via: 'executable' as const, command: '/bin/codex', version: '2.0.0' },
        output: 'ok',
      })),
    }
    const service = createOarRuntimeService({
      registry: { get: (id: string) => id === 'codex' ? runtime : undefined } as never,
      environment: { OMDSH_HOME: root, HOME: root, USERPROFILE: root, PATH: '' },
    })
    expect(await service.inspect('codex')).toEqual({
      installation: { kind: 'available', via: 'executable', command: '/bin/codex', version: '1.0.0' },
      auth: { kind: 'logged_in', account: 'dev@example.com', method: 'chatgpt' },
      installLines: [{ line: 'v1', description: 'Codex 1' }],
    })
    expect(await service.plan('codex')).toEqual({ kind: 'plan', steps: ['curl install'], source: 'https://example.invalid/docs' })
    expect(await service.install('codex', { line: 'v1', timeoutMs: 1000 })).toEqual({ kind: 'installed', version: '2.0.0', output: 'ok' })
    expect(runtime.installPlan).toHaveBeenCalledWith({})
    expect(runtime.install).toHaveBeenCalledWith({ line: 'v1', timeoutMs: 1000 })
  })

  it('reports missing and unsupported runtimes without throwing', async () => {
    const root = mkdtempSync(join(tmpdir(), 'omdsh-oar-service-'))
    roots.push(root)
    const broken = {
      installation: vi.fn(async () => { throw new Error('probe failed') }),
      installPlan: vi.fn(async () => ({ kind: 'unsupported' as const, reason: 'requires_gui' as const, detail: 'Use the vendor editor.' })),
      install: vi.fn(async () => ({ kind: 'unsupported' as const, reason: 'requires_gui' as const, detail: 'Use the vendor editor.' })),
    }
    const missing = { installation: vi.fn(async () => ({ kind: 'not_found' as const })) }
    const service = createOarRuntimeService({
      registry: { get: (id: string) => id === 'broken' ? broken : id === 'missing' ? missing : undefined } as never,
      environment: { OMDSH_HOME: root, HOME: root, USERPROFILE: root, PATH: '' },
    })
    expect(await service.inspect('unknown')).toEqual({ installation: { kind: 'unsupported', reason: 'unknown OAR runtime: unknown' } })
    expect(await service.inspect('broken')).toEqual({ installation: { kind: 'unsupported', reason: 'probe failed' } })
    expect(await service.inspect('missing')).toEqual({ installation: { kind: 'not_found' } })
    expect(await service.plan('broken')).toEqual({ kind: 'unsupported', reason: 'requires_gui', detail: 'Use the vendor editor.' })
    expect(await service.plan('missing')).toEqual({ kind: 'unsupported', reason: 'bundled', detail: 'this runtime ships inside omdsh and needs no installer' })
    expect(await service.install('broken')).toEqual({ kind: 'unsupported', reason: 'requires_gui', detail: 'Use the vendor editor.' })
    expect(await service.install('missing')).toEqual({ kind: 'unsupported', reason: 'bundled', detail: 'this runtime ships inside omdsh and needs no installer' })
  })

  it('labels the generated Antigravity bridge as the agy CLI', async () => {
    const root = mkdtempSync(join(tmpdir(), 'omdsh-oar-service-'))
    roots.push(root)
    const environment: NodeJS.ProcessEnv = { OMDSH_HOME: root, HOME: root, USERPROFILE: root, PATH: '' }
    const launcher = join(root, 'omdsh', 'runtime', process.platform === 'win32' ? 'oar-antigravity-bridge.cmd' : 'oar-antigravity-bridge')
    environment.OAR_ANTIGRAVITY_BIN = launcher
    const runtime = {
      installation: vi.fn(async () => ({ kind: 'available' as const, via: 'executable' as const, command: launcher, version: '1.6.5' })),
    }
    const service = createOarRuntimeService({
      registry: { get: (id: string) => id === 'antigravity' ? runtime : undefined } as never,
      environment,
    })
    expect(await service.inspect('antigravity')).toEqual({
      installation: { kind: 'available', via: 'executable', command: 'agy', version: '1.6.5' },
    })
  })
})
