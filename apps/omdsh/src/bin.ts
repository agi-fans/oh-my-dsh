#!/usr/bin/env node
/**
 * omdsh — command-line entry. Parses flags, applies model/provider
 * overrides to the environment the cordis.yml composition reads, and
 * boots the tree; the mounted runner owns process lifetime after that.
 * @module @agi-fans/oh-my-dsh
 */

import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { parseOmdshArgs } from './args.ts'

/** This app's version, read from its checked-in package.json. */
function readVersion(): string {
  const manifest = JSON.parse(
    readFileSync(fileURLToPath(new URL('../package.json', import.meta.url)), 'utf8'),
  ) as { version?: unknown }
  return typeof manifest.version === 'string' ? manifest.version : '0.0.0'
}

const invocation = parseOmdshArgs(process.argv.slice(2), readVersion())

// CLI flags outrank every layered environment source; the cordis.yml
// rows read these overrides at entry-mount time.
if (invocation.model !== undefined) process.env.OMDSH_MODEL = invocation.model
if (invocation.provider !== undefined) process.env.OMDSH_PROVIDER = invocation.provider

if (invocation.exec !== undefined) {
  const { runExec } = await import('./exec.ts')
  process.exitCode = await runExec(invocation, readVersion())
} else if (invocation.doctor !== undefined) {
  const { runDoctor, formatDoctorReport } = await import('./doctor.ts')
  const { writeAll } = await import('./composition.ts')
  const report = await runDoctor({ version: readVersion() })
  await writeAll(process.stdout, invocation.doctor.json ? JSON.stringify(report) + '\n' : formatDoctorReport(report))
  process.exitCode = report.checks.some(check => check.status === 'failed') ? 1 : 0
} else if (invocation.completions !== undefined) {
  const { generateCompletions } = await import('./completions.ts')
  process.stdout.write(generateCompletions(invocation.completions))
} else if (invocation.plugin) {
  const { dumpErrorMessage, prepareLaunchEnvironment } = await import('./composition.ts')
  const { runPlugin } = await import('./plugin.ts')
  try {
    prepareLaunchEnvironment()
    process.exitCode = await runPlugin(invocation.pluginArgs)
  } catch (error) {
    process.stderr.write(dumpErrorMessage(error) + '\n')
    process.exitCode = 1
  }
} else if (invocation.dumpConfig) {
  const { dumpErrorMessage, dumpOmdshConfig, prepareLaunchEnvironment, writeAll } = await import('./composition.ts')
  try {
    prepareLaunchEnvironment()
    await writeAll(process.stdout, dumpOmdshConfig() + '\n')
  } catch (error) {
    process.stderr.write(dumpErrorMessage(error) + '\n')
    process.exitCode = 1
  }
} else {
  const { runOmdsh } = await import('./boot.ts')
  try {
    await runOmdsh(invocation.prompt, invocation.resume, invocation.env)
  } catch (error) {
    const { credentialsDocumentFailureOf, formatCredentialsFailureGuidance } = await import('./credentials-diagnostic.ts')
    const failure = credentialsDocumentFailureOf(error)
    if (failure !== undefined) {
      process.stderr.write(formatCredentialsFailureGuidance(failure) + '\n')
      process.exitCode = 1
    } else {
      throw error
    }
  }
}
