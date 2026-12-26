/** Script entry: input and process lifetime around the independent Cordis consumer. */

import type { Context } from '@deepseek-ai/cordis'
import type { OmdshInvocation } from './args.ts'
import { ExecOutput, reserveExecStdout, type ExecResult } from './exec-output.ts'
import { mountOmdsh } from './boot.ts'
import { credentialsDocumentFailureOf, formatCredentialsFailureGuidance } from './credentials-diagnostic.ts'
import { execConsumer } from './exec-runtime.ts'
import { PROCESS_SHUTDOWN_TIMEOUT_MS } from './process-shutdown.ts'

export class ExecInputError extends Error {}
const MAX_INPUT_BYTES = 8 * 1024 * 1024

/** Read one literal prompt; positional text uses stdin only for the explicit `-`. */
export async function readExecPrompt(args: readonly string[], input: NodeJS.ReadStream, signal: AbortSignal): Promise<string> {
  signal.throwIfAborted()
  if (args.length > 0 && !(args.length === 1 && args[0] === '-')) return args.join(' ')
  if (input.isTTY) throw new ExecInputError('Provide a prompt or pipe UTF-8 text into omdsh exec --json.')
  const abort = (): void => { input.destroy(signal.reason instanceof Error ? signal.reason : new Error('Input interrupted.')) }
  input.setEncoding('utf8')
  signal.addEventListener('abort', abort, { once: true })
  let text = '', bytes = 0
  try {
    for await (const chunk of input) {
      signal.throwIfAborted()
      const part = String(chunk)
      bytes += Buffer.byteLength(part)
      if (bytes > MAX_INPUT_BYTES) throw new ExecInputError('The stdin prompt exceeds the 8 MiB limit.')
      text += part
    }
    return text
  } finally { signal.removeEventListener('abort', abort) }
}

export async function runExec(
  invocation: Pick<OmdshInvocation, 'prompt' | 'resume' | 'env'>,
  version: string,
  options: { shutdownTimeoutMs?: number } = {},
): Promise<number> {
  const reserved = reserveExecStdout()
  const stopped = new AbortController()
  const output = new ExecOutput(reserved.stream, error => { stopped.abort(error); process.stdout.destroy(error) })
  const shutdownTimeoutMs = options.shutdownTimeoutMs ?? PROCESS_SHUTDOWN_TIMEOUT_MS
  let ctx: Context | undefined, result: ExecResult | undefined, signalExit: number | undefined
  let fatal: Error | undefined
  // Headless exec never registers a terminal resume command; strip any inherited
  // OSC 7577 token before tools or subagents spawn child processes.
  delete process.env.OSC7577_TOKEN
  let cleanupTimedOut = false
  let executionStarted = false
  let offBootAbort = (): void => {}
  let deadlineTimer: ReturnType<typeof setTimeout> | undefined
  const deadlineReached = Promise.withResolvers<never>()
  deadlineReached.promise.catch(() => {})
  const armShutdownDeadline = (): void => {
    if (deadlineTimer !== undefined) return
    deadlineTimer = setTimeout(() => {
      cleanupTimedOut = true
      const error = new Error(`Cleanup did not finish within ${shutdownTimeoutMs} ms.`)
      stopped.abort(error)
      deadlineReached.reject(error)
    }, shutdownTimeoutMs)
  }
  const interrupt = (code: number): void => {
    if (signalExit !== undefined) { process.exit(code); return }
    signalExit = code
    armShutdownDeadline()
    stopped.abort(new Error(code === 130 ? 'SIGINT' : 'SIGTERM'))
  }
  const sigint = (): void => { interrupt(130) }, sigterm = (): void => { interrupt(143) }, sighup = (): void => { interrupt(129) }, sigbreak = (): void => { interrupt(130) }
  const onFatal = (error: unknown): void => {
    fatal = error instanceof Error ? error : new Error(String(error))
    stopped.abort(fatal)
  }
  process.on('SIGINT', sigint)
  process.on('SIGTERM', sigterm)
  // Closing the terminal window delivers SIGHUP on POSIX and SIGBREAK on Windows.
  if (process.platform !== 'win32') process.on('SIGHUP', sighup)
  else process.on('SIGBREAK', sigbreak)
  process.on('uncaughtException', onFatal)
  process.on('unhandledRejection', onFatal)
  process.stdout.on('error', onFatal)
  try {
    output.emit('run.started', { app: 'omdsh', version })
    const prompt = await readExecPrompt(invocation.prompt, process.stdin, stopped.signal)
    if (prompt.trim() === '') throw new ExecInputError('The prompt is empty.')
    stopped.signal.throwIfAborted()
    ctx = await Promise.race([mountOmdsh({ args: [], mode: 'exec', ...(invocation.env === undefined ? {} : { enableExecHost: true }), exit: code => { fatal = new Error(`A plugin requested application exit (${code}).`); stopped.abort(fatal) },
      onContext: current => {
        ctx = current
        const abortBoot = (): void => { void current.fiber.dispose().catch(onFatal) }
        stopped.signal.addEventListener('abort', abortBoot, { once: true })
        offBootAbort = () => { stopped.signal.removeEventListener('abort', abortBoot) }
        current.effect(() => offBootAbort)
        if (stopped.signal.aborted) abortBoot()
      } }), deadlineReached.promise])
    offBootAbort()
    stopped.signal.throwIfAborted()
    for (const service of ['agents', 'agentDefaultModel', 'agentPresets', 'sessionProjections', 'sessions'] as const) {
      if (ctx.get(service) === undefined) throw new Error(`Script execution requires the ${service} provider. Enable it in this Profile.`)
    }
    const consumer = execConsumer({
      prompt,
      ...(invocation.resume === undefined ? {} : { resume: invocation.resume }),
      ...(invocation.env === undefined ? {} : { env: invocation.env }),
    }, output, stopped.signal)
    executionStarted = true
    await Promise.race([ctx.plugin(consumer.plugin), deadlineReached.promise])
    result = await Promise.race([consumer.result, deadlineReached.promise])
  } catch (error) {
    const credentialsFailure = credentialsDocumentFailureOf(error)
    result = { outcome: signalExit === undefined ? 'failed' : 'cancelled', exitCode: signalExit ?? (error instanceof ExecInputError ? 2 : 1), text: '',
      error: {
        code: signalExit === undefined
          ? error instanceof ExecInputError ? 'INVALID_INPUT'
            : credentialsFailure !== undefined ? 'CREDENTIALS_DOCUMENT_INVALID'
              : executionStarted ? 'RUN_FAILED' : 'BOOT_FAILED'
          : 'CANCELLED',
        message: credentialsFailure !== undefined
          ? formatCredentialsFailureGuidance(credentialsFailure)
          : error instanceof Error ? error.message : String(error),
      } }
  } finally {
    offBootAbort()
    armShutdownDeadline()
    try {
      await Promise.race([ctx?.fiber.dispose(), deadlineReached.promise])
    }
    catch (error) { fatal = error instanceof Error ? error : new Error(String(error)) }
    finally { clearTimeout(deadlineTimer) }
    process.off('SIGINT', sigint)
    process.off('SIGTERM', sigterm)
    if (process.platform !== 'win32') process.off('SIGHUP', sighup)
    else process.off('SIGBREAK', sigbreak)
    process.off('uncaughtException', onFatal)
    process.off('unhandledRejection', onFatal)
  }
  let finalExitCode = signalExit ?? 1
  try {
    if (result === undefined) throw new Error('Script execution produced no result.')
    if (signalExit !== undefined) result = { ...result, outcome: 'cancelled', exitCode: signalExit, error: { code: 'CANCELLED', message: 'Execution was interrupted.' } }
    else if (fatal !== undefined) result = { ...result, outcome: 'failed', exitCode: 1, error: { code: cleanupTimedOut ? 'SHUTDOWN_TIMEOUT' : 'RUNTIME_FAILED',
      message: cleanupTimedOut ? [result.error?.message, fatal.message].filter(Boolean).join(' ') : fatal.message } }
    if (cleanupTimedOut && signalExit !== undefined) result = { ...result, error: { code: 'SHUTDOWN_TIMEOUT', message: `Execution was interrupted; cleanup exceeded ${shutdownTimeoutMs} ms.` } }
    finalExitCode = result.exitCode
    let outputTimer: ReturnType<typeof setTimeout> | undefined
    try {
      if (signalExit !== undefined || cleanupTimedOut) outputTimer = setTimeout(() => {
        process.stdout.destroy(new Error('Interrupted output did not drain within the shutdown grace period.'))
      }, shutdownTimeoutMs)
      await output.finish(result)
    } finally { clearTimeout(outputTimer) }
  } catch (error) {
    process.stderr.write(`omdsh exec: ${error instanceof Error ? error.message : String(error)}\n`)
    finalExitCode = signalExit ?? 1
  } finally {
    reserved.restore()
    // Keep a stdout error answerer until process shutdown: callbacks for the
    // final write can report a broken pipe after its buffer was accepted.
  }
  if (cleanupTimedOut) process.exit(finalExitCode)
  return finalExitCode
}
