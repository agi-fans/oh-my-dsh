import { describe, expect, it } from 'vitest'
import {
  applySettingValue,
  applySettingsEvent,
  createSettings,
  renderSettings,
  refreshSettings,
  SETTINGS_ITEM_ROW,
  statusItemRows,
  settingsPanelHeight,
  tuiSettingItems,
  type TuiPrefs,
} from './settings-list.ts'
import { createTheme } from '../chrome/theme.ts'
import { defaultFeatureStates } from '../session/feature-toggles.ts'
import type { KeyEvent } from '../input/keys.ts'
import { stripAnsi, visibleWidth } from '../chrome/width.ts'
import { resolveStatusBarConfig, STATUS_ITEM_IDS } from '../chrome/status-config.ts'

const theme = createTheme(false)
const key = (id: string): KeyEvent => ({ type: 'key', id })

const prefs = { theme: 'dark' as const, colors: true }
const agent = { language: 'auto' as const }

describe('settings search and inheritance', () => {
  const entries = [{ id: 'bash', label: 'Shell', description: 'Timeouts', section: 'tools' as const, fields: ['timeoutMs'], keywords: ['maxOutputBytes'] },
    { id: 'advisor', label: 'Advisor model calls', description: 'Manual advisor remains available', section: 'integrations' as const }]
  const update = (state: ReturnType<typeof createSettings>, event: KeyEvent) => {
    const command = applySettingsEvent(state, event)
    if (command.kind !== 'update') throw new Error(`Expected search update, got ${command.kind}`)
    return command.state
  }

  it.each([false, true])('searches field keywords across categories and restores the original row (color=%s)', color => {
    const start = createSettings(prefs, 'colors', agent, undefined, entries)
    const state = update(start, { type: 'text', value: 'maxOutputBytes' })
    expect(applySettingsEvent(state, key('enter'))).toEqual({ kind: 'open-plugin', id: 'bash' })
    for (const width of [32, 80, 160]) {
      const frame = renderSettings(state, createTheme(color), width, 20)
      expect(frame.lines.join('\n')).toContain('Shell')
      expect(frame.lines.join('\n')).not.toContain('Advisor model calls')
      expect(frame.lines).toHaveLength(20)
      expect(frame.lines.every(row => visibleWidth(row) <= width)).toBe(true)
    }
    const cleared = update(state, key('escape'))
    expect(cleared.search).toBe('')
    const browsing = update(cleared, key('escape'))
    expect(browsing.search).toBeUndefined()
    expect(browsing.selected).toBe(start.selected)
    expect(applySettingsEvent(browsing, key('escape'))).toEqual({ kind: 'close' })
  })

  it('keeps the query and selected identity through catalog insertion and refresh', () => {
    const state = update(createSettings(prefs, undefined, agent, undefined, entries), { type: 'text', value: 'Shell' })
    const next = refreshSettings(state, createSettings(prefs, undefined, agent, undefined,
      [{ id: 'child-models', label: 'Subagent models', description: '', section: 'agent' }, ...entries]))
    expect(next.search).toBe('Shell')
    expect(applySettingsEvent(next, key('enter'))).toEqual({ kind: 'open-plugin', id: 'bash' })
    expect(update(next, key('tab')).search).toBeUndefined()
  })

  it('handles grapheme deletion and blocks editing an empty result', () => {
    const state = update(createSettings(prefs), { type: 'text', value: '中文🐳e\u0301' })
    expect(update(state, key('backspace')).search).toBe('中文🐳')
    expect(update(state, key('ctrl+u')).search).toBe('')
    for (const id of ['enter', 'left', 'right', 'ctrl+r']) expect(applySettingsEvent(state, key(id))).toEqual({ kind: 'ignore' })
    expect(renderSettings(state, theme, 40, 12).lines.join('\n')).toContain('No matching settings')
  })

  it('exposes narrow-screen section navigation, reset and existing command links', () => {
    const start = createSettings(prefs, 'notifications', agent, undefined, entries)
    const frame = renderSettings(start, theme, 40, 20).lines.join('\n')
    expect(frame).toContain('3/3')
    expect(frame).toContain('Tab sections')
    expect(applySettingsEvent(start, key('ctrl+r'))).toEqual({ kind: 'reset', id: 'notifications', label: 'Notifications' })
    const action = { id: 'command:model', label: 'Model and reasoning', description: 'Session route', value: 'm', values: [], action: 'model' }
    expect(applySettingsEvent(createSettings(prefs, action.id, agent, undefined, [], undefined, [action]), key('enter')))
      .toEqual({ kind: 'open-command', name: 'model' })
    expect(applySettingsEvent(createSettings(prefs, 'statusCustomize'), key('enter')))
      .toEqual({ kind: 'open-command', name: 'status-items' })
  })
})

describe('tuiSettingItems / applySettingValue', () => {
  it.each([false, true])('shows schema choices and dispatches inline edits without copying preferences (color=%s)', color => {
    const entry = { id: 'advisor', label: '咨询 🐳', description: 'Inherited', section: 'integrations' as const, namespace: 'advisor',
      inline: { path: ['allowModelConsultations'], revision: 7, value: 'On', choices: [{ label: 'On', value: 'true' }, { label: 'Off', value: 'false' }] } }
    const state = createSettings(prefs, 'plugin:advisor', undefined, undefined, [entry])
    for (const event of [key('left'), key('right'), key('enter'), { type: 'text' as const, value: ' ' }]) {
      expect(applySettingsEvent(state, event)).toEqual({ kind: 'set-plugin', entry, value: 'false' })
    }
    expect(state.prefs).toEqual(prefs)
    expect(state.plugins?.[0]?.inline?.value).toBe('On')
    for (const width of [32, 80, 160]) {
      const rendered = renderSettings(state, createTheme(color), width, 20)
      const text = stripAnsi(rendered.lines.join('\n'))
      expect(text).toContain('On')
      if (width >= 60) expect(text).toContain('←→ / Enter change')
      expect(rendered.lines.every(row => visibleWidth(row) <= width)).toBe(true)
    }
    entry.inline.choices = []
    expect(applySettingsEvent(state, key('right'))).toEqual({ kind: 'ignore' })
  })
  it.each([false, true])('groups owned forms beside product settings and bounds section navigation (color=%s)', color => {
    const plugins = [
      { id: 'advisor', label: 'Advisor', description: 'Consultations', section: 'integrations' as const },
      { id: 'child-models', label: 'Subagent models', description: 'Child model selection', section: 'agent' as const },
      { id: 'parallel', label: 'Tool parallelism', description: 'Concurrency', section: 'agent' as const },
      { id: 'shell', label: 'Shell', description: 'Timeout', section: 'tools' as const },
    ]
    const categories = [['parallel', 'Features'], ['child-models', 'Features'], ['shell', 'Features'], ['advisor', 'Features']]
    for (const [id, label] of categories) {
      const state = createSettings(prefs, `plugin:${id}`, agent, defaultFeatureStates(), plugins)
      expect(applySettingsEvent(state, key('enter'))).toEqual({ kind: 'open-plugin', id })
      for (const width of [32, 80, 160]) {
        const frame = renderSettings(state, createTheme(color), width, 20)
        expect(frame.lines.join('\n')).toContain(`● ${label}`)
        expect(frame.lines).toHaveLength(20)
        expect(frame.lines.every(row => visibleWidth(row) <= width)).toBe(true)
      }
      const end = applySettingsEvent(state, key('end'))
      expect(end.kind).toBe('update')
      const last = end.kind === 'update' ? end.state : state
      expect(applySettingsEvent(last, key('down'))).toEqual({ kind: 'update', state: last })
    }
  })
  it('keeps plugin entries in their own section and opens them without cycling a preference', () => {
    const plugins = [{ id: 'shell', label: 'Shell', description: 'Live plugin settings', section: 'tools' as const }]
    const state = createSettings(prefs, 'plugin:shell', undefined, undefined, plugins)
    expect(applySettingsEvent(state, { type: 'key', id: 'enter' })).toEqual({ kind: 'open-plugin', id: 'shell' })
    expect(applySettingsEvent(state, { type: 'text', value: ' ' })).toEqual({ kind: 'open-plugin', id: 'shell' })
    expect(applySettingsEvent(state, { type: 'key', id: 'right' })).toEqual({ kind: 'ignore' })
    for (const width of [32, 80]) {
      const rendered = renderSettings(state, createTheme(false, 'dark'), width, 20)
      expect(rendered.lines.join('\n')).toContain('● Features')
      expect(rendered.lines.join('\n')).toContain('Shell')
      for (const row of rendered.lines) expect(visibleWidth(row)).toBeLessThanOrEqual(width)
    }
  })

  it('hides raw advanced entries in Settings and deduplicates features owned by curated panels', () => {
    const plugins = [
      { id: 'forge:settings', label: 'Forge PR/MR', description: 'Forge', summary: 'Off', section: 'integrations' as const },
      { id: 'timeline:settings', label: 'Timeline task tree', description: 'Timeline', summary: 'Off', section: 'agent' as const },
      { id: 'raw:forge-github', label: 'forge-github', description: '2 fields', summary: '2 fields', section: 'advanced' as const,
        subgroup: 'Plugin configuration', namespace: 'forge-github', fields: ['hosts', 'timeoutMs'] },
      { id: 'raw:bash', label: 'bash', description: '5 fields', summary: '5 fields', section: 'advanced' as const,
        subgroup: 'Plugin configuration', namespace: 'bash', fields: ['timeoutMs', 'graceMs'] },
    ]
    const items = tuiSettingItems(prefs, agent, defaultFeatureStates(), plugins)
    expect(items.some(item => item.id.startsWith('plugin:raw:'))).toBe(false)
    expect(items.filter(item => item.label === 'Forge PR/MR').map(item => item.id)).toEqual(['plugin:forge:settings'])
    expect(items.filter(item => item.label === 'Timeline task tree').map(item => item.id)).toEqual(['plugin:timeline:settings'])
    expect(items.find(item => item.id === 'feature:workspace-changes')?.group).toBe('Tools')
    expect(items.find(item => item.id === 'feature:tool-session-query')?.group).toBe('Agents')
  })

    it('renders runtime values and plugin data verbatim in Simplified Chinese', () => {
    const zh = createTheme(true, 'truecolor', 'dark', undefined, 'zh-CN')
    const action = { id: 'command:model', label: 'Model and reasoning', description: 'Session route', value: 'User · high', values: [], action: 'model', rawValue: true }
    const state = createSettings(prefs, action.id, agent, undefined, [], undefined, [action])
    const frame = renderSettings(state, zh, 100, 24).lines.join('\n')
    expect(frame).toContain('User · high')
    expect(frame).not.toContain('用户')
    const plugin = { id: 'third-party', label: 'Model', description: 'Current · inherited', section: 'tools' as const,
      rawLabel: true, rawDescription: true, rawValue: true, summary: 'Current' }
    const pluginState = createSettings(prefs, 'plugin:third-party', undefined, undefined, [plugin])
    const pluginFrame = renderSettings(pluginState, zh, 120, 24).lines.join('\n')
    expect(pluginFrame).toContain('Model')
    expect(pluginFrame).toContain('Current · inherited')
    expect(pluginFrame).not.toContain('模型')
    expect(pluginFrame).not.toContain('当前')
  })

  it('does not match raw plugin labels or field paths through translated text', () => {
    const plugins = [
      { id: 'cancel', label: 'Cancel', description: 'Plugin', section: 'tools' as const, rawLabel: true, rawDescription: true },
      { id: 'third-party', label: 'Third party', description: 'Plugin', section: 'tools' as const, rawLabel: true, rawDescription: true, rawKeywords: ['Cancel'] },
    ]
    const state = createSettings({ ...prefs, uiLanguage: 'zh-CN' }, undefined, undefined, undefined, plugins)
    const matched = applySettingsEvent(state, { type: 'text', value: '取消' })
    expect(matched.kind).toBe('update')
    if (matched.kind === 'update') expect(renderSettings(matched.state, theme, 80, 20).lines.join('\n')).toContain('No matching settings')
    const english = applySettingsEvent(state, { type: 'text', value: 'Cancel' })
    expect(english.kind).toBe('update')
    if (english.kind === 'update') {
      const screen = renderSettings(english.state, theme, 80, 20).lines.join('\n')
      expect(screen).toContain('Cancel')
      expect(screen).toContain('Third party')
    }
  })

it('never renders an Advanced tab and ignores advanced plugin entries in Settings', () => {
    const state = createSettings(prefs, 'theme', agent, defaultFeatureStates(), [
      { id: 'extra', label: 'Extra runtime', description: 'Extras', section: 'advanced' as const, subgroup: 'Additional fields' },
      { id: 'custom', label: 'Custom plugin', description: 'Plugin', section: 'advanced' as const },
    ])
    const rendered = renderSettings(state, createTheme(false, 'dark'), 100, 24).lines.join('\n')
    expect(rendered).not.toContain('● Advanced')
    expect(rendered).not.toContain('Custom plugin')
    expect(rendered).not.toContain('Extra runtime')
  })

  it('exposes theme and color cycle rows', () => {
    const items = tuiSettingItems(prefs)
    expect(items.map((item) => item.id)).toEqual([
      'uiLanguage',
      'transcriptView',
      'collapseTiming',
      'foldedReplies',
      'performanceUsage',
      'showFileChanges',
      'theme',
      'colors',
      'motion',
      'mathMode',
      'mermaidMode',
      'hideThinking',
      'terminalTitle',
      'terminalState',
      'editor',
      'mouseInteraction',
      'busyEnter',
      'pasteProtection',
      'copyOnSelect',
      'notifications',
      'checkUpdates',
      'startupChangelog',
      'statusEnabled',
      'statusDensity',
      'statusCustomize',
    ])
    expect(items.find(item => item.id === 'theme')?.value).toBe('dark')
    expect(items.find(item => item.id === 'colors')?.value).toBe('on')
    expect(items.find(item => item.id === 'motion')).toMatchObject({ label: 'Motion', value: 'full' })
    expect(items.find(item => item.id === 'checkUpdates')).toMatchObject({ label: 'Update checks', value: 'on' })
    expect(items.find(item => item.id === 'startupChangelog')).toMatchObject({ label: 'Release notes', value: 'summary' })
    expect(items.find(item => item.id === 'statusEnabled')?.value).toBe('on')
    expect(items.find(item => item.id === 'statusEnabled')?.label).toBe('Session metrics')
    // The per-item rows live in the Customize items subpage.
    expect(statusItemRows(prefs).find(item => item.id === 'statusItem:model')).toMatchObject({ label: 'Model', value: 'shown', sample: 'deepseek' })
    expect(statusItemRows(prefs).find(item => item.id === 'statusItem:context'))
      .toMatchObject({ label: 'Context', value: 'shown', sample: 'Ctx 1.6%' })
    expect(items.find(item => item.id === 'statusCustomize')).toMatchObject({ action: 'status-items', value: '7/11' })
    expect(applySettingValue(prefs, 'theme', 'light')).toEqual({ theme: 'light', colors: true })
    expect(applySettingValue(prefs, 'colors', 'off')).toEqual({ theme: 'dark', colors: false })
    expect(applySettingValue(prefs, 'foldDensity', 'verbose'))
      .toEqual(prefs)
    expect(applySettingValue(prefs, 'foldDensity', 'nope')).toEqual(prefs)
    // The density replaced the setting this used to be, so there is no row left
    // that could write the legacy flag back.
    expect(applySettingValue(prefs, 'expandTools', 'expanded')).toEqual(prefs)
    expect(applySettingValue(prefs, 'motion', 'reduced').motion).toBe('reduced')
    expect(applySettingValue(prefs, 'mathMode', 'source').mathMode).toBe('source')
    expect(applySettingValue(prefs, 'mathMode', 'invalid').mathMode).toBe(prefs.mathMode)
    expect(applySettingValue(prefs, 'mermaidMode', 'source').mermaidMode).toBe('source')
    expect(applySettingValue(prefs, 'mermaidMode', 'invalid').mermaidMode).toBe(prefs.mermaidMode)
    expect(applySettingValue(prefs, 'copyOnSelect', 'off').copyOnSelect).toBe(false)
    expect(applySettingValue(prefs, 'mouseInteraction', 'native').mouseInteraction).toBe('native')
    expect(applySettingValue(prefs, 'mouseInteraction', 'invalid')).toEqual(prefs)
    expect(applySettingValue(prefs, 'statusEnabled', 'off').statusBar?.enabled).toBe(false)
    // A colour token is no longer accepted as a status item value.
    expect(applySettingValue(prefs, 'statusItem:model', 'accent')).toEqual(prefs)
    expect(applySettingValue(prefs, 'statusItem:cache', 'warning')).toEqual(prefs)
    expect(applySettingValue(prefs, 'theme', 'nope')).toEqual(prefs)
  })

  it('cycles detected editors and saves stable ids rather than display labels', () => {
    const editors = [{ id: 'auto' as const, label: 'Auto (VS Code)' }, { id: 'code' as const, label: 'VS Code' }, { id: 'vim' as const, label: 'Vim' }]
    const state = createSettings(prefs, 'editor', undefined, undefined, undefined, editors)
    const next = applySettingsEvent(state, key('enter'))
    expect(next.kind === 'apply' && next.state.prefs.editor).toBe('code')
    const again = applySettingsEvent(next.kind === 'apply' ? next.state : state, key('right'))
    expect(again.kind === 'apply' && again.state.prefs.editor).toBe('vim')
    const auto = applySettingsEvent(again.kind === 'apply' ? again.state : state, key('right'))
    expect(auto.kind === 'apply' && auto.state.prefs.editor).toBe('auto')
    for (const colors of [true, false]) {
      const view = renderSettings(next.kind === 'apply' ? next.state : state, createTheme(colors), 40, 12)
      expect(view.lines.join('\n')).toContain('VS Code')
      for (const line of view.lines) expect(visibleWidth(line)).toBeLessThanOrEqual(40)
    }
  })

  it('hides individual parts, and only hiding is a decision it can record', () => {
    const hidden = applySettingValue(prefs, 'statusItem:context', 'hidden')
    expect(hidden.statusBar?.hidden).toContain('context')
    const hiddenGit = applySettingValue(prefs, 'statusItem:git', 'hidden')
    expect(hiddenGit.statusBar?.hidden).toContain('git')
    // Ordering is not expressible any more: an old numeric value is not a state.
    expect(applySettingValue(hidden, 'statusItem:counts', '1')).toEqual(hidden)
    // Showing again removes the narrowing rather than re-adding to a list.
    const shownAgain = applySettingValue(hidden, 'statusItem:context', 'shown')
    expect(shownAgain.statusBar?.hidden).not.toContain('context')
  })

  it('exposes update and startup release-note controls', () => {
    const items = tuiSettingItems(prefs)
    expect(items.find(item => item.id === 'checkUpdates')).toMatchObject({ value: 'on' })
    expect(items.find(item => item.id === 'startupChangelog')).toMatchObject({ value: 'summary' })
    expect(applySettingValue(prefs, 'checkUpdates', 'off').checkUpdates).toBe(false)
    expect(applySettingValue(prefs, 'startupChangelog', 'expanded').startupChangelog).toBe('expanded')
  })

  it('exposes one notification row instead of a policy, a focus rule and a threshold', () => {
    const items = tuiSettingItems(prefs)
    expect(items.find(item => item.id === 'notifications')).toMatchObject({
      label: 'Notifications',
      value: 'off',
      values: ['off', 'unfocused', 'always'],
    })
    expect(items.some(item => item.id === 'notificationFocus' || item.id === 'notificationThreshold')).toBe(false)
    expect(applySettingValue(prefs, 'notifications', 'unfocused').notifications).toBe('unfocused')
    expect(applySettingValue(prefs, 'notifications', 'always').notifications).toBe('always')
    // The retired long-running policy has no row and no value of its own.
    expect(applySettingValue(prefs, 'notifications', 'long-running')).toEqual(prefs)
    // A pre-merge document still renders as the mode it meant.
    expect(tuiSettingItems({ ...prefs, notifications: 'long-running', notificationFocus: 'unfocused' })
      .find(item => item.id === 'notifications')?.value).toBe('unfocused')
  })

  it('projects Agent language only when the host binds Agent settings', () => {
    expect(tuiSettingItems(prefs).some(item => item.id === 'agentLanguage')).toBe(false)
    expect(tuiSettingItems(prefs, agent).find(item => item.id === 'agentLanguage')).toMatchObject({
      id: 'agentLanguage',
      label: 'Response language',
      value: 'Auto',
      values: ['Follow UI', 'Auto', 'Simplified Chinese', 'English'],
    })
  })
})

describe('applySettingsEvent', () => {
  it('cycles the focused row on enter or space', () => {
    const open = createSettings(prefs, 'theme')
    const cycled = applySettingsEvent(open, key('enter'))
    expect(cycled).toEqual({
      kind: 'apply',
      domain: 'tui',
      state: { selected: open.selected, prefs: { theme: 'light', colors: true } },
    })
    const again = applySettingsEvent(cycled.kind === 'apply' ? cycled.state : open, { type: 'text', value: ' ' })
    expect(again.kind === 'apply' && again.state.prefs.theme).toBe('system')
  })

  it('moves between rows and closes on escape', () => {
    const open = createSettings(prefs, 'theme')
    const down = applySettingsEvent(open, key('down'))
    expect(down).toEqual({ kind: 'update', state: { selected: open.selected + 1, prefs } })
    const mid = applySettingsEvent(down.kind === 'update' ? down.state : open, key('down'))
    expect(mid.kind === 'update' && mid.state.selected).toBe(open.selected + 2)
    const last = applySettingsEvent(mid.kind === 'update' ? mid.state : open, key('down'))
    expect(last.kind === 'update' && last.state.selected).toBe(open.selected + 3)
    const next = applySettingsEvent(last.kind === 'update' ? last.state : open, key('down'))
    expect(next.kind === 'update' && next.state.selected).toBe(open.selected + 4)
    expect(applySettingsEvent(open, key('escape'))).toEqual({ kind: 'close' })
    expect(applySettingsEvent(open, key('ctrl+c'))).toEqual({ kind: 'close' })
  })

  it('keeps navigation within a section and tabs between General and Terminal', () => {
    const general = createSettings(prefs, 'showFileChanges', agent)
    expect(applySettingsEvent(general, key('down'))).toEqual({ kind: 'update', state: general })
    const terminal = applySettingsEvent(general, key('tab'))
    expect(terminal.kind).toBe('update')
    const firstTerminal = createSettings(prefs, 'theme', agent)
    expect(terminal.kind === 'update' && terminal.state.selected).toBe(firstTerminal.selected)
    expect(applySettingsEvent(firstTerminal, key('up'))).toEqual({ kind: 'update', state: firstTerminal })
    const lastTerminal = createSettings(prefs, 'statusCustomize', agent)
    expect(applySettingsEvent(lastTerminal, key('down'))).toEqual({ kind: 'update', state: lastTerminal })
    const back = applySettingsEvent(firstTerminal, key('shift+tab'))
    expect(back.kind === 'update' && back.state.selected).toBe(createSettings(prefs, 'uiLanguage', agent).selected)
  })

  it('cycles Agent language independently of TUI preferences', () => {
    const open = createSettings(prefs, 'agentLanguage', agent)
    const chinese = applySettingsEvent(open, key('right'))
    expect(chinese).toEqual({
      kind: 'apply',
      domain: 'agent',
      state: { ...open, agent: { language: 'zh-CN' } },
    })
    const english = applySettingsEvent(chinese.kind === 'apply' ? chinese.state : open, key('enter'))
    expect(english.kind === 'apply' && english.domain).toBe('agent')
    expect(english.kind === 'apply' && english.state.agent?.language).toBe('en')
    expect(english.kind === 'apply' && english.state.prefs).toEqual(prefs)
  })

  it('keeps the first line in fixed columns instead of letting items move', () => {
    // Identity stays left and place stays right. A reader cannot drag a path to
    // the left column, because the line is read positionally: model and effort
    // answer "with what", path and branch answer "where".
    for (const id of [...STATUS_ITEM_IDS]) {
      const current = statusItemRows(prefs).find(item => item.id === `statusItem:${id}`)!.value
      const next = applySettingValue(prefs, `statusItem:${id}`, current === 'shown' ? 'hidden' : 'shown')
      if (next.statusBar === undefined) continue
      expect(next.statusBar).not.toHaveProperty('sides')
      expect(next.statusBar).not.toHaveProperty('metaOrder')
    }
  })

  it('shows or hides a status group through the customization rows, keeping the row in place', () => {
    const hidden = applySettingValue(prefs, 'statusItem:cache', 'hidden')
    // Hiding is recorded as a narrowing, so the row keeps its slot in the list
    // and the reader can find it again to turn it back on.
    expect(hidden.statusBar?.hidden).toContain('cache')
    expect(statusItemRows(hidden).find(item => item.id === 'statusItem:cache')?.value).toBe('hidden')
    const shown = applySettingValue(hidden, 'statusItem:cache', 'shown')
    expect(shown.statusBar?.hidden).not.toContain('cache')
    expect(statusItemRows(shown).find(item => item.id === 'statusItem:cache')?.value).toBe('shown')
  })

  it('ignores unrelated keys and searches typed text', () => {
    const open = createSettings(prefs)
    expect(applySettingsEvent(open, key('ctrl+k'))).toEqual({ kind: 'ignore' })
    expect(applySettingsEvent(open, { type: 'text', value: 'x' })).toMatchObject({ kind: 'update', state: { search: 'x' } })
  })
})

describe('Features section', () => {
  const features = defaultFeatureStates()

  it('appears only when a feature registry is supplied', () => {
    expect(renderSettings(createSettings(prefs, undefined, undefined, features), theme, 80, 40).lines.join('\n'))
      .toContain('Features')
    expect(renderSettings(createSettings(prefs), theme, 80, 40).lines.join('\n')).not.toContain('Features')
  })

  it('lists every feature with its shipped state', () => {
    // The overlay body is windowed, so the Features rows are only painted once
    // selection has moved into the section.
    const items = tuiSettingItems(prefs, undefined, features)
    const at = items.findIndex(item => item.id === 'feature:workspace-changes')
    const open = { ...createSettings(prefs, undefined, undefined, features), selected: at }
    const lines = renderSettings(open, theme, 80, 40).lines.join('\n')
    expect(lines).toContain('Record file changes')
    expect(lines).toContain('Session history tools')
    expect(lines).toContain('Timeline task tree')
    expect(lines).toContain('Repeated tool reminder')
    // timeline ships off; workspace-changes, tool-session-query, and repeat-tool-reminder ship on.
    expect(lines).toMatch(/Timeline task tree\s+Off/u)
  })

  it('states that live application depends on the profile host', () => {
    const items = tuiSettingItems(prefs, undefined, features)
    const at = items.findIndex(item => item.id === 'feature:workspace-changes')
    const open = { ...createSettings(prefs, undefined, undefined, features), selected: at }
    const lines = renderSettings(open, theme, 220, 40).lines.join('\n')
    expect(lines).toContain('Profile · Applies live when supported')
  })

  it('routes a feature toggle to the features apply domain, not the prefs one', () => {
    const items = tuiSettingItems(prefs, undefined, features)
    const start = createSettings(prefs, undefined, undefined, features)
    const at = items.findIndex(item => item.id === 'feature:workspace-changes')
    const command = applySettingsEvent({ ...start, selected: at }, key('right'))
    expect(command.kind).toBe('apply')
    expect(command.kind === 'apply' && command.domain).toBe('features')
    expect(command.kind === 'apply' && command.state.features?.['workspace-changes']).toBe(false)
    // The durable preferences must be untouched by a feature toggle.
    expect(command.kind === 'apply' && command.state.prefs).toEqual(prefs)
  })

  it('turns a shipped-off feature on without touching the others', () => {
    const items = tuiSettingItems(prefs, undefined, features)
    const start = createSettings(prefs, undefined, undefined, features)
    const at = items.findIndex(item => item.id === 'feature:timeline')
    const command = applySettingsEvent({ ...start, selected: at }, key('right'))
    expect(command.kind === 'apply' && command.state.features?.['timeline']).toBe(true)
    expect(command.kind === 'apply' && command.state.features?.['workspace-changes']).toBe(true)
  })
})

describe('renderSettings', () => {
  it('paints the title, both rows, and hints', () => {
    const lines = renderSettings(createSettings(prefs, 'theme'), theme, 50).lines.join('\n')
    expect(lines).toContain('Settings')
    expect(lines).toContain('Theme')
    expect(lines).toContain('dark')
    expect(lines).toContain('Color')
    expect(lines).toContain('on')
    expect(lines).toContain('Tab sections')
    expect(lines).toContain('Color palette')
    expect(lines).not.toContain('Transcript')
    const terminalStatus = renderSettings(createSettings(prefs, 'terminalState'), theme, 40, 12).lines.join('\n')
    expect(terminalStatus).toContain('Terminal status')
    expect(terminalStatus).toContain('Show activity and progress')
    const status = renderSettings(createSettings(prefs, 'statusEnabled'), theme, 50, 24).lines.join('\n')
    expect(status).toContain('Status line')
    expect(status).toContain('Show session metrics')
    expect(status).not.toContain('Preview · example data')
    const customize = renderSettings(createSettings(prefs, 'statusCustomize'), theme, 50, 24).lines.join('\n')
    expect(customize).toContain('Customize items')
    expect(customize).toContain('7/11')
    expect(customize).toContain('Show or hide individual footer items')
  })

  it('localizes the status customization row without duplicating the live footer', () => {
    const chinese = createTheme(false, 'truecolor', 'dark', undefined, 'zh-CN')
    const base = { ...prefs, uiLanguage: 'zh-CN' as const }
    const view = renderSettings(createSettings(base, 'statusCustomize'), chinese, 100, 24).lines.join('\n')
    expect(view).toContain('自定义项目')
    expect(view).not.toContain('预览 · 示例数据')
    expect(statusItemRows(base).find(item => item.id === 'statusItem:session')?.sample).toBe('Fix the parser')
  })

  it('explains when the metrics switch suppresses an enabled item without losing its choice', () => {
    const disabled = applySettingValue(prefs, 'statusEnabled', 'off')
    const item = statusItemRows(disabled).find(item => item.id === 'statusItem:cache')!
    expect(item.value).toBe('shown')
    expect(item.description).toContain('Session metrics are off')
  })

  it('keeps the list top row fixed across sections, exposes search cursor, and shows transient notices', () => {
    const appearance = renderSettings(createSettings(prefs, 'theme'), theme, 80, 20)
    const statusLine = renderSettings(createSettings(prefs, 'statusEnabled'), theme, 80, 20)
    expect(appearance.lines[SETTINGS_ITEM_ROW - 1]).toMatch(/^├─+┤$/)
    expect(statusLine.lines[SETTINGS_ITEM_ROW - 1]).toMatch(/^├─+┤$/)
    expect(statusLine.lines.join('\n')).not.toContain('Preview · example data')
    expect(appearance.cursorVisible).toBe(false)
    expect(statusLine.cursorVisible).toBe(false)
    const searched = applySettingsEvent(createSettings(prefs, 'theme'), { type: 'text', value: '主题' })
    if (searched.kind !== 'update') throw new Error('expected search state')
    const zh = createTheme(false, 'truecolor', 'dark', undefined, 'zh-CN')
    const zhSearch = renderSettings(searched.state, zh, 80, 20)
    expect(zhSearch.cursorVisible).toBe(true)
    expect(zhSearch.cursor).toEqual({ row: 2, column: 2 + visibleWidth('搜索：主题') })
    const withNotice = renderSettings(createSettings(prefs, 'theme'), theme, 80, 20, 'Snapshots: saved.')
    expect(withNotice.lines[withNotice.lines.length - 2]).toContain('Snapshots: saved.')
    expect(settingsPanelHeight(60, 2)).toBe(20)
    expect(settingsPanelHeight(24, 2)).toBe(13)
    expect(settingsPanelHeight(10, 2)).toBe(7)
  })

  it.each([false, true])('fits the localized settings and fixed English preview (colors=%s)', colors => {
    for (const language of ['en', 'zh-CN'] as const) {
      const localized = createTheme(colors, 'truecolor', 'dark', undefined, language)
      for (const width of [24, 40, 60, 100]) for (const height of [8, 10, 18, 24]) {
        const view = renderSettings(createSettings({ ...prefs, uiLanguage: language }, 'statusCustomize'), localized, width, height)
        expect(view.lines).toHaveLength(height)
        expect(view.lines.every(line => visibleWidth(line) === width)).toBe(true)
      }
    }
  })

  it('lists status rows once each, in catalog order, whatever is hidden', () => {
    // A hidden row keeps its slot so the reader can find it again; nothing in
    // the subpage list depends on what happens to be visible.
    const narrowed: TuiPrefs = { ...prefs, statusBar: { density: 'standard', hidden: ['counts', 'model'] } }
    const rows = statusItemRows(narrowed)
    expect(rows.map(item => item.id)).toEqual([...STATUS_ITEM_IDS].map(id => `statusItem:${id}`))
    expect(rows.find(item => item.id === 'statusItem:counts')).toMatchObject({ label: 'Turns / steps', value: 'hidden' })
    expect(rows.find(item => item.id === 'statusItem:model')).toMatchObject({ label: 'Model', value: 'hidden' })
  })
  it('keeps one footer switch from rewriting what another one decides', () => {
    // The reported drift: turning a part off stored the whole visible set as a
    // narrowing, so a later density change showed nothing new — one switch had
    // silently frozen another.
    const hidden = applySettingValue(prefs, 'statusItem:cache', 'hidden')
    expect(resolveStatusBarConfig(hidden.statusBar).groups).toEqual(['context', 'speed'])
    const wider = applySettingValue(hidden, 'statusDensity', 'verbose')
    expect(resolveStatusBarConfig(wider.statusBar).groups)
      .toEqual(['context', 'tokens', 'speed', 'durations', 'counts'])
    // The part the reader did hide stays hidden at the wider density.
    expect(resolveStatusBarConfig(wider.statusBar).groups).not.toContain('cache')
  })

  it('lets a part its density omits be turned on', () => {
    // `standard` leaves activity out, so the row read `hidden` while `Space` on
    // it changed nothing. It is an addition now, and the row says so.
    const added = applySettingValue(prefs, 'statusItem:counts', 'shown')
    expect(statusItemRows(added).find(item => item.id === 'statusItem:counts')?.value).toBe('shown')
    expect(resolveStatusBarConfig(added.statusBar).groups).toEqual(['context', 'cache', 'speed', 'counts'])
    const removedAgain = applySettingValue(added, 'statusItem:counts', 'hidden')
    expect(statusItemRows(removedAgain).find(item => item.id === 'statusItem:counts')?.value).toBe('hidden')
  })

  it('labels every footer row with its own name', () => {
    // `Path` read `Workspace path on the first footer line.` — a description in
    // the label column, which pushed its value halfway across the row.
    const ids = ['context', 'cache', 'tokens', 'speed', 'durations', 'counts', 'model', 'effort', 'path', 'git', 'session']
    const labels = statusItemRows(prefs)
      .filter(item => ids.some(id => item.id === `statusItem:${id}`))
      .map(item => item.label)
    expect(labels).toEqual(['Model', 'Effort', 'Path', 'Git', 'Session', 'Context', 'Cache', 'Tokens', 'Latency / speed', 'Duration', 'Turns / steps'])
    for (const label of labels) expect(label.length).toBeLessThanOrEqual(15)
  })

  it('marks the selected row with the cursor glyph', () => {
    const selected = renderSettings(createSettings(prefs, 'colors'), theme, 40).lines.join('\n')
    expect(selected).toContain('❯')
    expect(selected).toContain('SGR styling')
  })

  it('renders a stable full-height framed panel', () => {
    const view = renderSettings(createSettings(prefs, 'statusEnabled'), theme, 60, 18)
    expect(view.lines).toHaveLength(18)
    expect(view.lines.every(line => visibleWidth(line) === 60)).toBe(true)
    expect(view.lines[0]).toMatch(/^╭─ .*Settings.*╮$/)
    expect(view.lines.at(-1)).toMatch(/^╰─+╯$/)
    expect(view.lines.join('\n')).toContain('● Terminal')
    expect(view.cursor.row).toBeGreaterThanOrEqual(3)
    const compact = renderSettings(createSettings(prefs, 'statusEnabled'), theme, 40, 10)
    expect(compact.lines).toHaveLength(10)
    expect(compact.lines.join('\n')).toContain('Session metrics')
    const tiny = renderSettings(createSettings(prefs, 'statusEnabled'), theme, 40, 8)
    expect(tiny.lines).toHaveLength(8)
    expect(tiny.lines.every(line => visibleWidth(line) === 40)).toBe(true)
    expect(tiny.lines.join('\n')).toContain('Session metrics')
  })

  it.each([40, 60, 80])('renders the Agent tab in display cells at width %i', (width) => {
    const view = renderSettings(createSettings(prefs, 'agentLanguage', agent), theme, width, 12)
    const text = view.lines.join('\n')
    expect(view.lines.every(line => visibleWidth(line) === width)).toBe(true)
    expect(text).toContain('● General')
    expect(text).toContain('Response language')
    expect(text).toContain('Auto')
  })

})

it.each([
  ['en', 'Send behavior while busy'],
  ['zh-CN', '繁忙时的发送行为'],
] as const)('finds the busy-send preference by its DeepSeek label (%s)', (language, label) => {
  const state = createSettings({ ...prefs, uiLanguage: language })
  const result = applySettingsEvent(state, { type: 'text', value: label })
  expect(result.kind).toBe('update')
  if (result.kind !== 'update') return
  const frame = renderSettings(result.state, createTheme(false, 'truecolor', 'dark', undefined, language), 100, 20)
  expect(frame.lines.join('\n')).toContain(label)
  expect(applySettingsEvent(result.state, key('right'))).toMatchObject({
    kind: 'apply', domain: 'tui', state: { prefs: { busyEnter: 'steer' } },
  })
})

it('persists paste protection and the notification mode', () => {
  expect(applySettingValue(prefs, 'busyEnter', 'Steer')).toMatchObject({ busyEnter: 'steer' })
  expect(applySettingValue(prefs, 'busyEnter', 'Queue')).toMatchObject({ busyEnter: 'queue' })
  expect(applySettingValue(prefs, 'pasteProtection', 'off')).toMatchObject({ pasteProtection: false })
  expect(applySettingValue(prefs, 'notifications', 'always')).toMatchObject({ notifications: 'always' })
  expect(tuiSettingItems(prefs).find(row => row.id === 'notifications')?.value).toBe('off')
})


it.each([32, 80])('shows setting scope at a stable boundary without overflowing %s columns', width => {
  const state = createSettings(prefs, undefined, agent)
  const items = tuiSettingItems(state.prefs, state.agent)
  const selected = items.findIndex(item => item.id === 'theme')
  const frame = renderSettings({ ...state, selected }, theme, width, 18)
  expect(frame.lines.join('\n')).toContain('Profile')
  expect(frame.lines.every(line => visibleWidth(line) <= width)).toBe(true)
  expect(frame.lines).toHaveLength(18)
  const language = renderSettings({ ...state, selected: 0 }, theme, width, 18)
  expect(language.lines).toHaveLength(frame.lines.length)
})


it('controls file change summaries from General and localizes the setting', () => {
  const items = tuiSettingItems(prefs, agent, undefined,
    [{ id: 'access', label: 'Default access', section: 'general', summary: 'Full access' }], undefined,
    [{ id: 'command:goal', group: 'General', label: 'Current goal', value: 'Open', values: [], action: 'goal' }])
  expect(items.slice(0, 9).map(item => item.id)).toEqual([
    'uiLanguage', 'agentLanguage', 'transcriptView', 'collapseTiming', 'foldedReplies', 'performanceUsage',
    'showFileChanges', 'plugin:access', 'command:goal',
  ])
  const state = createSettings(prefs, 'showFileChanges')
  const frame = renderSettings(state, createTheme(false, 'dark'), 100, 24).lines.join('\n')
  expect(frame).toContain('● General')
  expect(frame).toContain('File change summary')
  expect(applySettingsEvent(state, key('right'))).toMatchObject({ kind: 'apply', domain: 'tui', state: { prefs: { showFileChanges: false } } })
  expect(applySettingsEvent(state, key('ctrl+r'))).toEqual({ kind: 'reset', id: 'showFileChanges', label: 'File change summary' })
  expect(applySettingValue(prefs, 'showFileChanges', 'off').showFileChanges).toBe(false)
  expect(applySettingValue(prefs, 'foldedReplies', 'Final answer only').foldedReplies).toBe('final')
  expect(applySettingValue(prefs, 'foldedReplies', 'All replies').foldedReplies).toBe('all')
  expect(applySettingValue(prefs, 'transcriptView', 'Detailed steps').transcriptView).toBe('detailed')
  expect(applySettingValue(prefs, 'collapseTiming', 'Next message').collapseTiming).toBe('next-input')
  expect(applySettingValue(prefs, 'performanceUsage', 'Detailed summary').performanceUsage).toBe('detailed')
  const chinese = { ...prefs, uiLanguage: 'zh-CN' as const }
  expect(renderSettings(createSettings(chinese, 'showFileChanges'), createTheme(false, 'truecolor', 'dark', undefined, 'zh-CN'), 100, 24).lines.join('\n')).toContain('文件变更摘要')
  expect(renderSettings(createSettings(chinese, 'foldedReplies'), createTheme(false, 'truecolor', 'dark', undefined, 'zh-CN'), 100, 24).lines.join('\n')).toContain('收起后显示的回复')
  expect(renderSettings(createSettings(chinese, 'transcriptView'), createTheme(false, 'truecolor', 'dark', undefined, 'zh-CN'), 100, 24).lines.join('\n')).toContain('工作步骤展示')
  expect(renderSettings(createSettings(chinese, 'performanceUsage'), createTheme(false, 'truecolor', 'dark', undefined, 'zh-CN'), 100, 24).lines.join('\n')).toContain('性能与用量')
})


it.each(['en', 'zh-CN'] as const)('groups Models by task, searches localized headings and keeps configuration actions reachable (%s)', language => {
  const plugins = [
    { id: 'account:deepseek', label: 'DeepSeek account', description: 'Account and balance', section: 'models' as const, subgroup: 'Accounts and API keys', summary: 'Manage' },
    { id: 'models:providers', label: 'Endpoints and model lists', description: 'API URLs and model lists', section: 'models' as const, subgroup: 'Connection settings', summary: 'Configure' },
  ]
  const actions = [
    { id: 'command:model', label: 'Model and reasoning', description: 'Select a model', group: 'Models', subgroup: 'Model selection', value: 'deepseek-flash', values: [], action: 'model' },
    { id: 'command:login', label: 'Sign in / add API key', description: 'Sign in', group: 'Models', subgroup: 'Accounts and API keys', value: 'Choose provider', values: [], action: 'login' },
    { id: 'command:logout', label: 'Sign out / remove key', description: 'Sign out', group: 'Models', subgroup: 'Accounts and API keys', value: 'Choose provider', values: [], action: 'logout' },
  ]
  const settings = { ...prefs, uiLanguage: language }
  const items = tuiSettingItems(settings, undefined, undefined, plugins, undefined, actions)
  expect(items.filter(item => ['Model selection', 'Accounts and API keys', 'Connection settings'].includes(item.group ?? '')).map(item => item.id)).toEqual([
    'command:model', 'plugin:account:deepseek', 'command:login', 'command:logout', 'plugin:models:providers',
  ])
  const state = createSettings(settings, 'command:model', undefined, undefined, plugins, undefined, actions)
  const localized = createTheme(false, 'truecolor', 'dark', undefined, language)
  const screen = renderSettings(state, localized, 100, 24).lines.join('\n')
  const headings = language === 'en' ? ['Model selection', 'Accounts and API keys', 'Connection settings'] : ['模型选择', '账户与密钥', '连接配置']
  for (const heading of headings) expect(screen).toContain(heading)
  const next = applySettingsEvent(state, key('down'))
  expect(next.kind === 'update' && items[next.state.selected]?.id).toBe('plugin:account:deepseek')
  for (const [id, entry] of [['plugin:account:deepseek', 'account:deepseek'], ['plugin:models:providers', 'models:providers']]) {
    const chosen = createSettings(settings, id, undefined, undefined, plugins, undefined, actions)
    expect(applySettingsEvent(chosen, key('enter'))).toEqual({ kind: 'open-plugin', id: entry })
    const small = renderSettings(chosen, localized, 40, 12)
    expect(small.lines).toHaveLength(12)
    expect(small.lines.every(line => visibleWidth(line) === 40)).toBe(true)
    expect(small.lines.join('\n')).toContain('❯')
  }
  const searched = applySettingsEvent(state, { type: 'text', value: headings[1]! })
  expect(searched.kind).toBe('update')
  if (searched.kind === 'update') {
    expect(renderSettings(searched.state, localized, 100, 24).lines.join('\n')).toContain(language === 'en' ? '3 matches' : '3 项匹配')
  }
})


it.each(['en', 'zh-CN'] as const)('groups General and plugins while keeping item navigation stable (%s)', language => {
  const plugins = [
    { id: 'permission', label: 'Default access', description: 'Default', section: 'general' as const, subgroup: 'Session controls' },
    { id: 'preset', label: 'Default Agent preset', description: 'Default', section: 'general' as const, subgroup: 'Session controls' },
    { id: 'shell', label: 'Shell', description: 'Timeouts', section: 'tools' as const },
    { id: 'subagents', label: 'Subagents', description: 'Children', section: 'agent' as const },
    { id: 'codex', label: 'Codex', description: 'Integration', section: 'integrations' as const, subgroup: 'Agents' },
    { id: 'web', label: 'Web search and fetch', description: 'Web', section: 'integrations' as const },
  ]
  const actions = [
    { id: 'access', label: 'Current session access', description: 'Access', group: 'General', subgroup: 'Session controls', value: 'Full access', values: [], action: 'permission' },
    { id: 'goal', label: 'Current goal', description: 'Goal', group: 'General', subgroup: 'Session controls', value: 'Open', values: [], action: 'goal' },
    { id: 'preset', label: 'Current session preset', description: 'Preset', group: 'General', subgroup: 'Session controls', value: 'Standard', values: [], action: 'agent' },
    { id: 'plugins', label: 'Manage plugins', description: 'Manage', group: 'Features', subgroup: 'Plugins', value: 'Open', values: [], action: 'plugins' },
  ]
  const config = { ...prefs, uiLanguage: language }, features = defaultFeatureStates()
  const items = tuiSettingItems(config, agent, features, plugins, undefined, actions)
  const targets = [
    ['uiLanguage', 'Language'], ['access', 'Session controls'], ['transcriptView', 'Session preferences'],
    ['collapseTiming', 'Session preferences'], ['foldedReplies', 'Session preferences'],
    ['performanceUsage', 'Session preferences'], ['showFileChanges', 'Session preferences'],
    ['plugin:preset', 'Session controls'], ['preset', 'Session controls'], ['plugins', 'Plugins'],
    ['plugin:shell', 'Tools'], ['plugin:subagents', 'Agents'], ['plugin:codex', 'Agents'], ['plugin:web', 'Integrations'],
    ['feature:workspace-changes', 'Tools'],
  ]
  for (const color of [false, true]) {
    const localized = createTheme(color, 'truecolor', 'dark', undefined, language)
    for (const [id, heading] of targets) {
      const state = createSettings(config, id, agent, features, plugins, undefined, actions)
      expect(items[state.selected]?.group).toBe(heading)
      const frame = renderSettings(state, localized, 100, 30)
      expect(frame.lines.join('\n')).toContain(localized.text(heading!))
      for (const width of [40, 100]) {
        const small = renderSettings(state, localized, width, 12)
        expect(small.lines).toHaveLength(12)
        expect(small.lines.every(line => visibleWidth(line) === width)).toBe(true)
      }
      const end = applySettingsEvent(state, key('end'))
      expect(end.kind).toBe('update')
      if (end.kind === 'update') expect(applySettingsEvent(end.state, key('down'))).toEqual(end)
    }
  }
  let state = createSettings(config, 'uiLanguage', agent, features, plugins, undefined, actions)
  for (const id of ['agentLanguage', 'plugin:permission', 'plugin:preset', 'access', 'goal', 'preset',
    'transcriptView', 'collapseTiming', 'foldedReplies', 'performanceUsage', 'showFileChanges']) {
    const moved = applySettingsEvent(state, key('down'))
    expect(moved.kind).toBe('update')
    if (moved.kind === 'update') state = moved.state
    expect(items[state.selected]?.id).toBe(id)
  }
  expect(applySettingsEvent(state, key('down'))).toEqual({ kind: 'update', state })
  const current = createSettings(config, 'preset', agent, features, plugins, undefined, actions)
  expect(applySettingsEvent(current, key('enter'))).toEqual({ kind: 'open-command', name: 'agent' })
  const feature = createSettings(config, 'feature:workspace-changes', agent, features, plugins, undefined, actions)
  expect(applySettingsEvent(feature, key('right'))).toMatchObject({ kind: 'apply', domain: 'features' })
})


describe('settings panel hierarchy', () => {
  it('paints plugin summary tones when unselected and anchors group headings', () => {
    const entries = [
      { id: 'cua', label: 'Computer use', description: 'Desktop control', section: 'tools' as const, fields: [], summary: 'On', summaryTone: 'success' as const },
      { id: 'mcp', label: 'MCP servers', description: 'Server status', section: 'integrations' as const, fields: [], summary: 'None configured', summaryTone: 'warning' as const },
    ]
    const current = createTheme(true)
    const state = createSettings(prefs, 'plugin:mcp', undefined, undefined, entries)
    const frame = renderSettings(state, current, 90, 24)
    const text = frame.lines.map(stripAnsi).join('\n')
    expect(text).toContain('─ Tools')
    expect(text).toContain('─ Integrations')
    const line = frame.lines.find(row => stripAnsi(row).includes('Computer use'))
    expect(line).toContain(current.fg('success', 'On'))
    const selectedLine = frame.lines.find(row => stripAnsi(row).includes('MCP servers'))
    expect(selectedLine).not.toContain(current.fg('warning', 'None configured'))
  })

  it('colors unselected On/Off rows uniformly across General, Features, and Terminal', () => {
    const current = createTheme(true)
    const features = defaultFeatureStates()
    const entries = [
      { id: 'tmux-context', label: 'Terminal pane context', description: 'Pane layout', section: 'tools' as const, fields: ['enabled'],
        inline: { path: ['enabled'], value: 'On', choices: [{ label: 'On', value: 'true' }, { label: 'Off', value: 'false' }] }, summaryTone: 'success' as const },
      { id: 'agent-team', label: 'Agent team', description: 'Shared task board', section: 'agent' as const, fields: ['defaultEnabled'],
        inline: { path: ['defaultEnabled'], value: 'Off', choices: [{ label: 'On', value: 'true' }, { label: 'Off', value: 'false' }] }, summaryTone: 'muted' as const },
    ]
    const generalFrame = renderSettings(createSettings({ ...prefs, showFileChanges: true }, 'uiLanguage', undefined, features, entries), current, 90, 32)
    expect(generalFrame.lines.find(row => stripAnsi(row).includes('File change summary'))).toContain(current.fg('success', 'On'))

    const featuresFrame = renderSettings(createSettings(prefs, 'plugin:tmux-context', undefined, features, entries), current, 90, 32)
    expect(featuresFrame.lines.find(row => stripAnsi(row).includes('Terminal pane context'))).not.toContain(current.fg('success', 'On'))
    expect(featuresFrame.lines.find(row => stripAnsi(row).includes('Record file changes'))).toContain(current.fg('success', 'On'))
    expect(featuresFrame.lines.find(row => stripAnsi(row).includes('Agent team'))).toContain(current.fg('muted', 'Off'))
    expect(featuresFrame.lines.find(row => stripAnsi(row).includes('Timeline task tree'))).toContain(current.fg('muted', 'Off'))

    const terminalFrame = renderSettings(createSettings({ ...prefs, colors: true, copyOnSelect: false }, 'theme', undefined, features, entries), current, 90, 32)
    expect(terminalFrame.lines.find(row => stripAnsi(row).includes('Color'))).toContain(current.fg('success', 'On'))
    expect(terminalFrame.lines.find(row => stripAnsi(row).includes('Copy on select'))).toContain(current.fg('muted', 'Off'))
  })
})
