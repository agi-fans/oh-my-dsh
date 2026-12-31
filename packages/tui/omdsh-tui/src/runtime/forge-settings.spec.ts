import { Context } from '@deepseek-ai/cordis'
import type { SettingsDescriptor, SettingsPathOp } from '@deepseek-ai/dsh-settings'
import z from '@deepseek-ai/schemastery'
import { describe, expect, it, vi } from 'vitest'
import type { TuiPrompt, TuiService } from '../definition.ts'
import { FORGE_GITHUB_NS, FORGE_GITLAB_NS, FORGE_SETTINGS_ID, forgeSettingsEntry, openForgeSettings } from './forge-settings.ts'

const HOST = /^[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)*(:\d+)?$/i

function forgeSection(ns: string, hosts: string[]): SettingsDescriptor {
  return {
    ns: ns as SettingsDescriptor['ns'],
    schema: z.object({ hosts: z.array(z.string().pattern(HOST)).min(1).default(hosts) }).toJSON(),
    value: { hosts },
    base: { hosts },
    user: {},
    revision: 3,
    applies: 'live',
    autoGenerate: false,
  }
}

function harness(options: {
  enabled: boolean
  mounted?: boolean
  answers?: (string | null)[]
  mountOnEnable?: boolean
  language?: 'en' | 'zh-CN'
}) {
  const ctx = new Context()
  let enabled = options.enabled
  const sections: SettingsDescriptor[] = options.mounted === true
    ? [forgeSection(FORGE_GITHUB_NS, ['github.com']), forgeSection(FORGE_GITLAB_NS, ['gitlab.com'])]
    : []
  const answers = [...(options.answers ?? [])]
  const prompt = vi.fn<TuiService['prompt']>(async () => answers.shift() ?? null)
  const mutate = vi.fn(async (ns: string, ops: readonly SettingsPathOp[], _rev?: number) => {
    const section = sections.find(item => item.ns === ns)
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
    if (next && options.mountOnEnable) {
      sections.splice(0, sections.length, forgeSection(FORGE_GITHUB_NS, ['github.com']), forgeSection(FORGE_GITLAB_NS, ['gitlab.com']))
    } else if (!next) {
      sections.length = 0
    }
    return true
  })
  ctx.provide('settings', { writable: true, describe: () => structuredClone(sections), mutate } as never)
  ctx.provide('tui', {
    prompt,
    notice: vi.fn(),
    prefs: () => ({ uiLanguage: options.language ?? 'en' }),
    featureStates: () => ({ forge: enabled }),
    setFeature,
  } as unknown as TuiService)
  return { ctx, prompt, mutate, setFeature, sections }
}

describe('unified Forge PR/MR settings', () => {
  it('shows Off when disabled and enables Forge live through the feature patch', async () => {
    const h = harness({ enabled: false, mounted: false, mountOnEnable: true, answers: ['toggle-enabled', 'back'] })
    try {
      expect(forgeSettingsEntry(h.ctx)).toMatchObject([
        { id: FORGE_SETTINGS_ID, label: 'Forge PR/MR', section: 'integrations', summary: 'Off', summaryTone: 'muted' },
      ])
      await openForgeSettings(h.ctx, new AbortController().signal)
      expect(h.setFeature).toHaveBeenCalledWith('forge', true)
      expect(h.prompt.mock.calls[0]![0].options?.some(option => option.value === 'github-hosts')).toBe(false)
      expect(h.prompt.mock.calls[1]![0].options?.some(option => option.value === 'github-hosts')).toBe(true)
      expect(h.prompt.mock.calls[1]![0].detail).toContain('Forge PR/MR enabled.')
    } finally { await h.ctx.fiber.dispose() }
  })

  it('reports when restart is required after enabling without live mounting', async () => {
    const h = harness({ enabled: false, mounted: false, mountOnEnable: false, answers: ['toggle-enabled', 'back'] })
    try {
      await openForgeSettings(h.ctx, new AbortController().signal)
      expect(h.prompt.mock.calls[1]![0].detail).toContain('Reload or restart')
      expect(forgeSettingsEntry(h.ctx)[0]).toMatchObject({ summary: 'On · Restart required', summaryTone: 'warning' })
    } finally { await h.ctx.fiber.dispose() }
  })

  it('edits comma-separated GitHub hosts, rejects invalid hostnames, and unsets on empty input', async () => {
    const h = harness({
      enabled: true,
      mounted: true,
      answers: ['github-hosts', 'bad host!', 'github.com, github.corp.example', 'gitlab-hosts', '', 'back'],
    })
    try {
      expect(forgeSettingsEntry(h.ctx)[0]).toMatchObject({
        summary: 'On · github.com, gitlab.com',
        summaryTone: 'success',
      })
      await openForgeSettings(h.ctx, new AbortController().signal)
      expect(h.mutate).toHaveBeenCalledWith(FORGE_GITHUB_NS, [{ op: 'set', path: ['hosts'], value: ['github.com', 'github.corp.example'] }], 3)
      expect(h.mutate).toHaveBeenCalledWith(FORGE_GITLAB_NS, [{ op: 'unset', path: ['hosts'] }], 3)
    } finally { await h.ctx.fiber.dispose() }
  })
})
