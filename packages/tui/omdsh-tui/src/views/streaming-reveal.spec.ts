import { describe, expect, it } from 'vitest'
import { oracleClusters } from '../chrome/width.oracle.ts'
import { initialTranscript, type TranscriptState } from './event-views.ts'
import {
  nextRevealStep,
  revealStreamingAssistant,
  revealUnitCount,
  streamingAssistantKey,
  streamingAssistantUnits,
} from './streaming-reveal.ts'

function streaming(reasoning: string, text: string): TranscriptState {
  return {
    ...initialTranscript(),
    status: 'running',
    blocks: [{ kind: 'assistant', turn: 2, step: 3, reasoning, text, streaming: true }],
  }
}

describe('streaming reveal', () => {
  it('counts and slices grapheme clusters without splitting visible characters', () => {
    const state = streaming('想💭', 'e\u0301好')
    expect(revealUnitCount('想💭e\u0301好')).toBe(4)
    expect(streamingAssistantKey(state)).toBe('2:3')
    expect(streamingAssistantUnits(state)).toBe(4)
    expect(revealStreamingAssistant(state, 1).blocks.at(-1)).toMatchObject({ reasoning: '想', text: '' })
    expect(revealStreamingAssistant(state, 3).blocks.at(-1)).toMatchObject({ reasoning: '想💭', text: 'e\u0301' })
  })

  it('slices around checkpoints after a combining mark or emoji extends the last cluster', () => {
    const prefix = '字'.repeat(127)
    for (const text of [prefix + 'e', prefix + 'e\u0301', prefix + '👩', prefix + '👩‍💻', prefix + '👩‍💻' + '🇨🇳🐳'.repeat(70)]) {
      const clusters = oracleClusters(text)
      const state = streaming('想💭', text)
      expect(streamingAssistantUnits(state)).toBe(clusters.length + 2)
      for (const n of [126, 127, 128, 129, 255, 256, 257]) {
        expect(revealStreamingAssistant(state, n + 2).blocks[0]).toMatchObject({
          reasoning: '想💭', text: clusters.slice(0, n).join(''),
        })
      }
    }
  })

  it('catches up in bounded frames and preserves settled state identity', () => {
    expect(nextRevealStep(0)).toBe(3)
    expect(nextRevealStep(80)).toBe(10)
    const settled = initialTranscript()
    expect(revealStreamingAssistant(settled, 1)).toBe(settled)
  })

  it('reuses the projected state identity when revealed count has not advanced', () => {
    const state = streaming('thinking', 'hello world')
    const first = revealStreamingAssistant(state, 10)
    const second = revealStreamingAssistant(state, 10)
    const third = revealStreamingAssistant(state, 11)
    expect(second).toBe(first)
    expect(second.blocks).toBe(first.blocks)
    expect(third).not.toBe(first)
  })
})

describe('streaming reveal cost', () => {
  it('keeps incremental counts equal to a fresh segmentation', () => {
    const full = '中文 emoji 🚀 reasoning '.repeat(40)
    // Climbing lengths exercise the append path, where only the final cluster
    // may differ from the previously counted prefix.
    for (const length of [1, 3, 17, 200, 999, full.length]) {
      const slice = full.slice(0, length)
      expect(revealUnitCount(slice), `length ${length}`).toBe(oracleClusters(slice).length)
    }
  })

  it('counts an appending answer at the cost of the appended text', () => {
    // 121,000 revealed characters with a small delta per tick. Re-counting the
    // whole answer measured 2.9 ms per tick at this size, once per frame. The
    // best of several rounds is compared because a loaded machine only ever
    // makes a round slower, never faster.
    const revealed = '中文 emoji 🚀 reasoning '.repeat(5500)
    const withTail = (extra: number): string => revealed + 'x'.repeat(extra)
    revealUnitCount(withTail(0))

    const rounds: number[] = []
    for (let round = 0; round < 5; round += 1) {
      const started = performance.now()
      for (let tick = 1; tick <= 20; tick += 1) revealUnitCount(withTail(round * 1000 + tick * 30))
      rounds.push((performance.now() - started) / 20)
    }

    expect(Math.min(...rounds)).toBeLessThan(1.5)
    expect(revealUnitCount(withTail(600))).toBe(oracleClusters(withTail(600)).length)
  })
})
