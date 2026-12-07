import { createHash } from 'node:crypto'
import { mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, expect, it, vi } from 'vitest'
import { PendingInputs } from './pending-inputs.ts'
import * as json from './json-file.ts'

const directories: string[] = []
afterEach(() => {
  vi.restoreAllMocks()
  for (const directory of directories.splice(0)) rmSync(directory, { recursive: true, force: true })
})
function fixture() {
  const root = mkdtempSync(join(tmpdir(), 'omdsh-pending-'))
  directories.push(root)
  const error = vi.fn()
  const open = () => new PendingInputs(root, error)
  return { root, error, open }
}

it('retains uncertain admission until the matching Harness identity is reconciled', () => {
  const f = fixture(), pending = f.open()
  const submission = { text: 'once', images: [] }
  pending.take(submission, 'a')
  pending.prepare(submission, 'accepted-id')
  const recovered = f.open()
  recovered.reconcile('b', new Set(['accepted-id']))
  expect(recovered.session('a').queued).toHaveLength(1)
  recovered.reconcile('a', new Set(['other-id']))
  expect(recovered.session('a').queued).toHaveLength(1)
  recovered.reconcile('a', new Set(['accepted-id']))
  expect(f.open().session('a').queued).toEqual([])
})

it('keeps private recovery files outside any path selected by session identifiers', () => {
  const f = fixture(), pending = f.open()
  const id = '../../elsewhere', submission = { text: '!a shell command', images: [] }
  pending.session(id).queued.push(submission)
  pending.flush(id)
  const files = readdirSync(f.root)
  expect(files).toEqual([createHash('sha256').update(id).digest('hex') + '.json'])
  if (process.platform !== 'win32') expect(statSync(join(f.root, files[0]!)).mode & 0o777).toBe(0o600)
  expect(f.open().session(id).queued).toEqual([submission])
  expect(f.open().receipt(submission)).toBeUndefined()
})

it('leaves a damaged recovery file intact and reports it once', () => {
  const f = fixture(), pending = f.open()
  pending.take({ text: 'kept', images: [] }, 'a')
  const path = join(f.root, readdirSync(f.root)[0]!)
  const raw = JSON.parse(readFileSync(path, 'utf8'))
  raw.entries[0].submission.images = [{ mediaType: 'image/png', data: 'broken!' }]
  const damaged = JSON.stringify(raw)
  writeFileSync(path, damaged)
  const next = f.open()
  expect(next.session('a').queued).toEqual([])
  next.flush('a'); next.flush('a')
  expect(readFileSync(path, 'utf8')).toBe(damaged)
  expect(f.error).toHaveBeenCalledOnce()
})

it('retries a failed save without recursive error reports and skips unchanged input', () => {
  const f = fixture(), pending = f.open()
  const write = vi.spyOn(json, 'writeJsonAtomic').mockImplementation(() => { throw new Error('disk full') })
  // A terminal error notice paints another frame and attempts another flush.
  f.error.mockImplementation(() => pending.flush('a'))
  pending.take({ text: 'keep', images: [] }, 'a')
  pending.flush('a')
  expect(f.error).toHaveBeenCalledOnce()
  write.mockRestore()
  const saved = vi.spyOn(json, 'writeJsonAtomic')
  pending.flush('a'); pending.flush('a')
  expect(saved).toHaveBeenCalledOnce()
  expect(f.open().session('a').queued[0]?.text).toBe('keep')
})

it('preserves entries as recovered without messageId so reconcile never deletes them', () => {
  const f = fixture(), pending = f.open()
  const recovered = { text: 'kept follow-up', images: [], literal: true, delivery: 'queue' as const }
  pending.preserve('a', recovered)
  expect(pending.receipt(recovered)).toMatchObject({ sessionId: 'a', recovered: true, origin: 'inbox' })
  expect(pending.receipt(recovered)?.messageId).toBeUndefined()

  const reopened = f.open()
  reopened.reconcile('a', new Set(['some-accepted-id']))
  expect(reopened.session('a').queued).toEqual([recovered])
  expect(f.open().session('a').queued).toEqual([recovered])
})

it('rolls back preserveMany when disk persistence fails and deduplicates origin inbox against activeInboxIds', () => {
  const f = fixture(), pending = f.open()
  const first = { text: 'steer one', images: [], literal: true, delivery: 'steer' as const }
  const second = { text: 'queue two', images: [], literal: true, delivery: 'queue' as const }

  const write = vi.spyOn(json, 'writeJsonAtomic').mockImplementation(() => { throw new Error('EACCES: read-only') })
  expect(pending.preserveMany('a', [
    { submission: first, messageId: 'msg-1' },
    { submission: second, messageId: 'msg-2' },
  ])).toBe(false)
  expect(pending.session('a').queued).toEqual([])
  expect(pending.receipt(first)).toBeUndefined()
  expect(pending.receipt(second)).toBeUndefined()
  write.mockRestore()

  expect(pending.preserveMany('a', [
    { submission: first, messageId: 'msg-1' },
    { submission: second, messageId: 'msg-2' },
  ])).toBe(true)
  expect(pending.receipt(first)).toMatchObject({ sessionId: 'a', recovered: true, origin: 'inbox', messageId: 'msg-1' })

  // A normal switch cancels Harness inbox: activeInboxIds is empty, so both stay despite accepted log records.
  const normalSwitch = f.open()
  normalSwitch.reconcile('a', new Set(['msg-1', 'msg-2']), new Set())
  expect(normalSwitch.session('a').queued.map(item => item.text)).toEqual(['steer one', 'queue two'])

  // A mid-switch crash leaves msg-1 still live in Harness inbox: activeInboxIds drops only msg-1.
  const crashedSwitch = f.open()
  crashedSwitch.reconcile('a', new Set(['msg-1', 'msg-2']), new Set(['msg-1']))
  expect(crashedSwitch.session('a').queued.map(item => item.text)).toEqual(['queue two'])
})

it('demotes unconfirmed sending entries into queued recovered recovery via retain and clears them once accepted', () => {
  const f = fixture(), pending = f.open()
  const submission = { text: 'unflushed prompt', images: [] }
  pending.take(submission, 'a')
  pending.prepare(submission, 'msg-unflushed')
  pending.retain(submission)

  expect(pending.session('a').sending.has(submission)).toBe(false)
  expect(pending.session('a').queued).toEqual([submission])
  expect(pending.receipt(submission)).toMatchObject({
    sessionId: 'a',
    recovered: true,
    messageId: 'msg-unflushed',
  })

  pending.reconcile('a', new Set(['other']))
  expect(pending.session('a').queued).toEqual([submission])
  pending.reconcile('a', new Set(['msg-unflushed']))
  expect(f.open().session('a').queued).toEqual([])
})

it('upgrades matching unpersisted send receipts to origin inbox on preserveMany and rolls back on flush failure', () => {
  const f = fixture(), pending = f.open()
  const submission = { text: 'switch after flush failure', images: [] }
  pending.take(submission, 'a')
  pending.prepare(submission, 'msg-switch')
  pending.retain(submission)

  const switchedCopy = { text: 'switch after flush failure', images: [], literal: true, delivery: 'queue' as const }
  const write = vi.spyOn(json, 'writeJsonAtomic').mockImplementation(() => { throw new Error('ENOSPC') })
  expect(pending.preserveMany('a', [{ submission: switchedCopy, messageId: 'msg-switch' }])).toBe(false)
  expect(pending.receipt(submission)?.origin).toBeUndefined()
  write.mockRestore()

  expect(pending.preserveMany('a', [{ submission: switchedCopy, messageId: 'msg-switch' }])).toBe(true)
  expect(pending.session('a').queued).toEqual([submission])
  expect(pending.receipt(submission)).toMatchObject({
    sessionId: 'a',
    recovered: true,
    origin: 'inbox',
    messageId: 'msg-switch',
  })

  // Later /resume sees historical accepted log event with empty live inbox and must still keep it.
  const reopened = f.open()
  reopened.reconcile('a', new Set(['msg-switch']), new Set())
  expect(reopened.session('a').queued.map(item => item.text)).toEqual(['switch after flush failure'])
})
