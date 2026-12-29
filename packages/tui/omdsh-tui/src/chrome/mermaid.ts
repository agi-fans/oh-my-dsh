import { createRequire } from 'node:module'
import type { MermaidArt, Role } from 'lovely-mermaid'
import { ink, paintFg, type MarkdownStyle } from './md-style.ts'
import type { Theme, ThemeColor } from './theme.ts'
import { visibleWidth } from './width.ts'

const requireFromHere = createRequire(import.meta.url)
let mermaidRender: ((source: string) => MermaidArt | null) | undefined

/** Override the lazy Mermaid renderer in unit tests; pass `undefined` to restore default loading. */
export function setMermaidRenderer(renderer: ((source: string) => MermaidArt | null) | undefined): void {
  mermaidRender = renderer
}

function renderMermaidDiagram(source: string): MermaidArt | null {
  mermaidRender ??= (requireFromHere('lovely-mermaid') as typeof import('lovely-mermaid')).render
  return mermaidRender(source)
}

export const MERMAID_MODES = ['auto', 'source'] as const
export type MermaidMode = typeof MERMAID_MODES[number]

type Art = MermaidArt
const cache = new Map<string, { art: Art | undefined; bytes: number }>()
const CACHE_BYTES = 1_048_576
let cacheBytes = 0

/** Cache geometry independently of terminal width and theme, including failed parses. */
function diagram(source: string): Art | undefined {
  if (source.length > 16_384 || source.split('\n').length > 200
    || /[\x00-\x08\x0b-\x1f\x7f]/u.test(source)) return undefined
  const hit = cache.get(source)
  if (hit !== undefined) {
    cache.delete(source)
    cache.set(source, hit)
    return hit.art
  }
  let art: Art | undefined
  try {
    const rendered = renderMermaidDiagram(source)
    // Best-effort parsing and size caps can drop meaningful statements.
    if (rendered !== null && rendered.warnings.length === 0
      && rendered.plain.length > 0 && rendered.plain.length <= 256
      && rendered.width <= 512) art = rendered
  } catch {
    // Model output is untrusted; a parser failure must leave readable source.
  }
  const bytes = source.length * 2 + (art === undefined ? 0 : JSON.stringify(art).length * 2)
  if (bytes <= CACHE_BYTES) {
    while (cache.size >= 64 || cacheBytes + bytes > CACHE_BYTES) {
      const oldest = cache.keys().next().value!
      cacheBytes -= cache.get(oldest)!.bytes
      cache.delete(oldest)
    }
    cache.set(source, { art, bytes })
    cacheBytes += bytes
  }
  return art
}

const ROLE_COLORS: Record<Role, ThemeColor> = {
  border: 'mdCodeBlockBorder', text: 'text', edge: 'accent',
  edgeLabel: 'muted', title: 'accent', none: 'text',
}

export type MermaidResult =
  | { readonly kind: 'diagram'; readonly lines: string[] }
  | { readonly kind: 'too-wide'; readonly requiredWidth: number; readonly availableWidth: number }
  | { readonly kind: 'fallback' }

/** Render a Mermaid diagram when it fits `width`, or report why source fallback is used. */
export function mermaidResult(source: string, theme: Theme, width: number, style?: MarkdownStyle): MermaidResult {
  const art = diagram(source)
  if (art === undefined) return { kind: 'fallback' }
  const requiredWidth = Math.max(art.width, ...art.plain.map(visibleWidth))
  if (requiredWidth > width) return { kind: 'too-wide', requiredWidth, availableWidth: width }
  // Own theme tokens control contrast; source class colors and links are not terminal escapes.
  return {
    kind: 'diagram',
    lines: art.styled.map(row => row.map(span => span.role === 'none' ? span.text
      : paintFg(theme, ink(style, ROLE_COLORS[span.role]), span.text, style)).join('')),
  }
}

/** Whole diagrams only: never wrap or clip connections to fit a viewport. */
export function mermaidLines(source: string, theme: Theme, width: number, style?: MarkdownStyle): string[] | undefined {
  const result = mermaidResult(source, theme, width, style)
  return result.kind === 'diagram' ? result.lines : undefined
}
