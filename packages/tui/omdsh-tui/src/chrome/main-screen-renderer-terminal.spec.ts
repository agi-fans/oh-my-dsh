import { Terminal } from '@xterm/headless'
import { describe, expect, it } from 'vitest'
import { MainScreenRenderer } from './main-screen-renderer.ts'
import type { Frame } from './renderer.ts'
import { stripAnsi } from './width.ts'

describe('MainScreenRenderer with terminal buffers', () => {
  it('keeps selection repaints in the owning buffer and restores the untouched transcript', async () => {
    const terminal = new Terminal({ cols: 40, rows: 12, scrollback: 100, allowProposedApi: true })
    let pending = Promise.resolve()
    const renderer = new MainScreenRenderer({ write: chunk => {
      pending = pending.then(() => new Promise<void>(resolve => { terminal.write(chunk, resolve) }))
    } }, { width: 40, height: 12, alternateScreenOverlays: true })
    const visible = async (): Promise<string[]> => {
      await pending
      const buffer = terminal.buffer.active
      return Array.from({ length: terminal.rows }, (_, row) => buffer.getLine(buffer.baseY + row)?.translateToString(true) ?? '')
    }
    const main: Frame = { lines: Array.from({ length: 20 }, (_, i) => `transcript-${i}`), liveStart: 18 }
    const overlay: Frame = { lines: Array.from({ length: 12 }, (_, i) => `detail-${i}`), liveStart: 0, transientSurface: 'overlay' }
    const selected = (rows: readonly string[]): string[] => rows.map((row, i) => i === 4 ? '\x1b[7m' + row + '\x1b[27m' : row)
    try {
      renderer.render(main)
      const original = await visible()
      const history = terminal.buffer.normal.baseY
      renderer.render(overlay, selected)
      const inspected = await visible()
      renderer.render(overlay, selected)
      expect(await visible()).toEqual(inspected)
      renderer.render(overlay)
      expect(await visible()).toEqual(inspected)
      renderer.render(overlay, selected)
      renderer.render(main)
      expect(await visible()).toEqual(original)
      expect(terminal.buffer.normal.baseY).toBe(history)
      renderer.render(overlay, selected)
      renderer.finish()
      expect(await visible()).toEqual(original)
      expect(terminal.buffer.active.type).toBe('normal')
    } finally { terminal.dispose() }
  })

  it.each(['none', 'width', 'height', 'both'] as const)(
    'restores the transcript and anchored composer after preview (%s resize)', async resize => {
      const terminal = new Terminal({ cols: 60, rows: 24, scrollback: 2000, allowProposedApi: true })
      const writes: string[] = []
      let pending = Promise.resolve()
      const renderer = new MainScreenRenderer({ write: chunk => {
        writes.push(chunk)
        pending = pending.then(() => new Promise<void>(resolve => { terminal.write(chunk, resolve) }))
      } }, { width: 60, height: 24, alternateScreenOverlays: true })
      const visible = async (): Promise<string[]> => {
        await pending
        const buffer = terminal.buffer.active
        return Array.from({ length: terminal.rows }, (_, row) => buffer.getLine(buffer.baseY + row)?.translateToString(true).trimEnd() ?? '')
      }
      const body = Array.from({ length: 30 }, (_, row) => `document-${row}`.padEnd(59))
      const frame: Frame = {
        lines: [...body, 'COMPOSER'.padEnd(59), 'draft'.padEnd(59), 'BOTTOM'.padEnd(59), 'status', 'telemetry'],
        liveStart: 12,
        cursor: { row: body.length + 1, column: 2 },
        documentRows: { documentStart: 0, documentEnd: body.length, frameStart: 0 },
      }
      const preview: Frame = {
        lines: Array.from({ length: 24 }, (_, row) => `preview-${row}`.padEnd(59)),
        liveStart: 0,
        transientSurface: 'overlay',
      }
      try {
        renderer.render(frame)
        const before = await visible()
        const history = terminal.buffer.normal.baseY
        renderer.render(preview)
        await visible()
        if (resize !== 'none') {
          const columns = resize === 'height' ? 60 : 50
          const rows = resize === 'width' ? 24 : 19
          terminal.resize(columns, rows)
          renderer.resize(columns, rows)
          renderer.render({ ...preview, lines: preview.lines.slice(0, rows).map(line => line.slice(0, columns - 1)) })
          await visible()
          terminal.resize(60, 24)
          renderer.resize(60, 24)
          renderer.render(preview)
          await visible()
        }
        const restore = writes.length
        renderer.render(frame)
        expect(await visible()).toEqual(before)
        expect(terminal.buffer.active.type).toBe('normal')
        expect((await visible()).slice(-5)).toEqual(['COMPOSER', 'draft', 'BOTTOM', 'status', 'telemetry'])
        expect(writes.join('')).not.toContain('\x1b[3J')
        if (resize === 'none') {
          expect(terminal.buffer.normal.baseY).toBe(history)
          // An alternate-buffer restore is not proof that cached rows still match.
          expect(writes.slice(restore).join('')).toContain('COMPOSER')
        }
      } finally { terminal.dispose() }
    },
  )

  it.each([1, 2, 3])(
    'preserves viewport fidelity, buffer ownership, and scrollback immutability across random transitions (seed=%i)',
    async (seed) => {
      const mulberry32 = (initial: number): (() => number) => {
        let state = initial >>> 0
        return () => {
          state = (state + 0x6D2B79F5) >>> 0
          let t = Math.imul(state ^ (state >>> 15), 1 | state)
          t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
          return ((t ^ (t >>> 14)) >>> 0) / 4294967296
        }
      }
      const rand = mulberry32(seed)
      const pickInt = (min: number, max: number): number => min + Math.floor(rand() * (max - min + 1))

      let cols = 60
      let rows = 16
      const terminal = new Terminal({ cols, rows, scrollback: 2000, allowProposedApi: true })
      const writes: string[] = []
      let pending = Promise.resolve()
      const renderer = new MainScreenRenderer({ write: chunk => {
        writes.push(chunk)
        pending = pending.then(() => new Promise<void>(resolve => { terminal.write(chunk, resolve) }))
      } }, { width: cols, height: rows, alternateScreenOverlays: true })

      const visible = async (): Promise<string[]> => {
        await pending
        const buffer = terminal.buffer.active
        return Array.from({ length: terminal.rows }, (_, row) => buffer.getLine(buffer.baseY + row)?.translateToString(true).trimEnd() ?? '')
      }
      const normalScrollback = async (): Promise<string[]> => {
        await pending
        const normal = terminal.buffer.normal
        return Array.from({ length: normal.baseY }, (_, row) => normal.getLine(row)?.translateToString(true).trimEnd() ?? '')
      }
      const fitLine = (text: string, width: number): string => text.slice(0, Math.max(1, width - 1))

      let epoch = 0
      let nextRowId = 0
      let foldExpanded = false
      const composer = ['COMPOSER', 'draft', 'status']
      const makeLines = (count: number, tag: string): string[] =>
        Array.from({ length: count }, () => fitLine(`e${epoch}-${tag}-${nextRowId++}`, 72))

      let body = makeLines(20, 'init')
      let inOverlay = false

      const buildMainFrame = (): Frame => {
        const lines = [...body, ...composer].map(line => fitLine(line, cols))
        return {
          lines,
          liveStart: Math.max(1, body.length - 2),
          cursor: { row: body.length + 1, column: 2 },
          documentRows: { documentStart: 0, documentEnd: body.length, frameStart: 0 },
        }
      }
      const buildOverlayFrame = (): Frame => ({
        lines: Array.from({ length: rows }, (_, row) => fitLine(`overlay-e${epoch}-r${row}`, cols)),
        liveStart: 0,
        transientSurface: 'overlay',
        documentRows: null,
      })
      const assertMainTailSuffix = (vis: readonly string[], frame: Frame): void => {
        const fitted = frame.lines.map(line => line.trimEnd())
        expect(vis).toHaveLength(rows)
        const firstContent = vis.findIndex(line => line !== '')
        expect(firstContent).toBeGreaterThanOrEqual(0)
        const shownCount = rows - firstContent
        const shown = vis.slice(firstContent)
        expect(shown).toEqual(fitted.slice(fitted.length - shownCount))
        // Frozen rows may stay hidden in scrollback, but live rows must fit cleanly above the footer.
        const liveRows = fitted.length - (frame.liveStart ?? 0)
        if (rows >= liveRows) expect(shownCount).toBeGreaterThanOrEqual(liveRows)
      }

      try {
        let activeFrame = buildMainFrame()
        renderer.render(activeFrame)
        {
          const vis = await visible()
          expect(vis).toEqual(renderer.viewport().map(line => stripAnsi(line).trimEnd()))
          assertMainTailSuffix(vis, activeFrame)
        }
        let prevScrollback = await normalScrollback()

        for (let step = 0; step < 45; step += 1) {
          const action = rand()
          let resized = false

          if (action < 0.3) {
            // Stream append (returns to main screen if in overlay).
            body = [...body, ...makeLines(pickInt(1, 4), 'append')]
            inOverlay = false
            activeFrame = buildMainFrame()
            renderer.render(activeFrame)
          } else if (action < 0.5 && !inOverlay && body.length >= 8) {
            // Toggle an in-place fold inside frozen/older content and notify reflow().
            const foldAt = Math.min(4, body.length - 5)
            const nextBody = [...body]
            if (!foldExpanded) {
              nextBody.splice(foldAt, 0, ...makeLines(pickInt(2, 4), 'fold'))
              foldExpanded = true
            } else {
              nextBody.splice(foldAt, Math.min(3, nextBody.length - foldAt - 3))
              foldExpanded = false
            }
            body = nextBody
            activeFrame = buildMainFrame()
            renderer.reflow(foldAt)
            renderer.render(activeFrame)
          } else if (action < 0.7) {
            // Enter, repaint, or exit alternate-screen overlay.
            inOverlay = !inOverlay
            if (inOverlay) {
              activeFrame = buildOverlayFrame()
              const highlight = pickInt(0, rows - 1)
              renderer.render(activeFrame, rowsArg =>
                rowsArg.map((row, idx) => (idx === highlight ? `\x1b[7m${row}\x1b[27m` : row)))
            } else {
              activeFrame = buildMainFrame()
              renderer.render(activeFrame)
            }
          } else if (action < 0.82) {
            // Replace transcript with a new epoch while keeping native scrollback.
            renderer.startEpoch({ preserveVisible: rand() < 0.5 })
            inOverlay = false
            foldExpanded = false
            epoch += 1
            body = makeLines(pickInt(2, 10), 'epoch')
            activeFrame = buildMainFrame()
            renderer.render(activeFrame)
          } else {
            // Resize terminal and renderer (both on main screen and inside overlays).
            resized = true
            cols = pickInt(36, 72)
            rows = pickInt(10, 22)
            terminal.resize(cols, rows)
            renderer.resize(cols, rows)
            activeFrame = inOverlay ? buildOverlayFrame() : buildMainFrame()
            renderer.render(activeFrame)
          }

          await pending
          expect(writes.join('')).not.toContain('\x1b[3J')
          expect(terminal.buffer.active.type).toBe(inOverlay ? 'alternate' : 'normal')
          const vis = await visible()
          expect(vis).toEqual(renderer.viewport().map(line => stripAnsi(line).trimEnd()))
          if (inOverlay) {
            expect(vis).toEqual(activeFrame.lines.map(line => line.trimEnd()).slice(0, rows))
          } else {
            assertMainTailSuffix(vis, activeFrame)
          }

          const currentScrollback = await normalScrollback()
          if (!resized) {
            expect(currentScrollback.length).toBeGreaterThanOrEqual(prevScrollback.length)
            expect(currentScrollback.slice(0, prevScrollback.length)).toEqual(prevScrollback)
          }
          prevScrollback = currentScrollback
        }

        renderer.finish()
        await pending
        expect(terminal.buffer.active.type).toBe('normal')
        expect(writes.join('')).not.toContain('\x1b[3J')
      } finally { terminal.dispose() }
    },
  )
})
