import { describe, expect, it, vi } from 'vitest'
import { browseBundleComponents } from './plugin-components.ts'
import type { TuiPrompt } from '../definition.ts'

describe('plugin bundle component browser', () => {
  it('lists bundle components, inspects details, and keeps settings scoped to raw plugin fields', async () => {
    const bundle = {
      name: '@scope/forge', official: false, availability: 'profile', installed: true, enabled: true,
      optional: false, removable: true, overrides: [],
      rows: [{ rowId: 'forge-github', moduleName: '@deepseek-ai/dsh-experimental-forge-github', entryId: 'include:forge-github',
        meta: { title: { en: 'GitHub forges' }, description: { en: 'Read pull requests.' } } }],
    }
    const plugin = {
      entryId: 'include:forge-github', patchId: 'forge-github',
      moduleName: '@deepseek-ai/dsh-experimental-forge-github', enabled: true, fiberPhase: 'active',
    }
    const answers: Array<string | null> = ['forge-github', 'back', null]
    const calls: TuiPrompt[] = []
    const prompt = vi.fn(async (request: TuiPrompt) => {
      calls.push(request)
      return answers.shift() ?? null
    })
    const surface = {
      pluginManager: {
        listBundles: vi.fn(async () => [bundle]),
        listPlugins: vi.fn(async () => [plugin]),
      },
      prompt,
      language: () => 'en' as const,
    }
    try {
      await browseBundleComponents(surface as never, '@scope/forge', new AbortController().signal)
      expect(calls[0]).toMatchObject({ title: '@scope/forge', question: 'Choose a component to inspect' })
      expect(calls[0]!.options?.[0]).toMatchObject({
        label: 'GitHub forges', value: 'forge-github', preview: 'Read pull requests.',
        description: 'forge-github · Enabled · active',
        badge: { label: 'Enabled', tone: 'success' },
      })
      expect(calls[1]).toMatchObject({ title: 'GitHub forges', presentation: 'document' })
      expect(calls[1]!.documentSource?.text).toContain('Component  forge-github')
      expect(calls[1]!.options?.map(option => option.value)).toEqual(['back', 'toggle'])
      expect(calls).toHaveLength(3)
    } finally {
      await surface.pluginManager.listBundles()
    }
  })
})
