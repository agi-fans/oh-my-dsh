import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { startMockLlmServer } from '@deepseek-ai/dsh-llm-mock-server'
import { cleanupExecRoots, fixture, launch, records } from './test-support/exec-cli.ts'

afterEach(cleanupExecRoots)

describe('independent exec CLI', () => {
  it.runIf(process.platform !== 'win32').each(['SIGINT', 'SIGTERM'] as const)('emits one cancelled result and the conventional %s exit code', async signal => {
    const h = fixture()
    const server = await startMockLlmServer({ port: 0, sequence: ['slow_success'], successText: 'A very long response '.repeat(100), chunkSize: 1, chunkDelayMs: 100 })
    try {
      const running = launch(h.cwd, h.home, server.baseURL, ['Long response'])
      const deadline = Date.now() + 15_000
      while (!running.output().includes('assistant.stream') && Date.now() < deadline) await new Promise(resolve => setTimeout(resolve, 20))
      expect(running.output()).toContain('assistant.stream')
      running.child.kill(signal)
      const result = await running.result
      const exitCode = signal === 'SIGINT' ? 130 : 143
      expect(result.status, result.stderr + result.stdout).toBe(exitCode)
      const rows = records(result.stdout)
      expect(rows.filter(row => row.type === 'run.finished')).toHaveLength(1)
      expect(rows.at(-1)).toMatchObject({ type: 'run.finished', data: { outcome: 'cancelled', exitCode } })
    } finally { await server.close() }
  }, 35_000)
  it.runIf(process.platform !== 'win32')('exits within the bounded deadline when SIGTERM arrives while a plugin stalls boot', async () => {
    const h = fixture()
    const plugin = join(h.cwd, 'stalled-boot-plugin.mjs')
    writeFileSync(plugin, 'export function apply() { process.stderr.write("BOOT_STALLED\\n"); return new Promise(() => {}) }')
    writeFileSync(join(h.home, 'profiles/omdsh/cordis.patch.yml'), `- id: session-title-llm\n  disabled: true\n- insert:\n    - id: stalled-boot\n      name: ${JSON.stringify(plugin)}\n`)
    const running = launch(h.cwd, h.home, 'http://127.0.0.1:9', ['Run'])
    const deadline = Date.now() + 15_000
    while (!running.stderr().includes('BOOT_STALLED') && Date.now() < deadline) await new Promise(resolve => setTimeout(resolve, 20))
    expect(running.stderr()).toContain('BOOT_STALLED')
    running.child.kill('SIGTERM')
    const result = await running.result
    expect(result.status, result.stderr + result.stdout).toBe(143)
    expect(records(result.stdout).at(-1)).toMatchObject({ type: 'run.finished', data: { outcome: 'cancelled', exitCode: 143 } })
  }, 35_000)
  it.runIf(process.platform !== 'win32')('still force-exits with the signal code after a stalled disposer when stdout EPIPE happens at shutdown', async () => {
    const h = fixture()
    const plugin = join(h.cwd, 'stalled-dispose-epipe-plugin.mjs')
    writeFileSync(plugin, `export function apply(ctx) {
      ctx.effect(() => () => {
        setInterval(() => {}, 1000)
        return new Promise(() => {})
      })
      process.stderr.write('DISPOSER_ARMED\\n')
    }`)
    writeFileSync(join(h.home, 'profiles/omdsh/cordis.patch.yml'), `- id: session-title-llm\n  disabled: true\n- insert:\n    - id: stalled-dispose\n      name: ${JSON.stringify(plugin)}\n`)
    const server = await startMockLlmServer({ port: 0, sequence: ['slow_success'], successText: 'Stream '.repeat(80), chunkSize: 1, chunkDelayMs: 50 })
    try {
      const running = launch(h.cwd, h.home, server.baseURL, ['Slow'])
      const deadline = Date.now() + 15_000
      while (!(running.stderr().includes('DISPOSER_ARMED') && running.output().includes('assistant.stream')) && Date.now() < deadline) {
        await new Promise(resolve => setTimeout(resolve, 20))
      }
      expect(running.stderr()).toContain('DISPOSER_ARMED')
      expect(running.output()).toContain('assistant.stream')
      running.child.kill('SIGTERM')
      running.child.stdout.destroy()
      const result = await running.result
      expect(result.status, result.stderr + result.stdout).toBe(143)
      expect(result.stderr).toMatch(/EPIPE|broken pipe/iu)
    } finally { await server.close() }
  }, 35_000)
})
