import { describe, expect, it, vi } from 'vitest'
import { Context } from '@deepseek-ai/cordis'
import type {
  ConnectorAccountDisplay,
  ConnectorAccountRegistration,
  ConnectorAccountSource,
  ConnectorAccountView,
  ConnectorOperationId,
} from '@deepseek-ai/dsh-client-ui-connector-account/types'
import ConnectorAccounts, { connectorAccountsOf, connectorText } from './connector-accounts.ts'

type Kinds = 'connect'
type Phases = 'idle' | 'waiting'

function setup() {
  let view: ConnectorAccountView<{ name: string }, Kinds, Phases> = { account: { name: 'demo' } }
  const listeners = new Set<() => void>()
  const notify = (): void => { for (const listener of listeners) listener() }
  let refreshes = 0
  const start = vi.fn(async (): Promise<ConnectorOperationId> => {
    view = { ...view, operation: { id: 'op-1' as ConnectorOperationId, kind: 'connect', phase: 'waiting', cancellable: true, authorizationUrl: 'https://example.test/auth' } }
    notify()
    return 'op-1' as ConnectorOperationId
  })
  const cancel = vi.fn(async (): Promise<void> => {
    view = { ...view, operation: undefined, result: { id: 'op-1' as ConnectorOperationId, kind: 'connect', outcome: 'cancelled' } }
    notify()
  })
  const source: ConnectorAccountSource<ConnectorAccountView<{ name: string }, Kinds, Phases>> = {
    snapshot: () => view,
    observe: listener => { listeners.add(listener); return () => listeners.delete(listener) },
    refresh: () => { refreshes += 1 },
    start,
    cancel,
  }
  const copy = {
    title: { en: 'Demo account' },
    hint: { en: 'Demo hint' },
    activation: { title: { en: 'Connect demo' }, body: { en: 'Connect body' }, connect: { en: 'Connect' } },
  }
  const present = (value: ConnectorAccountView<{ name: string }, Kinds, Phases>): ConnectorAccountDisplay => ({
    phase: value.operation === undefined ? 'disconnected' : 'connecting',
    status: { en: value.account.name },
    ...(value.operation === undefined ? {} : { badge: { en: 'Connecting' } }),
    buttons: [{ label: { en: 'Connect' }, command: { kind: 'start', operation: 'connect' } }],
    notes: [],
  })
  const registration: ConnectorAccountRegistration<ConnectorAccountView<{ name: string }, Kinds, Phases>> = {
    key: 'demo', packageName: '@demo/connector', source,
    operations: [{ kind: 'connect', notice: { en: 'Connected' } }],
    copy, present,
  }
  return { registration, start, cancel, notify, getView: () => view, refreshes: () => refreshes, setView: (next: ConnectorAccountView<{ name: string }, Kinds, Phases>) => { view = next; notify() } }
}

describe('connector account registry', () => {
  it('registers, presents, watches, starts, cancels, and withdraws an account', async () => {
    const ctx = new Context()
    await ctx.plugin(ConnectorAccounts)
    const accounts = connectorAccountsOf(ctx)!
    expect(accounts).toBeInstanceOf(ConnectorAccounts)
    const h = setup()
    const dispose = accounts.register(h.registration)
    expect(accounts.entries()).toEqual([expect.objectContaining({
      key: 'demo', packageName: '@demo/connector',
      display: expect.objectContaining({ phase: 'disconnected', status: { en: 'demo' } }),
      copy: h.registration.copy,
    })])

    const iterator = accounts.watch(new AbortController().signal)[Symbol.asyncIterator]()
    const first = await iterator.next()
    expect(h.refreshes()).toBe(1)
    expect(first.value?.accounts).toHaveLength(1)

    await accounts.start('demo', 'connect')
    expect(h.start).toHaveBeenCalledWith('connect')
    expect(accounts.entries()[0]?.operation).toEqual({ id: 'op-1', authorizationUrl: 'https://example.test/auth' })
    await accounts.cancel('demo', 'op-1' as ConnectorOperationId)
    expect(h.cancel).toHaveBeenCalledWith('op-1')
    expect(accounts.entries()[0]?.result).toEqual({ id: 'op-1' })

    h.setView({ account: { name: 'demo' }, result: { id: 'op-2' as ConnectorOperationId, kind: 'connect', outcome: 'succeeded' } })
    expect(accounts.entries()[0]?.result).toEqual({ id: 'op-2', notice: { en: 'Connected' } })

    await expect(accounts.start('demo', 'missing')).rejects.toThrow('has no page operation')
    expect(() => accounts.register({ ...h.registration, key: 'other' })).toThrow('already has an account')
    expect(() => accounts.register({ ...h.registration, packageName: '@demo/other' })).toThrow('already registered')

    dispose()
    expect(accounts.entries()).toEqual([])
    dispose()
    await ctx.fiber.dispose()
  })

  it('resolves localized connector copy with an English fallback', () => {
    expect(connectorText({ en: 'Status', zh: '状态' }, 'zh-CN')).toBe('状态')
    expect(connectorText({ en: 'Status', zh: '状态' }, 'en')).toBe('Status')
    expect(connectorText('literal', 'zh-CN')).toBe('literal')
  })
})
