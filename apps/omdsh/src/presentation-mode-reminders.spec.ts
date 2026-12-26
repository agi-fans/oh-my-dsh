import { describe, expect, it } from 'vitest'
import { bootTuiTurn, requestToolNames } from './test-support/tui-boot.ts'
import { temp, wireToolNames } from './test-support/presentation-mode.ts'

describe('preset tool presentation on the wire', () => {
  it('offers reminder tools to standard and hides them from minimal', async () => {
    const standard = await bootTuiTurn({ preset: 'standard', home: temp('omdsh-schedule-standard-') })
    expect(standard.status, standard.output.slice(-2000)).toBe(0)
    expect(requestToolNames(standard.bodies[0])).toContain('schedule_create')
    expect(requestToolNames(standard.bodies[0])).toContain('schedule_list')
    const minimal = await bootTuiTurn({ preset: 'minimal', home: temp('omdsh-schedule-minimal-') })
    expect(minimal.status, minimal.output.slice(-2000)).toBe(0)
    expect(requestToolNames(minimal.bodies[0])).not.toContain('schedule_create')
    expect(requestToolNames(minimal.bodies[0])).not.toContain('enter_worktree')
    expect(requestToolNames(minimal.bodies[0])).not.toContain('exit_worktree')
  }, 240_000)

  it('sends the native catalog for the standard preset', async () => {
    const names = await wireToolNames('standard')
    expect(names).not.toContain('workflow_run')
    expect(names).not.toContain('ralph')
    expect(names).toContain('enter_worktree')
    expect(names).toContain('exit_worktree')
    // Exactly one shell stack mounts per host: the bash tool gates off Windows
    // and its PowerShell twin gates off everything else.
    expect(names).toContain(process.platform === 'win32' ? 'pwsh' : 'bash')
    expect(names).not.toContain('run_code')
  }, 180_000)
})
