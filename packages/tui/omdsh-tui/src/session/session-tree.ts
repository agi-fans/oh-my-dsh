import type { SessionEvent } from '@deepseek-ai/dsh-session'
import { blocksText } from './content-text.ts'
import { conversationTurns, type ConversationTurn } from './conversation-turns.ts'
import { uiTextScoped, type UiLanguage } from '../locale/index.ts'

const KNOWN_OUTCOMES = new Set(['completed', 'aborted', 'blocked', 'error', 'max-tokens', 'interrupted', 'forked', 'unfinished'])

export interface SessionTreeBranch {
  id: string
  parentId?: string
  inheritedEventCount: number
  events: readonly SessionEvent[]
  title?: string
  agentPreset?: string
}

export interface SessionTreeNode {
  id: string
  parentId?: string
  sessionId: string
  kind: 'branch' | 'turn'
  messageIndex?: number
  turn?: number
  label: string
  preview: string
  /** The previews here are markdown, so the reader renders them as such. */
  previewFormat: 'markdown'
  description: string
  current: boolean
}

/** Select the current conversation's ancestors and forks, excluding unrelated roots. */
export function sessionTreeFamily(branches: readonly Pick<SessionTreeBranch, 'id' | 'parentId'>[], currentId: string): Set<string> {
  const byId = new Map(branches.map(branch => [branch.id, branch]))
  let root = currentId
  const ancestors = new Set<string>()
  while (!ancestors.has(root)) {
    ancestors.add(root)
    const parent = byId.get(root)?.parentId
    if (parent === undefined || !byId.has(parent) || ancestors.has(parent)) break
    root = parent
  }
  const family = new Set([root])
  const children = new Map<string, string[]>()
  for (const branch of branches) {
    if (branch.parentId === undefined) continue
    const siblings = children.get(branch.parentId) ?? []
    siblings.push(branch.id)
    children.set(branch.parentId, siblings)
  }
  const pending = [root]
  for (let at = 0; at < pending.length; at++) {
    for (const id of children.get(pending[at]!) ?? []) {
      if (family.has(id)) continue
      family.add(id)
      pending.push(id)
    }
  }
  return family
}

/** Project immutable Harness fork prefixes into Turn nodes without repeating inherited turns. */
export function buildSessionTree(branches: readonly SessionTreeBranch[], currentId: string, language: UiLanguage = 'en'): SessionTreeNode[] {
  const t = (text: string, values?: Readonly<Record<string, string | number>>): string => uiTextScoped(language, 'session-tree', text, values)
  const previewOf = (turn: Pick<ConversationTurn, 'preview' | 'imageOnly' | 'imageCount'>): string =>
    turn.imageOnly ? (turn.imageCount === 1 ? t('Image') : t('{count} images', { count: turn.imageCount })) : turn.preview
  const family = sessionTreeFamily(branches, currentId)
  const byId = new Map(branches.filter(branch => family.has(branch.id)).map(branch => [branch.id, branch]))
  const nodes: SessionTreeNode[] = []
  const anchors = new Map<string, { at: number; id: string }[]>()
  const visiting = new Set<string>()
  const add = (branch: SessionTreeBranch): void => {
    if (anchors.has(branch.id) || visiting.has(branch.id)) return
    visiting.add(branch.id)
    const parent = branch.parentId === undefined ? undefined : byId.get(branch.parentId)
    if (parent !== undefined) add(parent)
    const cut = parent === undefined ? 0 : Math.max(0, branch.inheritedEventCount)
    const inherited = parent === undefined ? [] : (anchors.get(parent.id) ?? []).filter(anchor => anchor.at < cut)
    const branchId = `session:${branch.id}`
    const turns = conversationTurns(branch.events)
    const own = turns.filter(turn => turn.messageIndex >= cut)
    const title = branch.title ?? (own[0] === undefined ? undefined : previewOf(own[0]))
      ?? (turns[0] === undefined ? undefined : previewOf(turns[0])) ?? t('Empty conversation')
    const current = branch.id === currentId
    const branchPoint = parent === undefined ? undefined
      : cut <= parent.events.length ? inherited.at(-1)?.id ?? `session:${parent.id}` : `session:${parent.id}`
    nodes.push({
      id: branchId, ...(branchPoint === undefined ? {} : { parentId: branchPoint }),
      sessionId: branch.id, kind: 'branch',
      label: parent === undefined ? t('Conversation · {title}', { title }) : t('Branch · {title}', { title }),
      description: current ? t('Current branch') : t('Continue branch'), current,
      preview: `### ${t('Branch')}\n\n${title}\n\n${t(current ? 'This branch is active.' : 'Continue this branch from its latest state.')}\n\n${t('{count} conversation turns', { count: turns.length })}`,
      previewFormat: 'markdown' as const,
    })
    let previous = branchId
    const positions = [...inherited]
    for (let index = 0; index < own.length; index++) {
      const turn = own[index]!
      const id = `turn:${branch.id}:${turn.messageIndex}`
      const message = branch.events[turn.messageIndex]!
      const next = own[index + 1]?.branchIndex ?? branch.events.length
      const tail = branch.events.slice(turn.messageIndex + 1, next)
      const replies = tail.flatMap(event => event.type === 'assistant/message'
        ? [blocksText(event.data.message.content)] : []).filter(text => text !== '')
      const end = tail.find(event => event.type === 'turn/end' && event.data.turn === turn.turn)
      const outcome = end?.type === 'turn/end' ? end.data.reason.kind : 'unfinished'
      const outcomeLabel = KNOWN_OUTCOMES.has(outcome) ? t(outcome) : outcome
      const previewText = previewOf(turn)
      const content = message.type === 'user/message' ? blocksText(message.data.content) : previewText
      const fileCount = message.type === 'user/message' ? message.data.content.filter(block => block.type === 'file').length : 0
      const attachments = [turn.imageCount > 0 ? t('{count} images', { count: turn.imageCount }) : '', fileCount > 0 ? t('{count} files', { count: fileCount }) : ''].filter(Boolean).join(' · ')
      nodes.push({
        id, parentId: previous, sessionId: branch.id, kind: 'turn', messageIndex: turn.messageIndex, turn: turn.turn,
        label: t('Turn {turn} · {preview}', { turn: turn.turn, preview: previewText }), description: outcomeLabel, current: false,
        preview: `## ${t('Turn {turn} · {outcome}', { turn: turn.turn, outcome: outcomeLabel })}\n\n### ${t('User')}\n\n${content || previewText}${attachments === '' ? '' : `\n\n${t('Attachments: {attachments}', { attachments })}`}\n\n### ${t('Assistant')}\n\n${replies.at(-1) ?? t('No final reply recorded.')}`,
        previewFormat: 'markdown' as const,
      })
      positions.push({ at: turn.branchIndex, id })
      previous = id
    }
    anchors.set(branch.id, positions)
    visiting.delete(branch.id)
  }
  for (const id of family) {
    const branch = byId.get(id)
    if (branch !== undefined) add(branch)
  }
  return nodes
}

/** Keep marked nodes and the ancestors that locate them in the conversation. */
export function markedSessionTree(nodes: readonly SessionTreeNode[], labels: Readonly<Record<string, string>>): SessionTreeNode[] {
  const byId = new Map(nodes.map(node => [node.id, node]))
  const keep = new Set<string>()
  for (const node of nodes) {
    if (labels[node.id] === undefined) continue
    let cursor: SessionTreeNode | undefined = node
    while (cursor !== undefined && !keep.has(cursor.id)) {
      keep.add(cursor.id)
      cursor = cursor.parentId === undefined ? undefined : byId.get(cursor.parentId)
    }
  }
  return nodes.filter(node => keep.has(node.id))
}
