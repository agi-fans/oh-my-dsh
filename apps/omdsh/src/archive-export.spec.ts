import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { bootTuiTurn } from './test-support/tui-boot.ts'

describe('file archive through the shipped CLI', () => {
  it('exports a ZIP through the public persistence service alongside a real mock turn', async () => {
    const home = mkdtempSync(join(tmpdir(), 'omdsh-archive-')), path = join(home, 'backup.zip')
    try {
      const turn = await bootTuiTurn({ preset: 'standard', home, input: `ping\n/export archive "${path}"\n` })
      expect(turn.status, turn.output.slice(-2500)).toBe(0)
      expect(turn.output).toContain('Archived session logs')
      expect(readFileSync(path).subarray(0, 2).toString()).toBe('PK')
    } finally { rmSync(home, { recursive: true, force: true }) }
  }, 180_000)

})
