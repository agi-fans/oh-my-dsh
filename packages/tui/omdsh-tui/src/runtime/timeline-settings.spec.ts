import { Context } from '@deepseek-ai/cordis'
import type { SettingsDescriptor, SettingsPathOp } from '@deepseek-ai/dsh-settings'
import z from '@deepseek-ai/schemastery'
import { describe, expect, it, vi } from 'vitest'
import type { TuiService } from '../definition.ts'
import { TIMELINE_SETTINGS_ID, TIMELINE_SETTINGS_NS, openTimelineSettings, timelineSettingsEntry } from './timeline-settings.ts'

function timelineSection(overrides: Record<string, unknown> = {}): SettingsDescriptor {
  return {
    ns: TIMELINE_SETTINGS_NS as SettingsDescriptor['ns'],
    schema: z.object({
      reportsEnabled: z.boolean().default(false),
      intervalMs: z.number().min(60_000).max(86_400_000).step(1).default(900_000),
      language: z.union(['ui', 'chat', 'en', 'zh-CN'] as const).default('ui'),
      allowTodo: z.boolean().default(false),
      autoOpenSidebar: z.boolean().default(true),
      taskPrompt: z.string().default('prompt'),
    }).toJSON(),
    value: { reportsEnabled: false, intervalMs: 900_000, language: 'ui', allowTodo: false, ...overrides },
    base: { reportsEnabled: false, intervalMs: 900_000, language: 'ui', allowTodo: false },
    user: {},
    revision: 5,
    applies: 'live',
    autoGenerate: true,
  }
}

function harness(options: {
  enabled: boolean
  mounted?: boolean
  mountOnEnable?: boolean
  overrides?: Record<string, unknown>
  answers?: (string | null)[]
}) {
  const ctx = new Context()
  let enabled = options.enabled
  const sections: SettingsDescriptor[] = options.mounted === true ? [timelineSection(options.overrides)] : []
  const answers = [...(options.answers ?? [])]
  const prompt = vi.fn<TuiService['prompt']>(async () => answers.shift() ?? null)
  const mutate = vi.fn(async (_ns: string, ops: readonly SettingsPathOp[], _rev?: number) => {
    const section = sections[0]
    if (section === undefined) return
    const value = section.value as Record<string, unknown>
    for (const op of ops) {
      if (op.op === 'set') value[op.path[0]!] = op.value
      else delete value[op.path[0]!]
    }
    section.revision++
  })
  const setFeature = vi.fn(async (_id: string, next: boolean) => {
    enabled = next
    if (next && options.mountOnEnable) sections.splice(0, sections.length, timelineSection(options.overrides))
    else if (!next) sections.length = 0
    return true
  })
  ctx.provide('settings', { writable: true, describe: () => structuredClone(sections), mutate } as never)
  ctx.provide('tui', {
    prompt,
    notice: vi.fn(),
    prefs: () => ({ uiLanguage: 'en' }),
    featureStates: () => ({ timeline: enabled }),
    setFeature,
  } as unknown as TuiService)
  return { ctx, prompt, mutate, setFeature, sections }
}

describe('unified Timeline task tree settings', () => {
  it('shows Off when disabled and reveals only curated options after enabling', async () => {
    const h = harness({ enabled: false, mounted: false, mountOnEnable: true, answers: ['toggle-enabled', 'back'] })
    try {
      expect(timelineSettingsEntry(h.ctx)).toMatchObject([
        { id: TIMELINE_SETTINGS_ID, label: 'Timeline task tree', section: 'agent', summary: 'Off', summaryTone: 'muted' },
      ])
      await openTimelineSettings(h.ctx, new AbortController().signal)
      expect(h.setFeature).toHaveBeenCalledWith('timeline', true)
      const secondOptions = h.prompt.mock.calls[1]![0].options ?? []
      expect(secondOptions.map(option => option.value)).toEqual(['toggle-reports', 'language', 'toggle-todo', 'toggle-enabled', 'back'])
      // Desktop-only and raw prompt fields stay out of the curated panel.
      expect(JSON.stringify(secondOptions)).not.toContain('autoOpenSidebar')
      expect(JSON.stringify(secondOptions)).not.toContain('taskPrompt')
    } finally { await h.ctx.fiber.dispose() }
  })

  it('toggles timed reports, parses human durations, switches language, and toggles Allow Todo', async () => {
    const h = harness({
      enabled: true,
      mounted: true,
      answers: ['toggle-reports', 'interval', '30s', '30m', 'language', 'zh-CN', 'toggle-todo', 'back'],
    })
    try {
      expect(timelineSettingsEntry(h.ctx)[0]).toMatchObject({ summary: 'On · Reports off', summaryTone: 'success' })
      await openTimelineSettings(h.ctx, new AbortController().signal)
      expect(h.mutate).toHaveBeenNthCalledWith(1, TIMELINE_SETTINGS_NS, [{ op: 'set', path: ['reportsEnabled'], value: true }], 5)
      expect(h.mutate).toHaveBeenNthCalledWith(2, TIMELINE_SETTINGS_NS, [{ op: 'set', path: ['intervalMs'], value: 1_800_000 }], 6)
      expect(h.mutate).toHaveBeenNthCalledWith(3, TIMELINE_SETTINGS_NS, [{ op: 'set', path: ['language'], value: 'zh-CN' }], 7)
      expect(h.mutate).toHaveBeenNthCalledWith(4, TIMELINE_SETTINGS_NS, [{ op: 'set', path: ['allowTodo'], value: true }], 8)
      expect(timelineSettingsEntry(h.ctx)[0]).toMatchObject({ summary: 'On · Reports every 30m', summaryTone: 'success' })
    } finally { await h.ctx.fiber.dispose() }
  })
})
