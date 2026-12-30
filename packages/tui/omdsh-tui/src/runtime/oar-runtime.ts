/** Runtime availability, installation, and login contracts for OAR-backed external subagents. */

/** One installation observation reported by OAR's runtime probe. */
export type OarRuntimeInstallation =
  | { readonly kind: 'available'; readonly via: 'executable'; readonly command: string; readonly version?: string }
  | { readonly kind: 'available'; readonly via: 'bundled' }
  | { readonly kind: 'not_found' }
  | { readonly kind: 'unsupported'; readonly reason: string }

/** Local read-only sign-in state when the selected runtime exposes a status query. */
export interface OarRuntimeAuthState {
  readonly kind: 'logged_in' | 'logged_out' | 'unknown'
  readonly account?: string
  readonly method?: string
  readonly detail?: string
}

/** One parallel release line offered by a runtime's vendor installer. */
export interface OarRuntimeInstallLine {
  readonly line: string
  readonly description: string
}

/** A runtime's current machine state before delegation. */
export interface OarRuntimeInspection {
  readonly installation: OarRuntimeInstallation
  readonly auth?: OarRuntimeAuthState
  readonly installLines?: readonly OarRuntimeInstallLine[]
}

/** What the vendor installer would run on this machine, read without running it. */
export type OarRuntimeInstallPlan =
  | { readonly kind: 'plan'; readonly steps: readonly string[]; readonly source: string }
  | {
    readonly kind: 'unsupported'
    readonly reason: string
    readonly detail?: string
    readonly steps?: readonly string[]
    readonly source?: string
  }

/** Result of running the vendor installer and re-probing the runtime. */
export type OarRuntimeInstallOutcome =
  | { readonly kind: 'installed'; readonly version?: string; readonly line?: string; readonly output: string }
  | { readonly kind: 'already_installed'; readonly version?: string; readonly line?: string }
  | { readonly kind: 'failed'; readonly exitCode: number | null; readonly output: string }
  | {
    readonly kind: 'unsupported'
    readonly reason: string
    readonly detail?: string
    readonly steps?: readonly string[]
    readonly source?: string
  }

/** Service provided by the omdsh composition for inspecting and installing OAR runtimes. */
export interface OarRuntimeService {
  inspect(id: string): Promise<OarRuntimeInspection>
  plan(id: string, options?: { readonly line?: string }): Promise<OarRuntimeInstallPlan>
  install(id: string, options?: { readonly line?: string; readonly timeoutMs?: number }): Promise<OarRuntimeInstallOutcome>
}

/** Context service key used by the omdsh OAR runtime service. */
export const OAR_RUNTIME_SERVICE = 'oarRuntimes'
