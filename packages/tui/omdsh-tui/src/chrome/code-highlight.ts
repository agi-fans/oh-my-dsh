/** Whole-block Prism tokenization painted with terminal theme colors before wrapping. */

import { createRequire } from 'node:module'
import type PrismType from 'prismjs'
import { ink, paintBase, paintFg, type MarkdownStyle } from './md-style.ts'
import type { Theme, ThemeColor } from './theme.ts'

const requireFromHere = createRequire(import.meta.url)
let prismInstance: typeof PrismType | undefined
const loadedComponents = new Set<string>()

const GRAMMAR_COMPONENTS: Readonly<Record<string, readonly string[]>> = {
  ts: ['prism-typescript.js'],
  typescript: ['prism-typescript.js'],
  jsx: ['prism-jsx.js'],
  tsx: ['prism-jsx.js', 'prism-typescript.js', 'prism-tsx.js'],
  json: ['prism-json.js'],
  json5: ['prism-json.js', 'prism-json5.js'],
  python: ['prism-python.js'],
  bash: ['prism-bash.js'],
  rust: ['prism-rust.js'],
  go: ['prism-go.js'],
  java: ['prism-java.js'],
  c: ['prism-c.js'],
  cpp: ['prism-c.js', 'prism-cpp.js'],
  csharp: ['prism-csharp.js'],
  powershell: ['prism-powershell.js'],
  yaml: ['prism-yaml.js'],
  toml: ['prism-toml.js'],
  ini: ['prism-ini.js'],
  sql: ['prism-sql.js'],
  docker: ['prism-docker.js'],
  makefile: ['prism-makefile.js'],
  diff: ['prism-diff.js'],
  ruby: ['prism-ruby.js'],
  kotlin: ['prism-kotlin.js'],
  swift: ['prism-swift.js'],
}

function loadPrism(): typeof PrismType {
  prismInstance ??= requireFromHere('prismjs') as typeof PrismType
  return prismInstance
}

/** Canonical id for a supported language, or `undefined` when unrecognized. */
export type LanguageId = string

/** True when a language token (fence info or resolved id) is highlightable. */
export function isSupportedLanguage(lang: string): boolean {
  return grammarFor(normalizeLanguage(lang)) !== undefined
}

/** Lowercase and trim a fence info string or raw language token. */
export function normalizeLanguage(lang: string): string {
  const token = lang.trim().split(/\s+/u)[0]?.toLowerCase() ?? ''
  return Object.hasOwn(LANGUAGE_ALIASES, token) ? LANGUAGE_ALIASES[token] ?? token : token
}

const LANGUAGE_ALIASES: Readonly<Record<string, string>> = {
  javascript: 'js', typescript: 'ts', py: 'python', sh: 'bash', shell: 'bash', zsh: 'bash',
  yml: 'yaml', html: 'html', xml: 'html', svg: 'html', csharp: 'csharp', cs: 'csharp',
  'c#': 'csharp', 'c++': 'cpp', pwsh: 'powershell', ps1: 'powershell', dockerfile: 'docker', patch: 'diff',
}

function grammarFor(lang: string): PrismType.Grammar | undefined {
  if (lang === '') return undefined
  const Prism = loadPrism()
  if (!Object.hasOwn(Prism.languages, lang) && Object.hasOwn(GRAMMAR_COMPONENTS, lang)) {
    for (const component of GRAMMAR_COMPONENTS[lang]!) {
      if (loadedComponents.has(component)) continue
      loadedComponents.add(component)
      requireFromHere(`prismjs/components/${component}`)
    }
  }
  // Languages also contains utility functions; own object entries are grammars.
  if (!Object.hasOwn(Prism.languages, lang)) return undefined
  const grammar = Prism.languages[lang]
  return typeof grammar === 'object' ? grammar as PrismType.Grammar : undefined
}

const PATH_EXTENSION = /\.([^.]+)$/u

/** Map common source extensions to a canonical, supported language id. */
const EXTENSION_TO_LANG: Readonly<Record<string, LanguageId>> = {
  ts: 'ts', mts: 'ts', cts: 'ts',
  tsx: 'tsx',
  js: 'js', mjs: 'js', cjs: 'js',
  jsx: 'jsx',
  json: 'json',
  py: 'python', pyi: 'python',
  sh: 'bash', bash: 'bash',
  rs: 'rust',
  go: 'go',
  java: 'java',
  css: 'css',
  html: 'html', htm: 'html',
  xml: 'html', svg: 'html', vue: 'html',
  json5: 'json5', yaml: 'yaml', yml: 'yaml', toml: 'toml', ini: 'ini',
  c: 'c', h: 'c', cpp: 'cpp', cc: 'cpp', cxx: 'cpp', hpp: 'cpp', cs: 'csharp',
  ps1: 'powershell', psm1: 'powershell', psd1: 'powershell', sql: 'sql',
  rb: 'ruby', kt: 'kotlin', kts: 'kotlin', swift: 'swift', diff: 'diff', patch: 'diff',
}

/**
 * Resolve a highlightable language from a file path, or `undefined` when the
 * extension is unknown or not supported. Used by the diff card to pick a
 * tokenizer for context lines without parsing a unified diff.
 */
export function languageFromPath(path: string): LanguageId | undefined {
  const name = path.split(/[\\/]/u).at(-1)?.toLowerCase() ?? ''
  if (/^(?:dockerfile|containerfile)(?:\.|$)/u.test(name)) return 'docker'
  if (/^(?:makefile|gnumakefile)$/u.test(name) || name.endsWith('.mk')) return 'makefile'
  if (name === '.bashrc' || name === '.bash_profile') return 'bash'
  const match = PATH_EXTENSION.exec(path)
  const ext = match?.[1]?.toLowerCase()
  if (ext === undefined) return undefined
  const lang = Object.hasOwn(EXTENSION_TO_LANG, ext) ? EXTENSION_TO_LANG[ext] : undefined
  return lang === undefined ? undefined : lang
}

/**
 * Token type → theme ink.
 *
 * Every entry here is a token the reader should be able to recognise without
 * reading it. Prism emits many more types than this (operators, punctuation,
 * parameters, selectors, interpolation), and an unmapped one used to paint
 * nothing at all — the terminal's default ink — which is why a highlighted
 * block read as mostly plain text with a few coloured words. Anything unmapped
 * now falls back to the code ink instead, so a block is always coloured as code
 * and never as prose.
 */
const TOKEN_COLORS: Readonly<Record<string, ThemeColor>> = {
  keyword: 'mdKeyword', boolean: 'mdKeyword', builtin: 'syntaxType',
  comment: 'syntaxComment', prolog: 'syntaxComment', doctype: 'syntaxComment', cdata: 'syntaxComment',
  string: 'syntaxString', char: 'syntaxString', regex: 'syntaxString', 'attr-value': 'syntaxString',
  'template-string': 'syntaxString', 'triple-quoted-string': 'syntaxString',
  interpolation: 'mdCode', 'interpolation-punctuation': 'syntaxPunctuation',
  number: 'syntaxNumber', function: 'syntaxFunction', 'function-variable': 'syntaxFunction',
  tag: 'mdKeyword', 'attr-name': 'syntaxType', property: 'mdCodeBlock', symbol: 'syntaxType',
  // Structure the reader scans for: names being declared, and the operators and
  // punctuation that shape the statement around them.
  'class-name': 'syntaxType', 'literal-property': 'mdCodeBlock', parameter: 'toolOutput',
  variable: 'toolOutput', constant: 'syntaxNumber', selector: 'syntaxType',
  operator: 'syntaxPunctuation', punctuation: 'syntaxPunctuation',
  namespace: 'syntaxType', 'builtin-string': 'syntaxString',
  deleted: 'toolDiffRemoved', inserted: 'toolDiffAdded', coord: 'mdLink', unchanged: 'toolDiffContext',
}

/** Ink for a token nothing above names: still code, never the terminal default. */
const CODE_FALLBACK_INK: ThemeColor = 'mdCodeBlock'

/** Split token leaves at line boundaries before painting, so SGR never bleeds between rows. */
function tokenizeLines(
  lines: readonly string[],
  grammar: PrismType.Grammar,
  theme: Theme,
  style?: MarkdownStyle,
): { painted: string[]; groundStarts: boolean[] } {
  const Prism = loadPrism()
  const result = ['']
  const groundStarts = [true]
  const append = (text: string, color: ThemeColor | undefined, topLevel: boolean): void => {
    if (!text.includes('\n')) {
      result[result.length - 1] += color === undefined ? paintBase(theme, text, style) : paintFg(theme, ink(style, color), text, style)
      return
    }
    const pieces = text.split('\n')
    for (let i = 0; i < pieces.length; i += 1) {
      if (i > 0) {
        result.push('')
        groundStarts.push(topLevel)
      }
      const at = result.length - 1
      const value = pieces[i] ?? ''
      result[at] += color === undefined ? paintBase(theme, value, style) : paintFg(theme, ink(style, color), value, style)
    }
  }
  const visit = (value: string | PrismType.Token | (string | PrismType.Token)[], color: ThemeColor | undefined, topLevel: boolean): void => {
    if (typeof value === 'string') { append(value, color, topLevel); return }
    if (Array.isArray(value)) { for (const token of value) visit(token, color, topLevel); return }
    const aliases = typeof value.alias === 'string' ? [value.alias] : value.alias ?? []
    const tokenColor = TOKEN_COLORS[value.type]
      ?? aliases.map(alias => TOKEN_COLORS[alias]).find(color => color !== undefined)
      ?? color
      ?? CODE_FALLBACK_INK
    visit(value.content, tokenColor, false)
  }
  visit(Prism.tokenize(lines.join('\n'), grammar), undefined, true)
  if (result.length === lines.length) return { painted: result, groundStarts }
  // Preserve the batch contract even if an input row contains embedded newlines.
  let cursor = 0
  const alignedGround: boolean[] = []
  const aligned = lines.map(line => {
    const count = line.split('\n').length
    alignedGround.push(groundStarts[cursor] === true)
    const painted = result.slice(cursor, cursor + count).join('\n')
    cursor += count
    return painted
  })
  return { painted: aligned, groundStarts: alignedGround }
}

/** Maximum cached highlight results before the oldest entry is evicted. */
const HIGHLIGHT_CACHE_CAP = 32

/** A single block larger than this is highlighted but never cached. */
const HIGHLIGHT_CACHE_MAX_ENTRY_CHARS = 64 * 1024

/** Bound synchronous grammar work; larger source previews retain plain text. */
const HIGHLIGHT_MAX_SOURCE_CHARS = 256 * 1024

/** Total source characters retained across all cached entries before eviction. */
const HIGHLIGHT_CACHE_TOTAL_BUDGET = 512 * 1024

interface CacheEntry {
  readonly result: readonly string[]
  readonly sourceChars: number
}

const highlightCache = new Map<string, CacheEntry>()

let cacheTotalChars = 0

interface StreamingHighlightState {
  readonly scopeKey: string
  readonly lines: readonly string[]
  readonly painted: readonly string[]
  readonly groundStarts: readonly boolean[]
  readonly sourceChars: number
}

// A closing delimiter in an appended suffix could pair with an earlier unclosed
// opener and retroactively turn earlier lines into a multiline comment/string.
const MULTILINE_CLOSER_RE = /\*\/|`|'''|"""|-->|=end|#>|"#+|["']@/u

// Language-specific multiline openers whose closer can be a single common char
// (e.g. C# `@"..."`, Rust `r#"..."#`, PowerShell `@"..."@`, Ruby `%q(...)`,
// heredocs `<<EOF`, Lua `[[...]]`, SQL `$$...$$`). When present in the prefix,
// fall back to full tokenization so streaming always matches highlightCodeLines.
const SPECIAL_MULTILINE_OPENER_RE = /\br#+"|@["']|%[qQwWiIrsx]?[^A-Za-z0-9\s]|<<-?\s*['"]?[A-Za-z_]\w*|\$\$|\[\[/u

let lastStreamingHighlight: StreamingHighlightState | undefined

/** Drop every cached highlight result. Intended for tests and hot reloads. */
export function clearHighlightCache(): void {
  highlightCache.clear()
  cacheTotalChars = 0
  lastStreamingHighlight = undefined
}

/** Number of cached highlight results. Intended for tests. */
export function highlightCacheSize(): number {
  return highlightCache.size
}

/** Total source characters retained across all cached entries. Intended for tests. */
export function highlightCacheTotalChars(): number {
  return cacheTotalChars
}

function themeFingerprint(theme: Theme): string {
  return theme.key
}

function styleKey(style: MarkdownStyle | undefined): string {
  return style === undefined ? '-' : `${style.color ?? ''}|${style.italic ? 'i' : ''}${style.bold ? 'b' : ''}${style.strike ? 's' : ''}${style.underline ? 'u' : ''}`
}

function cacheKey(theme: Theme, style: MarkdownStyle | undefined, lang: string, source: string): string {
  return `${themeFingerprint(theme)}\0${styleKey(style)}\0${lang}\0${source}`
}

/** Evict oldest entries until the total character budget is satisfied. */
function evictToBudget(): void {
  while (cacheTotalChars > HIGHLIGHT_CACHE_TOTAL_BUDGET && highlightCache.size > 0) {
    const oldest = highlightCache.keys().next()
    if (oldest.done !== true) {
      const entry = highlightCache.get(oldest.value)
      if (entry !== undefined) cacheTotalChars -= entry.sourceChars
      highlightCache.delete(oldest.value)
    } else {
      break
    }
  }
}

/**
 * Highlight a tool payload as one block.
 *
 * The important word is *block*: painting each line on its own gives the
 * tokenizer a fragment with no opening construct, so `ls -la`'s first line
 * highlights and the next four do not. One pass over the whole payload keeps
 * every row in the same grammatical state, which is what makes a multi-line
 * command look highlighted at all.
 *
 * A payload that already contains its own escapes is returned untouched: a
 * shell command that is itself ANSI-coloured must not be re-lexed.
 */
export function highlightToolText(text: string, language: string, theme: Theme): string[] {
  if (text === '') return ['']
  if (/\x1b\[/u.test(text)) return text.split('\n')
  return highlightCodeLines(text.split('\n'), language, theme)
}

/** Languages a tool payload may be assumed to speak, from the tool or the subject file. */
export function toolPayloadLanguage(toolName: string, subjectPath?: string): string | undefined {
  if (subjectPath !== undefined && subjectPath !== '') {
    const fromPath = languageFromPath(subjectPath)
    if (fromPath !== undefined) return fromPath
  }
  if (COMMAND_TOOLS.has(toolName)) return 'bash'
  return undefined
}

/** Tools whose payload is a shell command rather than prose. */
const COMMAND_TOOLS: ReadonlySet<string> = new Set(['bash', 'shell', 'pwsh', 'exec', 'write_stdin'])

/**
 * Paint every line of a code block. Unknown languages paint the whole run in the block
 * color. Output is plain text when colors are off. Results for supported
 * languages are cached by theme, style, language, and source (never by width).
 * Blocks larger than the per-entry cap are highlighted but bypass the cache,
 * and the total retained source is bounded by an aggregate character budget.
 */
/**
 * Highlight a growing code block incrementally when only trailing lines changed
 * and no multiline closing delimiter can retroactively alter the stable prefix.
 */
export function highlightStreamingCodeLines(
  lines: readonly string[],
  language: string,
  theme: Theme,
  style?: MarkdownStyle,
): { painted: readonly string[]; reusedPrefix: number } {
  const lang = normalizeLanguage(language)
  const grammar = grammarFor(lang)
  if (!theme.colors || grammar === undefined) {
    return {
      painted: lines.map(line => paintFg(theme, ink(style, 'mdCodeBlock'), line, style)),
      reusedPrefix: 0,
    }
  }
  let sourceChars = Math.max(0, lines.length - 1)
  for (let i = 0; i < lines.length; i += 1) sourceChars += lines[i]!.length
  if (sourceChars > HIGHLIGHT_MAX_SOURCE_CHARS) {
    return {
      painted: lines.map(line => paintFg(theme, ink(style, 'mdCodeBlock'), line, style)),
      reusedPrefix: 0,
    }
  }
  const scopeKey = `${themeFingerprint(theme)}\0${styleKey(style)}\0${lang}`
  const prev = lastStreamingHighlight
  if (prev !== undefined && prev.scopeKey === scopeKey && lines.length >= prev.lines.length && prev.lines.length > 0) {
    let shared = 0
    while (shared < prev.lines.length && prev.lines[shared] === lines[shared]) shared += 1
    if (shared === prev.lines.length && lines.length === prev.lines.length) {
      return { painted: prev.painted, reusedPrefix: prev.painted.length }
    }
    // Check whether the newly added or modified tail contains any multiline closer,
    // or whether the reused prefix contains a language-specific multiline opener
    // whose closing delimiter can be a single ordinary character.
    let mayCloseMultiline = false
    for (let i = shared; i < lines.length; i += 1) {
      if (MULTILINE_CLOSER_RE.test(lines[i]!)) { mayCloseMultiline = true; break }
    }
    if (!mayCloseMultiline) {
      let checkpoint = shared
      while (checkpoint > 0 && prev.groundStarts[checkpoint] !== true) checkpoint -= 1
      for (let i = 0; i < checkpoint; i += 1) {
        if (SPECIAL_MULTILINE_OPENER_RE.test(prev.lines[i]!)) { mayCloseMultiline = true; break }
      }
      if (!mayCloseMultiline && checkpoint > 0) {
        try {
          const tail = tokenizeLines(lines.slice(checkpoint), grammar, theme, style)
          const painted = prev.painted.slice(0, checkpoint)
          for (let i = 0; i < tail.painted.length; i += 1) painted.push(tail.painted[i]!)
          const groundStarts = prev.groundStarts.slice(0, checkpoint)
          for (let i = 0; i < tail.groundStarts.length; i += 1) groundStarts.push(tail.groundStarts[i]!)
          lastStreamingHighlight = { scopeKey, lines: lines.slice(), painted, groundStarts, sourceChars }
          return { painted, reusedPrefix: checkpoint }
        } catch {
          return {
            painted: lines.map(line => paintFg(theme, ink(style, 'mdCodeBlock'), line, style)),
            reusedPrefix: 0,
          }
        }
      }
    }
  }
  try {
    const full = tokenizeLines(lines, grammar, theme, style)
    lastStreamingHighlight = {
      scopeKey,
      lines: lines.slice(),
      painted: full.painted,
      groundStarts: full.groundStarts,
      sourceChars,
    }
    return { painted: full.painted, reusedPrefix: 0 }
  } catch {
    return {
      painted: lines.map(line => paintFg(theme, ink(style, 'mdCodeBlock'), line, style)),
      reusedPrefix: 0,
    }
  }
}

export function highlightCodeLines(
  lines: readonly string[],
  language: string,
  theme: Theme,
  style?: MarkdownStyle,
): string[] {
  const lang = normalizeLanguage(language)
  const grammar = grammarFor(lang)
  if (!theme.colors || grammar === undefined) {
    return lines.map(line => paintFg(theme, ink(style, 'mdCodeBlock'), line, style))
  }
  const source = lines.join('\n')
  if (source.length > HIGHLIGHT_MAX_SOURCE_CHARS) return lines.map(line => paintFg(theme, ink(style, 'mdCodeBlock'), line, style))
  const key = cacheKey(theme, style, lang, source)
  const cached = highlightCache.get(key)
  if (cached !== undefined) {
    // Refresh LRU recency so a hot block survives evictions.
    highlightCache.delete(key)
    highlightCache.set(key, cached)
    return [...cached.result]
  }
  let result: string[]
  try { result = tokenizeLines(lines, grammar, theme, style).painted }
  catch { return lines.map(line => paintFg(theme, ink(style, 'mdCodeBlock'), line, style)) }
  if (source.length > HIGHLIGHT_CACHE_MAX_ENTRY_CHARS) return result
  const entry: CacheEntry = { result, sourceChars: source.length }
  highlightCache.set(key, entry)
  cacheTotalChars += entry.sourceChars
  evictToBudget()
  if (highlightCache.size > HIGHLIGHT_CACHE_CAP) {
    const oldest = highlightCache.keys().next()
    if (oldest.done !== true) {
      const evicted = highlightCache.get(oldest.value)
      if (evicted !== undefined) cacheTotalChars -= evicted.sourceChars
      highlightCache.delete(oldest.value)
    }
  }
  return result
}
