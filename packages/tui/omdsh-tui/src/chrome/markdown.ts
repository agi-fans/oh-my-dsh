/**
 * GFM markdown → terminal lines. marked lexes the source; this module paints
 * tokens with the TUI theme and wraps to display columns.
 * @module @agi-fans/dsh-tui
 */

import { Lexer, Marked, type Token, type Tokens, type TokenizerAndRendererExtension, type TokenizerObject } from 'marked'
import { BOX, SYMBOL, type Theme } from './theme.ts'
import { highlightCodeLines, normalizeLanguage } from './code-highlight.ts'
import { mathLayout } from './math.ts'
import { mermaidResult } from './mermaid.ts'
import { ink, openBase, paintBase, paintBold, paintFg, paintItalic, paintStrike, type MarkdownStyle } from './md-style.ts'
import { expandTabs, graphemeWidth, sliceCells, stripAnsi, visibleWidth, wrapCode, wrapTextStable } from './width.ts'

export type { MarkdownStyle } from './md-style.ts'

interface MathToken {
  type: 'math'
  raw: string
  text: string
  display?: boolean
  pending?: boolean
}

function isMathToken(token: Token): token is Token & MathToken {
  return token.type === 'math'
}

function inlineMathSpanEnd(text: string, open: number): number {
  const after = text[open + 1]
  if (after === undefined || after === ' ' || after === '\t' || after === '\n' || after === '$' || after === '(' || after === '{') {
    return -1
  }
  for (let index = open + 1; index < text.length; index += 1) {
    const char = text[index]
    if (char === '\\') {
      index += 1
      continue
    }
    if (char === '\n') return -1
    if (char !== '$') continue
    const prev = text[index - 1]
    if (prev === ' ' || prev === '\t') return -1
    const next = text[index + 1]
    if (next !== undefined && next >= '0' && next <= '9') continue
    return text.slice(open + 1, index).trim().length > 0 ? index : -1
  }
  return -1
}

function mathStartIndex(src: string): number | undefined {
  let best = src.indexOf('$')
  const paren = src.indexOf('\\(')
  if (paren !== -1 && (best === -1 || paren < best)) best = paren
  const bracket = src.indexOf('\\[')
  if (bracket !== -1 && (best === -1 || bracket < best)) best = bracket
  return best === -1 ? undefined : best
}

const mathBlock: TokenizerAndRendererExtension = {
  name: 'mathBlock',
  level: 'block',
  start(src) {
    // Paragraph blocks always stop at a blank line, so scanning beyond the
    // first blank line only repeats work quadratically across long documents.
    const blankLine = /\n[ \t]*\n/u.exec(src)
    const scope = blankLine === null ? src : src.slice(0, blankLine.index)
    const dollar = scope.indexOf('$$')
    const bracket = scope.indexOf('\\[')
    if (dollar === -1) return bracket === -1 ? undefined : bracket
    return bracket === -1 ? dollar : Math.min(dollar, bracket)
  },
  tokenizer(src) {
    const match = /^ {0,3}(?:\$\$[ \t]*\n?([\s\S]*?)\n?\$\$|\\\[[ \t]*\n?([\s\S]*?)\n?\\\])[ \t]*(?:\n+|$)/u.exec(src)
    if (match !== null) return { type: 'math', raw: match[0], text: (match[1] ?? match[2] ?? '').trim(), display: true }
    if (/^ {0,3}(?:\$\$|\\\[)/u.test(src)) return { type: 'math', raw: src, text: src, display: true, pending: true }
    return undefined
  },
}

const mathInline: TokenizerAndRendererExtension = {
  name: 'math',
  level: 'inline',
  start(src) {
    return mathStartIndex(src)
  },
  tokenizer(src) {
    if (src.startsWith('$$')) {
      const end = src.indexOf('$$', 2)
      if (end !== -1 && src.slice(2, end).trim() !== '') {
        return { type: 'math', raw: src.slice(0, end + 2), text: src.slice(2, end).trim(), display: true }
      }
      return undefined
    }
    if (src.startsWith('\\(')) {
      const end = src.indexOf('\\)', 2)
      if (end !== -1 && src.slice(2, end).trim() !== '') {
        return { type: 'math', raw: src.slice(0, end + 2), text: src.slice(2, end).trim() }
      }
      return { type: 'math', raw: src, text: src, pending: true }
    }
    if (src.startsWith('\\[')) {
      const end = src.indexOf('\\]', 2)
      if (end !== -1 && src.slice(2, end).trim() !== '') {
        return { type: 'math', raw: src.slice(0, end + 2), text: src.slice(2, end).trim(), display: true }
      }
      return { type: 'math', raw: src, text: src, pending: true }
    }
    if (!src.startsWith('$')) return undefined
    if (src[1] === '(' || src[1] === '{') return undefined
    const end = inlineMathSpanEnd(src, 0)
    if (end === -1) {
      // Currency amounts like `$50` have no closing `$`; never swallow later
      // prose formatting (`_italic_`, `foo_bar`, `**bold**`) as pending math.
      if (/^\d/u.test(src.slice(1))) return undefined
      return /[\\^_]/u.test(src.slice(1)) ? { type: 'math', raw: src, text: src, pending: true } : undefined
    }
    return { type: 'math', raw: src.slice(0, end + 1), text: src.slice(1, end) }
  },
}

const CJK_URL_BOUNDARY_RE = /[\u3000-\u303f\uff01-\uff0f\uff1a-\uff20\uff3b-\uff40\uff5b-\uff65\u2018-\u201f\u2026\u2014]/u

/** Stop GFM bare-URL autolinks before CJK and fullwidth punctuation. */
const bareUrlTokenizer: TokenizerObject = {
  url(src) {
    const cap = this.rules.inline.url.exec(src)
    if (cap === null) return undefined
    if (cap[2] === '@') return false
    const cut = cap[0].search(CJK_URL_BOUNDARY_RE)
    if (cut === -1) return false
    let matched = cap[0].slice(0, cut)
    let prev: string
    do {
      prev = matched
      matched = this.rules.inline._backpedal.exec(matched)?.[0] ?? ''
    } while (prev !== matched)
    if (!/^(?:https?:\/\/[^/?#]|www\.[^/?#])/iu.test(matched)) return undefined
    const href = cap[1] === 'www.' ? 'http://' + matched : matched
    return {
      type: 'link',
      raw: matched,
      text: matched,
      href,
      tokens: [{ type: 'text', raw: matched, text: matched }],
    }
  },
}

const parser = new Marked()
parser.use({ gfm: true, breaks: false, extensions: [mathBlock, mathInline], tokenizer: bareUrlTokenizer })
const proseParser = new Marked()
proseParser.use({ gfm: true, breaks: false, tokenizer: bareUrlTokenizer })

function normalizeHtml(source: string): string {
  return source
    .replace(/<!--[\s\S]*?-->/gu, '')
    .replace(/<br\s*\/?>/giu, '  \n')
    .replace(/<\/(?:p|div|li|h[1-6]|tr)>/giu, '\n\n')
    .replace(/<li(?:\s[^>]*)?>/giu, '- ')
    .replace(/<\/?(?:a|b|blockquote|code|details|div|em|h[1-6]|i|ol|p|pre|span|strong|summary|table|tbody|td|th|thead|tr|u|ul)(?:\s[^>]*)?>/giu, '')
    .replaceAll('&lt;', '<').replaceAll('&gt;', '>').replaceAll('&amp;', '&')
    .replaceAll('&quot;', '"').replaceAll('&#39;', "'").replaceAll('&nbsp;', ' ')
}

function prepare(source: string): string {
  return clampNesting(source.replaceAll('\r\n', '\n').replaceAll('\r', '\n'))
}

/**
 * Cap the nesting one markdown source may express before the lexer runs.
 * `marked` recurses once per nested blockquote or list level and once per
 * emphasis run, so `'> '.repeat(5000)`, a deeply indented list, or a long `***`
 * run overflows the call stack **inside the parser** — before any rendering
 * guard can help, and on some inputs as an uncatchable process crash rather
 * than a catchable `RangeError`. Clamping the shape here keeps the model's
 * intent while bounding the parser's recursion. Fenced code keeps its bytes.
 */
const MAX_MARKDOWN_NESTING = 24
const MAX_EMPHASIS_RUN = 3

const CLAMP_NEEDED_RE = /^[ \t]*(?:>\s*){25}|^ {49}|([*_])\1{3,}/mu

function clampNesting(source: string): string {
  // Fast path: skip fence/code/math masking and double regex passes when no line
  // can exceed the nesting or emphasis caps.
  if (!CLAMP_NEEDED_RE.test(source)) return source
  // Mask fences before code spans: a backtick string inside a fence is not its
  // closing delimiter. Preserve multiline code spans before clamping prose.
  let marker = '\u0000code'
  while (source.includes(marker)) marker += '\u0000'
  const code: string[] = []
  const protect = (text: string): string => `${marker}${code.push(text) - 1}\u0000`
  let fence: string | undefined
  const masked: string[] = [], buffer: string[] = []
  for (const line of source.split('\n')) {
    const fenceMatch = /^\s*(`{3,}|~{3,})/u.exec(line)
    if (fence !== undefined) {
      buffer.push(line)
      if (fenceMatch?.[1] !== undefined
        && fenceMatch[1].startsWith(fence[0] ?? '')
        && fenceMatch[1].length >= fence.length
        && line.slice(fenceMatch[0].length).trim() === '') {
        masked.push(protect(buffer.join('\n'))); buffer.length = 0; fence = undefined
      }
    } else if (fenceMatch?.[1] !== undefined) {
      fence = fenceMatch[1]; buffer.push(line)
    } else masked.push(line)
  }
  if (buffer.length > 0) masked.push(protect(buffer.join('\n')))
  source = masked.join('\n').replace(/(?<!`)(`+)(?!`)([^\u0000]*?)(?<!`)\1(?!`)/gu, protect)
  source = source.replace(/(?<!\\)(?:\$\$[\s\S]*?(?:\$\$|$)|\\\([\s\S]*?(?:\\\)|$)|\\\[[\s\S]*?(?:\\\]|$)|\$(?![\s${(])(?:\\.|[^\n$])*?(?:\$(?!\d)|$))/gu, match => {
    const singleDollar = match.startsWith('$') && !match.startsWith('$$')
    return singleDollar && inlineMathSpanEnd(match, 0) < 0 && (/^\d/u.test(match.slice(1)) || !/[\\^_]/u.test(match.slice(1))) ? match : protect(match)
  })
  const bounded = source.split('\n').map((line) => {
    if (line.startsWith(marker)) return line
    if (/^(?: {4}|\t)/u.test(line) && !/^\s*(?:[-+*]|\d+[.)])\s/u.test(line)) return line
    let out = line
    const quote = /^(\s*)((?:>\s?)+)(.*)$/u.exec(out)
    if (quote !== null) {
      const count = ((quote[2] ?? '').match(/>/gu) ?? []).length
      if (count > MAX_MARKDOWN_NESTING) {
        out = (quote[1] ?? '') + '> '.repeat(MAX_MARKDOWN_NESTING) + (quote[3] ?? '')
      }
    }
    const indent = /^( +)(\S.*)$/u.exec(out)
    const spaces = indent?.[1]?.length ?? 0
    if (indent !== null && spaces > MAX_MARKDOWN_NESTING * 2) {
      out = ' '.repeat(MAX_MARKDOWN_NESTING * 2) + (indent[2] ?? '')
    }
    return out.replace(/([*_])\1{2,}/gu, (_match, mark: string) => mark.repeat(MAX_EMPHASIS_RUN))
  }).join('\n')
  const restore = (value: string): string => value.replace(new RegExp(`${marker}(\\d+)\u0000`, 'gu'), (_match, at: string) => code[Number(at)]!)
  // A math span can contain a previously masked code span.
  return restore(restore(bounded))
}

function renderMath(token: MathToken, theme: Theme, style?: MarkdownStyle, width?: number): string[] {
  const rows = token.pending === true || style?.mathMode === 'source' ? undefined : mathLayout(token.text, token.display === true && width !== undefined, width)
  return (rows ?? token.raw.trimEnd().split('\n')).map(row => paintFg(theme, ink(style, 'mdCode'), row, style))
}

function decodeEntities(text: string): string {
  return text.replaceAll('&lt;', '<').replaceAll('&gt;', '>').replaceAll('&amp;', '&')
    .replaceAll('&quot;', '"').replaceAll('&#39;', "'").replaceAll('&nbsp;', ' ')
}

function wrapStyled(text: string, width: number): string[] {
  return wrapTextStable(text, Math.max(1, width))
}

function safeHref(href: string): string {
  return href.replaceAll('\x1b', '').replaceAll('\x07', '')
}

const MAX_HYPERLINK_BYTES = 8192
const OPENABLE_URL_RE = /^(?:https?:\/\/|mailto:|file:\/\/)/iu
const UNSAFE_SCHEME_RE = /^(?:javascript|data|vbscript):/iu

function hyperlink(label: string, href: string, theme: Theme): string {
  const target = safeHref(href)
  if (!theme.colors || target === '' || Buffer.byteLength(target, 'utf8') > MAX_HYPERLINK_BYTES) return label
  return `\x1b]8;;${target}\x07${label}\x1b]8;;\x07`
}

function resolveLinkTarget(href: string, style?: MarkdownStyle): string | undefined {
  if (UNSAFE_SCHEME_RE.test(href.trim())) return undefined
  const normalized = href.startsWith('www.') ? 'https://' + href : href
  if (OPENABLE_URL_RE.test(normalized)) return normalized
  if (style?.resolveLink !== undefined) {
    const candidate = style.resolveLink(href)
    return candidate !== undefined && candidate !== '' && !UNSAFE_SCHEME_RE.test(candidate.trim()) ? candidate : undefined
  }
  return normalized
}

function paintLink(label: string, href: string, theme: Theme, style?: MarkdownStyle, resolved = resolveLinkTarget(href, style)): string {
  const normalized = href.startsWith('www.') ? 'https://' + href : href
  if (resolved === undefined) {
    const plainLabel = paintBase(theme, label, style)
    if (stripAnsi(label) === href) return plainLabel
    return plainLabel + ' ' + paintBase(theme, '(' + href + ')', { ...style, color: ink(style, 'mdLinkUrl') })
  }
  const styled = paintBase(theme, label, { ...style, color: ink(style, 'mdLink'), underline: true })
  const clickable = hyperlink(styled, resolved, theme)
  if (stripAnsi(label) === href || stripAnsi(label) === normalized) return clickable
  let address = href
  if (theme.compactLinks && href.length > 48) {
    try {
      const parsed = new URL(resolved)
      if ((parsed.protocol === 'https:' || parsed.protocol === 'http:') && parsed.username === '' && parsed.password === '') {
        address = parsed.host + (parsed.pathname !== '/' || parsed.search !== '' || parsed.hash !== '' ? '/…' : '')
      }
    } catch { /* Relative and non-URL targets keep their full address. */ }
  }
  const url = hyperlink(paintBase(theme, '(' + address + ')', { ...style, color: ink(style, 'mdLinkUrl') }), resolved, theme)
  return clickable + ' ' + url
}

function flattenText(text: string): string {
  return text.replace(/\n+/gu, ' ')
}

/**
 * Maximum block and inline nesting a single render descends into. Markdown in
 * model output can nest arbitrarily (`> > > …`, `***…`, indented lists), and an
 * unbounded walk blows the JS call stack — which crashes the process rather
 * than raising a catchable error. Past this depth the renderer degrades to the
 * node's plain text instead of recursing further.
 */
const MAX_MARKDOWN_DEPTH = 24

/** Plain text of one token tree, used when nesting exceeds the depth cap. */
function tokenText(token: Token): string {
  if ('text' in token && typeof token.text === 'string') return token.text
  if ('tokens' in token && Array.isArray(token.tokens)) {
    return (token.tokens as readonly Token[]).map(tokenText).join('')
  }
  return ''
}

function renderInlineTokens(
  tokens: readonly Token[] | undefined,
  theme: Theme,
  style?: MarkdownStyle,
  depth = 0,
): string {
  if (tokens === undefined) return ''
  if (depth > MAX_MARKDOWN_DEPTH) {
    return paintBase(theme, flattenText(tokens.map(tokenText).join('')), style)
  }
  let out = ''
  for (const token of tokens) {
    if (isMathToken(token)) {
      out += renderMath(token, theme, style).join('\n')
      continue
    }
    switch (token.type) {
      case 'escape':
        out += paintBase(theme, token.text, style)
        break
      case 'text':
        out += token.tokens === undefined
          ? paintBase(theme, decodeEntities(flattenText(token.text)), style)
          : renderInlineTokens(token.tokens, theme, style, depth + 1)
        break
      case 'strong':
        out += paintBold(theme, renderInlineTokens(token.tokens, theme, { ...style, bold: true }, depth + 1), style)
        break
      case 'em':
        out += paintItalic(theme, renderInlineTokens(token.tokens, theme, { ...style, italic: true }, depth + 1), style)
        break
      case 'del':
        out += paintStrike(theme, renderInlineTokens(token.tokens, theme, { ...style, strike: true }, depth + 1), style)
        break
      case 'codespan':
        // Every codespan is one thing — "this is code" — so it gets one ink. The
        // two-word threshold used to send a quoted phrase to `muted`, which made
        // inline code grey in one length and violet in another for no reading
        // benefit; a phrase long enough to be quietened is quietened by the prose
        // around it, not by losing its identity.
        out += paintFg(theme, ink(style, 'mdCode'), token.text, style)
        break
      case 'link': {
        const resolved = resolveLinkTarget(token.href, style)
        const labelStyle = resolved === undefined ? style : { ...style, color: ink(style, 'mdLink'), underline: true }
        out += paintLink(renderInlineTokens(token.tokens, theme, labelStyle, depth + 1) || token.text, token.href, theme, style, resolved) + openBase(theme, style)
        break
      }
      case 'image': {
        const resolved = resolveLinkTarget(token.href, style)
        const labelStyle = resolved === undefined ? style : { ...style, color: ink(style, 'mdLink'), underline: true }
        out += paintLink(renderInlineTokens(token.tokens, theme, labelStyle, depth + 1) || token.text || 'image', token.href, theme, style, resolved) + openBase(theme, style)
        break
      }
      case 'br':
        out += '\n'
        break
      case 'html': {
        const cleaned = normalizeHtml(token.text)
        if (cleaned !== '') out += paintBase(theme, cleaned, style)
        break
      }
      default:
        if ('tokens' in token && token.tokens !== undefined) out += renderInlineTokens(token.tokens, theme, style, depth + 1)
        else if ('text' in token && typeof token.text === 'string') out += paintBase(theme, flattenText(token.text), style)
    }
  }
  return out
}

/** Inline markdown: code, links, strike, bold, italic, math. */
export function renderInline(text: string, theme: Theme, style?: MarkdownStyle): string {
  return renderInlineTokens(Lexer.lexInline(prepare(text), parser.defaults), theme, style, 0)
}

function withStyle(theme: Theme, style: MarkdownStyle | undefined, line: string): string {
  if (style === undefined || line === '') return line
  return openBase(theme, style) + line
}

function withStyledLines(theme: Theme, style: MarkdownStyle | undefined, lines: readonly string[]): string[] {
  if (style === undefined) return [...lines]
  return lines.map(line => withStyle(theme, style, line))
}

function flowLines(token: Token, theme: Theme, width: number, style?: MarkdownStyle, depth = 0): string[] {
  if (token.type === 'paragraph' || token.type === 'text' || token.type === 'heading') {
    const inner = token.tokens === undefined
      ? paintBase(theme, flattenText('text' in token ? String(token.text ?? '') : ''), style)
      : renderInlineTokens(token.tokens, theme, style, depth)
    return wrapStyled(inner, width)
  }
  return renderBlock(token, theme, width, 0, style, depth)
}

const tableSegmenter = new Intl.Segmenter(undefined, { granularity: 'grapheme' })

interface CellLayout {
  text: string
  floor: number
  natural: number
  minimum: number
  wrapped?: { width: number; parts: string[] }
}

// Bound reuse by count and row size. Match the resolved cell or Prism
// output so a later link definition or multiline token can still change a row.
const streamingCells = new Map<string, CellLayout>()
const streamingCode = new Map<string, string[]>()
let codeContext: string | undefined
const MAX_ROW_ENTRIES = 8192
const MAX_ROW_CHARS = 512

function measureCell(text: string, streaming: boolean): CellLayout {
  const cached = streaming ? streamingCells.get(text) : undefined
  if (cached !== undefined) return cached
  let floor = 1
  for (const { segment } of tableSegmenter.segment(stripAnsi(text))) floor = Math.max(floor, graphemeWidth(segment))
  let natural = 1
  for (const line of text.split('\n')) natural = Math.max(natural, visibleWidth(line))
  let minimum = floor
  for (const word of text.split(/\s+/u)) minimum = Math.max(minimum, Math.min(30, visibleWidth(word)))
  const layout = { text, floor, natural, minimum }
  if (streaming && text.length <= MAX_ROW_CHARS) {
    if (streamingCells.size >= MAX_ROW_ENTRIES) streamingCells.clear()
    streamingCells.set(text, layout)
  }
  return layout
}

function renderTable(token: Tokens.Table, theme: Theme, width: number, style?: MarkdownStyle, streaming = false): string[] {
  const renderCell = (cell: Tokens.TableCell): string => expandTabs(renderInlineTokens(cell.tokens, theme, style), 8, 0)
  const header = token.header.map(renderCell)
  const rows = token.rows.map(row => row.map(renderCell))
  const cols = header.length
  if (cols === 0) return []
  const borderOverhead = 3 * cols + 1
  const available = width - borderOverhead
  const fallback = (): string[] => {
    if (rows.length === 0 || width < 8) return wrapTextStable(theme.fg('dim', token.raw.trimEnd()), width)
    return rows.flatMap((row, at) => [
      ...(at === 0 ? [] : ['']),
      ...header.flatMap((key, col) => wrapTextStable(theme.bold(key || `Column ${col + 1}`) + ': ' + (row[col] ?? ''), width)),
    ])
  }
  if (available < cols) return fallback()

  // A wide grapheme cannot be split into a one-cell column.
  const floors = header.map(() => 1)
  const natural = header.map(() => 1)
  let minimums = header.map(() => 1)
  const measureRow = (row: string[]): CellLayout[] => row.map((text, col) => {
    const cell = measureCell(text, streaming)
    floors[col] = Math.max(floors[col]!, cell.floor)
    natural[col] = Math.max(natural[col]!, cell.natural)
    minimums[col] = Math.max(minimums[col]!, cell.minimum)
    return cell
  })
  const measuredHeader = measureRow(header)
  const measuredRows = rows.map(measureRow)
  const floorTotal = floors.reduce((total, value) => total + value, 0)
  if (available < floorTotal) return fallback()
  let minimumTotal = minimums.reduce((total, value) => total + value, 0)
  if (minimumTotal > available) {
    const remaining = available - floorTotal
    const weight = minimums.reduce((total, value, i) => total + Math.max(0, value - (floors[i] ?? 1)), 0)
    minimums = minimums.map((value, i) => (floors[i] ?? 1) + (weight > 0
      ? Math.floor((Math.max(0, value - (floors[i] ?? 1)) / weight) * remaining)
      : 0))
    let leftover = available - minimums.reduce((total, value) => total + value, 0)
    for (let i = 0; leftover > 0 && i < cols; i += 1, leftover -= 1) {
      minimums[i] = (minimums[i] ?? 1) + 1
    }
    minimumTotal = minimums.reduce((total, value) => total + value, 0)
  }

  const totalNatural = natural.reduce((total, value) => total + value, 0)
  let widths = natural.map((value, i) => Math.max(value, minimums[i] ?? 1))
  if (totalNatural > available) {
    const growth = natural.map((value, i) => Math.max(0, value - (minimums[i] ?? 1)))
    const totalGrowth = growth.reduce((total, value) => total + value, 0)
    const extra = Math.max(0, available - minimumTotal)
    widths = minimums.map((value, i) => value + (totalGrowth > 0
      ? Math.floor(((growth[i] ?? 0) / totalGrowth) * extra)
      : 0))
    let leftover = available - widths.reduce((total, value) => total + value, 0)
    while (leftover > 0) {
      let grew = false
      for (let i = 0; i < cols && leftover > 0; i += 1) {
        if ((widths[i] ?? 1) >= (natural[i] ?? 1)) continue
        widths[i] = (widths[i] ?? 1) + 1
        leftover -= 1
        grew = true
      }
      if (!grew) break
    }
  }

  const wrapCell = (cell: CellLayout, col: number): string[] => {
    const width = widths[col] ?? 1
    if (cell.wrapped?.width === width) return cell.wrapped.parts
    const parts = wrapTextStable(cell.text, width)
    if (parts.length <= 8) cell.wrapped = { width, parts }
    return parts
  }
  if (widths.some((value, col) => value < Math.min(4, natural[col] ?? 1)
    || value < 12 && measuredRows.some(row => wrapCell(row[col]!, col).length > 8))) return fallback()

  const h = BOX.horizontal
  const v = theme.fg('borderMuted', BOX.vertical)
  const join = (left: string, fill: string[], mid: string, right: string): string =>
    theme.fg('borderMuted', left + h + fill.join(h + mid + h) + h + right)
  const paintRow = (cells: string[][], emphasize: boolean): string[] => {
    const height = Math.max(1, ...cells.map(parts => parts.length))
    const out: string[] = []
    for (let row = 0; row < height; row += 1) {
      const parts = cells.map((parts, i) => {
        const text = parts[row] ?? ''
        const gap = Math.max(0, (widths[i] ?? 1) - visibleWidth(text))
        const align = token.align[i]
        const left = align === 'right' ? gap : align === 'center' ? Math.floor(gap / 2) : 0
        const ink = emphasize ? theme.bold(text) : text
        // Each wrapped cell ends before padding and borders; the next segment
        // reopens its own style and hyperlink instead of inheriting a neighbor.
        const reset = theme.colors ? '\x1b[22;23;24;27;29;39m\x1b]8;;\x07' : ''
        return ' '.repeat(left) + ink + reset + ' '.repeat(gap - left)
      })
      out.push(v + ' ' + parts.join(' ' + v + ' ') + ' ' + v)
    }
    return out
  }

  const fills = widths.map(w => h.repeat(w))
  const lines = [
    join(BOX.topLeft, fills, BOX.teeDown, BOX.topRight),
    ...paintRow(measuredHeader.map(wrapCell), true),
    join(BOX.teeRight, fills, BOX.cross, BOX.teeLeft),
  ]
  const paintedRows = measuredRows.map(row => paintRow(row.map(wrapCell), false))
  for (let rowIndex = 0; rowIndex < paintedRows.length; rowIndex += 1) {
    const row = paintedRows[rowIndex]!
    appendStrings(lines, row)
    if (rowIndex < paintedRows.length - 1 && (row.length > 1 || paintedRows[rowIndex + 1]!.length > 1)) {
      lines.push(join(BOX.teeRight, fills, BOX.cross, BOX.teeLeft))
    }
  }
  lines.push(join(BOX.bottomLeft, fills, BOX.teeUp, BOX.bottomRight))
  return lines
}

/**
 * A fenced code block: its lines behind a rail, with no fences.
 *
 * The fences are markdown's syntax, not the reader's content, and printing them
 * made every code block look like a render that had not finished. A rail in the
 * block-border ink says "this is code" in one column and holds for every
 * wrapped row, so a long line that wraps still reads as part of the block.
 */
function renderCode(token: Tokens.Code, theme: Theme, width: number, style?: MarkdownStyle, context?: string): string[] {
  const lang = (token.lang ?? '').trim()
  const rows = token.text.split('\n')
  const gutter = width > CODE_GUTTER ? CODE_GUTTER : width > 2 ? 2 : width > 1 ? 1 : 0
  const rail = theme.fg(ink(style, 'mdCodeBlockBorder'), gutter === 4 ? '  │ ' : gutter === 2 ? '│ ' : gutter === 1 ? '│' : '')
  const inner = Math.max(1, width - gutter)
  let mermaidNote: string | undefined
  if (lang.toLowerCase() === 'mermaid' && style?.mermaidMode !== 'source'
    && style?.color !== 'thinkingText' && closedFence(token.raw)) {
    const result = mermaidResult(token.text, theme, inner, style)
    if (result.kind === 'diagram') return result.lines.map(row => rail + row)
    if (result.kind === 'too-wide' && inner >= 12) {
      mermaidNote = `diagram needs ${result.requiredWidth} cols (${result.availableWidth} available)`
    }
  }
  const highlighted = highlightCodeLines(rows, lang, theme, style)
  const label = normalizeLanguage(lang).replace(/[^a-z0-9#+.-]/gu, '')
  const lines: string[] = []
  if (mermaidNote !== undefined) {
    const header = label !== '' && visibleWidth(`${label} · ${mermaidNote}`) <= inner ? `${label} · ${mermaidNote}` : mermaidNote
    for (const line of wrapStyled(paintFg(theme, ink(style, 'dim'), header, style), inner)) {
      lines.push(rail + (visibleWidth(line) > inner ? sliceCells(line, 0, inner) : line))
    }
  } else if (label !== '' && visibleWidth(label) <= inner) {
    lines.push(rail + paintFg(theme, ink(style, 'dim'), label, style))
  }
  if (context !== undefined && context !== codeContext) {
    streamingCode.clear()
    codeContext = context
  }
  const reset = theme.colors ? '\x1b[39m' + openBase(theme, style) : ''
  for (const body of highlighted) {
    const cached = context === undefined ? undefined : streamingCode.get(body)
    if (cached !== undefined) {
      appendStrings(lines, cached)
      continue
    }
    // Tabs resolve against the column the rail already occupies.
    const painted = wrapCode(expandTabs(body, 8, gutter), inner).map(line =>
      rail + (visibleWidth(line) > inner ? sliceCells(line, 0, inner) : line) + reset)
    appendStrings(lines, painted)
    if (context !== undefined && body.length <= MAX_ROW_CHARS && painted.length <= 8) {
      if (streamingCode.size >= MAX_ROW_ENTRIES) streamingCode.clear()
      streamingCode.set(body, painted)
    }
  }
  return lines
}

/** Cells a code block's rail takes before the code: two of margin, the rail, one of gap. */
const CODE_GUTTER = 4

function closedFence(raw: string): boolean {
  const opening = /^ {0,3}(`{3,}|~{3,})[^\n]*\n/u.exec(raw)
  if (opening === null) return false
  const fence = opening[1]!
  const closing = raw.trimEnd().slice(opening[0].length).split('\n').at(-1) ?? ''
  return new RegExp(`^ {0,3}${fence[0]}{${fence.length},}[ \\t]*$`, 'u').test(closing)
}

function renderList(token: Tokens.List, theme: Theme, width: number, level: number, style?: MarkdownStyle, depth = 0): string[] {
  const lines: string[] = []
  let number = typeof token.start === 'number' && token.start > 0 ? token.start : 1
  for (const item of token.items) {
    const bullet = style?.color === 'thinkingText' ? 'thinkingText' : 'mdListBullet'
    const marker = item.task === true
      ? theme.fg(bullet, item.checked === true ? `${SYMBOL.success} ` : `${SYMBOL.pending} `)
      : token.ordered
        ? theme.fg(bullet, `${number}. `)
        : theme.fg(bullet, '• ')
    number += 1
    appendStrings(lines, renderListItem(item, marker, theme, width, level, style, depth))
  }
  return lines
}

function renderListItem(
  item: Tokens.ListItem,
  marker: string,
  theme: Theme,
  width: number,
  level: number,
  style?: MarkdownStyle,
  depth = 0,
): string[] {
  const pad = '  '.repeat(level)
  const markerWidth = visibleWidth(pad + marker)
  const hang = ' '.repeat(markerWidth)
  const innerWidth = Math.max(1, width - markerWidth)
  const lines: string[] = []
  let first = true
  for (const child of item.tokens) {
    if (child.type === 'space') {
      if (lines.length > 0) lines.push('')
      continue
    }
    if (child.type === 'list') {
      appendStrings(lines, renderList(child as Tokens.List, theme, width, level + 1, style, depth + 1))
      first = false
      continue
    }
    const content = withStyledLines(theme, style, flowLines(child, theme, innerWidth, style, depth + 1))
    if (first) {
      lines.push(pad + marker + (content[0] ?? ''))
      for (const line of content.slice(1)) lines.push(hang + line)
      first = false
    } else {
      for (const line of content) lines.push(hang + line)
    }
  }
  if (first) lines.push(pad + marker.trimEnd())
  return lines
}

function renderBlockquote(token: Tokens.Blockquote, theme: Theme, width: number, style?: MarkdownStyle, depth = 0): string[] {
  // A rail carries the quotation; its readable ink also survives inline resets.
  const quote = { ...style, color: ink(style, 'mdQuote') }
  const inner = renderTokens(token.tokens, theme, Math.max(1, width - 2), 0, quote, depth)
  const railInk = ink(style, 'mdQuoteBorder')
  return inner.map(line => theme.fg(railInk, '│ ') + (theme.colors ? theme.fg(ink(style, 'mdQuote'), line) : line))
}

function renderBlock(token: Token, theme: Theme, width: number, listLevel: number, style?: MarkdownStyle, depth = 0): string[] {
  if (isMathToken(token)) {
    const pad = width > 4 ? '  ' : ''
    return renderMath(token, theme, style, Math.max(1, width - pad.length)).flatMap(row => wrapStyled(pad + row, width))
  }
  switch (token.type) {
    case 'space':
      return ['']
    case 'hr':
      // A rule is a break in the document, so it is drawn in the rule ink rather
      // than the border ink used for component frames.
      return [theme.fg('mdHr', '─'.repeat(Math.max(1, width)))]
    case 'heading': {
      const depthLevel = (token as Tokens.Heading).depth
      const headingStyle = { ...style, color: ink(style, 'mdHeading'), bold: true }
      const body = renderInlineTokens(token.tokens, theme, headingStyle, depth + 1)
      const marker = paintFg(theme, ink(style, 'dim'), '#'.repeat(depthLevel) + ' ', style)
      const painted = marker + theme.bold(theme.fg(headingStyle.color, body))
      return wrapStyled(painted, width)
    }
    case 'paragraph':
    case 'text':
      return flowLines(token, theme, width, style, depth + 1)
    case 'blockquote':
      return renderBlockquote(token as Tokens.Blockquote, theme, width, style, depth + 1)
    case 'list':
      return renderList(token as Tokens.List, theme, width, listLevel, style, depth + 1)
    case 'code':
      return renderCode(token as Tokens.Code, theme, width, style)
    case 'table':
      return renderTable(token as Tokens.Table, theme, width, style)
    case 'html':
      {
        const stripped = normalizeHtml(token.text).trim()
        if (stripped === '') return []
        return stripped === token.text.trim() ? wrapStyled(paintBase(theme, stripped, style), width) : renderMarkdown(stripped, theme, width, style)
      }
    case 'def':
      return []
    default:
      if ('tokens' in token && token.tokens !== undefined) return renderTokens(token.tokens, theme, width, listLevel, style, depth + 1)
      if ('text' in token && typeof token.text === 'string') {
        return wrapStyled(paintBase(theme, flattenText(token.text), style), width)
      }
      return []
  }
}

function renderTokens(
  tokens: readonly Token[],
  theme: Theme,
  width: number,
  listLevel: number,
  style?: MarkdownStyle,
  depth = 0,
): string[] {
  const lines: string[] = []
  for (const token of tokens) {
    if (depth > MAX_MARKDOWN_DEPTH) {
      const text = flattenText(tokenText(token))
      if (text !== '') appendStrings(lines, wrapStyled(paintBase(theme, text, style), width))
      continue
    }
    const chunk = renderBlock(token, theme, width, listLevel, style, depth)
    if (chunk.length === 0) continue
    appendStrings(lines, withStyledLines(theme, style, chunk))
  }
  return lines
}

// Keep resolved block layouts, not source prefixes: a later reference definition
// can change an earlier paragraph without changing that paragraph's raw text.
// The lexer still sees the complete document; its resolved token is the key.
const blockLayouts = new Map<string, { lines: readonly string[]; size: number }>()
const MAX_BLOCK_LAYOUTS = 4096
const MAX_BLOCK_LAYOUT_CHARS = 2 * 1024 * 1024
let blockLayoutChars = 0

// Per-token cache avoids calling `JSON.stringify(token)` on every streaming
// frame when two-pass lexing reuses unchanged block tokens directly.
const tokenLayouts = new WeakMap<Token, Map<string, readonly string[]>>()

interface LexerInternals {
  inlineQueue?: Array<{ src: string; tokens: Token[] }>
  state?: { inLink?: boolean; inRawBlock?: boolean }
}

interface StreamingLexEntry {
  readonly hasMath: boolean
  readonly reusable: Map<string, Token>
}

const streamingLexCache = new Map<string, StreamingLexEntry>()
const MAX_STREAMING_LEXES = 4

function hasLinkDefinitions(tokens: ReturnType<Marked['lexer']>): boolean {
  for (const _ in tokens.links) return true
  return false
}

function collectTokenArrays(token: Token, into: Set<Token[]>): void {
  const add = (tokens: Token[] | undefined): void => {
    if (tokens === undefined) return
    into.add(tokens)
    for (const child of tokens) collectTokenArrays(child, into)
  }
  switch (token.type) {
    case 'list':
      for (const item of (token as Tokens.List).items) add(item.tokens)
      break
    case 'table': {
      const table = token as Tokens.Table
      for (const cell of table.header) add(cell.tokens)
      for (const row of table.rows) for (const cell of row) add(cell.tokens)
      break
    }
    case 'blockquote':
    case 'heading':
    case 'paragraph':
    case 'text':
      add('tokens' in token ? token.tokens : undefined)
      break
  }
}

/**
 * Run Marked's full block pass over `source` so boundaries always match a full
 * lex, then skip the inline pass for non-final blocks whose `raw` text and
 * clear inline/link context match the previous frame.
 */
function lexReusingInline(
  source: string,
  instance: Marked,
  previous: ReadonlyMap<string, Token> | undefined,
): { tokens: ReturnType<Marked['lexer']>; reusable: Map<string, Token> | undefined } {
  const lexer = new Lexer(instance.defaults)
  const internals = lexer as unknown as LexerInternals
  if (!Array.isArray(internals.inlineQueue) || internals.state === undefined) {
    return { tokens: instance.lexer(source), reusable: undefined }
  }
  const tokens = lexer.tokens
  lexer.blockTokens(source, tokens)
  const reusable = hasLinkDefinitions(tokens) ? undefined : new Map<string, Token>()
  const queue = internals.inlineQueue
  const state = internals.state
  const inlineStateClear = (): boolean => state.inLink !== true && state.inRawBlock !== true
  let next = 0
  for (let i = 0; i < tokens.length; i += 1) {
    const token = tokens[i]!
    const arrays = new Set<Token[]>()
    collectTokenArrays(token, arrays)
    let end = next
    while (end < queue.length && arrays.has(queue[end]!.tokens)) end += 1
    const isLast = i === tokens.length - 1
    const clearBefore = inlineStateClear()
    const cached = reusable !== undefined && clearBefore && !isLast ? previous?.get(token.raw) : undefined
    if (cached !== undefined) {
      tokens[i] = cached
    } else {
      for (let q = next; q < end; q += 1) lexer.inlineTokens(queue[q]!.src, queue[q]!.tokens)
    }
    next = end
    if (reusable !== undefined && clearBefore && !isLast && inlineStateClear()) {
      reusable.set(tokens[i]!.raw, tokens[i]!)
    }
  }
  for (; next < queue.length; next += 1) lexer.inlineTokens(queue[next]!.src, queue[next]!.tokens)
  return { tokens, reusable }
}

function trimBlankEdges(lines: string[]): string[] {
  let start = 0
  while (start < lines.length && lines[start] === '') start += 1
  let end = lines.length
  while (end > start && lines[end - 1] === '') end -= 1
  return start === 0 && end === lines.length ? lines : lines.slice(start, end)
}

function appendStrings(target: string[], source: readonly string[]): void {
  for (let i = 0; i < source.length; i += 1) target.push(source[i]!)
}

function renderTokenList(
  tokens: readonly Token[],
  theme: Theme,
  width: number,
  style: MarkdownStyle | undefined,
  context: string | undefined,
  target: string[],
): void {
  for (const token of tokens) {
    if (context === undefined) {
      appendStrings(target, renderTokens([token], theme, width, 0, style))
      continue
    }
    // Avoid serializing and caching a full growing table or fence at each tick.
    if (token === tokens.at(-1) && (token.type === 'table' || token.type === 'code')) {
      const lines = token.type === 'table'
        ? renderTable(token as Tokens.Table, theme, width, style, true)
        : renderCode(token as Tokens.Code, theme, width, style, context)
      appendStrings(target, withStyledLines(theme, style, lines))
      continue
    }
    const byContext = tokenLayouts.get(token)
    const fastHit = byContext?.get(context)
    if (fastHit !== undefined) {
      appendStrings(target, fastHit)
      continue
    }
    const key = context + JSON.stringify(token)
    const cached = blockLayouts.get(key)
    let lines: readonly string[]
    if (cached !== undefined) {
      blockLayouts.delete(key)
      blockLayouts.set(key, cached)
      lines = cached.lines
    } else {
      const rendered = renderTokens([token], theme, width, 0, style)
      lines = rendered
      const size = key.length + rendered.reduce((sum, row) => sum + row.length, 0)
      if (size <= MAX_BLOCK_LAYOUT_CHARS) {
        while (blockLayouts.size >= MAX_BLOCK_LAYOUTS || blockLayoutChars + size > MAX_BLOCK_LAYOUT_CHARS) {
          const first = blockLayouts.keys().next().value!
          blockLayoutChars -= blockLayouts.get(first)!.size
          blockLayouts.delete(first)
        }
        blockLayouts.set(key, { lines: rendered, size })
        blockLayoutChars += size
      }
    }
    if (byContext !== undefined) byContext.set(context, lines)
    else tokenLayouts.set(token, new Map([[context, lines]]))
    appendStrings(target, lines)
  }
}

function setStreamingLex(context: string, entry: StreamingLexEntry | undefined): void {
  streamingLexCache.delete(context)
  if (entry === undefined) return
  while (streamingLexCache.size >= MAX_STREAMING_LEXES) {
    streamingLexCache.delete(streamingLexCache.keys().next().value!)
  }
  streamingLexCache.set(context, entry)
}

/** Render a complete document without retaining a second copy of its blocks. */
export function renderMarkdown(source: string, theme: Theme, width: number, style?: MarkdownStyle): string[] {
  return renderDocument(source, theme, width, style, false)
}

/** Reuse resolved block layouts while an assistant response is still growing. */
export function renderStreamingMarkdown(source: string, theme: Theme, width: number, style?: MarkdownStyle): string[] {
  return renderDocument(source, theme, width, style, true)
}

function renderDocument(source: string, theme: Theme, width: number, style: MarkdownStyle | undefined, streaming: boolean): string[] {
  const normalized = source.includes('\r') ? source.replaceAll('\r\n', '\n').replaceAll('\r', '\n') : source
  const prepared = clampNesting(normalized)
  // Extension start hooks scan the remaining source at each block. Most prose
  // has no math delimiters at all and can use the identical base grammar.
  const hasMath = prepared.includes('$') || prepared.includes('\\(') || prepared.includes('\\[')
  const instance = hasMath ? parser : proseParser
  if (!streaming) {
    const tokens = instance.lexer(prepared)
    const lines: string[] = []
    renderTokenList(tokens, theme, width, style, undefined, lines)
    return trimBlankEdges(lines)
  }
  const context = JSON.stringify([theme.key, width, style])
  const cached = streamingLexCache.get(context)
  const previous = cached !== undefined && cached.hasMath === hasMath ? cached.reusable : undefined
  const lexed = lexReusingInline(prepared, instance, previous)
  setStreamingLex(context, lexed.reusable === undefined ? undefined : { hasMath, reusable: lexed.reusable })
  const lines: string[] = []
  renderTokenList(lexed.tokens, theme, width, style, context, lines)
  return trimBlankEdges(lines)
}
