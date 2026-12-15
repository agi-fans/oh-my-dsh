import { spawn } from 'node:child_process'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createRequire } from 'node:module'
import { fileURLToPath, pathToFileURL } from 'node:url'

const repo = fileURLToPath(new URL('../../../..', import.meta.url))
const loader = pathToFileURL(createRequire(import.meta.url).resolve('tsx/esm')).href
const roots: string[] = []

export function cleanupExecRoots(): void {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true })
}

export function fixture() {
  const root = mkdtempSync(join(tmpdir(), 'omdsh-exec-'))
  roots.push(root)
  const cwd = join(root, 'workspace'), home = join(root, 'home'), profile = join(home, 'profiles', 'omdsh')
  mkdirSync(cwd); mkdirSync(profile, { recursive: true })
  writeFileSync(join(profile, 'cordis.patch.yml'), '- id: session-title-llm\n  disabled: true\n- id: agent-preset-registry\n  config:\n    default: standard\n')
  return { cwd, home }
}

export function launch(cwd: string, home: string, baseURL: string, args: readonly string[], stdin = '') {
  const env = { ...process.env, OMDSH_HOME: home, NO_COLOR: '1', DEEPSEEK_API_KEY: 'sk-mock', DEEPSEEK_BASE_URL: baseURL + '/v1',
    NODE_PATH: join(repo, 'node_modules/.pnpm/node_modules') }
  for (const key of Object.keys(env)) {
    if (key === 'OMDSH' || key.startsWith('HERDR_') || key.startsWith('HC_')) delete (env as Record<string, unknown>)[key]
  }
  const child = spawn(process.execPath, ['--import', loader, join(repo, 'apps/omdsh/src/bin.ts'), 'exec', '--json', ...args], { cwd, env, stdio: ['pipe', 'pipe', 'pipe'] })
  let stdout = '', stderr = ''
  child.stdout.on('data', chunk => { stdout += String(chunk) })
  child.stderr.on('data', chunk => { stderr += String(chunk) })
  child.stdin.end(stdin)
  const result = new Promise<{ status: number | null; stdout: string; stderr: string }>((resolve, reject) => {
    const timeout = setTimeout(() => { child.kill('SIGKILL'); reject(new Error('Exec CLI timed out:\n' + stdout.slice(-3000) + stderr.slice(-3000))) }, 30_000)
    child.once('error', error => { clearTimeout(timeout); reject(error) })
    child.once('close', status => { clearTimeout(timeout); resolve({ status, stdout, stderr }) })
  })
  return { child, result, output: () => stdout, stderr: () => stderr }
}

export function records(output: string) { return output.trim().split('\n').filter(Boolean).map(line => JSON.parse(line)) }
