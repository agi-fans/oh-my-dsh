import { describe, expect, it } from 'vitest'
import { bootTuiTurn, requestToolNames } from './test-support/tui-boot.ts'
import { temp } from './test-support/presentation-mode.ts'

describe('preset tool presentation on the wire', () => {
  it('keeps pipe mode alive for a managed child and its settlement delivered to the parent', async () => {
    const turn = await bootTuiTurn({ preset: 'standard', home: temp('omdsh-managed-child-'), repeatLast: true,
      toolCall: { name: 'subagent', arguments: JSON.stringify({ description: 'Child task', prompt: 'Reply with ok.' }) } })
    expect(turn.status, turn.output.slice(-3000)).toBe(0)
    const requests = turn.bodies.map(body => JSON.stringify(body))
    expect(requests.some(body => body.includes('started subagent')), turn.output).toBe(true)
    expect(requests.some(body => body.includes('finished and will do no further work') && body.includes('Its closing message:'))).toBe(true)
    expect(requests.length).toBeGreaterThanOrEqual(3)
  }, 180_000)

  it('omits the retired working_directory tool and subagent cwd parameter', async () => {
    const turn = await bootTuiTurn({ preset: 'standard', home: temp('omdsh-working-directory-home-') })
    expect(turn.status, turn.output.slice(-2000)).toBe(0)
    expect(requestToolNames(turn.bodies[0])).not.toContain('working_directory')
    const tools = (turn.bodies[0] as { tools: Array<{ name: string; input_schema: { properties: Record<string, unknown> } }> }).tools
    expect(tools.find(tool => tool.name === 'subagent')?.input_schema.properties).not.toHaveProperty('cwd')
  }, 180_000)
})
