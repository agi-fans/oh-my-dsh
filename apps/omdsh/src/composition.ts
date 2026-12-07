/**
 * Launch environment, config dump, and the flattened patch list boot mounts.
 * Profile discovery and layer order live in `profile.ts`.
 * @module @agi-fans/oh-my-dsh
 */

import {
  loadLayeredEnv,
  renderConfigDump,
  type ConfigDumpLayer,
} from '@deepseek-ai/dsh-app-boot'
import type { LaunchEnvironmentEntry, LaunchEnvironmentSnapshot, LaunchEnvironmentSource } from '@deepseek-ai/dsh-launch-environment'
import { omdshHome } from './config-paths.ts'
import { composeLaunch, NAME } from './profile.ts'

export {
  AUTO_REVIEW_BUNDLE,
  DEFAULT_PROFILE_BUNDLES,
  homePatchPath,
  INSTALL_ANCHOR,
  NAME,
  PRODUCT_BUNDLE,
  PROFILE_NAME,
  PROFILE_PATCH_LABEL,
  WORKTREE_BUNDLE,
} from './profile.ts'

function isDshHomeName(name: string): boolean {
  return process.platform === 'win32' ? name.toUpperCase() === 'DSH_HOME' : name === 'DSH_HOME'
}

/**
 * Materialize the same inherited > project `.env` > home `.env` snapshot
 * that live boot uses, so dump, plugin, and mount see one process environment.
 */
export function prepareLaunchEnvironment(
  cwd: string = process.cwd(),
  warn?: (line: string) => void,
): LaunchEnvironmentSnapshot {
  const configured = process.env.OMDSH_HOME?.trim()
  if (configured === undefined || configured === '') return loadLayeredEnv(NAME, cwd, warn)
  const targetHome = omdshHome(process.env)
  const dshHomeKey = Object.keys(process.env).find(isDshHomeName)
  const previousDshHome = dshHomeKey === undefined ? undefined : process.env[dshHomeKey]
  if (previousDshHome === targetHome) return loadLayeredEnv(NAME, cwd, warn)

  process.env.DSH_HOME = targetHome
  let raw: LaunchEnvironmentSnapshot
  try {
    raw = loadLayeredEnv(NAME, cwd, warn)
  } finally {
    if (dshHomeKey !== undefined) {
      if (dshHomeKey !== 'DSH_HOME') delete process.env.DSH_HOME
      if (previousDshHome === undefined) delete process.env[dshHomeKey]
      else process.env[dshHomeKey] = previousDshHome
    } else {
      delete process.env.DSH_HOME
    }
  }
  const realDshHomeEntry = (sources: readonly LaunchEnvironmentSource[]): LaunchEnvironmentEntry | undefined =>
    previousDshHome !== undefined && sources.includes('process')
      ? { value: previousDshHome, source: 'process' }
      : undefined
  return {
    get: (name: string) => isDshHomeName(name)
      ? realDshHomeEntry(['process'])
      : raw.get(name),
    getFrom: (name: string, sources: readonly LaunchEnvironmentSource[]) => isDshHomeName(name)
      ? realDshHomeEntry(sources)
      : raw.getFrom(name, sources),
  }
}

/** Flattened overlay patches passed to `boot()`. */
export function loadBootPatches(
  cwd: string = process.cwd(),
  environment: NodeJS.ProcessEnv = process.env,
): ConfigDumpLayer['patches'] {
  return composeLaunch(cwd, environment).patches
}

/** Compose the Profile tree the same way `boot()` will mount it. */
export function dumpOmdshConfig(
  cwd: string = process.cwd(),
  environment: NodeJS.ProcessEnv = process.env,
): string {
  const composed = composeLaunch(cwd, environment)
  return renderConfigDump(NAME, composed.rootConfig, composed.layers)
}

/** One labelled stderr line for a failed `--dump-config` or plugin run. */
export function dumpErrorMessage(error: unknown): string {
  const message = error instanceof Error ? error.message : String(error)
  return message.startsWith(NAME + ':') ? message : NAME + ': ' + message
}

/** Write `text` and wait for backpressure so a piped dump is not truncated. */
export async function writeAll(
  stream: Pick<NodeJS.WritableStream, 'write' | 'once' | 'off'>,
  text: string,
): Promise<void> {
  if (text === '') return
  if (stream.write(text)) return
  await new Promise<void>((resolve, reject) => {
    const onDrain = (): void => {
      stream.off('error', onError)
      resolve()
    }
    const onError = (error: Error): void => {
      stream.off('drain', onDrain)
      reject(error)
    }
    stream.once('drain', onDrain)
    stream.once('error', onError)
  })
}
