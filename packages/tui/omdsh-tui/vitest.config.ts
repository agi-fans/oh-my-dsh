import { defineConfig } from 'vitest/config'

export default defineConfig({
  esbuild: {
    target: 'esnext',
    tsconfigRaw: { compilerOptions: { target: 'esnext' } },
  },
  test: {
    include: ['src/**/*.spec.ts'],
    environment: 'node',
    env: { LC_ALL: 'C', LANG: 'C' },
  },
})
