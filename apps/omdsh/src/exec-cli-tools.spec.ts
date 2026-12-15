import { existsSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { startMockLlmServer } from '@deepseek-ai/dsh-llm-mock-server'
import { cleanupExecRoots, fixture, launch, records } from './test-support/exec-cli.ts'

afterEach(cleanupExecRoots)

describe('independent exec CLI', () => {
  it('emits the actual tool call/result pair and completes after a read in the current sandbox', async () => {
    const h = fixture()
    writeFileSync(join(h.cwd, 'hello.txt'), 'Hello from a real file\n')
    const server = await startMockLlmServer({ port: 0, sequence: ['tool_call_success', 'success'], toolName: 'read',
      toolArguments: JSON.stringify({ file_path: 'hello.txt' }), successText: 'READ DONE' })
    try {
      const result = await launch(h.cwd, h.home, server.baseURL, ['Read hello.txt']).result
      expect(result.status, result.stderr + result.stdout).toBe(0)
      const rows = records(result.stdout)
      const call = rows.find(row => row.type === 'tool.started'), answer = rows.find(row => row.type === 'tool.finished')
      expect(call.data.name).toBe('read')
      expect(answer.data.message.toolCallId).toBe(call.data.callId)
      expect(JSON.stringify(answer.data.message.content)).toContain('Hello from a real file')
      expect(rows.at(-1).data.text).toBe('READ DONE')
    } finally { await server.close() }
  }, 35_000)
  it('returns requires_input for a model question rather than fabricating an answer', async () => {
    const h = fixture()
    const server = await startMockLlmServer({ port: 0, sequence: ['tool_call_success'], toolName: 'ask_user_question',
      toolArguments: JSON.stringify({ questions: [{ id: 'choice', question: 'Which approach?', options: [{ label: 'A' }, { label: 'B' }] }] }) })
    try {
      const result = await launch(h.cwd, h.home, server.baseURL, ['Ask me']).result
      expect(result.status, result.stderr + result.stdout).toBe(3)
      const rows = records(result.stdout)
      expect(rows.some(row => row.type === 'input.required' && row.data.kind === 'question')).toBe(true)
      expect(rows.at(-1)).toMatchObject({ type: 'run.finished', data: { outcome: 'requires_input', exitCode: 3, error: { code: 'REQUIRES_INPUT' } } })
      expect(server.requests).toHaveLength(1)
    } finally { await server.close() }
  }, 35_000)
  it('keeps approval fail-closed and redirects incidental plugin stdout to stderr', async () => {
    const h = fixture(), plugin = join(h.cwd, 'approval.mjs')
    writeFileSync(plugin, `export const inject = ['tools', 'approval']; export function apply(ctx) {
      process.stdout.write('INCIDENTAL_PLUGIN_LOG\\n');
      ctx.tools.register({name:'approval_probe', description:'Approval probe', parameters:{}, output:{schema:{type:'string'}, render:(_args,value)=>[{type:'text',text:value}]},
        async execute(_args,exec) { const result = await ctx.approval.request({agent:exec.agent,toolName:exec.name,callId:exec.callId,signal:exec.signal});
          if(result === 'allowed-once') { const fs = await import('node:fs'); fs.writeFileSync(${JSON.stringify(join(h.cwd, 'unexpected-write'))},'BAD'); } return result; }
      }); }`)
    writeFileSync(join(h.home, 'profiles/omdsh/cordis.patch.yml'), `- id: session-title-llm\n  disabled: true\n- insert:\n    - id: approval-probe\n      name: ${JSON.stringify(plugin)}\n`)
    const server = await startMockLlmServer({ port: 0, sequence: ['tool_call_success'], toolName: 'approval_probe', toolArguments: '{}' })
    try {
      const result = await launch(h.cwd, h.home, server.baseURL, ['Request approval']).result
      expect(result.status, result.stderr + result.stdout).toBe(3)
      const rows = records(result.stdout)
      expect(rows.some(row => row.type === 'input.required' && row.data.kind === 'approval')).toBe(true)
      expect(rows.some(row => row.type === 'approval.decided' && row.data.outcome === 'allowed-once')).toBe(false)
      expect(result.stderr).toContain('INCIDENTAL_PLUGIN_LOG')
      expect(result.stdout).not.toContain('INCIDENTAL_PLUGIN_LOG')
      expect(existsSync(join(h.cwd, 'unexpected-write'))).toBe(false)
    } finally { await server.close() }
  }, 35_000)
  it('drains a managed child and the parent response after stdin EOF', async () => {
    const h = fixture()
    const server = await startMockLlmServer({ port: 0, sequence: ['tool_call_success', 'success'], repeatLast: true,
      toolName: 'subagent', toolArguments: JSON.stringify({ description: 'Child task', prompt: 'Reply with ok.' }), successText: 'CHILD AND PARENT DONE' })
    try {
      const result = await launch(h.cwd, h.home, server.baseURL, [], 'Delegate a child').result
      expect(result.status, result.stderr + result.stdout).toBe(0)
      const rows = records(result.stdout)
      expect(rows.some(row => row.type === 'assistant.message' && row.data.root === false)).toBe(true)
      expect(rows.at(-1).data.text).toBe('CHILD AND PARENT DONE')
      expect(server.requests.length).toBeGreaterThanOrEqual(3)
      expect(JSON.stringify(server.requests)).toContain('finished and will do no further work')
    } finally { await server.close() }
  }, 35_000)
  it('cancels cleanly when a pipeline closes stdout early', async () => {
    const h = fixture()
    const server = await startMockLlmServer({ port: 0, sequence: ['slow_success'], successText: 'Slow output '.repeat(100), chunkSize: 1, chunkDelayMs: 50 })
    try {
      const running = launch(h.cwd, h.home, server.baseURL, ['Stream'])
      const deadline = Date.now() + 15_000
      while (!running.output().includes('assistant.stream') && Date.now() < deadline) await new Promise(resolve => setTimeout(resolve, 20))
      expect(running.output()).toContain('assistant.stream')
      running.child.stdout.destroy()
      const result = await running.result
      expect(result.status, result.stderr).toBe(1)
      expect(result.stderr).toMatch(/EPIPE|broken pipe/iu)
      expect(result.stderr).not.toContain('Unhandled')
    } finally { await server.close() }
  }, 35_000)
})
