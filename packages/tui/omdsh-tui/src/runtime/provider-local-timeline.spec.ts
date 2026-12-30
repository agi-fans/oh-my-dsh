import { describe, expect, it } from 'vitest'
import { LocalTui } from './provider-local.ts'
import { FakeTerminal, ScrollingTerminal, flushAsyncPaste, press } from '../test-support/provider-local.ts'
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

  it('highlights the Timeline bar with Up and opens it with Enter', async () => {
    const term = new FakeTerminal(), tui = new LocalTui(term, 'm', true)
    let opened = 0
    const off = tui.setTimelineHandler(async owned => {
      opened += 1
      await tui.prompt({ title: 'Timeline', question: 'Task tree', options: [{ label: 'Back' }], allowCustom: false, notify: false, signal: owned })
    })
    try {
      tui.setSession({
        id: 'session-1', recent: [],
        controls: { timeline: { treeId: 't', title: 'Refactor', progress: 0.5, completed: 1, total: 2, activeTask: 'Run tests' } },
      })
      term.captured = ''
      press(term, '\x1b[A')
      expect(stripAnsi(term.captured)).toContain('Enter open')
      expect(term.captured).toContain('\x1b[7m')
      expect(opened).toBe(0)

      term.captured = ''
      press(term, '\x1b[B')
      expect(stripAnsi(term.captured)).toContain('Alt+T')
      expect(stripAnsi(term.captured)).not.toContain('Enter open')

      term.captured = ''
      press(term, '\x1b[A')
      expect(stripAnsi(term.captured)).toContain('Enter open')
      term.captured = ''
      press(term, '\x1b[27u')
      expect(stripAnsi(term.captured)).toContain('Alt+T')
      expect(stripAnsi(term.captured)).not.toContain('Enter open')
      expect(opened).toBe(0)

      term.captured = ''
      press(term, '\x1b[A')
      press(term, '\r')
      await flushAsyncPaste()
      expect(opened).toBe(1)
      expect(stripAnsi(term.captured)).toContain('Task tree')
      press(term, '\x1b[27u')
      await flushAsyncPaste()
    } finally { off(); tui.dispose() }
  })

  it('continues to prompt history on a second Up from the highlighted Timeline bar', async () => {
    const term = new FakeTerminal(), tui = new LocalTui(term, 'm', false)
    const off = tui.setTimelineHandler(async () => {})
    try {
      const first = tui.readline()
      press(term, 'earlier prompt\r')
      await first
      tui.setSession({
        id: 'session-1', recent: [],
        controls: { timeline: { treeId: 't', title: 'Refactor', progress: 0.5, completed: 1, total: 2 } },
      })
      const recalled = tui.readline()
      term.captured = ''
      press(term, '\x1b[A')
      expect(stripAnsi(term.captured)).toContain('Enter open')
      term.captured = ''
      press(term, '\x1b[A')
      expect(stripAnsi(term.captured)).toContain('earlier prompt')
      expect(stripAnsi(term.captured)).not.toContain('Enter open')
      press(term, '\r')
      expect(await recalled).toBe('earlier prompt')
    } finally { off(); tui.dispose() }
  })

  it('does not steal Up while the composer has a draft', () => {
    const term = new FakeTerminal(), tui = new LocalTui(term, 'm', false)
    const off = tui.setTimelineHandler(async () => {})
    try {
      tui.setSession({
        id: 'session-1', recent: [],
        controls: { timeline: { treeId: 't', title: 'Refactor', progress: 0.5, completed: 1, total: 2 } },
      })
      tui.restoreInput({ text: 'draft', images: [] })
      term.captured = ''
      press(term, '\x1b[A')
      expect(stripAnsi(term.captured)).not.toContain('Enter open')
    } finally { off(); tui.dispose() }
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

  it('walks up through the Agents bar before the Timeline bar and back down without overlapping selection', () => {
    const term = new ScrollingTerminal(80, 24), tui = new LocalTui(term, 'm', false)
    const off = tui.setTimelineHandler(async () => {})
    try {
      const screenNow = (): string => term.visible().join('\n')
      tui.setSubagents({
        agents: [
          { id: 'child-1', depth: 1, label: 'Explore auth', phase: 'running', activity: [] },
          { id: 'child-2', depth: 1, label: 'Review tests', phase: 'waiting', activity: [] },
        ],
      })
      tui.setSession({
        id: 'session-1', recent: [],
        controls: { timeline: { treeId: 't', title: 'Refactor', progress: 0.5, completed: 1, total: 2 } },
      })
      term.captured = ''
      press(term, '\x1b[A')
      let screen = screenNow()
      expect(screen).toContain('↑↓ · Enter open · Esc')
      expect(screen).toContain('Alt+T')

      term.captured = ''
      press(term, '\x1b[A')
      screen = screenNow()
      expect(screen).toContain('↑↓ · Enter open · Esc')
      expect(screen).toContain('Alt+T')

      term.captured = ''
      press(term, '\x1b[A')
      screen = screenNow()
      expect(screen).toContain('Enter open')
      expect(screen).not.toContain('↑↓ · Enter open · Esc')
      expect(screen).not.toContain('Alt+T')

      term.captured = ''
      press(term, '\x1b[B')
      screen = screenNow()
      expect(screen).toContain('↑↓ · Enter open · Esc')
      expect(screen).toContain('Alt+T')

      term.captured = ''
      press(term, '\x1b[27u')
      screen = screenNow()
      expect(screen).not.toContain('↑↓ · Enter open · Esc')
      expect(screen).toContain('↑↓ select')
      expect(screen).toContain('Alt+T')
    } finally { off(); tui.dispose() }
  })

  it('enters the Agents bar with Up and opens the selected agent while Timeline is visible', async () => {
    const term = new FakeTerminal(), tui = new LocalTui(term, 'm', false)
    const opened: string[] = []
    let timelineOpened = 0
    const offTimeline = tui.setTimelineHandler(async () => { timelineOpened += 1 })
    tui.onInspectSubagent(id => { opened.push(id) })
    try {
      tui.setSubagents({
        agents: [{ id: 'child-1', depth: 1, label: 'Explore auth', phase: 'running', activity: [] }],
      })
      tui.setSession({
        id: 'session-1', recent: [],
        controls: { timeline: { treeId: 't', title: 'Refactor', progress: 0.5, completed: 1, total: 2 } },
      })
      press(term, '\x1b[A')
      expect(stripAnsi(term.captured)).toContain('↑↓ · Enter open · Esc')
      press(term, '\r')
      await flushAsyncPaste()
      expect(opened).toEqual(['child-1'])
      expect(timelineOpened).toBe(0)
    } finally { offTimeline(); tui.dispose() }
  })

  it('continues from the Timeline bar to prompt history after traversing the Agents bar', async () => {
    const term = new FakeTerminal(), tui = new LocalTui(term, 'm', false)
    const off = tui.setTimelineHandler(async () => {})
    try {
      const first = tui.readline()
      press(term, 'earlier prompt\r')
      await first
      tui.setSubagents({ agents: [{ id: 'child-1', depth: 1, label: 'Explore', phase: 'waiting', activity: [] }] })
      tui.setSession({
        id: 'session-1', recent: [],
        controls: { timeline: { treeId: 't', title: 'Refactor', progress: 0.5, completed: 1, total: 2 } },
      })
      const recalled = tui.readline()
      term.captured = ''
      press(term, '\x1b[A')
      expect(stripAnsi(term.captured)).toContain('↑↓ · Enter open · Esc')
      term.captured = ''
      press(term, '\x1b[A')
      expect(stripAnsi(term.captured)).toContain('Enter open')
      term.captured = ''
      press(term, '\x1b[A')
      expect(stripAnsi(term.captured)).toContain('earlier prompt')
      expect(stripAnsi(term.captured)).not.toContain('↑↓ · Enter open · Esc')
      press(term, '\r')
      expect(await recalled).toBe('earlier prompt')
    } finally { off(); tui.dispose() }
  })

  it('enters the Agents bar with Up even when Timeline is not available, and Escape clears it', () => {
    const term = new FakeTerminal(), tui = new LocalTui(term, 'm', false)
    try {
      tui.setSubagents({ agents: [{ id: 'child-1', depth: 1, label: 'Explore', phase: 'waiting', activity: [] }] })
      term.captured = ''
      press(term, '\x1b[A')
      expect(stripAnsi(term.captured)).toContain('↑↓ · Enter open · Esc')
      term.captured = ''
      press(term, '\x1b[27u')
      expect(stripAnsi(term.captured)).toContain('↑↓ select')
      expect(stripAnsi(term.captured)).not.toContain('↑↓ · Enter open · Esc')
    } finally { tui.dispose() }
  })

  it('enters the Agents bar at the nearest visible row when multiple agents exist', async () => {
    const term = new FakeTerminal(), tui = new LocalTui(term, 'm', false)
    const opened: string[] = []
    tui.onInspectSubagent(id => { opened.push(id) })
    try {
      tui.setSubagents({ agents: [
        { id: 'child-1', depth: 1, label: 'First', phase: 'waiting', activity: [] },
        { id: 'child-2', depth: 1, label: 'Second', phase: 'waiting', activity: [] },
      ] })
      press(term, '\x1b[A')
      press(term, '\r')
      await flushAsyncPaste()
      expect(opened).toEqual(['child-2'])
    } finally { tui.dispose() }
  })

  it('traverses the Agents bar to prompt history when Timeline is unavailable, and typing releases selection', async () => {
    const term = new FakeTerminal(), tui = new LocalTui(term, 'm', false)
    try {
      const first = tui.readline()
      press(term, 'earlier prompt\r')
      await first
      tui.setSubagents({ agents: [
        { id: 'child-1', depth: 1, label: 'First', phase: 'waiting', activity: [] },
        { id: 'child-2', depth: 1, label: 'Second', phase: 'waiting', activity: [] },
      ] })
      const recalled = tui.readline()
      term.captured = ''
      press(term, '\x1b[A')
      term.captured = ''
      press(term, '\x1b[A')
      term.captured = ''
      press(term, '\x1b[A')
      expect(stripAnsi(term.captured)).toContain('earlier prompt')
      expect(stripAnsi(term.captured)).not.toContain('↑↓ · Enter open · Esc')
      press(term, '\r')
      expect(await recalled).toBe('earlier prompt')

      const typed = tui.readline()
      press(term, '\x1b[A')
      term.captured = ''
      press(term, 'hello\r')
      expect(await typed).toBe('hello')
      expect(stripAnsi(term.captured)).not.toContain('↑↓ · Enter open · Esc')
    } finally { tui.dispose() }
  })

  it('keeps both bars unselected when the composer holds a draft', () => {
    const term = new FakeTerminal(), tui = new LocalTui(term, 'm', false)
    const off = tui.setTimelineHandler(async () => {})
    try {
      tui.setSubagents({ agents: [{ id: 'child-1', depth: 1, label: 'Explore', phase: 'waiting', activity: [] }] })
      tui.setSession({
        id: 'session-1', recent: [],
        controls: { timeline: { treeId: 't', title: 'Refactor', progress: 0.5, completed: 1, total: 2 } },
      })
      tui.restoreInput({ text: 'draft line\nsecond line', images: [] })
      term.captured = ''
      press(term, '\x1b[A')
      let screen = stripAnsi(term.captured)
      expect(screen).not.toContain('↑↓ · Enter open · Esc')
      expect(screen).not.toContain('Enter open')
      term.captured = ''
      press(term, '\x1b[A')
      screen = stripAnsi(term.captured)
      expect(screen).not.toContain('↑↓ · Enter open · Esc')
      expect(screen).not.toContain('Enter open')
    } finally { off(); tui.dispose() }
  })

  it('clears a selected Timeline bar with Escape or Up when no history exists', () => {
    const term = new FakeTerminal(), tui = new LocalTui(term, 'm', false)
    const off = tui.setTimelineHandler(async () => {})
    try {
      tui.setSubagents({ agents: [{ id: 'child-1', depth: 1, label: 'Explore', phase: 'waiting', activity: [] }] })
      tui.setSession({
        id: 'session-1', recent: [],
        controls: { timeline: { treeId: 't', title: 'Refactor', progress: 0.5, completed: 1, total: 2 } },
      })
      press(term, '\x1b[A')
      press(term, '\x1b[A')
      term.captured = ''
      press(term, '\x1b[27u')
      let screen = stripAnsi(term.captured)
      expect(screen).not.toContain('↑↓ · Enter open · Esc')
      expect(screen).not.toContain('Enter open')
      expect(screen).toContain('Alt+T')
      press(term, '\x1b[A')
      press(term, '\x1b[A')
      term.captured = ''
      press(term, '\x1b[A')
      screen = stripAnsi(term.captured)
      expect(screen).not.toContain('↑↓ · Enter open · Esc')
      expect(screen).not.toContain('Enter open')
      expect(screen).toContain('Alt+T')
    } finally { off(); tui.dispose() }
  })
})
