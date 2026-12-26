import { describe, expect, it } from 'vitest'
import { bootTuiTurn, requestToolNames } from './test-support/tui-boot.ts'
import { temp, findToolResult } from './test-support/presentation-mode.ts'

describe('preset tool presentation on the wire', () => {
  it('samples child model selection into new-session tools while fork keeps its parent route', async () => {
    const turn = await bootTuiTurn({ preset: 'standard', home: temp('omdsh-subagent-routes-'), toolCall: { name: 'list_subagent_models', arguments: '{}' }, patch: [
      '- id: subagent-model-selection-settings', '  config:', '    enabled: true', '    allowedModels:',
      '      - provider: deepseek-official', '        model: deepseek-flash', '',
    ].join('\n') })
    expect(turn.status, turn.output.slice(-2000)).toBe(0)
    const tools = (turn.bodies[0] as { tools: Array<{ name: string; input_schema: { properties: Record<string, unknown> } }> }).tools
    const spawn = tools.find(tool => tool.name === 'subagent')!
    expect(spawn.input_schema.properties).toHaveProperty('model')
    expect(requestToolNames(turn.bodies[0])).toContain('list_subagent_models')
    expect(JSON.stringify(turn.bodies.at(-1))).toContain('deepseek-flash')
    const fork = tools.find(tool => tool.name === 'subagent_fork')!
    expect(fork.input_schema.properties).not.toHaveProperty('model')
  }, 180_000)

  it('exposes Cordis management, published authoring skills, and live Host inspect providers', async () => {
    const turn = await bootTuiTurn({
      preset: 'cordis',
      home: temp('omdsh-cordis-skills-'),
      toolCalls: [
        { name: 'cordis_inspect', arguments: '{}' },
        {
          name: 'cordis_inspect',
          arguments: JSON.stringify({ query: { platform: 'host', provider: 'Runtime', method: 'getVersion' } }),
        },
      ],
    })
    expect(turn.status, turn.output.slice(-2000)).toBe(0)
    expect(requestToolNames(turn.bodies[0])).toContain('plugin_manager')
    expect(requestToolNames(turn.bodies[0])).toContain('cordis_inspect')
    const firstBody = JSON.stringify(turn.bodies[0])
    expect(firstBody).toContain('dsh-doc')
    expect(firstBody).not.toContain('cordis-plugin-development')
    const directoryResult = findToolResult(turn.bodies[1], 'toolu_1')
    expect(directoryResult?.isError).toBe(false)
    for (const provider of ['Service', 'Event', 'Config', 'Runtime', 'Tool']) {
      expect(directoryResult?.text, provider).toContain(provider)
    }
    const queryResult = findToolResult(turn.bodies[2], 'toolu_2')
    expect(queryResult?.isError).toBe(false)
    expect(queryResult?.text).toContain('0.4.0-alpha.1')
    expect(turn.output).not.toContain('did not activate')
  }, 180_000)
})
