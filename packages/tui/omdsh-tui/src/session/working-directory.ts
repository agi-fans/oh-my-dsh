/** Read the Harness directory and Workspace v3 environment projections, retaining header-based hosts as a fallback. */
import type { Context } from '@deepseek-ai/cordis'
import type { Session } from '@deepseek-ai/dsh-session'
import type { EnvironmentId } from '@deepseek-ai/dsh-workspace'
import type {} from '@deepseek-ai/dsh-working-directory'

export function currentWorkingDirectory(ctx: Context, session: Session): string {
  return ctx.get('workingDirectory')?.get(session) ?? session.header.cwd ?? process.cwd()
}

/** Ordered directories of the Workspace v3 environment followed by this session, when available. */
export function workspaceDirectories(ctx: Context, session: Session): readonly string[] {
  const registry = ctx.get('workspaceRegistry')
  const environments = registry?.environments
  if (environments === undefined || typeof environments.get !== 'function') return []
  let environmentId: EnvironmentId | undefined
  if (typeof session.snapshotEvents === 'function') {
    const events = session.snapshotEvents() as readonly { type?: string; data?: { id?: unknown } }[]
    for (let index = events.length - 1; index >= 0; index -= 1) {
      const event = events[index]
      if (event?.type === 'environment/change' && typeof event.data?.id === 'string' && event.data.id !== '') {
        environmentId = event.data.id as EnvironmentId
        break
      }
    }
  }
  if (environmentId === undefined && typeof registry?.resolveBySession === 'function') {
    environmentId = registry.resolveBySession(session.id)?.defaultEnvironmentId
  }
  if (environmentId === undefined) return []
  const environment = environments.get(environmentId)
  if (environment === undefined) return []
  return environment.resources
    .filter(resource => resource.kind === 'dir' && typeof resource.path === 'string' && resource.path !== '')
    .map(resource => resource.path)
}
