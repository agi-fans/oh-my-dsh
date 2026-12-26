import { describe, expect, it } from 'vitest'
import { AdaptiveFramePacer } from './frame-pacer.ts'

describe('AdaptiveFramePacer', () => {
  it('holds the minimum interval for fast frames and scales to 2x median up to the cap for heavy frames', () => {
    const pacer = new AdaptiveFramePacer()
    expect(pacer.nextDelayMs(8, 100)).toBe(8)
    expect(pacer.nextDelayMs(0, 100)).toBe(0)

    for (const sample of [2, 3, 2, 4, 3]) pacer.record(sample)
    expect(pacer.medianMs()).toBe(3)
    expect(pacer.nextDelayMs(8, 100)).toBe(8)

    for (const sample of [25, 30, 35, 28, 32]) pacer.record(sample)
    expect(pacer.medianMs()).toBe(30)
    expect(pacer.nextDelayMs(8, 100)).toBe(60)
    expect(pacer.nextDelayMs(33, 100)).toBe(60)

    for (const sample of [80, 90, 75, 85, 95]) pacer.record(sample)
    expect(pacer.nextDelayMs(8, 100)).toBe(100)
  })

  it('ignores non-finite or negative samples and keeps a rolling 5-sample window', () => {
    const pacer = new AdaptiveFramePacer()
    pacer.record(-10)
    pacer.record(Number.NaN)
    pacer.record(Number.POSITIVE_INFINITY)
    expect(pacer.medianMs()).toBe(0)

    for (const sample of [60, 60, 60, 2, 2, 2]) pacer.record(sample)
    // Rolling 5 samples: [60, 60, 2, 2, 2] -> median 2
    expect(pacer.medianMs()).toBe(2)
    expect(pacer.nextDelayMs(16, 100)).toBe(16)
  })
})
