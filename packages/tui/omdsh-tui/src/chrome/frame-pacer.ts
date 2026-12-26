/**
 * Adaptive frame pacing for streaming content updates.
 *
 * Spaces content-driven frames by twice the median cost of the last five
 * renders (clamped to `[minMs, maxMs]`) so heavy transcripts use at most about
 * half a CPU core while interactive events keep full responsiveness.
 * @module @agi-fans/dsh-tui
 */

const MAX_SAMPLES = 5

export class AdaptiveFramePacer {
  readonly #samples: number[] = []

  record(durationMs: number): void {
    if (!Number.isFinite(durationMs) || durationMs < 0) return
    this.#samples.push(durationMs)
    if (this.#samples.length > MAX_SAMPLES) this.#samples.shift()
  }

  medianMs(): number {
    if (this.#samples.length === 0) return 0
    const sorted = [...this.#samples].sort((a, b) => a - b)
    const mid = Math.floor(sorted.length / 2)
    return sorted.length % 2 === 1 ? sorted[mid]! : (sorted[mid - 1]! + sorted[mid]!) / 2
  }

  nextDelayMs(minMs: number, maxMs = 100): number {
    if (minMs <= 0) return 0
    const floor = Math.max(0, minMs)
    const ceil = Math.max(floor, maxMs)
    return Math.round(Math.max(floor, Math.min(ceil, this.medianMs() * 2)))
  }

  reset(): void {
    this.#samples.length = 0
  }
}
