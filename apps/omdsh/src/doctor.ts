/** Read-only launch diagnostics. Parsing never evaluates config or imports configured plugins. */

import { accessSync, constants, existsSync, readFileSync, statSync } from 'node:fs'
import { homedir } from 'node:os'
import { delimiter, join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import {
  bundlePatchPaths, composeEntries, createRuntimeResolution, evaluatePluginCompatibility,
  loadOptionalPatches, loadOverlayPatches, readProfileCompatibility, readProfileManifest,
  resolveBundleDir, resolvePluginResource, resolveProfileDir, PROFILE_PATCH_FILENAME,
  type Profile, type ProfileLayer,
} from '@deepseek-ai/dsh-app-boot'
import { CREDENTIALS_FILENAME, parseCredentialsDocument } from '@deepseek-ai/dsh-credentials-local'
import {
  credentialsDocumentFailureOf,
  formatCredentialsDoctorRemedy,
  formatCredentialsIssue,
} from './credentials-diagnostic.ts'
import { imageProtocol } from '@agi-fans/dsh-tui'
import { prepareLaunchEnvironment } from './composition.ts'
import { omdshHome } from './config-paths.ts'
import { findAntigravityCli, findExecutableOnPath } from './oar-antigravity.ts'
import {
  formatDeepSeekImageLimitDiagnostic,
  inspectDeepSeekImageLimits,
} from './deepseek-config-migration.ts'
import { DEFAULT_PROFILE_BUNDLES, INSTALL_ANCHOR, NAME, PRODUCT_BUNDLE, PROFILE_NAME } from './profile.ts'
import { loadLspPatches } from './lsp-config.ts'
import { loadMcpPatches } from './mcp-config.ts'

export type DoctorStatus = 'ok' | 'failed' | 'not-checked' | 'not-configured'
export interface DoctorCheck {
  id: string
  status: DoctorStatus
  summary: string
  remedy?: string
}
export interface DoctorReport {
  schemaVersion: 1
  version: string
  checks: DoctorCheck[]
}
export interface DoctorOptions {
  version: string
  cwd?: string
  environment?: NodeJS.ProcessEnv
  nodeVersion?: string
  platform?: NodeJS.Platform
  tty?: boolean
  installAnchor?: string
}

function object(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function literal(value: unknown): value is string {
  return typeof value === 'string' && !value.includes('${') && !/[\u0000-\u001f\u007f]/u.test(value)
}

/** Resolve a binary without invoking it, including Windows PATHEXT and relative server commands. */
export function executableAvailable(command: string, cwd: string, environment: NodeJS.ProcessEnv, platform: NodeJS.Platform): boolean {
  const hasPath = /[/\\]/u.test(command)
  const bases = hasPath ? [resolve(cwd, command)] : (environment.PATH ?? environment.Path ?? '').split(platform === 'win32' ? ';' : delimiter)
    .filter(Boolean).map(directory => resolve(cwd, directory, command))
  const extensions = platform === 'win32' && !/\.[^/\\]+$/u.test(command)
    ? ['', ...(environment.PATHEXT ?? '.COM;.EXE;.BAT;.CMD').split(';').map(extension => extension.toLowerCase())]
    : ['']
  return bases.some(base => extensions.some(extension => {
    try {
      const path = base + extension
      if (!statSync(path).isFile()) return false
      accessSync(path, platform === 'win32' ? constants.F_OK : constants.X_OK)
      return true
    } catch { return false }
  }))
}

/** Strict SemVer 2.0.0 check matching `engines.node` (`^24.22.3 || >=26.13.1`). */
const SEMVER_PATTERN = /^v?(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-((?:0|[1-9]\d*|\d*[A-Za-z-][0-9A-Za-z-]*)(?:\.(?:0|[1-9]\d*|\d*[A-Za-z-][0-9A-Za-z-]*))*))?(?:\+([0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*))?$/u

export function nodeSupported(version: string): boolean {
  const match = SEMVER_PATTERN.exec(version.trim())
  if (match === null) return false
  // Prerelease versions do not satisfy a release range (`^24.22.3 || >=26.13.1`);
  // build metadata (`+...`) is ignored per SemVer 2.0.0.
  if (match[4] !== undefined) return false
  const major = Number(match[1])
  const minor = Number(match[2])
  const patch = Number(match[3])
  if (major === 24) return minor > 22 || (minor === 22 && patch >= 3)
  if (major === 26) return minor > 13 || (minor === 13 && patch >= 1)
  return major > 26
}

/** Reports only local facts. A successful check never implies model, MCP or LSP connectivity. */
export async function runDoctor(options: DoctorOptions): Promise<DoctorReport> {
  const cwd = resolve(options.cwd ?? process.cwd())
  const environment = options.environment ?? process.env
  const platform = options.platform ?? process.platform
  const anchor = options.installAnchor ?? INSTALL_ANCHOR
  const checks: DoctorCheck[] = []
  const add = (id: string, status: DoctorStatus, summary: string, remedy?: string): void => {
    checks.push({ id, status, summary, ...(remedy === undefined ? {} : { remedy }) })
  }
  if (options.environment === undefined) {
    try {
      let warnings = false
      prepareLaunchEnvironment(cwd, () => { warnings = true })
      add('environment', warnings ? 'failed' : 'ok', warnings ? 'An environment layer reported a configuration problem.' : 'Launch environment layers were read. Values are never reported.', 'Repair project or Harness-home .env; bootstrap-only variables belong in the launching environment.')
    } catch { add('environment', 'failed', 'Launch environment layers could not be loaded.', 'Repair project or Harness-home .env; bootstrap-only variables belong in the launching environment.') }
  }
  const home = omdshHome(environment)
  const nodeVersion = options.nodeVersion ?? process.versions.node
  add('node', nodeSupported(nodeVersion) ? 'ok' : 'failed', `Node.js ${nodeVersion}`, 'Use Node.js 24.22.3+ on the 24.x line, or 26.13.1+.')
  try {
    if (!statSync(cwd).isDirectory()) throw new Error('not a directory')
    accessSync(cwd, constants.R_OK)
    add('workspace', 'ok', 'Working directory is readable.')
  } catch { add('workspace', 'failed', 'Working directory is unavailable.', 'Launch omdsh from a readable directory.') }
  const shell = platform === 'win32' ? 'pwsh' : 'bash'
  add('shell', executableAvailable(shell, cwd, environment, platform) ? 'ok' : 'failed',
    `${shell} executable lookup. No shell was started.`, `Install ${shell} and add it to PATH.`)

  const dir = resolveProfileDir(PROFILE_NAME, home)
  const profile: Profile = { name: PROFILE_NAME, dir, layers: [], patchPath: join(dir, PROFILE_PATCH_FILENAME), patches: [], skippedBundles: [] }
  let bundles: string[] = []
  let profileReadable = true
  if (!existsSync(join(dir, 'package.json'))) {
    bundles = [...DEFAULT_PROFILE_BUNDLES]
    add('profile', 'not-configured', 'Profile is not initialized; shipped defaults are inspected.', 'Start omdsh to initialize the Profile.')
  } else {
    try {
      const manifest = readProfileManifest(NAME, dir)
      const selected: unknown = manifest.dsh?.profile?.bundles ?? []
      if (!Array.isArray(selected) || selected.some(name => !literal(name) || !/^(?:@[a-z0-9._-]+\/)?[a-z0-9._-]+$/iu.test(name))) throw new Error('invalid bundles')
      bundles = selected as string[]
      add('profile', 'ok', 'Profile manifest is readable. No files were modified.')
    } catch {
      profileReadable = false
      add('profile', 'failed', 'Profile manifest cannot be read or has an invalid bundle list.', 'Repair profiles/omdsh/package.json in the Harness home.')
    }
  }
  // Live boot restores the product bundle first. Compute that order without its write-back.
  bundles = [PRODUCT_BUNDLE, ...bundles.filter(name => name !== PRODUCT_BUNDLE)]
  const compatibility = readProfileCompatibility(dir)
  add('compatibility', compatibility.rewritable ? 'ok' : 'failed', compatibility.rewritable
    ? 'Profile compatibility records are valid.' : 'Profile compatibility records contain rejected entries.',
  'Repair profiles/omdsh/compatibility.json; doctor never grants exemptions.')
  for (const [index, packageName] of bundles.entries()) {
    try {
      const packageDir = resolveBundleDir(NAME, packageName, anchor, dir)
      const manifest = readProfileManifest(NAME, packageDir)
      const bundle = manifest.dsh?.bundle
      if (bundle === undefined) throw new Error('no bundle')
      const issue = evaluatePluginCompatibility(manifest, compatibility.exemptions)
      if (issue !== undefined && !issue.exempted) throw new Error('incompatible bundle')
      const patchPaths = bundlePatchPaths(packageDir, bundle)
      const layer: ProfileLayer = { packageName, packageDir, patchPaths, patches: patchPaths.flatMap(path => loadOverlayPatches(NAME, path)) }
      profile.layers.push(layer)
      add(`bundle:${index}`, 'ok', `${packageName}: bundle patches are readable${issue?.exempted === true ? ' with an explicit compatibility exemption' : ''}.`)
    } catch {
      profile.skippedBundles.push({ packageName, reason: 'Bundle resolution, compatibility or patch parsing failed.' })
      add(`bundle:${index}`, 'failed', `${packageName}: bundle cannot be loaded.`, 'Repair its installation, patch files or DSH version compatibility in /settings → Integrations.')
    }
  }
  const layers = profile.layers.map(layer => layer.patches)
  for (const [id, path] of [['profile-patch', profile.patchPath], ['home-patch', join(home, PROFILE_PATCH_FILENAME)]] as const) {
    try {
      const patches = loadOptionalPatches(NAME, path)
      if (patches !== undefined) layers.push(patches)
      if (id === 'profile-patch') profile.patches = patches ?? []
      add(id, patches === undefined ? 'not-configured' : 'ok', patches === undefined ? 'No user patch layer.' : 'Patch syntax is valid; expressions were not evaluated.')
    } catch { add(id, 'failed', 'Patch layer cannot be read or parsed.', `Repair ${id === 'profile-patch' ? 'profiles/omdsh/' : ''}cordis.patch.yml in the Harness home.`) }
  }
  try {
    const patches = loadMcpPatches(cwd, environment)
    layers.push(patches)
    add('mcp-config', patches.length === 0 ? 'not-configured' : 'ok', patches.length === 0 ? 'No enabled native MCP servers.' : 'Native MCP configuration is valid.')
  } catch { add('mcp-config', 'failed', 'Native MCP configuration cannot be read or parsed.', 'Repair mcp.json in the Harness home or project .dsh directory.') }
  try {
    const patches = loadLspPatches(cwd, environment)
    layers.push(patches)
    add('lsp-config', patches.length === 0 ? 'not-configured' : 'ok', patches.length === 0 ? 'No enabled native language servers.' : 'Native LSP configuration is valid.')
  } catch { add('lsp-config', 'failed', 'Native LSP configuration cannot be read or parsed.', 'Repair lsp.json in the Harness home or project .dsh directory.') }

  let entries: ReturnType<typeof composeEntries> = []
  try {
    let warnings = false
    entries = composeEntries(layers, () => { warnings = true })
    add('composition', warnings ? 'failed' : 'ok', warnings ? 'Some patches were rejected.' : 'Plugin rows composed. Config schemas and dynamic expressions were not checked.', 'Inspect omdsh --dump-config and repair rejected patch targets.')
  } catch { add('composition', 'failed', 'Plugin rows could not be composed.', 'Repair the bundle or user patch layers.') }
  if (!profileReadable || checks.some(check => check.status === 'failed' && /^(?:bundle:|.*-patch|mcp-config|lsp-config)$/u.test(check.id))) {
    add('composition-coverage', 'not-checked', 'Only readable layers were inspected; this is not the complete launch composition.')
  }
  const deepSeekImageFindings = inspectDeepSeekImageLimits(entries.length > 0 ? entries : layers.flat())
  const imageLimitFailures = deepSeekImageFindings
    .filter(finding => finding.kind === 'legacy-oversize' || finding.kind === 'legacy-invalid' || finding.kind === 'target-oversize' || finding.kind === 'target-invalid')
    .map(formatDeepSeekImageLimitDiagnostic)
    .filter((message): message is string => message !== undefined)
  const dynamicImageNotices = deepSeekImageFindings
    .filter(finding => finding.kind === 'dynamic-expression')
    .map(formatDeepSeekImageLimitDiagnostic)
    .filter((message): message is string => message !== undefined)
  if (imageLimitFailures.length > 0) {
    add('deepseek-image-limit', 'failed', imageLimitFailures[0]!, 'Set imageTargetBytes to a positive integer no greater than 33554432 in cordis.patch.yml.')
  } else if (dynamicImageNotices.length > 0) {
    add('deepseek-image-limit', 'not-checked', dynamicImageNotices[0]!, 'Ensure dynamic !!js image limit expressions resolve to imageTargetBytes (a positive integer no greater than 33554432).')
  }
  let pluginIndex = 0
  const oarRows: { runtime: string; config: Record<string, unknown> }[] = []
  try {
    const resolution = await createRuntimeResolution({ installAnchor: anchor, home, ...(profileReadable && existsSync(join(dir, 'package.json')) ? { profile } : {}) })
    const packages = new Map(resolution.entries.map(entry => [entry.name, entry.packageDir]))
    for (const name of resolution.localPackageNames) {
      if (!packages.has(name)) packages.set(name, resolveBundleDir(NAME, name, anchor, dir))
    }
    for (const root of resolution.linkedRoots) if (!packages.has(root.name)) packages.set(root.name, root.realPath)
    const visit = (rows: typeof entries): void => {
      for (const entry of rows) {
        if (entry.disabled === true) continue
        if (Array.isArray(entry.group)) visit(entry.group)
        if (typeof entry.name !== 'string') continue
        const root = entry.name.match(/^((?:@[a-z0-9._-]+\/)?[a-z0-9._-]+)(?:\/.*)?$/iu)?.[1]
        const packageDir = root === undefined ? undefined : packages.get(root)
        const id = `plugin:${pluginIndex++}`
        if (packageDir === undefined) {
          add(id, root === undefined ? 'not-checked' : 'failed', root === undefined ? 'A relative or dynamic plugin path requires live Loader resolution.' : `${root}: package is unavailable.`, 'Check the plugin installation in /settings → Integrations.')
          continue
        }
        try {
          const path = resolvePluginResource(entry.name, pathToFileURL(join(packageDir, 'package.json')).href)
          if (!statSync(path).isFile()) throw new Error('missing module')
          const manifest = readProfileManifest(NAME, packageDir)
          const issue = evaluatePluginCompatibility(manifest, compatibility.exemptions)
          add(id, issue !== undefined && !issue.exempted ? 'failed' : 'ok', `${root}: entry file and DSH peer compatibility checked; plugin was not started.`,
            'Check the installed package exports and DSH peer requirements.')
        } catch { add(id, 'failed', `${root}: entry file or DSH peer compatibility check failed.`, 'Repair the plugin installation or version in /settings → Integrations.') }
        const config = object(entry.config) ? entry.config : {}
        if (root === '@deepseek-ai/dsh-mcp-client') checkServer(config, `mcp:${pluginIndex}`, cwd)
        if (root === '@deepseek-ai/dsh-lsp-stdio' && object(config.servers)) {
          for (const server of Object.values(config.servers)) if (object(server)) checkServer(server, `lsp:${pluginIndex++}`, cwd)
        }
        if (root === '@deepseek-ai/dsh-experimental-subagent-oar' && typeof config.runtime === 'string') {
          oarRows.push({ runtime: config.runtime, config })
        }
      }
    }
    visit(entries)
  } catch { add('plugins', 'failed', 'The package resolution inventory could not be read.', 'Repair the installation or Profile package manifest.') }
  checkOarRuntimes()

  function checkServer(config: Record<string, unknown>, id: string, defaultCwd: string): void {
    const envIsLiteral = config.env === undefined || object(config.env) && Object.values(config.env).every(literal)
    if (typeof config.command === 'string' && literal(config.command) && (config.cwd === undefined || literal(config.cwd)) && envIsLiteral) {
      const serverEnv = { ...environment, ...(object(config.env) ? config.env as Record<string, string> : {}) }
      const serverCwd = typeof config.cwd === 'string' ? resolve(defaultCwd, config.cwd) : defaultCwd
      add(`${id}:executable`, executableAvailable(config.command, serverCwd, serverEnv, platform) ? 'ok' : 'failed', 'Server executable lookup; no process was started.', 'Install the configured server command and check its cwd and PATH.')
    } else add(`${id}:executable`, 'not-checked', 'Remote transport or dynamic command requires live runtime checks.')
    add(`${id}:connection`, 'not-checked', 'Server connectivity and protocol initialization were not checked.')
  }

  function checkOarRuntimes(): void {
    const userHome = platform === 'win32' ? (environment.USERPROFILE || homedir()) : (environment.HOME || homedir())
    const binaries: Record<string, { envVar: string; command: string; fallbacks: (userHome: string) => string[] }> = {
      codex: { envVar: 'OAR_CODEX_BIN', command: 'codex', fallbacks: homeDir => [join(homeDir, '.local', 'bin', 'codex')] },
      claude: { envVar: 'OAR_CLAUDE_BIN', command: 'claude', fallbacks: homeDir => [join(homeDir, '.local', 'bin', platform === 'win32' ? 'claude.exe' : 'claude')] },
      grok: { envVar: 'OAR_GROK_BIN', command: 'grok', fallbacks: homeDir => [join(homeDir, '.grok', 'bin', platform === 'win32' ? 'grok.exe' : 'grok')] },
      kimi: { envVar: 'OAR_KIMI_BIN', command: 'kimi', fallbacks: homeDir => [join(homeDir, '.kimi-code', 'bin', platform === 'win32' ? 'kimi.exe' : 'kimi')] },
      opencode: { envVar: 'OAR_OPENCODE_BIN', command: 'opencode', fallbacks: homeDir => [join(homeDir, '.opencode', 'bin', platform === 'win32' ? 'opencode.exe' : 'opencode')] },
    }
    const seen = new Set<string>()
    for (const row of oarRows) {
      if (seen.has(row.runtime)) continue
      seen.add(row.runtime)
      const id = `oar-runtime:${row.runtime}`
      if (row.runtime === 'pi') {
        add(id, 'ok', 'Pi uses the bundled SDK; no executable lookup was performed.')
        continue
      }
      const literalEnv = object(row.config.env)
        ? Object.fromEntries(Object.entries(row.config.env as Record<string, unknown>).filter(([, value]) => typeof value === 'string'))
        : {}
      const probeEnv: NodeJS.ProcessEnv = { ...environment, ...(literalEnv as Record<string, string>) }
      if (row.runtime === 'antigravity') {
        const pinned = probeEnv.OAR_ANTIGRAVITY_BIN
        if (pinned !== undefined && pinned !== '') {
          const present = executableAvailable(pinned, cwd, probeEnv, platform)
          add(id, present ? 'ok' : 'not-configured', present ? 'Antigravity uses OAR_ANTIGRAVITY_BIN; no process was started.' : 'OAR_ANTIGRAVITY_BIN does not name an executable.', 'Point OAR_ANTIGRAVITY_BIN at a runnable ACP server or remove it to use the agy CLI bridge.')
          continue
        }
        const legacy = findExecutableOnPath(platform === 'win32' ? 'agy_acp_server.exe' : 'agy_acp_server.par', probeEnv, platform, cwd)
        if (legacy !== undefined) {
          add(id, 'ok', 'Legacy Antigravity ACP server found on PATH; no process was started.')
          continue
        }
        const agy = findAntigravityCli(probeEnv, platform, { home: userHome })
        if (agy !== undefined) {
          add(id, 'ok', 'Antigravity CLI (agy) found; omdsh will bridge it to the OAR ACP probe at launch.')
        } else {
          add(id, 'not-configured', 'Antigravity is enabled for OAR but neither agy nor agy_acp_server.par was found.', 'Install the Antigravity CLI (agy) and sign in, or provide agy_acp_server.par / OAR_ANTIGRAVITY_BIN.')
        }
        continue
      }
      const spec = binaries[row.runtime]
      if (spec === undefined) {
        add(id, 'not-checked', `Unknown OAR runtime id "${row.runtime}"; no executable lookup was performed.`)
        continue
      }
      const override = probeEnv[spec.envVar]
      if (override !== undefined && override !== '') {
        const present = executableAvailable(override, cwd, probeEnv, platform)
        add(id, present ? 'ok' : 'not-configured', present ? `OAR runtime ${row.runtime} uses ${spec.envVar}; no process was started.` : `${spec.envVar} does not name an executable.`, `Install ${row.runtime} or fix ${spec.envVar}.`)
        continue
      }
      const present = executableAvailable(spec.command, cwd, probeEnv, platform)
        || spec.fallbacks(userHome).some(path => executableAvailable(path, cwd, probeEnv, platform))
      if (present) {
        add(id, 'ok', `OAR runtime ${row.runtime}: executable lookup only; no process was started.`)
      } else {
        add(id, 'not-configured', `OAR runtime ${row.runtime} is enabled but ${spec.command} was not found.`, `Install ${row.runtime} and sign in, then recheck in /settings → Plugins → Agents → External agents (OAR).`)
      }
    }
  }

  const credentials = entries.find(entry => entry.id === 'credentials' && entry.disabled !== true)
  const config = object(credentials?.config) ? credentials.config : {}
  if (credentials === undefined) {
    add('credentials', 'not-configured', 'The default managed credentials provider is not active. Its store was not read.')
  } else if (credentials.name !== '@deepseek-ai/dsh-credentials-local') {
    add('credentials', 'not-checked', 'A different credentials provider requires its own runtime checks.')
  } else if (config.path !== undefined && !literal(config.path) || config.dshHome !== undefined && !literal(config.dshHome)) {
    add('credentials', 'not-checked', 'Dynamic credential store location requires live runtime resolution.')
    checkCredentialStore(join(home, CREDENTIALS_FILENAME), 'default-credentials', 'Default managed credentials document')
  } else {
    const store = typeof config.path === 'string' ? resolve(cwd, config.path) : join(typeof config.dshHome === 'string' ? resolve(cwd, config.dshHome) : home, CREDENTIALS_FILENAME)
    checkCredentialStore(store, 'credentials', 'Managed credentials document')
  }
  function checkCredentialStore(store: string, id: string, label: string): void {
    try {
      if (!existsSync(store)) {
        add(id, 'not-configured', `${label} is absent.`)
        return
      }
      if (platform !== 'win32' && (statSync(store).mode & 0o077) !== 0) {
        add(id, 'failed', `${label} at ${store} has unsafe permissions.`, `Restrict permissions to the owner (chmod 600 "${store}").`)
        return
      }
      const document = parseCredentialsDocument(readFileSync(store, 'utf8'), store)
      add(id, 'ok', `${label} is valid (${document.refs.size} references, ${document.records.size} records). Values are never reported.`)
    } catch (error) {
      const failure = credentialsDocumentFailureOf(error)
      if (failure !== undefined) {
        add(id, 'failed', `${label} at ${failure.path} is invalid (${formatCredentialsIssue(failure.issue)}).`, formatCredentialsDoctorRemedy(failure.path))
        return
      }
      add(id, 'failed', `${label} at ${store} could not be read.`, formatCredentialsDoctorRemedy(store))
    }
  }
  add('deepseek-env', environment.DEEPSEEK_API_KEY?.trim() ? 'ok' : 'not-configured', environment.DEEPSEEK_API_KEY?.trim()
    ? 'DEEPSEEK_API_KEY is present in the launch environment. It was not authenticated.'
    : 'No DEEPSEEK_API_KEY in the launch environment. A configured credential store or another provider may supply authentication.')
  add('model-auth', 'not-checked', 'No model request or native-agent login check was performed. Configure and verify the selected provider in /model or /auth.')
  add('terminal', (options.tty ?? (process.stdin.isTTY === true && process.stdout.isTTY === true)) ? 'ok' : 'not-checked',
    (options.tty ?? (process.stdin.isTTY === true && process.stdout.isTTY === true)) ? 'Interactive stdin and stdout are attached.' : 'No interactive terminal attached.')
  add('terminal-capabilities', 'not-checked', 'Program status, images and clipboard require interactive terminal checks. No terminal probes were sent.')
  const images = imageProtocol(environment)
  add('terminal-images', images === undefined ? 'not-configured' : 'ok',
    images === undefined
      ? 'No inline image protocol was detected for this terminal.'
      : `Inline images use the ${images} protocol.`,
    images === undefined ? 'Set OMDSH_IMAGE_PROTOCOL=kitty (or iterm2) when the terminal supports inline images.' : undefined)
  return { schemaVersion: 1, version: options.version, checks }
}

export function formatDoctorReport(report: DoctorReport): string {
  const lines = [`omdsh ${report.version} · doctor`, 'Read-only checks; no plugins, servers or model requests were started.', '']
  const healthyPlugins = report.checks.filter(check => check.id.startsWith('plugin:') && check.status === 'ok').length
  for (const check of report.checks) {
    if (check.id.startsWith('plugin:') && check.status === 'ok') continue
    lines.push(`[${check.status}] ${check.id}: ${check.summary}`)
    if ((check.status === 'failed' || check.status === 'not-configured') && check.remedy !== undefined) lines.push(`  Fix: ${check.remedy}`)
  }
  if (healthyPlugins > 0) lines.push(`[ok] plugins: ${healthyPlugins} plugin entry files and DSH peer requirements checked; none started.`)
  const failures = report.checks.filter(check => check.status === 'failed').length
  lines.push('', `${failures} failed checks. Unchecked capabilities are not proof of working connections.`, '')
  return lines.join('\n')
}
