/** Exercise published profile transactions through the actual omdsh launcher. */
import { spawnTool } from './test-support/pnpm.ts'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { describe, expect, it } from 'vitest'

const appRoot = fileURLToPath(new URL('..', import.meta.url))

describe('runtime plugin management', () => {
  it('installs, mounts, disables, reenables, removes, and edits a live profile', () => {
    const root = mkdtempSync(join(tmpdir(), 'omdsh-plugin-runtime-'))
    const home = join(root, 'home')
    const profile = join(home, 'profiles', 'omdsh')
    const bundle = join(root, 'demo')
    mkdirSync(profile, { recursive: true })
    mkdirSync(bundle)
    writeFileSync(join(profile, 'cordis.patch.yml'), '- id: runner\n  disabled: true\n')
    writeFileSync(join(bundle, 'package.json'), JSON.stringify({ name: 'omdsh-runtime-probe', version: '1.0.0', type: 'module', exports: './index.mjs', dsh: { bundle: { patch: './cordis.patch.yml' } } }))
    writeFileSync(join(bundle, 'index.mjs'), 'export function apply(ctx) { ctx.provide("omdshRuntimeProbe", true) }\n')
    writeFileSync(join(bundle, 'cordis.patch.yml'), '- insert:\n    - id: runtime-probe\n      name: omdsh-runtime-probe\n')
    const script = join(root, 'probe.mts')
    writeFileSync(script, `
import assert from 'node:assert/strict'
import { appendFileSync } from 'node:fs'
import { runOmdsh } from ${JSON.stringify(pathToFileURL(join(appRoot, 'src', 'boot.ts')).href)}
import { pluginSettingsEntries, setSettingsEntry } from ${JSON.stringify(pathToFileURL(join(appRoot, '../../packages/tui/omdsh-tui/src/runtime/plugin-settings.ts')).href)}
const { ctx, shutdown } = await runOmdsh([])
try {
  assert.ok(ctx.get('hmr'), 'HMR activated')
  const manager = ctx.pluginManager
  const forms = pluginSettingsEntries(ctx)
  assert.ok(!forms.some(row => ['tui', 'agent-behavior', 'llm-deepseek', 'llm-pi-ai'].includes(row.id)), 'dedicated and automatic-form-disabled settings stay out of Advanced')
  assert.equal(forms.find(row => row.id === (process.platform === 'win32' ? 'pwsh' : 'bash')).label, 'Shell')
  assert.equal(ctx.get('translator'), undefined)
  assert.ok(![...ctx.loader.entries()].some(entry => entry.options.id === 'tui-command-reasoning'), 'retired reasoning plugin is not mounted')
  assert.ok(!forms.some(row => row.namespace === 'tui-command-reasoning'), 'retired reasoning settings are absent')
  assert.equal(forms.find(row => row.id === 'subagents:settings').section, 'agent')
  assert.ok(!forms.some(row => row.id === 'subagent' || row.id === 'subagent-model-selection-settings'), 'subagent preferences share one staged editor')
  assert.deepEqual(forms.find(row => row.id === 'permission').fields, ['defaultPreset'])
  const presetForm = forms.find(row => row.id === 'agent-preset-registry')
  assert.equal(presetForm?.section, 'general')
  assert.equal(presetForm?.subgroup, 'Session controls')
  assert.deepEqual(presetForm?.fields, ['selectedDefault'])
  const registrySetting = ctx.settings.describe().find(row => row.ns === 'agent-preset-registry')
  const originalPreset = ctx.agentPresets.defaultId
  await ctx.settings.mutate(registrySetting.ns, [{ op: 'set', path: ['selectedDefault'], value: 'cordis' }], registrySetting.revision)
  assert.equal(ctx.agentPresets.defaultId, 'cordis')
  const restoredPreset = ctx.settings.describe().find(row => row.ns === registrySetting.ns)
  await ctx.settings.mutate(registrySetting.ns, [{ op: 'unset', path: ['selectedDefault'] }], restoredPreset.revision)
  assert.equal(ctx.agentPresets.defaultId, originalPreset)

  assert.equal(forms.find(row => row.id === 'integration:codex'), undefined, 'legacy bundle integrations are replaced by OAR')
  assert.ok(forms.some(row => row.id === 'oar:runtimes' && row.section === 'integrations' && row.subgroup === 'Agents' && row.label === 'External agents (OAR)' && /2 of 7 enabled/.test(row.summary ?? '')), 'External agents (OAR) hub entry')
  assert.ok(!forms.some(row => /^oar:(?!runtimes$)/u.test(row.id)), 'OAR runtime detail pages live behind the hub, not in the main list')
  const featureStates = ctx.get('tui')?.featureStates?.()
  assert.equal(featureStates?.['subagent-oar'], true, 'core OAR feature is on by default')
  assert.equal(featureStates?.['subagent-oar-experimental'], false, 'additional OAR runtimes stay off by default')
  if (process.platform === 'darwin' || process.platform === 'win32') {
    const cua = ctx.settings.describe({ redactSecrets: true }).find(row => row.ns === 'ui-cua')
    assert.equal(cua?.value?.enabled, false, 'Computer use stays off by default despite upstream default-on')
  }
  // The advisor was removed with its plugin, so neither its settings section nor
  // its product form may survive the composition.
  assert.equal(forms.find(row => row.id === 'advisor'), undefined)
  assert.equal(ctx.settings.describe({ redactSecrets: true }).find(row => row.ns === 'advisor'), undefined)
  const bundles = await manager.listBundles()
  assert.equal(bundles.find(row => row.name === '@agi-fans/oh-my-dsh').readOnlyReason, 'management-required')
  assert.equal(bundles.find(row => row.name === '@deepseek-ai/dsh-timeline'), undefined, 'Timeline uses the optional feature toggle, not its upstream bundle patch')
  const plugins = await manager.listPlugins()
  assert.ok(plugins.some(row => row.patchId === 'connector-accounts' && row.enabled === true), 'connector account registry mounted')
  assert.ok(plugins.some(row => row.patchId === 'cli-account' && row.enabled === true), 'CLI connector account service mounted')
  assert.ok(plugins.some(row => row.patchId === 'mcp-account' && row.enabled === true), 'MCP connector account service mounted')
  assert.ok(plugins.some(row => row.patchId === 'timeline' && row.moduleName === '@agi-fans/dsh-tui/timeline-runtime' && row.enabled === false), 'Timeline wrapper row ships disabled')
  assert.ok(plugins.some(row => row.patchId === 'deliverable-file-references' && row.enabled === true), 'deliverable-file-references mounted')
  assert.ok(plugins.some(row => row.patchId === 'session-title-llm' && row.moduleName === '@deepseek-ai/dsh-session-title-all-prompts-llm' && row.enabled === true), 'all-prompts title provider mounted by default')
  for (const runtime of ['codex', 'claude']) {
    const id = 'subagent-oar-' + runtime
    assert.ok(plugins.some(row => row.patchId === id && row.moduleName === '@deepseek-ai/dsh-experimental-subagent-oar' && row.enabled === true), id + ' mounts by default')
  }
  for (const runtime of ['antigravity', 'grok', 'kimi', 'opencode', 'pi']) {
    const id = 'subagent-oar-' + runtime
    assert.ok(plugins.some(row => row.patchId === id && row.moduleName === '@deepseek-ai/dsh-experimental-subagent-oar' && row.enabled === false), id + ' stays off by default')
  }
  assert.ok(plugins.some(row => row.patchId === 'tool-subagent-oar' && row.moduleName === '@deepseek-ai/dsh-experimental-tool-subagent-oar' && row.enabled === true), 'OAR subagent tool mounts by default')
  for (const name of [
    '@deepseek-ai/dsh-experimental-auto-review',
    '@deepseek-ai/dsh-experimental-tool-worktree',
  ]) {
    const bundle = bundles.find(row => row.name === name)
    assert.equal(bundle.availability, 'installation', name + ' ships with omdsh')
    assert.equal(bundle.enabled, true, name + ' starts enabled by default')
    assert.equal(bundle.removable, false, name + ' is installation-owned')
    if (name === '@deepseek-ai/dsh-experimental-auto-review') {
      assert.equal(ctx.permissionPresets.names.includes('auto'), true, 'auto preset registered by default')
    }
    assert.equal((await manager.setBundleEnabled(name, false)).application, 'applied')
    assert.equal((await manager.listBundles()).find(row => row.name === name).enabled, false)
    if (name === '@deepseek-ai/dsh-experimental-auto-review') {
      assert.equal(ctx.permissionPresets.names.includes('auto'), false, 'auto preset removed when auto-review is disabled')
    }
    assert.equal((await manager.setBundleEnabled(name, true)).application, 'applied')
    assert.equal((await manager.listBundles()).find(row => row.name === name).enabled, true)
    if (name === '@deepseek-ai/dsh-experimental-auto-review') {
      assert.equal(ctx.permissionPresets.names.includes('auto'), true, 'auto preset restored when auto-review is re-enabled')
    }
  }
  const installed = await manager.installBundle(${JSON.stringify(bundle)})
  assert.equal(installed.application, 'applied', JSON.stringify(installed))
  assert.equal(ctx.get('omdshRuntimeProbe'), true)
  const refreshed = (await manager.listBundles()).find(row => row.name === 'omdsh-runtime-probe')
  assert.equal(refreshed.availability, 'profile', 'installed bundle is immediately readable')
  assert.equal(refreshed.installed, true)
  assert.equal(refreshed.enabled, true)
  assert.equal((await manager.setBundleEnabled('omdsh-runtime-probe', false)).application, 'applied')
  assert.equal(ctx.get('omdshRuntimeProbe'), undefined)
  assert.equal((await manager.setBundleEnabled('omdsh-runtime-probe', true)).application, 'applied')
  assert.equal(ctx.get('omdshRuntimeProbe'), true)
  const section = ctx.settings.describe({ redactSecrets: true }).find(row => row.ns === 'agent-loop')
  assert.ok(section)
  await ctx.settings.mutate(section.ns, [{ op: 'set', path: ['maxParallelToolCalls'], value: 3 }], section.revision)
  const updated = ctx.settings.describe().find(row => row.ns === section.ns)
  assert.equal(updated.value.maxParallelToolCalls, 3)
  await assert.rejects(ctx.settings.mutate(section.ns, [{ op: 'set', path: ['maxParallelToolCalls'], value: 4 }], section.revision), /changed|revision/i)
  await ctx.settings.mutate(section.ns, [{ op: 'unset', path: ['maxParallelToolCalls'] }], updated.revision)
  assert.equal(ctx.settings.describe().find(row => row.ns === section.ns).value.maxParallelToolCalls, section.base.maxParallelToolCalls)
  const selection = ctx.settings.describe().find(row => row.ns === 'subagent-model-selection-settings')
  assert.ok(selection, 'published model-selection settings mounted')
  await ctx.settings.update(selection.ns, { allowedModels: [{ provider: 'deepseek-official', model: 'deepseek-flash' }], enabled: true }, selection.revision)
  assert.deepEqual(ctx.subagentModelSelection.allowedRoutes(), [{ provider: 'deepseek-official', model: 'deepseek-flash' }])
  assert.equal((await manager.removeBundle('omdsh-runtime-probe')).application, 'applied')
  assert.equal(ctx.get('omdshRuntimeProbe'), undefined)
  assert.ok(!(await manager.listBundles()).some(row => row.name === 'omdsh-runtime-probe'))
  appendFileSync(${JSON.stringify(join(profile, 'cordis.patch.yml'))}, '- id: tool-web\\n  disabled: true\\n')
  let watched = false
  const deadline = Date.now() + 12_000
  while (Date.now() < deadline) {
    if ((await manager.listPlugins()).find(row => row.patchId === 'tool-web')?.enabled === false) { watched = true; break }
    await new Promise(resolve => setTimeout(resolve, 100))
  }
  assert.ok(watched, 'profile patch watcher applies a hand edit')
  // The interactive host redirects console output into its log; emit the probe
  // marker on stdout so this launcher-level assertion still observes completion.
  process.stdout.write('RUNTIME_MANAGEMENT_OK\\n')
} finally { await shutdown.shutdown(0) }
`)
    try {
      const result = spawnTool(process.execPath, [join(appRoot, 'node_modules', 'tsx', 'dist', 'cli.mjs'), script], {
        cwd: appRoot, encoding: 'utf8', timeout: 120_000,
        env: { ...process.env, OMDSH_HOME: home, NO_COLOR: '1' },
      })
      const output = (result.stdout ?? '') + (result.stderr ?? '')
      expect(result.status, output.slice(-6000)).toBe(0)
      expect(output).toContain('RUNTIME_MANAGEMENT_OK')
      expect(output).not.toContain('did not activate')
    } finally { rmSync(root, { recursive: true, force: true }) }
  }, 130_000)
})
