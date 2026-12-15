import { describe, expect, it } from 'vitest'
import type { SessionEvent } from '@deepseek-ai/dsh-session'
import { buildSessionTree, markedSessionTree, sessionTreeFamily } from './session-tree.ts'

const turn = (number: number, text: string): SessionEvent[] => [
  { type: 'turn/start', data: { turn: number } },
  { type: 'user/message', data: { source: { kind: 'user' }, content: [{ type: 'text', text }] } },
  { type: 'assistant/message', data: { turn: number, message: { content: [{ type: 'text', text: `Answer to ${text}` }] } } },
  { type: 'turn/end', data: { turn: number, reason: { kind: 'completed' } } },
] as unknown as SessionEvent[]

describe('Session Tree projection', () => {
  const root = { id: 'root', inheritedEventCount: 0, events: [...turn(1, 'Shared'), ...turn(2, 'Original')] }
  const child = { id: 'fork', parentId: 'root', inheritedEventCount: 4, events: [...root.events.slice(0, 4), ...turn(2, 'Alternative')] }

  it('attaches a fork at the shared turn and does not repeat the inherited prefix', () => {
    const nodes = buildSessionTree([child, root], 'fork')
    expect(nodes.filter(node => node.kind === 'turn' && node.label.includes('Shared'))).toHaveLength(1)
    expect(nodes.filter(node => node.kind === 'turn')).toHaveLength(3)
    expect(nodes.find(node => node.id === 'session:fork')?.parentId).toBe('turn:root:1')
    expect(nodes.find(node => node.label.includes('Alternative') && node.kind === 'turn')?.parentId).toBe('session:fork')
    expect(nodes.find(node => node.current)?.id).toBe('session:fork')
    const preview = nodes.find(node => node.id === 'turn:root:5')?.preview
    expect(preview).toContain('### User\n\nOriginal')
    expect(preview).toContain('### Assistant\n\nAnswer to Original')
  })

  it('filters to marked nodes with ancestors, without detaching forks or duplicating inherited turns', () => {
    const nodes = buildSessionTree([root, child], 'fork')
    const labels = { 'turn:fork:5': 'Important 🐳' }
    const marked = markedSessionTree(nodes, labels)
    expect(marked.map(node => node.id)).toEqual(['session:root', 'turn:root:1', 'session:fork', 'turn:fork:5'])
    expect(markedSessionTree(nodes, {})).toEqual([])
    expect(markedSessionTree(nodes, { 'deleted-node': 'stale' })).toEqual([])
  })

  it('locates a fork of an inherited prefix in its original ancestor', () => {
    const grandchild = { ...child, id: 'grandchild', parentId: 'fork' }
    const nodes = buildSessionTree([grandchild, child, root], 'grandchild')
    expect(nodes.find(node => node.id === 'session:grandchild')?.parentId).toBe('turn:root:1')
  })

  it('keeps unrelated sessions outside the current family and handles missing ancestors', () => {
    const other = { ...root, id: 'other' }
    expect(sessionTreeFamily([child, root, other], 'fork')).toEqual(new Set(['root', 'fork']))
    expect(buildSessionTree([child, other], 'fork').some(node => node.sessionId === 'other')).toBe(false)
    expect(buildSessionTree([child], 'fork')[0]?.parentId).toBeUndefined()
    expect(buildSessionTree([child], 'fork').filter(node => node.kind === 'turn')).toHaveLength(2)
  })

  it('keeps a fork before the first turn on the conversation root', () => {
    const emptyCut = { ...child, inheritedEventCount: 0, events: turn(1, 'Restart') }
    expect(buildSessionTree([root, emptyCut], 'fork').find(node => node.id === 'session:fork')?.parentId).toBe('session:root')
  })

  it('localizes fixed tree chrome while preserving conversation content', () => {
    const nodes = buildSessionTree([root, child], 'fork', 'zh-CN')
    const branch = nodes.find(node => node.id === 'session:fork')!
    expect(branch.label).toMatch(/^(?:分支|对话) · /u)
    expect(branch.description).toBe('当前分支')
    expect(branch.preview).toContain('### 分支')
    expect(branch.preview).toContain('此分支处于活动状态。')
    expect(branch.preview).toContain('个对话回合')
    const turnNode = nodes.find(node => node.id === 'turn:root:5')!
    expect(turnNode.label).toMatch(/^回合 2 · Original$/u)
    expect(turnNode.description).toBe('已完成')
    expect(turnNode.preview).toContain('## 回合 2 · 已完成')
    expect(turnNode.preview).toContain('### 用户\n\nOriginal')
    expect(turnNode.preview).toContain('### 助手\n\nAnswer to Original')
  })

  it('translates known turn outcomes and leaves unknown plugin reasons verbatim', () => {
    const events = (kind: string): SessionEvent[] => [
      { type: 'turn/start', data: { turn: 1 } },
      { type: 'user/message', data: { source: { kind: 'user' }, content: [{ type: 'text', text: 'Question' }] } },
      { type: 'turn/end', data: { turn: 1, reason: { kind } } },
    ] as unknown as SessionEvent[]
    const expected: Record<string, string> = { completed: '已完成', aborted: '已中止', blocked: '已阻塞', error: '失败',
      'max-tokens': '达到输出上限', interrupted: '已中断', forked: '已分叉', custom: 'custom' }
    for (const [kind, label] of Object.entries(expected)) {
      const nodes = buildSessionTree([{ id: 'branch', inheritedEventCount: 0, events: events(kind) }], 'branch', 'zh-CN')
      const turnNode = nodes.find(node => node.kind === 'turn')!
      expect(turnNode.description).toBe(label)
      expect(turnNode.preview).toContain(`## 回合 1 · ${label}`)
    }
  })

  it('localizes image-only placeholders while preserving literal user text', () => {
    const image = { type: 'image', attachment: {} }
    const events = (content: readonly unknown[]): SessionEvent[] => [
      { type: 'turn/start', data: { turn: 1 } },
      { type: 'user/message', data: { source: { kind: 'user' }, content } },
      { type: 'turn/end', data: { turn: 1, reason: { kind: 'completed' } } },
    ] as unknown as SessionEvent[]
    const images = buildSessionTree([{ id: 'images', inheritedEventCount: 0, events: events([image, image]) }], 'images', 'zh-CN')
    expect(images[0]?.label).toContain('对话 · 2 张图片')
    const turnNode = images.find(node => node.kind === 'turn')!
    expect(turnNode.label).toBe('回合 1 · 2 张图片')
    expect(turnNode.preview).toContain('### 用户\n\n2 张图片')
    expect(turnNode.preview).toContain('附件：2 张图片')
    const literal = buildSessionTree([
      { id: 'literal', inheritedEventCount: 0, events: events([{ type: 'text', text: '2 images' }]) },
    ], 'literal', 'zh-CN')
    expect(literal[0]?.label).toContain('对话 · 2 images')
    const literalTurn = literal.find(node => node.kind === 'turn')!
    expect(literalTurn.label).toBe('回合 1 · 2 images')
    expect(literalTurn.preview).toContain('### 用户\n\n2 images')
  })
})
