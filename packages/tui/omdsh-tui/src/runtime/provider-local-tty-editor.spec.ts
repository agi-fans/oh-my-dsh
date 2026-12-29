import { chmodSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import { Context } from '@deepseek-ai/cordis'
import { copyToClipboard } from '../input/clipboard.ts'
import { LocalTui } from './provider-local.ts'
import { pluginSettingsEntries } from './plugin-settings.ts'
import { stripAnsi } from '../chrome/width.ts'
import { FakeTerminal, ScrollingTerminal, emulatedScreenRows, ev, flushAsyncPaste, press } from '../test-support/provider-local.ts'

describe('LocalTui (tty)', () => {
  it('settings audit: keeps feature values unchanged when their patch cannot be written', async () => {
    const directory = mkdtempSync(join(tmpdir(), 'omdsh-feature-failure-'))
    const term = new ScrollingTerminal(100, 24), tui = new LocalTui(term, 'm', false, 'dark', copyToClipboard, { featurePatch: directory })
    try {
      press(term, '/settings\r\t\x1b[C'); await flushAsyncPaste()
      expect(term.visible().join('\n')).toContain('Feature toggles were not saved')
      press(term, '\x1b[27u'); await flushAsyncPaste()
      expect(term.visible().find(row => row.includes('Record file changes'))).toMatch(/\bon\b/u)
    } finally { await tui.dispose(); rmSync(directory, { recursive: true, force: true }) }
  })

  it.runIf(process.platform !== 'win32' && process.getuid?.() !== 0)('settings audit: preserves an unreadable but writable Profile patch', async () => {
    const directory = mkdtempSync(join(tmpdir(), 'omdsh-feature-read-failure-')), path = join(directory, 'cordis.patch.yml')
    const original = '# keep custom settings\n- id: custom-plugin\n  disabled: true\n'
    writeFileSync(path, original); chmodSync(path, 0o200)
    const term = new ScrollingTerminal(100, 24), tui = new LocalTui(term, 'm', false, 'dark', copyToClipboard, { featurePatch: path })
    try {
      press(term, '/settings\r\t\x1b[C'); await flushAsyncPaste()
      chmodSync(path, 0o600)
      expect(readFileSync(path, 'utf8')).toBe(original)
      expect(term.visible().join('\n')).toContain('Feature toggles were not saved')
    } finally { await tui.dispose(); chmodSync(path, 0o600); rmSync(directory, { recursive: true, force: true }) }
  })

  it('serializes inline writes, shows only observed values, and refreshes after a rejected write', async () => {
    const term = new ScrollingTerminal(80, 24)
    const tui = new LocalTui(term, 'm', false)
    let value = 'On', revision = 7
    const settled = Promise.withResolvers<void>()
    const entries = () => [{ id: 'advisor', label: 'Advisor', description: 'Consultations', section: 'integrations' as const,
      inline: { path: ['allowModelConsultations'], value, revision, choices: [{ label: 'On', value: 'true' }, { label: 'Off', value: 'false' }] } }]
    const set = vi.fn(async (entry, choice, signal) => {
      expect(entry.inline.revision).toBe(7)
      expect(choice).toBe('false')
      expect(signal.aborted).toBe(false)
      await settled.promise
      value = 'Off'; revision++
      throw new Error('Configuration changed')
    })
    const unbind = tui.bindPluginSettings({ entries, edit: async () => {}, set })
    try {
      press(term, '/settings\r\t\x1b[C')
      await flushAsyncPaste()
      expect(set).toHaveBeenCalledTimes(1)
      expect(term.visible().join('\n')).toContain('On')
      press(term, '\x1b[C')
      await flushAsyncPaste()
      expect(set).toHaveBeenCalledTimes(1)
      settled.resolve()
      await flushAsyncPaste()
      expect(term.visible().join('\n')).toContain('Configuration changed')
      press(term, '\r')
      await flushAsyncPaste()
      expect(term.visible().join('\n')).toContain('❯ Advisor')
      expect(term.visible().join('\n')).toContain('Off')
      expect(term.captured).toContain('Configuration changed')
      expect(tui.prefs()).not.toHaveProperty('allowModelConsultations')
    } finally { settled.resolve(); await unbind(); tui.dispose() }
  })

  it('returns to the same product row when a settings edit changes available categories', async () => {
    const term = new ScrollingTerminal(80, 24)
    const tui = new LocalTui(term, 'm', false)
    let updated = false
    const entries = () => [
      ...(updated ? [{ id: 'child-models', label: 'Subagent models', description: 'Child model selection', section: 'agent' as const }] : []),
      { id: 'advisor', label: 'Advisor', description: 'Consultations', section: 'integrations' as const },
    ]
    const unbind = tui.bindPluginSettings({ entries, edit: async (_id, signal) => {
      await tui.prompt({ title: 'Advisor', question: 'Model consultations', options: [{ label: 'Off' }], allowCustom: false, signal })
      updated = true
    } })
    try {
      press(term, '/settings\r\t\r')
      await flushAsyncPaste()
      press(term, '\x1b[27u')
      await flushAsyncPaste()
      const screen = term.visible().join('\n')
      expect(screen).toContain('● Plugins')
      expect(screen).toContain('❯ Advisor')
      expect(screen).not.toContain('❯ Subagent models')
    } finally { await unbind(); tui.dispose() }
  })

  it('aborts and drains an active plugin form when its Settings binding disappears', async () => {
    const term = new ScrollingTerminal(80, 24)
    const tui = new LocalTui(term, 'm', false)
    const settled = Promise.withResolvers<void>()
    const unbind = tui.bindPluginSettings({ entries: () => [{ id: 'shell', label: 'shell', description: 'Configuration' }],
      edit: async (_id, signal) => {
        await tui.prompt({ title: 'shell', question: 'Choose a field', options: [{ label: 'timeout' }], signal })
        await settled.promise
      } })
    try {
      press(term, '/settings\r\x1b[Z\r')
      await flushAsyncPaste()
      const closed = unbind()
      let drained = false
      void closed.then(() => { drained = true })
      await flushAsyncPaste()
      expect(drained).toBe(false)
      settled.resolve()
      await closed
      expect(term.visible().join('\n')).not.toContain('Advanced')
      press(term, '\x1b[27u')
      expect(term.visible().filter(row => row.includes('🐳'))).toHaveLength(1)
    } finally { settled.resolve(); await unbind(); tui.dispose() }
  })

  it('opens the status customization subpage from Terminal, keeps focus, and toggles items', async () => {
    const term = new FakeTerminal()
    const tui = new LocalTui(term, 'm', false)
    try {
      press(term, '/settings\r\t')
      press(term, 'Customize')
      press(term, '\r')
      await flushAsyncPaste()
      expect(stripAnsi(term.captured)).toContain('Status line items')
      press(term, '\r')
      await flushAsyncPaste()
      expect(tui.prefs().statusBar?.hidden).toContain('model')
      press(term, 'Cache')
      await flushAsyncPaste()
      press(term, '\r')
      await flushAsyncPaste()
      expect(tui.prefs().statusBar?.hidden).toContain('cache')
      expect(emulatedScreenRows(term.captured).map(stripAnsi).join('\n')).toContain('❯ Cache')
    } finally { tui.dispose() }
  })

  it('localizes the status customization page labels and previews', async () => {
    const term = new FakeTerminal()
    const tui = new LocalTui(term, 'm', false)
    try {
      tui.applyStoredPrefs({ uiLanguage: 'zh-CN', theme: 'dark', colors: false })
      press(term, '/settings\r\t')
      press(term, 'Customize')
      press(term, '\r')
      await flushAsyncPaste()
      const screen = emulatedScreenRows(term.captured).map(stripAnsi).join('\n')
      expect(screen).toContain('状态栏项目')
      expect(screen).toContain('显示')
      expect(screen).toContain('模型名称，位于首行')
    } finally { tui.dispose() }
  })

  it('opens the settings overlay on /settings and cycles theme', async () => {
    const term = new FakeTerminal()
    const tui = new LocalTui(term, 'm', false)
    const pending = tui.readline()
    press(term, '/settings\r\t')
    expect(term.captured).toContain('Settings')
    expect(term.captured).toContain('Theme')
    expect(term.captured).toContain('dark')
    press(term, '\r')
    expect(term.captured).toContain('light')
    press(term, '\x1b')
    return new Promise<void>((resolve) => {
      setTimeout(async () => {
        press(term, 'after\r')
        expect(await pending).toBe('after')
        tui.dispose()
        resolve()
      }, 120)
    })
  })

  it('renders runtime model names verbatim in Chinese settings', async () => {
    const term = new FakeTerminal()
    term.columns = 100
    const tui = new LocalTui(term, 'User', false, 'dark', async () => {})
    try {
      tui.applyStoredPrefs({ uiLanguage: 'zh-CN', theme: 'dark', colors: false })
      tui.setModel('User', 'high')
      tui.setCommands([{ name: 'model', description: 'Choose a model' }])
      void tui.readline()
      press(term, '/settings\r\t')
      await flushAsyncPaste()
      const screen = stripAnsi(term.captured)
      expect(screen).toContain('User · high')
      expect(screen).not.toContain('用户')
    } finally { await tui.dispose() }
  })

  it('renders agent preset names verbatim in Chinese settings', async () => {
    const term = new FakeTerminal()
    term.columns = 100
    const tui = new LocalTui(term, 'm', false, 'dark', async () => {})
    try {
      tui.applyStoredPrefs({ uiLanguage: 'zh-CN', theme: 'dark', colors: false })
      tui.setCommands([{ name: 'agent', description: 'Choose a preset' }])
      tui.setSession({ id: 's', recent: [], controls: { agentPreset: 'standard' } })
      void tui.readline()
      press(term, '/settings\r\t')
      await flushAsyncPaste()
      const screen = stripAnsi(term.captured)
      expect(screen).toContain('Standard')
      expect(screen).not.toContain('标准权限')
    } finally { await tui.dispose() }
  })

  it('rebuilds localized plugin settings when the UI language changes', async () => {
    const z = (await import('@deepseek-ai/schemastery')).default
    const term = new ScrollingTerminal(90, 26), tui = new LocalTui(term, 'm', false), ctx = new Context()
    ctx.provide('tui', tui)
    ctx.provide('settings', { writable: true, describe: () => [{ ns: 'worktree', revision: 1,
      schema: z.object({ retainOnArchive: z.boolean().default(false) }).toJSON(),
      value: { retainOnArchive: false }, base: { retainOnArchive: false }, user: {} }], mutate: vi.fn() } as never)
    const unbind = tui.bindPluginSettings({ entries: () => pluginSettingsEntries(ctx), edit: async () => {} })
    try {
      void tui.readInput()
      press(term, '/settings\r')
      press(term, '\x1b[C')
      await flushAsyncPaste()
      press(term, '\t')
      const screen = term.visible().join('\n')
      expect(screen).toContain('归档时保留 worktree')
      expect(screen).not.toContain('Keep worktrees when archiving')
    } finally { await unbind(); await tui.dispose(); await ctx.fiber.dispose() }
  })

  it('hides the terminal cursor while the non-editable settings overlay is open', () => {
    const term = new FakeTerminal()
    const tui = new LocalTui(term, 'm', false)
    void tui.readline()
    const beforeOpen = term.captured.length
    press(term, '/settings\r')
    expect(term.captured.slice(beforeOpen)).toContain('\x1b[?25l')
    const beforeClose = term.captured.length
    press(term, '\x03')
    expect(term.captured.slice(beforeClose)).toContain('\x1b[?25h')
    tui.dispose()
  })

  it('opens settings from the /set alias', async () => {
    const term = new FakeTerminal()
    const tui = new LocalTui(term, 'm', false)
    void tui.readline()
    press(term, '/set\r')
    expect(term.captured).toContain('Settings')
    expect(term.captured).toContain('UI language')
    tui.dispose()
  })

  it('keeps individual settings out of slash-command arguments', async () => {
    const term = new FakeTerminal()
    const tui = new LocalTui(term, 'm', false)
    void tui.readline()
    press(term, '/settings theme\r')
    expect(term.captured).toContain('Usage: /settings')
    tui.dispose()
  })

  it('writes only changed preferences and returns from a searched product form to the same result', async () => {
    const term = new ScrollingTerminal(100, 24)
    const tui = new LocalTui(term, 'm', false)
    const persist = vi.fn()
    tui.setPrefsPersist(persist)
    const unbind = tui.bindPluginSettings({ entries: () => [{ id: 'shell', label: 'Shell', description: 'Timeout', section: 'tools' }],
      edit: async (_id, signal) => { await tui.prompt({ title: 'Shell field', question: 'Choose', options: [{ label: 'Timeout' }], signal }) } })
    try {
      press(term, '/settings\r\t\t\x1b[C')
      expect(persist.mock.calls[0]?.[1]).toEqual([{ op: 'set', path: ['theme'], value: 'light' }])
      press(term, 'Shell\r')
      await flushAsyncPaste()
      expect(term.visible().join('\n')).toContain('Shell field')
      press(term, '\x1b[27u')
      await flushAsyncPaste()
      expect(term.visible().join('\n')).toContain('Search: Shell')
      expect(term.visible().join('\n')).toContain('❯ Shell')
    } finally { await unbind(); await tui.dispose() }
  })

  it('refreshes integration summaries without losing a typed search and ignores a stale refresh', async () => {
    const term = new ScrollingTerminal(100, 24)
    const tui = new LocalTui(term, 'm', false)
    const first = Promise.withResolvers<readonly import('../views/settings-list.ts').PluginSettingsEntry[]>()
    const second = Promise.withResolvers<readonly import('../views/settings-list.ts').PluginSettingsEntry[]>()
    const row = { id: 'integration:codex', label: 'Codex', description: 'Registered integration', section: 'integrations' as const }
    const refresh = vi.fn().mockReturnValueOnce(first.promise).mockReturnValueOnce(second.promise)
    const unbind = tui.bindPluginSettings({ entries: () => [row], edit: async () => {}, refresh })
    try {
      press(term, '/settings\r')
      press(term, 'Codex')
      tui.applyStoredPrefs({ theme: 'dark', colors: false })
      second.resolve([{ ...row, summary: 'Enabled' }]); await flushAsyncPaste()
      expect(term.visible().join('\n')).toContain('Search: Codex')
      expect(term.visible().join('\n')).toContain('Enabled')
      first.resolve([{ ...row, summary: 'Disabled' }]); await flushAsyncPaste()
      expect(term.visible().join('\n')).not.toContain('Disabled')
    } finally { first.resolve([row]); second.resolve([row]); await unbind(); await tui.dispose() }
  })

  it('opens the registered model selector from Agent settings and returns on cancellation', async () => {
    const term = new ScrollingTerminal(100, 24)
    const tui = new LocalTui(term, 'm', false)
    tui.setCommands([{ name: 'model', description: 'Choose model' }])
    const input = tui.readline()
    try {
      press(term, '/settings\r')
      press(term, 'Model and reasoning')
      press(term, '\r')
      await flushAsyncPaste()
      expect(await input).toBe('/model')
      const selector = tui.prompt({ title: 'Existing model selector', question: 'Choose a model', options: [{ label: 'Current' }] })
      expect(term.visible().join('\n')).toContain('Existing model selector')
      press(term, '\x1b[27u'); expect(await selector).toBeNull(); await flushAsyncPaste()
      expect(term.visible().join('\n')).toContain('Search: Model and reasoning')
      expect(term.visible().join('\n')).toContain('❯ Model and reasoning')
    } finally { await tui.dispose(); await input }
  })

  it('persists theme changes made in the settings overlay', async () => {
    const persisted: Array<{ theme: string; colors: boolean }> = []
    const term = new FakeTerminal()
    const tui = new LocalTui(term, 'm', false)
    tui.setPrefsPersist((prefs) => { persisted.push(prefs) })
    const pending = tui.readline()
    press(term, '/settings\r\t')
    press(term, '\r')
    expect(persisted).toEqual([{
      uiLanguage: 'auto',
      theme: 'light',
      colors: false,
      motion: 'full',
      mathMode: 'auto',
      mermaidMode: 'auto',
      hideThinking: true,
      showFileChanges: true,
      editor: 'auto',
      terminalTitle: 'status',
      terminalState: 'auto',
      copyOnSelect: true,
      mouseInteraction: 'auto',
      busyEnter: 'queue',
      pasteProtection: true,
      checkUpdates: true,
      startupChangelog: 'summary',
      notifications: 'off',
      statusBar: {
        density: 'standard',
        // The whole document goes out, not a density-only projection: dropping
        // the deltas made every later re-read of the preferences show the parts
        // the reader had just hidden.
        hidden: [],
        shown: [],
        enabled: true,
      },
    }])
    press(term, '\x03')
    tui.applyStoredPrefs({ theme: 'dark', colors: true, expandTools: false })
    expect(term.captured).not.toContain('Theme: dark')
    press(term, 'ok\r')
    expect(await pending).toBe('ok')
    tui.dispose()
  })

  it('persists a status density change and restores it on the next launch', () => {
    const term = new FakeTerminal()
    const tui = new LocalTui(term, 'm', false)
    let saved: ReturnType<LocalTui['prefs']> | undefined
    tui.setPrefsPersist(prefs => { saved = prefs })
    void tui.readline()
    // Interface → walk down to Density → cycle its value. The row lives in
    // Interface because it shapes the whole footer, not just its second line.
    press(term, '/settings\r\t')
    press(term, 'Density')
    press(term, '\r')
    press(term, '\x1b[C')
    if (saved === undefined) throw new Error('Density was not persisted')
    expect(saved.statusBar?.density).not.toBe('standard')
    tui.dispose()
    const restored = new LocalTui(new FakeTerminal(), 'm', false)
    restored.applyStoredPrefs(saved)
    expect(restored.prefs().statusBar?.density).toBe(saved.statusBar?.density)
    restored.dispose()
  })

  it('persists OAR runtime-group switches through the profile feature patch', async () => {
    const directory = mkdtempSync(join(tmpdir(), 'omdsh-oar-feature-'))
    const featurePatch = join(directory, 'cordis.patch.yml')
    writeFileSync(featurePatch, '# keep this row\n- id: custom-plugin\n  disabled: true\n')
    const term = new FakeTerminal()
    const tui = new LocalTui(term, 'm', false, 'dark', copyToClipboard, { featurePatch })
    try {
      expect(tui.featureStates()).toMatchObject({ 'subagent-oar': true, 'subagent-oar-experimental': false })
      await expect(tui.setFeature('subagent-oar-experimental', true)).resolves.toBe(true)
      expect(tui.featureStates()).toMatchObject({ 'subagent-oar': true, 'subagent-oar-experimental': true })
      expect(readFileSync(featurePatch, 'utf8')).toContain('- id: subagent-oar-antigravity\n  disabled: false')
      expect(readFileSync(featurePatch, 'utf8')).toContain('# keep this row')
      await expect(tui.setFeature('subagent-oar', false)).resolves.toBe(true)
      expect(tui.featureStates()).toMatchObject({ 'subagent-oar': false, 'subagent-oar-experimental': false })
      expect(readFileSync(featurePatch, 'utf8')).toContain('- id: subagent-oar-codex\n  disabled: true')
      await expect(tui.setFeature('subagent-oar-experimental', true)).resolves.toBe(true)
      expect(tui.featureStates()).toMatchObject({ 'subagent-oar': true, 'subagent-oar-experimental': true })
      await expect(tui.setFeature('subagent-oar-experimental', false)).resolves.toBe(true)
      expect(readFileSync(featurePatch, 'utf8')).not.toContain('subagent-oar-antigravity')
      await expect(tui.setFeature('unknown-feature', true)).resolves.toBe(false)
    } finally { tui.dispose(); rmSync(directory, { recursive: true, force: true }) }
  })

  it('reports when feature toggles have no writable profile patch', async () => {
    const tui = new LocalTui(new FakeTerminal(), 'm', false)
    try {
      expect(tui.featureStates()).toBeUndefined()
      await expect(tui.setFeature('subagent-oar-experimental', true)).resolves.toBe(false)
    } finally { tui.dispose() }
  })

  it('persists the Ralph feature toggle across TUI launches', () => {
    const directory = mkdtempSync(join(tmpdir(), 'omdsh-feature-toggle-'))
    const featurePatch = join(directory, 'cordis.patch.yml')
    const handwritten = '# keep this row\n- id: custom-plugin\n  disabled: true\n'
    writeFileSync(featurePatch, handwritten)
    let tui: LocalTui | undefined
    try {
      for (const initial of ['off', 'on']) {
        const term = new FakeTerminal()
        tui = new LocalTui(term, 'm', false, 'dark', copyToClipboard, { featurePatch })
        void tui.readline()
        press(term, '/settings\r\t')
        press(term, '\x1b[B\x1b[B\x1b[B\x1b[B\x1b[B')
        const screen = emulatedScreenRows(term.captured).map(stripAnsi).join('\n')
        expect(screen).toMatch(new RegExp(`Timeline task tree \\(experimental\\)\\s+${initial}`, 'u'))
        press(term, '\r')
        const patch = readFileSync(featurePatch, 'utf8')
        expect(patch).toContain(handwritten.trim())
        if (initial === 'off') expect(patch).toContain('- id: timeline\n  disabled: false')
        else expect(patch).not.toContain('timeline')
        tui.dispose()
        tui = undefined
      }
    } finally {
      tui?.dispose()
      rmSync(directory, { recursive: true, force: true })
    }
  })

  it('keeps an unconfigured session colorless under NO_COLOR', () => {
    vi.stubEnv('NO_COLOR', '1')
    vi.stubEnv('COLORTERM', 'truecolor')
    try {
      const term = new FakeTerminal()
      const tui = new LocalTui(term, 'm', undefined)
      tui.notice('probe', { level: 'error' })

      // The viewport still emits cursor and sync controls (`?2026h`, `2K`), so
      // the no-color contract is the absence of every SGR sequence.
      expect(term.captured).toContain('probe')
      expect(term.captured).not.toMatch(/\x1b\[[0-9;]*m/u)
      tui.dispose()
    } finally {
      vi.unstubAllEnvs()
    }
  })

  it('lets an explicit color preference override NO_COLOR', () => {
    vi.stubEnv('NO_COLOR', '1')
    vi.stubEnv('COLORTERM', 'truecolor')
    try {
      const term = new FakeTerminal()
      const tui = new LocalTui(term, 'm', true)
      tui.notice('probe', { level: 'error' })

      // NO_COLOR still suppresses 24-bit, but an explicit preference keeps SGR.
      expect(term.captured).toContain('\x1b[31mprobe')
      tui.dispose()
    } finally {
      vi.unstubAllEnvs()
    }
  })

  it('treats an empty NO_COLOR as unset for an unconfigured session', () => {
    vi.stubEnv('NO_COLOR', '')
    vi.stubEnv('COLORTERM', 'truecolor')
    try {
      const term = new FakeTerminal()
      const tui = new LocalTui(term, 'm', undefined)
      tui.notice('probe', { level: 'error' })

      expect(term.captured).toContain('\x1b[38;2;243;139;168mprobe')
      tui.dispose()
    } finally {
      vi.unstubAllEnvs()
    }
  })

  it('keeps an unconfigured session colorless on a piped output stream', () => {
    vi.stubEnv('NO_COLOR', undefined)
    vi.stubEnv('FORCE_COLOR', undefined)
    try {
      const term = new FakeTerminal()
      term.output.isTTY = false
      const tui = new LocalTui(term, 'm', undefined)
      tui.notice('probe', { level: 'error' })

      expect(term.captured).toContain('probe')
      expect(term.captured).not.toMatch(/\x1b\[[0-9;]*m/u)
      tui.dispose()
    } finally {
      vi.unstubAllEnvs()
    }
  })

  it('repaints the settings overlay with color after the switch is toggled on', () => {
    vi.stubEnv('COLORTERM', 'truecolor')
    vi.stubEnv('NO_COLOR', undefined)
    vi.stubEnv('FORCE_COLOR', undefined)
    try {
      const term = new FakeTerminal()
      const tui = new LocalTui(term, 'm', false)
      void tui.readline()
      press(term, '/settings\r\t')
      press(term, '\x1b[B')
      // Dark accent is DeepSeek sky-blue #6cb6ff; a colorless session emits no SGR at all.
      expect(term.captured).not.toContain('\x1b[38;2;108;182;255m')

      // Row 1 is `Colors`; toggling it applies immediately, without a restart.
      press(term, '\r')
      expect(term.captured).toContain('\x1b[38;2;108;182;255m')
      expect(term.captured).not.toContain('\x1b[33m')
      tui.dispose()
    } finally {
      vi.unstubAllEnvs()
    }
  })

  it('repaints notices with 24-bit color once settings turn color back on', () => {
    // Pin the capability query so the assertion cannot inherit the runner's
    // own terminal environment.
    vi.stubEnv('COLORTERM', 'truecolor')
    vi.stubEnv('NO_COLOR', undefined)
    vi.stubEnv('FORCE_COLOR', undefined)
    try {
      const term = new FakeTerminal()
      const tui = new LocalTui(term, 'm', false)
      tui.notice('colorless', { level: 'error' })
      expect(term.captured).not.toContain('\x1b[38;2;243;139;168m')
      expect(term.captured).not.toContain('\x1b[31m')

      tui.applyStoredPrefs({ theme: 'dark', colors: true, expandTools: false })
      tui.notice('colorful', { level: 'error' })

      // Dark error ink is #fc4353; the 16-color fallback emits `31`.
      expect(term.captured).toContain('\x1b[38;2;243;139;168mcolorful')
      expect(term.captured).not.toContain('\x1b[31m')
      tui.dispose()
    } finally {
      vi.unstubAllEnvs()
    }
  })

  it('mirrors the folded session title into the terminal window title', () => {
    const term = new FakeTerminal()
    const tui = new LocalTui(term, 'm', false)
    tui.applyStoredPrefs({ theme: 'dark', colors: false, terminalTitle: 'session', terminalState: 'off' })
    const titleWrites = (sequence: string): number => term.captured.split(sequence).length - 1

    tui.setSession({ id: 'session-1', title: 'Fix \u001b[31mthe parser\u0007', recent: [] })
    // Control characters are replaced, so a title can never inject or close OSC 2.
    const written = '\x1b]2;Fix [31mthe parser\x07'
    expect(titleWrites(written)).toBe(1)

    // An unchanged title must not re-emit the sequence on every session push.
    tui.setSession({ id: 'session-1', title: 'Fix \u001b[31mthe parser\u0007', recent: [] })
    expect(titleWrites(written)).toBe(1)

    tui.setSession({ id: 'session-1', title: 'Add the export flag', recent: [] })
    expect(term.captured).toContain('\x1b]2;Add the export flag\x07')
    tui.dispose()
  })

  it('switches UI language immediately, preserves the row and saves only the UI preference', async () => {
    const term = new ScrollingTerminal(100, 24), tui = new LocalTui(term, 'm', false)
    const persist = vi.fn(), response = vi.fn(async () => {})
    tui.setPrefsPersist(persist)
    tui.bindAgentBehaviorSettings({ get: () => ({ language: 'en' }), update: response, watch: () => () => {} })
    try {
      press(term, '/settings\r\x1b[C')
      expect(term.visible().join('\n')).toContain('❯ 界面语言')
      expect(term.visible().join('\n')).toContain('回复语言')
      expect(persist.mock.calls[0]?.[1]).toEqual([{ op: 'set', path: ['uiLanguage'], value: 'zh-CN' }])
      expect(response).not.toHaveBeenCalled()
      press(term, '\x1b[C')
      expect(term.visible().join('\n')).toContain('❯ UI language')
      expect(tui.prefs().uiLanguage).toBe('en')
      expect(term.captured).not.toContain('\x1b[3J')
    } finally { await tui.dispose() }
  })

  it('localizes the exit hint while retaining an executable resume command', async () => {
    const term = new FakeTerminal(), tui = new LocalTui(term, 'm', false)
    tui.applyStoredPrefs({ ...tui.prefs(), uiLanguage: 'zh-CN' })
    tui.setSession({ id: 'language-resume', recent: [] })
    press(term, '\x03\x03')
    await tui.dispose()
    expect(term.captured).toContain('使用以下命令恢复此会话：\r\nomdsh --resume language-resume\r\n')
    expect(term.raw).toBe(false)
    expect(term.captured).not.toContain('\x1b[3J')
  })

  it('updates open menu copy while retaining its selection and canonical answer', async () => {
    const term = new ScrollingTerminal(100, 24), tui = new LocalTui(term, 'm', false)
    try {
      const answer = tui.prompt({ localize: true, title: 'Plugins', question: 'Manage this profile',
        detail: 'Input', options: [{ label: 'Allow once' }, { label: 'Reject' }], allowCustom: false })
      press(term, '\x1b[B')
      tui.applyStoredPrefs({ ...tui.prefs(), uiLanguage: 'zh-CN' })
      expect(term.visible().join('\n')).toContain('插件')
      expect(term.visible().join('\n')).toContain('Input')
      expect(term.visible().join('\n')).toContain('拒绝')
      press(term, '\r')
      expect(await answer).toBe('Reject')
      const question = tui.prompt({ title: 'Question', question: 'Cancel', options: [{ label: 'Allow once' }], allowCustom: false })
      expect(term.visible().join('\n')).toContain('Cancel')
      expect(term.visible().join('\n')).toContain('Allow once')
      press(term, '\r')
      expect(await question).toBe('Allow once')
    } finally { await tui.dispose() }
  })

  it('rolls back a failed UI-language write and preserves native history', async () => {
    const term = new ScrollingTerminal(100, 24), tui = new LocalTui(term, 'm', false)
    tui.setPrefsPersist(() => Promise.reject(new Error('Language save failed')))
    try {
      tui.applyStoredPrefs({ ...tui.prefs(), uiLanguage: 'en' })
      press(term, '/settings\r\x1b[D')
      expect(term.visible().join('\n')).toContain('界面语言')
      await flushAsyncPaste()
      expect(tui.prefs().uiLanguage).toBe('en')
      expect(term.visible().join('\n')).toContain('Language save failed')
      expect(term.captured).not.toContain('\x1b[3J')
    } finally { await tui.dispose() }
  })

  it('binds the product-owned Agent language section and persists its value', async () => {
    const updates: Array<{ language: string }> = []
    let publish: ((next: { language: 'auto' | 'zh-CN' | 'en' }) => void) | undefined
    const term = new FakeTerminal()
    const tui = new LocalTui(term, 'm', false)
    const unbind = tui.bindAgentBehaviorSettings({
      get: () => ({ language: 'auto' }),
      update: async next => { updates.push(next) },
      watch: listener => {
        publish = listener
        return () => { publish = undefined }
      },
    })
    void tui.readline()
    press(term, '/settings\r')
    expect(emulatedScreenRows(term.captured).map(stripAnsi).join('\n')).toContain('● General')
    press(term, '\x1b[B\x1b[C')
    await flushAsyncPaste()
    expect(updates).toEqual([{ language: 'zh-CN' }])
    expect(emulatedScreenRows(term.captured).map(stripAnsi).join('\n')).toContain('Simplified Chinese')
    publish?.({ language: 'en' })
    expect(emulatedScreenRows(term.captured).map(stripAnsi).join('\n')).toContain('English')
    unbind()
    tui.dispose()
  })

  it('rolls back an optimistic Agent language change when persistence fails', async () => {
    const term = new FakeTerminal()
    const tui = new LocalTui(term, 'm', false)
    tui.bindAgentBehaviorSettings({
      get: () => ({ language: 'auto' }),
      update: async () => { throw new Error('disk unavailable') },
      watch: () => () => {},
    })
    void tui.readline()
    press(term, '/settings\r')
    press(term, '\x1b[B\x1b[C')
    expect(emulatedScreenRows(term.captured).map(stripAnsi).join('\n')).toContain('Simplified Chinese')
    await flushAsyncPaste()
    expect(emulatedScreenRows(term.captured).map(stripAnsi).join('\n')).toContain('Could not save Agent language: disk unavailable')
    press(term, '\x1b')
    await new Promise<void>(resolve => { setTimeout(resolve, 120) })
    expect(emulatedScreenRows(term.captured).map(stripAnsi).join('\n')).toContain('Auto')
    press(term, '\x1b')
    await new Promise<void>(resolve => { setTimeout(resolve, 120) })
    expect(emulatedScreenRows(term.captured).map(stripAnsi).join('\n')).toContain(
      'Could not save Agent language: disk unavailable',
    )
    tui.dispose()
  })

  it('does not submit /clear as a prompt', async () => {
    const term = new FakeTerminal()
    const tui = new LocalTui(term, 'm', false)
    const pending = tui.readline()
    tui.event(ev('user/message', { source: { kind: 'user' }, content: [{ type: 'text', text: 'keep-me' }] }, 1))
    press(term, '/clear\r')
    press(term, 'next\r')
    expect(await pending).toBe('next')
    tui.dispose()
  })

  it('keeps the cleared transcript in the terminal history, behind a seam', async () => {
    const term = new FakeTerminal()
    term.height = () => 24
    const tui = new LocalTui(term, 'm', false)
    const pending = tui.readline()
    tui.event(ev('user/message', { source: { kind: 'user' }, content: [{ type: 'text', text: 'before-the-clear' }] }, 1))
    // Exchanges, not tool calls: a run of calls folds into one header, and a
    // folded row never reaches scrollback, which is the only place "retained"
    // can be observed from.
    for (let i = 0; i < 20; i += 1) {
      tui.event(ev('assistant/message', {
        turn: i + 1,
        step: 1,
        message: { role: 'assistant', content: [{ type: 'text', text: `answer-number-${i}` }] },
      }, 10 + i * 2))
    }
    press(term, '/clear\r')
    tui.event(ev('user/message', { source: { kind: 'user' }, content: [{ type: 'text', text: 'after-the-clear' }] }, 900))
    const screen = emulatedScreenRows(term.captured).map(stripAnsi).join('\n')
    expect(screen).toContain('transcript cleared · earlier output retained')
    expect(screen).toContain('after-the-clear')
    expect(screen).not.toContain('before-the-clear')
    // What the reader scrolled past is still there to scroll back into, and the
    // escape that would have destroyed it is never emitted.
    expect(term.captured).not.toContain('\x1b[3J')
    expect(term.captured).toContain('answer-number-19')
    // `/clear` re-arms the composer with an empty prompt, so the readline this
    // test opened is settled by the next submit rather than by the clear.
    press(term, '\r')
    expect(await pending).toBe('')
    tui.dispose()
  })
})
