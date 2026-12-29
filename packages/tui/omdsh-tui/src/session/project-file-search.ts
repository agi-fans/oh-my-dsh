/** Cached project-file discovery and fuzzy ranking for composer `@query`. */

import { execFile } from 'node:child_process'
import { opendir } from 'node:fs/promises'
import path from 'node:path'
import { subsequencePenaltyLower } from '../input/fuzzy-search.ts'

const DEFAULT_CACHE_TTL_MS = 10_000
const DEFAULT_MAX_RESULTS = 100
const MAX_WALK_ENTRIES = 200_000
const FALLBACK_SKIPPED_DIRECTORIES = new Set(['.git', '.hg', '.svn', 'node_modules'])

/** One project-relative path returned by the asynchronous file index. */
export interface ProjectPathEntry {
  path: string
  directory: boolean
}

/** Recursive project-file search used by `@query`. */
export type PathSearcher = (
  root: string,
  query: string,
  options?: { signal?: AbortSignal; maxResults?: number },
) => Promise<readonly ProjectPathEntry[]>

export type ProjectPathLoader = (root: string, signal?: AbortSignal) => Promise<readonly ProjectPathEntry[]>

function abortError(): Error {
  const error = new Error('Project file search aborted')
  error.name = 'AbortError'
  return error
}

function throwIfAborted(signal?: AbortSignal): void {
  if (signal?.aborted === true) throw abortError()
}

function normalizedRelativePath(value: string): string | undefined {
  const normalized = value.replaceAll('\\', '/').replace(/^\.\//u, '').replace(/\/+$/u, '')
  if (normalized === '' || normalized.startsWith('/') || normalized === '..' || normalized.startsWith('../')) return undefined
  if (normalized.split('/').includes('.git')) return undefined
  return normalized
}

function indexedGitPaths(stdout: string): ProjectPathEntry[] {
  const entries = new Map<string, boolean>()
  for (const value of stdout.split('\0')) {
    const file = normalizedRelativePath(value)
    if (file === undefined) continue
    entries.set(file, false)
    const parts = file.split('/')
    for (let index = 1; index < parts.length; index += 1) {
      entries.set(parts.slice(0, index).join('/'), true)
    }
  }
  return [...entries].map(([entryPath, directory]) => ({
    path: directory ? entryPath + '/' : entryPath,
    directory,
  }))
}

async function gitProjectPaths(root: string, signal?: AbortSignal): Promise<ProjectPathEntry[] | undefined> {
  throwIfAborted(signal)
  return new Promise((resolve, reject) => {
    const options = {
      cwd: root,
      encoding: 'utf8' as const,
      maxBuffer: 32 * 1024 * 1024,
      ...(signal === undefined ? {} : { signal }),
    }
    execFile(
      'git',
      ['ls-files', '--cached', '--others', '--exclude-standard', '-z'],
      options,
      (error, stdout) => {
        if (signal?.aborted === true) {
          reject(abortError())
          return
        }
        if (error !== null) {
          resolve(undefined)
          return
        }
        resolve(indexedGitPaths(stdout))
      },
    )
  })
}

async function walkedProjectPaths(root: string, signal?: AbortSignal): Promise<ProjectPathEntry[]> {
  const entries: ProjectPathEntry[] = []
  const pending = ['']
  while (pending.length > 0 && entries.length < MAX_WALK_ENTRIES) {
    throwIfAborted(signal)
    const relativeDir = pending.shift() ?? ''
    let directory
    try {
      directory = await opendir(path.join(root, relativeDir))
    } catch {
      continue
    }
    for await (const entry of directory) {
      throwIfAborted(signal)
      if (entry.name === '.git') continue
      if (entry.isDirectory() && FALLBACK_SKIPPED_DIRECTORIES.has(entry.name)) continue
      const relative = (relativeDir === '' ? entry.name : relativeDir + '/' + entry.name).replaceAll('\\', '/')
      if (entry.isDirectory()) {
        entries.push({ path: relative + '/', directory: true })
        pending.push(relative)
      } else {
        entries.push({ path: relative, directory: false })
      }
      if (entries.length >= MAX_WALK_ENTRIES) break
    }
  }
  return entries
}

/** Load files tracked or visible to Git; fall back to a bounded async walk. */
export async function loadProjectPaths(root: string, signal?: AbortSignal): Promise<readonly ProjectPathEntry[]> {
  const git = await gitProjectPaths(root, signal)
  if (git !== undefined) return git
  return walkedProjectPaths(root, signal)
}

interface PreparedPathEntry {
  readonly entry: ProjectPathEntry
  readonly lower: string
  readonly basename: string
  readonly stem: string
  readonly depth: number
  readonly segments: number
}

const preparedIndexCache = new WeakMap<readonly ProjectPathEntry[], readonly PreparedPathEntry[]>()

function prepareEntries(entries: readonly ProjectPathEntry[]): readonly PreparedPathEntry[] {
  const cached = preparedIndexCache.get(entries)
  if (cached !== undefined) return cached
  const prepared: PreparedPathEntry[] = []
  for (let i = 0; i < entries.length; i += 1) {
    const raw = entries[i]!
    const entryPath = normalizedRelativePath(raw.path)
    if (entryPath === undefined) continue
    const lower = entryPath.toLowerCase()
    let slashes = 0
    let lastSlash = -1
    for (let j = 0; j < lower.length; j += 1) {
      if (lower.charCodeAt(j) === 0x2f) {
        slashes += 1
        lastSlash = j
      }
    }
    const basename = lastSlash === -1 ? lower : lower.slice(lastSlash + 1)
    const dot = basename.lastIndexOf('.')
    const stem = dot > 0 ? basename.slice(0, dot) : basename
    prepared.push({
      entry: { path: raw.directory ? entryPath + '/' : entryPath, directory: raw.directory },
      lower,
      basename,
      stem,
      depth: slashes,
      segments: slashes + 1,
    })
  }
  preparedIndexCache.set(entries, prepared)
  return prepared
}

function scorePreparedPath(needle: string, item: PreparedPathEntry, maxScore: number): number | undefined {
  if (needle === '') {
    const score = item.segments * 10
    return score > maxScore ? undefined : score
  }
  const { lower, basename, stem, depth } = item
  const depthPenalty = depth * 2
  // Keep exact names, exact stems, and prefix matches in one shallow-first top
  // tier so `@dev` ranks root `Development/` before a deep `DEV.md`.
  if (basename.startsWith(needle)) {
    const kindPenalty = basename === needle ? 0 : stem === needle ? 1 : 2 + Math.min(900, basename.length - needle.length)
    const score = Math.min(depth, 50) * 1000 + kindPenalty
    return score > maxScore ? undefined : score
  }
  if (maxScore < 100_000) return undefined
  const basenameContains = basename.indexOf(needle)
  if (basenameContains >= 0) {
    const score = 100_000 + basenameContains + depthPenalty
    return score > maxScore ? undefined : score
  }
  if (maxScore < 200_000) return undefined
  const targetContains = lower.indexOf(needle)
  if (targetContains >= 0) {
    const score = 200_000 + targetContains + depthPenalty
    return score > maxScore ? undefined : score
  }
  if (maxScore < 300_000) return undefined
  const basenameFuzzy = subsequencePenaltyLower(needle, basename)
  if (basenameFuzzy !== undefined) {
    const score = 300_000 + basenameFuzzy + depthPenalty
    return score > maxScore ? undefined : score
  }
  if (maxScore < 400_000) return undefined
  const pathFuzzy = subsequencePenaltyLower(needle, lower)
  if (pathFuzzy !== undefined) {
    const score = 400_000 + pathFuzzy + depthPenalty
    return score > maxScore ? undefined : score
  }
  return undefined
}

/** Lower scores are better; undefined means the query does not match. */
export function fuzzyProjectPathScore(query: string, candidate: string): number | undefined {
  const needle = query.trim().toLowerCase().replaceAll('\\', '/')
  const lower = candidate.toLowerCase().replaceAll('\\', '/').replace(/\/$/u, '')
  let slashes = 0
  let lastSlash = -1
  for (let i = 0; i < lower.length; i += 1) {
    if (lower.charCodeAt(i) === 0x2f) {
      slashes += 1
      lastSlash = i
    }
  }
  const basename = lastSlash === -1 ? lower : lower.slice(lastSlash + 1)
  const dot = basename.lastIndexOf('.')
  const stem = dot > 0 ? basename.slice(0, dot) : basename
  return scorePreparedPath(needle, {
    entry: { path: candidate, directory: false },
    lower,
    basename,
    stem,
    depth: slashes,
    segments: slashes + 1,
  }, Number.POSITIVE_INFINITY)
}

interface RankedHit {
  readonly entry: ProjectPathEntry
  readonly score: number
  readonly segments: number
}

function compareRanked(left: RankedHit, right: RankedHit): number {
  return left.score - right.score
    || Number(right.entry.directory) - Number(left.entry.directory)
    || left.segments - right.segments
    || left.entry.path.localeCompare(right.entry.path)
}

/** Rank a stable project index for one live query using bounded top-K selection. */
export function rankProjectPaths(
  entries: readonly ProjectPathEntry[],
  query: string,
  maxResults = DEFAULT_MAX_RESULTS,
): ProjectPathEntry[] {
  if (maxResults <= 0 || entries.length === 0) return []
  const prepared = prepareEntries(entries)
  const needle = query.trim().toLowerCase().replaceAll('\\', '/')

  // Maintain a max-heap of size <= maxResults (worst retained element at index 0)
  // so candidates worse than the K-th best skip sorting and fuzzy scoring.
  const heap: RankedHit[] = []
  const siftUp = (index: number): void => {
    let cur = index
    while (cur > 0) {
      const parent = (cur - 1) >> 1
      if (compareRanked(heap[cur]!, heap[parent]!) <= 0) break
      const tmp = heap[cur]!
      heap[cur] = heap[parent]!
      heap[parent] = tmp
      cur = parent
    }
  }
  const siftDown = (index: number): void => {
    let cur = index
    const len = heap.length
    for (;;) {
      const left = cur * 2 + 1
      const right = left + 1
      let largest = cur
      if (left < len && compareRanked(heap[left]!, heap[largest]!) > 0) largest = left
      if (right < len && compareRanked(heap[right]!, heap[largest]!) > 0) largest = right
      if (largest === cur) break
      const tmp = heap[cur]!
      heap[cur] = heap[largest]!
      heap[largest] = tmp
      cur = largest
    }
  }

  for (let i = 0; i < prepared.length; i += 1) {
    const item = prepared[i]!
    const worstScore = heap.length < maxResults ? Number.POSITIVE_INFINITY : heap[0]!.score
    const score = scorePreparedPath(needle, item, worstScore)
    if (score === undefined) continue
    const hit: RankedHit = { entry: item.entry, score, segments: item.segments }
    if (heap.length < maxResults) {
      heap.push(hit)
      siftUp(heap.length - 1)
    } else if (compareRanked(hit, heap[0]!) < 0) {
      heap[0] = hit
      siftDown(0)
    }
  }

  heap.sort(compareRanked)
  return heap.map(result => result.entry)
}

/** Per-TUI project index cache; search remains asynchronous and cancellable. */
export class ProjectFileSearch {
  readonly #cache = new Map<string, { expiresAt: number; entries: readonly ProjectPathEntry[] }>()
  readonly #loader: ProjectPathLoader
  readonly #cacheTtlMs: number

  constructor(loader: ProjectPathLoader = loadProjectPaths, cacheTtlMs = DEFAULT_CACHE_TTL_MS) {
    this.#loader = loader
    this.#cacheTtlMs = cacheTtlMs
  }

  readonly search: PathSearcher = async (root, query, options = {}) => {
    throwIfAborted(options.signal)
    const cacheKey = path.resolve(root)
    const now = Date.now()
    const cached = this.#cache.get(cacheKey)
    let entries: readonly ProjectPathEntry[]
    if (cached !== undefined && cached.expiresAt >= now) {
      entries = cached.entries
    } else {
      entries = await this.#loader(cacheKey, options.signal)
      throwIfAborted(options.signal)
      this.#cache.set(cacheKey, { entries, expiresAt: Date.now() + this.#cacheTtlMs })
    }
    return rankProjectPaths(entries, query, options.maxResults ?? DEFAULT_MAX_RESULTS)
  }

  invalidate(root?: string): void {
    if (root === undefined) this.#cache.clear()
    else this.#cache.delete(path.resolve(root))
  }
}
