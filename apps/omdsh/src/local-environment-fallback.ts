/** Host fallback policy for resumed remote sessions running without `toolExecHosts`. */

import type { Context } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/dsh-tool-exec-host'
import type {} from '@deepseek-ai/dsh-working-directory'

/** Record a local `workspace-root/change` once before a resumed remote session runs locally without `toolExecHosts`. */
export function attachLocalEnvironmentFallback(ctx: Context): () => void {
  return ctx.on('working-directory/access', async (request, next) => {
    const cwd = await next()
    if (
      request.path === null
      && !request.signal.aborted
      && ctx.get('toolExecHosts') === undefined
      && ctx.get('workingDirectory')?.host?.(request.agent.session) !== undefined
      && typeof request.agent?.session?.append === 'function'
    ) {
      request.agent.session.append('workspace-root/change', { cwd })
    }
    return cwd
  })
}
