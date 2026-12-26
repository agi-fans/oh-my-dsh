import { describe, expect, it } from 'vitest'
import { Context } from '@deepseek-ai/cordis'
import type { Session } from '@deepseek-ai/dsh-session'
import type { EnvironmentId } from '@deepseek-ai/dsh-workspace'
import { contextOverviewDetails } from './context-diagnostics.ts'
import { workspaceDirectories } from './working-directory.ts'

describe('workspaceDirectories', () => {
  it('prefers the session environment/change event and falls back to workspace defaultEnvironmentId', async () => {
    const ctx = new Context()
    const envA = 'env-a' as EnvironmentId
    const envB = 'env-b' as EnvironmentId
    const environments = new Map([
      [envA, { id: envA, resources: [{ kind: 'dir' as const, path: '/repo/main' }, { kind: 'dir' as const, path: '/repo/shared' }], createdAt: '', updatedAt: '' }],
      [envB, { id: envB, resources: [{ kind: 'dir' as const, path: '/repo/main' }, { kind: 'dir' as const, path: '/repo/docs' }, { kind: 'dir' as const, path: '/repo/infra' }], createdAt: '', updatedAt: '' }],
    ])
    ctx.provide('workspaceRegistry', {
      environments: { get: (id: EnvironmentId) => environments.get(id) },
      resolveBySession: () => ({ defaultEnvironmentId: envA }),
    } as never)

    try {
      const fromWorkspace = {
        id: 's1',
        header: { cwd: '/repo/main' },
        snapshotEvents: () => [],
      } as unknown as Session
      expect(workspaceDirectories(ctx, fromWorkspace)).toEqual(['/repo/main', '/repo/shared'])

      const fromEvent = {
        id: 's1',
        header: { cwd: '/repo/main' },
        snapshotEvents: () => [
          { type: 'environment/change', data: { id: envA } },
          { type: 'environment/change', data: { id: envB } },
        ],
      } as unknown as Session
      expect(workspaceDirectories(ctx, fromEvent)).toEqual(['/repo/main', '/repo/docs', '/repo/infra'])

      const details = contextOverviewDetails({
        sessionId: 's1',
        model: 'deepseek-official/deepseek-chat',
        agent: 'Standard',
        workflow: 'Default',
        workspaceDirectories: ['/repo/main', '/repo/docs'],
        turns: 1,
        steps: 2,
        inputTokens: 100,
        outputTokens: 50,
        followUp: 0,
        steering: 0,
      })
      expect(details).toContain('| Workspace directories | `/repo/main`, `/repo/docs` |')
    } finally {
      await ctx.fiber.dispose()
    }
  })
})
