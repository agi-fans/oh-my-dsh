import { readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import {
  applySlashCompletion,
  COMMAND_GROUPS,
  buildSlashArgumentCompletions,
  buildSlashCommandCompletions,
  BUILTIN_SLASH_COMMANDS,
  findLeadingSlashCommandStart,
  formatHelpText,
  leadingSlashCommandNameRange,
  matchHighlightRanges,
  parseSlashInput,
  renderAutocomplete,
  resolveSlashCommand,
  scoreCommandTextMatch,
  slashInlineHint,
  slashSuggestions,
} from './autocomplete.ts'
import { createTheme } from '../chrome/theme.ts'
import { visibleWidth, stripAnsi } from '../chrome/width.ts'
import { matchArgumentOptions } from '../session/session-controller.ts'

const theme = createTheme(false)

describe('findLeadingSlashCommandStart', () => {
  it('allows leading whitespace and rejects prose', () => {
    expect(findLeadingSlashCommandStart('/help')).toBe(0)
    expect(findLeadingSlashCommandStart('  /help')).toBe(2)
    expect(findLeadingSlashCommandStart('say /help')).toBe(null)
    expect(findLeadingSlashCommandStart('help')).toBe(null)
  })
})

describe('leadingSlashCommandNameRange', () => {
  it('covers the leading /name token the way parseSlashInput splits it', () => {
    expect(leadingSlashCommandNameRange('/')).toEqual({ start: 0, end: 1 })
    expect(leadingSlashCommandNameRange('/help')).toEqual({ start: 0, end: 5 })
    expect(leadingSlashCommandNameRange('  /copy text')).toEqual({ start: 2, end: 7 })
    expect(leadingSlashCommandNameRange('/foo:bar')).toEqual({ start: 0, end: 4 })
  })

  it('rejects prose, multiline buffers, and absolute-path lookalikes', () => {
    expect(leadingSlashCommandNameRange('say /help')).toBe(null)
    expect(leadingSlashCommandNameRange('/help\nmore')).toBe(null)
    expect(leadingSlashCommandNameRange('/tmp/foo')).toBe(null)
  })
})

describe('scoreCommandTextMatch', () => {
  it('ranks exact and prefix above fuzzy', () => {
    expect(scoreCommandTextMatch('help', 'help')).toBe(1000)
    expect(scoreCommandTextMatch('he', 'help')).toBe(900)
    expect(scoreCommandTextMatch('hlp', 'help')).toBeGreaterThan(0)
    expect(scoreCommandTextMatch('he', 'help')).toBe(scoreCommandTextMatch('he', 'hex'))
    expect(scoreCommandTextMatch('z', 'help')).toBe(0)
  })
})

describe('buildSlashCommandCompletions', () => {
  it('prioritizes common commands for an empty prefix', () => {
    const items = buildSlashCommandCompletions(BUILTIN_SLASH_COMMANDS, '')
    expect(items.map((item) => item.value)).toEqual([
      'settings', 'help', 'copy', 'tools', 'clear', 'quit',
    ])
  })

  it('matches aliases and still completes the canonical name', () => {
    const items = buildSlashCommandCompletions(BUILTIN_SLASH_COMMANDS, 'q')
    expect(items).toHaveLength(1)
    expect(items[0]?.value).toBe('quit')
    expect(items[0]?.label).toBe('q')
  })
})

describe('slashSuggestions', () => {
  it('suggests commands for a leading slash token', () => {
    const result = slashSuggestions('/he', 3)
    expect(result?.items[0]?.value).toBe('help')
    expect(result?.prefix).toBe('/he')
  })

  it('hides unsupported arguments and commands embedded in prose', () => {
    expect(slashSuggestions('/help ', 6)?.items.map(item => item.value)).toEqual(['full'])
    expect(slashSuggestions('run /he', 7)).toBe(null)
    expect(slashSuggestions('/he\nmore', 3)).toBe(null)
  })

  it('suggests a command\'s declared arguments after a space', () => {
    // `/copy` has no arguments any more: what it offers is a list of rows, not a
    // vocabulary to type. `/help full` is the remaining builtin with a static one.
    expect(slashSuggestions('/help f', 7)?.items.map(item => item.value)).toEqual(['full'])
    expect(slashSuggestions('/copy ', 6)).toBe(null)
    expect(slashSuggestions('/settings ', 10)).toBe(null)
  })

  it('discovers skills only by their names', () => {
    const commands = [
      ...BUILTIN_SLASH_COMMANDS,
      { name: 'code-review', description: 'Review a change for correctness', skill: { userOnly: false } },
      { name: 'research', description: 'Investigate primary sources', skill: { userOnly: true } },
    ]
    expect(slashSuggestions('/code', 5, commands)?.items[0]).toMatchObject({ value: 'code-review', label: 'code-review' })
    expect(resolveSlashCommand('skill:research', commands)).toBeUndefined()
    expect(slashSuggestions('/skill:', 7, commands)).toBeNull()
  })
})

describe('slashInlineHint', () => {
  it('shows the catalog after /name and remaining chars of a prefix', () => {
    expect(slashInlineHint('/help ', 6)).toBe('full')
    expect(slashInlineHint('/copy ', 6)).toBe(null)
    expect(slashInlineHint('/settings ', 10)).toBe(null)
    expect(slashInlineHint('/help ', 6)).toBe('full')
  })
})

describe('buildSlashArgumentCompletions', () => {
  it('completes a declared argument vocabulary', () => {
    const items = buildSlashArgumentCompletions(
      resolveSlashCommand('help')?.arguments ?? [],
      'fu',
    )
    expect(items).toHaveLength(1)
    expect(items[0]).toMatchObject({ value: 'full', kind: 'argument' })
  })

  it('offers nothing for an alias the command no longer declares', () => {
    // `/copy` used to advertise aliases like `command` for `cmd`; both are gone
    // with the kinds, so nothing may complete for that word any more.
    expect(buildSlashArgumentCompletions(resolveSlashCommand('copy')?.arguments ?? [], 'com')).toEqual([])
  })
})

describe('applySlashCompletion', () => {
  it('replaces the complete command name while preserving its arguments', () => {
    expect(applySlashCompletion('/model demo/alpha', 3, { value: 'model', label: 'model' }))
      .toEqual({ text: '/model demo/alpha', cursor: 7 })
  })

  it('replaces the whole argument query including text after the cursor', () => {
    expect(applySlashCompletion('/resume 项目 中文 简介', 10, { value: 'session-exact-id', label: '项目 中文 简介', kind: 'argument' }))
      .toEqual({ text: '/resume session-exact-id ', cursor: 25 })
  })

  it('replaces the live token with /name and a trailing space', () => {
    expect(applySlashCompletion('/he', 3, { value: 'help', label: 'help' })).toEqual({
      text: '/help ',
      cursor: 6,
    })
    expect(applySlashCompletion('  /q', 4, { value: 'quit', label: 'q' })).toEqual({
      text: '  /quit ',
      cursor: 8,
    })
  })

  it('replaces the live argument token without rewriting the command', () => {
    expect(applySlashCompletion('  /help fu', 10, {
      value: 'full',
      label: 'full',
      kind: 'argument',
    })).toEqual({ text: '  /help full ', cursor: 13 })
  })
})

describe('parseSlashInput / resolveSlashCommand', () => {
  it('splits name and args and resolves aliases', () => {
    expect(parseSlashInput('/help')).toEqual({ name: 'help', args: '' })
    expect(parseSlashInput('  /clear now  ')).toEqual({ name: 'clear', args: 'now' })
    expect(parseSlashInput('/foo:bar')).toEqual({ name: 'foo', args: 'bar' })
    expect(parseSlashInput('/')).toEqual({ name: '', args: '' })
    expect(parseSlashInput('hello')).toBe(null)
    expect(resolveSlashCommand('dirs')).toBeUndefined()
    expect(resolveSlashCommand('q')?.name).toBe('quit')
    expect(resolveSlashCommand('exit')?.name).toBe('quit')
    expect(resolveSlashCommand('?')?.name).toBe('help')
    expect(resolveSlashCommand('set')?.name).toBe('settings')
    expect(resolveSlashCommand('nope')).toBeUndefined()
  })
})

describe('formatHelpText / renderAutocomplete', () => {
  it('lists every builtin command', () => {
    const text = formatHelpText()
    expect(text).toContain('/help')
    expect(text).toContain('/settings')
    expect(text).toContain('/set')
    expect(text).not.toContain('/theme')
    expect(text).not.toContain('/hotkeys')
    expect(text).toContain('/help [full]')
    expect(text).toContain('/copy')
    expect(text).not.toContain('text|code|cmd|output')
    expect(text).not.toContain('/settings [')
    expect(text).toContain('/tools')
    expect(text).not.toContain('/pwd')
    expect(text).not.toContain('/dirs')
    expect(text).toContain('/clear')
    expect(text).toContain('/quit')
    expect(text).toContain('/q')
    expect(text).toContain('/exit')
  })

  it('groups plugin skills and formats commands as compact Markdown rows', () => {
    const text = formatHelpText([
      ...BUILTIN_SLASH_COMMANDS,
      { name: 'resume', description: 'Resume a durable session', inputHint: '[session-id]' },
      {
        name: 'code-review', skill: { userOnly: false },
        description: 'Review changes against repository standards and the originating specification',
      },
      { name: 'research', skill: { userOnly: true }, description: 'Investigate a question against high-trust primary sources' },
    ])
    const lines = text.split('\n')
    expect(lines[0]).toBe('Commands · 7 core · 2 skills')
    expect(text).toContain('**Application · 2**')
    expect(text).toContain('**Session · 2**')
    expect(text).not.toContain('| Command | Description |')
    expect(text).toContain('/resume [session-id]')
    expect(text).toContain('**Skills · 2**')
    expect(text).toContain('Type `/` and a skill name')
    expect(text).not.toContain('/skill:code-review')
    expect(lines.filter(line => line.startsWith('- `/'))).toHaveLength(7)
  })

  it('paints the selected row with a cursor and windows long lists', () => {
    const items = Array.from({ length: 8 }, (_, i) => ({
      value: 'c' + i,
      label: 'c' + i,
      description: 'd' + i,
    }))
    const lines = renderAutocomplete(items, 6, theme, 40)
    expect(lines.some((line) => line.includes('❯'))).toBe(true)
    expect(lines.some((line) => line.includes('/c6'))).toBe(true)
    expect(lines.some((line) => line.includes('7/8'))).toBe(true)
    expect(lines.every((line) => !line.includes('/c0'))).toBe(true)
  })

  it.each([false, true])('localizes skill markers without translating provider descriptions (colors=%s)', colors => {
    const items = buildSlashCommandCompletions([
      { name: 'manual', description: 'Settings', skill: { userOnly: true } },
      { name: 'review', description: '检查 🐳 é', skill: { userOnly: false } },
    ], '')
    const localized = createTheme(colors, 'truecolor', 'dark', undefined, 'zh-CN')
    const rows = renderAutocomplete(items, 0, localized, 70)
    expect(stripAnsi(rows.join('\n'))).toContain('仅用户调用 · Settings')
    expect(stripAnsi(rows.join('\n'))).toContain('技能 · 检查 🐳 é')
    for (const width of [18, 35, 70]) {
      expect(renderAutocomplete(items, 0, localized, width).every(row => visibleWidth(row) <= width)).toBe(true)
    }
  })

  it('paints unselected command names in the accent color', () => {
    const color = createTheme(true, true)
    const lines = renderAutocomplete(
      [
        { value: 'help', label: 'help', description: 'Show commands' },
        { value: 'quit', label: 'q', description: 'Quit' },
      ],
      0,
      color,
      40,
    )
    expect(lines.some(line => line.includes(color.bold(color.fg('accent', '/help'))))).toBe(true)
    expect(lines.some(line => line.includes(color.fg('accent', '/q')) && !line.includes(color.bold(color.fg('accent', '/q'))))).toBe(true)
  })

  it('paints argument rows without a leading slash', () => {
    const lines = renderAutocomplete(
      [{ value: 'dark', label: 'dark', description: 'Dark palette', kind: 'argument' }],
      0,
      theme,
      40,
    )
    expect(lines.some((line) => line.includes('dark'))).toBe(true)
    expect(lines.every((line) => !line.includes('/dark'))).toBe(true)
  })

  it('paints heading rows without a cursor and keeps session labels bare', () => {
    const lines = renderAutocomplete(
      [
        { value: '', label: 'Files & folders', kind: 'heading' },
        { value: '@README.md', label: 'README.md', kind: 'path' },
        { value: '', label: 'Session conversations', kind: 'heading' },
        { value: '@[notes](dsh-session:abc)', label: 'notes', kind: 'session' },
      ],
      1,
      theme,
      80,
    )
    expect(lines.some((line) => line.includes('Files & folders') && !line.includes('❯'))).toBe(true)
    expect(lines.some((line) => line.includes('❯') && line.includes('README.md'))).toBe(true)
    expect(lines.some((line) => line.includes('notes') && !line.includes('/notes'))).toBe(true)
    expect(lines.at(-1)).toContain('1/2 · ↑↓ select')
  })

  it('localizes the single-file menu without counting its heading', () => {
    const lines = renderAutocomplete([
      { value: '', label: 'Files & folders', kind: 'heading' },
      { value: '@README.md', label: 'README.md', kind: 'path' },
    ], 1, createTheme(false, false, 'dark', undefined, 'zh-CN'), 80)
    expect(lines[0]).toContain('文件与文件夹')
    expect(lines.at(-1)?.trim()).toBe('↑↓ 选择 · Tab 插入 · Enter 发送 · Esc 关闭')
  })
})


it('finds commands by their descriptions without duplicating aliases or hiding extensions', () => {
  const commands = [...BUILTIN_SLASH_COMMANDS, { name: 'plugin-demo', description: 'Inspect deployment health' }]
  expect(buildSlashCommandCompletions(commands, 'deployment')).toEqual([expect.objectContaining({ value: 'plugin-demo', label: 'plugin-demo' })])
  expect(formatHelpText(commands)).toContain('**Extensions · 1**')
  expect(buildSlashCommandCompletions(commands, 'set').filter(item => item.value === 'settings')).toHaveLength(1)
})

it('assigns every shipped TUI command to a task group', () => {
  const dir = fileURLToPath(new URL('../commands', import.meta.url))
  const names = readdirSync(dir)
    .filter(file => file.endsWith('.ts') && !file.endsWith('.spec.ts'))
    .flatMap(file => [...readFileSync(join(dir, file), 'utf8').matchAll(/name: '([a-z][a-z0-9-]*)'/gu)]
      .map(match => match[1]!))
  const assigned = new Set(COMMAND_GROUPS.flatMap(group => group.names))
  expect([...new Set(names)].filter(name => !assigned.has(name)).sort()).toEqual([])
})

describe('argument completion from live state', () => {
  it('shows and searches a session title but inserts its exact ID, including multiword queries', () => {
    const option = { value: 'session-12345678-long-id', label: 'omdsh 中文 简介 / API', description: '2h ago · done' }
    const commands = [{ name: 'resume', description: 'Resume', complete: (prefix: string) => matchArgumentOptions([option], prefix) }]
    for (const query of ['', '中文 简介', '12345678', '/ API']) {
      const text = `/resume ${query}`
      const item = slashSuggestions(text, text.length, commands)?.items[0]
      expect(item).toMatchObject({ ...option, kind: 'argument' })
      expect(applySlashCompletion(text, text.length, item!).text).toBe('/resume session-12345678-long-id ')
    }
    const items = slashSuggestions('/resume ', 8, commands)!.items
    for (const colors of [false, true]) {
      for (const width of [20, 40, 80, 120]) {
        const lines = renderAutocomplete(items, 0, createTheme(colors), width)
        expect(lines.every(line => visibleWidth(line) <= width)).toBe(true)
        expect(stripAnsi(lines.join('\n'))).not.toContain('session-12345678-long-id')
      }
    }
    expect(stripAnsi(renderAutocomplete(items, 0, theme, 100).join('\n'))).toContain('omdsh 中文 简介 / API')
  })

  const commands = [
    { name: 'model', description: 'Pick a model', complete: (prefix: string) => [
      { value: 'deepseek/flash', description: 'DeepSeek Flash' },
      { value: 'anthropic/opus', description: 'Claude Opus' },
    ].filter(option => option.value.includes(prefix.toLowerCase())) },
  ]

  it('completes the argument the reader is typing, without a picker', () => {
    const result = slashSuggestions('/model deep', 11, commands)
    expect(result?.items.map(item => item.value)).toEqual(['deepseek/flash'])
    expect(result?.items[0]).toMatchObject({ kind: 'argument' })
  })

  it('offers every candidate for an empty prefix', () => {
    expect(slashSuggestions('/model ', 7, commands)?.items).toHaveLength(2)
  })

  it('offers nothing when the prefix matches nothing, so the line stays the reader\'s', () => {
    expect(slashSuggestions('/model zzz', 10, commands)).toBeNull()
  })
})


it.each(['en', 'zh-CN'] as const)('finds Chinese command topics while preserving executable names (%s)', language => {
  const commands = [
    { name: 'model', description: 'Choose a model' }, { name: 'permission', description: 'Change access' },
    { name: 'resume', description: 'Browse history' }, { name: 'new', description: 'Start fresh' },
  ]
  expect(buildSlashCommandCompletions(commands, '模型', language).map(item => item.value)).toEqual(['model'])
  expect(buildSlashCommandCompletions(commands, '权限', language).map(item => item.value)).toEqual(['permission'])
  expect(buildSlashCommandCompletions(commands, '会话', language).map(item => item.value)).toEqual(['resume', 'new'])
  expect(slashSuggestions('/模型', 3, commands, language)?.items[0]?.value).toBe('model')
})

it('searches localized plugin descriptions and ranks exact names before description matches', () => {
  const commands = [{ name: 'example', description: 'Open settings' }, { name: 'settings', description: 'Preferences' }]
  expect(buildSlashCommandCompletions(commands, '设置', 'zh-CN').map(item => item.value)).toContain('example')
  expect(buildSlashCommandCompletions(commands, 'settings', 'zh-CN')[0]?.value).toBe('settings')
})

describe('@ completion matched-character highlights', () => {
  it('computes contiguous and subsequence match ranges without splitting surrogate pairs', () => {
    expect(matchHighlightRanges('auto', 'autocomplete.ts')).toEqual([[0, 4]])
    expect(matchHighlightRanges('act', 'autocomplete.ts')).toEqual([[0, 1], [4, 5], [10, 11]])
    expect(matchHighlightRanges('中文', 'demo-🐳-中文.md')).toEqual([[8, 10]])
    expect(matchHighlightRanges('', 'autocomplete.ts')).toEqual([])
  })

  it('highlights matched spans on @ candidates without altering plain text, width, or slash command rendering', () => {
    const color = createTheme(true, 'truecolor', 'dark')
    const items = [
      { value: '', label: 'Files & folders', kind: 'heading' as const },
      { value: '@src/views/autocomplete.ts', label: 'autocomplete.ts', description: 'src/views/autocomplete.ts', kind: 'path' as const },
      { value: '@src/views/中文🐳auto.ts', label: '中文🐳auto.ts', description: 'src/views/中文🐳auto.ts', kind: 'path' as const },
    ]
    const plainLines = renderAutocomplete(items, 1, color, 64)
    const highlighted = renderAutocomplete(items, 1, color, 64, 'auto')
    expect(highlighted.map(stripAnsi)).toEqual(plainLines.map(stripAnsi))
    // Selected item uses underline without injecting an inner bold/fg reset, and description highlights `auto` cleanly.
    expect(highlighted[1]).toContain(color.underline('auto'))
    expect(highlighted[1]).toContain(color.bold('auto'))
    // Unselected item highlights matched characters in bold accent without background fill.
    expect(highlighted[2]).toContain(color.bold(color.fg('accent', 'auto')))
    for (const width of [20, 32, 64]) {
      expect(renderAutocomplete(items, 1, color, width, 'auto').every(row => visibleWidth(row) <= width)).toBe(true)
    }

    const slashItems = [{ value: 'help', label: 'help', description: 'Show help' }]
    expect(renderAutocomplete(slashItems, 0, color, 40, 'he')).toEqual(renderAutocomplete(slashItems, 0, color, 40))
  })
})
