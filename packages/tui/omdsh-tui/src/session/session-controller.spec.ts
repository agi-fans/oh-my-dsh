import { describe, expect, it, vi } from 'vitest'
import { Context } from '@deepseek-ai/cordis'
import type { Agent, AgentHandle, ModelSelection } from '@deepseek-ai/dsh-agent'
import CommandRuntime from '@deepseek-ai/dsh-commands'
import { createUserMessage, ReasoningEffortId, ToolCallId, type UserMessage } from '@deepseek-ai/dsh-llm'
import { SessionId, SessionLogOffset, type SessionEvent } from '@deepseek-ai/dsh-session'
import SessionStore from '@deepseek-ai/dsh-session-store'
import { createStoredSession } from '../test-support/session.ts'
import type {} from '@deepseek-ai/dsh-subagent'
import { AttachmentId } from '@deepseek-ai/dsh-attachment'
import { GoalId } from '@deepseek-ai/dsh-goal'
import type { GoalProjection } from '@deepseek-ai/dsh-goal/types'
import { mcpCatalogText } from '../commands/integrations.ts'
import type { TuiService, TuiSubmission } from '../definition.ts'

import {
  conversationTurns,
  createSubmissionMessage,
  encodeCommandAttachments,
  modelStatus,
  recentSessionContent,
  restoreSubmissionMessage,
  SessionRuntime,
  DefaultModelSaveError,
  sessionControls,
  sessionEnvironment,
  shouldRefreshSessionInfoAfter,
  sessionStats,
  userSkillCommands,
} from './session-controller.ts'

/** Agent-owned selection stand-in: the runtime reads it and records replacements. */
function stubModel(initial: ModelSelection) {
  let current: ModelSelection | undefined = initial
  return { current: () => current, select: (next: ModelSelection) => { current = next } }
}


function stubTui(): TuiService {
  return {
    onInspectSubagent: () => () => {},
    onInspectClose: () => () => {},
    onInspectSubmit: () => () => {},
    setQueueHandler: () => () => {},
    setSessionSearch: () => {},
    setFileSearch: () => {},
    setImageValidator: () => {},
    setInspectedSubagent: () => {},
    setSubagents: () => {},
    restoreInput: vi.fn(),
    notice: vi.fn(),
    commandOutput: vi.fn(),
  } as unknown as TuiService
}

const PNG_1X1 = new Uint8Array(Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAusB9Y9Zk5sAAAAASUVORK5CYII=',
  'base64',
))

describe('modelStatus', () => {
  it('shows the effective adapter default and prefers an explicit effort', () => {
    const base = { provider: 'deepseek-official', model: 'deepseek-v4-pro' }
    const info = {
      reasoning: {
        efforts: [],
        defaultEffort: ReasoningEffortId('high'),
      },
    }
    expect(modelStatus(base, info)).toEqual({ model: 'deepseek-v4-pro', reasoningEffort: 'high' })
    expect(modelStatus({ ...base, reasoningEffort: ReasoningEffortId('max') }, info))
      .toEqual({ model: 'deepseek-v4-pro', reasoningEffort: 'max' })
  })
})

describe('sessionControls', () => {
  it.each([
    [false, undefined, false], [false, true, true], [false, false, false],
    [true, undefined, false], [true, false, true], [true, true, false],
  ] as const)('distinguishes a pending target from a pending change (%s → %s)', (active, pending, changing) => {
    expect(sessionControls({ plan: { active: !active, pending: true }, permissions: { currentValue: 'read-only', options: [] } },
      { active, ...(pending === undefined ? {} : { pending }) })).toEqual({ plan: { active, pending: changing }, permission: 'read-only' })
  })

  it('projects Harness plan and permission state without inventing defaults', () => {
    expect(sessionControls()).toEqual({})
    expect(sessionControls({
      plan: { active: true, pending: false },
      permissions: { currentValue: 'workspace-write', options: [] },
    })).toEqual({
      plan: { active: true, pending: false },
      permission: 'workspace-write',
    })
  })

  it('counts only continued questions from the Harness projection', () => {
    const questions = [{ id: 'scope', question: 'Which scope?' }]
    expect(sessionControls({ userQuestions: {
      active: [
        { callId: ToolCallId('open'), state: 'open', questions },
        { callId: ToolCallId('continued'), state: 'continued', questions },
      ], settled: [],
    } }).pendingQuestions).toBe(1)
    expect(sessionControls({ userQuestions: { active: [], settled: [] } }).pendingQuestions).toBe(0)
  })

  it('reports the logged sandbox override ahead of the standing preset', () => {
    const permissions = { currentValue: 'workspace-write', options: [] }
    expect(sessionControls({ permissions })).toEqual({ permission: 'workspace-write' })
    expect(sessionControls({ permissions, sandboxMode: 'danger-full-access' })).toEqual({ permission: 'danger-full-access' })
    // null means no override was ever logged; the preset still describes the mode.
    expect(sessionControls({ permissions, sandboxMode: null })).toEqual({ permission: 'workspace-write' })
  })

  it('projects the durable goal and hides a completed one', () => {
    const projection: GoalProjection = {
      goal: { id: GoalId('goal-1'), revision: 2, objective: 'Land batch 2', phase: 'active', maxGoalRounds: 12 },
      roundsStarted: 3,
      createdAt: 1_000,
      updatedAt: 2_000,
    }
    expect(sessionControls({ goal: projection })).toEqual({
      goal: { phase: 'active', objective: 'Land batch 2', roundsStarted: 3, maxGoalRounds: 12 },
    })
    const blocked: GoalProjection = {
      ...projection,
      goal: {
        ...projection.goal,
        phase: 'blocked',
        blockedReason: { code: 'waiting', message: 'waiting on the API key' },
      },
    }
    expect(sessionControls({ goal: blocked }).goal).toMatchObject({
      phase: 'blocked',
      blockedReason: 'waiting on the API key',
    })
    expect(sessionControls({ goal: null })).toEqual({})
    expect(sessionControls({
      goal: { ...projection, goal: { ...projection.goal, phase: 'complete' } },
    })).toEqual({})
  })

  it('reads only client-visible snapshot values for footer inputs', () => {
    const snapshot = {
      sessionStats: { turns: 4, steps: 9, llmMs: 11, toolMs: 22, ttftMs: 5, ttftSteps: 3, decodeMs: 6, decodeTokens: 7 },
      tokenUsage: { uncachedInputTokens: 1, cacheReadTokens: 2, cacheWriteTokens: 3, outputTokens: 8 },
      contextPressure: { projectedTokens: 40, contextWindow: 128_000 },
      plan: { active: false, pending: true },
      permissions: { currentValue: 'read-only', options: [] },
    }
    expect(sessionControls(snapshot)).toEqual({
      plan: { active: false, pending: true },
      permission: 'read-only',
    })
    expect(sessionStats([], undefined, snapshot)).toMatchObject({
      turns: 4,
      steps: 9,
      inputTokens: 6,
      outputTokens: 8,
      contextTokens: 40,
      contextWindow: 128_000,
    })
  })
})

describe('createSubmissionMessage', () => {
  const pngRef = {
    attachmentId: AttachmentId('attachment:test'),
    mediaType: 'image/png' as const,
    bytes: PNG_1X1.byteLength,
    width: 1,
    height: 1,
    name: 'clipboard.png',
  }

  it('admits one ordered image batch and emits one mixed user message', async () => {
    const first = { ...pngRef, attachmentId: AttachmentId('attachment:one'), name: 'one.png' }
    const second = { ...pngRef, attachmentId: AttachmentId('attachment:two'), name: 'two.webp', mediaType: 'image/webp' as const }
    const attachments = {
      saveImages: vi.fn(async (inputs: readonly { name?: string }[]) => {
        expect(inputs.map(input => input.name)).toEqual(['one.png', 'two.webp'])
        return [first, second]
      }),
    }

    const message = await createSubmissionMessage({
      text: 'describe these',
      images: [
        { data: PNG_1X1, mediaType: 'image/png', name: 'one.png', width: 1, height: 1 },
        { data: PNG_1X1, mediaType: 'image/webp', name: 'two.webp', width: 1, height: 1 },
      ],
    }, attachments)

    expect(attachments.saveImages).toHaveBeenCalledOnce()
    expect(message.content).toEqual([
      { type: 'text', text: 'describe these' },
      { type: 'image', attachment: first },
      { type: 'image', attachment: second },
    ])
  })

  it('keeps a picture where the reader inserted it', async () => {
    const attachments = { saveImages: vi.fn(async () => [pngRef]) }
    const message = await createSubmissionMessage({
      text: '看这个 怎么样',
      images: [{ data: PNG_1X1, mediaType: 'image/png', name: 'clipboard.png', width: 1, height: 1 }],
      segments: [
        { kind: 'text', text: '看这个' },
        { kind: 'image', index: 0 },
        { kind: 'text', text: '怎么样' },
      ],
    }, attachments)
    expect(message.content).toEqual([
      { type: 'text', text: '看这个' },
      { type: 'image', attachment: pngRef },
      { type: 'text', text: '怎么样' },
    ])
  })

  it('keeps an unmarked attachment instead of dropping it', async () => {
    const attachments = { saveImages: vi.fn(async () => [pngRef]) }
    const message = await createSubmissionMessage({
      text: 'no marker here',
      images: [{ data: PNG_1X1, mediaType: 'image/png', name: 'clipboard.png', width: 1, height: 1 }],
      segments: [{ kind: 'text', text: 'no marker here' }],
    }, attachments)
    expect(message.content).toEqual([
      { type: 'text', text: 'no marker here' },
      { type: 'image', attachment: pngRef },
    ])
  })

  it('commits no user event when batch admission fails', async () => {
    await expect(createSubmissionMessage({
      text: 'keep this draft',
      images: [{ data: PNG_1X1, mediaType: 'image/png', name: 'bad.png' }],
    }, {
      saveImages: async () => { throw new Error('Image batch exceeds the configured image-count limit.') },
    })).rejects.toThrow(/image-count limit/u)
  })

  it('still admits images when the selected model cannot accept them', async () => {
    const attachments = {
      saveImages: vi.fn(async () => [pngRef]),
    }
    const message = await createSubmissionMessage({
      text: 'text-only model',
      images: [{ data: PNG_1X1, mediaType: 'image/png', name: 'clipboard.png' }],
    }, attachments)
    expect(attachments.saveImages).toHaveBeenCalledOnce()
    expect(message.content).toEqual([
      { type: 'text', text: 'text-only model' },
      { type: 'image', attachment: pngRef },
    ])
  })

  it('rehydrates a durable queued message into an editable mixed draft', async () => {
    const ref = {
      attachmentId: AttachmentId('attachment:queued'),
      mediaType: 'image/png' as const,
      bytes: PNG_1X1.byteLength,
      width: 1,
      height: 1,
      name: 'queued.png',
      originalDimensions: { width: 2000, height: 1000 },
    }
    const message = createUserMessage({
      source: { kind: 'user' },
      content: [{ type: 'text', text: 'edit me' }, { type: 'image', attachment: ref }],
    })

    await expect(restoreSubmissionMessage(message, {
      readImage: async () => ({ ref, data: PNG_1X1 }),
    })).resolves.toEqual({
      text: 'edit me',
      images: [{ data: PNG_1X1, mediaType: 'image/png', name: 'queued.png', width: 1, height: 1 }],
      segments: [{ kind: 'text', text: 'edit me' }, { kind: 'image', index: 0 }],
    })
  })
})

describe('durable file submissions', () => {
  it('retains mixed attachment placement through durable queue recall and resubmission', async () => {
    const file = { attachmentId: AttachmentId('file:ordered'), name: 'task.txt', bytes: 5 }
    const image = { attachmentId: AttachmentId('image:ordered'), mediaType: 'image/png' as const, name: 'plot.png', bytes: PNG_1X1.length, width: 1, height: 1 }
    const message = createUserMessage({ source: { kind: 'user' }, content: [
      { type: 'file', attachment: file }, { type: 'text', text: 'compare' }, { type: 'image', attachment: image },
    ] })
    const restored = await restoreSubmissionMessage(message, { readImage: async () => ({ data: PNG_1X1, ref: image }) })
    expect((await createSubmissionMessage(restored, { saveImages: async () => [image] })).content).toEqual(message.content)
  })

  it('submits and restores original file references without buffering or re-uploading bytes', async () => {
    const ref = { attachmentId: AttachmentId('file:test'), name: 'report.txt', bytes: 4096 }
    const message = await createSubmissionMessage({ text: 'Review this', images: [], files: [ref] })
    expect(message.content).toEqual([{ type: 'text', text: 'Review this' }, { type: 'file', attachment: ref }])
    await expect(restoreSubmissionMessage(message)).resolves.toEqual({ text: 'Review this', images: [], files: [ref],
      segments: [{ kind: 'text', text: 'Review this' }, { kind: 'file', index: 0 }] })
    expect((await createSubmissionMessage({ text: '', images: [], files: [ref] })).content).toEqual([{ type: 'file', attachment: ref }])
  })
})

describe('conversationTurns', () => {
  it('exposes direct human turns with the balanced prefix before each turn', () => {
    const events = [
      { type: 'session/start', data: {} },
      { type: 'turn/start', data: { turn: 1 } },
      { type: 'user/message', data: { source: { kind: 'user' }, content: [{ type: 'text', text: 'First question' }] } },
      { type: 'assistant/message', data: { turn: 1, step: 1, message: { content: [] }, stream: [] } },
      { type: 'turn/end', data: { turn: 1, reason: { kind: 'completed' } } },
      { type: 'turn/start', data: { turn: 2 } },
      { type: 'user/message', data: { source: { kind: 'plugin' }, content: [{ type: 'text', text: 'Injected context' }] } },
      { type: 'user/message', data: { source: { kind: 'user' }, content: [
        { type: 'text', text: 'Second\nquestion' },
        { type: 'image', attachment: {} },
      ] } },
      { type: 'turn/end', data: { turn: 2, reason: { kind: 'completed' } } },
    ] as unknown as SessionEvent[]

    expect(conversationTurns(events)).toEqual([
      { turn: 1, messageIndex: 2, branchIndex: 1, preview: 'First question', imageCount: 0, imageOnly: false },
      { turn: 2, messageIndex: 7, branchIndex: 5, preview: 'Second question', imageCount: 1, imageOnly: false },
    ])
  })

  it('marks image-only turns as placeholder previews', () => {
    const events = [
      { type: 'turn/start', data: { turn: 1 } },
      { type: 'user/message', data: { source: { kind: 'user' }, content: [{ type: 'image', attachment: {} }, { type: 'image', attachment: {} }] } },
      { type: 'turn/end', data: { turn: 1, reason: { kind: 'completed' } } },
    ] as unknown as SessionEvent[]

    expect(conversationTurns(events)).toEqual([
      { turn: 1, messageIndex: 1, branchIndex: 0, preview: '2 images', imageCount: 2, imageOnly: true },
    ])
  })

  it('ignores human messages without a safe turn boundary', () => {
    const events = [
      { type: 'user/message', data: { source: { kind: 'user' }, content: [{ type: 'text', text: 'orphan' }] } },
    ] as unknown as SessionEvent[]

    expect(conversationTurns(events)).toEqual([])
  })
})

describe('sessionStats', () => {
  it('folds boundaries and disjoint token usage', () => {
    const events = [
      { type: 'step/start', time: 10, data: { turn: 1, step: 1 } },
      { type: 'assistant/message', time: 20, data: {
        turn: 1,
        step: 1,
        message: { content: [{ type: 'text', text: 'hi' }] },
        stream: [{ type: 'text-chunks', time0: 12, index: 0, dt: [], texts: ['hi'] }],
        usage: { inputTokens: 10, outputTokens: 4, cacheReadTokens: 3 },
      } },
      { type: 'step/end', time: 25, data: { turn: 1, step: 1 } },
      { type: 'turn/end', time: 30, data: { turn: 1 } },
    ] as unknown as SessionEvent[]
    expect(sessionStats(events, 100)).toEqual({
      turns: 1,
      steps: 1,
      llmMs: 10,
      toolMs: 0,
      ttftMs: 2,
      ttftSteps: 1,
      decodeMs: 8,
      decodeTokens: 4,
      inputTokens: 13,
      outputTokens: 4,
      cacheReadTokens: 3,
      cacheWriteTokens: 0,
      contextTokens: 17,
      contextWindow: 100,
      elapsedMs: 20,
    })
  })

  it('prefers durable projection values over the fallback fold', () => {
    expect(sessionStats([], undefined, {
      sessionStats: { turns: 2, steps: 5, llmMs: 10, toolMs: 20, ttftMs: 3, ttftSteps: 2, decodeMs: 4, decodeTokens: 8 },
      tokenUsage: { uncachedInputTokens: 10, cacheReadTokens: 90, cacheWriteTokens: 5, outputTokens: 7 },
    })).toMatchObject({
      turns: 2,
      steps: 5,
      inputTokens: 105,
      outputTokens: 7,
      cacheReadTokens: 90,
      cacheWriteTokens: 5,
    })
  })

  it('reads only event boundaries when every durable stats projection is available', () => {
    const events = [
      { time: 10 },
      { time: 15 },
      { time: 30 },
    ] as SessionEvent[]
    let reads = 0
    const observed = new Proxy(events, {
      get(target, property, receiver) {
        if (property !== 'length') reads += 1
        return Reflect.get(target, property, receiver)
      },
    })

    expect(sessionStats(observed, undefined, {
      sessionStats: { turns: 2, steps: 5, llmMs: 10, toolMs: 20, ttftMs: 3, ttftSteps: 2, decodeMs: 4, decodeTokens: 8 },
      tokenUsage: { uncachedInputTokens: 10, cacheReadTokens: 90, cacheWriteTokens: 5, outputTokens: 7 },
      contextPressure: { projectedTokens: 123, contextWindow: 1_000 },
    })).toMatchObject({
      turns: 2,
      steps: 5,
      contextTokens: 123,
      contextWindow: 1_000,
      elapsedMs: 20,
    })
    expect(reads).toBe(2)
  })
})

describe('shouldRefreshSessionInfoAfter', () => {
  it('skips attempt settlements without usage and refreshes other settled events', () => {
    expect(shouldRefreshSessionInfoAfter({
      type: 'assistant/attempt',
      data: { turn: 1, step: 1, stream: [] },
    } as SessionEvent)).toBe(false)
    expect(shouldRefreshSessionInfoAfter({
      type: 'assistant/message',
      data: { turn: 1, step: 1, message: { content: [] }, stream: [] },
    } as SessionEvent)).toBe(true)
    expect(shouldRefreshSessionInfoAfter({
      type: 'turn/end',
      data: { turn: 1, reason: { kind: 'completed' } },
    } as SessionEvent)).toBe(true)
  })
})

describe('recentSessionContent', () => {
  it('does not expose a durable session before it contains a human message', () => {
    const events = [
      { type: 'session/start', data: {} },
      { type: 'user/message', data: { source: { kind: 'plugin' }, content: [{ type: 'text', text: 'Hidden context' }] } },
    ] as unknown as SessionEvent[]

    expect(recentSessionContent(events)).toBeUndefined()
  })

  it('keeps the generated title and previews the latest human message', () => {
    const events = [
      { type: 'user/message', data: { source: { kind: 'user' }, content: [{ type: 'text', text: 'First question' }] } },
      { type: 'session/title', data: { title: 'Renderer work' } },
      { type: 'user/message', data: { source: { kind: 'plugin' }, content: [{ type: 'text', text: 'Hidden context' }] } },
      { type: 'user/message', data: { source: { kind: 'user' }, content: [{ type: 'text', text: '  Latest\nquestion  ' }] } },
    ] as unknown as SessionEvent[]

    expect(recentSessionContent(events)).toEqual({
      title: 'Renderer work',
      preview: 'Latest question',
    })
  })

  it('does not duplicate a single human message as its own preview', () => {
    const events = [
      { type: 'user/message', data: { source: { kind: 'user' }, content: [{ type: 'text', text: 'Only message' }] } },
    ] as unknown as SessionEvent[]

    expect(recentSessionContent(events)).toEqual({ title: 'Only message' })
  })
})

describe('capability catalogs', () => {
  it('exposes only human-invocable skills as slash commands', () => {
    const base = {
      description: 'Review code', source: 'project-dsh', provider: 'filesystem',
      invocation: { modelInvocable: true, userInvocable: true },
    } as const
    expect(userSkillCommands([
      { ...base, name: 'code-review' },
      { ...base, name: 'reserved' },
      { ...base, name: 'manual', invocation: { modelInvocable: false, userInvocable: true } },
      { ...base, name: 'hidden', invocation: { modelInvocable: true, userInvocable: false } },
    ], new Set(['reserved']))).toEqual([
      { name: 'code-review', description: 'Review code', skill: { userOnly: false } },
      { name: 'manual', description: 'Review code', skill: { userOnly: true } },
    ])
  })

  it('groups MCP tools by server', () => {
    expect(mcpCatalogText([
      { name: 'bash', description: 'shell' },
      { name: 'mcp__github__issues', description: 'List issues' },
      { name: 'mcp__github__pulls', description: 'List pulls' },
      { name: 'mcp__memory__search', description: '' },
    ])).toBe([
      'MCP tools · Servers: 2 · Tools: 3',
      '',
      '**github · Tools: 2**',
      '| Tool | Description |',
      '|---|---|',
      '| `issues` | List issues |',
      '| `pulls` | List pulls |',
      '',
      '**memory · Tools: 1**',
      '| Tool | Description |',
      '|---|---|',
      '| `search` | No description provided. |',
    ].join('\n'))
  })
})

describe('encodeCommandAttachments', () => {
  it('encodes composer drafts as canonical typed command attachments', () => {
    const data = new Uint8Array([1, 2, 3, 4])
    expect(encodeCommandAttachments([{ data, mediaType: 'image/png', name: 'shot.png' }])).toEqual([
      { type: 'image', data: Buffer.from(data).toString('base64'), mediaType: 'image/png', name: 'shot.png' },
    ])
  })
})

describe('SessionRuntime.execute', () => {
  it('does not treat a handwritten image placeholder as a slash command', async () => {
    const ctx = new Context()
    const runtime = new SessionRuntime(ctx, stubTui())
    await expect(runtime.execute('[Image #1] /goal literal', new AbortController().signal, []))
      .resolves.toBe(false)
    await runtime.dispose()
    await ctx.fiber.dispose()
  })
})

describe('SessionRuntime inspected-subagent delivery', () => {
  it.each(['queue', 'steer', 'abort-delivery', 'accepted-before-close', 'rejected', 'ordered', 'files', 'seeded'] as const)('routes %s delivery through the host and restores only unaccepted drafts', async mode => {
    const rootId = SessionId('session-steer-root')
    const childId = SessionId('session-steer-child')
    const ctx = new Context()
    await ctx.plugin(SessionStore)
    ctx.on('session/flush', () => {})
    const rootSession = createStoredSession(ctx, rootId)
    if (mode === 'seeded') {
      rootSession.append('step/end', { turn: 1, step: 1 })
      rootSession.append('step/end', { turn: 2, step: 1 })
    }
    const seed = mode === 'seeded' ? rootSession.snapshotEvents() : []
    const childSession = createStoredSession(ctx, childId, {
      seed, inheritedEventCount: SessionLogOffset(seed.length),
      meta: {
        parentSession: rootId,
        isSeeded: mode === 'seeded',
        origin: 'subagent',
        delegationDepth: 1,
      },
    })
    childSession.append('subagent/descriptor', {
      version: 2,
      mode: 'continuable',
      provider: 'spawn',
      label: 'Steer child',
    })
    ctx.provide('agentPresets', {
      defaultId: 'standard',
      presetForSession: () => 'standard',
      resolve: async () => ({ id: 'standard' }),
      mount: async () => ({ id: 'standard' }),
    })
    const rootAgent = {
      id: rootId,
      session: rootSession,
      status: 'idle',
      model: stubModel({ provider: 'deepseek', model: 'deepseek-chat' }),
      inbox: { nextTurn: [], nextStep: [] },
    } as unknown as Agent

    const agentCtx = new Context()
    await agentCtx.plugin(CommandRuntime)
    agentCtx.provide('agentPresets', {
      defaultId: 'standard',
      presetForSession: () => 'standard',
      resolve: async () => ({ id: 'standard' }),
      mount: async () => ({ id: 'standard' }),
    })
    agentCtx.provide('sessionProjections', { stateOf: () => 'standard' })
    agentCtx.provide('tools', { presentAs: () => () => undefined })
    agentCtx.provide('permissionPresets', { names: [], optionOf: () => undefined, current: () => undefined })

    const childAgent = { id: childId, session: childSession, status: 'running',
      model: stubModel({ provider: 'child-provider', model: 'child-model', reasoningEffort: ReasoningEffortId('low') }) } as unknown as Agent
    const promptRequest = vi.fn(async (_request: unknown, _signal: AbortSignal) => ({ messageId: 'message-id-1' }))
    const subagents = {
      listDescendants: async () => [],
      prompt: promptRequest,
      rootOf: (agent: Agent) => agent.id === rootId || agent.session.header.parentSession === rootId
        ? rootAgent
        : (() => { throw new Error('UNAUTHORIZED') })(),
      sendMessage: vi.fn(async () => 'sent-1'),
    }
    let childPermission = 'read-only'
    let childLoaded = true
    let otherAgent: Agent | undefined
    let projectionChanged: ((session: typeof childSession, key: 'permissions') => void) | undefined
    ctx.provide('sessionProjections', {
      getProjections: (session: typeof childSession) => ({ values: {
        permissions: { currentValue: session.id === childId ? childPermission : 'workspace-write', options: [] },
        ...(mode === 'seeded' ? {
          sessionStats: sessionStats(session.snapshotEvents()),
          tokenUsage: { uncachedInputTokens: 900, outputTokens: 200, cacheReadTokens: 100, cacheWriteTokens: 0 },
          contextPressure: { projectedTokens: 2048, contextWindow: 8192 },
        } : {}),
      } }),
      onChanged: (listener: typeof projectionChanged) => { projectionChanged = listener; return () => {} },
    } as never)
    ctx.provide('agents', {
      create: async (options: { setup?: (context: typeof agentCtx, agent: Agent) => Promise<void> }) => {
        await options.setup?.(agentCtx, rootAgent)
        return { agent: rootAgent, dispose: async () => undefined } as unknown as AgentHandle
      },
      get: (id: string) => id === rootId ? rootAgent : id === childId ? childLoaded ? childAgent : undefined : id === otherAgent?.id ? otherAgent : undefined,
    })
    ctx.provide('agentDefaultModel', {
      currentSelection: () => ({ provider: 'deepseek-official', model: 'deepseek-v4-pro' }),
    })
    ctx.provide('subagents', subagents)

    const inspectCallbacks: Array<(id: string) => void> = []
    const submitCallbacks: Array<(submission: TuiSubmission) => void> = []
    let closeInspect = () => {}
    const restoreInput = vi.fn()
    const notice = vi.fn()
    const pendingPrepare = vi.fn()
    const pendingAcknowledge = vi.fn()
    const pendingRetain = vi.fn()
    const setStatus = vi.fn()
    const setInspectedSubagent = vi.fn()
    const setSession = vi.fn()
    const setWorkingDirectory = vi.fn()
    const tui = new Proxy({ restoreInput, notice, pendingInputs: { prepare: pendingPrepare, acknowledge: pendingAcknowledge, retain: pendingRetain },
      setStatus, setInspectedSubagent, setSession, setWorkingDirectory }, {
      get(target: Record<string, unknown>, prop: string) {
        if (prop in target) return target[prop]
        if (prop === 'onInspectSubagent') {
          return (handler: (id: string) => void) => {
            inspectCallbacks.push(handler)
            return () => {}
          }
        }
        if (prop === 'onInspectClose') return (handler: () => void) => { closeInspect = handler; return () => {} }
        if (prop === 'onInspectSubmit') {
          return (handler: (submission: TuiSubmission) => void) => {
            submitCallbacks.push(handler)
            return () => {}
          }
        }
        return () => () => {}
      },
    }) as unknown as TuiService

    const runtime = new SessionRuntime(ctx, tui)
    try {
      await runtime.start()
      expect(inspectCallbacks).toHaveLength(1)
      expect(setWorkingDirectory).toHaveBeenLastCalledWith(expect.any(String), { root: true })
      await inspectCallbacks[0]?.(childId)
      expect(setWorkingDirectory).toHaveBeenLastCalledWith(expect.any(String), { root: false })
      expect(setInspectedSubagent).toHaveBeenLastCalledWith(expect.objectContaining({
        id: childId, model: 'child-model', reasoningEffort: 'low', stats: expect.objectContaining({ turns: 0 }),
        controls: expect.objectContaining({ permission: 'read-only' }),
      }))
      childPermission = 'workspace-write'
      projectionChanged?.(childSession, 'permissions')
      expect(setInspectedSubagent).toHaveBeenLastCalledWith(expect.objectContaining({ controls: expect.objectContaining({ permission: 'workspace-write' }) }))
      childSession.append('step/end', { turn: 1, step: 1 })
      expect(setInspectedSubagent).toHaveBeenLastCalledWith(expect.objectContaining({ stats: expect.objectContaining({ turns: 1 }) }))
      if (mode === 'seeded') {
        const expected = { turns: 1, steps: 1, inputTokens: 0, outputTokens: 0 }
        expect(setInspectedSubagent.mock.lastCall?.[0].stats).toMatchObject({ ...expected, contextTokens: 2048, contextWindow: 8192 })
        closeInspect()
        const getSession = ctx.sessions.get.bind(ctx.sessions)
        const hidden = vi.spyOn(ctx.sessions, 'get').mockImplementation(id => id === childId ? undefined : getSession(id))
        childLoaded = false
        ctx.provide('sessionPersistence', { open: async () => ({
          header: { ...childSession.header, cwd: undefined }, inheritedEventCount: childSession.inheritedEventCount,
          read: async () => ({ events: childSession.snapshotEvents() }), close: async () => {},
        }) } as never)
        try {
          await inspectCallbacks[0]?.(childId)
          await vi.waitFor(() => expect(setInspectedSubagent).toHaveBeenLastCalledWith(expect.objectContaining({ id: childId })))
          expect(notice.mock.calls).toEqual([])
          expect(setInspectedSubagent.mock.lastCall?.[0].stats).toMatchObject(expected)
          expect(setWorkingDirectory).toHaveBeenLastCalledWith(process.cwd(), { root: false })
        } finally { hidden.mockRestore(); childLoaded = true }
        await inspectCallbacks[0]?.(childId)
        expect(setInspectedSubagent.mock.lastCall?.[0].stats).toMatchObject(expected)
      }
      if (mode === 'queue') {
        rootSession.append('workspace-root/change', { cwd: process.cwd() })
        expect(setWorkingDirectory).toHaveBeenLastCalledWith(expect.any(String), { root: true })
        childSession.append('workspace-root/change', { cwd: process.cwd() })
        expect(setWorkingDirectory).toHaveBeenLastCalledWith(expect.any(String), { root: false })
        const other = createStoredSession(ctx, SessionId('session-other-child'), { meta: { parentSession: rootId, origin: 'subagent', delegationDepth: 1 } })
        otherAgent = { id: other.id, session: other, status: 'running', model: stubModel({ provider: 'other', model: 'other-model' }) } as unknown as Agent
        childLoaded = false
        const getSession = ctx.sessions.get.bind(ctx.sessions)
        const hidden = vi.spyOn(ctx.sessions, 'get').mockImplementation(id => id === childId ? undefined : getSession(id))
        try {
          const approval = runtime.beginSubagentApproval(otherAgent)
          expect(approval).toBeDefined()
          projectionChanged?.(childSession, 'permissions')
          expect(setInspectedSubagent).toHaveBeenLastCalledWith(expect.objectContaining({ id: childId, stats: expect.objectContaining({ turns: 1 }) }))
          expect(setInspectedSubagent.mock.lastCall?.[0].model).toBeUndefined()
          approval?.finish()
        } finally { hidden.mockRestore(); childLoaded = true }
      }
      setStatus.mockClear()
      ctx.emit('agent/status', { agent: rootAgent, status: 'idle' })
      expect(setStatus).toHaveBeenCalledWith('idle', { root: true })
      expect(setSession.mock.calls.every(([info]) => info.id === rootId)).toBe(true)
      projectionChanged?.(childSession, 'permissions')
      expect(setInspectedSubagent).toHaveBeenLastCalledWith(expect.objectContaining({ model: 'child-model' }))
      promptRequest.mockClear()
      if (mode === 'rejected') promptRequest.mockRejectedValueOnce(new Error('delivery refused'))
      const accepted = Promise.withResolvers<{ messageId: string }>()
      if (mode === 'accepted-before-close') promptRequest.mockImplementationOnce(() => accepted.promise)
      if (mode === 'abort-delivery') promptRequest.mockImplementationOnce((_request: unknown, signal: AbortSignal) => new Promise((_resolve, reject) => {
        signal.addEventListener('abort', () => reject(signal.reason), { once: true })
      }))
      const ordered = Promise.withResolvers<{ messageId: string }>()
      if (mode === 'ordered') promptRequest.mockImplementationOnce(() => ordered.promise)
      const submission: TuiSubmission = mode === 'files'
        ? { text: 'See file.', images: [], files: [{ attachmentId: 'file:test' as never, name: 'a.txt', bytes: 5 }],
          segments: [{ kind: 'file', index: 0 }, { kind: 'text', text: 'See file.' }] }
        : { text: 'Keep going.', images: mode === 'queue' ? [{ data: new Uint8Array([1]), mediaType: 'image/png' }] : [], delivery: mode === 'steer' ? 'steer' : 'queue' }
      submitCallbacks[0]?.(submission)
      if (mode === 'files') {
        await new Promise(resolve => { setTimeout(resolve, 0) })
        expect(promptRequest).not.toHaveBeenCalled()
        expect(restoreInput).toHaveBeenCalledWith(submission, childId)
        expect(notice).toHaveBeenCalledWith('Subagent follow-up does not accept files.', { level: 'error' })
        expect(subagents.sendMessage).not.toHaveBeenCalled()
        return
      }
      if (mode === 'abort-delivery' || mode === 'accepted-before-close') {
        await vi.waitFor(() => { expect(promptRequest).toHaveBeenCalledOnce() })
        closeInspect()
      }
      if (mode === 'abort-delivery') await vi.waitFor(() => { expect(restoreInput).toHaveBeenCalledWith(submission, childId) })
      if (mode === 'accepted-before-close') {
        accepted.resolve({ messageId: 'accepted-id' })
        await vi.waitFor(() => { expect(pendingAcknowledge).toHaveBeenCalledWith(submission) })
      }
      if (mode === 'ordered') {
        submitCallbacks[0]?.({ text: 'Second without an image.', images: [], delivery: 'queue' })
        await new Promise(resolve => { setTimeout(resolve, 0) })
        expect(promptRequest).toHaveBeenCalledOnce()
        ordered.resolve({ messageId: 'ordered-id' })
        await vi.waitFor(() => { expect(promptRequest).toHaveBeenCalledTimes(2) })
      }
      await new Promise(resolve => { setTimeout(resolve, 0) })
      if (mode === 'abort-delivery' || mode === 'rejected') {
        expect(restoreInput).toHaveBeenCalledWith(submission, childId)
      } else if (mode === 'accepted-before-close') {
        expect(restoreInput).not.toHaveBeenCalled()
      } else {
        const calls = promptRequest.mock.calls.map(call => call[0] as {
          childSessionId: string
          delivery: string
          content: readonly { type: string, text?: string, mediaType?: string, data?: string }[]
        })
        expect(calls).toHaveLength(mode === 'ordered' ? 2 : 1)
        expect(calls[0]).toMatchObject({ childSessionId: childId, delivery: mode === 'steer' ? 'steer' : 'queue' })
        expect(calls[0]?.content).toContainEqual({ type: 'text', text: 'Keep going.' })
        if (mode === 'queue') expect(calls[0]?.content).toContainEqual({ type: 'image', mediaType: 'image/png', data: 'AQ==' })
        else expect(calls[0]?.content).toEqual([{ type: 'text', text: 'Keep going.' }])
        if (mode === 'ordered') expect(calls[1]?.content).toEqual([{ type: 'text', text: 'Second without an image.' }])
        expect(restoreInput).not.toHaveBeenCalled()
        expect(notice).not.toHaveBeenCalled()
        expect(pendingPrepare).toHaveBeenCalled()
        expect(pendingAcknowledge).toHaveBeenCalled()
      }
      if (mode === 'abort-delivery') expect(notice).not.toHaveBeenCalled()
      if (mode === 'rejected') expect(notice).toHaveBeenCalledWith('delivery refused', { level: 'error' })
      expect(subagents.sendMessage).not.toHaveBeenCalled()
    } finally {
      await runtime.dispose()
      await ctx.fiber.dispose()
      await agentCtx.fiber.dispose()
    }
  })

  it('retains inspected-subagent delivery instead of acknowledging when sessions is mounted but child session is missing', async () => {
    const rootId = SessionId('session-steer-missing-root')
    const childId = SessionId('session-steer-missing-child')
    const ctx = new Context()
    await ctx.plugin(SessionStore)
    ctx.on('session/flush', () => {})
    const rootSession = createStoredSession(ctx, rootId)
    rootSession.append('subagent/catalog', {
      version: 0,
      childId,
      childCreatedAt: 1,
      mode: 'continuable',
      label: 'Steer child',
    })
    const childSession = createStoredSession(ctx, childId, { meta: { parentSession: rootId, origin: 'subagent', delegationDepth: 1 } })
    childSession.append('subagent/descriptor', { version: 2, mode: 'continuable', provider: 'spawn', label: 'Steer child' })
    const agentCtx = new Context()
    await agentCtx.plugin(CommandRuntime)
    agentCtx.provide('agentPresets', { defaultId: 'standard', presetForSession: () => 'standard', mount: async () => ({ id: 'standard' }) } as never)
    agentCtx.provide('sessionProjections', { stateOf: () => 'standard' } as never)
    agentCtx.provide('tools', { presentAs: () => () => undefined } as never)
    agentCtx.provide('permissionPresets', { names: [], optionOf: () => undefined, current: () => undefined } as never)
    ctx.provide('agentPresets', { defaultId: 'standard', presetForSession: () => 'standard', resolve: async () => ({ id: 'standard' }), mount: async () => ({ id: 'standard' }) } as never)
    ctx.provide('agentDefaultModel', { currentSelection: () => ({ provider: 'deepseek-official', model: 'deepseek-v4-pro' }) } as never)
    const rootAgent = { id: rootId, session: rootSession, status: 'idle', model: stubModel({ provider: 'deepseek', model: 'deepseek-chat' }), inbox: { nextTurn: [], nextStep: [] } } as unknown as Agent
    ctx.provide('agents', {
      create: async (opts: { setup?: (c: Context, a: Agent) => Promise<void> }) => {
        await opts.setup?.(agentCtx, rootAgent)
        return { agent: rootAgent, dispose: async () => undefined } as unknown as AgentHandle
      },
      get: (id: string) => id === rootId ? rootAgent : undefined,
    } as never)
    ctx.provide('subagents', {
      listDescendants: async () => [],
      prompt: vi.fn(async () => ({ messageId: 'missing-session-msg' })),
      rootOf: () => rootAgent,
      sendMessage: vi.fn(),
    } as never)
    const inspectCallbacks: Array<(id: string) => void> = []
    const submitCallbacks: Array<(submission: TuiSubmission) => void> = []
    const prepare = vi.fn(), acknowledge = vi.fn(), retain = vi.fn()
    const replaceSession = vi.fn()
    const tui = new Proxy({
      ...stubTui(),
      replaceSession,
      pendingInputs: { prepare, acknowledge, retain },
      onInspectSubagent: (handler: (id: string) => void) => { inspectCallbacks.push(handler); return () => {} },
      onInspectSubmit: (handler: (submission: TuiSubmission) => void) => { submitCallbacks.push(handler); return () => {} },
    } as unknown as Record<string, unknown>, {
      get(target, prop) {
        if (prop in target) return target[prop]
        return () => () => {}
      },
    }) as unknown as TuiService
    const runtime = new SessionRuntime(ctx, tui)
    const realGet = ctx.sessions.get.bind(ctx.sessions)
    try {
      await runtime.start()
      await inspectCallbacks[0]?.(childId)
      const hidden = vi.spyOn(ctx.sessions, 'get').mockImplementation(id => id === childId ? undefined : realGet(id))
      try {
        const submission: TuiSubmission = { text: 'steer while child unindexed', images: [] }
        submitCallbacks[0]?.(submission)
        await vi.waitFor(() => { expect(retain).toHaveBeenCalledWith(submission) })
        expect(prepare).toHaveBeenCalledWith(submission, 'missing-session-msg')
        expect(acknowledge).not.toHaveBeenCalled()
      } finally {
        hidden.mockRestore()
      }
    } finally {
      await runtime.dispose()
      await ctx.fiber.dispose()
      await agentCtx.fiber.dispose()
    }
  })
})

describe('SessionRuntime subagent catalog restore', () => {
  it('lists the children a resumed parent recorded in its own log', async () => {
    const ctx = new Context()
    await ctx.plugin(SessionStore)
    ctx.on('session/flush', () => {})
    const rootId = SessionId('session-catalog-root')
    const rootSession = createStoredSession(ctx, rootId)
    // A resumed parent never loads its children, so this durable fact is the
    // only thing that can still put them on the roster.
    rootSession.append('subagent/catalog', {
      version: 0,
      childId: SessionId('session-catalog-child'),
      childCreatedAt: 1,
      mode: 'continuable',
      label: 'Catalog child',
    })

    const agentCtx = new Context()
    await agentCtx.plugin(CommandRuntime)
    agentCtx.provide('agentPresets', {
      defaultId: 'standard',
      presetForSession: () => 'standard',
      resolve: async () => ({ id: 'standard' }),
      mount: async () => ({ id: 'standard' }),
    })
    agentCtx.provide('sessionProjections', { stateOf: () => 'standard' })
    agentCtx.provide('tools', { presentAs: () => () => undefined })
    agentCtx.provide('permissionPresets', { names: [], optionOf: () => undefined, current: () => undefined })

    const rootAgent = {
      id: rootId,
      session: rootSession,
      status: 'idle',
      model: stubModel({ provider: 'deepseek', model: 'deepseek-chat' }),
      inbox: { nextTurn: [], nextStep: [] },
    } as unknown as Agent
    ctx.provide('agentPresets', {
      defaultId: 'standard',
      presetForSession: () => 'standard',
      resolve: async () => ({ id: 'standard' }),
      mount: async () => ({ id: 'standard' }),
    })
    ctx.provide('agents', {
      create: async (options: { setup?: (context: typeof agentCtx, agent: Agent) => Promise<void> }) => {
        await options.setup?.(agentCtx, rootAgent)
        return { agent: rootAgent, dispose: async () => undefined } as unknown as AgentHandle
      },
      get: () => undefined,
    })
    ctx.provide('agentDefaultModel', {
      currentSelection: () => ({ provider: 'deepseek-official', model: 'deepseek-v4-pro' }),
    })
    ctx.provide('subagents', { listDescendants: async () => [], sendMessage: vi.fn(async () => 'sent-1') })

    const rosters: unknown[] = []
    // Activation touches far more of the TuiService than one roster assertion
    // needs; unknown members resolve to a no-op returning no-op.
    const tui = new Proxy(
      {
        ...(stubTui() as unknown as Record<string, unknown>),
        setSubagents: (roster: unknown) => { rosters.push(roster) },
      },
      {
        get(target: Record<string, unknown>, prop: string) {
          return prop in target ? target[prop] : () => () => {}
        },
      },
    ) as unknown as TuiService

    const runtime = new SessionRuntime(ctx, tui)
    try {
      await runtime.start()
      expect(rosters.at(-1)).toMatchObject({
        agents: [{ id: 'session-catalog-child', label: 'Catalog child', mode: 'continuable', phase: 'waiting' }],
      })
    } finally {
      await runtime.dispose()
      await ctx.fiber.dispose()
      await agentCtx.fiber.dispose()
    }
  })
})

describe('SessionRuntime workspace claim', () => {
  async function harness(cwd: string | undefined, registry?: Record<string, unknown>) {
    const ctx = new Context()
    await ctx.plugin(SessionStore)
    ctx.on('session/flush', () => {})
    const rootId = SessionId('session-workspace-root')
    const rootSession = createStoredSession(ctx, rootId, {
      meta: cwd === undefined ? {} : { cwd },
    })
    const agentCtx = new Context()
    await agentCtx.plugin(CommandRuntime)
    agentCtx.provide('agentPresets', {
      defaultId: 'standard',
      presetForSession: () => 'standard',
      resolve: async () => ({ id: 'standard' }),
      mount: async () => ({ id: 'standard' }),
    })
    agentCtx.provide('sessionProjections', { stateOf: () => 'standard' })
    agentCtx.provide('tools', { presentAs: () => () => undefined })
    agentCtx.provide('permissionPresets', { names: [], optionOf: () => undefined, current: () => undefined })
    const rootAgent = {
      id: rootId,
      session: rootSession,
      status: 'idle',
      model: stubModel({ provider: 'deepseek', model: 'deepseek-chat' }),
      inbox: { nextTurn: [], nextStep: [] },
    } as unknown as Agent
    ctx.provide('agentPresets', {
      defaultId: 'standard',
      presetForSession: () => 'standard',
      resolve: async () => ({ id: 'standard' }),
      mount: async () => ({ id: 'standard' }),
    })
    ctx.provide('agents', {
      create: async (options: { setup?: (context: typeof agentCtx, agent: Agent) => Promise<void> }) => {
        await options.setup?.(agentCtx, rootAgent)
        return { agent: rootAgent, dispose: async () => undefined } as unknown as AgentHandle
      },
      get: () => undefined,
    })
    ctx.provide('agentDefaultModel', {
      currentSelection: () => ({ provider: 'deepseek-official', model: 'deepseek-v4-pro' }),
    })
    ctx.provide('subagents', { listDescendants: async () => [], sendMessage: vi.fn(async () => 'sent-1') })
    const jobListeners: Array<(event: unknown) => void> = []
    ctx.provide('jobs', {
      events: {
        subscribe: (_filter: unknown, listener: (event: unknown) => void) => {
          jobListeners.push(listener)
          return () => {}
        },
      },
    } as never)
    if (registry !== undefined) ctx.provide('workspaceRegistry', registry)
    const calls: string[] = []
    const tui = new Proxy({ ...stubTui(), setModel: () => { calls.push('model') }, replaceSession: vi.fn(() => { calls.push('transcript') }) } as unknown as Record<string, unknown>, {
      get(target, prop) {
        return prop in target ? target[prop] : () => () => {}
      },
    }) as unknown as TuiService
    return { ctx, agentCtx, calls, tui, jobListeners, runtime: new SessionRuntime(ctx, tui) }
  }

  it('reports killed background jobs neutrally while keeping failed jobs at error level', async () => {
    const h = await harness('/tmp/omdsh-job-notices')
    try {
      await h.runtime.start()
      const owner = h.runtime.agent!.session.id
      Object.assign(h.ctx.agents, { get: (id: unknown) => (id === owner ? h.runtime.agent : undefined) })
      const emit = (job: Record<string, unknown>) => {
        for (const listener of h.jobListeners) listener({ type: 'settled', job })
      }
      emit({ id: 'bash-1', kind: 'bash', label: 'cd ~/model', status: 'killed', detail: 'signal: SIGTERM', startedAt: 1, owner })
      emit({ id: 'bash-2', kind: 'bash', label: 'pnpm test', status: 'failed', detail: 'exit code: 2', startedAt: 2, owner })
      const noticeCalls = vi.mocked(h.tui.notice).mock.calls
      const stopped = noticeCalls.find(([text]) => text.includes('bash-1 stopped'))
      const failed = noticeCalls.find(([text]) => text.includes('bash-2 failed'))
      expect(stopped?.[1]).toMatchObject({ process: true, processSource: 'job:bash-1' })
      expect(stopped?.[1]?.level).toBeUndefined()
      expect(failed?.[1]).toMatchObject({ process: true, processSource: 'job:bash-2', level: 'error' })
    } finally { await h.runtime.dispose(); await h.ctx.fiber.dispose(); await h.agentCtx.fiber.dispose() }
  })

  it('publishes the live model before a default save failure and retries without another selection event', async () => {
    const h = await harness('/tmp/omdsh-model-retry')
    const saveSelection = vi.fn().mockRejectedValueOnce(new Error('disk full')).mockResolvedValue(undefined)
    Object.assign(h.ctx.agentDefaultModel, { saveSelection })
    try {
      await h.runtime.start()
      const agent = h.runtime.agent!
      const select = vi.spyOn(agent.model, 'select')
      const selected = { provider: 'other', model: 'new-model' }
      h.calls.length = 0
      await expect(h.runtime.changeSelection(agent, selected, {})).rejects.toBeInstanceOf(DefaultModelSaveError)
      expect(h.runtime.selection(agent)).toEqual(selected)
      expect(h.calls).toContain('model')
      await h.runtime.changeSelection(agent, selected, {})
      expect(select).toHaveBeenCalledTimes(1)
      expect(saveSelection).toHaveBeenCalledTimes(2)
    } finally { await h.runtime.dispose(); await h.ctx.fiber.dispose(); await h.agentCtx.fiber.dispose() }
  })

  it('adopts the cwd workspace and attaches the activated session', async () => {
    const attachSession = vi.fn(async () => undefined)
    const create = vi.fn(async () => ({ attachSession }))
    const resolveByPath = vi.fn(async () => undefined)
    const { ctx, agentCtx, calls, runtime } = await harness('/tmp/omdsh-ws', { resolveByPath, create })
    try {
      await runtime.start()
      expect(calls.indexOf('model')).toBeGreaterThanOrEqual(0)
      expect(calls.indexOf('model')).toBeLessThan(calls.indexOf('transcript'))
      await new Promise(resolve => { setTimeout(resolve, 0) })
      expect(resolveByPath).toHaveBeenCalledWith('/tmp/omdsh-ws')
      expect(create).toHaveBeenCalledWith('/tmp/omdsh-ws')
      expect(attachSession).toHaveBeenCalledWith('session-workspace-root')
    } finally {
      await runtime.dispose()
      await ctx.fiber.dispose()
      await agentCtx.fiber.dispose()
    }
  })

  it('cancels interaction scopes on replacement, failed activation and disposal', async () => {
    const h = await harness(undefined)
    try {
      await h.runtime.start()
      const first = h.runtime.interactionSignal
      await h.runtime.newSession(h.runtime.agent!)
      expect(first.aborted).toBe(true)
      const second = h.runtime.interactionSignal
      expect(second.aborted).toBe(false)
      let failed: AbortSignal | undefined
      vi.mocked(h.tui.replaceSession).mockImplementationOnce(() => {
        failed = h.runtime.interactionSignal
        throw new Error('presentation failed')
      })
      await expect(h.runtime.newSession(h.runtime.agent!)).rejects.toThrow('presentation failed')
      expect(second.aborted).toBe(true)
      expect(failed?.aborted).toBe(true)
      const restored = h.runtime.interactionSignal
      expect(restored.aborted).toBe(false)
      expect(restored).not.toBe(second)
      await h.runtime.dispose()
      expect(restored.aborted).toBe(true)
    } finally {
      await h.runtime.dispose()
      await h.ctx.fiber.dispose()
      await h.agentCtx.fiber.dispose()
    }
  })

  it('starts fine with no registry and skips sessions without a cwd', async () => {
    const attachSession = vi.fn(async () => undefined)
    const create = vi.fn(async () => ({ attachSession }))
    const resolveByPath = vi.fn(async () => ({ attachSession }))
    const withRegistry = await harness(undefined, { resolveByPath, create })
    try {
      await withRegistry.runtime.start()
      await new Promise(resolve => { setTimeout(resolve, 0) })
      expect(resolveByPath).not.toHaveBeenCalled()
      expect(create).not.toHaveBeenCalled()
    } finally {
      await withRegistry.runtime.dispose()
      await withRegistry.ctx.fiber.dispose()
      await withRegistry.agentCtx.fiber.dispose()
    }
    const without = await harness('/tmp/omdsh-ws')
    try {
      await without.runtime.start()
    } finally {
      await without.runtime.dispose()
      await without.ctx.fiber.dispose()
      await without.agentCtx.fiber.dispose()
    }
  })
})

describe('SessionRuntime composer delivery', () => {
  function fixture() {
    const ctx = new Context(), tui = stubTui()
    Object.assign(tui, { pendingInputs: { prepare: vi.fn() } })
    const runtime = new SessionRuntime(ctx, tui)
    const active = vi.spyOn(runtime, 'assertActive').mockImplementation(() => {})
    const events: SessionEvent[] = []
    const agent = { status: 'running', session: { snapshotEvents: () => events }, followup: vi.fn(), steer: vi.fn() } as unknown as Agent
    const pngRef = { attachmentId: AttachmentId('steering-image'), mediaType: 'image/png' as const, bytes: 5, width: 1, height: 1 }
    const saveImages = vi.fn(async () => [pngRef])
    ctx.provide('attachments', { saveImages } as never)
    return { ctx, tui, runtime, active, events, agent, pngRef, saveImages }
  }

  it.each(['queue', 'steer'] as const)('delivers %s with the same ordered content and attachment references', async delivery => {
    const f = fixture()
    const file = { attachmentId: AttachmentId('steering-file'), name: '中文.txt', bytes: 3 }
    try {
      await f.runtime.send({ text: 'before after', images: [{ data: PNG_1X1, mediaType: 'image/png' }], files: [file],
        segments: [{ kind: 'text', text: 'before ' }, { kind: 'image', index: 0 }, { kind: 'text', text: 'after' }], delivery }, f.agent)
      const admit = delivery === 'steer' ? f.agent.steer : f.agent.followup
      expect(admit).toHaveBeenCalledOnce()
      expect(admit).toHaveBeenCalledWith(expect.objectContaining({ source: { kind: 'user' }, content: [
        { type: 'text', text: 'before ' }, { type: 'image', attachment: f.pngRef }, { type: 'text', text: 'after' }, { type: 'file', attachment: file },
      ] }))
      expect(delivery === 'steer' ? f.agent.followup : f.agent.steer).not.toHaveBeenCalled()
    } finally { await f.runtime.dispose(); await f.ctx.fiber.dispose() }
  })

  it('records the generated message identity before Harness admission', async () => {
    const f = fixture()
    const submission = { text: 'once', images: [] }
    vi.mocked(f.agent.followup).mockImplementation(message => {
      expect(f.tui.pendingInputs.prepare).toHaveBeenCalledWith(submission, message.id)
    })
    try {
      await f.runtime.send(submission, f.agent)
      expect(f.agent.followup).toHaveBeenCalledOnce()
    } finally { await f.runtime.dispose(); await f.ctx.fiber.dispose() }
  })

  it.each(['upload', 'stopped', 'switched', 'refused'])('rejects %s before admission so the runner can restore the complete draft', async failure => {
    const f = fixture()
    f.saveImages.mockImplementationOnce(async () => {
      if (failure === 'upload') throw new Error('upload failed')
      if (failure === 'stopped') Object.assign(f.agent, { status: 'idle' })
      if (failure === 'switched') f.active.mockImplementation(() => { throw new Error('session changed') })
      return [f.pngRef]
    })
    if (failure === 'refused') vi.mocked(f.agent.steer).mockImplementationOnce(() => { throw new Error('refused') })
    try {
      await expect(f.runtime.send({ text: 'keep', images: [{ data: PNG_1X1, mediaType: 'image/png' }], delivery: 'steer' }, f.agent)).rejects.toThrow()
      expect(f.agent.followup).not.toHaveBeenCalled()
      if (failure !== 'refused') expect(f.agent.steer).not.toHaveBeenCalled()
    } finally { await f.runtime.dispose(); await f.ctx.fiber.dispose() }
  })

  it.each(['queue', 'steer'] as const)('does not restore an already admitted %s when an event subscriber throws after claim', async delivery => {
    const f = fixture()
    vi.mocked(delivery === 'steer' ? f.agent.steer : f.agent.followup).mockImplementationOnce(message => {
      f.events.push({ type: 'agent/inbox/spliced', data: { target: delivery === 'steer' ? 'next-step' : 'next-turn', start: 0, inserted: [message] } } as SessionEvent)
      f.events.push({ type: 'agent/inbox/spliced', data: { target: delivery === 'steer' ? 'next-step' : 'next-turn', start: 0, inserted: [], removedCount: 1 } } as SessionEvent)
      throw new Error('subscriber failed')
    })
    try {
      await expect(f.runtime.send({ text: 'once', images: [], delivery }, f.agent)).resolves.toBe(true)
      expect(f.tui.notice).toHaveBeenCalledWith('subscriber failed', { level: 'error' })
    } finally { await f.runtime.dispose(); await f.ctx.fiber.dispose() }
  })

  it('waits for sessions.flush before resolving send and returns false on flush failure without restoring admitted input', async () => {
    const f = fixture()
    const pending = Promise.withResolvers<boolean>()
    const flush = vi.fn().mockImplementationOnce(() => pending.promise).mockRejectedValueOnce(new Error('disk full'))
    f.ctx.provide('sessions', { flush } as never)
    try {
      let settled = false
      const sending = f.runtime.send({ text: 'durability test', images: [] }, f.agent).then(value => { settled = true; return value })
      await vi.waitFor(() => { expect(flush).toHaveBeenCalledWith(f.agent.session) })
      expect(settled).toBe(false)
      pending.resolve(true)
      await expect(sending).resolves.toBe(true)
      expect(settled).toBe(true)

      await expect(f.runtime.send({ text: 'disk error test', images: [] }, f.agent)).resolves.toBe(false)
      expect(f.tui.notice).toHaveBeenCalledWith('disk full', { level: 'error' })
      expect(f.tui.restoreInput).not.toHaveBeenCalled()
    } finally { pending.resolve(true); await f.runtime.dispose(); await f.ctx.fiber.dispose() }
  })

  it('retains admitted input across in-memory refreshes when flush returns false and clears it once a later flush returns true', async () => {
    const { mkdtempSync, rmSync } = await import('node:fs')
    const { tmpdir } = await import('node:os')
    const { join } = await import('node:path')
    const { PendingInputs } = await import('./pending-inputs.ts')
    const ctx = new Context()
    const root = mkdtempSync(join(tmpdir(), 'omdsh-retain-flush-'))
    const pending = new PendingInputs(root, () => {})
    const sessionId = SessionId('retain-session')
    const events: SessionEvent[] = []
    const session = { id: sessionId, header: { id: sessionId, cwd: '/tmp' }, snapshotEvents: () => events }
    const agentCtx = new Context()
    await agentCtx.plugin(CommandRuntime)
    agentCtx.provide('agentPresets', { defaultId: 'standard', presetForSession: () => 'standard', mount: async () => ({ id: 'standard' }) } as never)
    agentCtx.provide('sessionProjections', { stateOf: () => 'standard' } as never)
    agentCtx.provide('tools', { presentAs: () => () => undefined } as never)
    agentCtx.provide('permissionPresets', { names: [], optionOf: () => undefined, current: () => undefined } as never)
    const agent = {
      id: sessionId,
      session,
      status: 'running',
      model: stubModel({ provider: 'deepseek-official', model: 'deepseek-v4-pro' }),
      inbox: { nextTurn: [], nextStep: [] },
      followup: vi.fn((message: { id: string }) => {
        events.push({ type: 'agent/inbox/spliced', data: { target: 'next-turn', start: 0, inserted: [message] } } as SessionEvent)
      }),
      steer: vi.fn(),
    } as unknown as Agent
    const flush = vi.fn().mockResolvedValueOnce(false).mockResolvedValueOnce(true)
    ctx.provide('tools', { getAll: () => [] } as never)
    ctx.provide('sessions', { flush, get: () => session, list: () => [session] } as never)
    ctx.provide('agentPresets', { defaultId: 'standard', presetForSession: () => 'standard', resolve: async () => ({ id: 'standard' }), mount: async () => ({ id: 'standard' }) } as never)
    ctx.provide('agentDefaultModel', { currentSelection: () => ({ provider: 'deepseek-official', model: 'deepseek-v4-pro' }) } as never)
    ctx.provide('agents', {
      create: async (opts: { setup?: (c: Context, a: Agent) => Promise<void> }) => {
        await opts.setup?.(agentCtx, agent)
        return { agent, dispose: async () => undefined } as unknown as AgentHandle
      },
      get: (id: SessionId) => id === sessionId ? agent : undefined,
    } as never)

    const tui = new Proxy({
      ...stubTui(),
      pendingInputs: {
        prepare: (s: TuiSubmission, id: string) => pending.prepare(s, id),
        retain: (s: TuiSubmission) => pending.retain(s),
        reconcile: (id: string, accepted: ReadonlySet<string>, active?: ReadonlySet<string>) => pending.reconcile(id, accepted, active),
      },
    } as unknown as Record<string, unknown>, {
      get(obj, prop) { return prop in obj ? obj[prop] : () => () => {} },
    }) as unknown as TuiService
    const runtime = new SessionRuntime(ctx, tui)
    try {
      await runtime.start()
      const first: TuiSubmission = { text: 'unconfirmed prompt', images: [] }
      pending.take(first, sessionId)
      expect(await runtime.send(first, agent)).toBe(false)
      pending.retain(first)
      expect(pending.session(sessionId).queued).toEqual([first])

      // An in-memory transcript refresh must NOT discard unconfirmed origin:'send' recovery.
      ctx.emit('tools/change' as never)
      expect(pending.session(sessionId).queued).toEqual([first])

      // A subsequent confirmed flush (true) reconciles and clears the retained submission.
      const second: TuiSubmission = { text: 'confirmed prompt', images: [] }
      pending.take(second, sessionId)
      expect(await runtime.send(second, agent)).toBe(true)
      pending.finish(second)
      expect(pending.session(sessionId).queued).toEqual([])
      expect(new PendingInputs(root, () => {}).session(sessionId).queued).toEqual([])
    } finally {
      await runtime.dispose()
      rmSync(root, { recursive: true, force: true })
      await ctx.fiber.dispose()
      await agentCtx.fiber.dispose()
    }
  })
})

describe('SessionRuntime continuation and full prompt retry', () => {
  function fixture() {
    const ctx = new Context(), tui = stubTui()
    Object.assign(tui, { pendingInputs: { list: vi.fn(() => []) } })
    const runtime = new SessionRuntime(ctx, tui)
    vi.spyOn(runtime, 'assertActive').mockImplementation(() => {})
    let events: readonly SessionEvent[] = []
    const agent = { status: 'idle', inbox: { nextTurn: [], nextStep: [] }, session: { snapshotEvents: () => events }, followup: vi.fn(),
      runMaintenance: vi.fn(async (task: (signal: AbortSignal) => unknown) => task(new AbortController().signal)),
    } as unknown as Agent
    const setEvents = (next: unknown[]) => { events = next as SessionEvent[] }
    const failed = () => setEvents([
      { type: 'turn/start' },
      { type: 'user/message', surfaceOp: 'append', data: createUserMessage({ source: { kind: 'user' }, content: [{ type: 'text', text: 'once' }] }) },
      { type: 'assistant/attempt' },
      { type: 'turn/end', seq: 7, data: { reason: { kind: 'error', error: { code: 'SERVER' } } } },
    ])
    const dispose = async () => { await runtime.dispose(); await ctx.fiber.dispose() }
    return { ctx, tui, runtime, agent, setEvents, failed, dispose }
  }

  it.each([false, true])('resends ordered durable blocks with fresh identity, including attachment-only=%s', async onlyAttachments => {
    const f = fixture()
    const file = { attachmentId: AttachmentId('saved-file'), bytes: 3, name: 'notes.txt' }
    const image = { attachmentId: AttachmentId('saved-image'), bytes: 3, width: 1, height: 1, mediaType: 'image/png' as const }
    const message = createUserMessage({ source: { kind: 'user' }, content: [
      ...onlyAttachments ? [] : [{ type: 'text' as const, text: 'before' }],
      { type: 'image', attachment: image }, { type: 'file', attachment: file },
      ...onlyAttachments ? [] : [{ type: 'text' as const, text: 'after' }],
    ] })
    f.setEvents([{ type: 'user/message', data: message }, { type: 'user/message', data: createUserMessage({ source: { kind: 'retry' }, content: [] }) }])
    try {
      expect(await f.runtime.retryLastPrompt(f.agent)).toBe(true)
      const sent = vi.mocked(f.agent.followup).mock.calls[0]![0]
      expect(sent.content).toEqual(message.content)
      expect(sent.id).not.toBe(message.id)
      expect(sent.source).toEqual({ kind: 'user' })
      expect(f.agent.runMaintenance).toHaveBeenCalledOnce()
    } finally { await f.dispose() }
  })

  it('continues with empty retry input and rejects obsolete failure actions', async () => {
    const f = fixture(); f.failed()
    try {
      await expect(f.runtime.continueGeneration(f.agent, 6)).rejects.toThrow('No recoverable')
      expect(f.agent.followup).not.toHaveBeenCalled()
      await f.runtime.continueGeneration(f.agent, 7)
      expect(f.agent.followup).toHaveBeenCalledWith(expect.objectContaining({ content: [], source: { kind: 'retry' } }))
      f.setEvents([{ type: 'turn/start' }])
      await expect(f.runtime.continueGeneration(f.agent, 7)).rejects.toThrow('No recoverable')
      expect(f.agent.followup).toHaveBeenCalledOnce()
    } finally { await f.dispose() }
  })

  it.each(['busy', 'queue', 'steer', 'local', 'cancel', 'question'])('rejects %s before either operation admits input', async condition => {
    const f = fixture(); f.failed()
    const signal = new AbortController()
    const message = createUserMessage({ source: { kind: 'user' }, content: [{ type: 'text', text: 'pending' }] })
    if (condition === 'busy') Object.assign(f.agent, { status: 'running' })
    if (condition === 'queue') Object.assign(f.agent.inbox, { nextTurn: [message] })
    if (condition === 'steer') Object.assign(f.agent.inbox, { nextStep: [message] })
    if (condition === 'local') vi.mocked(f.tui.pendingInputs.list).mockReturnValue([{}] as never)
    if (condition === 'cancel') signal.abort()
    if (condition === 'question') f.ctx.provide('sessionProjections', { getProjections: () => ({ values: { userQuestions: { active: [{ state: 'open' }] } } }) } as never)
    try {
      await expect(f.runtime.continueGeneration(f.agent, 7, signal.signal)).rejects.toThrow()
      await expect(f.runtime.retryLastPrompt(f.agent, signal.signal)).rejects.toThrow()
      expect(f.agent.followup).not.toHaveBeenCalled()
    } finally { await f.dispose() }
  })

  it('rechecks pending work inside the maintenance claim and preserves pre-admission failures', async () => {
    const f = fixture(); f.failed()
    vi.mocked(f.agent.runMaintenance).mockImplementationOnce(async task => {
      Object.assign(f.agent, { status: 'running' })
      return task(new AbortController().signal)
    })
    try {
      await expect(f.runtime.continueGeneration(f.agent)).rejects.toThrow('Wait for')
      expect(f.agent.followup).not.toHaveBeenCalled()
      Object.assign(f.agent, { status: 'idle' })
      vi.mocked(f.agent.followup).mockImplementationOnce(() => { throw new Error('not accepted') })
      await expect(f.runtime.continueGeneration(f.agent)).rejects.toThrow('not accepted')
    } finally { await f.dispose() }
  })

  it('blocks repetition while a composer attachment is still uploading', async () => {
    const f = fixture(); f.failed()
    let release!: () => void
    f.ctx.provide('attachments', { saveImages: async () => { await new Promise<void>(resolve => { release = resolve }); return [] } } as never)
    const send = f.runtime.send({ text: 'upload', images: [{ data: PNG_1X1, mediaType: 'image/png' }] }, f.agent)
    try {
      await expect(f.runtime.continueGeneration(f.agent)).rejects.toThrow('Wait for')
      await expect(f.runtime.retryLastPrompt(f.agent)).rejects.toThrow('Wait for')
    } finally { release(); await send.catch(() => {}); await f.dispose() }
  })
})

describe('SessionRuntime background session coordination', () => {
  function fixture() {
    const ctx = new Context()
    ctx.provide('sessionTitle', { rename: vi.fn() } as never)
    ctx.provide('sessions', { list: () => [], get: () => undefined, flush: vi.fn(async () => true) } as never)
    ctx.provide('agentDefaultModel', { currentSelection: () => ({ provider: 'deepseek-official', model: 'deepseek-v4-pro' }) } as never)
    const active = { id: SessionId('active'), session: { id: SessionId('active'), header: { cwd: '/tmp' }, snapshotEvents: () => [] }, status: 'idle',
      model: stubModel({ provider: 'deepseek-official', model: 'deepseek-v4-pro' }), inbox: { nextTurn: [], nextStep: [] } } as unknown as Agent
    const target = { id: SessionId('cold-1'), session: { id: SessionId('cold-1'), header: { cwd: '/tmp' }, snapshotEvents: () => [] }, status: 'idle',
      model: stubModel({ provider: 'deepseek-official', model: 'deepseek-v4-pro' }), inbox: { nextTurn: [], nextStep: [] } } as unknown as Agent
    const tui = new Proxy({ ...stubTui() } as unknown as Record<string, unknown>, {
      get(obj, prop) { return prop in obj ? obj[prop] : () => () => {} },
    }) as unknown as TuiService
    const runtime = new SessionRuntime(ctx, tui)
    vi.spyOn(runtime, 'assertActive').mockImplementation(() => {})
    vi.spyOn(runtime, 'refreshRecent').mockResolvedValue()
    return { ctx, tui, runtime, active, target }
  }

  it('adopts a resident running background handle via takeHandle without disposing it', async () => {
    const f = fixture()
    const runningTarget = {
      ...f.target,
      status: 'running',
    } as unknown as Agent
    const dispose = vi.fn(async () => {})
    const rootCtx = new Context()
    await rootCtx.plugin(CommandRuntime)
    rootCtx.provide('permissionPresets', { names: ['workspace-write'], optionOf: () => ({ name: 'workspace-write' }), current: () => 'workspace-write' } as never)
    rootCtx.provide('tui', f.tui)
    rootCtx.commands.register({ name: 'permission', description: 'upstream permission', handler: async () => ({ kind: 'success' }) })
    const { createScope } = await import('@deepseek-ai/dsh-scope')
    let agentScope!: ReturnType<typeof createScope>
    await rootCtx.plugin(Object.assign((inner: Context) => {
      agentScope = createScope(inner, runningTarget)
    }, { inject: ['commands'] }))

    const order: string[] = []
    const takeHandle = vi.fn(async (id: SessionId, adopt?: (ctx: Context, agent: Agent) => Promise<void> | void) => {
      order.push(`take:${id}`)
      await adopt?.(agentScope.ctx, runningTarget)
      return { handle: { agent: runningTarget, dispose } as unknown as AgentHandle, agentPreset: 'standard' }
    })
    const withSessionLock = vi.fn(async (id: SessionId, task: () => Promise<unknown>) => {
      order.push(`lock:${id}`)
      return task()
    })
    const release = vi.fn(async () => { order.push('release') })
    const resume = vi.fn(async () => { throw new Error('should not cold resume') })
    f.ctx.provide('sessionController' as never, { takeHandle, withSessionLock, release } as never)
    f.ctx.provide('agents', { get: () => undefined, resume } as never)
    try {
      await f.runtime.resumeSession(f.active, 'cold-1', new AbortController().signal)
      expect(order).toEqual(['lock:cold-1', 'take:cold-1'])
      expect(release).not.toHaveBeenCalled()
      expect(resume).not.toHaveBeenCalled()
      expect(dispose).not.toHaveBeenCalled()
      expect(f.runtime.agent).toBe(runningTarget)
      expect(rootCtx.commands.find(runningTarget, 'permission')?.description).toBe('Choose the session access level')
    } finally {
      await f.runtime.dispose()
      await rootCtx.fiber.dispose()
      await f.ctx.fiber.dispose()
    }
  })

  it('releases any background resident handle before resuming a durable session', async () => {
    const f = fixture()
    const order: string[] = []
    const release = vi.fn(async (id: SessionId) => { order.push(`release:${id}`) })
    const resume = vi.fn(async (opts: { resumeSessionId: SessionId; setup?: (agentCtx: Context, agent: Agent) => Promise<void> }) => {
      order.push(`resume:${opts.resumeSessionId}`)
      const agentCtx = new Context()
      await agentCtx.plugin(CommandRuntime)
      agentCtx.provide('agentPresets', { defaultId: 'standard', presetForSession: () => 'standard', mount: async () => ({ id: 'standard' }) } as never)
      agentCtx.provide('sessionProjections', { stateOf: () => undefined } as never)
      agentCtx.provide('tools', { presentAs: () => () => undefined } as never)
      agentCtx.provide('permissionPresets', { names: [], optionOf: () => undefined, current: () => undefined } as never)
      await opts.setup?.(agentCtx, f.target)
      return { agent: f.target, dispose: async () => { await agentCtx.fiber.dispose() } } as unknown as AgentHandle
    })
    f.ctx.provide('sessionController' as never, { release } as never)
    f.ctx.provide('agents', { get: () => undefined, resume } as never)
    try {
      await f.runtime.resumeSession(f.active, 'cold-1', new AbortController().signal)
      expect(order).toEqual(['release:cold-1', 'resume:cold-1'])
      expect(f.runtime.agent).toBe(f.target)
    } finally {
      await f.runtime.dispose()
      await f.ctx.fiber.dispose()
    }
  })

  it('renames a live background-resident session directly and releases before resuming cold sessions', async () => {
    const f = fixture()
    const order: string[] = []
    const release = vi.fn(async (id: SessionId) => { order.push(`release:${id}`) })
    const liveAgent = { id: SessionId('live-other'), session: { id: SessionId('live-other'), snapshotEvents: () => [] } } as unknown as Agent
    let liveMap: Record<string, Agent | undefined> = { 'live-other': liveAgent }
    const resume = vi.fn(async (opts: { resumeSessionId: SessionId }) => {
      order.push(`resume:${opts.resumeSessionId}`)
      return { agent: { id: opts.resumeSessionId, session: { id: opts.resumeSessionId, snapshotEvents: () => [] } }, dispose: vi.fn(async () => {}) } as unknown as AgentHandle
    })
    f.ctx.provide('sessionController' as never, { release } as never)
    f.ctx.provide('agents', { get: (id: SessionId) => liveMap[String(id)], resume } as never)
    try {
      await f.runtime.renameSession(f.active, 'live-other', 'Live Title', new AbortController().signal)
      expect(f.ctx.sessionTitle.rename).toHaveBeenCalledWith(liveAgent.session, 'Live Title')
      expect(resume).not.toHaveBeenCalled()
      expect(release).not.toHaveBeenCalled()

      liveMap = {}
      await f.runtime.renameSession(f.active, 'cold-2', 'Cold Title', new AbortController().signal)
      expect(order).toEqual(['release:cold-2', 'resume:cold-2'])
      expect(f.ctx.sessionTitle.rename).toHaveBeenCalledWith(expect.objectContaining({ id: 'cold-2' }), 'Cold Title')
    } finally {
      await f.runtime.dispose()
      await f.ctx.fiber.dispose()
    }
  })

  it('preserves undelivered user inbox messages in order across session switches and skips failed activations', async () => {
    const ctx = new Context()
    await ctx.plugin(SessionStore)
    ctx.on('session/flush', () => {})
    const firstId = SessionId('session-switch-1')
    const secondId = SessionId('session-switch-2')
    const firstSession = createStoredSession(ctx, firstId, { meta: { cwd: '/tmp' } })
    const secondSession = createStoredSession(ctx, secondId, { meta: { cwd: '/tmp' } })
    const agentCtx = new Context()
    await agentCtx.plugin(CommandRuntime)
    agentCtx.provide('agentPresets', { defaultId: 'standard', presetForSession: () => 'standard', mount: async () => ({ id: 'standard' }) } as never)
    agentCtx.provide('sessionProjections', { stateOf: () => undefined } as never)
    agentCtx.provide('tools', { presentAs: () => () => undefined } as never)
    agentCtx.provide('permissionPresets', { names: [], optionOf: () => undefined, current: () => undefined } as never)

    const imgRef = { attachmentId: AttachmentId('missing-img'), mediaType: 'image/png' as const, bytes: 5, width: 1, height: 1 }
    const fileRef = { attachmentId: AttachmentId('kept-file'), name: 'notes.txt', bytes: 10 }
    const steerMsg = createUserMessage({ source: { kind: 'user' }, content: [{ type: 'text', text: 'steer first' }] })
    const systemMsg = createUserMessage({ source: { kind: 'schedule' } as never, content: [{ type: 'text', text: 'system reminder' }] })
    const queueWithMissingImg = createUserMessage({
      source: { kind: 'user' },
      content: [{ type: 'text', text: 'keep text despite missing image' }, { type: 'image', attachment: imgRef }, { type: 'file', attachment: fileRef }],
    })
    const firstAgent = {
      id: firstId,
      session: firstSession,
      status: 'idle',
      model: stubModel({ provider: 'deepseek-official', model: 'deepseek-v4-pro' }),
      inbox: { nextStep: [steerMsg, systemMsg], nextTurn: [queueWithMissingImg] },
    } as unknown as Agent
    const secondAgent = {
      id: secondId,
      session: secondSession,
      status: 'idle',
      model: stubModel({ provider: 'deepseek-official', model: 'deepseek-v4-pro' }),
      inbox: { nextStep: [], nextTurn: [] },
    } as unknown as Agent

    let count = 0
    const firstDispose = vi.fn(async () => undefined)
    const secondDispose = vi.fn(async () => undefined)
    ctx.provide('agentPresets', { defaultId: 'standard', presetForSession: () => 'standard', resolve: async () => ({ id: 'standard' }), mount: async () => ({ id: 'standard' }) } as never)
    ctx.provide('agentDefaultModel', { currentSelection: () => ({ provider: 'deepseek-official', model: 'deepseek-v4-pro' }) } as never)
    ctx.provide('attachments', { readImage: vi.fn(async () => undefined) } as never)
    ctx.provide('agents', {
      create: async (opts: { setup?: (c: Context, a: Agent) => Promise<void> }) => {
        const current = ++count
        const chosen = current === 1 ? firstAgent : secondAgent
        await opts.setup?.(agentCtx, chosen)
        return { agent: chosen, dispose: current === 1 ? firstDispose : secondDispose } as unknown as AgentHandle
      },
      get: () => undefined,
    } as never)

    const { mkdtempSync, rmSync, writeFileSync } = await import('node:fs')
    const { tmpdir } = await import('node:os')
    const { join } = await import('node:path')
    const { PendingInputs } = await import('./pending-inputs.ts')
    const parentDir = mkdtempSync(join(tmpdir(), 'omdsh-switch-pending-'))
    const blockedRoot = join(parentDir, 'blocked-file')
    writeFileSync(blockedRoot, 'not-a-directory')
    const failingPending = new PendingInputs(blockedRoot, () => {})
    const pendingRoot = mkdtempSync(join(tmpdir(), 'omdsh-switch-ok-'))
    const workingPending = new PendingInputs(pendingRoot, () => {})
    let currentPending = failingPending

    const notice = vi.fn()
    const replaceSession = vi.fn()
    const pendingInputs = {
      preserveMany: (sessionId: string, entries: readonly { submission: TuiSubmission; messageId?: string }[]) =>
        currentPending.preserveMany(sessionId, entries),
      reconcile: (sessionId: string, accepted: ReadonlySet<string>, activeInboxIds?: ReadonlySet<string>) =>
        currentPending.reconcile(sessionId, accepted, activeInboxIds),
    }
    const tui = new Proxy({ ...stubTui(), notice, replaceSession, pendingInputs } as unknown as Record<string, unknown>, {
      get(obj, prop) { return prop in obj ? obj[prop] : () => () => {} },
    }) as unknown as TuiService

    const runtime = new SessionRuntime(ctx, tui)
    try {
      await runtime.start()

      // Unwritable recovery directory aborts the switch before swapping or disposing firstAgent.
      await expect(runtime.newSession(firstAgent)).rejects.toThrow('Could not save unsent queued messages before switching sessions.')
      expect(runtime.agent).toBe(firstAgent)
      expect(firstDispose).not.toHaveBeenCalled()
      expect(secondDispose).toHaveBeenCalledOnce()
      expect(failingPending.session(firstId).queued).toEqual([])
      expect(notice).not.toHaveBeenCalled()

      // Switch to writable PendingInputs; a failed presentation still rolls back cleanly without duplicates.
      currentPending = workingPending
      count = 1
      replaceSession.mockImplementationOnce(() => { throw new Error('switch aborted') })
      await expect(runtime.newSession(firstAgent)).rejects.toThrow('switch aborted')
      expect(runtime.agent).toBe(firstAgent)
      expect(firstDispose).not.toHaveBeenCalled()
      expect(secondDispose).toHaveBeenCalledTimes(2)
      expect(workingPending.session(firstId).queued).toEqual([])
      expect(notice).not.toHaveBeenCalled()

      // Successful switch preserves only user-authored messages in nextStep -> nextTurn order.
      count = 1
      await runtime.newSession(firstAgent)
      expect(workingPending.session(firstId).queued).toEqual([
        { text: 'steer first', images: [], literal: true, delivery: 'steer' },
        {
          text: 'keep text despite missing image',
          images: [],
          files: [fileRef],
          segments: [{ kind: 'text', text: 'keep text despite missing image' }, { kind: 'file', index: 0 }],
          literal: true,
          delivery: 'queue',
        },
      ])
      expect(notice).toHaveBeenCalledWith('Saved 2 unsent queued messages for the previous session. Resume it and open /queue to review.')

      // Resuming a session whose inbox is still live (mid-switch crash) OR already consumed as user/message reconciles away duplicates.
      const reopenedStillLive = new PendingInputs(pendingRoot, () => {})
      reopenedStillLive.reconcile(firstId, new Set([steerMsg.id, queueWithMissingImg.id]), new Set([steerMsg.id, queueWithMissingImg.id]))
      expect(reopenedStillLive.session(firstId).queued).toEqual([])
    } finally {
      await runtime.dispose()
      rmSync(parentDir, { recursive: true, force: true })
      rmSync(pendingRoot, { recursive: true, force: true })
      await ctx.fiber.dispose()
      await agentCtx.fiber.dispose()
    }
  })

  it('keeps unpersisted recovery on activation rollback, returns adopted handles on failed /resume, and deduplicates consumed inbox', async () => {
    const { mkdtempSync, rmSync, writeFileSync } = await import('node:fs')
    const { tmpdir } = await import('node:os')
    const { join } = await import('node:path')
    const { PendingInputs } = await import('./pending-inputs.ts')
    const root = mkdtempSync(join(tmpdir(), 'omdsh-rollback-p1-'))
    const pendingRoot = join(root, 'pending')
    const blockedRoot = join(root, 'blocked-file')
    writeFileSync(blockedRoot, 'not-a-directory')
    const workingPending = new PendingInputs(pendingRoot, () => {})
    const blockedPending = new PendingInputs(blockedRoot, () => {})
    let currentPending = workingPending

    const ctx = new Context()
    const firstId = SessionId('rollback-first')
    const secondId = SessionId('rollback-second')
    const bgId = SessionId('bg-running')
    const events1: SessionEvent[] = []
    const session1 = { id: firstId, header: { id: firstId, cwd: '/tmp' }, snapshotEvents: () => events1 }
    const session2 = { id: secondId, header: { id: secondId, cwd: '/tmp' }, snapshotEvents: () => [] }
    const bgSession = { id: bgId, header: { id: bgId, cwd: '/tmp' }, snapshotEvents: () => [] }
    const agentCtx = new Context()
    await agentCtx.plugin(CommandRuntime)
    agentCtx.provide('agentPresets', { defaultId: 'standard', presetForSession: () => 'standard', mount: async () => ({ id: 'standard' }) } as never)
    agentCtx.provide('sessionProjections', { stateOf: () => 'standard' } as never)
    agentCtx.provide('tools', { presentAs: () => () => undefined } as never)
    agentCtx.provide('permissionPresets', { names: [], optionOf: () => undefined, current: () => undefined } as never)

    const queuedInFirst = createUserMessage({ source: { kind: 'user' }, content: [{ type: 'text', text: 'still queued' }] })
    const firstAgent = {
      id: firstId,
      session: session1,
      status: 'running',
      model: stubModel({ provider: 'deepseek-official', model: 'deepseek-v4-pro' }),
      inbox: { nextStep: [], nextTurn: [queuedInFirst] },
      followup: vi.fn((msg: UserMessage) => {
        events1.push({ type: 'agent/inbox/spliced', data: { target: 'next-turn', start: 0, inserted: [msg] } } as SessionEvent)
      }),
    } as unknown as Agent
    const secondAgent = {
      id: secondId,
      session: session2,
      status: 'idle',
      model: stubModel({ provider: 'deepseek-official', model: 'deepseek-v4-pro' }),
      inbox: { nextStep: [], nextTurn: [] },
    } as unknown as Agent
    const bgAgent = {
      id: bgId,
      session: bgSession,
      status: 'running',
      model: stubModel({ provider: 'deepseek-official', model: 'deepseek-v4-pro' }),
      inbox: { nextStep: [], nextTurn: [] },
    } as unknown as Agent
    const bgDispose = vi.fn(async () => {})
    const bgHandle = { agent: bgAgent, dispose: bgDispose } as unknown as AgentHandle
    let residentInBg = true
    const controllerMock = {
      takeHandle: vi.fn(async (id: SessionId) => {
        if (String(id) === bgId && residentInBg) {
          residentInBg = false
          return { handle: bgHandle, agentPreset: 'standard' }
        }
        return undefined
      }),
      returnHandle: vi.fn((id: SessionId, handle: AgentHandle) => {
        if (String(id) === bgId && handle === bgHandle && !residentInBg) {
          residentInBg = true
          return true
        }
        return false
      }),
      withSessionLock: async (_id: SessionId, task: () => Promise<unknown>) => task(),
    }

    let createCount = 0
    const flush = vi.fn(async () => false)
    ctx.provide('sessions', { flush, get: (id: SessionId) => id === firstId ? session1 : undefined, list: () => [session1] } as never)
    ctx.provide('sessionController' as never, controllerMock as never)
    ctx.provide('agentPresets', { defaultId: 'standard', presetForSession: () => 'standard', resolve: async () => ({ id: 'standard' }), mount: async () => ({ id: 'standard' }) } as never)
    ctx.provide('agentDefaultModel', { currentSelection: () => ({ provider: 'deepseek-official', model: 'deepseek-v4-pro' }) } as never)
    ctx.provide('agents', {
      create: async (opts: { setup?: (c: Context, a: Agent) => Promise<void> }) => {
        const chosen = ++createCount === 1 ? firstAgent : secondAgent
        await opts.setup?.(agentCtx, chosen)
        return { agent: chosen, dispose: async () => {} } as unknown as AgentHandle
      },
      get: (id: SessionId) => id === firstId ? firstAgent : undefined,
    } as never)

    const replaceSession = vi.fn()
    const tui = new Proxy({
      ...stubTui(),
      replaceSession,
      pendingInputs: {
        prepare: (s: TuiSubmission, id: string) => currentPending.prepare(s, id),
        retain: (s: TuiSubmission) => currentPending.retain(s),
        preserveMany: (id: string, entries: readonly { submission: TuiSubmission; messageId?: string }[]) =>
          currentPending.preserveMany(id, entries),
        reconcile: (id: string, accepted: ReadonlySet<string>, active?: ReadonlySet<string>) =>
          currentPending.reconcile(id, accepted, active),
      },
    } as unknown as Record<string, unknown>, {
      get(obj, prop) { return prop in obj ? obj[prop] : () => () => {} },
    }) as unknown as TuiService

    const runtime = new SessionRuntime(ctx, tui)
    try {
      await runtime.start()
      // Unpersisted origin:'send' item retained in PendingInputs (flush returns false).
      const unpersisted: TuiSubmission = { text: 'unpersisted item', images: [] }
      workingPending.take(unpersisted, firstId)
      expect(await runtime.send(unpersisted, firstAgent)).toBe(false)
      workingPending.retain(unpersisted)
      expect(workingPending.session(firstId).queued).toEqual([unpersisted])

      // Failed /new presentation rolls back using 'refresh', keeping unpersisted item in memory & disk while cleaning origin:'inbox'.
      replaceSession.mockImplementationOnce(() => { throw new Error('boom during open') })
      await expect(runtime.newSession(firstAgent)).rejects.toThrow('boom during open')
      expect(runtime.agent).toBe(firstAgent)
      expect(workingPending.session(firstId).queued).toEqual([unpersisted])
      expect(new PendingInputs(pendingRoot, () => {}).session(firstId).queued).toEqual([unpersisted])

      // Failed /resume (unwritable pending dir) returns adopted background handle without calling dispose().
      currentPending = blockedPending
      await expect(runtime.resumeSession(firstAgent, bgId, new AbortController().signal))
        .rejects.toThrow('Could not save unsent queued messages')
      expect(runtime.agent).toBe(firstAgent)
      expect(bgDispose).not.toHaveBeenCalled()
      expect(controllerMock.returnHandle).toHaveBeenCalledWith(bgId, bgHandle)
      expect(residentInBg).toBe(true)

      // Consumed background user/message event removes stale origin:'inbox' recovery on resume.
      currentPending = workingPending
      const consumedId = 'consumed-before-resume'
      const recoveredMsg: TuiSubmission = { text: 'already ran in bg', images: [], literal: true, delivery: 'queue' }
      workingPending.preserveMany(bgId, [{ submission: recoveredMsg, messageId: consumedId }])
      bgSession.snapshotEvents = () => [
        { type: 'user/message', seq: 1, time: 1, data: { id: consumedId, source: { kind: 'user' }, content: [{ type: 'text', text: 'already ran in bg' }] } } as unknown as SessionEvent,
      ]
      await runtime.resumeSession(firstAgent, bgId, new AbortController().signal)
      expect(workingPending.session(bgId).queued).toEqual([])
    } finally {
      await runtime.dispose()
      rmSync(root, { recursive: true, force: true })
      await ctx.fiber.dispose()
      await agentCtx.fiber.dispose()
    }
  })

  it('salvages healthy peer images when another image fails and aborts switch rather than saving empty message', async () => {
    const ctx = new Context()
    await ctx.plugin(SessionStore)
    ctx.on('session/flush', () => {})
    const firstId = SessionId('salvage-first')
    const secondId = SessionId('salvage-second')
    const firstSession = createStoredSession(ctx, firstId, { meta: { cwd: '/tmp' } })
    const secondSession = createStoredSession(ctx, secondId, { meta: { cwd: '/tmp' } })
    const agentCtx = new Context()
    await agentCtx.plugin(CommandRuntime)
    agentCtx.provide('agentPresets', { defaultId: 'standard', presetForSession: () => 'standard', mount: async () => ({ id: 'standard' }) } as never)
    agentCtx.provide('sessionProjections', { stateOf: () => 'standard' } as never)
    agentCtx.provide('tools', { presentAs: () => () => undefined } as never)
    agentCtx.provide('permissionPresets', { names: [], optionOf: () => undefined, current: () => undefined } as never)

    const goodRef = { attachmentId: AttachmentId('good-img'), mediaType: 'image/png' as const, bytes: 3, width: 1, height: 1 }
    const badRef = { attachmentId: AttachmentId('bad-img'), mediaType: 'image/png' as const, bytes: 3, width: 1, height: 1 }
    const goodBytes = new Uint8Array([1, 2, 3])
    const mixedMsg = createUserMessage({
      source: { kind: 'user' },
      content: [{ type: 'image', attachment: badRef }, { type: 'image', attachment: goodRef }],
    })
    const allBadMsg = createUserMessage({
      source: { kind: 'user' },
      content: [{ type: 'image', attachment: badRef }],
    })
    const firstAgent = {
      id: firstId,
      session: firstSession,
      status: 'idle',
      model: stubModel({ provider: 'deepseek-official', model: 'deepseek-v4-pro' }),
      inbox: { nextStep: [], nextTurn: [allBadMsg] },
    } as unknown as Agent
    const secondAgent = {
      id: secondId,
      session: secondSession,
      status: 'idle',
      model: stubModel({ provider: 'deepseek-official', model: 'deepseek-v4-pro' }),
      inbox: { nextStep: [], nextTurn: [] },
    } as unknown as Agent

    let count = 0
    ctx.provide('agentPresets', { defaultId: 'standard', presetForSession: () => 'standard', resolve: async () => ({ id: 'standard' }), mount: async () => ({ id: 'standard' }) } as never)
    ctx.provide('agentDefaultModel', { currentSelection: () => ({ provider: 'deepseek-official', model: 'deepseek-v4-pro' }) } as never)
    ctx.provide('attachments', {
      readImage: vi.fn(async (ref: typeof goodRef) => ref.attachmentId === 'good-img' ? { data: goodBytes, ref } : undefined),
    } as never)
    ctx.provide('agents', {
      create: async (opts: { setup?: (c: Context, a: Agent) => Promise<void> }) => {
        const chosen = ++count === 1 ? firstAgent : secondAgent
        await opts.setup?.(agentCtx, chosen)
        return { agent: chosen, dispose: async () => {} } as unknown as AgentHandle
      },
      get: () => undefined,
    } as never)

    const { mkdtempSync, rmSync } = await import('node:fs')
    const { tmpdir } = await import('node:os')
    const { join } = await import('node:path')
    const { PendingInputs } = await import('./pending-inputs.ts')
    const pendingRoot = mkdtempSync(join(tmpdir(), 'omdsh-salvage-pending-'))
    const pending = new PendingInputs(pendingRoot, () => {})
    const tui = new Proxy({
      ...stubTui(),
      pendingInputs: {
        preserveMany: (id: string, entries: readonly { submission: TuiSubmission; messageId?: string }[]) =>
          pending.preserveMany(id, entries),
        reconcile: (id: string, accepted: ReadonlySet<string>, active?: ReadonlySet<string>) =>
          pending.reconcile(id, accepted, active),
      },
    } as unknown as Record<string, unknown>, {
      get(obj, prop) { return prop in obj ? obj[prop] : () => () => {} },
    }) as unknown as TuiService

    const runtime = new SessionRuntime(ctx, tui)
    try {
      await runtime.start()
      // Pure-image message whose only image is unreadable rejects rather than saving an empty item.
      await expect(runtime.newSession(firstAgent)).rejects.toThrow('Could not save unsent queued messages')
      expect(runtime.agent).toBe(firstAgent)
      expect(pending.session(firstId).queued).toEqual([])

      // Multi-image message salvages the readable healthy image even when one sibling fails.
      firstAgent.inbox.nextTurn.splice(0, 1, mixedMsg)
      count = 1
      await runtime.newSession(firstAgent)
      expect(pending.session(firstId).queued).toHaveLength(1)
      expect(pending.session(firstId).queued[0]).toMatchObject({
        text: '',
        images: [{ data: goodBytes, mediaType: 'image/png', width: 1, height: 1 }],
        segments: [{ kind: 'image', index: 0 }],
        literal: true,
        delivery: 'queue',
      })
    } finally {
      await runtime.dispose()
      rmSync(pendingRoot, { recursive: true, force: true })
      await ctx.fiber.dispose()
      await agentCtx.fiber.dispose()
    }
  })

  it('rejects a losing concurrent openSessionTree activation without overwriting the winning session draft or duplicating pending entries', async () => {
    const ctx = new Context()
    await ctx.plugin(SessionStore)
    ctx.on('session/flush', () => {})
    const rootId = SessionId('concurrent-root')
    const resumedId = SessionId('concurrent-resumed')
    const rootSession = createStoredSession(ctx, rootId, { meta: { cwd: '/tmp' } })
    const resumedSession = createStoredSession(ctx, resumedId, { meta: { cwd: '/tmp' } })
    const turnImgRef = { attachmentId: AttachmentId('tree-img'), mediaType: 'image/png' as const, bytes: 3, width: 1, height: 1 }
    const queuedImgRef = { attachmentId: AttachmentId('queued-img'), mediaType: 'image/png' as const, bytes: 3, width: 1, height: 1 }
    rootSession.append('turn/start', { turn: 1 })
    rootSession.append('user/message', createUserMessage({ source: { kind: 'user' }, content: [{ type: 'text', text: 'turn 1' }, { type: 'image', attachment: turnImgRef }] }), { surfaceOp: 'append' })
    rootSession.append('assistant/message', { turn: 1, step: 1, message: { role: 'assistant', content: [{ type: 'text', text: 'ok' }] } }, { surfaceOp: 'append' })
    rootSession.append('turn/end', { turn: 1, reason: { kind: 'completed' } })

    const agentCtx = new Context()
    await agentCtx.plugin(CommandRuntime)
    agentCtx.provide('agentPresets', { defaultId: 'standard', presetForSession: () => 'standard', mount: async () => ({ id: 'standard' }) } as never)
    agentCtx.provide('sessionProjections', { stateOf: () => 'standard' } as never)
    agentCtx.provide('tools', { presentAs: () => () => undefined } as never)
    agentCtx.provide('permissionPresets', { names: [], optionOf: () => undefined, current: () => undefined } as never)

    const queuedMsg = createUserMessage({ source: { kind: 'user' }, content: [{ type: 'image', attachment: queuedImgRef }] })
    const rootAgent = {
      id: rootId,
      session: rootSession,
      status: 'idle',
      model: stubModel({ provider: 'deepseek-official', model: 'deepseek-v4-pro' }),
      inbox: { nextStep: [], nextTurn: [queuedMsg], clear: vi.fn() },
    } as unknown as Agent
    const forkSession = createStoredSession(ctx, SessionId('concurrent-fork'), { meta: { cwd: '/tmp' } })
    const forkAgent = {
      id: forkSession.id,
      session: forkSession,
      status: 'idle',
      model: stubModel({ provider: 'deepseek-official', model: 'deepseek-v4-pro' }),
      inbox: { nextStep: [], nextTurn: [], clear: vi.fn() },
    } as unknown as Agent
    const resumedAgent = {
      id: resumedId,
      session: resumedSession,
      status: 'idle',
      model: stubModel({ provider: 'deepseek-official', model: 'deepseek-v4-pro' }),
      inbox: { nextStep: [], nextTurn: [], clear: vi.fn() },
    } as unknown as Agent

    const queuedImgGate = Promise.withResolvers<void>()
    let readCount = 0
    ctx.provide('agentPresets', { defaultId: 'standard', presetForSession: () => 'standard', resolve: async () => ({ id: 'standard' }), mount: async () => ({ id: 'standard' }) } as never)
    ctx.provide('agentDefaultModel', { currentSelection: () => ({ provider: 'deepseek-official', model: 'deepseek-v4-pro' }) } as never)
    ctx.provide('sessionPersistence', { list: async () => [], open: async () => undefined } as never)
    ctx.provide('attachments', {
      readImage: vi.fn(async (ref: typeof queuedImgRef) => {
        if (ref.attachmentId === 'queued-img' && ++readCount === 1) await queuedImgGate.promise
        return { data: new Uint8Array([1, 2, 3]), ref }
      }),
    } as never)

    ctx.provide('agents', {
      create: async (opts: { setup?: (c: Context, a: Agent) => Promise<void> }) => {
        await opts.setup?.(agentCtx, rootAgent)
        return { agent: rootAgent, dispose: async () => {} } as unknown as AgentHandle
      },
      createFromData: async (_data: unknown, opts?: { setup?: (c: Context, a: Agent) => Promise<void> }) => {
        await opts?.setup?.(agentCtx, forkAgent)
        return { agent: forkAgent, dispose: async () => {} } as unknown as AgentHandle
      },
      resume: async (opts: { setup?: (c: Context, a: Agent) => Promise<void> }) => {
        await opts.setup?.(agentCtx, resumedAgent)
        return { agent: resumedAgent, dispose: async () => {} } as unknown as AgentHandle
      },
      get: () => undefined,
    } as never)

    const { mkdtempSync, rmSync } = await import('node:fs')
    const { tmpdir } = await import('node:os')
    const { join } = await import('node:path')
    const { PendingInputs } = await import('./pending-inputs.ts')
    const pendingRoot = mkdtempSync(join(tmpdir(), 'omdsh-race-pending-'))
    const pending = new PendingInputs(pendingRoot, () => {})
    const restoreInput = vi.fn()
    const tui = new Proxy({
      ...stubTui(),
      restoreInput,
      prompt: vi.fn(async (req: { initialValue?: string; options?: readonly { value?: string; submitLabel?: string }[] }) =>
        req.initialValue ?? req.options?.find(option => option.submitLabel === 'edit from here')?.value ?? null),
      pendingInputs: {
        preserveMany: (id: string, entries: readonly { submission: TuiSubmission; messageId?: string }[]) =>
          pending.preserveMany(id, entries),
        reconcile: (id: string, accepted: ReadonlySet<string>, active?: ReadonlySet<string>) =>
          pending.reconcile(id, accepted, active),
      },
    } as unknown as Record<string, unknown>, {
      get(obj, prop) { return prop in obj ? obj[prop] : () => () => {} },
    }) as unknown as TuiService

    const runtime = new SessionRuntime(ctx, tui)
    try {
      await runtime.start()
      // openSessionTree wins prompt, reads tree image, creates fork, and stalls on #preservePendingInbox's first queued-img read.
      const treeOp = runtime.openSessionTree(new AbortController().signal)
      await vi.waitFor(() => { expect(readCount).toBe(1) })
      // /resume runs concurrently, reads queued-img quickly (2nd call), and commits resumedAgent.
      await runtime.resumeSession(rootAgent, resumedId, new AbortController().signal)
      expect(runtime.agent).toBe(resumedAgent)

      // Release stalled read in openSessionTree: it must lose, reject, keep PendingInputs single-entry, and NOT touch resumedAgent's draft.
      queuedImgGate.resolve()
      await expect(treeOp).rejects.toThrow('The active session changed before editing that turn.')
      expect(runtime.agent).toBe(resumedAgent)
      expect(restoreInput).not.toHaveBeenCalled()
      expect(new PendingInputs(pendingRoot, () => {}).session(rootId).queued).toHaveLength(1)
    } finally {
      queuedImgGate.resolve()
      await runtime.dispose()
      rmSync(pendingRoot, { recursive: true, force: true })
      await ctx.fiber.dispose()
      await agentCtx.fiber.dispose()
    }
  })

  it('disposes unactivated handle immediately on failed activation and aborts switch if signal aborts during #activate', async () => {
    const ctx = new Context()
    await ctx.plugin(SessionStore)
    ctx.on('session/flush', () => {})
    const rootId = SessionId('abort-root')
    const resumedId = SessionId('abort-resumed')
    const rootSession = createStoredSession(ctx, rootId, { meta: { cwd: '/tmp' } })
    const resumedSession = createStoredSession(ctx, resumedId, { meta: { cwd: '/tmp' } })
    const queuedImgRef = { attachmentId: AttachmentId('slow-img'), mediaType: 'image/png' as const, bytes: 3, width: 1, height: 1 }

    const agentCtx = new Context()
    await agentCtx.plugin(CommandRuntime)
    agentCtx.provide('agentPresets', { defaultId: 'standard', presetForSession: () => 'standard', mount: async () => ({ id: 'standard' }) } as never)
    agentCtx.provide('sessionProjections', { stateOf: () => 'standard' } as never)
    agentCtx.provide('tools', { presentAs: () => () => undefined } as never)
    agentCtx.provide('permissionPresets', { names: [], optionOf: () => undefined, current: () => undefined } as never)

    const queuedMsg = createUserMessage({ source: { kind: 'user' }, content: [{ type: 'image', attachment: queuedImgRef }] })
    const rootAgent = {
      id: rootId,
      session: rootSession,
      status: 'idle',
      model: stubModel({ provider: 'deepseek-official', model: 'deepseek-v4-pro' }),
      inbox: { nextStep: [], nextTurn: [queuedMsg], clear: vi.fn() },
    } as unknown as Agent
    const resumedAgent = {
      id: resumedId,
      session: resumedSession,
      status: 'idle',
      model: stubModel({ provider: 'deepseek-official', model: 'deepseek-v4-pro' }),
      inbox: { nextStep: [], nextTurn: [], clear: vi.fn() },
    } as unknown as Agent

    const imgGate = Promise.withResolvers<void>()
    let imgGateWait = true
    let ownedByTarget = false
    const resumedDisposes: Array<ReturnType<typeof vi.fn>> = []
    let failPreserve = true

    ctx.provide('agentPresets', { defaultId: 'standard', presetForSession: () => 'standard', resolve: async () => ({ id: 'standard' }), mount: async () => ({ id: 'standard' }) } as never)
    ctx.provide('agentDefaultModel', { currentSelection: () => ({ provider: 'deepseek-official', model: 'deepseek-v4-pro' }) } as never)
    ctx.provide('sessionPersistence', { list: async () => [], open: async () => undefined } as never)
    ctx.provide('attachments', {
      readImage: vi.fn(async (ref: typeof queuedImgRef) => {
        if (imgGateWait) await imgGate.promise
        return { data: new Uint8Array([1, 2, 3]), ref }
      }),
    } as never)

    let created = 0
    ctx.provide('agents', {
      create: async (opts: { setup?: (c: Context, a: Agent) => Promise<void> }) => {
        created++
        await opts.setup?.(agentCtx, rootAgent)
        return { agent: rootAgent, dispose: async () => {} } as unknown as AgentHandle
      },
      resume: async (opts: { setup?: (c: Context, a: Agent) => Promise<void> }) => {
        if (ownedByTarget) throw new Error('SessionAlreadyOwnedError')
        ownedByTarget = true
        const dispose = vi.fn(async () => { ownedByTarget = false })
        resumedDisposes.push(dispose)
        await opts.setup?.(agentCtx, resumedAgent)
        return { agent: resumedAgent, dispose } as unknown as AgentHandle
      },
      get: () => undefined,
    } as never)

    const preserveMany = vi.fn(() => !failPreserve)
    const tui = new Proxy({
      ...stubTui(),
      pendingInputs: { preserveMany, reconcile: () => {} },
    } as unknown as Record<string, unknown>, {
      get(obj, prop) { return prop in obj ? obj[prop] : () => () => {} },
    }) as unknown as TuiService

    const runtime = new SessionRuntime(ctx, tui)
    try {
      await runtime.start()
      // 1) Failed #preservePendingInbox disposes resumed handle BEFORE rejecting so retry succeeds immediately.
      imgGateWait = false
      await expect(runtime.resumeSession(rootAgent, resumedId, new AbortController().signal))
        .rejects.toThrow('Could not save unsent queued messages before switching sessions.')
      expect(ownedByTarget).toBe(false)
      expect(resumedDisposes[0]).toHaveBeenCalledOnce()

      // 2) Signal abort mid-image-read cancels #activate and leaves rootAgent active.
      failPreserve = false
      imgGateWait = true
      const ac = new AbortController()
      const abortedOp = runtime.resumeSession(rootAgent, resumedId, ac.signal)
      await vi.waitFor(() => { expect(resumedDisposes).toHaveLength(2) })
      ac.abort(new Error('cancelled resume'))
      imgGate.resolve()
      await expect(abortedOp).rejects.toThrow('cancelled resume')
      expect(runtime.agent).toBe(rootAgent)
      expect(ownedByTarget).toBe(false)
      expect(resumedDisposes[1]).toHaveBeenCalledOnce()
    } finally {
      imgGate.resolve()
      await runtime.dispose()
      await ctx.fiber.dispose()
      await agentCtx.fiber.dispose()
    }
  })
})

describe('sessionEnvironment', () => {
  it('returns undefined when execHostPolicy is unmounted despite historical remote projections', async () => {
    const ctx = new Context()
    await ctx.plugin(SessionStore)
    ctx.on('session/flush', () => {})
    const session = createStoredSession(ctx, SessionId('env-proj'))
    session.append('workspace-root/change', { cwd: '/local', host: { id: 'ssh-build', cwd: '/srv/app' } })
    ctx.provide('workingDirectory', {
      get: () => '/local',
      defaultDirectory: '/local',
      host: () => ({ id: 'ssh-build', cwd: '/srv/app' }),
    } as never)
    try {
      expect(sessionEnvironment(ctx, session)).toBeUndefined()
      ctx.provide('execHosts', {
        list: () => [{ handle: 'ssh-build', displayName: 'build' }],
      } as never)
      ctx.provide('execHostPolicy', {
        currentHost: () => ({ kind: 'exec-host', id: 'ssh-build', cwd: '/srv/app' }),
      } as never)
      expect(sessionEnvironment(ctx, session)).toEqual({ host: 'ssh-build', displayName: 'build', cwd: '/srv/app' })
    } finally { await ctx.fiber.dispose() }
  })
})

describe('SessionRuntime.changeAgentPreset', () => {
  it('allows selecting and recording a preset on an unrecorded non-blank session while refusing active turns', async () => {
    const ctx = new Context()
    await ctx.plugin(SessionStore)
    await ctx.plugin(CommandRuntime)
    ctx.on('session/flush', () => {})
    const session = createStoredSession(ctx, SessionId('unrecorded-preset'))
    session.append('user/message', { content: [{ type: 'text', text: 'Imported' }], source: { kind: 'user' } }, { surfaceOp: 'append' })

    const agentCtx = new Context()
    await agentCtx.plugin(CommandRuntime)
    agentCtx.provide('tools', { presentAs: () => () => undefined })
    agentCtx.provide('permissionPresets', { names: [], optionOf: () => undefined, current: () => undefined })

    let recorded: string | null = null
    const recompose = vi.fn(async (_c: Context, id: string) => ({ id }))
    const presets = {
      defaultId: 'standard',
      presetForSession: () => recorded,
      resolve: async () => ({ id: 'standard' }),
      mount: async () => ({ id: 'standard' }),
      recompose,
    }
    ctx.provide('agentPresets', presets as never)
    agentCtx.provide('agentPresets', presets as never)
    agentCtx.provide('sessionProjections', { stateOf: () => undefined } as never)

    let selectable = true
    ctx.provide('sessionProjections', {
      getProjections: () => ({ values: { agentPresetSelectable: selectable } }),
      onChanged: () => () => {},
    } as never)

    const agent = {
      id: session.id,
      ctx: agentCtx,
      session,
      status: 'idle',
      model: stubModel({ provider: 'deepseek', model: 'deepseek-chat' }),
      inbox: { nextTurn: [], nextStep: [] },
    } as unknown as Agent

    ctx.provide('agents', {
      create: async (options: { setup?: (c: Context, a: Agent) => Promise<void> }) => {
        await options.setup?.(agentCtx, agent)
        return { agent, dispose: async () => undefined } as unknown as AgentHandle
      },
      get: () => agent,
    } as never)
    ctx.provide('agentDefaultModel', { currentSelection: () => ({ provider: 'deepseek', model: 'deepseek-chat' }) } as never)

    const tui = new Proxy({
      ...stubTui(),
      pendingInputs: { prepare: () => {}, acknowledge: () => {}, retain: () => {}, reconcile: () => {}, preserveMany: () => true },
      setStatus: () => {},
      setSession: () => {},
      replaceSession: () => {},
    } as unknown as Record<string, unknown>, {
      get(obj, prop) { return prop in obj ? obj[prop] : () => () => {} },
    }) as unknown as TuiService

    const runtime = new SessionRuntime(ctx, tui)
    try {
      await runtime.start()
      // Choosing the fallback preset 'standard' on an unrecorded session appends agent-preset/selected without recompose.
      expect(await runtime.changeAgentPreset(agent, 'standard')).toBe('standard')
      expect(recompose).not.toHaveBeenCalled()
      expect(session.snapshotEvents().some(event => event.type === 'agent-preset/selected' && event.data.agentPreset === 'standard')).toBe(true)

      // Switching to another preset while agentPresetSelectable is true calls recompose.
      recorded = 'standard'
      expect(await runtime.changeAgentPreset(agent, 'code')).toBe('code')
      expect(recompose).toHaveBeenCalledWith(agentCtx, 'code')

      // Refuses during an active turn even if selectable.
      ;(agent as { status: string }).status = 'running'
      await expect(runtime.changeAgentPreset(agent, 'minimal')).rejects.toThrow('Finish or interrupt the active turn')
      ;(agent as { status: string }).status = 'idle'

      // Locks once agentPresetSelectable becomes false.
      selectable = false
      await expect(runtime.changeAgentPreset(agent, 'minimal')).rejects.toThrow('Agent is locked after the first prompt')
    } finally {
      await runtime.dispose()
      await ctx.fiber.dispose()
      await agentCtx.fiber.dispose()
    }
  })

  it('caches pluginManager.listBundles() across @ searches and coalesces synchronous tools/change bursts', async () => {
    const ctx = new Context()
    await ctx.plugin(SessionStore)
    await ctx.plugin(CommandRuntime)
    ctx.on('session/flush', () => {})
    const session = createStoredSession(ctx, SessionId('s-coalesce'))
    const agentCtx = new Context()
    await agentCtx.plugin(CommandRuntime)
    agentCtx.provide('tools', { presentAs: () => () => undefined })
    agentCtx.provide('permissionPresets', { names: [], optionOf: () => undefined, current: () => undefined })
    const presets = {
      defaultId: 'standard',
      presetForSession: () => 'standard',
      resolve: async () => ({ id: 'standard' }),
      mount: async () => ({ id: 'standard' }),
    }
    ctx.provide('agentPresets', presets as never)
    agentCtx.provide('agentPresets', presets as never)
    agentCtx.provide('sessionProjections', { stateOf: () => undefined } as never)
    const listBundles = vi.fn(async () => [
      { name: '@deepseek-ai/dsh-demo', installed: true, enabled: true, meta: { title: 'Demo', description: 'Demo plugin' } },
    ])
    ctx.provide('pluginManager', { listBundles } as never)
    ctx.provide('tools', { list: () => [] } as never)
    ctx.provide('agentDefaultModel', { currentSelection: () => ({ provider: 'deepseek', model: 'deepseek-chat' }) } as never)
    const agent = {
      id: session.id,
      ctx: agentCtx,
      session,
      status: 'idle',
      model: stubModel({ provider: 'deepseek', model: 'deepseek-chat' }),
      inbox: { nextTurn: [], nextStep: [] },
    } as unknown as Agent
    ctx.provide('agents', {
      create: async (options: { setup?: (c: Context, a: Agent) => Promise<void> }) => {
        await options.setup?.(agentCtx, agent)
        return { agent, dispose: async () => undefined } as unknown as AgentHandle
      },
      get: () => agent,
    } as never)

    let pluginSearch: ((query: string, signal?: AbortSignal) => Promise<readonly { packageName: string }[]>) | undefined
    const replaceSession = vi.fn()
    const tui = new Proxy({
      ...stubTui(),
      setPluginSearch: (fn?: typeof pluginSearch) => { pluginSearch = fn },
      replaceSession,
      setTools: () => {},
      setSession: () => {},
      setStatus: () => {},
    } as unknown as Record<string, unknown>, {
      get(obj, prop) { return prop in obj ? obj[prop] : () => () => {} },
    }) as unknown as TuiService

    const runtime = new SessionRuntime(ctx, tui)
    try {
      await runtime.start()
      expect(pluginSearch).toBeDefined()
      // Repeated @ queries reuse the cached bundle list.
      const first = await pluginSearch!('demo')
      const second = await pluginSearch!('dsh')
      expect(first).toHaveLength(1)
      expect(second).toHaveLength(1)
      expect(listBundles).toHaveBeenCalledTimes(1)

      // Plugin install-state invalidates the cache.
      ctx.emit('plugin-manager/install-state' as never, {} as never)
      await pluginSearch!('demo')
      expect(listBundles).toHaveBeenCalledTimes(2)

      // A synchronous burst of 20 tools/change events coalesces to 1 leading + 1 trailing replaceSession.
      replaceSession.mockClear()
      for (let i = 0; i < 20; i += 1) ctx.emit('tools/change' as never)
      expect(replaceSession).toHaveBeenCalledTimes(1)
      await Promise.resolve()
      expect(replaceSession).toHaveBeenCalledTimes(2)
    } finally {
      await runtime.dispose()
      await ctx.fiber.dispose()
      await agentCtx.fiber.dispose()
    }
  })

  it('drops stale in-flight plugin bundle results when invalidation happens mid-request and supports late-mounted pluginManager', async () => {
    const ctx = new Context()
    await ctx.plugin(SessionStore)
    await ctx.plugin(CommandRuntime)
    ctx.on('session/flush', () => {})
    const session = createStoredSession(ctx, SessionId('s-bundle-race'))
    const agentCtx = new Context()
    await agentCtx.plugin(CommandRuntime)
    agentCtx.provide('tools', { presentAs: () => () => undefined })
    agentCtx.provide('permissionPresets', { names: [], optionOf: () => undefined, current: () => undefined })
    const presets = {
      defaultId: 'standard',
      presetForSession: () => 'standard',
      resolve: async () => ({ id: 'standard' }),
      mount: async () => ({ id: 'standard' }),
    }
    ctx.provide('agentPresets', presets as never)
    agentCtx.provide('agentPresets', presets as never)
    agentCtx.provide('sessionProjections', { stateOf: () => undefined } as never)
    ctx.provide('agentDefaultModel', { currentSelection: () => ({ provider: 'deepseek', model: 'deepseek-chat' }) } as never)
    const agent = {
      id: session.id,
      ctx: agentCtx,
      session,
      status: 'idle',
      model: stubModel({ provider: 'deepseek', model: 'deepseek-chat' }),
      inbox: { nextTurn: [], nextStep: [] },
    } as unknown as Agent
    ctx.provide('agents', {
      create: async (options: { setup?: (c: Context, a: Agent) => Promise<void> }) => {
        await options.setup?.(agentCtx, agent)
        return { agent, dispose: async () => undefined } as unknown as AgentHandle
      },
      get: () => agent,
    } as never)

    let pluginSearch: ((query: string, signal?: AbortSignal) => Promise<readonly { packageName: string }[]>) | undefined
    const tui = new Proxy({
      ...stubTui(),
      setPluginSearch: (fn?: typeof pluginSearch) => { pluginSearch = fn },
      replaceSession: () => {},
      setTools: () => {},
      setSession: () => {},
      setStatus: () => {},
    } as unknown as Record<string, unknown>, {
      get(obj, prop) { return prop in obj ? obj[prop] : () => () => {} },
    }) as unknown as TuiService

    // Mount pluginManager AFTER SessionRuntime is constructed and started.
    const runtime = new SessionRuntime(ctx, tui)
    try {
      await runtime.start()
      const firstDeferred = Promise.withResolvers<readonly { name: string; installed: boolean; enabled: boolean }[]>()
      let call = 0
      const listBundles = vi.fn(() => {
        call += 1
        if (call === 1) return firstDeferred.promise
        return Promise.resolve([{ name: '@deepseek-ai/dsh-fresh', installed: true, enabled: true }])
      })
      ctx.provide('pluginManager', { listBundles } as never)

      const staleQuery = pluginSearch!('dsh')
      // Invalidate while the first request is still in flight.
      ctx.emit('plugin-manager/install-state' as never, {} as never)
      const freshResult = await pluginSearch!('fresh')
      expect(freshResult.map(item => item.packageName)).toEqual(['@deepseek-ai/dsh-fresh'])
      expect(listBundles).toHaveBeenCalledTimes(2)

      // Resolving the stale request must not overwrite the fresh cache.
      firstDeferred.resolve([{ name: '@deepseek-ai/dsh-stale', installed: true, enabled: true }])
      await staleQuery
      const afterStale = await pluginSearch!('fresh')
      expect(afterStale.map(item => item.packageName)).toEqual(['@deepseek-ai/dsh-fresh'])
      expect(listBundles).toHaveBeenCalledTimes(2)
    } finally {
      await runtime.dispose()
      await ctx.fiber.dispose()
      await agentCtx.fiber.dispose()
    }
  })
})
