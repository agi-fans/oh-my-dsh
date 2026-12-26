import { describe, expect, it, vi } from 'vitest'
import { Context } from '@deepseek-ai/cordis'
import type { Agent } from '@deepseek-ai/dsh-agent'
import Commands from '@deepseek-ai/dsh-commands'
import { SessionId } from '@deepseek-ai/dsh-session'
import SessionStore from '@deepseek-ai/dsh-session-store'
import type { ChangeResult, PluginInstallRequestId } from '@deepseek-ai/dsh-plugin-manager'
import type { ConnectorAccountEntry } from '@deepseek-ai/dsh-client-ui-connector-account/types'
import { createStoredSession } from '../test-support/session.ts'
import type { TuiPrompt, TuiService } from '../definition.ts'
import * as plugins from './plugins.ts'

const changed: ChangeResult = { changed: true, application: 'applied', stage: 'enable', target: 'tool-web', enabled: true }

function accountEntry(buttonConfirm = false): ConnectorAccountEntry {
  const button = {
    label: { en: 'Connect', zh: '连接' },
    command: { kind: 'start' as const, operation: 'connect' },
    ...(buttonConfirm ? { confirm: { title: { en: 'Confirm' }, body: { en: 'Sign out?' }, label: { en: 'Connect' } } } : {}),
  }
  return {
    key: '@deepseek-ai/dsh-feishu', packageName: '@deepseek-ai/dsh-feishu',
    copy: { title: { en: 'Feishu account', zh: '飞书账号' }, hint: { en: 'Account hint' }, activation: { title: { en: 'Activate' }, body: { en: 'Body' }, connect: { en: 'Connect' } } },
    display: { phase: 'disconnected', status: { en: 'Disconnected', zh: '未连接' }, buttons: [button], notes: [] },
  }
}

async function harness(answers: readonly (string | null)[], options: { installed?: boolean; account?: ConnectorAccountEntry; accountRef?: { current?: ConnectorAccountEntry } } = {}) {
  const ctx = new Context()
  await ctx.plugin(SessionStore)
  await ctx.plugin(Commands)
  const requests: TuiPrompt[] = []
  const queue = [...answers]
  const prompt = vi.fn(async (request: TuiPrompt) => { requests.push(request); return queue.shift() ?? null })
  const listBundles = vi.fn(async () => options.installed === true ? [{
    name: '@deepseek-ai/dsh-feishu', official: false, availability: 'profile' as const, enabled: true, installed: true,
    optional: false, removable: true, version: '0.3.0-rc.4', rows: [], overrides: [], installTarget: { spec: '@deepseek-ai/dsh-feishu@0.3.0-rc.4', version: '0.3.0-rc.4' },
  }] : [])
  const installBundle = vi.fn(async (_spec: string, _options: { requestId: PluginInstallRequestId; saveExact?: boolean }) => ({ ...changed, stage: 'install' as const }))
  const inspect = vi.fn(async () => ({ status: 'accepted' as const, kind: 'registry' as const, name: '@deepseek-ai/dsh-feishu', bundle: true, registry: null }))
  const manager = {
    listPlugins: vi.fn(async () => []), setPluginEnabled: vi.fn(), listBundles, setBundleEnabled: vi.fn(async () => changed),
    removeBundle: vi.fn(async () => ({ ...changed, stage: 'remove' as const })), inspect, installBundle, cancelInstall: vi.fn(async () => ({ status: 'cancelled' })),
  }
  const entries = vi.fn(() => {
    const account = options.accountRef?.current ?? options.account
    return account === undefined ? [] : [account]
  })
  const refresh = vi.fn()
  const start = vi.fn(async () => 'op-1')
  const cancel = vi.fn(async () => {})
  const watch = vi.fn(async function* (signal: AbortSignal) {
    yield { accounts: entries() }
    if (!signal.aborted) await new Promise<void>(resolve => { signal.addEventListener('abort', () => resolve(), { once: true }) })
  })
  ctx.provide('pluginManager', manager as never)
  if (options.account !== undefined || options.accountRef !== undefined) ctx.provide('connectorAccounts', { entries, refresh, start, cancel, watch } as never)
  ctx.provide('tui', { prompt, notice: vi.fn(), commandOutput: vi.fn(), copyText: vi.fn(), prefs: () => ({ uiLanguage: 'en' }) } as unknown as TuiService)
  await ctx.plugin(plugins)
  const session = createStoredSession(ctx, SessionId('connectors-test'))
  return { ctx, requests, manager, entries, refresh, start, cancel, watch, agent: { id: session.id, session, status: 'idle', inbox: { nextTurn: [], nextStep: [] } } as unknown as Agent }
}

describe('/plugins connectors', () => {
  it('lists official connectors and installs the selected one at the running release', async () => {
    const h = await harness(['connectors', '@deepseek-ai/dsh-feishu', 'install', 'accept', null, null, null])
    try {
      const result = await h.ctx.commands.execute(h.agent, '/plugins', [], new AbortController().signal)
      expect(result?.result).toEqual({ kind: 'success' })
      expect(h.requests[0]?.options).toContainEqual(expect.objectContaining({ label: 'Connectors', value: 'connectors' }))
      expect(h.requests[1]?.options).toEqual(expect.arrayContaining([
        expect.objectContaining({ label: 'Feishu', value: '@deepseek-ai/dsh-feishu', badge: expect.objectContaining({ label: expect.stringContaining('Not installed'), tone: 'muted' }) }),
      ]))
      expect(h.manager.inspect).toHaveBeenCalledWith('@deepseek-ai/dsh-feishu@0.4.0-alpha.1', undefined, expect.any(AbortSignal))
      expect(h.manager.installBundle).toHaveBeenCalledWith('@deepseek-ai/dsh-feishu@0.4.0-alpha.1', expect.objectContaining({ saveExact: true }))
    } finally { await h.ctx.fiber.dispose() }
  })

  it('shows connector account state and runs account actions from the detail card', async () => {
    const account = accountEntry()
    const h = await harness(['connectors', '@deepseek-ai/dsh-feishu', 'account:0', null, null], { installed: true, account })
    try {
      await h.ctx.commands.execute(h.agent, '/plugins', [], new AbortController().signal)
      const detail = h.requests[2]
      expect(detail?.title).toBe('Feishu')
      expect(detail?.detail).toContain('Feishu account: Disconnected')
      expect(detail?.detail).toContain('Account hint')
      expect(detail?.options).toEqual(expect.arrayContaining([
        expect.objectContaining({ label: 'Connect', value: 'account:0' }),
        expect.objectContaining({ label: 'Disable', value: 'toggle' }),
      ]))
      expect(h.start).toHaveBeenCalledWith('@deepseek-ai/dsh-feishu', 'connect')
      expect(h.watch).toHaveBeenCalled()
    } finally { await h.ctx.fiber.dispose() }
  })

  it('refreshes connector details and link actions when the async account view changes', async () => {
    const state: { current?: ConnectorAccountEntry } = { current: accountEntry() }
    const h = await harness(['connectors', '@deepseek-ai/dsh-feishu', 'account:0', null, null], { installed: true, accountRef: state })
    try {
      await h.ctx.commands.execute(h.agent, '/plugins', [], new AbortController().signal)
      const manage = h.requests.find(request => request.title === 'Feishu' && typeof request.refreshDocument === 'function')
      expect(manage?.refreshDocument).toBeTypeOf('function')
      state.current = {
        ...state.current!,
        operation: { id: 'op-1' as never, authorizationUrl: 'https://example.test/auth' },
      }
      expect(manage?.refreshDocument?.()).toContain('https://example.test/auth')
      expect(manage?.refreshOptions?.().some(option => option.value === 'open-link')).toBe(true)
      expect(manage?.refreshOptions?.().some(option => option.value === 'copy-link')).toBe(true)
    } finally { await h.ctx.fiber.dispose() }
  })
})
