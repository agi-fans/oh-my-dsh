import { mkdtempSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { deduplicateHistory, HistoryStore } from './history-store.ts'

describe('HistoryStore', () => {
  it('round-trips multiline prompts as JSONL', () => {
    const path = join(mkdtempSync(join(tmpdir(), 'omdsh-history-')), 'history.jsonl')
    const store = new HistoryStore(path)
    store.add('one\ntwo')
    expect(store.load()).toEqual(['one\ntwo'])
    expect(readFileSync(path, 'utf8')).toContain('\\n')
  })

  it('deduplicates repeated entries while keeping the newest order', () => {
    const path = join(mkdtempSync(join(tmpdir(), 'omdsh-history-')), 'history.jsonl')
    const store = new HistoryStore(path, 3)
    for (const entry of ['first', 'second', 'third', 'first', 'fourth']) store.add(entry)
    expect(store.load()).toEqual(['third', 'first', 'fourth'])
    expect(deduplicateHistory(['a', 'b', 'a', 'c', 'b'])).toEqual(['a', 'c', 'b'])
  })
})
