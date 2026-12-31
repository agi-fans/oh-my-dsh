/**
 * Semantic palettes, paired surface colors, rounded box chrome, and status
 * glyphs used by terminal views.
 * @module @agi-fans/dsh-tui
 */

import { uiText, type UiLanguage } from '../locale/index.ts'

import {
  contrastRatio, labDistance, nearestPaletteIndex, nearestXterm256, nearestXterm256Grey, relativeLuminance, toOklab,
  type Rgb, type TerminalColors, terminalColorsKey,
} from './terminal-colors.ts'

/** Rounded-box drawing characters (OMP unicode preset). */
export const BOX = {
  topLeft: '╭',
  topRight: '╮',
  bottomLeft: '╰',
  bottomRight: '╯',
  horizontal: '─',
  vertical: '│',
  teeUp: '┴',
  teeDown: '┬',
  teeLeft: '┤',
  teeRight: '├',
  cross: '┼',
} as const

/** Status / list glyphs: monochrome Unicode, never emoji-presentation. */
export const SYMBOL = {
  success: '✔',
  error: '✘',
  warning: '▲',
  info: 'ⓘ',
  pending: '○',
  running: '⟳',
  done: '•',
  /**
   * The model's thinking, in the gutter. Three stacked dots read as a deduction
   * and collide with no status mark, which is what `⋆` did: it looked like a
   * stray speck and a `✔` column beside it carried the real weight anyway.
   */
  reasoning: '∴',
  /** Disclosure markers for a folded process group. */
  folded: '▸',
  unfolded: '▾',
  /**
   * Tree rail. A run's shape is carried by the rail rather than by indentation
   * alone, so a reader can tell where one run ends and the next begins.
   */
  rail: '│',
  railBranch: '├',
  railEnd: '└',
  /** The reader's own prompt. */
  prompt: '›',
  bullet: '•',
  cursor: '❯',
} as const

/** Braille activity spinner (OMP unicode activity frames). */
export const SPINNER = ['⠋', '⠙', '⠹', '⠸', '⠼', '⠴', '⠦', '⠧', '⠇', '⠏'] as const

/** Semantic colors the view addresses. */
export type ThemeColor =
  | 'accent'
  | 'border'
  | 'borderAccent'
  | 'borderMuted'
  | 'success'
  | 'error'
  | 'warning'
  | 'muted'
  | 'dim'
  | 'text'
  | 'userMessageText'
  | 'userMessageBg'
  | 'toolPendingBg'
  | 'toolSuccessBg'
  | 'toolAltBg'
  | 'toolErrorBg'
  | 'asideBg'
  | 'toolTitle'
  | 'toolLabel'
  | 'toolOutput'
  | 'toolDiffAdded'
  | 'toolDiffRemoved'
  | 'toolDiffContext'
  | 'mdHeading'
  | 'mdLink'
  | 'mdLinkUrl'
  | 'mdCode'
  | 'mdCodeBlock'
  | 'mdCodeBlockBorder'
  | 'mdKeyword'
  | 'syntaxString'
  | 'syntaxNumber'
  | 'syntaxFunction'
  | 'syntaxType'
  | 'syntaxComment'
  | 'syntaxPunctuation'
  | 'mdQuote'
  | 'mdQuoteBorder'
  | 'mdHr'
  | 'mdListBullet'
  | 'shellMode'
  | 'thinkingLabel'
  | 'thinkingText'
  | 'customMessageLabel'

/** Resolved palette entry: hex, empty (default fg/bg), or a 256-color index. */
type Swatch = string | number

/**
 * Adapted from Catppuccin Mocha/Latte (MIT; see the package LICENSE) with
 * three deliberate visual layers: full terminal ink for conversation prose,
 * calm ocean-teal verbs + receded muted subjects for tool rows, and muted
 * amethyst + italic slate for thinking traces.
 */
const DARK_PALETTE: Record<ThemeColor, Swatch> = {
  accent: '#6cb6ff', border: '#454e70', borderAccent: '#4d6bfe', borderMuted: '#45475a',
  success: '#a6e3a1', error: '#f38ba8', warning: '#f9e2af',
  muted: '#9ba5bf', dim: '#7f87a0', text: '',
  userMessageText: '#dce4fa', userMessageBg: '#20283f',
  toolPendingBg: '#313244', toolSuccessBg: '#293b35', toolAltBg: '#272938', toolErrorBg: '#462d39', asideBg: '#2b243b',
  toolTitle: '#cdd6f4', toolLabel: '#6ec8d8', toolOutput: '#9ba5bf',
  toolDiffAdded: '#a6e3a1', toolDiffRemoved: '#f38ba8', toolDiffContext: '#9ba5bf',
  mdHeading: '#8cc5ff', mdLink: '#6cb6ff', mdLinkUrl: '#7f87a0', mdCode: '#d0a8ff',
  mdCodeBlock: '#cdd6f4', mdCodeBlockBorder: '#585b70', mdKeyword: '#cba6f7',
  syntaxString: '#a6e3a1', syntaxNumber: '#fab387', syntaxFunction: '#89dceb', syntaxType: '#f9e2af',
  syntaxComment: '#969cb5', syntaxPunctuation: '#9ba5bf',
  mdQuote: '#9ba5bf', mdQuoteBorder: '#585b70', mdHr: '#45475a', mdListBullet: '#7898c8',
  shellMode: '#a6e3a1', thinkingLabel: '#b09ed8', thinkingText: '#969cb5', customMessageLabel: '#cba6f7',
}

/** Latte neutrals with darker semantic inks for small terminal text. */
const LIGHT_PALETTE: Record<ThemeColor, Swatch> = {
  accent: '#1c5cd1', border: '#a0adca', borderAccent: '#4d6bfe', borderMuted: '#9ca0b0',
  success: '#386b35', error: '#b52e4d', warning: '#805d16',
  muted: '#585c74', dim: '#6c7087', text: '',
  userMessageText: '#4c4f69', userMessageBg: '#e6ecfb',
  toolPendingBg: '#e6e9ef', toolSuccessBg: '#e0eadf', toolAltBg: '#eff1f5', toolErrorBg: '#f2e2e7', asideBg: '#efe9f7',
  toolTitle: '#4c4f69', toolLabel: '#186778', toolOutput: '#585c74',
  toolDiffAdded: '#386b35', toolDiffRemoved: '#b52e4d', toolDiffContext: '#585c74',
  mdHeading: '#1d4fa8', mdLink: '#1c5cd1', mdLinkUrl: '#6c7087', mdCode: '#7638b0',
  mdCodeBlock: '#4c4f69', mdCodeBlockBorder: '#9ca0b0', mdKeyword: '#7638b0',
  syntaxString: '#386b35', syntaxNumber: '#975020', syntaxFunction: '#216778', syntaxType: '#805d16',
  syntaxComment: '#656980', syntaxPunctuation: '#585c74',
  mdQuote: '#585c74', mdQuoteBorder: '#9ca0b0', mdHr: '#9ca0b0', mdListBullet: '#4e6ea0',
  shellMode: '#386b35', thinkingLabel: '#6b52a3', thinkingText: '#656980', customMessageLabel: '#7638b0',
}

const PALETTES: Record<ThemeName, Record<ThemeColor, Swatch>> = {
  dark: DARK_PALETTE,
  light: LIGHT_PALETTE,
  // `system` starts from the neutral palette and is rebuilt from the reported
  // terminal colors when a launch can probe them.
  system: DARK_PALETTE,
}

/**
 * 16-color foreground fallbacks when the terminal is not truecolor. Entries
 * named `*Bg` describe a background, so they hold the foreground code whose
 * shift in {@link ANSI16_BG} yields the intended background SGR.
 */
const DARK_ANSI16: Record<ThemeColor, string> = {
  syntaxComment: '37', syntaxPunctuation: '37',
  syntaxString: '32',
  syntaxNumber: '35',
  syntaxFunction: '33',
  syntaxType: '36',
  accent: '94',
  border: '36',
  borderAccent: '36',
  borderMuted: '90',
  success: '32',
  error: '31',
  warning: '33',
  muted: '37',
  dim: '90',
  text: '39',
  userMessageText: '37',
  userMessageBg: '30',
  // Neutral fills avoid same-index collisions with error and diff ink.
  toolPendingBg: '30',
  toolSuccessBg: '30',
  toolAltBg: '30',
  toolErrorBg: '30',
  asideBg: '30',
  toolTitle: '37',
  toolLabel: '36',
  toolOutput: '37',
  toolDiffAdded: '32',
  toolDiffRemoved: '31',
  toolDiffContext: '90',
  mdHeading: '94',
  mdLink: '94',
  mdLinkUrl: '90',
  mdCode: '90',
  mdCodeBlock: '37',
  mdCodeBlockBorder: '90',
  mdKeyword: '36',
  mdQuote: '37',
  mdQuoteBorder: '90',
  mdHr: '90',
  mdListBullet: '90',
  shellMode: '92',
  thinkingLabel: '35',
  thinkingText: '37',
  customMessageLabel: '35',
}

const LIGHT_ANSI16: Record<ThemeColor, string> = {
  syntaxComment: '30', syntaxPunctuation: '30',
  syntaxString: '31',
  syntaxNumber: '30',
  syntaxFunction: '30',
  syntaxType: '34',
  accent: '34',
  border: '34',
  borderAccent: '34',
  borderMuted: '90',
  success: '30',
  error: '31',
  warning: '30',
  muted: '30',
  dim: '90',
  text: '39',
  userMessageText: '30',
  userMessageBg: '37',
  // This table holds *foreground* codes; `toBackgrounds` adds the 10 that turns
  // them into fills, so `37` here is the white `\x1b[47m` card a light terminal
  // needs under its dark ink.
  toolPendingBg: '37',
  toolSuccessBg: '37',
  toolAltBg: '37',
  toolErrorBg: '37',
  asideBg: '37',
  toolTitle: '30',
  toolLabel: '36',
  toolOutput: '30',
  toolDiffAdded: '30',
  toolDiffRemoved: '31',
  toolDiffContext: '90',
  mdHeading: '34',
  mdLink: '34',
  mdLinkUrl: '90',
  mdCode: '30',
  mdCodeBlock: '30',
  mdCodeBlockBorder: '90',
  mdKeyword: '34',
  mdQuote: '30',
  mdQuoteBorder: '90',
  mdHr: '90',
  mdListBullet: '90',
  shellMode: '32',
  thinkingLabel: '35',
  thinkingText: '90',
  customMessageLabel: '35',
}









const ANSI16: Record<ThemeName, Record<ThemeColor, string>> = {
  dark: DARK_ANSI16,
  light: LIGHT_ANSI16,
  system: DARK_ANSI16,
}

/** Distance from a foreground SGR code to its background twin: 31 → 41, 39 → 49. */
const BG_CODE_OFFSET = 10

/**
 * Build the background twin of a 16-color foreground table. Every result is a
 * background SGR code, which keeps `bgCode` from ever emitting a foreground
 * code even when a palette paints a foreground swatch as a background.
 */
function toBackgrounds(foreground: Record<ThemeColor, string>): Record<ThemeColor, string> {
  const result = {} as Record<ThemeColor, string>
  for (const color of Object.keys(foreground) as ThemeColor[]) {
    const code = Number.parseInt(foreground[color], 10)
    result[color] = Number.isFinite(code) ? String(code + BG_CODE_OFFSET) : foreground[color]
  }
  return result
}

/**
 * Backgrounds for the three tool states, chosen so they stay distinct.
 *
 * This is the group form of the problem {@link nearestXterm256} solves for one
 * colour: the states differ mostly in hue and only slightly in lightness, so
 * quantising each swatch on its own collapses them. The assignment below picks a
 * distinct entry per state and then orders the three by lightness, so pending,
 * success, and error remain recognizable even on a terminal that offers only
 * eight backgrounds.
 *
 * A 16-colour terminal simply has fewer backgrounds than the states that need
 * one. Rather than paint three states the same black, the ones it cannot tint
 * fall back to `toolSuccessBg` and the error state — the only one a reader must
 * act on — is given the red it already has in `ansiBg` when the palette has a
 * usable red background.
 */
function resolveToolFills(
  name: ThemeName,
  depth: ColorDepth,
  terminal: TerminalColors | undefined,
): Partial<Record<ThemeColor, string>> | undefined {
  const palette = name === 'system' ? systemPalette(terminal) : PALETTES[name]
  const reported = depth === 'ansi16' && terminal?.palette !== undefined && terminal.palette.length === 16
    ? terminal.palette
    : undefined
  const states: readonly ThemeColor[] = ['toolPendingBg', 'toolSuccessBg', 'toolErrorBg']
  const swatches = states.map(state => {
    const swatch = palette[state]
    if (typeof swatch !== 'string' || swatch === '') return undefined
    const [r, g, b] = hexToRgb(swatch)
    return { r, g, b }
  })
  const filled = swatches.every((swatch): swatch is Rgb => swatch !== undefined)
  if (!filled) return undefined

  if (depth === 'ansi256') {
    // The neutral ramp is where the three near-black surfaces actually live; the
    // colour cube would round them all to the same corner.
    const indices = swatches.map(swatch => nearestXterm256Grey(swatch))
    return assignDistinct(states, indices, index => `\x1b[48;5;${index}m`)
  }

  if (reported !== undefined) {
    // Sixteen colours are not enough for three surfaces, so each state claims a
    // *different* entry from the ones its own hue actually reaches, rather than
    // nudging a number that has no meaning in this palette.
    return pickDistinctPaletteEntries(name, states, swatches, reported, index => ansiIndexSgr(index, true))
  }
  // The terminal never answered our colour query, so the standard xterm ANSI
  // meanings are assumed: three different backgrounds that carry text. Guessing
  // per swatch here is exactly what collapsed the three states into one. Red is
  // deliberately not one of them — a red fill would share its palette slot with
  // the red `error` and `toolDiffRemoved` ink drawn on top of it.
  // A light card is white paper under dark ink, and the eight backgrounds an
  // ANSI-16 terminal offers contain exactly one that carries it. Pending and
  // success therefore share it, and the failing card — the state a reader has to
  // act on — is the one that gets a fill of its own.
  return name === 'light'
    ? { toolPendingBg: '\x1b[47m', toolSuccessBg: '\x1b[47m', toolErrorBg: '\x1b[45m' }
    : { toolPendingBg: '\x1b[44m', toolSuccessBg: '\x1b[40m', toolErrorBg: '\x1b[45m' }
}

/**
 * Give each state the nearest palette entry no other state has taken.
 *
 * A 16-colour terminal cannot express a subtle tint, so the question stops being
 * "which entry is nearest" and becomes "which entry can this state have". Each
 * state is served in turn, by increasing distance, and only entries whose
 * luminance is low enough to hold card text are considered — a bright palette
 * entry would turn a tool card into a block of white.
 */
function pickDistinctPaletteEntries(
  name: ThemeName,
  states: readonly ThemeColor[],
  swatches: readonly Rgb[],
  palette: readonly Rgb[],
  encode: (index: number) => string,
): Partial<Record<ThemeColor, string>> | undefined {
  // A palette slot already used as ink on a card is not available as a fill: a
  // red background under red diff lines erases them. The check runs against the
  // same fallback table the foreground codes come from, so the two can never
  // disagree about which slot a colour occupies.
  const takenByInk = new Set(CARD_INK_COLORS
    .flatMap(color => {
      const code = Number.parseInt(ANSI16[name][color], 10)
      if (code >= 30 && code <= 37) return [code - 30]
      if (code >= 90 && code <= 97) return [code - 90 + 8]
      return []
    }))
  const ceiling = SURFACE_MAX_LUMINANCE[name]
  // A light card's ink is a black that owns slot 0, so its fills come from the
  // bright end instead; the test is "far enough from the ink", not "dark".
  const eligible = (entry: Rgb | undefined, index: number): boolean => entry !== undefined
    && !takenByInk.has(index)
    && (name === 'light' ? relativeLuminance(entry) >= ceiling : relativeLuminance(entry) < ceiling)
  if (palette.filter(eligible).length < states.length) return undefined
  const ranked = palette
    .flatMap((entry, index) => entry === undefined ? [] : [{ index, entry: entry as Rgb }])
    .filter(({ entry, index }) => eligible(entry, index))
    .map(({ index, entry }) => ({ index, lab: toOklab(entry) }))
  if (ranked.length < states.length) return undefined
  const used = new Set<number>()
  const result: Partial<Record<ThemeColor, string>> = {}
  for (let at = 0; at < states.length; at += 1) {
    const target = toOklab(swatches[at]!)
    let best: { index: number; distance: number } | undefined
    for (const candidate of ranked) {
      if (used.has(candidate.index)) continue
      const distance = labDistance(target, candidate.lab)
      if (best === undefined || distance < best.distance) best = { index: candidate.index, distance }
    }
    if (best === undefined) return undefined
    used.add(best.index)
    result[states[at]!] = encode(best.index)
  }
  return result
}

/** Ink drawn on a tool card, by theme token and ANSI-16 fallback code. */
const CARD_INK_COLORS: readonly ThemeColor[] = [
  'toolTitle', 'toolOutput', 'toolDiffAdded', 'toolDiffRemoved', 'toolDiffContext',
  'mdKeyword', 'syntaxString', 'syntaxNumber', 'syntaxFunction', 'syntaxType', 'syntaxComment', 'syntaxPunctuation',
  'mdCodeBlock', 'mdLink', 'mdHeading', 'mdQuote', 'dim', 'muted', 'accent',
  'success', 'error', 'warning', 'thinkingText', 'mdListBullet', 'mdHr',
  'mdQuoteBorder', 'mdCodeBlockBorder', 'mdCode', 'mdLinkUrl',
]

/**
 * How light a card fill may be, per palette.
 *
 * The constraint is not "dark" — it is "far from the ink". A dark theme draws
 * light text on a dark fill and a light theme draws dark text on a light fill, so
 * each palette states its own ceiling instead of sharing a dark one that would
 * make every card on a light terminal a black block.
 */
const SURFACE_MAX_LUMINANCE: Readonly<Record<ThemeName, number>> = {
  dark: 0.5, system: 0.5,
  // A light card's fill comes from the bright end; the ceiling is its floor.
  light: 0.98,
}

/**
 * Give every state its own encoding, nudging the ones that collided.
 *
 * `preferred` is the honest per-state choice; when two states land on it, the
 * one further from the light end is pushed to a neighbouring entry. A terminal
 * whose palette has no room left keeps the collision rather than inventing a
 * colour it cannot draw, which is why this returns `undefined` in that case.
 */
function assignDistinct(
  states: readonly ThemeColor[],
  preferred: readonly number[],
  encode: (index: number) => string,
): Partial<Record<ThemeColor, string>> | undefined {
  const used = new Set<number>()
  const result: Partial<Record<ThemeColor, string>> = {}
  for (let at = 0; at < states.length; at += 1) {
    const state = states[at]!
    const target = preferred[at]!
    let index = target
    for (let step = 1; (used.has(index) || index < 232 || index > 255) && step <= 46; step += 1) {
      const distance = Math.ceil(step / 2)
      index = target + (step % 2 === 1 ? -distance : distance)
    }
    if (used.has(index) || index < 232 || index > 255) return undefined
    used.add(index)
    result[state] = encode(index)
  }
  return result
}

/** 16-color background fallbacks when the terminal is not truecolor. */
const ANSI16_BG: Record<ThemeName, Record<ThemeColor, string>> = {
  dark: toBackgrounds(DARK_ANSI16),
  light: toBackgrounds(LIGHT_ANSI16),
  system: toBackgrounds(DARK_ANSI16),
}

const FG_RESET = '\x1b[39m'
const BG_RESET = '\x1b[49m'
const BOLD_RESET = '\x1b[22m'
const ITALIC_RESET = '\x1b[23m'
const UNDERLINE_RESET = '\x1b[24m'
const STRIKE_RESET = '\x1b[29m'
const INVERSE_RESET = '\x1b[27m'

/**
 * Shipped palettes: one dark, one light, and the one that follows the terminal.
 *
 * A theme is a contract the whole TUI is read through — every card, diff, and
 * syntax token has to stay legible on it — so the set stays small enough to hold
 * to that standard. `system` is not a third design: it derives its surfaces from
 * the colours the terminal reports and then follows the same rules.
 */
export const THEME_NAMES = ['dark', 'light', 'system'] as const

/** One shipped palette name. */
export type ThemeName = (typeof THEME_NAMES)[number]

/** True when `value` is a shipped palette name. */
export function isThemeName(value: string): value is ThemeName {
  return (THEME_NAMES as readonly string[]).includes(value)
}

/** Normalize a config/CLI token to a palette name (`dark` when unknown). */
export function parseThemeName(value: string | undefined): ThemeName {
  return value !== undefined && isThemeName(value) ? value : 'dark'
}

/** Paint helpers the view uses; identity functions when colors are off. */
export interface Theme {
  /** Immutable language snapshot shared by renderers and their row-cache identity. */
  readonly language: UiLanguage
  text(source: string, values?: Readonly<Record<string, string | number>>): string
  /** Active palette name. */
  readonly name: ThemeName
  /** Whether SGR is emitted. */
  readonly colors: boolean
  /** Known OSC 8 support permits compact labels without losing the target. */
  readonly compactLinks: boolean
  /** Whether hex colors become 24-bit SGR. */
  readonly trueColor: boolean
  /** How swatches are encoded; meaningful only when {@link Theme.colors} is true. */
  readonly depth: ColorDepth
  /** Cache fingerprint covering the palette, SGR flag, depth, and reported terminal colors. */
  readonly key: string
  fg(color: ThemeColor, text: string): string
  bg(color: ThemeColor, text: string): string
  getFgAnsi(color: ThemeColor): string
  getBgAnsi(color: ThemeColor): string
  bold(text: string): string
  italic(text: string): string
  underline(text: string): string
  strikethrough(text: string): string
  dim(text: string): string
  /** Inverse video that leaves surrounding foreground intact (`27` not `0`). */
  inverse(text: string): string
}

/** Paint a fixed surface, restoring its paired ink and fill after nested resets. */
export function paintSurface(theme: Theme, background: ThemeColor, foreground: ThemeColor, text: string): string {
  if (!theme.colors) return text
  const fg = theme.getFgAnsi(foreground)
  const bg = theme.getBgAnsi(background)
  const restored = text.replace(/\x1b\[([0-9;]*)m/gu, (escape: string, params: string) => {
    const codes = params.split(';').map(Number)
    let resetFg = false, resetBg = false
    for (let at = 0; at < codes.length; at += 1) {
      const code = codes[at]!
      if (code === 0) { resetFg = true; resetBg = true }
      else if (code === 39) resetFg = true
      else if (code === 49) resetBg = true
      else if ((code >= 30 && code <= 37) || (code >= 90 && code <= 97)) resetFg = false
      else if ((code >= 40 && code <= 47) || (code >= 100 && code <= 107)) resetBg = false
      else if (code === 38 || code === 48) {
        if (code === 38) resetFg = false
        else resetBg = false
        // Color channels and palette indices are data, including zero.
        if (codes[at + 1] === 2) at += 4
        else if (codes[at + 1] === 5) at += 2
      }
    }
    return escape + (resetFg ? fg : '') + (resetBg ? bg : '')
  })
  return bg + fg + restored + FG_RESET + BG_RESET
}

function hexToRgb(hex: string): [number, number, number] {
  const body = hex.startsWith('#') ? hex.slice(1) : hex
  return [
    Number.parseInt(body.slice(0, 2), 16),
    Number.parseInt(body.slice(2, 4), 16),
    Number.parseInt(body.slice(4, 6), 16),
  ]
}

/**
 * How many colors the terminal can show, which decides how a swatch is
 * encoded. It is independent of what the terminal reports about its palette:
 * a report changes the target values, never the encoding.
 */
export type ColorDepth = 'ansi16' | 'ansi256' | 'truecolor'

/**
 * SGR for one swatch at a color depth; `fallback` is a code from
 * {@link ANSI16} or {@link ANSI16_BG}. `layer` is 38 for ink and 48 for fill.
 */
function swatchCode(swatch: Swatch, depth: ColorDepth, fallback: string, layer: 38 | 48): string {
  if (swatch === '') return layer === 38 ? '\x1b[39m' : '\x1b[49m'
  if (typeof swatch === 'number') return `\x1b[${layer};5;${swatch}m`
  if (depth === 'ansi16') return `\x1b[${fallback}m`
  const [r, g, b] = hexToRgb(swatch)
  if (depth === 'ansi256') return `\x1b[${layer};5;${nearestXterm256({ r, g, b })}m`
  return `\x1b[${layer};2;${r};${g};${b}m`
}

/** Mix two colors in linear light; `weight` is the share of `to`. */
function mixRgb(from: Rgb, to: Rgb, weight: number): Rgb {
  const linear = (value: number): number => {
    const channelValue = value / 255
    return channelValue <= 0.04045 ? channelValue / 12.92 : ((channelValue + 0.055) / 1.055) ** 2.4
  }
  const encode = (value: number): number => {
    const clamped = Math.max(0, Math.min(1, value))
    return Math.round(255 * (clamped <= 0.003_130_8 ? clamped * 12.92 : 1.055 * clamped ** (1 / 2.4) - 0.055))
  }
  const mix = (left: number, right: number): number => linear(left) * (1 - weight) + linear(right) * weight
  return { r: encode(mix(from.r, to.r)), g: encode(mix(from.g, to.g)), b: encode(mix(from.b, to.b)) }
}

function toHex(color: Rgb): string {
  const part = (value: number): string => Math.round(value).toString(16).padStart(2, '0')
  return `#${part(color.r)}${part(color.g)}${part(color.b)}`
}

/** The fixed red a `system` error surface mixes toward when the palette has none. */
const SYSTEM_ERROR_RED: Rgb = { r: 0xff, g: 0x5f, b: 0x5f }
/** The fixed green a `system` success surface mixes toward when the palette has none. */
const SYSTEM_SUCCESS_GREEN: Rgb = { r: 0x4a, g: 0xc8, b: 0x7a }
/** The fixed blue a `system` notice surface mixes toward when the palette has none. */
const SYSTEM_NOTICE_BLUE: Rgb = { r: 0x6f, g: 0xa8, b: 0xff }
/** The fixed purple a `system` aside surface mixes toward when the palette has none. */
const SYSTEM_ASIDE_PURPLE: Rgb = { r: 0xb4, g: 0x82, b: 0xf0 }

/**
 * How far a card may move from the terminal background toward a state hue.
 *
 * A card is a step off the reader's own background, not a swatch of the terminal
 * palette. Scaling a tint to the target luminance directly keeps the hue but not
 * the calm: a saturated green has to be dimmed so far to reach 4.4% that the
 * scaled channels clip, and a light terminal turns it neon. Interpolating from the
 * background toward the hue instead bounds how much of the hue a card can ever
 * contain, so the fill stays a surface whatever the terminal reports.
 */
const SYSTEM_CARD_TINT = 0.34

/**
 * The background-to-hue step that lands closest to a target relative luminance.
 *
 * A fixed weight cannot hold a card at one lightness — the same weight applied to
 * a bright terminal green and to a dim one lands almost three stops apart — so the
 * weight is solved for instead, by bisection. Hue still comes from the terminal,
 * which is what makes the fill say "success"; how *much* of it a card spends is
 * the theme's decision, and the tint cap is what keeps the result a surface.
 */
function tintAtLuminance(background: Rgb, tint: Rgb, target: number): Rgb {
  const at = (weight: number): Rgb => mixRgb(background, tint, weight)
  const luminanceAt = (weight: number): number => relativeLuminance(at(weight))
  // Interpolating between two luminance endpoints is monotonic only while one
  // side sits below the target; a background already brighter than the target
  // reverses which direction helps, so solve outward from the background.
  const towardsBrighter = relativeLuminance(background) < target
  let low = 0
  let high = SYSTEM_CARD_TINT
  if (towardsBrighter ? luminanceAt(high) < target : luminanceAt(high) > target) {
    // The capped step already overshoots or undershoots the target: the cap is
    // the answer, and the card keeps the calm it was given.
    return at(high)
  }
  for (let step = 0; step < 40; step += 1) {
    const middle = (low + high) / 2
    if (towardsBrighter ? luminanceAt(middle) < target : luminanceAt(middle) > target) low = middle
    else high = middle
  }
  return at((low + high) / 2)
}

/**
 * The background lifted toward white until it reaches a target luminance.
 *
 * Neutral surfaces need a lightness step, not a hue: interpolating toward the
 * foreground flattens whatever faint tint the terminal's background carries, so
 * the step is taken toward white and the background's own channel ratios survive.
 */
function liftedToLuminance(background: Rgb, target: number): Rgb {
  // On paper the background is already brighter than a card wants to be, so the
  // step goes toward black instead; either way it keeps the background's ratios.
  const pole: Rgb = relativeLuminance(background) < target ? { r: 255, g: 255, b: 255 } : { r: 0, g: 0, b: 0 }
  const towardsBrighter = pole.r === 255
  const at = (weight: number): Rgb => mixRgb(background, pole, weight)
  const luminanceAt = (weight: number): number => relativeLuminance(at(weight))
  let low = 0
  let high = 1
  for (let step = 0; step < 40; step += 1) {
    const middle = (low + high) / 2
    if (towardsBrighter ? luminanceAt(middle) < target : luminanceAt(middle) > target) low = middle
    else high = middle
  }
  return at((low + high) / 2)
}

/**
 * The contrast a swatch keeps against the surfaces it is drawn on.
 *
 * Taken against the *weakest* card rather than against the page, because a
 * secondary ink is spent on card fills — a hint on a successful card is the case
 * that has to stay readable, not the same hint on bare background.
 */
function worstContrast(ink: Rgb, cards: readonly Rgb[]): number {
  return Math.min(...cards.map(card => contrastRatio(ink, card)))
}

/**
 * A secondary ink held at the contrast the shipped palette achieved.
 *
 * A fixed mix weight made the result depend on which side was bright: on a dark
 * background the step lightened the ink and stayed safe, but against paper it
 * moved it toward the page, so a light terminal's `dim` ended at 1.75:1 — nearly
 * invisible. The weight is solved from the contrast actually achieved instead, so
 * the live cards keep the hierarchy the palette was drawn with: this ink is as
 * far from the text as the shipped one was from its own cards, no further.
 */
function quietInk(
  foreground: Rgb,
  background: Rgb,
  cards: readonly Rgb[],
  target: number,
): Rgb {
  const at = (weight: number): Rgb => mixRgb(foreground, background, weight)
  /**
   * Which way the weight moves contrast is the host's answer, not a constant.
   *
   * Toward a dark background the ink lightens as it is mixed, so weight raises
   * contrast; toward paper it fades toward the page, so weight lowers it. Solving
   * one direction silently returned the palette's cap on every light host, which
   * is how `dim` came to sit at 1.75:1 while looking correct in the code.
   */
  const towardsBrighter = relativeLuminance(background) < relativeLuminance(foreground)
  let low = 0
  let high = 1
  // A background that is itself close to the cards cannot reach the target at any
  // weight; full foreground is the readable answer and the palette's floor.
  if (worstContrast(at(0), cards) <= target) return at(0)
  for (let step = 0; step < 40; step += 1) {
    const middle = (low + high) / 2
    const contrast = worstContrast(at(middle), cards)
    if (towardsBrighter ? contrast > target : contrast >= target) low = middle
    else high = middle
  }
  return at((low + high) / 2)
}

/**
 * Rebuild the surface and ink swatches from what the terminal reported, so the
 * cards sit on the user's own background instead of a guessed one. The two
 * successful-call surfaces are separated by design: alternation only reads if
 * the pair is perceptibly different.
 */
function systemPalette(terminal: TerminalColors | undefined): Record<ThemeColor, Swatch> {
  const background = terminal?.background
  const light = terminal?.scheme === 'light'
  const base = light ? LIGHT_PALETTE : DARK_PALETTE
  if (background === undefined) return base
  const foreground = terminal?.foreground ?? (light ? { r: 0x24, g: 0x24, b: 0x24 } : { r: 0xe0, g: 0xe0, b: 0xe0 })
  const accent = terminal?.palette?.[4] ?? SYSTEM_NOTICE_BLUE
  const error = terminal?.palette?.[1] ?? SYSTEM_ERROR_RED
  const successInk = terminal?.palette?.[2] ?? SYSTEM_SUCCESS_GREEN
  const asideInk = terminal?.palette?.[5] ?? SYSTEM_ASIDE_PURPLE
  /**
   * A state fill carries its own hue, the way the shipped palettes do.
   *
   * Mixing toward the terminal's *foreground* produced three greys: the states
   * were separated only by lightness, which on a dark background is the one axis
   * a reader cannot see. Mixing toward the state colour keeps the card on the
   * user's own background and gives it the meaning at the same time — but the
   * *amount* of that colour is fixed by the target luminance, not by a weight.
   * A weight made the fill follow the terminal's swatch, and a bright terminal
   * green turned every successful card into a pale one.
   */
  const stateCard = (tint: Rgb, target: number): string => toHex(tintAtLuminance(background, tint, target))
  /** Relative luminance of a shipped swatch, keeping the light palette's own paper tone. */
  const swatchLuminance = (color: ThemeColor): number => {
    const [r, g, b] = hexToRgb(base[color] as string)
    return relativeLuminance({ r, g, b })
  }
  // A light terminal wants the same three states as tinted paper, so its cards
  // are held at the light palette's own lightness rather than inverted.
  const target = (state: 'pending' | 'success' | 'error'): number =>
    swatchLuminance(`tool${state[0]!.toUpperCase()}${state.slice(1)}Bg` as ThemeColor)
  // Pending is neutral, so it keeps the background's own hue and is only lifted in
  // lightness: it must stay quieter than a settled card, and it must still read as
  // belonging to this terminal rather than as a generic grey. Lifting the
  // background keeps whatever faint tint it has; mixing toward the foreground
  // instead traded that tint for the foreground's flat grey.
  const pending = toHex(liftedToLuminance(background, target('pending')))
  const successRgb = tintAtLuminance(background, successInk, target('success'))
  const success = toHex(successRgb)
  // Supplementary neutral surfaces retain the terminal's own hue.
  const alt = toHex(liftedToLuminance(background, swatchLuminance('toolAltBg')))
  const errorCard = stateCard(error, target('error'))
  const asideCard = stateCard(asideInk, swatchLuminance('asideBg'))
  const cardFills: readonly Rgb[] = [pending, success, alt, errorCard, asideCard].map(hexToRgb).map(([r, g, b]) => ({ r, g, b }))
  /**
   * The contrast the shipped `dim` reached against the shipped cards.
   *
   * That is the hierarchy to reproduce: the live cards are derived here, so a
   * fixed weight cannot know how far it may weaken the ink before it disappears.
   * `dim` is the only secondary ink that needs solving — it sits closest to the
   * surface, so it is the first to become unreadable there.
   */
  const shippedDimContrast = (): number => {
    const [r, g, b] = hexToRgb(base.dim as string)
    const shippedCards: readonly Rgb[] = (['toolPendingBg', 'toolSuccessBg', 'toolAltBg', 'toolErrorBg', 'asideBg'] as const)
      .map(color => {
        const [cr, cg, cb] = hexToRgb(base[color] as string)
        return { r: cr, g: cg, b: cb }
      })
    return worstContrast({ r, g, b }, shippedCards)
  }
  return {
    ...base,
    text: toHex(foreground),
    /**
     * `muted` is not derived. Both shipped palettes set it to the same swatch as
     * `toolOutput`, and that swatch already clears its cards on either host;
     * deriving it separately only produced a second, near-identical grey that
     * sometimes landed on the wrong side of the ink it was meant to match.
     */
    muted: base.muted,
    dim: toHex(quietInk(foreground, background, cardFills, shippedDimContrast())),
    userMessageBg: toHex(mixRgb(background, accent, 0.14)),
    toolPendingBg: pending,
    toolSuccessBg: success,
    toolAltBg: alt,
    toolErrorBg: errorCard,
    asideBg: asideCard,
  }
}

/** 16-color SGR for one ANSI palette index, as ink or as a fill. */
function ansiIndexSgr(index: number, asBackground: boolean): string {
  const base = asBackground ? 4 : 3
  if (index < 8) return `\x1b[${base}${index}m`
  const bright = asBackground ? 10 : 9
  return `\x1b[${bright}${index - 8}m`
}

/**
 * True when the environment asks for no color at all: a non-empty `NO_COLOR`
 * (https://no-color.org) or `FORCE_COLOR=0`. An empty `NO_COLOR` counts as
 * unset, so callers can safely branch on this alone.
 */
export function colorDisabledByEnv(env: NodeJS.ProcessEnv = process.env): boolean {
  return (env.NO_COLOR !== undefined && env.NO_COLOR !== '') || env.FORCE_COLOR === '0'
}

/**
 * Detect the color depth. `NO_COLOR` (any non-empty value) and `FORCE_COLOR=0`
 * outrank every capability hint and leave 16 colors; `COLORTERM` and Windows
 * Terminal prove 24-bit color. Apple Terminal advertises `xterm-256color` but
 * misdraws 24-bit sequences on the releases still in use, so it gets the
 * 256-color cube. Known 16-color hosts stay at 16, and every other terminal is
 * assumed to be a modern 24-bit one.
 */
export function detectColorDepth(env: NodeJS.ProcessEnv = process.env): ColorDepth {
  if (colorDisabledByEnv(env)) return 'ansi16'
  const term = env.TERM ?? ''
  // GNU Screen strips 24-bit color even when COLORTERM=truecolor leaks in from
  // the outer terminal; tmux does not set STY and supports truecolor.
  if (env.STY || (!env.TMUX && /^screen(?:$|[.-])/iu.test(term))) return 'ansi256'
  const colorterm = (env.COLORTERM ?? '').toLowerCase()
  if (colorterm === 'truecolor' || colorterm === '24bit') return 'truecolor'
  if (env.WT_SESSION) return 'truecolor'
  if (term === 'dumb' || term === '' || term === 'linux') return 'ansi16'
  if (env.TERM_PROGRAM === 'Apple_Terminal') {
    const build = Number.parseInt((env.TERM_PROGRAM_VERSION ?? '').split('.')[0] ?? '', 10)
    return Number.isInteger(build) && build >= FIRST_TRUECOLOR_APPLE_TERMINAL_BUILD ? 'truecolor' : 'ansi256'
  }
  return 'truecolor'
}

/** Terminal 2.15, macOS 26 Tahoe, is the first Apple Terminal with real 24-bit color. */
const FIRST_TRUECOLOR_APPLE_TERMINAL_BUILD = 464

const THEME_CACHE_MAX = 16
const themeCache = new Map<string, Theme>()

/**
 * Build a theme.
 * @param colors - emit SGR when true.
 * @param depth - color depth, or a boolean for 24-bit versus 16 colors; ignored when colors is false.
 * @param name - shipped palette (`dark` default).
 * @param terminal - what the terminal reported about itself, when a probe answered.
 */
export function createTheme(
  colors: boolean,
  depth: ColorDepth | boolean = detectColorDepth(),
  name: ThemeName = 'dark',
  terminal?: TerminalColors,
  language: UiLanguage = 'en',
  compactLinks = false,
): Theme {
  const resolvedDepth: ColorDepth = depth === true ? 'truecolor' : depth === false ? 'ansi16' : depth
  const key = [name, colors ? 1 : 0, resolvedDepth, terminalColorsKey(terminal), language, compactLinks && colors ? 1 : 0].join('|')
  const cached = themeCache.get(key)
  if (cached !== undefined) {
    themeCache.delete(key)
    themeCache.set(key, cached)
    return cached
  }
  const tc = colors && resolvedDepth === 'truecolor'
  const palette = name === 'system' ? systemPalette(terminal) : PALETTES[name]
  const ansi = ANSI16[name]
  const ansiBg = ANSI16_BG[name]
  // The reported sixteen colors decide the encoding only on a 16-color
  // terminal; 256- and 24-bit terminals encode the exact swatch themselves.
  const reported = resolvedDepth === 'ansi16' && terminal?.palette !== undefined && terminal.palette.length === 16 ? terminal.palette : undefined
  /**
   * Without 24-bit color a hex swatch is quantized to the entry the terminal
   * actually has, which is perceptual nearest rather than a fixed code shift.
   */
  const quantized = (swatch: Swatch, asBackground: boolean): string | undefined => {
    if (reported === undefined || typeof swatch !== 'string' || swatch === '') return undefined
    const [r, g, b] = hexToRgb(swatch)
    const index = nearestPaletteIndex({ r, g, b }, reported)
    return index === undefined ? undefined : ansiIndexSgr(index, asBackground)
  }
  const fgAnsiCache = new Map<ThemeColor, string>()
  const bgAnsiCache = new Map<ThemeColor, string>()
  const getFgAnsi = (color: ThemeColor): string => {
    if (!colors) return ''
    let sgr = fgAnsiCache.get(color)
    if (sgr === undefined) {
      sgr = quantized(palette[color], false) ?? swatchCode(palette[color], resolvedDepth, ansi[color], 38)
      fgAnsiCache.set(color, sgr)
    }
    return sgr
  }
  const rawBgAnsi = (color: ThemeColor): string => {
    if (!colors) return ''
    return quantized(palette[color], true) ?? swatchCode(palette[color], resolvedDepth, ansiBg[color], 48)
  }
  /**
   * A tool card must keep telling pending from done from failed on every
   * terminal, so the three fills are resolved together rather than one at a
   * time.
   *
   * A palette with only sixteen backgrounds, or a 256-color cube with six
   * levels per channel, has no entries that differ by the handful of units the
   * truecolor swatches do: nearest-neighbour quantisation sent pending,
   * success, and error to one and the same black. Every icon that says which
   * state a card is in was therefore invisible on any terminal that was not
   * truecolor.
   */
  const toolFills = colors && !tc ? resolveToolFills(name, resolvedDepth, terminal) : undefined
  const fillsFor = (color: ThemeColor): string => toolFills !== undefined && Object.hasOwn(toolFills, color)
    ? toolFills[color as keyof typeof toolFills]!
    : rawBgAnsi(color)
  /**
   * A 16- or 256-color terminal can still collapse the two *alternating* card
   * surfaces onto one entry. The alternating card then gives up its fill instead
   * of pretending to have a second one, which keeps consecutive calls readable.
   */
  const altBg = colors && !tc && fillsFor('toolSuccessBg') === fillsFor('toolAltBg') ? BG_RESET : undefined
  const getBgAnsi = (color: ThemeColor): string => {
    if (!colors) return ''
    let sgr = bgAnsiCache.get(color)
    if (sgr === undefined) {
      sgr = color === 'toolAltBg' && altBg !== undefined ? altBg : fillsFor(color)
      bgAnsiCache.set(color, sgr)
    }
    return sgr
  }
  const paint = (open: string, text: string, close: string): string =>
    colors && open !== '' ? open + text + close : text
  const theme: Theme = {
    language,
    text: (source, values) => uiText(language, source, values),
    name,
    colors,
    compactLinks: colors && compactLinks,
    trueColor: tc,
    depth: resolvedDepth,
    key,
    getFgAnsi,
    getBgAnsi,
    fg: (color, text) => paint(getFgAnsi(color), text, FG_RESET),
    bg: (color, text) => paint(getBgAnsi(color), text, BG_RESET),
    bold: (text) => (colors ? `\x1b[1m${text}${BOLD_RESET}` : text),
    italic: (text) => (colors ? `\x1b[3m${text}${ITALIC_RESET}` : text),
    underline: (text) => (colors ? `\x1b[4m${text}${UNDERLINE_RESET}` : text),
    strikethrough: (text) => (colors ? `\x1b[9m${text}${STRIKE_RESET}` : text),
    dim: (text) => paint(getFgAnsi('dim'), text, FG_RESET),
    inverse: (text) => (colors ? `\x1b[7m${text}${INVERSE_RESET}` : text),
  }
  while (themeCache.size >= THEME_CACHE_MAX) {
    themeCache.delete(themeCache.keys().next().value!)
  }
  themeCache.set(key, theme)
  return theme
}

/** DeepSeek mark adapted from the official SVG for a 20×6 terminal cell. */
export const DEEPSEEK_LOGO = [
  '         ⢀⣀  ⢀⡀     ',
  '⢀⣤⣶⣿⣿⣿⣿⣿⣿⣿⣧⣄⡀⢻⣿⣷⣶⣶⣶⡿',
  '⣿⡟⠛⠛⠛⠿⢿⣿⣿⣿⣿⡿⢿⣷⣾⣿⣿⠉⠉ ',
  '⢻⣿⣄⡀  ⢀⠈⠛⢿⣿⣿⣶⣿⣿⡿⠃   ',
  ' ⠙⠻⢿⣶⣦⣼⣿⣷⣦⣭⣿⠿⣿⣷⠦    ',
  '     ⠉⠉⠉⠉⠉⠁         ',
] as const

const BRAILLE_BITS: ReadonlyArray<readonly [number, number, number]> = [
  [0x01, 0, 0],
  [0x02, 0, 1],
  [0x04, 0, 2],
  [0x08, 1, 0],
  [0x10, 1, 1],
  [0x20, 1, 2],
  [0x40, 0, 3],
  [0x80, 1, 3],
]

/** Cell height/width ratio where the canonical 20×6 Braille whale keeps its intended proportions without upscaling. */
const REFERENCE_CELL_ASPECT = 2.75
const LOGO_MIN_COLS = 12
const LOGO_MAX_COLS = 20
const LOGO_DEFAULT_COLS = 20

let decodedLogoGrid: Uint8Array[] | undefined
const resampledLogoCache = new Map<number, readonly string[]>()

function logoGrid(): readonly Uint8Array[] {
  if (decodedLogoGrid !== undefined) return decodedLogoGrid
  const rows = DEEPSEEK_LOGO.length * 4
  const cols = LOGO_DEFAULT_COLS * 2
  const grid = Array.from({ length: rows }, () => new Uint8Array(cols))
  DEEPSEEK_LOGO.forEach((line, row) => {
    Array.from(line).forEach((ch, col) => {
      const code = ch.codePointAt(0) ?? 0
      if (code < 0x2800 || code > 0x28ff) return
      const mask = code - 0x2800
      for (const [bit, dx, dy] of BRAILLE_BITS) {
        if ((mask & bit) !== 0) grid[row * 4 + dy]![col * 2 + dx] = 1
      }
    })
  })
  decodedLogoGrid = grid
  return grid
}

/**
 * Narrow the 6-row DeepSeek Braille mark horizontally for terminals with shorter
 * character cells so the whale keeps consistent proportions across fonts and line
 * heights, without stretching past the canonical 20-column mark on taller cells.
 * Falls back to {@link DEEPSEEK_LOGO} when unreported.
 */
export function logoForCellAspect(cellAspect?: number): readonly string[] {
  if (cellAspect === undefined || !Number.isFinite(cellAspect) || cellAspect <= 0) return DEEPSEEK_LOGO
  const clamped = Math.max(1.2, Math.min(3.2, cellAspect))
  const targetCols = Math.max(
    LOGO_MIN_COLS,
    Math.min(LOGO_MAX_COLS, Math.round(LOGO_DEFAULT_COLS * (clamped / REFERENCE_CELL_ASPECT))),
  )
  if (targetCols === LOGO_DEFAULT_COLS) return DEEPSEEK_LOGO
  const cached = resampledLogoCache.get(targetCols)
  if (cached !== undefined) return cached
  const grid = logoGrid()
  const srcW = LOGO_DEFAULT_COLS * 2
  const dstW = targetCols * 2
  const lines: string[] = []
  for (let r = 0; r < DEEPSEEK_LOGO.length; r += 1) {
    let row = ''
    for (let c = 0; c < targetCols; c += 1) {
      let mask = 0
      for (const [bit, dx, dy] of BRAILLE_BITS) {
        const x = c * 2 + dx
        const y = r * 4 + dy
        const sx0 = (x / dstW) * srcW
        const sx1 = ((x + 1) / dstW) * srcW
        let hit = 0
        let total = 0
        for (let sx = Math.floor(sx0); sx < Math.ceil(sx1); sx += 1) {
          const overlap = Math.min(sx + 1, sx1) - Math.max(sx, sx0)
          if (overlap > 0 && sx >= 0 && sx < srcW) {
            hit += grid[y]![sx]! * overlap
            total += overlap
          }
        }
        // Keep the top-row silhouette dots intact when narrowing columns.
        const threshold = r === 0 ? 0.30 : 0.45
        if (total > 0 && hit / total >= threshold) mask |= bit
      }
      row += mask === 0 ? ' ' : String.fromCodePoint(0x2800 + mask)
    }
    lines.push(row)
  }
  resampledLogoCache.set(targetCols, lines)
  return lines
}

const GRADIENT_STOPS: ReadonlyArray<readonly [number, number, number]> = [
  [47, 73, 224],
  [77, 107, 254],
  [53, 200, 222],
  [124, 231, 242],
]

const GRADIENT_RAMP_256 = [63, 69, 75, 81, 45, 51, 87]

function gradientEscape(t: number, trueColor: boolean): string {
  if (trueColor) {
    const seg = t * (GRADIENT_STOPS.length - 1)
    const i = Math.min(GRADIENT_STOPS.length - 2, Math.floor(seg))
    const f = seg - i
    const a = GRADIENT_STOPS[i] ?? GRADIENT_STOPS[0]!
    const b = GRADIENT_STOPS[i + 1] ?? a
    const r = Math.round(a[0] + (b[0] - a[0]) * f)
    const g = Math.round(a[1] + (b[1] - a[1]) * f)
    const bl = Math.round(a[2] + (b[2] - a[2]) * f)
    return `\x1b[38;2;${r};${g};${bl}m`
  }
  const idx = Math.min(GRADIENT_RAMP_256.length - 1, Math.max(0, Math.floor(t * (GRADIENT_RAMP_256.length - 1) + 0.5)))
  return `\x1b[38;5;${GRADIENT_RAMP_256[idx]}m`
}

/**
 * Diagonal gradient across the DeepSeek logo.
 * Unstyled when colors are off.
 */
export function gradientLogo(theme: Theme, lines: readonly string[] = DEEPSEEK_LOGO): string[] {
  if (!theme.colors) return [...lines]
  const reset = FG_RESET
  const rows = lines.length
  const cols = Math.max(0, ...lines.map((line) => line.length))
  const span = Math.max(1, cols + rows - 1)
  return lines.map((line, y) => {
    let out = ''
    for (let x = 0; x < line.length; x += 1) {
      const ch = line[x] ?? ' '
      if (ch === ' ') {
        out += ch
        continue
      }
      const t = (x + (rows - 1 - y)) / span
      out += gradientEscape(t, theme.trueColor) + ch + reset
    }
    return out
  })
}
