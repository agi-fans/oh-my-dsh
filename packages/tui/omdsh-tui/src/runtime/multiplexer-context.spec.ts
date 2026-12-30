import type { Context } from '@deepseek-ai/cordis'
import type { ShellExecutor, ShellRunResult } from '@deepseek-ai/dsh-shell'
import { describe, expect, it, vi } from 'vitest'
import {
  apply,
  hasMultiplexerEnvironment,
  parseHerdrLocation,
  parseTmuxLocation,
  parseZellijLocation,
  queryMultiplexerLocation,
} from './multiplexer-context.ts'

const TMUX_LINE = [
  'dev',
  '1',
  'editor',
  '2',
  '%90',
  '1',
  '0',
  'd517,270x71,0,0{135x71,0,0,87,134x71,136,0[134x35,136,0,90,134x35,136,36,93]}',
].join('\\t')

const HERDR_JSON = JSON.stringify({
  id: 'cli:pane:layout',
  result: {
    type: 'pane_layout',
    layout: {
      workspace_id: 'w1',
      tab_id: 'w1:t1',
      zoomed: false,
      focused_pane_id: 'w1:p2',
      panes: [
        { pane_id: 'w1:p1', focused: false, rect: { x: 0, y: 0, width: 80, height: 24 } },
        { pane_id: 'w1:p2', focused: true, rect: { x: 80, y: 0, width: 40, height: 24 } },
      ],
      splits: [
        { id: 's1', direction: 'right', ratio: 0.666, rect: { x: 0, y: 0, width: 120, height: 24 } },
      ],
    },
  },
})

const ZELLIJ_JSON = JSON.stringify([
  { id: 1, is_plugin: false, is_focused: false, is_floating: false, is_fullscreen: false, tab_id: 0, tab_position: 0, tab_name: 'Tab #1', pane_x: 0, pane_y: 1, pane_rows: 24, pane_columns: 80 },
  { id: 2, is_plugin: false, is_focused: true, is_floating: false, is_fullscreen: false, tab_id: 0, tab_position: 0, tab_name: 'Tab #1', pane_x: 80, pane_y: 1, pane_rows: 24, pane_columns: 40 },
  { id: 0, is_plugin: true, is_focused: false, tab_id: 0, tab_name: 'Tab #1', pane_x: 0, pane_y: 0, pane_rows: 1, pane_columns: 80 },
  { id: 3, is_plugin: false, is_focused: true, is_floating: true, tab_id: 1, tab_position: 1, tab_name: 'logs', pane_x: 0, pane_y: 1, pane_rows: 24, pane_columns: 120 },
])

function runResult(stdout: string, exitCode = 0): ShellRunResult {
  return {
    exitCode,
    signal: null,
    timedOut: false,
    aborted: false,
    timeoutMs: 60_000,
    stdout: { text: stdout, truncated: false },
    stderr: { text: '', truncated: false },
  }
}

function fakeShell(responder: (command: string) => ShellRunResult | Error): { shell: ShellExecutor; commands: string[] } {
  const commands: string[] = []
  const shell = {
    resolve: (request: { command: string; signal?: AbortSignal }) => request,
    execute: async (spec: { command: string }) => {
      commands.push(spec.command)
      const response = responder(spec.command)
      if (response instanceof Error) throw response
      return { result: async () => response }
    },
  } as unknown as ShellExecutor
  return { shell, commands }
}

describe('multiplexer location providers', () => {
  it('detects supported POSIX multiplexer environments', () => {
    expect(hasMultiplexerEnvironment({}, 'linux')).toBe(false)
    expect(hasMultiplexerEnvironment({ TMUX_PANE: '%1' }, 'linux')).toBe(true)
    expect(hasMultiplexerEnvironment({ ZELLIJ_PANE_ID: 'terminal_1' }, 'linux')).toBe(true)
    expect(hasMultiplexerEnvironment({ HERDR_ENV: '1', HERDR_PANE_ID: 'w1:p1' }, 'linux')).toBe(true)
    expect(hasMultiplexerEnvironment({ HERDR_ENV: '1' }, 'linux')).toBe(false)
    expect(hasMultiplexerEnvironment({ TMUX_PANE: '%1' }, 'win32')).toBe(false)
  })

  it('parses tmux, Herdr, and Zellij locations without reading pane content', () => {
    expect(parseTmuxLocation(TMUX_LINE + '\n')).toBe(
      'terminal multiplexer: tmux\n'
      + 'session dev, window 1 "editor", pane 2 %90\n'
      + 'window active=1, pane active=0, layout d517,270x71,0,0{135x71,0,0,87,134x71,136,0[134x35,136,0,90,134x35,136,36,93]}',
    )
    const herdr = parseHerdrLocation(HERDR_JSON, 'w1:p2')
    expect(herdr).toContain('terminal multiplexer: herdr')
    expect(herdr).toContain('workspace w1, tab w1:t1, pane w1:p2, focused w1:p2, zoomed no')
    expect(herdr).toContain('pane w1:p2 focused 80,0 40x24')
    expect(herdr).toContain('split right 0.67 0,0 120x24')
    const zellij = parseZellijLocation(ZELLIJ_JSON, 'terminal_2', 'dev')
    expect(zellij).toContain('terminal multiplexer: zellij')
    expect(zellij).toContain('session dev, tab 0 "Tab #1", pane terminal_2, focused=yes, floating=no, fullscreen=no')
    expect(zellij).toContain('pane terminal_1 0,1 80x24')
    expect(zellij).toContain('pane terminal_2 80,1 40x24 focused')
    expect(zellij).not.toContain('terminal_3')
    expect(parseHerdrLocation('not json', 'w1:p2')).toBeUndefined()
    expect(parseZellijLocation('not json', 'terminal_1')).toBeUndefined()
  })

  it('queries the provider selected by the environment and falls through when a provider fails', async () => {
    const tmux = fakeShell(() => runResult(TMUX_LINE))
    expect(await queryMultiplexerLocation(tmux.shell, undefined, 123, new AbortController().signal, { TMUX_PANE: '%90' }))
      .toContain('terminal multiplexer: tmux')
    expect(tmux.commands[0]).toContain('tmux display-message')
    expect(tmux.commands[0]).toContain('pane_tty')

    const zellij = fakeShell(() => runResult(ZELLIJ_JSON))
    expect(await queryMultiplexerLocation(zellij.shell, undefined, 123, new AbortController().signal, {
      ZELLIJ_PANE_ID: 'terminal_2', ZELLIJ_SESSION_NAME: 'dev',
    })).toContain('terminal multiplexer: zellij')
    expect(zellij.commands[0]).toContain('zellij action list-panes --json')

    const herdr = fakeShell(() => runResult(HERDR_JSON))
    expect(await queryMultiplexerLocation(herdr.shell, undefined, 123, new AbortController().signal, {
      HERDR_ENV: '1', HERDR_PANE_ID: 'w1:p2',
    })).toContain('terminal multiplexer: herdr')
    expect(herdr.commands[0]).toContain('pane layout --current')

    const fallback = fakeShell(command => command.includes('tmux display-message')
      ? runResult('', 1)
      : runResult(HERDR_JSON))
    expect(await queryMultiplexerLocation(fallback.shell, undefined, 123, new AbortController().signal, {
      TMUX_PANE: '%90', HERDR_ENV: '1', HERDR_PANE_ID: 'w1:p2',
    })).toContain('terminal multiplexer: herdr')
    expect(fallback.commands).toHaveLength(2)

    const warn = vi.fn()
    const broken = fakeShell(() => new Error('executor unavailable'))
    expect(await queryMultiplexerLocation(broken.shell, { warn }, 123, new AbortController().signal, { TMUX_PANE: '%90' }))
      .toBeUndefined()
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('multiplexer location query failed'))
  })

  it('injects a reading only on the first step and only when the location changes', async () => {
    let previous: { state: string; time: number } | null = null
    let listener: ((payload: unknown, next: () => Promise<{ kind: 'enter'; messages: unknown[] }>) => Promise<{ kind: string; messages?: unknown[] }>) | undefined
    let projection: { key?: string; apply?: (state: unknown, event: unknown) => unknown } | undefined
    const shell = fakeShell(() => runResult(TMUX_LINE))
    const ctx = {
      sessionProjections: {
        register: async (definition: typeof projection) => {
          projection = definition
          return { stateOf: () => previous }
        },
      },
      on: (_event: string, callback: typeof listener) => { listener = callback },
      get: (service: string) => service === 'shell' ? shell.shell : undefined,
      logger: { warn: vi.fn() },
      fiber: { assertActive: () => {} },
    } as unknown as Context
    await apply(ctx, {}, { env: { TMUX_PANE: '%90' }, processId: 123 })
    expect(projection?.key).toBe('multiplexerContext')
    const session = { id: 'session-1' }
    const signal = new AbortController().signal
    const decision = await listener!({ agent: { session }, turn: 2, step: 1, signal }, async () => ({ kind: 'enter' as const, messages: [] }))
    expect(decision.messages).toHaveLength(1)
    expect((decision.messages![0] as { content: { text: string }[] }).content[0]!.text).toBe(
      'multiplexer location (turn 2):\n' + parseTmuxLocation(TMUX_LINE),
    )
    expect(shell.commands).toHaveLength(1)

    previous = { state: parseTmuxLocation(TMUX_LINE)!, time: Date.now() }
    const unchanged = await listener!({ agent: { session }, turn: 3, step: 1, signal }, async () => ({ kind: 'enter' as const, messages: [] }))
    expect(unchanged.messages).toEqual([])
    expect(shell.commands).toHaveLength(2)

    const secondStep = await listener!({ agent: { session }, turn: 3, step: 2, signal }, async () => ({ kind: 'enter' as const, messages: [] }))
    expect(secondStep.messages).toEqual([])
    expect(shell.commands).toHaveLength(2)
  })
})
