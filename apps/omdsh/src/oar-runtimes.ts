/**
 * OAR runtime inspection and installation service for the omdsh settings UI.
 * OAR is the owner of runtime probes, vendor install plans, installers, and
 * account status queries; this plugin exposes them to the terminal surface
 * and wires the Antigravity CLI bridge before inspection.
 * @module @agi-fans/oh-my-dsh/oar-runtimes
 */

import type { Context } from '@deepseek-ai/cordis'
import {
  defaultRuntimes,
  type AuthStatus,
  type InstallPlan,
  type InstallResult,
  type InstallationSnapshot,
  type Runtime,
  type RuntimeRegistry,
} from '@botiverse/oar'
import {
  OAR_RUNTIME_SERVICE,
  type OarRuntimeAuthState,
  type OarRuntimeInspection,
  type OarRuntimeInstallOutcome,
  type OarRuntimeInstallPlan,
  type OarRuntimeService,
} from '@agi-fans/dsh-tui/oar-runtime'
import { configureAntigravityBridge, isAntigravityBridgeCommand } from './oar-antigravity.ts'

export const name = 'omdsh-oar-runtimes'

export interface OarRuntimeServiceOptions {
  readonly registry?: Pick<RuntimeRegistry, 'get'>
  readonly environment?: NodeJS.ProcessEnv
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

function mapAuth(status: AuthStatus): OarRuntimeAuthState {
  if (status.kind === 'logged_in') {
    return {
      kind: 'logged_in',
      ...(status.account?.email === undefined ? {} : { account: status.account.email }),
      ...(status.account?.method === undefined ? {} : { method: status.account.method }),
    }
  }
  if (status.kind === 'logged_out') return { kind: 'logged_out' }
  return { kind: 'unknown', ...(status.detail === undefined ? {} : { detail: status.detail }) }
}

function mapPlan(plan: InstallPlan): OarRuntimeInstallPlan {
  if (plan.kind === 'plan') {
    return { kind: 'plan', steps: plan.steps.map(step => step.display), source: plan.source }
  }
  return {
    kind: 'unsupported',
    reason: plan.reason,
    ...(plan.detail === undefined ? {} : { detail: plan.detail }),
    ...(plan.steps === undefined ? {} : { steps: plan.steps.map(step => step.display) }),
    ...(plan.source === undefined ? {} : { source: plan.source }),
  }
}

function availableVersion(installation: { readonly via: 'executable' | 'bundled'; readonly version?: string }): string | undefined {
  return installation.via === 'executable' ? installation.version : undefined
}

function mapInstalled(installation: { readonly via: 'executable' | 'bundled'; readonly version?: string }, line?: string): { version?: string; line?: string } {
  const version = availableVersion(installation)
  return {
    ...(version === undefined ? {} : { version }),
    ...(line === undefined ? {} : { line }),
  }
}

function mapInstallResult(result: InstallResult): OarRuntimeInstallOutcome {
  switch (result.kind) {
    case 'installed': return { kind: 'installed', ...mapInstalled(result.installation, result.line), output: result.output }
    case 'already_installed': return { kind: 'already_installed', ...mapInstalled(result.installation, result.line) }
    case 'failed': return { kind: 'failed', exitCode: result.exitCode, output: result.output }
    case 'unsupported': return {
      kind: 'unsupported',
      reason: result.reason,
      ...(result.detail === undefined ? {} : { detail: result.detail }),
      ...(result.steps === undefined ? {} : { steps: result.steps.map(step => step.display) }),
      ...(result.source === undefined ? {} : { source: result.source }),
    }
  }
}

function mapInstallation(id: string, snapshot: InstallationSnapshot, environment: NodeJS.ProcessEnv): OarRuntimeInspection['installation'] {
  if (snapshot.kind === 'available') {
    return snapshot.via === 'bundled'
      ? { kind: 'available', via: 'bundled' }
      : {
        kind: 'available',
        via: 'executable',
        command: id === 'antigravity' && isAntigravityBridgeCommand(snapshot.command, environment) ? 'agy' : snapshot.command,
        ...(snapshot.version === undefined ? {} : { version: snapshot.version }),
      }
  }
  if (snapshot.kind === 'not_found') return { kind: 'not_found' }
  return { kind: 'unsupported', reason: snapshot.reason }
}

function runtimeOf(registry: Pick<RuntimeRegistry, 'get'>, id: string): Runtime | undefined {
  return registry.get(id)
}

function unsupportedPlan(reason: string, detail?: string): OarRuntimeInstallPlan {
  return { kind: 'unsupported', reason, ...(detail === undefined ? {} : { detail }) }
}

/** Build the OAR runtime service over a runtime registry (the default registry in omdsh). */
export function createOarRuntimeService(options: OarRuntimeServiceOptions = {}): OarRuntimeService {
  const registry = options.registry ?? defaultRuntimes
  const environment = options.environment ?? process.env
  return {
    async inspect(id) {
      try { configureAntigravityBridge(environment) } catch { /* A bridge failure must not hide other runtime status. */ }
      const runtime = runtimeOf(registry, id)
      if (runtime === undefined) {
        return { installation: { kind: 'unsupported', reason: `unknown OAR runtime: ${id}` } }
      }
      let installation: InstallationSnapshot
      try {
        installation = runtime.installation === undefined
          ? { kind: 'unsupported', reason: 'this runtime has no installation probe' }
          : await runtime.installation()
      } catch (error) {
        installation = { kind: 'unsupported', reason: messageOf(error) }
      }
      let auth: OarRuntimeAuthState | undefined
      if (installation.kind === 'available' && runtime.authStatus !== undefined) {
        try { auth = mapAuth(await runtime.authStatus(installation, { timeoutMs: 5_000 })) }
        catch (error) { auth = { kind: 'unknown', detail: messageOf(error) } }
      }
      return {
        installation: mapInstallation(id, installation, environment),
        ...(auth === undefined ? {} : { auth }),
        ...(runtime.installLines === undefined ? {} : {
          installLines: runtime.installLines.map(line => ({ line: line.line, description: line.description })),
        }),
      }
    },
    async plan(id, planOptions = {}) {
      const runtime = runtimeOf(registry, id)
      if (runtime === undefined) return unsupportedPlan('unknown_runtime', `unknown OAR runtime: ${id}`)
      if (runtime.installPlan === undefined) return unsupportedPlan('bundled', 'this runtime ships inside omdsh and needs no installer')
      try {
        return mapPlan(await runtime.installPlan({ ...(planOptions.line === undefined ? {} : { line: planOptions.line }) }))
      } catch (error) {
        return unsupportedPlan('unknown', messageOf(error))
      }
    },
    async install(id, installOptions = {}) {
      const runtime = runtimeOf(registry, id)
      if (runtime === undefined) return { kind: 'unsupported', reason: 'unknown_runtime', detail: `unknown OAR runtime: ${id}` }
      if (runtime.install === undefined) return { kind: 'unsupported', reason: 'bundled', detail: 'this runtime ships inside omdsh and needs no installer' }
      try {
        return mapInstallResult(await runtime.install({
          ...(installOptions.line === undefined ? {} : { line: installOptions.line }),
          ...(installOptions.timeoutMs === undefined ? {} : { timeoutMs: installOptions.timeoutMs }),
        }))
      } catch (error) {
        return { kind: 'failed', exitCode: null, output: messageOf(error) }
      }
    },
  }
}

/** Mount the OAR runtime service used by `/settings → External agents (OAR)`. */
export function apply(ctx: Context): void {
  try { configureAntigravityBridge(process.env) } catch { /* Startup keeps working even if the state directory is read-only. */ }
  ctx.provide(OAR_RUNTIME_SERVICE, createOarRuntimeService())
}
