#!/usr/bin/env node
// Programmatic verification harness for omdsh (CLI + interactive node-pty TUI).
// Uses only Node.js built-ins plus repo devDependencies (node-pty and
// @deepseek-ai/dsh-llm-mock-server). Keeps scratch state under
// /tmp/omdsh-verify-<runId> and proof artifacts under
// /tmp/omdsh-verify-evidence/<runId> (or --evidence-dir) so cleanup never
// deletes evidence.

import { execFileSync, spawn } from 'node:child_process'
import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs'
import { createConnection, createServer } from 'node:net'
import { createRequire } from 'node:module'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const scriptPath = fileURLToPath(import.meta.url)
const repoRoot = resolve(dirname(scriptPath), '../../../..')
const builtBin = join(repoRoot, 'apps/omdsh/lib/bin.js')
const appPkgPath = join(repoRoot, 'apps/omdsh/package.json')
const pnpmNodePath = join(repoRoot, 'node_modules/.pnpm/node_modules')

const KEY_SEQUENCES = {
  enter: '\r',
  esc: '\x1b',
  'kitty-esc': '\x1b[27u',
  'ctrl-a': '\x01',
  'ctrl-c': '\x03',
  'ctrl-d': '\x04',
  'ctrl-k': '\x0b',
  'ctrl-o': '\x0f',
  'ctrl-r': '\x12',
  'ctrl-u': '\x15',
  'ctrl-z': '\x1a',
  tab: '\t',
  'shift-tab': '\x1b[Z',
  up: '\x1b[A',
  down: '\x1b[B',
  right: '\x1b[C',
  left: '\x1b[D',
  end: '\x1b[F',
  home: '\x1b[H',
  pgup: '\x1b[5~',
  pgdn: '\x1b[6~',
  'alt-a': '\x1ba',
  'alt-b': '\x1bb',
  'alt-d': '\x1bd',
  'alt-i': '\x1bi',
  'alt-l': '\x1bl',
  'alt-o': '\x1bo',
  'alt-q': '\x1bq',
  'alt-s': '\x1bs',
  'alt-v': '\x1bv',
  'alt-enter': '\x1b\r',
  'ctrl-enter': '\x1b[13;5u',
  'alt-up': '\x1b[1;3A',
}

const MODE_PAIRS = [
  ['kittyKeyboard', '\x1b[>1u', '\x1b[<u'],
  ['bracketedPaste', '\x1b[?2004h', '\x1b[?2004l'],
  ['focusReporting', '\x1b[?1004h', '\x1b[?1004l'],
  ['mouseTracking', '\x1b[?1000h', '\x1b[?1000l'],
  ['alternateScreen', '\x1b[?1049h', '\x1b[?1049l'],
  ['colorSchemeNotify', '\x1b[?2031h', '\x1b[?2031l'],
]

function cleanOutput(value) {
  return value
    .replace(/\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)/g, '')
    .replace(/\x1b\[[0-9;?<>]*[A-Za-z~]/g, '')
    .replace(/\r/g, '')
}

function countOccurrences(text, seq) {
  return text.split(seq).length - 1
}

function modeSummary(raw) {
  const result = {}
  for (const [name, on, off] of MODE_PAIRS) {
    const onCount = countOccurrences(raw, on)
    const offCount = countOccurrences(raw, off)
    result[name] = {
      on: onCount,
      off: offCount,
      balanced: onCount === offCount,
      endsOff: onCount === 0 || raw.lastIndexOf(off) > raw.lastIndexOf(on),
    }
  }
  return result
}

function sleep(ms) {
  return new Promise(resolvePromise => setTimeout(resolvePromise, ms))
}

function runDirFor(runId) {
  if (!/^[A-Za-z0-9._-]+$/u.test(runId)) {
    throw new Error(`Invalid --run id ${JSON.stringify(runId)}; use [A-Za-z0-9._-]+`)
  }
  return `/tmp/omdsh-verify-${runId}`
}

function defaultEvidenceDirFor(runId) {
  return `/tmp/omdsh-verify-evidence/${runId}`
}

function statePathFor(runId) {
  return join(runDirFor(runId), 'state.json')
}

function readState(runId) {
  const file = statePathFor(runId)
  if (!existsSync(file)) {
    throw new Error(`No verification run found for --run ${runId} (${file} missing). Run init first.`)
  }
  return JSON.parse(readFileSync(file, 'utf8'))
}

function writeState(state) {
  writeFileSync(statePathFor(state.runId), JSON.stringify(state, null, 2) + '\n')
}

function isPidAlive(pid) {
  if (typeof pid !== 'number' || pid <= 0) return false
  try {
    process.kill(pid, 0)
    return true
  } catch {
    return false
  }
}

async function stopPid(pid) {
  if (!isPidAlive(pid)) return 'already-stopped'
  try {
    process.kill(pid, 'SIGTERM')
  } catch {
    return 'already-stopped'
  }
  const deadline = Date.now() + 2000
  while (Date.now() < deadline) {
    if (!isPidAlive(pid)) return 'terminated'
    await sleep(50)
  }
  try {
    process.kill(pid, 'SIGKILL')
  } catch {
    return 'terminated'
  }
  return 'killed'
}

function buildSanitizedEnv(state, extraEnv = {}) {
  const inherited = { ...process.env }
  for (const key of Object.keys(inherited)) {
    if (
      key === 'OMDSH' ||
      key === 'TMUX' ||
      key === 'TMUX_PANE' ||
      key.startsWith('HERDR_') ||
      key.startsWith('HC_')
    ) {
      delete inherited[key]
    }
  }
  const nodePath = inherited.NODE_PATH
    ? `${pnpmNodePath}:${inherited.NODE_PATH}`
    : pnpmNodePath
  const env = {
    ...inherited,
    LC_ALL: 'C',
    OMDSH_HOME: state.home,
    NODE_PATH: nodePath,
  }
  if (state.mockBaseUrl) {
    env.DEEPSEEK_BASE_URL = `${state.mockBaseUrl}/v1`
    env.DEEPSEEK_API_KEY = 'sk-mock'
  }
  for (const [k, v] of Object.entries(extraEnv)) {
    env[k] = v
  }
  return env
}

function parseFlags(argv) {
  const flags = {}
  const envPairs = {}
  const positional = []
  let passthrough = []
  const ddIndex = argv.indexOf('--')
  const head = ddIndex === -1 ? argv : argv.slice(0, ddIndex)
  if (ddIndex !== -1) passthrough = argv.slice(ddIndex + 1)

  for (let i = 0; i < head.length; i += 1) {
    const token = head[i]
    if (!token.startsWith('--')) {
      positional.push(token)
      continue
    }
    const name = token.slice(2)
    if (
      name === 'no-mock' ||
      name === 'no-color' ||
      name === 'keep-mark' ||
      name === 'full' ||
      name === 'allow-nonzero'
    ) {
      flags[name] = true
      continue
    }
    const value = head[++i]
    if (value === undefined) throw new Error(`Option --${name} requires a value`)
    if (name === 'env') {
      const eq = value.indexOf('=')
      if (eq <= 0) throw new Error(`Invalid --env ${JSON.stringify(value)}; expected KEY=VALUE`)
      envPairs[value.slice(0, eq)] = value.slice(eq + 1)
    } else {
      flags[name] = value
    }
  }
  return { flags, envPairs, positional, passthrough }
}

function rpcRequest(socketPath, payload, timeoutMs = 15_000) {
  return new Promise((resolvePromise, rejectPromise) => {
    const client = createConnection(socketPath)
    let buf = ''
    let settled = false
    const timer = setTimeout(() => {
      if (settled) return
      settled = true
      client.destroy()
      rejectPromise(new Error(`PTY daemon request timed out after ${timeoutMs}ms`))
    }, timeoutMs)

    client.on('connect', () => {
      client.write(JSON.stringify(payload) + '\n')
    })
    client.on('data', chunk => {
      buf += String(chunk)
      const nl = buf.indexOf('\n')
      if (nl !== -1 && !settled) {
        settled = true
        clearTimeout(timer)
        client.end()
        try {
          const parsed = JSON.parse(buf.slice(0, nl))
          if (parsed.error) rejectPromise(new Error(parsed.error))
          else resolvePromise(parsed)
        } catch (err) {
          rejectPromise(err)
        }
      }
    })
    client.on('error', err => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      rejectPromise(err)
    })
  })
}

async function runMockDaemon(configPath, readyPath) {
  const { startMockLlmServer } = await import('@deepseek-ai/dsh-llm-mock-server')
  const config = JSON.parse(readFileSync(configPath, 'utf8'))
  const server = await startMockLlmServer({ port: 0, ...config })
  writeFileSync(
    readyPath,
    JSON.stringify({ pid: process.pid, baseUrl: server.baseURL }) + '\n',
  )
  const shutdown = async () => {
    try {
      await server.close()
    } finally {
      process.exit(0)
    }
  }
  process.on('SIGTERM', shutdown)
  process.on('SIGINT', shutdown)
  await new Promise(() => {})
}

async function runPtyDaemon(configPath) {
  const cfg = JSON.parse(readFileSync(configPath, 'utf8'))
  const require = createRequire(join(repoRoot, 'package.json'))
  const pty = require('node-pty')

  const term = pty.spawn(process.execPath, [builtBin, ...cfg.args], {
    name: 'xterm-256color',
    cols: cfg.cols,
    rows: cfg.rows,
    cwd: cfg.cwd,
    env: cfg.env,
  })

  let raw = ''
  let mark = 0
  let exitCode = null
  let exitSignal = null
  const actions = []

  term.onData(chunk => {
    raw += chunk
  })
  term.onExit(event => {
    exitCode = event.exitCode
    exitSignal = event.signal ?? null
  })

  if (existsSync(cfg.socketPath)) unlinkSync(cfg.socketPath)

  const server = createServer(socket => {
    let buffer = ''
    socket.on('data', chunk => {
      buffer += String(chunk)
      let nl = buffer.indexOf('\n')
      while (nl !== -1) {
        const line = buffer.slice(0, nl)
        buffer = buffer.slice(nl + 1)
        nl = buffer.indexOf('\n')
        let req
        try {
          req = JSON.parse(line)
        } catch (err) {
          socket.write(JSON.stringify({ error: `Invalid JSON: ${err.message}` }) + '\n')
          continue
        }
        try {
          const reply = handlePtyRpc(req)
          socket.write(JSON.stringify(reply) + '\n')
        } catch (err) {
          socket.write(JSON.stringify({ error: err.message }) + '\n')
        }
      }
    })
  })

  function handlePtyRpc(req) {
    switch (req.op) {
      case 'status':
        return {
          alive: exitCode === null,
          daemonPid: process.pid,
          childPid: term.pid,
          exitCode,
          exitSignal,
          rawLength: raw.length,
          mark,
          actionCount: actions.length,
        }
      case 'send': {
        if (exitCode !== null) throw new Error(`PTY already exited with code ${exitCode}`)
        if (!req.keepMark) mark = raw.length
        actions.push({
          at: new Date().toISOString(),
          kind: req.kind,
          label: req.label,
        })
        term.write(req.data)
        return { ok: true, mark, rawLength: raw.length }
      }
      case 'resize': {
        if (exitCode !== null) throw new Error(`PTY already exited with code ${exitCode}`)
        mark = raw.length
        term.resize(req.cols, req.rows)
        actions.push({
          at: new Date().toISOString(),
          kind: 'resize',
          label: `${req.cols}x${req.rows}`,
        })
        return { ok: true, cols: req.cols, rows: req.rows, mark }
      }
      case 'read': {
        const slice = req.full ? raw : raw.slice(mark)
        return {
          alive: exitCode === null,
          exitCode,
          exitSignal,
          rawLength: raw.length,
          mark,
          clean: cleanOutput(slice),
          cleanTail: cleanOutput(raw).slice(-3000),
          modes: modeSummary(raw),
          actions,
        }
      }
      case 'stop': {
        if (exitCode === null) {
          try {
            term.kill()
          } catch {
            // already exited
          }
        }
        setTimeout(() => {
          server.close(() => process.exit(0))
        }, 50)
        return { ok: true, exitCode }
      }
      default:
        throw new Error(`Unknown PTY op: ${req.op}`)
    }
  }

  server.listen(cfg.socketPath, () => {
    writeFileSync(
      cfg.readyPath,
      JSON.stringify({ daemonPid: process.pid, childPid: term.pid }) + '\n',
    )
  })

  const shutdown = () => {
    if (exitCode === null) {
      try {
        term.kill()
      } catch {
        // already exited
      }
    }
    try {
      if (existsSync(cfg.socketPath)) unlinkSync(cfg.socketPath)
    } catch {
      // ignore
    }
    process.exit(0)
  }
  process.on('SIGTERM', shutdown)
  process.on('SIGINT', shutdown)
}

async function cmdInit(args) {
  const { flags } = parseFlags(args)
  const runId = flags.run
  if (!runId) throw new Error('init requires --run <id>')
  const runDir = runDirFor(runId)
  if (existsSync(statePathFor(runId))) {
    throw new Error(`Run ${runId} already exists at ${runDir}. Run cleanup --run ${runId} first or choose a new --run id.`)
  }
  const home = join(runDir, 'home')
  const ownedWorkspace = flags.workspace === undefined
  const workspace = ownedWorkspace ? join(runDir, 'workspace') : resolve(flags.workspace)
  const evidenceDir = flags['evidence-dir']
    ? resolve(flags['evidence-dir'])
    : defaultEvidenceDirFor(runId)

  mkdirSync(home, { recursive: true })
  mkdirSync(workspace, { recursive: true })
  mkdirSync(evidenceDir, { recursive: true })

  if (flags.patch !== undefined) {
    const profileDir = join(home, 'profiles', 'omdsh')
    mkdirSync(profileDir, { recursive: true })
    writeFileSync(join(profileDir, 'cordis.patch.yml'), flags.patch)
  }

  let mockPid = null
  let mockBaseUrl = null
  if (flags['mock-config'] !== undefined && !flags['no-mock']) {
    const mockCfg = JSON.parse(flags['mock-config'])
    const cfgPath = join(runDir, 'mock-config.json')
    const readyPath = join(runDir, 'mock-ready.json')
    writeFileSync(cfgPath, JSON.stringify(mockCfg, null, 2) + '\n')
    const child = spawn(process.execPath, [scriptPath, '_mock-daemon', cfgPath, readyPath], {
      cwd: repoRoot,
      detached: true,
      stdio: 'ignore',
    })
    child.unref()
    const deadline = Date.now() + 15_000
    while (Date.now() < deadline && !existsSync(readyPath)) {
      await sleep(50)
    }
    if (!existsSync(readyPath)) {
      await stopPid(child.pid)
      throw new Error('Timed out waiting for mock LLM server to bind')
    }
    const ready = JSON.parse(readFileSync(readyPath, 'utf8'))
    mockPid = ready.pid
    mockBaseUrl = ready.baseUrl
  }

  const state = {
    runId,
    repoRoot,
    runDir,
    home,
    workspace,
    ownedWorkspace,
    evidenceDir,
    mockPid,
    mockBaseUrl,
    ptyDaemonPid: null,
    ptyChildPid: null,
    ptySocket: join(runDir, 'pty.sock'),
    createdAt: new Date().toISOString(),
  }
  writeState(state)
  console.log(JSON.stringify(state, null, 2))
}

async function cmdDoctor(args) {
  const { flags } = parseFlags(args)
  const runId = flags.run
  if (!runId) throw new Error('doctor requires --run <id>')
  const state = readState(runId)

  const pkg = JSON.parse(readFileSync(appPkgPath, 'utf8'))
  let commit = 'unknown'
  try {
    commit = execFileSync('git', ['rev-parse', '--short', 'HEAD'], {
      cwd: repoRoot,
      encoding: 'utf8',
    }).trim()
  } catch {
    // ignore
  }

  const builtExists = existsSync(builtBin)
  let doctorReport = null
  let doctorExit = null
  let doctorError = null

  if (builtExists) {
    try {
      const stdout = execFileSync(process.execPath, [builtBin, 'doctor', '--json'], {
        cwd: state.workspace,
        env: buildSanitizedEnv(state),
        encoding: 'utf8',
        timeout: 30_000,
      })
      doctorReport = JSON.parse(stdout)
      doctorExit = 0
    } catch (err) {
      doctorExit = typeof err.status === 'number' ? err.status : 1
      if (err.stdout) {
        try {
          doctorReport = JSON.parse(String(err.stdout))
        } catch {
          doctorError = String(err.stdout)
        }
      } else {
        doctorError = err.message
      }
    }
  }

  const failedChecks = (doctorReport?.checks ?? []).filter(c => c.status === 'failed')
  const mockAlive = state.mockPid ? isPidAlive(state.mockPid) : null
  let ptyStatus = null
  if (state.ptyDaemonPid) {
    if (isPidAlive(state.ptyDaemonPid) && existsSync(state.ptySocket)) {
      try {
        ptyStatus = await rpcRequest(state.ptySocket, { op: 'status' }, 3000)
      } catch (err) {
        ptyStatus = { alive: false, error: err.message }
      }
    } else {
      ptyStatus = { alive: false }
    }
  }

  const healthy =
    builtExists &&
    doctorExit === 0 &&
    failedChecks.length === 0 &&
    (state.mockPid === null || mockAlive === true)

  const summary = {
    healthy,
    runId: state.runId,
    version: pkg.version,
    doctorVersion: doctorReport?.version ?? null,
    commit,
    builtBin,
    builtExists,
    doctorExit,
    totalChecks: doctorReport?.checks?.length ?? 0,
    failedChecks,
    doctorError,
    mockBaseUrl: state.mockBaseUrl,
    mockAlive,
    ptyStatus,
    home: state.home,
    workspace: state.workspace,
    evidenceDir: state.evidenceDir,
  }
  console.log(JSON.stringify(summary, null, 2))
  process.exitCode = healthy ? 0 : 1
}

async function cmdCli(args) {
  const { flags, envPairs, passthrough } = parseFlags(args)
  const runId = flags.run
  if (!runId) throw new Error('cli requires --run <id>')
  const state = readState(runId)
  const timeoutMs = Number(flags.timeout ?? 60_000)
  const startedAt = Date.now()

  const child = spawn(process.execPath, [builtBin, ...passthrough], {
    cwd: state.workspace,
    env: buildSanitizedEnv(state, envPairs),
    stdio: ['pipe', 'pipe', 'pipe'],
  })

  let stdout = ''
  let stderr = ''
  child.stdout.on('data', chunk => {
    stdout += String(chunk)
  })
  child.stderr.on('data', chunk => {
    stderr += String(chunk)
  })

  if (flags.stdin !== undefined) {
    child.stdin.end(flags.stdin)
  } else {
    child.stdin.end()
  }

  const exitCode = await new Promise((resolvePromise, rejectPromise) => {
    const timer = setTimeout(() => {
      child.kill('SIGTERM')
      rejectPromise(new Error(`cli timed out after ${timeoutMs}ms`))
    }, timeoutMs)
    child.on('close', code => {
      clearTimeout(timer)
      resolvePromise(code ?? 1)
    })
    child.on('error', err => {
      clearTimeout(timer)
      rejectPromise(err)
    })
  })

  const record = {
    runId: state.runId,
    capturedAt: new Date().toISOString(),
    command: [process.execPath, builtBin, ...passthrough],
    cwd: state.workspace,
    exitCode,
    durationMs: Date.now() - startedAt,
    stdout,
    stderr,
  }

  const artifacts = []
  if (flags.capture) {
    const jsonFile = join(state.evidenceDir, `${flags.capture}.json`)
    const stdoutFile = join(state.evidenceDir, `${flags.capture}.stdout.txt`)
    writeFileSync(jsonFile, JSON.stringify(record, null, 2) + '\n')
    writeFileSync(stdoutFile, stdout)
    artifacts.push(jsonFile, stdoutFile)
    if (stderr.length > 0) {
      const stderrFile = join(state.evidenceDir, `${flags.capture}.stderr.txt`)
      writeFileSync(stderrFile, stderr)
      artifacts.push(stderrFile)
    }
  }

  console.log(JSON.stringify({ ...record, artifacts }, null, 2))
  if (!flags['allow-nonzero']) {
    process.exitCode = exitCode
  }
}

async function cmdPty(args) {
  const sub = args[0]
  const rest = args.slice(1)
  const { flags, envPairs, passthrough } = parseFlags(rest)
  const runId = flags.run
  if (!runId) throw new Error(`pty ${sub ?? ''} requires --run <id>`)
  const state = readState(runId)

  if (sub === 'start') {
    if (state.ptyDaemonPid && isPidAlive(state.ptyDaemonPid)) {
      let childStillAlive = true
      if (existsSync(state.ptySocket)) {
        try {
          const st = await rpcRequest(state.ptySocket, { op: 'status' }, 2000)
          childStillAlive = Boolean(st.alive)
        } catch {
          childStillAlive = true
        }
      }
      if (childStillAlive) {
        throw new Error(`PTY already running for --run ${runId} (daemon PID ${state.ptyDaemonPid}). Refusing to double-drive.`)
      }
      try {
        await rpcRequest(state.ptySocket, { op: 'stop' }, 2000)
        await sleep(100)
      } catch {
        // fall through
      }
      await stopPid(state.ptyDaemonPid)
    }
    const cols = Number(flags.cols ?? 100)
    const rows = Number(flags.rows ?? 30)
    const extraEnv = { ...envPairs }
    if (flags['no-color']) extraEnv.NO_COLOR = '1'
    const cfgPath = join(state.runDir, 'pty-config.json')
    const readyPath = join(state.runDir, 'pty-ready.json')
    if (existsSync(readyPath)) unlinkSync(readyPath)
    writeFileSync(
      cfgPath,
      JSON.stringify({
        args: passthrough,
        cols,
        rows,
        cwd: state.workspace,
        env: buildSanitizedEnv(state, extraEnv),
        socketPath: state.ptySocket,
        readyPath,
      }),
    )
    const child = spawn(process.execPath, [scriptPath, '_pty-daemon', cfgPath], {
      cwd: repoRoot,
      detached: true,
      stdio: 'ignore',
    })
    child.unref()
    const deadline = Date.now() + 15_000
    while (Date.now() < deadline && !existsSync(readyPath)) {
      await sleep(50)
    }
    if (!existsSync(readyPath)) {
      await stopPid(child.pid)
      throw new Error('Timed out waiting for PTY daemon to start')
    }
    const ready = JSON.parse(readFileSync(readyPath, 'utf8'))
    state.ptyDaemonPid = ready.daemonPid
    state.ptyChildPid = ready.childPid
    writeState(state)
    console.log(JSON.stringify({ ...ready, cols, rows, socket: state.ptySocket }, null, 2))
    return
  }

  if (sub === 'send') {
    let data = ''
    let kind = 'text'
    let label = ''
    if (flags.paste !== undefined) {
      data = `\x1b[200~${flags.paste}\x1b[201~`
      kind = 'paste'
      label = flags.paste.slice(0, 80)
    } else if (flags.key !== undefined) {
      const seq = KEY_SEQUENCES[flags.key]
      if (seq === undefined) {
        throw new Error(`Unknown --key ${JSON.stringify(flags.key)}. Supported: ${Object.keys(KEY_SEQUENCES).join(', ')}`)
      }
      data = seq
      kind = 'key'
      label = flags.key
    } else if (flags.text !== undefined) {
      data = flags.text
      kind = 'text'
      label = flags.text.slice(0, 80)
    } else {
      throw new Error('pty send requires --text, --key, or --paste')
    }
    const reply = await rpcRequest(state.ptySocket, {
      op: 'send',
      data,
      kind,
      label,
      keepMark: Boolean(flags['keep-mark']),
    })
    console.log(JSON.stringify(reply, null, 2))
    return
  }

  if (sub === 'resize') {
    const cols = Number(flags.cols)
    const rows = Number(flags.rows)
    if (!Number.isInteger(cols) || !Number.isInteger(rows) || cols <= 0 || rows <= 0) {
      throw new Error('pty resize requires positive integer --cols and --rows')
    }
    const reply = await rpcRequest(state.ptySocket, { op: 'resize', cols, rows })
    console.log(JSON.stringify(reply, null, 2))
    return
  }

  if (sub === 'wait') {
    const timeoutMs = Number(flags.timeout ?? 30_000)
    const needle = flags.contains
    const antiNeedle = flags['not-contains']
    const regex = flags.regex ? new RegExp(flags.regex, 'u') : null
    if (needle === undefined && antiNeedle === undefined && regex === null) {
      throw new Error('pty wait requires --contains, --not-contains, or --regex')
    }
    const deadline = Date.now() + timeoutMs
    let last = null
    while (Date.now() < deadline) {
      last = await rpcRequest(state.ptySocket, { op: 'read', full: Boolean(flags.full) })
      const text = last.clean
      const okContains = needle === undefined || text.includes(needle)
      const okNotContains = antiNeedle === undefined || !text.includes(antiNeedle)
      const okRegex = regex === null || regex.test(text)
      if (okContains && okNotContains && okRegex) {
        console.log(JSON.stringify({ matched: true, rawLength: last.rawLength, exitCode: last.exitCode }, null, 2))
        return
      }
      await sleep(150)
    }
    console.error(JSON.stringify({
      matched: false,
      timeoutMs,
      needle,
      antiNeedle,
      regex: flags.regex ?? null,
      exitCode: last?.exitCode ?? null,
      cleanTail: last?.cleanTail?.slice(-1500) ?? '',
    }, null, 2))
    process.exitCode = 1
    return
  }

  if (sub === 'snapshot') {
    const name = flags.name
    if (!name) throw new Error('pty snapshot requires --name <label>')
    const snap = await rpcRequest(state.ptySocket, { op: 'read', full: Boolean(flags.full) })
    const jsonFile = join(state.evidenceDir, `${name}.json`)
    const textFile = join(state.evidenceDir, `${name}.txt`)
    const payload = {
      runId: state.runId,
      label: name,
      capturedAt: new Date().toISOString(),
      exitCode: snap.exitCode,
      alive: snap.alive,
      modes: snap.modes,
      actions: snap.actions,
      cleanSinceMark: snap.clean,
      cleanTail: snap.cleanTail,
    }
    writeFileSync(jsonFile, JSON.stringify(payload, null, 2) + '\n')
    const readable = [
      `# Snapshot: ${name}`,
      `runId: ${state.runId}`,
      `capturedAt: ${payload.capturedAt}`,
      `alive: ${snap.alive} exitCode: ${snap.exitCode}`,
      '',
      '## Actions',
      ...snap.actions.map((a, idx) => `${idx + 1}. [${a.at}] ${a.kind}: ${a.label}`),
      '',
      '## Clean output since mark',
      snap.clean,
      '',
      '## Terminal modes',
      JSON.stringify(snap.modes, null, 2),
      '',
    ].join('\n')
    writeFileSync(textFile, readable)
    console.log(JSON.stringify({ jsonFile, textFile, exitCode: snap.exitCode, modes: snap.modes }, null, 2))
    return
  }

  if (sub === 'wait-exit') {
    const timeoutMs = Number(flags.timeout ?? 20_000)
    const deadline = Date.now() + timeoutMs
    let last = null
    while (Date.now() < deadline) {
      last = await rpcRequest(state.ptySocket, { op: 'read', full: false })
      if (!last.alive) {
        console.log(JSON.stringify({
          exited: true,
          exitCode: last.exitCode,
          exitSignal: last.exitSignal,
          modes: last.modes,
          cleanTail: last.cleanTail.slice(-1000),
        }, null, 2))
        return
      }
      await sleep(150)
    }
    console.error(JSON.stringify({ exited: false, timeoutMs, cleanTail: last?.cleanTail?.slice(-1000) ?? '' }, null, 2))
    process.exitCode = 1
    return
  }

  throw new Error(`Unknown pty subcommand: ${sub ?? '(missing)'}`)
}

async function cmdCleanup(args) {
  const { flags } = parseFlags(args)
  const runId = flags.run
  if (!runId) throw new Error('cleanup requires --run <id>')
  const runDir = runDirFor(runId)
  if (!existsSync(statePathFor(runId))) {
    console.log(JSON.stringify({ runId, status: 'nothing-to-clean', runDir }, null, 2))
    return
  }
  const state = readState(runId)
  const results = {}

  if (state.ptyDaemonPid && isPidAlive(state.ptyDaemonPid) && existsSync(state.ptySocket)) {
    try {
      await rpcRequest(state.ptySocket, { op: 'stop' }, 2000)
      await sleep(100)
    } catch {
      // fall through to PID stop
    }
  }

  results.ptyChild = state.ptyChildPid ? await stopPid(state.ptyChildPid) : 'none'
  results.ptyDaemon = state.ptyDaemonPid ? await stopPid(state.ptyDaemonPid) : 'none'
  results.mockServer = state.mockPid ? await stopPid(state.mockPid) : 'none'

  rmSync(runDir, { recursive: true, force: true })

  const evidenceExists = existsSync(state.evidenceDir)
  const evidenceFiles = evidenceExists ? readdirSync(state.evidenceDir).sort() : []
  console.log(JSON.stringify({
    runId,
    removedRunDir: runDir,
    stopped: results,
    evidenceDir: state.evidenceDir,
    evidenceExists,
    evidenceFiles,
  }, null, 2))
}

async function main() {
  const [command, ...rest] = process.argv.slice(2)
  if (command === '_mock-daemon') {
    await runMockDaemon(rest[0], rest[1])
    return
  }
  if (command === '_pty-daemon') {
    await runPtyDaemon(rest[0])
    return
  }
  switch (command) {
    case 'init':
      await cmdInit(rest)
      break
    case 'doctor':
      await cmdDoctor(rest)
      break
    case 'cli':
      await cmdCli(rest)
      break
    case 'pty':
      await cmdPty(rest)
      break
    case 'cleanup':
      await cmdCleanup(rest)
      break
    default:
      console.error('Usage: omdsh-verify.mjs <init|doctor|cli|pty|cleanup> --run <id> [options]')
      process.exitCode = 2
  }
}

main().catch(err => {
  console.error(`omdsh-verify error: ${err.message}`)
  process.exit(1)
})
