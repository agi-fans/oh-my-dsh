import { afterEach, describe, expect, it } from 'vitest'
import { cleanupExecRoots, fixture, launch, records } from './test-support/exec-cli.ts'

afterEach(cleanupExecRoots)

describe('independent exec CLI', () => {
  it('emits a failed final result and exit code 1 for an actual model error', async () => {
    const h = fixture()
    const result = await launch(h.cwd, h.home, 'http://127.0.0.1:9', ['Fail']).result
    expect(result.status, result.stderr).toBe(1)
    const rows = records(result.stdout)
    expect(rows.at(-1)).toMatchObject({ type: 'run.finished', data: { outcome: 'failed', exitCode: 1 } })
    expect(rows.at(-1).data.error.code).toBeTruthy()
  }, 35_000)
})
