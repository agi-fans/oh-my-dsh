import { describe, expect, it } from 'vitest'
import { LocalTui } from './provider-local.ts'
import { FakeTerminal, flushAsyncPaste, press } from '../test-support/provider-local.ts'
import { stripAnsi } from '../chrome/width.ts'

describe('Timeline controls in LocalTui', () => {
  it('opens Timeline controls from Alt+T without submitting or losing a multiline draft', async () => {
    const term = new FakeTerminal(), tui = new LocalTui(term, 'm', false)
    let signal: AbortSignal | undefined
    const off = tui.setTimelineHandler(async owned => {
      signal = owned
      await tui.prompt({ title: 'Timeline', question: 'Task tree', options: [{ label: 'Back' }], allowCustom: false, notify: false, signal: owned })
    })
    try {
      tui.restoreInput({ text: 'draft\n第二行 🐳', images: [] })
      press(term, '\x1bt')
      expect(stripAnsi(term.captured)).toContain('Task tree')
      expect(signal?.aborted).toBe(false)
      press(term, '\x1b[27u')
      await flushAsyncPaste()
      const next = tui.readline(); press(term, '\r')
      expect(await next).toBe('draft\n第二行 🐳')
      press(term, '\x1bt')
      off()
      expect(signal?.aborted).toBe(true)
    } finally { tui.dispose() }
  })

  it('renders the Timeline progress bar from session controls', () => {
    const term = new FakeTerminal(), tui = new LocalTui(term, 'm', false)
    try {
      tui.setSession({
        id: 'session-1', recent: [],
        controls: { timeline: { treeId: 't', title: 'Refactor', progress: 0.5, completed: 1, total: 2, activeTask: 'Run tests' } },
      })
      const screen = stripAnsi(term.captured)
      expect(screen).toContain('Timeline')
      expect(screen).toContain('50%')
      expect(screen).toContain('Alt+T')
      expect(screen).toContain('Run tests')
    } finally { tui.dispose() }
  })
})
