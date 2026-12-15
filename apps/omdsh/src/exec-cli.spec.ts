import { once } from 'node:events'
import { existsSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:http'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { startMockLlmServer } from '@deepseek-ai/dsh-llm-mock-server'
import { cleanupExecRoots, fixture, launch, records } from './test-support/exec-cli.ts'

afterEach(cleanupExecRoots)

describe('independent exec CLI', () => {
  it('streams versioned JSON and returns the formal answer, session identity and Harness totals', async () => {
    const h = fixture()
    const server = await startMockLlmServer({ port: 0, sequence: ['success'], successText: 'Hello 中文 🐳', chunkSize: 2, chunkDelayMs: 10 })
    try {
      const result = await launch(h.cwd, h.home, server.baseURL, ['Say hello']).result
      expect(result.status, result.stderr + result.stdout).toBe(0)
      const rows = records(result.stdout)
      expect(rows.map(row => row.sequence)).toEqual(rows.map((_, at) => at + 1))
      expect(rows.every(row => row.schemaVersion === 1)).toBe(true)
      expect(rows[0].type).toBe('run.started')
      expect(rows.some(row => row.type === 'assistant.stream')).toBe(true)
      expect(rows.filter(row => row.type === 'run.finished')).toHaveLength(1)
      expect(rows.at(-1)).toMatchObject({ type: 'run.finished', data: { outcome: 'completed', exitCode: 0, text: 'Hello 中文 🐳', sessionTotals: { stats: { turns: 1, steps: 1 } } } })
      expect(rows.at(-1).data.sessionId).toMatch(/^session-/u)
      expect(result.stdout).not.toContain('\x1b')
      expect(result.stdout).not.toMatch(/Into the Unknown|Worked for|Resume this session|╭/u)
    } finally { await server.close() }
  }, 35_000)
  it('uses stdin as one prompt and resumes without replaying the earlier answer', async () => {
    const h = fixture()
    const server = await startMockLlmServer({ port: 0, sequence: ['success', 'success'], successText: 'FIRST' })
    try {
      const first = await launch(h.cwd, h.home, server.baseURL, ['-'], 'First\nmultiline prompt').result
      expect(first.status, first.stderr).toBe(0)
      const sessionId = records(first.stdout).at(-1).data.sessionId
      const next = await launch(h.cwd, h.home, server.baseURL, ['--resume', sessionId, 'Continue']).result
      expect(next.status, next.stderr + next.stdout).toBe(0)
      const rows = records(next.stdout)
      expect(rows.filter(row => row.type === 'assistant.message')).toHaveLength(1)
      expect(rows.some(row => row.type === 'session.resumed' && row.data.sessionId === sessionId)).toBe(true)
      expect(rows.at(-1).data.sessionTotals.stats.turns).toBe(2)
    } finally { await server.close() }
  }, 35_000)
  it('reports a DeepSeek content refusal in the turn and final result', async () => {
    const h = fixture()
    const explanation = 'The provider refused this request.'
    const events = [
      { type: 'message_start', message: { usage: { input_tokens: 12, output_tokens: 0 } } },
      { type: 'message_delta', delta: { stop_reason: 'refusal', stop_details: { type: 'refusal', explanation } }, usage: { output_tokens: 5 } },
      { type: 'message_stop' },
    ]
    const server = createServer((request, response) => {
      request.resume()
      response.writeHead(200, { 'content-type': 'text/event-stream' })
      response.end(events.map(event => `event: ${event.type}\ndata: ${JSON.stringify(event)}\n\n`).join(''))
    })
    await once(server.listen(0, '127.0.0.1'), 'listening')
    try {
      const address = server.address()
      if (address === null || typeof address === 'string') throw new Error('Expected a TCP listener.')
      const result = await launch(h.cwd, h.home, `http://127.0.0.1:${address.port}`, ['Ping']).result
      expect(result.status, result.stderr + result.stdout).toBe(1)
      const rows = records(result.stdout)
      const error = { code: 'CONTENT_REFUSED', message: expect.stringContaining(explanation) }
      expect(rows.find(row => row.type === 'turn.finished')).toMatchObject({ data: { reason: { kind: 'error', error } } })
      expect(rows.at(-1)).toMatchObject({ type: 'run.finished', data: { outcome: 'failed', exitCode: 1, error } })
    } finally { await once(server.close(), 'close') }
  }, 35_000)
  it('returns a machine-readable invalid-input result before booting', async () => {
    const h = fixture()
    const result = await launch(h.cwd, h.home, 'http://127.0.0.1:9', []).result
    expect(result.status).toBe(2)
    expect(records(result.stdout).at(-1)).toMatchObject({ type: 'run.finished', data: { exitCode: 2, error: { code: 'INVALID_INPUT' } } })
    expect(existsSync(join(h.home, 'profiles/omdsh/package.json'))).toBe(false)
  })
  it.each(['agent-default-model', 'session-projection'])('fails explicitly when the %s provider is disabled', async id => {
    const h = fixture()
    writeFileSync(join(h.home, 'profiles/omdsh/cordis.patch.yml'), `- id: session-title-llm\n  disabled: true\n- id: ${id}\n  disabled: true\n`)
    const result = await launch(h.cwd, h.home, 'http://127.0.0.1:9', ['Run']).result
    expect(result.status, result.stderr + result.stdout).toBe(1)
    expect(records(result.stdout).at(-1)).toMatchObject({ type: 'run.finished', data: { outcome: 'failed', exitCode: 1 } })
  }, 35_000)
})
