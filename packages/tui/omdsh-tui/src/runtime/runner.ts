/**
 * Interactive runner: reads submitted terminal input and delegates session
 * lifecycle and slash-command dispatch to the mounted session runtime.
 * @module @agi-fans/dsh-tui/runner
 */

import type { Context } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/cordis-plugin-loader'
import type {} from '@deepseek-ai/dsh-agent-default-model'
import type {} from '@deepseek-ai/dsh-cmdline'
import type {} from '@deepseek-ai/dsh-commands'
import type {} from '@deepseek-ai/dsh-session-persistence'
import type {} from '@deepseek-ai/dsh-tools'
import type {} from '@deepseek-ai/dsh-subagent'
import type { TuiService } from '../definition.ts'
import { looksLikeSlashCommand, submissionCommandText } from '../input/image-paste.ts'
import type {} from './session-runtime.ts'
import type {} from './startup-notices.ts'
import { composerShellCommand, composerShellShare, runComposerShell } from './composer-shell.ts'
import { applyEnvironmentSpec } from '../commands/environment.ts'

export const name = 'omdsh-runner'
export const inject = ['tui', 'omdshSession', 'omdshStartup']

function fail(error: unknown, exit: (code: number) => void): void {
  console.error('omdsh: ' + (error instanceof Error ? error.message : String(error)))
  exit(1)
}

async function run(ctx: Context, tui: TuiService, cancelled: AbortSignal): Promise<void> {
  await ctx.get('loader')?.await()
  const controller = ctx.get('omdshSession')
  if (controller === undefined) return

  await controller.start()
  // The unmount may have landed while startup was pending; nothing may start
  // after the lifetime signal aborted.
  if (cancelled.aborted) return
  void ctx.get('omdshStartup')?.afterSessionStart().catch(() => {})
  let operation: AbortController | undefined
  let rewindOperation: AbortController | undefined
  let shellActive = false
  const pendingQueueEdits = new Set<{ request: Parameters<TuiService['resolveQueueEdit']>[1]; settled: boolean }>()
  const settlePendingQueueEdits = (): void => {
    for (const entry of pendingQueueEdits) {
      if (entry.settled) continue
      entry.settled = true
      tui.resolveQueueEdit(null, entry.request)
    }
    pendingQueueEdits.clear()
  }
  const abortOperations = (reason: Error): void => {
    operation?.abort(reason)
    rewindOperation?.abort(reason)
  }
  // An unmount must also cancel an in-flight slash command or rewind and release
  // any pending queue recall immediately instead of waiting on slow attachment I/O.
  const onCancelled = (): void => {
    abortOperations(new Error('runner unloaded'))
    settlePendingQueueEdits()
  }
  cancelled.addEventListener('abort', onCancelled, { once: true })
  const offInterrupt = tui.onInterrupt(() => {
    if (controller.interruptVisible()) return
    if (shellActive) {
      operation?.abort(new Error('Shell interrupted by user'))
      return
    }
    abortOperations(new Error('cancelled by user'))
    controller.agent?.cancel({ kind: 'user' }, { keepInbox: true })
  })
  const offQueueEdit = tui.onQueueEdit(request => {
    if (cancelled.aborted) {
      tui.resolveQueueEdit(null, request)
      return
    }
    const entry = { request, settled: false }
    pendingQueueEdits.add(entry)
    const linked = request === undefined
      ? { signal: cancelled }
      : { ...request, signal: AbortSignal.any([request.signal, cancelled]) }
    void controller.editLatestFollowup(linked).then(submission => {
      pendingQueueEdits.delete(entry)
      if (entry.settled || cancelled.aborted) {
        // Restore any input already withdrawn from the inbox so it is never lost
        // after unmount already settled the pending recall on the TUI.
        if (submission !== undefined) tui.restoreInput(submission, request?.sessionId)
        if (!entry.settled) {
          entry.settled = true
          tui.resolveQueueEdit(null, request)
        }
        return
      }
      entry.settled = true
      tui.resolveQueueEdit(submission ?? null, request)
    }).catch((error: unknown) => {
      pendingQueueEdits.delete(entry)
      if (!entry.settled) {
        entry.settled = true
        tui.resolveQueueEdit(null, request)
      }
      if (!cancelled.aborted && !request?.signal.aborted) {
        tui.notice(error instanceof Error ? error.message : String(error), { level: 'error' })
      }
    })
  })
  const offRewind = tui.onRewind(() => {
    if (operation !== undefined || rewindOperation !== undefined || controller.agent?.status !== 'idle') return
    const rewind = new AbortController()
    rewindOperation = rewind
    void controller.openSessionTree(rewind.signal).catch((error: unknown) => {
      if (!rewind.signal.aborted) {
        tui.notice(error instanceof Error ? error.message : String(error), { level: 'error' })
      }
    }).finally(() => {
      if (rewindOperation === rewind) rewindOperation = undefined
    })
  })
  try {
    const args = [...(ctx.get('cmdlineArgs')?.get() ?? [])]
    let startupResume: string | undefined
    let startupEnv: string | undefined
    let cursor = 0
    while (cursor < args.length) {
      if (args[cursor] === '--resume' && args[cursor + 1] !== undefined) {
        startupResume = args[cursor + 1]
        cursor += 2
      } else if (args[cursor] === '--env' && args[cursor + 1] !== undefined) {
        startupEnv = args[cursor + 1]
        cursor += 2
      } else {
        break
      }
    }
    const initialPrompt = args.slice(cursor)
    let startupReady = true
    if (startupResume !== undefined) {
      operation = new AbortController()
      try {
        await controller.execute(`/resume ${startupResume}`, operation.signal)
      } catch (error: unknown) {
        startupReady = false
        if (!operation.signal.aborted) tui.notice(error instanceof Error ? error.message : String(error), { level: 'error' })
      } finally {
        operation = undefined
      }
    }
    if (startupReady && startupEnv !== undefined && controller.agent !== undefined) {
      operation = new AbortController()
      try {
        const applied = await applyEnvironmentSpec(ctx, controller.agent, startupEnv, operation.signal, { interactive: tui.interactive === true })
        tui.notice(applied.message)
      } catch (error: unknown) {
        startupReady = false
        if (!operation.signal.aborted) tui.notice(error instanceof Error ? error.message : String(error), { level: 'error' })
      } finally {
        operation = undefined
      }
    }
    if (startupReady && initialPrompt.length > 0) {
      await controller.send(initialPrompt.join(' '))
    }
    for (;;) {
      const submission = await tui.readInput(cancelled)
      if (submission === null) break
      // Re-check after the read: an unmount may have aborted while it awaited.
      if (cancelled.aborted) break
      const agent = controller.agent
      const receipt = tui.pendingInputs?.receipt?.(submission)
      const sessionId = receipt?.sessionId ?? agent?.session?.id
      if (receipt !== undefined && receipt.sessionId !== agent?.id) {
        tui.restoreInput(submission, receipt.sessionId)
        continue
      }
      if (submission.text.trim() === '' && submission.images.length === 0 && !submission.files?.length) {
        tui.pendingInputs?.acknowledge?.(submission)
        continue
      }
      const shellCommand = composerShellCommand(submission)
      if (shellCommand !== undefined) {
        operation = new AbortController()
        shellActive = true
        try {
          if (agent === undefined) throw new Error('Start a session before running a Shell command.')
          await runComposerShell(ctx, agent, shellCommand, operation.signal, { share: composerShellShare(submission) })
          tui.pendingInputs?.acknowledge?.(submission)
        } catch (error: unknown) {
          if (!operation.signal.aborted) {
            tui.restoreInput(submission, sessionId)
            tui.notice(error instanceof Error ? error.message : String(error), { level: 'error' })
          } else tui.pendingInputs?.acknowledge?.(submission)
        } finally {
          shellActive = false
          operation = undefined
        }
      } else if (!submission.literal && looksLikeSlashCommand(submission.text, submission.images, submission.segments)) {
        operation = new AbortController()
        try {
          const handled = await controller.execute(submission, operation.signal)
          if (handled === true) tui.pendingInputs?.acknowledge?.(submission)
          else if (handled === 'unpersisted') tui.pendingInputs?.retain?.(submission)
          if (!handled) {
            tui.restoreInput(submission, sessionId)
            const command = submissionCommandText(submission).trim()
            tui.notice(`Unknown command: ${command.split(/\s/u, 1)[0] ?? command}`, { level: 'error' })
          }
        } catch (error: unknown) {
          tui.restoreInput(submission, sessionId)
          if (!operation.signal.aborted) {
            tui.notice(error instanceof Error ? error.message : String(error), { level: 'error' })
          }
        } finally {
          operation = undefined
        }
      } else {
        try {
          // `/loop` used to intercept submissions here. The command is gone: a
          // repeated prompt is what the agent's own turns are for, and a
          // process-local resender could run unattended through a token budget.
          const persisted = await controller.send(submission, agent)
          if (persisted !== false) tui.pendingInputs?.acknowledge?.(submission)
          else tui.pendingInputs?.retain?.(submission)
        } catch (error: unknown) {
          tui.restoreInput(submission, sessionId)
          tui.notice(error instanceof Error ? error.message : String(error), { level: 'error' })
        }
      }
    }
    if (!cancelled.aborted && !tui.interactive) {
      // Pipe EOF means "no more input", not "discard the accepted work".
      // Interactive quit instead hands shutdown to the host immediately,
      // including when background children have not settled yet.
      const agent = controller.agent
      if (agent !== undefined) {
        const stopped = Promise.withResolvers<false>()
        const stop = (): void => { stopped.resolve(false) }
        cancelled.addEventListener('abort', stop, { once: true })
        try {
          while (!cancelled.aborted) {
            await Promise.race([agent.whenIdle(), stopped.promise])
            if (cancelled.aborted) break
            const joined = await Promise.race([ctx.get('subagents')?.waitForTreeWork(agent), stopped.promise])
            if (!joined) break
          }
        } finally { cancelled.removeEventListener('abort', stop) }
      }
    } else if (cancelled.aborted) {
      // An unmount cancel aborts the in-flight command instead of waiting.
      abortOperations(new Error('runner unloaded'))
    }
  } finally {
    cancelled.removeEventListener('abort', onCancelled)
    abortOperations(new Error('runner disposed'))
    settlePendingQueueEdits()
    offQueueEdit()
    offRewind()
    offInterrupt()
  }
  // A plugin unmount must not exit the surviving application; only a user
  // EOF/Ctrl-D quits the host.
  if (!cancelled.aborted) ctx.get('appExit')?.(0)
}

export function apply(ctx: Context): void {
  const tui = ctx.get('tui')
  if (tui === undefined) throw new Error('omdsh-runner: the tui provider must be mounted (config row: @agi-fans/dsh-tui)')
  const exit = ctx.get('appExit')
  if (exit === undefined) throw new Error('omdsh-runner: the launcher must provide ctx.appExit before the tree mounts')
  const cancelled = new AbortController()
  // Unmounting the runner must release a pending readInput and settle the
  // run loop; leaving it unowned would keep the old reader alive past a
  // remount and risk a second "input read already in flight" or a blocked exit.
  ctx.effect(() => () => { cancelled.abort(new Error('omdsh-runner unloaded')) })
  void run(ctx, tui, cancelled.signal).catch((error: unknown) => { fail(error, exit) })
}
