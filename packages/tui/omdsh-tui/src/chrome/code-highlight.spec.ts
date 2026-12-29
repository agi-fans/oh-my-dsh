import { afterEach, describe, expect, it } from 'vitest'
import {
  clearHighlightCache,
  highlightCacheSize,
  highlightCacheTotalChars,
  highlightCodeLines,
  highlightStreamingCodeLines,
  isSupportedLanguage,
  languageFromPath,
  highlightToolText,
  normalizeLanguage,
  toolPayloadLanguage,
} from './code-highlight.ts'
import { createTheme, THEME_NAMES } from './theme.ts'
import { stripAnsi } from './width.ts'

const color = createTheme(true, true)
const plain = createTheme(false)
const keyword = color.getFgAnsi('mdKeyword')
const codeBlock = color.getFgAnsi('mdCodeBlock')
const ctx = color.getFgAnsi('toolDiffContext')

afterEach(() => clearHighlightCache())

describe('languageFromPath', () => {
  it('maps common source extensions to a supported language id', () => {
    expect(languageFromPath('src/tui/omdsh-tui.ts')).toBe('ts')
    expect(languageFromPath('a.tsx')).toBe('tsx')
    expect(languageFromPath('a.mjs')).toBe('js')
    expect(languageFromPath('a.py')).toBe('python')
    expect(languageFromPath('a.sh')).toBe('bash')
    expect(languageFromPath('a.rs')).toBe('rust')
    expect(languageFromPath('a.go')).toBe('go')
    expect(languageFromPath('a.java')).toBe('java')
    expect(languageFromPath('a.css')).toBe('css')
    expect(languageFromPath('a.html')).toBe('html')
    expect(languageFromPath('a.json')).toBe('json')
  })

  it('returns undefined for unknown or unsupported extensions', () => {
    expect(languageFromPath('README.md')).toBeUndefined()
    expect(languageFromPath('archive.unknown')).toBeUndefined()
    expect(languageFromPath('no_extension')).toBeUndefined()
  })

  it('ignores case and nested paths', () => {
    expect(languageFromPath('PKG/Module.TS')).toBe('ts')
    expect(languageFromPath('x/ y /z.PY')).toBe('python')
  })
})

describe('isSupportedLanguage / normalizeLanguage', () => {
  it('accepts canonical ids and aliases, trimmed and lowercased', () => {
    expect(isSupportedLanguage('ts')).toBe(true)
    expect(isSupportedLanguage('TypeScript')).toBe(true)
    expect(isSupportedLanguage('  python ')).toBe(true)
    expect(isSupportedLanguage('unknown-language')).toBe(false)
    expect(isSupportedLanguage('')).toBe(false)
    expect(normalizeLanguage('  TS ')).toBe('ts')
  })
})

describe('highlightCodeLines', () => {
  it('paints keywords and literals on supported languages', () => {
    const lines = highlightCodeLines(['const x = 1', 'return "hi"'], 'ts', color)
    expect(lines).toHaveLength(2)
    expect(lines[0]).toContain(keyword + 'const')
    expect(lines[0]).toContain(color.getFgAnsi('syntaxNumber') + '1')
    expect(lines[1]).toContain(keyword + 'return')
    expect(lines[1]).toContain('"hi"')
    expect(stripAnsi(lines.join('\n'))).toBe('const x = 1\nreturn "hi"')
  })

  it('highlights a multi-line run as one block with one result per line', () => {
    const lines = highlightCodeLines(['const a = 1', 'const b = 2', 'const c = 3'], 'ts', color)
    expect(lines).toHaveLength(3)
    for (const line of lines) {
      expect(line).toContain(keyword + 'const')
      expect(line).toContain(color.getFgAnsi('syntaxNumber'))
    }
  })

  it('paints unsupported languages as a single block color', () => {
    const lines = highlightCodeLines(['def f(): pass'], 'unknown-language', color)
    expect(lines).toHaveLength(1)
    expect(lines[0]).toContain(codeBlock)
    expect(lines[0]).not.toContain(keyword + 'def')
  })

  it('is a plain passthrough when colors are off', () => {
    const lines = highlightCodeLines(['const x = 1'], 'ts', plain)
    expect(lines).toEqual(['const x = 1'])
  })

  it('keeps a context style as the base ink while keywords stand out', () => {
    const lines = highlightCodeLines(['const x = 1'], 'ts', color, { color: 'toolDiffContext' })
    // keyword still uses mdKeyword, base text falls back to the context color
    expect(lines[0]).toContain(keyword + 'const')
    expect(lines[0]).toContain(ctx)
    expect(stripAnsi(lines[0])).toBe('const x = 1')
  })

  it('never depends on terminal width', () => {
    const a = highlightCodeLines(['const x = 1'.repeat(20)], 'ts', color)
    clearHighlightCache()
    const b = highlightCodeLines(['const x = 1'.repeat(20)], 'ts', color)
    expect(a).toEqual(b)
  })

  it('keeps keywords inside multiline comments and strings on their own syntax colors', () => {
    const lines = highlightCodeLines(['/* start', 'const hidden = 1', '*/', 'const message = `start', 'return text', '`'], 'ts', color)
    expect(lines[1]).not.toContain(keyword)
    expect(lines[1]).toContain(color.getFgAnsi('syntaxComment'))
    expect(lines[4]).not.toContain(keyword)
    expect(stripAnsi(lines.join('\n'))).toBe('/* start\nconst hidden = 1\n*/\nconst message = `start\nreturn text\n`')
  })

  it('recognizes configuration, shell and diff grammars', () => {
    for (const lang of ['yaml', 'toml', 'powershell', 'docker', 'makefile', 'diff', 'tsx']) expect(isSupportedLanguage(lang)).toBe(true)
    expect(languageFromPath('config.yml')).toBe('yaml')
    expect(languageFromPath('Cargo.toml')).toBe('toml')
    expect(languageFromPath('script.ps1')).toBe('powershell')
    expect(languageFromPath('Dockerfile')).toBe('docker')
    expect(languageFromPath('Makefile')).toBe('makefile')
    const diff = highlightCodeLines(['@@ -1 +1 @@', '-old', '+new'], 'diff', color)
    expect(diff[1]).toContain(color.getFgAnsi('toolDiffRemoved'))
    expect(diff[2]).toContain(color.getFgAnsi('toolDiffAdded'))
  })

  it('preserves TSX text and nested template interpolation without HTML encoding', () => {
    const source = ['const label = `Hello ${name.toUpperCase()}`;', 'const view = <Button title="const & <中文>">{label}</Button>;']
    const lines = highlightCodeLines(source, 'tsx', color)
    expect(lines.map(stripAnsi)).toEqual(source)
    expect(lines[0]).toContain(color.getFgAnsi('syntaxFunction') + 'toUpperCase')
    expect(lines[1]).not.toContain(keyword + 'const &')
  })

  it('uses each theme palette and preserves plain text in every color mode', () => {
    const source = ['/* const hidden */', 'const label = "中文 🐳 e\u0301"; const count = 42;']
    for (const name of THEME_NAMES) {
      for (const trueColor of [true, false]) {
        const theme = createTheme(true, trueColor, name)
        const lines = highlightCodeLines(source, 'ts', theme)
        expect(lines.map(stripAnsi)).toEqual(source)
        expect(lines[0]).not.toContain(theme.getFgAnsi('mdKeyword') + 'const')
        expect(lines[1]).toContain(theme.getFgAnsi('syntaxString'))
        expect(lines[1]).toContain(theme.getFgAnsi('syntaxNumber'))
        expect(lines[1]).not.toContain('NaN')
      }
      expect(highlightCodeLines(source, 'ts', createTheme(false, true, name))).toEqual(source)
    }
  })

  it('bounds synchronous work on very large code and leaves unknown language metadata inert', () => {
    const source = ['const value = ' + 'x'.repeat(300 * 1024)]
    expect(highlightCodeLines(source, 'ts', color).map(stripAnsi)).toEqual(source)
    expect(highlightCacheSize()).toBe(0)
    expect(isSupportedLanguage('toString')).toBe(false)
    expect(isSupportedLanguage('__proto__')).toBe(false)
    expect(normalizeLanguage('TypeScript title="example.ts"')).toBe('ts')
  })
})

describe('highlight cache', () => {
  it('reuses results for identical theme, style, language, and source', () => {
    const src = ['const x = 1', 'return x']
    const first = highlightCodeLines(src, 'ts', color)
    const second = highlightCodeLines(src, 'ts', color)
    expect(second).toEqual(first)
    expect(highlightCacheSize()).toBe(1)
  })

  it('misses when theme, style, language, or source differ', () => {
    const src = ['const x = 1']
    highlightCodeLines(src, 'ts', color)
    expect(highlightCacheSize()).toBe(1)
    // A different palette is a different cache key.
    highlightCodeLines(src, 'ts', createTheme(true, true, 'light'))
    highlightCodeLines(src, 'ts', color, { color: 'toolDiffContext' })
    highlightCodeLines(src, 'js', color)
    highlightCodeLines(['const y = 2'], 'ts', color)
    expect(highlightCacheSize()).toBe(5)
  })

  it('does not cache no-color or unsupported-language output', () => {
    highlightCodeLines(['const x = 1'], 'ts', plain)
    highlightCodeLines(['def f'], 'unknown-language', color)
    expect(highlightCacheSize()).toBe(0)
  })

  it('evicts the oldest entry past the cap', () => {
    for (let i = 0; i < 40; i += 1) {
      highlightCodeLines([`const v${i} = ${i}`], 'ts', color)
    }
    expect(highlightCacheSize()).toBeLessThanOrEqual(32)
    // a fresh miss still produces correct output after eviction
    const out = highlightCodeLines(['const fresh = 1'], 'ts', color)
    expect(out[0]).toContain(keyword + 'const')
  })

  it('bypasses the cache for a single oversized block but still highlights', () => {
    const big = ['const x = 1 '.repeat(8000)]
    expect(big[0]!.length).toBeGreaterThan(64000)
    const out = highlightCodeLines(big, 'ts', color)
    expect(out).toHaveLength(1)
    expect(out[0]).toContain(keyword + 'const')
    expect(highlightCacheSize()).toBe(0)
    expect(highlightCacheTotalChars()).toBe(0)
  })

  it('evicts oldest entries to keep the aggregate character budget bounded', () => {
    // 16 blocks of ~40KB each totals ~640KB, over the 512KB budget.
    const block = 'const x = 1 '.repeat(3200) // ~38.4KB
    for (let i = 0; i < 16; i += 1) {
      highlightCodeLines([`// n${i}\n${block}`], 'ts', color)
    }
    expect(highlightCacheTotalChars()).toBeLessThanOrEqual(512 * 1024)
    expect(highlightCacheSize()).toBeLessThanOrEqual(32)
    expect(highlightCacheTotalChars()).toBeGreaterThan(0)
    // the most recent entry is still cached and correct
    const recent = highlightCodeLines([`// n15\n${block}`], 'ts', color)
    expect(recent[0]).toContain(keyword + 'const')
  })
})

describe('terminal-color fingerprints', () => {
  it('does not reuse a cached highlight across a dark/light terminal switch', () => {
    const source = ['const value = f(x)']
    const dark = createTheme(true, 'truecolor', 'system', { background: { r: 10, g: 10, b: 10 }, scheme: 'dark' })
    const light = createTheme(true, 'truecolor', 'system', { background: { r: 245, g: 245, b: 245 }, scheme: 'light' })
    const darkOut = highlightCodeLines(source, 'ts', dark)
    const lightOut = highlightCodeLines(source, 'ts', light)
    expect(lightOut).not.toEqual(darkOut)
  })
})

describe('tool payload highlighting', () => {
  const color = createTheme(true, true, 'dark', { trueColor: true } as never)

  it('highlights every row of a multi-line command, not just the first', () => {
    // The regression this covers: painting line by line handed the tokenizer a
    // fragment with no opening construct, so only the first command row came
    // back highlighted and the rest looked like plain text.
    const rows = highlightToolText('git status --short\nls -la | head -2\necho done', 'bash', color)
    expect(rows).toHaveLength(3)
    const inks = rows.map(row => readonlyInks(row))
    // Each row carries more than one ink, which is what "highlighted" means.
    for (const row of inks) expect(row.length).toBeGreaterThan(1)
    // Each command remains complete after tokenization.
    expect(rows.map(stripAnsi)).toEqual(['git status --short', 'ls -la | head -2', 'echo done'])
  })

  it('paints an unmapped token as code rather than leaving the default ink', () => {
    const [row = ''] = highlightToolText('const total = items.length + 1', 'js', color)
    // Identifiers and operators used to reach the terminal's default colour,
    // which read as unhighlighted prose inside a highlighted block. Each run now
    // opens an ink of its own, so no run is left to the default.
    const runs = row.split(/(?=\x1b\[)/u).filter(run => stripAnsi(run).trim() !== '')
    for (const run of runs) expect(run.startsWith('\x1b[')).toBe(true)
    expect(readonlyInks(row).length).toBeGreaterThan(2)
  })

  it('leaves a payload that already carries escapes untouched', () => {
    const painted = '\x1b[31mred\x1b[39m\nplain'
    expect(highlightToolText(painted, 'bash', color)).toEqual(['\x1b[31mred\x1b[39m', 'plain'])
  })

  it('resolves a payload language from the tool or the subject file', () => {
    expect(toolPayloadLanguage('bash')).toBe('bash')
    expect(toolPayloadLanguage('write', 'src/a.ts')).toBe('ts')
    expect(toolPayloadLanguage('read', 'notes.md')).toBeUndefined()
  })

  it('highlights streaming code incrementally and stays exact across multiline comments and template literals', () => {
    const theme = createTheme(true, 'truecolor', 'dark')
    const stages = [
      ['const a = 1', 'const b = 2'],
      ['const a = 1', 'const b = 2', '/* open comment'],
      ['const a = 1', 'const b = 2', '/* open comment', 'const stillComment = 3'],
      ['const a = 1', 'const b = 2', '/* open comment', 'const stillComment = 3', '*/', 'const after = `tpl'],
      ['const a = 1', 'const b = 2', '/* open comment', 'const stillComment = 3', '*/', 'const after = `tpl', 'line 2`', 'const done = true'],
    ]
    for (const lines of stages) {
      const streamed = highlightStreamingCodeLines(lines, 'ts', theme)
      expect(streamed.painted).toEqual(highlightCodeLines(lines, 'ts', theme))
    }
    const appended = [...stages.at(-1)!, 'const extra = 42']
    const reused = highlightStreamingCodeLines(appended, 'ts', theme)
    expect(reused.reusedPrefix).toBeGreaterThan(0)
    expect(reused.painted).toEqual(highlightCodeLines(appended, 'ts', theme))
  })

  it('stays exact across Rust raw strings, C# verbatim strings, PowerShell here-strings, and Ruby percent strings', () => {
    const theme = createTheme(true, 'truecolor', 'dark')
    const cases: readonly { lang: string; prefix: readonly string[]; final: readonly string[] }[] = [
      { lang: 'rust', prefix: ['let s = r#"hello / world', 'line two'], final: ['let s = r#"hello / world', 'line two', '"#;'] },
      { lang: 'csharp', prefix: ['var s = @"first line', 'second line'], final: ['var s = @"first line', 'second line', '";'] },
      { lang: 'powershell', prefix: ['$s = @"', 'body text'], final: ['$s = @"', 'body text', '"@'] },
      { lang: 'ruby', prefix: ['s = %q(first', 'second'], final: ['s = %q(first', 'second', ')'] },
    ]
    for (const item of cases) {
      clearHighlightCache()
      expect(highlightStreamingCodeLines(item.prefix, item.lang, theme).painted).toEqual(highlightCodeLines(item.prefix, item.lang, theme))
      expect(highlightStreamingCodeLines(item.final, item.lang, theme).painted).toEqual(highlightCodeLines(item.final, item.lang, theme))
    }
  })
})

/** Distinct foreground inks present in a painted row. */
function readonlyInks(row: string): string[] {
  return [...new Set([...row.matchAll(/\x1b\[38;2;[0-9;]+m/gu)].map(match => match[0]))]
}
