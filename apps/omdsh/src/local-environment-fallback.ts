/** Host fallback policy for resumed remote sessions running without remote execution support. */

import type { Context } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/dsh-working-directory'

/** Record a local `workspace-root/change` once before a resumed remote session runs locally. */
export function attachLocalEnvironmentFallback(ctx: Context): () => void {
  return ctx.on('working-directory/access', async (request, next) => {
    const cwd = await next()
    if (
      request.path === null
      && !request.signal.aborted
      && ctx.get('workingDirectory')?.host?.(request.agent.session) !== undefined
      && typeof request.agent?.session?.append === 'function'
    ) {
      request.agent.session.append('workspace-root/change', { cwd })
    }
    return cwd
  })
}
