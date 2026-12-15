/** TUI-owned connector account registry over the published Harness account contract. */
import { Service } from '@deepseek-ai/cordis'
import type { Context } from '@deepseek-ai/cordis'
import type {
  AnyConnectorAccountView,
  ConnectorAccountEntry,
  ConnectorAccountRegistration,
  ConnectorAccountsView,
  ConnectorOperationId,
  ConnectorOperationKindOf,
} from '@deepseek-ai/dsh-client-ui-connector-account/types'

interface Registered {
  readonly packageName: string | undefined
  readonly entry: () => ConnectorAccountEntry
  readonly refresh: () => void
  readonly start: (operation: string) => ConnectorOperationId | Promise<ConnectorOperationId>
  readonly cancel: (id: ConnectorOperationId) => Promise<void>
}

function registeredOf<View extends AnyConnectorAccountView>(registration: ConnectorAccountRegistration<View>): Registered {
  const { key, packageName, source, operations, copy, present } = registration
  return {
    packageName,
    entry: () => {
      const view = source.snapshot()
      const { operation, result } = view
      const notice = result?.outcome === 'succeeded' ? operations.find(candidate => candidate.kind === result.kind)?.notice : undefined
      return {
        key, ...(packageName === undefined ? {} : { packageName }), copy, display: present(view),
        ...(operation === undefined ? {} : {
          operation: {
            id: operation.id, ...(operation.authorizationUrl === undefined ? {} : { authorizationUrl: operation.authorizationUrl }),
          },
        }),
        ...(result === undefined ? {} : { result: { id: result.id, ...(notice === undefined ? {} : { notice }) } }),
      }
    },
    refresh: () => { source.refresh() },
    start: (operation) => {
      const kind = operations.find(candidate => candidate.kind === operation)?.kind
      if (kind === undefined) throw new Error(`connectorAccounts: ${key} has no page operation ${operation}`)
      return source.start(kind as ConnectorOperationKindOf<View>)
    },
    cancel: id => source.cancel(id),
  }
}

/** Holds registered connector accounts and serves them to the terminal Plugins surface. */
export default class ConnectorAccounts extends Service {
  private readonly accounts = new Map<string, Registered>()
  private readonly listeners = new Set<() => void>()
  private readonly lifetime = new AbortController()
  private subscribers = 0

  constructor(ctx: Context) {
    super(ctx, 'connectorAccounts')
    ctx.effect(() => () => { this.lifetime.abort(new Error('connectorAccounts: registry disposed')) })
  }

  /**
   * Show one connector account for as long as the returned disposer has not run.
   * @param registration - the account key, owning bundle, source, operations, copy, and presentation.
   * @returns an idempotent disposer that withdraws the account.
   */
  register<View extends AnyConnectorAccountView>(registration: ConnectorAccountRegistration<View>): () => void {
    const { key, packageName } = registration
    if (this.accounts.has(key)) throw new Error(`connectorAccounts: ${key} is already registered`)
    if (packageName !== undefined && [...this.accounts.values()].some(account => account.packageName === packageName)) {
      throw new Error(`connectorAccounts: ${packageName} already has an account`)
    }
    const registered = registeredOf(registration)
    this.accounts.set(key, registered)
    const stop = registration.source.observe(() => { this.changed() })
    if (this.subscribers > 0) registration.source.refresh()
    this.changed()
    let active = true
    return () => {
      if (!active) return
      active = false
      stop()
      this.accounts.delete(key)
      this.changed()
    }
  }

  /** Current account entries without starting checks. */
  entries(): readonly ConnectorAccountEntry[] {
    return [...this.accounts.values()].map(account => account.entry())
  }

  /** Refresh every registered account without starting an operation. */
  refresh(): void {
    for (const account of this.accounts.values()) account.refresh()
  }

  /**
   * Follow every registered account, refreshing each on subscription.
   * @param signal - observation lifetime; disposal also ends the stream.
   * @returns the current accounts, then each changed set, coalescing changes.
   */
  async *watch(signal: AbortSignal): AsyncIterable<ConnectorAccountsView> {
    const combined = AbortSignal.any([signal, this.lifetime.signal])
    let wake = Promise.withResolvers<void>()
    let changed = true
    const notify = (): void => { changed = true; wake.resolve() }
    this.listeners.add(notify)
    combined.addEventListener('abort', notify, { once: true })
    this.subscribers += 1
    try {
      for (const account of this.accounts.values()) account.refresh()
      for (;;) {
        if (!changed) await wake.promise
        if (combined.aborted) break
        wake = Promise.withResolvers<void>()
        changed = false
        yield { accounts: [...this.accounts.values()].map(account => account.entry()) }
      }
    } finally {
      this.subscribers -= 1
      this.listeners.delete(notify)
      combined.removeEventListener('abort', notify)
    }
  }

  /**
   * Start one registered page operation.
   * @param key - the account key.
   * @param operation - the account operation name.
   * @returns the started operation identity.
   */
  async start(key: string, operation: string): Promise<ConnectorOperationId> {
    return await this.account(key).start(operation)
  }

  /**
   * Cancel one cancellable operation and wait for it to settle.
   * @param key - the account key.
   * @param id - the operation to cancel.
   */
  cancel(key: string, id: ConnectorOperationId): Promise<void> {
    return this.account(key).cancel(id)
  }

  private account(key: string): Registered {
    const account = this.accounts.get(key)
    if (account === undefined) throw new Error(`connectorAccounts: ${key} is not registered`)
    return account
  }

  private changed(): void {
    for (const notify of this.listeners) notify()
  }
}

/** Read the connector account registry without widening the Context property for other plugins. */
export function connectorAccountsOf(ctx: Context): ConnectorAccounts | undefined {
  return ctx.get('connectorAccounts' as never) as ConnectorAccounts | undefined
}

/** Resolve one localized connector label for the terminal's active language. */
export function connectorText(value: string | Readonly<Record<string, string>>, language: string): string {
  if (typeof value === 'string') return value
  const key = language === 'zh-CN' ? 'zh' : 'en'
  return value[key] ?? value['en'] ?? Object.values(value)[0] ?? ''
}
