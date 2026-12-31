import { describe, expect, it } from 'vitest'
import { togglePromptSelection, selectedPromptAnswer, selectedFilteredPromptAnswer, refreshPromptOptions, maskPromptSecret, renderImagePreviewPage, renderPlanReviewPage, renderPromptSelector, renderPromptTreePage, type PromptSelectorState } from './prompt-selector.ts'
import { createTheme } from '../chrome/theme.ts'
import { stripAnsi, visibleWidth } from '../chrome/width.ts'

it.each([false, true])('shows document copy feedback in full pages and narrow cards (colors=%s)', colors => {
  const state: PromptSelectorState = { request: { title: 'Reader', question: '', presentation: 'document', detail: 'Selected text',
    options: [{ label: 'Close' }], allowCustom: false }, selected: 0, checked: new Set() }
  for (const width of [20, 40, 80]) {
    const before = renderPlanReviewPage(state, createTheme(colors), width, 24, '', 0, 'omdsh')
    const after = renderPlanReviewPage({ ...state, notice: 'Copied selection' }, createTheme(colors), width, 24, '', 0, 'omdsh')
    expect(after.lines.map(stripAnsi).join('\n')).toContain('Copied selection')
    expect(after.lines).toHaveLength(before.lines.length)
  }
})

function reviewState(overrides: Partial<PromptSelectorState> = {}): PromptSelectorState {
  return {
    request: {
      title: 'Plan review',
      question: 'Approve this plan and leave plan mode?',
      detail: ['# Implementation plan', ...Array.from({ length: 80 }, (_, index) => `- Step ${index + 1}`)].join('\n'),
      options: [
        { label: 'Approve', description: 'Leave plan mode.' },
        { label: 'Keep planning', description: 'Revise the plan.' },
      ],
      presentation: 'plan-review',
      approveValue: 'Approve',
      allowCustom: true,
    },
    selected: 0,
    checked: new Set(),
    ...overrides,
  }
}

it.each([false, true])('renders progress with cancellation hints and no answer editor (color=%s)', color => {
  const state: PromptSelectorState = { request: { title: 'Install plugin', question: 'demo 🐳', detail: 'Plugin installing · 1/2', presentation: 'progress' }, selected: 0, checked: new Set() }
  for (const width of [30, 60, 100]) {
    const frame = renderPromptSelector(state, createTheme(color), width, '', 0)
    const text = stripAnsi(frame.lines.join('\n'))
    expect(text).toContain('Esc cancel')
    expect(text).not.toContain('Enter')
    expect(frame.cursorVisible).toBe(false)
    expect(frame.lines.every(line => visibleWidth(line) <= width)).toBe(true)
  }
})

it('shows the selected filtered option’s action in a card', () => {
  const state: PromptSelectorState = { request: { title: 'Help', question: '', filterable: true, submitLabel: 'insert',
    options: [{ label: 'Keyboard shortcuts', submitLabel: 'read' }, { label: '/model', submitLabel: 'insert' }] }, selected: 0, checked: new Set() }
  expect(renderPromptSelector(state, createTheme(false), 60, '', 0).lines.join('\n')).toContain('[ Enter read ]')
  expect(renderPromptSelector(state, createTheme(false), 60, 'model', 5).lines.join('\n')).toContain('[ Enter insert ]')
})

describe('plan review page', () => {
  it.each([false, true])('does not leave an empty separator when a source reader has no custom actions (color=%s)', color => {
    for (const width of [30, 60, 130]) {
      const frame = renderPlanReviewPage({ request: { title: 'Approval', question: 'Exact invocation', presentation: 'document',
        documentSource: { text: 'command: echo hello' }, allowCustom: false, options: [{ label: 'Cancel' }] },
        selected: 0, checked: new Set() }, createTheme(color), width, 24, '', 0, 'omdsh')
      expect(stripAnsi(frame.lines.join('\n'))).not.toMatch(/·\s*·/u)
      expect(frame.lines.every(line => visibleWidth(line) === width)).toBe(true)
    }
  })
  it.each([false, true])('shows Ctrl+C only when a source reader supports interruption (color=%s)', color => {
    for (const width of [30, 40, 60, 100]) {
      const request = { title: 'Shell 中文 🐳', question: 'Output', presentation: 'document' as const,
        documentSource: { text: 'hello\n', status: '1 loaded' }, allowCustom: false,
        options: [{ label: 'Input', value: 'input' }] }
      const state = { request, selected: 0, checked: new Set<number>() }
      const ordinary = renderPlanReviewPage(state, createTheme(color), width, 24, '', 0, 'omdsh')
      expect(stripAnsi(ordinary.lines.join('\n'))).not.toContain('Ctrl+C interrupt')
      const shell = renderPlanReviewPage({ ...state, request: { ...request, interrupt: () => {} } }, createTheme(color), width, 24, '', 0, 'omdsh')
      expect(stripAnsi(shell.lines.join('\n'))).toContain('Ctrl+C interrupt')
      expect(shell.lines).toHaveLength(24)
      expect(shell.lines.every(line => visibleWidth(line) === width)).toBe(true)
    }
  })
  it.each([false, true])('keeps every document action visible with an explicit selection at narrow widths (color=%s)', color => {
    for (const width of [30, 40, 60, 100]) {
      const labels = ['Files', 'Previous', 'Next', 'Open', 'Editor']
      const frame = renderPlanReviewPage({ request: { title: 'File', question: 'a.txt', presentation: 'document', detail: 'Content',
        options: labels.map(label => ({ label })) }, selected: 4, checked: new Set() }, createTheme(color), width, 24, '', 0, 'omdsh')
      const text = stripAnsi(frame.lines.join('\n'))
      for (const label of labels) expect(text).toContain(`[ ${label} ]`)
      expect(text).toContain('› [ Editor ]')
      expect(frame.lines).toHaveLength(24)
      expect(frame.lines.every(line => visibleWidth(line) === width)).toBe(true)
    }
  })

  it('keeps the selected action inside a very short viewport', () => {
    const frame = renderPlanReviewPage({ request: { title: 'File', question: 'a.txt', presentation: 'document', detail: 'Content',
      options: ['Files', 'Preview', 'Previous', 'Next', 'Open', 'Editor'].map(label => ({ label })) },
      selected: 5, checked: new Set() }, createTheme(false), 30, 10, '', 0, 'omdsh')
    expect(frame.lines).toHaveLength(10)
    expect(frame.lines.every(line => visibleWidth(line) === 30)).toBe(true)
    expect(frame.lines.join('\n')).toContain('› [ Editor ]')
  })

  it('keeps a long Markdown plan inside the terminal viewport', () => {
    const frame = renderPlanReviewPage(reviewState(), createTheme(false), 100, 30, '', 0, 'omdsh')
    const text = stripAnsi(frame.lines.join('\n'))

    expect(frame.lines).toHaveLength(30)
    expect(frame.lines.every(line => visibleWidth(line) === 100)).toBe(true)
    expect(text).toContain('Plan review')
    expect(text).not.toContain('omdsh · ')
    expect(text).toContain('Implementation plan')
    expect(text).toMatch(/1–\d+\/\d+/u)
    expect(text).toContain('[ Approve ]')
    expect(frame.document?.maxStart).toBeGreaterThan(0)
    expect(frame.cursorVisible).toBe(false)
  })

  it('scrolls the document independently and reserves an in-frame feedback field', () => {
    const scrolled = renderPlanReviewPage(
      reviewState({ documentScroll: 10_000 }),
      createTheme(false),
      80,
      24,
      '',
      0,
      'omdsh',
    )
    expect(stripAnsi(scrolled.lines.join('\n'))).toMatch(/[2-9]\d*–(\d+)\/\1/u)
    expect(scrolled.document?.start).toBe(scrolled.document?.maxStart)

    const feedback = renderPlanReviewPage(
      reviewState({ selected: 1, feedback: true }),
      createTheme(false),
      80,
      24,
      'Cover the failure path',
      22,
      'omdsh',
    )
    const text = stripAnsi(feedback.lines.join('\n'))
    expect(feedback.lines).toHaveLength(24)
    expect(text).toContain('Revision feedback · optional')
    expect(text).toContain('Cover the failure path')
    expect(feedback.cursorVisible).toBe(true)
  })
})

describe('a question that is only text', () => {
  const textPrompt = (over: Record<string, unknown> = {}) => renderPromptSelector({
    request: { title: 'Advisor', question: 'What should the advisor answer?', allowCustom: true, ...over },
    selected: 0, checked: new Set(),
  } as unknown as PromptSelectorState, createTheme(false), 72, '', 0)

  it('uses one frame: the composer itself, not a card above a second editor', () => {
    // The card plus a separate editor under it drew two borders that each looked
    // like the place to type, two hint lines saying what Enter does, and a label
    // reading `answer` that named nothing new.
    const frame = textPrompt()
    const lines = frame.lines.map(line => stripAnsi(line))
    expect(lines.filter(line => /^[╭╰─]/u.test(line)).length).toBe(2)
    expect(lines[0]).toContain('Advisor')
    expect(lines[1]).toContain('What should the advisor answer?')
    // The keys ride the bottom rule rather than costing a row of their own.
    expect(lines[1]).not.toContain('enter')
    expect(lines.at(-1)).toContain('enter answer')
    expect(frame.cursorVisible).toBe(true)
    expect(frame.cursor.row).toBe(1)
  })

  it('embeds the input field inside one single card when supporting copy is present', () => {
    const frame = renderPromptSelector({
      request: {
        title: 'Parallel tool calls',
        question: 'Enter a value',
        detail: 'Current: 10 · Leave empty to reset to default.',
        allowCustom: true,
        submitLabel: 'save',
      },
      selected: 0,
      checked: new Set(),
    }, createTheme(false), 72, '10', 2)
    const lines = frame.lines.map(line => stripAnsi(line))
    const text = lines.join('\n')
    // Single rounded card: top and bottom borders only, no detached "custom answer" editor.
    expect(lines.filter(line => /^[╭╰]/u.test(line)).length).toBe(2)
    expect(text).not.toContain('custom answer')
    expect(text).toContain('Current: 10')
    expect(text).toContain('❯ 10')
    expect(text).toContain('enter save')
    expect(frame.cursorVisible).toBe(true)
    const inputRow = lines.findIndex(line => line.includes('❯ 10'))
    expect(frame.cursor.row).toBe(inputRow)
    expect(frame.cursor.column).toBe(8)
    expect(lines.every(line => visibleWidth(line) <= 72)).toBe(true)
  })

  it('masks secret inputs inside the single embedded card when detail is present', () => {
    const frame = renderPromptSelector({
      request: {
        title: 'API key',
        question: 'API key',
        detail: 'Leave empty to keep the saved credential.',
        allowCustom: true,
        secret: true,
        submitLabel: 'save',
      },
      selected: 0,
      checked: new Set(),
    }, createTheme(false), 72, 'sk-secret', 9)
    const lines = frame.lines.map(line => stripAnsi(line))
    const text = lines.join('\n')
    expect(lines.filter(line => /^[╭╰]/u.test(line)).length).toBe(2)
    expect(text).toContain('API key · hidden')
    expect(text).toContain('•••••••••')
    expect(text).not.toContain('sk-secret')
    expect(text).not.toContain('custom answer')
    expect(frame.cursorVisible).toBe(true)
  })
})

describe('secret prompt', () => {
  it('masks the value without changing editor indices or exposing the key', () => {
    const secret = 'sk-secret-value'
    const state: PromptSelectorState = {
      request: {
        title: 'Login to DeepSeek',
        question: 'Paste your DeepSeek API key',
        allowCustom: true,
        secret: true,
      },
      selected: 0,
      checked: new Set(),
    }
    const frame = renderPromptSelector(state, createTheme(false), 72, secret, secret.length)
    const text = stripAnsi(frame.lines.join('\n'))

    expect(maskPromptSecret(secret)).toBe('•'.repeat(secret.length))
    expect(text).not.toContain(secret)
    expect(text).toContain('•'.repeat(secret.length))
    // The label is the prompt's own title plus the fact that typing is masked, so
    // the frame names the thing being asked for instead of a generic `API key`.
    expect(text).toContain('· hidden')
    expect(frame.cursorVisible).toBe(true)
  })
})

describe('selector density', () => {
  it('keeps compact choices and their descriptions on one row', () => {
    const state: PromptSelectorState = {
      request: {
        title: 'Model',
        question: 'Choose a model',
        presentation: 'card',
        filterable: true,
        allowCustom: false,
        options: [
          { label: 'deepseek-v4-flash', description: 'DeepSeek-V4-Flash' },
          { label: 'deepseek-v4-pro', description: 'DeepSeek-V4-Pro' },
        ],
      },
      selected: 0,
      checked: new Set(),
    }

    const frame = renderPromptSelector(state, createTheme(false), 80, '', 0)
    const rows = frame.lines.map(stripAnsi)

    // One row per choice: the shared list row puts the description in its own
    // column instead of trailing an em dash, so long labels line up with each
    // other rather than pushing their descriptions to different columns.
    expect(rows.some(row => /deepseek-v4-flash\s+DeepSeek-V4-Flash/u.test(row))).toBe(true)
    expect(rows.some(row => /deepseek-v4-pro\s+DeepSeek-V4-Pro/u.test(row))).toBe(true)
    expect(rows.every(row => !row.includes('—'))).toBe(true)
  })
})

describe('timed question cards', () => {
  it.each([false, true])('keeps the countdown and multilingual answer padding within display cells (colors=%s)', (colors) => {
    const state: PromptSelectorState = {
      request: { title: 'Question', question: '选择项目范围 🐳',
        options: [{ label: '项目范围 e\u0301' }], skippable: true, dismissLabel: 'Later',
        wait: { deadline: Date.now() + 120_000, hold: () => {} },
      }, selected: 0, checked: new Set(),
    }
    for (const width of [30, 60, 90]) {
      const frame = renderPromptSelector(state, createTheme(colors), width, '自定义答案 🐳', 6)
      expect(frame.lines.every(line => visibleWidth(line) <= width), `width=${width}`).toBe(true)
    }
    const frame = renderPromptSelector(state, createTheme(colors), 90, '', 0)
    const text = stripAnsi(frame.lines.join('\n'))
    expect(text).toContain('Continues in')
    expect(text).toContain('ctrl+t take time')
    expect(text).toContain('esc later')
    expect(text).toContain('ctrl+s skip')
    const reject = renderPromptSelector({
      ...state,
      request: { ...state.request, wait: { ...state.request.wait!, mode: 'reject' } },
    }, createTheme(colors), 90, '', 0)
    expect(stripAnsi(reject.lines.join('\n'))).toContain('Times out in')
    const held = renderPromptSelector({ ...state, waitHeld: true }, createTheme(colors), 90, '', 0)
    expect(stripAnsi(held.lines.join('\n'))).toContain('Take your time')
  })
})


it('renders scrolling documents in bounded cells and keeps action selection visible', () => {
  for (const color of [false, true]) for (const width of [24, 40, 80]) {
    const state = reviewState()
    state.request = { ...state.request, presentation: 'document', question: '文件 🐳', detail: Array.from({ length: 30 }, (_, index) => `文档 e\u0301 🐳 ${index}`).join('\n'),
      options: [{ label: 'Open', value: 'open' }, { label: 'Files', value: 'files' }], actions: [{ key: 'o', label: 'open', valuePrefix: 'open' }] }
    state.documentScroll = Number.POSITIVE_INFINITY
    const frame = renderPlanReviewPage(state, createTheme(color), width, 20, '', 0, 'omdsh')
    expect(frame.lines).toHaveLength(20)
    expect(frame.lines.every(line => visibleWidth(line) <= width)).toBe(true)
    expect(stripAnsi(frame.lines.join('\n'))).toContain('29')
    expect(frame.document!.start).toBe(frame.document!.maxStart)
  }
})


describe('Session Library footer actions', () => {
  it.each([false, true])('keeps view switching actionable when empty (colors=%s)', colors => {
    const frame = renderPromptSelector({ request: { title: 'Session Library', question: '', allowCustom: false, options: [], actions: [
      { key: 'Alt+R', label: 'rename', valuePrefix: 'rename:' }, { key: 'Alt+P', label: 'pin/unpin', valuePrefix: 'pin:' },
      { key: 'Alt+A', label: 'archive', valuePrefix: 'archive:' },
      { key: 'Alt+V', label: 'archived sessions', valuePrefix: 'view:', scope: 'list' },
    ] }, selected: 0, checked: new Set() }, createTheme(colors), 60, '', 0)
    const text = stripAnsi(frame.lines.join(' '))
    expect(text).not.toContain('Alt+A')
    expect(text).not.toContain('enter answer')
    expect(frame.actions).toHaveLength(1)
    expect(frame.actions![0]!.key).toBe('alt+v')
    expect(text).toContain('Alt+V')
    expect(frame.lines.every(line => visibleWidth(line) <= 60)).toBe(true)
  })
})


describe('live prompt choices', () => {
  const choices = [{ label: '你好 🐳', value: 'a' }, { label: 'Beta', value: 'b' }, { label: 'Gamma', value: 'c' }]
  it('retains selected and checked identities through reordering and filtering', () => {
    const state: PromptSelectorState = { request: { title: 'Queue', question: '', options: choices, presentation: 'card', filterable: true }, selected: 1, checked: new Set([0, 1]), previewScroll: 5 }
    const reordered = refreshPromptOptions(state, [choices[1]!, choices[2]!, choices[0]!], '')
    expect(reordered.selected).toBe(0)
    expect(reordered.checked).toEqual(new Set([0, 2]))
    expect(reordered.previewScroll).toBe(5)
    const filtered = refreshPromptOptions({ ...state, selected: 0 }, [choices[2]!, choices[1]!], 'beta')
    expect(filtered.selected).toBe(0)
    expect(filtered.checked).toEqual(new Set([1]))
  })
  it.each([false, true])('clamps a removed selection, resets its preview and handles an empty list (color=%s)', color => {
    const state: PromptSelectorState = { request: { title: 'Queue', question: '', options: choices, presentation: 'card' }, selected: 1, checked: new Set(), previewScroll: 99 }
    const next = refreshPromptOptions(state, [choices[0]!, choices[2]!], '')
    expect(next.selected).toBe(1)
    expect(next.previewScroll).toBe(0)
    const empty = refreshPromptOptions(next, [], '')
    expect(empty.selected).toBe(0)
    for (const width of [24, 40, 80]) {
      for (const current of [next, empty]) {
        const frame = renderPromptSelector(current, createTheme(color), width, '', 0)
        expect(frame.lines.length).toBeLessThanOrEqual(20)
        expect(frame.lines.every(line => visibleWidth(line) <= width)).toBe(true)
      }
    }
  })
})


describe('image preview page', () => {
  it.each([false, true])('reserves padded image cells and readable actions across sizes (color=%s)', colors => {
    const state: PromptSelectorState = { selected: 1, checked: new Set(), request: { title: 'Image preview', question: '中文🐳e\u0301.png',
      documentImage: { data: new Uint8Array([0]), width: 640, height: 320, description: 'PNG · 640 × 320 px' },
      options: [{ label: 'Previous' }, { label: 'Open' }, { label: 'Close' }] } }
    for (const [width, height] of [[24, 10], [40, 14], [80, 24], [120, 40]]) {
      const frame = renderImagePreviewPage(state, createTheme(colors), width!, height!, 'omdsh', 'kitty', { width: 8, height: 16 })
      expect(frame.lines).toHaveLength(height!)
      expect(frame.lines.every(line => visibleWidth(line) === width)).toBe(true)
      expect(frame.image!.column).toBeGreaterThanOrEqual(4)
      expect(frame.image!.column + frame.image!.columns).toBeLessThanOrEqual(width! - 4)
      expect(frame.image!.row + frame.image!.rows).toBeLessThanOrEqual(height! - 4)
      expect(stripAnsi(frame.lines[frame.actions!.find(action => action.index === 1)!.row]!)).toContain('› [ Open ]')
      expect(frame.cursorVisible).toBe(false)
    }
    const fallback = renderImagePreviewPage(state, createTheme(colors), 80, 24, 'omdsh')
    expect(fallback.image).toBeUndefined()
    expect(stripAnsi(fallback.lines.join('\n'))).toContain('Inline images are unavailable')
  })
})


it.each([[60, 24], [24, 9]])('paints filtered multi-select checkboxes by original identity at %sx%s', (width, _height) => {
  const state: PromptSelectorState = { request: { title: 'Models', question: '', presentation: 'card', filterable: true, multiSelect: true, options: [{ label: 'Alpha', value: 'a' }, { label: 'Beta', value: 'b' }] }, selected: 0, checked: new Set([1]) }
  const frame = renderPromptSelector({ ...state, request: { ...state.request, allowCustom: false } }, createTheme(false), width, 'Beta', 4)
  expect(stripAnsi(frame.lines.join('\n'))).toContain('[x] Beta')
  expect(togglePromptSelection(state, 'Beta').checked).toEqual(new Set())
  expect(selectedPromptAnswer({ ...state, checked: new Set(), request: { ...state.request, allowEmptySelection: true } })).toBe('')
  expect(selectedPromptAnswer({ ...state, checked: new Set() })).toBeNull()
})

describe('a filterable card', () => {
  const options = [
    { label: 'hello from the model', value: 'a', description: '1 line', preview: 'hello from the model' },
    { label: 'the build failed', value: 'b', description: '2 lines' },
  ]
  const card = (input: string) => renderPromptSelector(
    { request: { title: 'Copy', question: 'Choose what to copy', filterable: true, allowCustom: false, options }, selected: 0, checked: new Set() },
    createTheme(false),
    70,
    input,
    input.length,
  )
  const text = (input: string) => stripAnsi(card(input).lines.join('\n'))

  it('draws the query and how much it kept', () => {
    // The paged list printed the query; the card filtered on it without showing
    // it, so the rows narrowed while the reader's own words appeared nowhere.
    const shown = text('build')
    expect(shown).toContain('build · 1/1')
    expect(shown).not.toContain('⌕')
    expect(shown).not.toContain('type to filter')
    expect(shown).toContain('the build failed')
    expect(shown).not.toContain('hello from the model')
  })

  it('says the query matched nothing and stops advertising Enter', () => {
    // An empty frame reads as a broken list; `enter select` there promises a key
    // the handler swallows.
    const shown = text('zzz')
    expect(shown).toContain('No match for “zzz”')
    expect(shown).toContain('no match')
    expect(shown).not.toContain('enter select')
    expect(shown).toContain('esc cancel')
  })

  it('says what to do before anything is typed', () => {
    expect(text('')).toContain('type to filter')
    expect(text('')).not.toContain('⌕')
  })

  it.each([false, true])('aligns the plain filter caret with typed text in both languages (colors=%s)', colors => {
    for (const language of ['en', 'zh-CN'] as const) {
      for (const [input, cursor] of [['', 0], ['build', 5], ['中文🐳é', 4], ['中文🐳é', 6]] as const) {
        const frame = renderPromptSelector({ request: { title: 'Pick', question: '', filterable: true, allowCustom: false,
          options: [{ label: input || 'build' }] }, selected: 0, checked: new Set() }, createTheme(colors, false, 'dark', undefined, language), 40, input, cursor)
        const row = stripAnsi(frame.lines[frame.cursor.row]!)
        const content = input || (language === 'en' ? 'type to filter' : '输入以筛选')
        expect(row).toContain(content)
        expect(row).not.toContain('⌕')
        expect(frame.cursor.column).toBe(visibleWidth(row.slice(0, row.indexOf(content))) + visibleWidth(input.slice(0, cursor)))
      }
    }
  })

  it('marks a preview that was cut off', () => {
    const long = renderPromptSelector(
      { request: { title: 'Copy', question: 'q', filterable: true, allowCustom: false,
        options: [{ label: 'x', value: 'x', preview: Array.from({ length: 9 }, (_, at) => `line ${at}`).join('\n') }] }, selected: 0, checked: new Set() },
      createTheme(false), 60, '', 0,
    )
    expect(stripAnsi(long.lines.join('\n'))).toContain('… 6 more lines')
  })
})

describe('a tree row says everything the option knows', () => {
  it('draws the description and the badge tone the card mode draws', () => {
    // The page used to drop both, so a full-screen tree lost the agent's phase
    // colour and its elapsed time — the two things that tell similar nodes apart.
    const frame = renderPromptTreePage({
      request: {
        title: 'Agent Hub',
        question: '',
        presentation: 'tree',
        filterable: true,
        allowCustom: false,
        options: [
          { value: 'child', label: 'review auth', description: 'running · 12s', badge: { label: 'working', tone: 'warning' } },
        ],
      },
      selected: 0,
      checked: new Set(),
    }, createTheme(true), 100, 20, '', 0, 'omdsh')
    const rows = frame.lines
    const row = rows.find(line => stripAnsi(line).includes('review auth'))
    expect(row).toBeDefined()
    expect(stripAnsi(row!)).toContain('running · 12s')
    expect(stripAnsi(row!)).toContain('[working]')
    // The tone reaches the badge, so the colour is the caller's decision.
    expect(row).toContain(createTheme(true).fg('warning', '').slice(0, 5))
  })

  it('keeps the row inside the list column when the description is long', () => {
    const frame = renderPromptTreePage({
      request: {
        title: 'T',
        question: '',
        presentation: 'tree',
        filterable: true,
        allowCustom: false,
        options: [{ value: 'a', label: 'node', description: 'x'.repeat(400) }],
      },
      selected: 0,
      checked: new Set(),
    }, createTheme(false), 40, 20, '', 0, 'omdsh')
    expect(frame.lines.every(line => visibleWidth(line) <= 40)).toBe(true)
  })
})

describe('preview format', () => {
  const card = (option: Record<string, unknown>) => stripAnsi(renderPromptSelector(
    { request: { title: 'X', question: 'q', filterable: true, allowCustom: false, options: [option] }, selected: 0, checked: new Set() },
    createTheme(false), 60, '', 0,
  ).lines.join('\n'))
  const tree = (option: Record<string, unknown>) => stripAnsi(renderPromptTreePage(
    { request: { title: 'X', question: '', presentation: 'tree', filterable: true, allowCustom: false, options: [option] },
      selected: 0, checked: new Set() },
    createTheme(false), 100, 20, '', 0, 'omdsh',
  ).lines.join('\n'))

  it('reads a preview as plain text by default, and the same way on both surfaces', () => {
    const option = { value: 'a', label: 'node', preview: 'a **bold** word' }
    expect(card(option)).toContain('a **bold** word')
    expect(tree(option)).toContain('a **bold** word')
  })

  it('renders markdown only where the caller asked for it', () => {
    // Before this, the tree page rendered markdown unconditionally and the card
    // rendered text, so one field meant two things depending on the surface.
    const option = { value: 'a', label: 'node', preview: 'a **bold** word', previewFormat: 'markdown' }
    expect(card(option)).toContain('a bold word')
    expect(card(option)).not.toContain('**')
    expect(tree(option)).toContain('a bold word')
    expect(tree(option)).not.toContain('**')
  })
})

describe('a disabled row', () => {
  const request = {
    title: 'X', question: '', presentation: 'tree' as const, filterable: true, allowCustom: false,
    options: [
      { value: 'group', label: 'workflow group', disabled: true },
      { value: 'child', parentValue: 'group', label: 'child agent' },
    ],
  }

  it('is focusable but carries no answer', () => {
    const state = { request, selected: 0, checked: new Set() }
    expect(selectedFilteredPromptAnswer(state, '')).toBeNull()
    expect(selectedPromptAnswer(state)).toBeNull()
    expect(selectedFilteredPromptAnswer({ ...state, selected: 1 }, '')).toBe('child')
  })

  it('is drawn without the cursor colour, so it does not read as a destination', () => {
    const frame = renderPromptTreePage({ request, selected: 0, checked: new Set() }, createTheme(true), 100, 20, '', 0, 'omdsh')
    const row = frame.lines.find(line => stripAnsi(line).includes('workflow group'))
    expect(row).toBeDefined()
    expect(row).not.toContain(createTheme(true).fg('accent', '').slice(0, 5) + 'workflow group')
  })
})


it.each(['', 'edited message'])('renders free-text edits without list-empty warnings (input=%s)', input => {
  const frame = renderPromptSelector({ request: { title: 'Edit Queued Message', question: 'Enter saves', detail: 'Worker', allowCustom: true }, selected: 0, checked: new Set() }, createTheme(false), 80, input, input.length)
  const text = stripAnsi(frame.lines.join('\n'))
  expect(text).toContain('Worker')
  expect(text).not.toContain('No match')
  expect(text).not.toContain('Nothing to choose')
  expect(text).toContain(input)
  expect(frame.cursorVisible).toBe(true)
})

it('translates the scroll hint without translating option content', () => {
  const frame = renderPromptSelector({ request: { title: 'Models', question: '', options: [{ label: 'Settings' }, { label: 'General' }, { label: 'Running' }] }, selected: 0, checked: new Set() },
    createTheme(false, 'truecolor', 'dark', undefined, 'zh-CN'), 60, '', 0, 2)
  const output = frame.lines.map(stripAnsi).join('\n')
  expect(output).toContain('1/3 · 滚动查看更多')
  expect(output).toContain('Settings')
  expect(output).toContain('General')
})

it.each([false, true])('aligns Provider badges within the prompt border (colors=%s)', colors => {
  const options = [
    { label: 'DeepSeek account', description: 'signed in · shared with DSH', badge: { label: 'signed in', tone: 'success' as const } },
    { label: 'magpie', description: 'Magpie API key', badge: { label: 'stored locally', tone: 'success' as const } },
  ]
  for (const width of [60, 120, 240]) {
    const frame = renderPromptSelector({ request: { title: 'Provider', question: 'Choose a provider', options }, selected: 1, checked: new Set() }, createTheme(colors), width, '', 0)
    const rows = options.map(option => stripAnsi(frame.lines.find(line => stripAnsi(line).includes(option.label))!))
    const suffixes = rows.map((row, index) => row.slice(row.lastIndexOf(options[index]!.badge.label) + options[index]!.badge.label.length))
    expect(suffixes[0]).toBe(suffixes[1])
    expect(suffixes[0]).toMatch(/^ +│$/u)
    expect(frame.lines.every(line => visibleWidth(line) <= width)).toBe(true)
  }
})


it('keeps a prefilled answer separate from its empty-input hint', () => {
  const state: PromptSelectorState = { request: { title: 'Export', question: 'Save to file' }, selected: 0, checked: new Set() }
  const theme = createTheme(false)
  expect(renderPromptSelector(state, theme, 80, '', 0).lines.join('\n')).toContain('Save to file')
  const filled = renderPromptSelector(state, theme, 80, 'transcript.md', 13).lines.join('\n')
  expect(filled).toContain('transcript.md')
  expect(filled).not.toContain('Save to file')
})


describe('preview wrapping and filter coordinates', () => {
  it.each([false, true])('keeps wrapped preview rows inset and the filter cursor on its row (color=%s)', colors => {
    const state: PromptSelectorState = { request: { title: 'Tools', question: '', allowCustom: false, filterable: true,
      options: [{ label: 'subagent', preview: 'x'.repeat(108) }] }, selected: 0, checked: new Set() }
    const frame = renderPromptSelector(state, createTheme(colors), 40, '', 0)
    const lines = frame.lines.map(stripAnsi)
    const preview = lines.filter(line => line.includes('xxx'))
    expect(preview).toHaveLength(3)
    expect(preview.every(line => line.startsWith('│   '))).toBe(true)
    expect(lines[frame.cursor.row]).toContain('type to filter')
    expect(frame.cursor.column).toBe(4)
  })

  it('keeps the filter cursor below wrapped questions and multiline details', () => {
    const state: PromptSelectorState = { request: { title: 'MCP', question: 'A long diagnostic question '.repeat(4),
      detail: 'Connection details\nA multiline diagnostic message', allowCustom: false, filterable: true,
      options: [{ label: 'docs', preview: 'short description' }] }, selected: 0, checked: new Set() }
    const frame = renderPromptSelector(state, createTheme(false), 40, 'doc', 2)
    expect(stripAnsi(frame.lines[frame.cursor.row]!)).toContain('doc · 1/1')
  })
})

it.each(['plain', 'markdown'] as const)('keeps %s previews padded across widths, Unicode and tabbed content', format => {
  for (const colors of [false, true]) for (const width of [24, 40, 80, 160, 240]) {
    for (const preview of ['Delegate a self-contained task to a subagent. '.repeat(12),
      '中文 🐳 e\u0301 '.repeat(30), 'BEGIN\t' + 'x'.repeat(200),
      '**Description** with `inline code` and a [link](https://example.com). '.repeat(12),
      '```ts\n\tconst value = "' + 'x'.repeat(200) + '"\n```']) {
      const state: PromptSelectorState = { request: { title: 'Preview', question: '', allowCustom: false, filterable: true,
        options: [{ label: 'selected_item', preview, ...(format === 'markdown' ? { previewFormat: 'markdown' as const } : {}) }] }, selected: 0, checked: new Set() }
      const frame = renderPromptSelector(state, createTheme(colors), width, '', 0)
      const lines = frame.lines.map(stripAnsi)
      const start = lines.findIndex(line => line.includes('selected_item')) + 2
      const previewRows = lines.slice(start, frame.cursor.row - 1)
      expect(previewRows.length).toBeLessThanOrEqual(4)
      expect(previewRows.every(line => line.startsWith('│   '))).toBe(true)
      expect(lines[frame.cursor.row]).toContain('type to filter')
      expect(frame.lines.every(line => visibleWidth(line) <= width)).toBe(true)
      expect(frame.lines.join('')).not.toContain('\t')
    }
  }
})

it('expands tabs before laying out a plain tree preview', () => {
  const state: PromptSelectorState = { request: { title: 'Session Tree', question: '', allowCustom: false,
    presentation: 'tree', options: [{ label: 'Turn', preview: 'BEGIN\t' + 'word '.repeat(30) }] }, selected: 0, checked: new Set() }
  const frame = renderPromptTreePage(state, createTheme(false), 80, 30, '', 0, 'omdsh')
  expect(frame.lines.join('')).not.toContain('\t')
  expect(frame.lines.every(line => visibleWidth(line) <= 80)).toBe(true)
})

it('keeps disabled values out of toggles and legacy answers', () => {
  const state: PromptSelectorState = {
    request: { title: 'Models', question: '', multiSelect: true, options: [
      { label: 'Disabled', disabled: true }, { label: 'Available' },
    ] },
    selected: 0,
    checked: new Set([0, 1]),
  }
  expect(togglePromptSelection(state)).toBe(state)
  expect(selectedPromptAnswer(state)).toBe('Available')
})

it.each([false, true])('pages a long card detail with its choices and mouse targets in view (colors=%s)', colors => {
  const state: PromptSelectorState = {
    request: { title: 'Review', question: 'Read the requested command', allowCustom: false,
      detail: Array.from({ length: 75 }, (_, index) => `detail row ${index + 1}`).join('\n'),
      options: [{ label: 'Allow' }, { label: 'Reject' }],
    },
    selected: 0, checked: new Set(),
  }
  const theme = createTheme(colors)
  const first = renderPromptSelector(state, theme, 48, '', 0, 2, 15)
  expect(first.lines).toHaveLength(15)
  expect(first.lines.map(stripAnsi).join('\n')).toContain('PgUp/PgDn')
  const next = renderPromptSelector({ ...state, documentScroll: first.document!.pageSize }, theme, 48, '', 0, 2, 15)
  expect(next.lines.map(stripAnsi).join('\n')).toContain(`detail row ${first.document!.pageSize + 1}`)
  expect(stripAnsi(next.lines[next.choices![0]!.row]!)).toContain('Allow')
  expect(stripAnsi(next.lines[next.actions![0]!.row]!)).toContain('[ Enter select ]')
})

it('reserves warning borders for permission and armed prompts while routine pickers use calm borders', () => {
  const colored = createTheme(true, 'truecolor', 'dark')
  const picker = renderPromptSelector({
    request: { title: 'Models', question: 'Choose model', allowCustom: false, options: [{ label: 'deepseek-chat' }] },
    selected: 0,
    checked: new Set(),
  }, colored, 60, '', 0)
  const approval = renderPromptSelector({
    request: { title: 'Approval', question: 'Allow shell?', attentionKind: 'permission', allowCustom: false, options: [{ label: 'Allow' }] },
    selected: 0,
    checked: new Set(),
  }, colored, 60, '', 0)
  const armed = renderPromptSelector({
    request: { title: 'Restore', question: 'Overwrite?', armMs: 500, allowCustom: false, options: [{ label: 'Cancel' }] },
    selected: 0,
    checked: new Set(),
  }, colored, 60, '', 0)
  expect(picker.lines[0]).toContain(colored.getFgAnsi('border'))
  expect(picker.lines[0]).not.toContain(colored.getFgAnsi('warning'))
  expect(approval.lines[0]).toContain(colored.getFgAnsi('warning'))
  expect(armed.lines[0]).toContain(colored.getFgAnsi('warning'))
})

it('omits the redundant header divider when a document reader has no subtitle and shows scroll position in the top border', () => {
  const theme = createTheme(false)
  const frame = renderPlanReviewPage({
    request: {
      title: 'Help · Shortcuts',
      question: '',
      presentation: 'document',
      detail: Array.from({ length: 30 }, (_, index) => `- Row ${index + 1}`).join('\n'),
      allowCustom: false,
      options: [{ label: 'Back', value: 'back' }],
    },
    selected: 0,
    checked: new Set(),
  }, theme, 70, 14, '', 0)
  expect(frame.lines[0]).toMatch(/^╭─ Help · Shortcuts ─+ 1–\d+\/30 ─╮$/)
  expect(frame.lines[1]).not.toMatch(/^├─/)
  expect(frame.lines[1]).toContain('Row 1')
})

it('omits a leading document title or section heading that duplicates the reader frame header', () => {
  const theme = createTheme(false)
  const render = (title: string, question: string, detail: string) => renderPlanReviewPage({
    request: { title, question, presentation: 'document', detail, allowCustom: false, options: [{ label: 'Back', value: 'back' }] },
    selected: 0,
    checked: new Set(),
  }, theme, 70, 14, '', 0).lines.map(stripAnsi)

  // Plain title line matching `Title · Subtitle` (e.g. `/context` -> Details)
  const contextLines = render('Context · Details', '', 'Context Details\n\n**1.7% used** · 1M tokens remaining')
  expect(contextLines[0]).toContain('Context · Details')
  expect(contextLines[1]).toContain('1.7% used')
  expect(contextLines.slice(1).join('\n')).not.toContain('Context Details')

  // Section view where `question` repeats the leading Markdown heading
  const sectionLines = render('Help · Shortcuts', 'Essential', '## Essential\n\n- `Enter` — Send the message')
  expect(sectionLines[1]).toContain('Essential')
  expect(sectionLines.slice(3).join('\n')).not.toContain('## Essential')
  expect(sectionLines[3]).toContain('Enter')

  // Exact heading, slash-prefixed command heading, and H1 bundle-name prefix
  expect(render('#1 · Implement parser', '', '## #1 · Implement parser\n\nStatus: in progress')[1]).toContain('Status: in progress')
  expect(render('/mcp', '', '## MCP\n\nManaged servers')[1]).toContain('Managed servers')
  expect(render('@scope/pkg · Details', '', '# @scope/pkg\n\nBundle overview')[1]).toContain('Bundle overview')
  expect(render('@scope/pkg · Details', '', '## @scope/pkg\n\nSubsection')[1]).toContain('## @scope/pkg')

  // Preserves headings that carry additional info (e.g. changelog date) or single-line documents
  expect(render('Changelog · v0.1.0', '', '## [0.1.0] - 2026-04-01\n\n### Added\n- Item')[1]).toContain('2026-04-01')
  expect(render('Same', '', '# Same')[1]).toContain('Same')
})


describe('settings card safety details', () => {
  it('keeps disabled badges visible in read-only and locked rows', () => {
    const state: PromptSelectorState = {
      request: { title: 'Read only', question: '', allowCustom: false, options: [
        { label: 'Search provider', value: 'search', disabled: true, badge: { label: 'Direct fetch', tone: 'muted' } },
        { label: 'System mouse and keyboard', value: 'input', disabled: true, badge: { label: 'Allowed', tone: 'warning' } },
      ] },
      selected: 0, checked: new Set(),
    }
    const frame = renderPromptSelector(state, createTheme(false), 70, '', 0, 10, 20)
    const text = stripAnsi(frame.lines.join('\n'))
    expect(text).toContain('Direct fetch')
    expect(text).toContain('Allowed')
  })

  it('keeps the summary when a free-text prompt also allows custom input', () => {
    const frame = renderPromptSelector({
      request: { title: 'Note', question: 'Type a note', allowCustom: true, summary: [{ label: 'Status', value: 'Enabled', tone: 'success' }] },
      selected: 0, checked: new Set(),
    }, createTheme(false), 70, '', 0, 10, 24)
    const text = stripAnsi(frame.lines.join('\n'))
    expect(text).toContain('Status')
    expect(text).toContain('Enabled')
    expect(text).toContain('Type a note')
    expect(frame.cursorVisible).toBe(true)
  })

  it('keeps overflow summary rows reachable through the detail scroll window', () => {
    const state: PromptSelectorState = {
      request: {
        title: 'Computer use', question: '', allowCustom: false,
        summary: [
          { label: 'Status', value: 'Enabled', tone: 'success' },
          { label: 'System mouse and keyboard', value: 'Blocked (default)', tone: 'muted' },
          { label: 'Accessibility', value: 'Not granted', tone: 'warning' },
          { label: 'Screen Recording', value: 'Allowed', tone: 'success' },
          { label: 'Helper application', value: 'DSH Computer Use.app' },
        ],
        detail: 'Restart the helper after changing Screen Recording.',
        options: [
          { label: 'Request Accessibility permission', value: 'req', group: 'System permissions' },
          { label: 'Open Accessibility settings', value: 'open', group: 'System permissions' },
        ],
      },
      selected: 0, checked: new Set(),
    }
    const first = renderPromptSelector(state, createTheme(false), 60, '', 0, 2, 15)
    expect(stripAnsi(first.lines.join('\n'))).toContain('… 3 more')
    expect(first.document?.maxStart).toBeGreaterThan(0)
    const scrolled = [0, 1, 2].map(scroll => stripAnsi(renderPromptSelector({ ...state, documentScroll: scroll }, createTheme(false), 60, '', 0, 2, 15).lines.join('\n')))
    expect(scrolled[0]).toContain('Accessibility')
    expect(scrolled[1]).toContain('Screen Recording')
    expect(scrolled[2]).toContain('Helper application')
  })
})

describe('structured settings cards', () => {
  const makeState = (): PromptSelectorState => ({
    request: {
      title: 'Computer use',
      question: '',
      allowCustom: false,
      summary: [
        { label: 'Status', value: 'Enabled', tone: 'success' },
        { label: 'Accessibility', value: 'Not granted', tone: 'warning' },
      ],
      options: [
        { label: 'Request Accessibility permission', value: 'req', group: 'System permissions', preview: 'Open macOS guidance to grant Accessibility access.', badge: { label: 'Not granted', tone: 'warning' } },
        { label: 'Open Accessibility settings', value: 'open', group: 'System permissions', preview: 'Open System Settings.' },
        { label: 'Disable Computer use', value: 'toggle', group: 'Enable / disable', tone: 'danger', submitLabel: 'Disable', badge: { label: 'Unload tools', tone: 'error' }, preview: 'Unload the native provider.' },
        { label: 'Back', value: 'back', tone: 'muted' },
      ],
    },
    selected: 0,
    checked: new Set(),
  })

  it.each([false, true])('draws aligned summary rows, group headings, and selected previews (colors=%s)', colors => {
    const frame = renderPromptSelector(makeState(), createTheme(colors), 80, '', 0, 10, 24)
    const text = stripAnsi(frame.lines.join('\n'))
    expect(text).toContain('Status')
    expect(text).toContain('Enabled')
    expect(text).toContain('Not granted')
    expect(text).toContain('─ System permissions')
    expect(text).toContain('─ Enable / disable')
    expect(text).toContain('Open macOS guidance')
    expect(text).toContain('❯ Request Accessibility permission')
    expect(text).toContain('[ Enter select ]')
    expect(frame.choices).toHaveLength(4)
    const options = makeState().request.options!
    for (const choice of frame.choices!) expect(stripAnsi(frame.lines[choice.row]!)).toContain(options[choice.index]!.label)
    const action = frame.actions![0]!
    expect(stripAnsi(frame.lines[action.row]!)).toContain('Enter')
    expect(frame.lines.every(line => visibleWidth(line) <= 80)).toBe(true)
  })

  it('hides groups emptied by filtering and keeps status values intact on narrow cards', () => {
    const state = makeState()
    state.request = { ...state.request, filterable: true }
    const filtered = renderPromptSelector(state, createTheme(false), 80, 'Disable', 7, 10, 24)
    const text = stripAnsi(filtered.lines.join('\n'))
    expect(text).not.toContain('System permissions')
    expect(text).toContain('Enable / disable')
    expect(text).toContain('Disable Computer use')
    const narrow = renderPromptSelector(makeState(), createTheme(false), 32, '', 0, 10, 24)
    const narrowText = stripAnsi(narrow.lines.join('\n'))
    expect(narrowText).toContain('Enabled')
    expect(narrowText).toContain('Not granted')
    expect(narrow.lines.every(line => visibleWidth(line) <= 32)).toBe(true)
  })

  it('trims preview and window rows on short structured cards without losing the summary', () => {
    const frame = renderPromptSelector(makeState(), createTheme(false), 60, '', 0, 3, 15)
    const text = stripAnsi(frame.lines.join('\n'))
    expect(frame.lines.length).toBeLessThanOrEqual(15)
    expect(text).toContain('Status')
    expect(text).toContain('System permissions')
    expect(frame.lines.every(line => visibleWidth(line) <= 60)).toBe(true)
  })
})
