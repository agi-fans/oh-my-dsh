/** Durable JSONL input history shared across omdsh processes. */

import { appendFileSync, mkdirSync, readFileSync } from 'node:fs'
import { dirname } from 'node:path'

/** Deduplicate history entries, keeping only the most recent occurrence of each. */
export function deduplicateHistory(entries: readonly string[], limit = 1000): string[] {
  const seen = new Set<string>()
  const unique: string[] = []
  for (let i = entries.length - 1; i >= 0; i--) {
    const entry = entries[i]!
    if (seen.has(entry)) continue
    seen.add(entry)
    unique.push(entry)
    if (unique.length >= limit) break
  }
  return unique.reverse()
}

export class HistoryStore {
  constructor(readonly path: string, readonly limit = 1000) {}

  load(): string[] {
    try {
      const parsed = readFileSync(this.path, 'utf8').split('\n').filter(Boolean)
        .flatMap((line) => {
          try {
            const value: unknown = JSON.parse(line)
            return typeof value === 'string' ? [value] : []
          } catch { return [] }
        })
      return deduplicateHistory(parsed, this.limit)
    } catch { return [] }
  }

  add(text: string): void {
    try {
      mkdirSync(dirname(this.path), { recursive: true })
      appendFileSync(this.path, JSON.stringify(text) + '\n', { encoding: 'utf8', mode: 0o600 })
    } catch { /* convenience state must not break input in a read-only home */ }
  }
}
