import { globSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { defineWorkspace } from 'vitest/config'

const ROOT = fileURLToPath(new URL('.', import.meta.url))
const SHARED_SETUP = fileURLToPath(new URL('./vitest.shared-setup.ts', import.meta.url))

const baseEsbuild = {
  target: 'esnext',
  tsconfigRaw: { compilerOptions: { target: 'esnext' } },
} as const

const baseEnv = { LC_ALL: 'C', LANG: 'C' } as const

/**
 * Test files that call `vi.mock` / `vi.doMock` / `vi.resetModules` / `vi.hoisted`
 * or opt in with `// vitest: isolated` run in isolated workers; all other specs
 * share workers (`isolate: false`) to avoid re-evaluating the module graph per file.
 */
function findIsolatedSpecs(): string[] {
  return globSync('src/**/*.spec.ts', { cwd: ROOT })
    .map(file => file.replaceAll('\\', '/'))
    .filter(file => /\bvi\.(?:mock|doMock|resetModules|hoisted)\(|^\/\/ vitest: isolated\b/mu.test(
      readFileSync(join(ROOT, file), 'utf8'),
    ))
}

const isolated = findIsolatedSpecs()

export default defineWorkspace([
  {
    esbuild: baseEsbuild,
    test: {
      name: 'tui-shared',
      environment: 'node',
      env: baseEnv,
      isolate: false,
      include: ['src/**/*.spec.ts'],
      exclude: isolated,
      setupFiles: [SHARED_SETUP],
      unstubEnvs: true,
      unstubGlobals: true,
      restoreMocks: true,
    },
  },
  ...(isolated.length === 0 ? [] : [{
    esbuild: baseEsbuild,
    test: {
      name: 'tui-isolated',
      environment: 'node',
      env: baseEnv,
      isolate: true,
      include: isolated,
    },
  }]),
])
