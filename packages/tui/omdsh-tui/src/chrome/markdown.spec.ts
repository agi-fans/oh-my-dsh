import { describe, expect, it, vi } from 'vitest'
import { renderInline, renderMarkdown, renderStreamingMarkdown } from './markdown.ts'
import { createTheme } from './theme.ts'
import { stripAnsi, visibleWidth } from './width.ts'
import { oracleWidth } from './width.oracle.ts'

const theme = createTheme(false)
const color = createTheme(true, true)
const plain = (source: string, width = 40): string =>
  renderMarkdown(source, theme, width).map(stripAnsi).join('\n')

describe('renderInline', () => {
  it('paints underscore emphasis, strikethrough, and markdown links', () => {
    expect(stripAnsi(renderInline('__bold__ and _italic_ and ~~old~~', theme))).toBe('bold and italic and old')
    expect(stripAnsi(renderInline('[docs](https://example.com)', theme))).toBe('docs (https://example.com)')
    expect(stripAnsi(renderInline('see https://example.com/x.', theme))).toBe('see https://example.com/x.')
  })

  it('does not italicize snake_case', () => {
    expect(renderInline('use foo_bar_baz here', theme)).toBe('use foo_bar_baz here')
  })

  it('wraps colored links in OSC 8', () => {
    const painted = renderInline('[docs](https://example.com)', color)
    expect(painted).toContain('\x1b]8;;https://example.com\x07')
    expect(painted).toContain('\x1b[4m')
    expect(painted).toContain(color.getFgAnsi('mdLink'))
  })
})

describe('renderMarkdown', () => {
  it.each([false, true])('reflows growing tables and multiline code exactly like a fresh render (color=%s)', colors => {
    const theme = createTheme(colors, 'truecolor')
    const table = '| Left | Right |\n| :--- | ---: |\n| 中文 | [late][id] |\n'
    const code = '```ts\n\tconst name = "🐳"\n/* comment\n\tconst value = 1'
    for (const width of [64, 25, 12, 64]) {
      for (const source of [
        table, table + '| a much longer column | 🐳 |', table.replace('---:', ':---:'),
        table + '\n[id]: https://example.com\n', code, code + '\n*/\nconst next = 2', code + '\n*/\n```',
      ]) expect(renderStreamingMarkdown(source, theme, width)).toEqual(renderMarkdown(source, theme, width))
    }
  })

  it.each([false, true])('matches a fresh document render at every streaming prefix (color=%s)', colors => {
    const theme = createTheme(colors, 'truecolor')
    const sources = [
      '# Intro\n\n[reference][id]\n\n- [item][id]\n\n[id]: https://example.com/late\n',
      'Intro\n\nHeading\n---\n\n| Name | Value |\n| --- | --- |\n| 中文 | 👩‍💻e\u0301 |\n',
      '```ts\n/* comment\ncontinued */\nconst value = "🐳"\n```\n\nTail',
      '> Quote\n>\n> 1. item\n>    - child\n\n- [ ] task\n\n  continuation\n\n---\n',
      'Formula $x^2$ and \\(y_1\\).\n\n$$\n\\frac{a}{b}\n$$\n\nTail',
      '<details>\n<summary>Summary</summary>\n\n**bold** and <br> text\n</details>',
    ]
    for (const width of [18, 60]) for (const source of sources) {
      for (let end = 1; end <= source.length; end++) {
        const prefix = source.slice(0, end)
        expect(renderStreamingMarkdown(prefix, theme, width)).toEqual(renderMarkdown(prefix, theme, width))
      }
      const style = { color: 'thinkingText' as const, italic: true, mathMode: 'source' as const }
      expect(renderStreamingMarkdown(source, theme, width, style)).toEqual(renderMarkdown(source, theme, width, style))
    }
  })

  it('reuses stable blocks but resolves later reference definitions in earlier content', () => {
    const fg = vi.fn(color.fg)
    const tracked = { ...color, key: `${color.key}:stream-test`, fg }
    const prefix = '# Cached heading\n\n[reference][late]\n\n- [item][late]\n\n'
    const initial = renderStreamingMarkdown(prefix, tracked, 80)
    expect(initial.map(stripAnsi).join('\n')).toContain('[reference][late]')
    fg.mockClear()
    const final = renderStreamingMarkdown(prefix + '[late]: https://example.com/updated\n\nTail', tracked, 80)
    expect(fg.mock.calls.some(([ink]) => ink === 'mdHeading')).toBe(false)
    expect(final.map(stripAnsi).join('\n')).toContain('reference (https://example.com/updated)')
    expect(final.map(stripAnsi).join('\n')).toContain('item (https://example.com/updated)')
    expect(initial.map(stripAnsi).join('\n')).toContain('[reference][late]')
    final[0] = 'caller mutation'
    expect(renderStreamingMarkdown(prefix + '[late]: https://example.com/updated\n\nTail', tracked, 80)[0]).not.toBe('caller mutation')
  })

  it.each([false, true])('invalidates changing Markdown blocks and presentation (color=%s)', colors => {
    const dark = createTheme(colors, 'truecolor', 'dark')
    const source = 'Stable\n\nHeading'
    renderStreamingMarkdown(source, dark, 50)
    expect(renderStreamingMarkdown(source + '\n---\n', dark, 50).map(stripAnsi).join('\n')).toContain('## Heading')
    renderStreamingMarkdown('intro\n\n| First | Second |', dark, 50)
    const table = renderStreamingMarkdown('intro\n\n| First | Second |\n| --- | --- |\n| 中文 | 🐳 |', dark, 50)
    expect(table.map(stripAnsi).join('\n')).toContain('│')
    renderStreamingMarkdown('```ts\n/* comment', dark, 50)
    expect(renderStreamingMarkdown('```ts\n/* comment */\nconst value = 1\n```\n\nDone', dark, 50).map(stripAnsi).join('\n')).toContain('Done')
    const text = 'Paragraph **bold** 中文👩‍💻 and $x^2$ '.repeat(8)
    const wide = renderStreamingMarkdown(text, dark, 80)
    const narrow = renderStreamingMarkdown(text, dark, 20)
    expect(narrow.length).toBeGreaterThan(wide.length)
    expect(narrow.every(row => oracleWidth(row) <= 20)).toBe(true)
    expect(renderStreamingMarkdown(text, dark, 80, { mathMode: 'source' }).map(stripAnsi).join('\n')).toContain('$x^2$')
    if (colors) expect(renderStreamingMarkdown(text, createTheme(true, 'truecolor', 'light'), 80)).not.toEqual(wide)
  })

  it('preserves HTML, entities and literal emphasis in code', () => {
    expect(plain('```html\n<div>Hello &amp; goodbye</div>\n```')).toContain('<div>Hello &amp; goodbye</div>')
    expect(plain('`<span>label &lt; x</span>`')).toBe('<span>label &lt; x</span>')
    expect(plain('    <div>Hello</div>')).toContain('<div>Hello</div>')
    expect(plain('`******`')).toBe('******')
    expect(plain('`first\n****** &amp; <div>`')).toBe('first ****** &amp; <div>')
    expect(plain('```text\nconst ticks = "```"\n****** &amp; <div>\n```')).toContain('****** &amp; <div>')
    expect(plain('    ' + ' '.repeat(30) + '******')).toContain(' '.repeat(30) + '******')
  })

  it('keeps unsupported and incomplete formulas verbatim instead of converting fragments', () => {
    expect(plain('$x^{2k}$')).toBe('x²ᵏ')
    expect(plain('$\\alpha + \\unknown{x}$')).toBe('$\\alpha + \\unknown{x}$')
    expect(plain('\\(x^2 + \\frac{1}')).toBe('\\(x^2 + \\frac{1}')
    expect(plain('$x^2 + \\frac{1}')).toBe('$x^2 + \\frac{1}')
    expect(plain('$x^{ab}$')).toBe('x^(ab)')
    expect(plain('$\\unknown{********}$')).toBe('$\\unknown{********}$')
    expect(plain('$\\unknown{`******`}$')).toBe('$\\unknown{`******`}$')
  })

  it('lets source mode retain complete math delimiters in colored and plain replies', () => {
    for (const colors of [false, true]) {
      const rows = renderMarkdown('Inline $x^2$.\n\n$$\n\\frac{a}{b}\n$$', createTheme(colors), 60, { mathMode: 'source' })
      expect(rows.map(stripAnsi).join('\n')).toContain('Inline $x^2$.')
      expect(rows.map(stripAnsi).join('\n')).toContain('$$\n  \\frac{a}{b}\n  $$')
      expect(rows.every(row => oracleWidth(row) <= 60)).toBe(true)
    }
  })

  it('lays out display fractions and preserves source when the layout does not fit', () => {
    const source = '$$\n\\frac{a+b}{c}\n$$'
    const lines = renderMarkdown(source, theme, 30).map(stripAnsi)
    expect(lines.map(line => line.trim())).toEqual(['a+b', '───', 'c'])
    expect(plain(source, 2).replaceAll('\n', '')).toContain('\\frac')
  })

  it('resolves Mermaid labels across declarations and retains edge labels', () => {
    const text = plain('```mermaid\nflowchart TD\nA[Start]\nB{Check}\nC[Done]\nA --> B\nB -->|yes| C\nB -->|no| A\n```')
    for (const label of ['Start', 'Check', 'Done', 'yes', 'no']) expect(text).toContain(label)
    expect(text).not.toContain('-->')
    expect(text).not.toContain('BDone')
  })

  it('renders headings, lists, quotes, and emphasis', () => {
    const text = plain('# Title\n\n- one\n- two\n\n> quote\n\n**bold** and `code`')
    expect(text).toContain('Title')
    expect(text).toContain('• one')
    expect(text).toContain('│ quote')
    expect(text).toContain('bold')
    expect(text).toContain('code')
  })

  it('wraps a long paragraph to the requested width', () => {
    const lines = renderMarkdown('word '.repeat(20).trim(), theme, 16)
    for (const line of lines) expect(visibleWidth(line)).toBeLessThanOrEqual(16)
    expect(lines.length).toBeGreaterThan(1)
  })

  it('nests lists, paints task boxes, and keeps + bullets', () => {
    const text = plain('- parent\n  - child\n+ plus\n- [ ] open\n- [x] done')
    expect(text).toContain('• parent')
    expect(text).toMatch(/ {2}• child/)
    expect(text).toContain('• plus')
    expect(text).toContain('○ open')
    expect(text).toContain('✔ done')
  })

  it('renders a GFM table with rounded chrome', () => {
    const text = plain('| Name | N |\n| --- | ---: |\n| a | 1 |\n| b | 2 |')
    expect(text).toContain('╭')
    expect(text).toContain('Name')
    expect(text).toContain('a')
    expect(text).toContain('1')
    expect(text).toContain('┼')
    expect(text).toContain('╰')
  })

  it.each([false, true])('aligns table columns in display cells (colors=%s)', (colors) => {
    const source = '| Left | Middle | Right |\n| :--- | :---: | ---: |\n| a | x | 9 |\n| 中 | 🐳 | 100 |'
    const lines = renderMarkdown(source, createTheme(colors), 40).map(stripAnsi)
    const row = lines.find(line => line.includes('│ a '))!
    expect(row.split('│').slice(1, -1)).toEqual([' a    ', '   x    ', '     9 '])
    const wide = lines.find(line => line.includes('│ 中 '))!
    expect(wide.split('│').slice(1, -1)).toEqual([' 中   ', '   🐳   ', '   100 '])
  })

  it.each([false, true])('keeps wide graphemes, multiline cells, and links within table columns (colors=%s)', (colors) => {
    const source = '| 中文 | Emoji | Link |\n| --- | :---: | ---: |\n| 长内容<br>短 | 🐳👩‍💻e\u0301 | [documentation](https://example.com) |'
    for (let width = 12; width <= 45; width += 1) {
      const lines = renderMarkdown(source, createTheme(colors), width)
      expect(lines.every(line => oracleWidth(line) <= width), `width=${width}`).toBe(true)
      expect(stripAnsi(lines.join('\n'))).toContain('🐳')
      // A bordered table has equally wide borders and wrapped data rows.
      if (stripAnsi(lines[0] ?? '').startsWith('╭')) {
        const tableWidth = oracleWidth(lines[0]!)
        expect(lines.every(line => oracleWidth(line) === tableWidth), `width=${width}`).toBe(true)
      }
    }
  })

  it('closes styles and hyperlinks before table padding and restores them on continuation rows', () => {
    const lines = renderMarkdown('| Link | Plain |\n| --- | --- |\n| [abcdefghijkabcdefghijkabcdefghijk](https://example.com) | x |', color, 38)
    const linkRows = lines.filter(line => /^[a-k]+$/u.test(stripAnsi(line).split('│')[1]?.trim() ?? ''))
    expect(linkRows.length).toBeGreaterThan(1)
    for (const line of linkRows) {
      expect(line).toContain('\x1b]8;;https://example.com\x07')
      expect(line).toContain('\x1b[4m')
      expect(line).toContain('\x1b[22;23;24;27;29;39m\x1b]8;;\x07')
    }
  })

  it('keeps the original table delimiters in the narrow-screen fallback', () => {
    const text = plain('| A | B | C |\n| :--- | :---: | ---: |\n| a | b | c |', 5)
    expect(text.replaceAll('\n', '')).toContain(':---:')
    expect(text.replaceAll('\n', '')).toContain('---:')
  })

  it.each([false, true])('uses labelled records when table columns cannot stay readable (colors=%s)', colors => {
    const source = '| Name | Count | State |\n| --- | ---: | --- |\n| 文件🐳 | 123 | ready |\n| Other | 456 | done |'
    const lines = renderMarkdown(source, createTheme(colors), 18)
    const text = lines.map(stripAnsi).join('\n')
    expect(text).toContain('Name: 文件🐳')
    expect(text).toContain('Count: 123')
    expect(text).toContain('State: ready')
    expect(text).toContain('Count: 456')
    expect(lines.every(line => oracleWidth(line) <= 18)).toBe(true)
    expect(text).not.toContain('╭')
  })

  it('sets a fenced code block behind a rail, without its fences', () => {
    // The fences are syntax, not content; printed, they made every block look
    // like a render that had not finished.
    const text = plain('```ts\nconst x = 1\n```')
    expect(text).toContain('│ const x = 1')
    expect(text).not.toContain('```')
  })

  it('keeps the rail on every wrapped row of a long code line', () => {
    const lines = renderMarkdown('```\n' + 'x'.repeat(40) + '\n```', theme, 20).map(stripAnsi)
    expect(lines.length).toBeGreaterThan(1)
    for (const line of lines) {
      expect(line.startsWith('  │ ')).toBe(true)
      expect(visibleWidth(line)).toBeLessThanOrEqual(20)
    }
  })

  it('keeps every table and list line inside the width', () => {
    const lines = renderMarkdown(
      '| left | right |\n| --- | --- |\n| a longish cell | more |\n\n- [x] wrap this task item onto many columns',
      theme,
      24,
    )
    for (const line of lines) expect(visibleWidth(line)).toBeLessThanOrEqual(24)
  })

  it('normalizes HTML and renders inline/block math', () => {
    const text = plain('<p>Hello<br>world &amp; friends</p>\n$x^2 \\le 4$\n$$\n\\sum x^2\n$$')
    expect(text).toContain('Hello\nworld & friends')
    expect(text).toContain('x² ≤ 4')
    expect(text).toContain('∑ x²')
    expect(plain('Array<T>')).toContain('Array<T>')
  })

  it('renders Mermaid as a stable terminal text diagram', () => {
    const text = plain('```mermaid\ngraph TD\nA[Start] --> B[Done]\n```')
    expect(text).toContain('Start')
    expect(text).toContain('Done')
    expect(text).toMatch(/[┌╭╔]/u)
    expect(text).not.toContain('-->')
    expect(text).not.toContain('AStart')
  })

  it.each([false, true])('retains Mermaid source for preferences, incomplete fences and narrow viewports (colors=%s)', colors => {
    const source = 'graph TD\nA[开始 🐳] --> B[结束]'
    const fenced = '```mermaid\n' + source + '\n```'
    const paint = (input: string, width = 80, style = {}) => renderMarkdown(input, createTheme(colors), width, style).map(stripAnsi).join('\n')
    expect(paint(fenced, 80, { mermaidMode: 'source' })).toContain('A[开始 🐳] --> B[结束]')
    expect(paint(fenced, 80, { color: 'thinkingText' })).toContain('-->')
    expect(paint('```mermaid\n' + source)).toContain('-->')
    expect(paint('````mermaid\n' + source + '\n```')).toContain('-->')
    expect(paint(fenced, 10)).toContain('graph')
    for (const width of [1, 4, 10, 80]) {
      const rows = renderMarkdown(fenced, createTheme(colors), width)
      expect(rows.every(row => oracleWidth(row) <= width)).toBe(true)
    }
    expect(paint(fenced)).not.toContain('-->')
    expect(paint('~~~~mermaid\n' + source + '\n~~~~')).not.toContain('-->')
    expect(paint('```mermaid\ngraph TD\nA[Start --> B\n```')).toContain('A[Start --> B')
    // Valid diagrams that exceed the viewport width explain why they fell back to source.
    const wide = '```mermaid\ngraph LR\nA[Starting] --> B[Middle] --> C[Finished]\n```'
    expect(paint(wide, 44)).toMatch(/diagram needs \d+ cols \(40 available\)/u)
    expect(paint(wide, 44)).toContain('A[Starting] --> B[Middle] --> C[Finished')
    expect(paint('```mermaid\ngraph TD\nA[Start --> B\n```', 44)).not.toContain('diagram needs')
    expect(paint(wide, 44, { mermaidMode: 'source' })).not.toContain('diagram needs')
  })

  it('joins wrapped source lines into one paragraph', () => {
    const text = plain('The function now\nreturns a promise.')
    expect(text).toContain('The function now returns a promise.')
    expect(text).not.toContain('now\nreturns')
  })

  it('keeps markdown escapes and nested emphasis', () => {
    expect(plain('\\*not italic\\*')).toBe('*not italic*')
    expect(plain('**bold *italic* still**')).toBe('bold italic still')
  })

  it('continues a list item and keeps nested children', () => {
    const text = plain('- item\n  continued\n  - child')
    expect(text).toContain('• item continued')
    expect(text).toMatch(/ {2}• child/)
  })

  it('renders setext headings and reference links', () => {
    const text = plain('Title\n=====\n\nSee [docs][ref].\n\n[ref]: https://example.com')
    expect(text).toContain('Title')
    expect(text).toContain('docs (https://example.com)')
    expect(text).not.toContain('[ref]')
  })

  it('renders images as labeled links and leaves currency alone', () => {
    expect(plain('![diagram](https://img.example/x.png)')).toContain('diagram (https://img.example/x.png)')
    expect(plain('Cost is $5 and $10 today.')).toBe('Cost is $5 and $10 today.')
  })

  it('does not treat shell $(...) as math, and keeps $x^2$ as math', () => {
    expect(plain('run $(cat <<EOF) and $x^2$')).toContain('$(cat <<EOF)')
    expect(plain('run $(cat <<EOF) and $x^2$')).toContain('x²')
  })

  it('sets a heading in bold and its own level markers, never underlined', () => {
    // Underline sits on the baseline and crowds a line of prose. Every level says
    // what it is with `#` markers instead, so H1 and H2 do not need a second
    // signal that only they can use.
    const painted = renderMarkdown('# one\n\n## two\n\n### three', color, 40)
    for (const [index, line] of painted.entries()) {
      expect(line, `line ${index}`).not.toMatch(/\x1b\[4m/u)
      expect(line).toContain(color.getFgAnsi('mdHeading'))
      expect(line).toMatch(/\x1b\[1m/u)
    }
    // Each level keeps its own marker, so the outline survives without underline.
    const text = stripAnsi(painted.join('\n'))
    expect(text).toContain('# one')
    expect(text).toContain('## two')
    expect(text).toContain('### three')
  })

  it('keeps headings on mdHeading when the surrounding style is body text', () => {
    const light = createTheme(true, true, 'light')
    const painted = renderMarkdown('# Title\n\nbody', light, 40, { color: 'text' }).join('\n')
    expect(painted).toContain(light.getFgAnsi('mdHeading'))
    expect(painted).toContain(light.getFgAnsi('text'))
    expect(painted.slice(0, painted.indexOf('Title'))).toContain(light.getFgAnsi('mdHeading'))
    expect(painted.slice(painted.indexOf('body') - 20)).toContain(light.getFgAnsi('text'))
  })

  it('keeps a surrounding thinking style after inline tokens', () => {
    const painted = renderMarkdown('note `pwd` and more', color, 40, { color: 'thinkingText', italic: true }).join('\n')
    const think = color.getFgAnsi('thinkingText')
    expect(painted).toContain('\x1b[3m')
    expect(painted).not.toContain('\x1b[2m')
    expect(painted).toContain(think)
    const afterCode = painted.slice(painted.indexOf('pwd'))
    expect(afterCode).toContain(think)
    expect(afterCode).toContain('more')
    expect(painted.slice(0, painted.indexOf('note'))).toContain(think)
    expect(painted.slice(painted.indexOf('pwd') - 20, painted.indexOf('pwd'))).toContain(think)
    expect(painted).not.toContain(color.getFgAnsi('mdLink'))
  })

  it('keeps thinking links and headings on thinkingText instead of body chrome', () => {
    const painted = renderMarkdown('see [docs](https://example.com)\n\n## Plan', color, 40, { color: 'thinkingText', italic: true }).join('\n')
    const think = color.getFgAnsi('thinkingText')
    expect(painted).toContain(think)
    expect(painted).not.toContain(color.getFgAnsi('mdLink'))
    expect(painted).not.toContain(color.getFgAnsi('mdHeading'))
    expect(painted).toContain('docs')
    expect(painted).toContain('Plan')
  })

  it('paints fence keywords with the syntax token instead of accent', () => {
    const painted = renderMarkdown('```ts\nconst x = 1\n```', color, 40).join('\n')
    expect(painted).toContain(color.getFgAnsi('mdKeyword'))
    expect(painted).not.toContain(color.getFgAnsi('accent') + 'const')
  })

  it('paints every codespan as code, whatever its shape', () => {
    // Inline code answers one question — "is this code" — so it has one ink. The
    // two-word threshold used to send a phrase to `muted`, which made inline code
    // grey in one length and violet in another with no reading benefit.
    const painted = renderMarkdown('use `git commit -F` then `pwd, and drop a summary that` done', color, 80).join('\n')
    const code = color.getFgAnsi('mdCode')
    expect(painted.split(code).length - 1).toBe(2)
    expect(painted).toContain('pwd, and drop a summary that')
    expect(painted).not.toContain(color.getFgAnsi('muted') + 'pwd')
  })
})

describe('pathological nesting', () => {
  it('renders deeply nested markdown instead of overflowing the stack', () => {
    const nested: readonly string[] = [
      '> '.repeat(2000) + 'deep',
      Array.from({ length: 2000 }, (_, i) => '  '.repeat(i) + '- item').join('\n'),
      '*'.repeat(5000) + 'x' + '*'.repeat(5000),
    ]
    for (const source of nested) {
      expect(() => renderMarkdown(source, theme, 80)).not.toThrow()
    }
    expect(plain('> '.repeat(2000) + 'deep', 80)).toContain('deep')
  })

  it('keeps fenced code bytes out of the nesting clamp', () => {
    const run = '*'.repeat(40)
    expect(plain('```\n' + run + '\n```', 80)).toContain(run)
  })
})

describe('tab expansion in block content', () => {
  it('keeps tab-indented fenced code inside the width budget', () => {
    const source = '```\n\tmodified: packages/tui/omdsh-tui/src/chrome/width.ts\n\t\tindented deeper\n```'
    for (const width of [72, 48, 32, 20]) {
      for (const line of renderMarkdown(source, theme, width)) {
        expect(oracleWidth(line), `width ${width}: ${JSON.stringify(stripAnsi(line))}`).toBeLessThanOrEqual(width)
        expect(stripAnsi(line)).not.toContain('\t')
      }
    }
  })

  it('keeps tab-indented table cells inside the width budget', () => {
    // The tab sits between words: a leading tab would be trimmed by the table
    // parser and the case would assert nothing.
    const source = '| File | State |\n| --- | --- |\n| src/\ta.ts | ✅ done |'
    for (const width of [40, 28]) {
      for (const line of renderMarkdown(source, theme, width)) {
        expect(oracleWidth(line), `width ${width}: ${JSON.stringify(stripAnsi(line))}`).toBeLessThanOrEqual(width)
        expect(stripAnsi(line)).not.toContain('\t')
      }
    }
  })
})

/** Read active SGR attributes at visible text, independently of paint helpers. */
function attributesAt(output: string, text: string) {
  const offset = output.indexOf(text)
  expect(offset, text).toBeGreaterThanOrEqual(0)
  let fg = '', bold = false, italic = false, underline = false, strike = false
  for (const match of output.slice(0, offset).matchAll(/\x1b\[([\d;]*)m/gu)) {
    const codes = match[1]!.split(';').map(Number)
    for (let at = 0; at < codes.length; at += 1) {
      const code = codes[at]
      if (code === 0) { fg = ''; bold = italic = underline = strike = false }
      else if (code === 1 || code === 22) bold = code === 1
      else if (code === 3 || code === 23) italic = code === 3
      else if (code === 4 || code === 24) underline = code === 4
      else if (code === 9 || code === 29) strike = code === 9
      else if (code === 39) fg = ''
      else if (code === 38) {
        const length = codes[at + 1] === 2 ? 5 : 3
        fg = '\x1b[' + codes.slice(at, at + length).join(';') + 'm'
        at += length - 1
      }
    }
  }
  return { fg, bold, italic, underline, strike }
}

describe('Markdown reading hierarchy', () => {
  it.each(['dark', 'light'] as const)('%s restores headings and quotes after nested spans', name => {
    const theme = createTheme(true, true, name)
    const heading = renderMarkdown('## before `code` **bold** [link](https://example.com) after', theme, 200).join('\n')
    expect(attributesAt(heading, 'after')).toMatchObject({ fg: theme.getFgAnsi('mdHeading'), bold: true, underline: false })
    expect(attributesAt(heading, 'code')).toMatchObject({ fg: theme.getFgAnsi('mdCode'), bold: true })
    expect(attributesAt(heading, 'link')).toMatchObject({ fg: theme.getFgAnsi('mdLink'), bold: true, underline: true })
    const quote = renderMarkdown('> before `code` **bold** [link](https://example.com) after', theme, 200).join('\n')
    expect(attributesAt(quote, 'after')).toMatchObject({ fg: theme.getFgAnsi('mdQuote'), bold: false, italic: false, underline: false })
  })

  it('restores nested emphasis without leaking it into following prose', () => {
    const output = renderInline('**before *inside* `code` after** outside', color)
    expect(attributesAt(output, 'inside')).toMatchObject({ bold: true, italic: true })
    expect(attributesAt(output, 'code')).toMatchObject({ bold: true, italic: false })
    expect(attributesAt(output, 'after')).toMatchObject({ bold: true, italic: false })
    expect(attributesAt(output, 'outside')).toMatchObject({ bold: false, italic: false, underline: false, strike: false, fg: '' })
    const strike = renderInline('~~before **inside** after~~ outside', color)
    expect(attributesAt(strike, 'after')).toMatchObject({ bold: false, strike: true })
    expect(attributesAt(strike, 'outside')).toMatchObject({ strike: false })
  })

  it('labels fenced code without changing source rows or overflowing narrow widths', () => {
    expect(renderMarkdown('```typescript\nconst whale = "中文 🐳 é"\n```', theme, 50)).toEqual([
      '  │ ts', '  │ const whale = "中文 🐳 é"',
    ])
    for (let width = 1; width <= 50; width += 1) {
      for (const colors of [true, false]) {
        const rows = renderMarkdown('```typescript\nconst whale = "中文 🐳 é"\n```', createTheme(colors, true), width)
        expect(rows.every(row => oracleWidth(row) <= width), String(width)).toBe(true)
      }
    }
  })

  it('uses only the header divider for single-line records and separates wrapped records', () => {
    const source = '| Key | Value |\n| --- | --- |\n| A | one |\n| B | two |'
    expect(plain(source, 40).split('\n').filter(row => row.includes('┼'))).toHaveLength(1)
    const wrapped = source.replace('one', 'a much longer phrase that needs several rows')
    expect(plain(wrapped, 25).split('\n').filter(row => row.includes('┼'))).toHaveLength(2)
  })
})

describe('compact links', () => {
  const href = 'https://example.com/documentation/very/long/path?view=reference&section=authentication'
  const compact = createTheme(true, true, 'dark', undefined, 'en', true)

  it('retains the full hyperlink target while hiding redundant URLs and guarding spoofed hosts', () => {
    const output = renderInline(`[**docs**](${href})`, compact)
    expect(stripAnsi(output)).toBe('docs')
    expect(output).toContain(`\x1b]8;;${href}\x07`)
    expect(compact.key).not.toBe(color.key)

    // Labels that already spell out the URL omit the duplicate suffix even without compactLinks.
    const sameHost = renderInline('[omdsh.agi.fans](https://omdsh.agi.fans/)', color)
    expect(stripAnsi(sameHost)).toBe('omdsh.agi.fans')
    expect(sameHost).toContain('\x1b]8;;https://omdsh.agi.fans/\x07')

    // A domain-like label pointing at a different host always reveals the real host.
    const spoofed = renderInline('[github.com](https://evil.example/login)', compact)
    expect(stripAnsi(spoofed)).toBe('github.com (evil.example/…)')
    expect(spoofed).toContain('\x1b]8;;https://evil.example/login\x07')
  })

  it('retains visible addresses for unknown terminals, no-color, bare URLs, and non-web targets', () => {
    for (const theme of [color, createTheme(false, true, 'dark', undefined, 'en', true)]) {
      expect(stripAnsi(renderInline(`[docs](${href})`, theme))).toBe(`docs (${href})`)
    }
    expect(stripAnsi(renderInline(href, compact))).toBe(href)
    for (const target of ['../' + 'path/'.repeat(12), 'mailto:' + 'a'.repeat(60) + '@example.com']) {
      expect(stripAnsi(renderInline(`[docs](${target})`, compact))).toContain(target)
    }
  })

  it('wraps compact links safely with CJK and emoji labels', () => {
    for (const width of [4, 8, 12, 30]) {
      const rows = renderMarkdown(`[中文 🐳 é](${href}) after`, compact, width)
      expect(rows.every(row => oracleWidth(row) <= width)).toBe(true)
      expect(rows.join('\n')).toContain(href)
    }
  })

  it('closes link underline before list continuation padding and reopens it on the wrapped label', () => {
    const source = '- 相对路径解析（`resolve_against(&parent)`，[sidebar_document.rs](codex-rs/tui/src/app/sidebar_document.rs#L746-L776)）。'
    const rows = renderMarkdown(source, color, 60)
    const splitIndex = rows.findIndex(row => stripAnsi(row).includes('sidebar_document.r') && !stripAnsi(row).includes('sidebar_document.rs'))
    expect(splitIndex).toBeGreaterThanOrEqual(0)
    const first = rows[splitIndex]!
    const next = rows[splitIndex + 1]!
    // Trailing padding on the first row and leading indent on the next must not inherit underline.
    expect(attributesAt(first + 'END', 'END')).toMatchObject({ underline: false, fg: '' })
    expect(attributesAt(first + '\n' + next.replace(/^  /, 'INDENT'), 'INDENT')).toMatchObject({ underline: false, fg: '' })
    // The wrapped tail of the link text reopens link color and underline, then closes before the URL.
    expect(attributesAt(first + '\n' + next, 's\x1b[')).toMatchObject({ underline: true, fg: color.getFgAnsi('mdLink') })
    expect(attributesAt(first + '\n' + next, '(codex-rs')).toMatchObject({ underline: false })
  })
})

describe('streaming markdown prefix reuse', () => {
  it('matches full renderMarkdown across incremental appends including late reference definitions', () => {
    const theme = createTheme(true, 'truecolor', 'dark')
    const chunks = [
      '# Title\n\nSee [the guide][g] for details.\n\n',
      'Paragraph two with **bold** and `code`.\n\n',
      '- item one\n- item two\n\n',
      '```ts\nconst x = 1\n```\n\n',
      'Tail paragraph growing ',
      'more words.\n\n',
      '[g]: https://example.test/guide\n',
    ]
    let doc = ''
    for (const chunk of chunks) {
      doc += chunk
      expect(renderStreamingMarkdown(doc, theme, 60)).toEqual(renderMarkdown(doc, theme, 60))
    }
  })

  it('matches full renderMarkdown when reference definitions live inside blockquotes, lists, or cached prefixes', () => {
    const theme = createTheme(true, 'truecolor', 'dark')
    const cases = [
      [
        'See [x][id]\n\nPara 1.\n\nPara 2.\n\nPara 3.\n\nPara 4.\n\n',
        '> [id]: https://example.test/from-quote\n',
      ],
      [
        'See [x][id]\n\nPara 1.\n\nPara 2.\n\nPara 3.\n\nPara 4.\n\n',
        '- [id]: https://example.test/from-list\n',
      ],
      [
        '[id]: https://example.test/in-prefix\n\nPara 1.\n\nPara 2.\n\nPara 3.\n\nPara 4.\n\n',
        'Now reference [x][id] in the tail.\n',
      ],
    ]
    for (const sequence of cases) {
      let doc = ''
      for (const chunk of sequence) {
        doc += chunk
        expect(renderStreamingMarkdown(doc, theme, 60)).toEqual(renderMarkdown(doc, theme, 60))
      }
    }
  })

  it('does not reuse a frozen prefix across different responses that share a leading block', () => {
    const theme = createTheme(true, 'truecolor', 'dark')
    const first = '- first\n\nalpha\n\nomega'
    const second = '- first\n\n  - second\n\nomega'
    expect(renderStreamingMarkdown(first, theme, 60)).toEqual(renderMarkdown(first, theme, 60))
    expect(renderStreamingMarkdown(second, theme, 60)).toEqual(renderMarkdown(second, theme, 60))
  })

  it('matches renderMarkdown character-by-character across tricky block boundaries, open HTML links, and late display math', () => {
    const theme = createTheme(true, 'truecolor', 'dark')
    const boundary = 'See issue\n#12959 for details.\n\nNext paragraph.'
    const openLink = 'Open <a href="https://example.test">start\n\nSecond [nested](https://a.test)</a>\n\nThird paragraph.'
    const lateMath = Array.from({ length: 12 }, (_, i) => `Paragraph ${i} with **bold** prose.`).join('\n\n') + '\n\n$$\nx^2 + y^2 = z^2\n$$\n\nAfter.'
    for (const doc of [boundary, openLink, lateMath]) {
      for (let end = 1; end <= doc.length; end += 1) {
        const prefix = doc.slice(0, end)
        expect(renderStreamingMarkdown(prefix, theme, 60)).toEqual(renderMarkdown(prefix, theme, 60))
      }
    }
  })

  it('keeps prose formatting after unclosed currency amounts with later underscores', () => {
    const rendered = renderMarkdown('Revenue rose +$50 million in _Q3_ (see foo_bar) and **bold**.', color, 120).join('\n')
    expect(stripAnsi(rendered)).toBe('Revenue rose +$50 million in Q3 (see foo_bar) and bold.')
    expect(rendered).toContain('\x1b[3mQ3\x1b[23m')
    expect(rendered).toContain('\x1b[1mbold\x1b[22m')
  })

  it('omits inline and block HTML comments from rendered output', () => {
    expect(plain('Before<!-- hidden --> after')).toBe('Before after')
    expect(plain('<!--\nblock comment\n-->\n\nVisible paragraph.')).toBe('Visible paragraph.')
  })

  it('caps OSC 8 hyperlink targets at 8192 bytes and stops bare URLs before CJK punctuation', () => {
    const huge = 'https://example.com/' + 'a'.repeat(9000)
    const oversized = renderInline(`[huge](${huge})`, color)
    expect(oversized).not.toContain('\x1b]8;;')
    expect(stripAnsi(oversized)).toContain('huge')

    const cjk = renderInline('看 https://example.com/a，**重点**。还有（https://example.com/c）和 https://zh.wikipedia.org/wiki/人工智能，好', color)
    expect(cjk).toContain('\x1b]8;;https://example.com/a\x07')
    expect(cjk).toContain('\x1b]8;;https://example.com/c\x07')
    expect(cjk).toContain('\x1b]8;;https://zh.wikipedia.org/wiki/人工智能\x07')
    expect(cjk).toContain('\x1b[1m重点\x1b[22m')
    expect(stripAnsi(cjk)).toBe('看 https://example.com/a，重点。还有（https://example.com/c）和 https://zh.wikipedia.org/wiki/人工智能，好')
  })

  it('resolves local file links to file:// URLs via resolveLink and degrades unopenable or unsafe links to plain text', () => {
    const resolveLink = (href: string): string | undefined =>
      href === 'src/app.ts#L12' ? 'file:///repo/src/app.ts#L12' : undefined

    const existing = renderInline('[app](src/app.ts#L12)', color, { resolveLink, linkScope: '/repo' })
    expect(existing).toContain('\x1b]8;;file:///repo/src/app.ts#L12\x07')
    // Clickable local file links embed the target in OSC 8 and omit the redundant path suffix.
    expect(stripAnsi(existing)).toBe('app')

    const absolute = renderInline('[code-highlight.ts:232-234](file:///Users/dy/Workspace/repo/src/code-highlight.ts#L232-L234)', color)
    expect(absolute).toContain('\x1b]8;;file:///Users/dy/Workspace/repo/src/code-highlight.ts#L232-L234\x07')
    expect(stripAnsi(absolute)).toBe('code-highlight.ts:232-234')

    // Plain (no-color) output cannot carry OSC 8 hyperlinks and retains the target path.
    const plainLink = renderInline('[app](src/app.ts#L12)', createTheme(false), { resolveLink, linkScope: '/repo' })
    expect(plainLink).toBe('app (src/app.ts#L12)')

    const missing = renderInline('[missing](src/missing.ts)', color, { resolveLink, linkScope: '/repo' })
    expect(missing).not.toContain('\x1b]8;;')
    expect(missing).not.toContain('\x1b[4m')
    expect(stripAnsi(missing)).toBe('missing (src/missing.ts)')

    const unsafe = renderInline('[click](javascript:alert(1))', color)
    expect(unsafe).not.toContain('\x1b]8;;')
    expect(unsafe).not.toContain('\x1b[4m')
    expect(stripAnsi(unsafe)).toBe('click (javascript:alert(1))')
  })

  it('matches renderMarkdown while a streaming table grows and widens columns', () => {
    const theme = createTheme(true, 'truecolor', 'dark')
    const chunks = [
      '| Col | Val |\n| --- | --- |\n| a | 1 |',
      '| Col | Val |\n| --- | --- |\n| a | 1 |\n| b | 2 |',
      '| Col | Val |\n| --- | --- |\n| a | 1 |\n| b | 2 |\n| much-wider-column | **bold** value 🐳 |',
      '| Col | Val |\n| --- | --- |\n| a | 1 |\n| b | 2 |\n| much-wider-column | **bold** value 🐳 |\n| c | 3 |',
    ]
    for (const table of chunks) {
      expect(renderStreamingMarkdown(table, theme, 80)).toEqual(renderMarkdown(table, theme, 80))
    }
  })
})
