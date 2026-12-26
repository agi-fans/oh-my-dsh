/**
 * Shared-worker cleanup for non-isolated Vitest files (`isolate: false`).
 * Restores process env, cwd, and real timers between files in the same worker.
 */
import { afterAll, beforeAll, vi } from 'vitest'

let environment: Record<string, string | undefined> = {}
let directory = ''

beforeAll(() => {
  environment = { ...process.env }
  directory = process.cwd()
})

afterAll(() => {
  for (const name of Object.keys(process.env)) {
    if (!(name in environment)) delete process.env[name]
  }
  for (const [name, value] of Object.entries(environment)) {
    if (value === undefined) delete process.env[name]
    else process.env[name] = value
  }
  if (process.cwd() !== directory) process.chdir(directory)
  vi.useRealTimers()
})
