import { describe, expect, it } from 'vitest'
import { bootTuiTurn, requestToolNames } from './test-support/tui-boot.ts'
import { temp, findToolResult } from './test-support/presentation-mode.ts'

describe('preset tool presentation on the wire', () => {
  it('sends the PTC SDK form, hides native workflow tools, and retains in-memory REPL state across run_code calls', async () => {
    const turn = await bootTuiTurn({
      preset: 'code',
      home: temp('omdsh-ptc-state-'),
      toolCalls: [
        { name: 'run_code', arguments: JSON.stringify({ description: 'Initialize REPL state', code: "const ptcState = 'retained-across-calls'; inspect('step1')" }) },
        { name: 'run_code', arguments: JSON.stringify({ description: 'Read retained REPL state', code: 'inspect(ptcState)' }) },
      ],
    })
    expect(turn.status, turn.output.slice(-2000)).toBe(0)
    const names = requestToolNames(turn.bodies[0])
    expect(names).toContain('run_code')
    // The preset denies the host workflow tool: PTC would otherwise expose it as
    // a second model-authored orchestration surface in the generated SDK.
    expect(names).not.toContain('workflow_run')
    expect(names).not.toContain('ralph')
    const firstResult = findToolResult(turn.bodies[2], 'toolu_1')
    expect(firstResult?.isError).toBe(false)
    expect(firstResult?.text).toContain('step1')
    const secondResult = findToolResult(turn.bodies[2], 'toolu_2')
    expect(secondResult?.isError).toBe(false)
    expect(secondResult?.text).toContain('retained-across-calls')
  }, 180_000)
})

describe('shipped command catalog', () => {
  it('does not register the retired reasoning reader, including with its old Profile options', async () => {
    const run = await bootTuiTurn({ home: temp('omdsh-retired-reasoning-'), preset: 'standard', input: '/reasoning\n',
      patch: '- id: tui-command-reasoning\n  config:\n    enabled: true\n    provider: deepseek-official\n    targetLanguage: zh-CN\n' })
    expect(run.status, run.output.slice(-2000)).toBe(0)
    expect(run.output).toContain('Unknown command: /reasoning')
    expect(run.output).not.toContain('did not activate')
    expect(run.bodies).toEqual([])
  }, 180_000)
})
