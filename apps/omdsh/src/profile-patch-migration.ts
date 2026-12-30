/** Retired Profile patch rows and safe startup cleanup for removed experimental integrations. */

import { accessSync, constants, existsSync, readFileSync, statSync } from 'node:fs'
import { withFileLock, writeFileAtomic } from '@deepseek-ai/dsh-atomic-write'
import { isMap, isNode, isScalar, isSeq, parseDocument, type Document, type YAMLMap, type YAMLSeq } from 'yaml'

const JS_TAG = 'tag:yaml.org,2002:js'
const YAML_PARSE_OPTIONS = {
  schema: 'core' as const,
  customTags: [{ tag: JS_TAG, resolve: (value: string) => value }],
}
const FEATURE_MARKER_LINE = /^\s*(?:>>>|<<<)\s+omdsh feature toggles\s+(?:>>>|<<<)\s*$/u

/** Composition rows that earlier omdsh releases shipped for removed experimental integrations. */
export const RETIRED_PROFILE_ROWS: ReadonlySet<string> = new Set([
  'oar-runtimes',
  'tool-subagent-oar',
  'subagent-oar-codex',
  'subagent-oar-claude',
  'subagent-oar-antigravity',
  'subagent-oar-grok',
  'subagent-oar-kimi',
  'subagent-oar-opencode',
  'subagent-oar-pi',
  'exec-host',
  'exec-host-ssh-config',
  'exec-host-policy',
  'tool-exec-host',
  'environment',
  'environment-ssh-config',
  'tool-environment',
  'hook-settings',
  'plugin-market',
  'tool-plugin-market',
])

const MULTIPLEXER_ROW_ID = 'tmux-context'
const LEGACY_MULTIPLEXER_NAME = '@agi-fans/dsh-tui/tmux-settings'
const MULTIPLEXER_SETTINGS_NAME = '@agi-fans/dsh-tui/multiplexer-settings'

type PatchLike = { id?: unknown; name?: unknown; insert?: unknown }

function isRetiredId(id: unknown): id is string {
  return typeof id === 'string' && RETIRED_PROFILE_ROWS.has(id)
}

/**
 * Drop user patches addressed to rows this build no longer ships, including
 * rows nested under `insert`. Used for read-only patch layers and as a
 * defensive in-memory filter; writable files are migrated by
 * {@link migrateRetiredProfileRowsFile} at boot.
 */
export function stripRetiredProfilePatches<T extends PatchLike>(patches: readonly T[]): T[] {
  const kept: T[] = []
  for (const patch of patches) {
    if (isRetiredId(patch.id)) continue
    let current = patch
    if (patch.id === MULTIPLEXER_ROW_ID && patch.name === LEGACY_MULTIPLEXER_NAME) {
      current = { ...patch, name: MULTIPLEXER_SETTINGS_NAME }
    }
    if (Array.isArray(current.insert)) {
      const before = current.insert as readonly T[]
      const filtered = stripRetiredProfilePatches(before)
      if (before.length > 0 && filtered.length === 0) continue
      if (filtered.length !== before.length || filtered.some((item, index) => item !== before[index])) {
        kept.push({ ...current, insert: filtered })
        continue
      }
    }
    kept.push(current)
  }
  return kept
}

function isYamlJsScalar(node: unknown): boolean {
  return isScalar(node) && node.tag === JS_TAG
}

function mapRowId(map: YAMLMap): string | undefined {
  const node = map.get('id', true)
  return isScalar(node) && !isYamlJsScalar(node) && typeof node.value === 'string' ? node.value : undefined
}

function nodeCommentBefore(node: unknown): string | undefined {
  if (!isNode(node)) return undefined
  const comment = node.commentBefore
  return typeof comment === 'string' && comment.trim() !== '' ? comment : undefined
}

function appendComment(existing: unknown, comment: string): string {
  return typeof existing === 'string' && existing.trim() !== '' ? `${comment}\n${existing}` : comment
}

function setNodeCommentBefore(node: unknown, comment: string | undefined): void {
  if (!isNode(node)) return
  if (comment === undefined) delete (node as { commentBefore?: unknown }).commentBefore
  else node.commentBefore = comment
}

function stripFeatureMarkers(comment: unknown): string | undefined {
  if (typeof comment !== 'string') return undefined
  const lines = comment.split('\n').filter(line => !FEATURE_MARKER_LINE.test(line))
  return lines.length === 0 ? undefined : lines.join('\n')
}

/**
 * Delete one sequence item using ConfigEditor's comment transfer rules: the
 * comment above it moves to the next item, stays above an emptied sequence, or
 * follows the remaining items as a trailing comment.
 */
function deleteSeqItem(document: Document, seq: YAMLSeq, index: number, isRoot: boolean, extraComments: readonly string[] = []): void {
  const [item] = seq.items.splice(index, 1)
  const comments: string[] = []
  const own = nodeCommentBefore(item)
  if (own !== undefined) comments.push(own)
  comments.push(...extraComments)
  if (comments.length === 0) return
  const comment = comments.join('\n')
  const next = seq.items[index]
  if (next !== undefined) {
    setNodeCommentBefore(next, appendComment(nodeCommentBefore(next), comment))
    return
  }
  if (seq.items.length === 0) {
    setNodeCommentBefore(seq, appendComment(nodeCommentBefore(seq), comment))
    return
  }
  if (isRoot) document.comment = appendComment(document.comment, comment)
  else setNodeCommentBefore(seq, appendComment(nodeCommentBefore(seq), comment))
}

/**
 * Surgically remove retired top-level/insert patch rows from one YAML document
 * while preserving comments, quoting, key order and `!!js` tags. Re-parses the
 * rendered output before signaling a write so malformed YAML is never emitted.
 */
export function migrateRetiredProfileRowsYaml(source: string): { readonly changed: boolean; readonly output: string } {
  const document = parseDocument(source, YAML_PARSE_OPTIONS)
  if (document.errors.length > 0 || !isSeq(document.contents)) return { changed: false, output: source }
  const root = document.contents
  let changed = false
  const visitSeq = (seq: YAMLSeq, isRoot: boolean): boolean => {
    let changedHere = false
    for (let index = seq.items.length - 1; index >= 0; index--) {
      const item = seq.items[index]
      if (!isMap(item)) continue
      const insert = item.get('insert', true)
      if (isSeq(insert)) {
        const before = insert.items.length
        const nestedChanged = visitSeq(insert, false)
        if (nestedChanged) { changed = true; changedHere = true }
        if (before > 0 && insert.items.length === 0) {
          const nestedComment = nodeCommentBefore(insert)
          deleteSeqItem(document, seq, index, isRoot, nestedComment === undefined ? [] : [nestedComment])
          changed = true
          changedHere = true
        }
        continue
      }
      if (isRetiredId(mapRowId(item))) {
        deleteSeqItem(document, seq, index, isRoot)
        changed = true
        changedHere = true
        continue
      }
      if (mapRowId(item) === MULTIPLEXER_ROW_ID) {
        const name = item.get('name', true)
        if (isScalar(name) && !isYamlJsScalar(name) && name.value === LEGACY_MULTIPLEXER_NAME) {
          name.value = MULTIPLEXER_SETTINGS_NAME
          changed = true
          changedHere = true
        }
      }
    }
    return changedHere
  }
  visitSeq(root, true)
  if (!changed) return { changed: false, output: source }
  if (root.items.length === 0) {
    // An empty root must be a valid empty sequence; remove the managed block
    // markers so [] is never enclosed by a future feature-toggle rewrite.
    const clean = (comment: unknown): string | null => stripFeatureMarkers(comment) ?? null
    document.commentBefore = clean(document.commentBefore)
    document.comment = clean(document.comment)
    root.commentBefore = clean(root.commentBefore)
    root.comment = clean(root.comment)
  }
  const output = String(document)
  const verified = parseDocument(output, YAML_PARSE_OPTIONS)
  if (verified.errors.length > 0 || !isSeq(verified.contents)) return { changed: false, output: source }
  const hasPendingMigration = (seq: YAMLSeq): boolean => seq.items.some(item => {
    if (!isMap(item)) return false
    const id = mapRowId(item)
    if (isRetiredId(id)) return true
    if (id === MULTIPLEXER_ROW_ID) {
      const name = item.get('name', true)
      if (isScalar(name) && !isYamlJsScalar(name) && name.value === LEGACY_MULTIPLEXER_NAME) return true
    }
    const insert = item.get('insert', true)
    return isSeq(insert) && hasPendingMigration(insert)
  })
  if (hasPendingMigration(verified.contents)) return { changed: false, output: source }
  return { changed: true, output }
}

/**
 * Atomically remove retired rows from one writable Profile or home patch file.
 * Callers pass the Profile `package.json` as `lockPath` to serialize with
 * `ConfigEditor.edit()`. Read-only or malformed files stay untouched.
 */
export async function migrateRetiredProfileRowsFile(
  filePath: string,
  options: { readonly lockPath?: string } = {},
): Promise<{ readonly migrated: boolean }> {
  if (!existsSync(filePath)) return { migrated: false }
  let initial: ReturnType<typeof migrateRetiredProfileRowsYaml>
  try {
    initial = migrateRetiredProfileRowsYaml(readFileSync(filePath, 'utf8'))
  } catch {
    return { migrated: false }
  }
  if (!initial.changed) return { migrated: false }
  const lockTarget = options.lockPath ?? filePath
  try {
    return await withFileLock(lockTarget, async () => {
      if (!existsSync(filePath)) return { migrated: false }
      try {
        accessSync(filePath, constants.W_OK)
      } catch {
        return { migrated: false }
      }
      const next = migrateRetiredProfileRowsYaml(readFileSync(filePath, 'utf8'))
      if (!next.changed) return { migrated: false }
      const mode = statSync(filePath).mode & 0o777
      await writeFileAtomic(filePath, next.output, { mode: mode === 0 ? 0o644 : mode })
      return { migrated: true }
    })
  } catch {
    return { migrated: false }
  }
}
