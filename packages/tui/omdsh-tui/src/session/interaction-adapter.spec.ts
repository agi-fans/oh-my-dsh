import { PassThrough } from 'node:stream'
import { LocalTui } from '../runtime/provider-local.ts'
import { describe, expect, it, onTestFinished, vi } from 'vitest'
import { Context } from '@deepseek-ai/cordis'
import UserQuestionService from '@deepseek-ai/dsh-user-questions'
import type { QuestionTimeoutId } from '@deepseek-ai/dsh-user-questions/types'
import AgentRegistry, { type Agent } from '@deepseek-ai/dsh-agent'
import SessionProjectionRegistry from '@deepseek-ai/dsh-session-projection'
import CommandRuntime from '@deepseek-ai/dsh-commands'
import { SessionId } from '@deepseek-ai/dsh-session'
import { createTestSession, ensureSessionData } from '../test-support/session.ts'
import { createToolResultMessage, ToolCallId, type UserMessage } from '@deepseek-ai/dsh-llm'
import type { ApprovalRequest } from '@deepseek-ai/dsh-user-approval'
import type { TuiPrompt, TuiService } from '../definition.ts'
import { approvalDetail, bindHumanInteraction, parsePromptAnswer } from './interaction-adapter.ts'

describe('parsePromptAnswer', () => {
  const options = [{ label: 'Alpha' }, { label: 'Beta' }]

  it('accepts a 1-based number or a case-insensitive label', () => {
    expect(parsePromptAnswer('2', { options })).toEqual({ selected: ['Beta'] })
    expect(parsePromptAnswer('alpha', { options })).toEqual({ selected: ['Alpha'] })
  })

  it('preserves punctuation and numeric labels in structured answers', () => {
    const answer = { selected: ['Read, then write', '2'], custom: 'Keep commas, and newlines\n中文' }
    expect(parsePromptAnswer(JSON.stringify(answer), { options: answer.selected.map(label => ({ label })), multiSelect: true })).toEqual(answer)
  })

  it('supports multi-select and keeps custom text', () => {
    expect(parsePromptAnswer('1, Beta, something else', { options, multiSelect: true })).toEqual({
      selected: ['Alpha', 'Beta'],
      custom: 'something else',
    })
  })
})

describe('approvalDetail', () => {
  const request = (fields: Partial<ApprovalRequest>): ApprovalRequest =>
    ({ toolName: 'bash', agent: {}, ...fields }) as unknown as ApprovalRequest

  it('puts the rendered call before the asker explanation', () => {
    const tui = { toolCallContext: (callId: string) => callId === 'call-1' ? 'bash · rm -rf build' : undefined }
    expect(approvalDetail(tui as unknown as TuiService, request({ callId: 'call-1', reason: 'outside the workspace' })))
      .toEqual({ detail: 'bash · rm -rf build\n\noutside the workspace' })
  })

  it('falls back to the reason alone when the call did not stream', () => {
    const tui = { toolCallContext: () => undefined }
    expect(approvalDetail(tui as unknown as TuiService, request({ callId: 'call-1', reason: 'needs approval' })))
      .toEqual({ detail: 'needs approval' })
  })

  it('omits the detail entirely when neither part exists', () => {
    const tui = { toolCallContext: () => undefined }
    expect(approvalDetail(tui as unknown as TuiService, request({}))).toEqual({})
  })

  it('prefers localized displayReason over the English audit reason across UI languages', () => {
    const displayReason = { en: 'Auto review denied this call: force push', zh: 'Auto review 拒绝了此调用：force push' }
    const enTui = { toolCallContext: () => 'bash · git push -f', prefs: () => ({ uiLanguage: 'en' }) }
    const zhTui = { toolCallContext: () => 'bash · git push -f', prefs: () => ({ uiLanguage: 'zh-CN' }) }
    expect(approvalDetail(enTui as unknown as TuiService, request({ callId: 'call-1', reason: 'audit reason', displayReason })))
      .toEqual({ detail: 'bash · git push -f\n\nAuto review denied this call: force push' })
    expect(approvalDetail(zhTui as unknown as TuiService, request({ callId: 'call-1', reason: 'audit reason', displayReason })))
      .toEqual({ detail: 'bash · git push -f\n\nAuto review 拒绝了此调用：force push' })
  })
})

describe('bindHumanInteraction', () => {
  it('answers through the legacy user-question waterfall', async () => {
    const ctx = new Context()
    await ctx.plugin(UserQuestionService)
    const prompt = vi.fn(async () => '1')
    const dispose = bindHumanInteraction(ctx, { prompt } as unknown as TuiService, () => undefined)

    await expect(ctx.userQuestions.ask({
      questions: [{ id: 'choice', question: 'Choose', options: [{ label: 'Alpha' }] }],
    })).resolves.toEqual({ answers: [{ id: 'choice', selected: ['Alpha'] }] })
    expect(prompt).toHaveBeenCalledOnce()

    await dispose()
    await ctx.fiber.dispose()
  })

  it('restores selection and supplementary drafts when revisiting questions', async () => {
    const ctx = new Context()
    await ctx.plugin(UserQuestionService)
    let at = 0
    const first = { selected: ['A, B'], custom: 'plus C' }, second = { selected: [], custom: 'unfinished' }
    const prompt = vi.fn(async (request: TuiPrompt) => {
      at++
      if (at === 1 || at === 3) return JSON.stringify(first)
      if (at === 2) { request.onAnswerDraft?.(second); return '__back__' }
      return JSON.stringify(second)
    })
    const dispose = bindHumanInteraction(ctx, { prompt } as unknown as TuiService, () => undefined)
    try {
      const answer = await ctx.userQuestions.ask({ questions: [
        { id: 'one', question: 'First?', multiSelect: true, options: [{ label: 'A, B' }] }, { id: 'two', question: 'Second?' },
      ] })
      expect(prompt.mock.calls[2]?.[0]).toMatchObject({ initialValues: ['A, B'], initialInput: 'plus C' })
      expect(prompt.mock.calls[3]?.[0].initialInput).toBe('unfinished')
      expect(answer.answers).toEqual([{ id: 'one', ...first }, { id: 'two', ...second }])
    } finally { await dispose(); await ctx.fiber.dispose() }
  })

  it('supports Alt+Left back navigation across multi-question batches and rescues cancelled custom drafts', async () => {
    const ctx = new Context()
    await ctx.plugin(UserQuestionService)
    const answers = ['1', '__back__', '2', null]
    const prompt = vi.fn(async (req: TuiPrompt) => {
      const next = answers.shift() ?? null
      if (next === null) req.onCancelDraft?.('half-typed custom answer')
      return next
    })
    const insertText = vi.fn()
    const dispose = bindHumanInteraction(ctx, { prompt, insertText } as unknown as TuiService, () => undefined)

    await expect(ctx.userQuestions.ask({
      questions: [
        { id: 'q1', question: 'First?', options: [{ label: 'Alpha' }, { label: 'Beta' }] },
        { id: 'q2', question: 'Second?', options: [{ label: 'Gamma' }] },
      ],
    })).rejects.toMatchObject({ code: 'ASK_CANCELLED' })
    expect(prompt).toHaveBeenCalledTimes(4)
    expect(prompt.mock.calls[0]?.[0].notify).toBeUndefined()
    expect(prompt.mock.calls[1]?.[0].notify).toBe(false)
    expect(prompt.mock.calls[2]?.[0].notify).toBe(false)
    expect(prompt.mock.calls[3]?.[0].notify).toBe(false)
    expect(prompt.mock.calls[1]?.[0].actions).toContainEqual(expect.objectContaining({ key: 'alt+left', valuePrefix: '__back__' }))
    expect(prompt.mock.calls[2]?.[0].initialValue).toBe('Alpha')
    expect(insertText).toHaveBeenCalledWith('half-typed custom answer')

    await dispose()
    await ctx.fiber.dispose()
  })

  it('arms approval prompts with armMs: 500 and steers the agent when Reject with note is chosen', async () => {
    const ctx = new Context()
    const prompt = vi.fn()
      .mockResolvedValueOnce('reject-note')
      .mockResolvedValueOnce('use ripgrep instead of find')
    const steer = vi.fn()
    const agent = { id: SessionId('approval-agent'), steer } as unknown as Agent
    let approvalHandler: ((request: ApprovalRequest, next: () => Promise<unknown>) => Promise<unknown>) | undefined
    ;(ctx as unknown as { get: (name: string) => unknown }).get = (name: string) => name === 'approval' ? {} : undefined
    ;(ctx as unknown as { on: (name: string, fn: (req: ApprovalRequest, next: () => Promise<unknown>) => Promise<unknown>) => () => void }).on = (name, fn) => {
      if (name === 'approval/request') approvalHandler = fn
      return () => {}
    }
    const dispose = bindHumanInteraction(ctx, { prompt, toolCallContext: () => undefined } as unknown as TuiService, () => agent)
    expect(approvalHandler).toBeDefined()
    const decision = await approvalHandler!({
      toolName: 'bash',
      agent,
      signal: new AbortController().signal,
    } as unknown as ApprovalRequest, async () => 'rejected')
    expect(decision).toBe('rejected')
    expect(prompt.mock.calls[0]?.[0].armMs).toBe(500)
    expect(prompt.mock.calls[0]?.[0].notify).toBeUndefined()
    expect(prompt.mock.calls[1]?.[0].notify).toBe(false)
    expect(prompt.mock.calls[0]?.[0].options).toContainEqual(expect.objectContaining({ label: 'Reject with note', value: 'reject-note' }))
    expect(steer).toHaveBeenCalledOnce()

    await dispose()
    await ctx.fiber.dispose()
  })
})

const questionBatch = [{ id: 'scope', question: 'Choose the scope', options: [{ label: 'Project' }, { label: 'Global' }] }]
const callId = ToolCallId('question-1')

const reviewQuestion = { id: 'review', question: 'Approve this plan and leave plan mode?', detail: '# 原文 Plan\n\nComplete plan.',
  options: [{ label: 'Approve' }, { label: 'Keep planning' }], intent: { kind: 'plan-review' as const, approve: 'Approve' } }

describe('Harness plan review adapter', () => {
  it('routes the complete plan to the dedicated reader and returns explicit approval', async () => {
    const prompt = vi.fn(async (_request: TuiPrompt) => 'Approve')
    const { ctx, agent } = await questionContext(prompt)
    const answer = await ctx.userQuestions.ask({ agent, questions: [reviewQuestion] })
    expect(prompt.mock.calls[0]?.[0]).toMatchObject({ presentation: 'plan-review', detail: reviewQuestion.detail, allowCustom: false,
      approveValue: 'Approve', localize: ['question', 'options'] })
    expect(answer.answers).toEqual([{ id: 'review', selected: ['Approve'] }])
  })

  it.each(['Approve', '1', 'Cover failure paths', ''])('keeps revision feedback %j separate from approval', async feedback => {
    const prompt = vi.fn().mockResolvedValueOnce('Keep planning').mockResolvedValueOnce(feedback)
    const { ctx, agent } = await questionContext(prompt)
    const answer = await ctx.userQuestions.ask({ agent, questions: [reviewQuestion] })
    expect(answer.answers).toEqual([{ id: 'review', selected: ['Keep planning'], ...(feedback === '' ? {} : { custom: feedback }) }])
    expect(prompt.mock.calls[1]?.[0]).toMatchObject({ notify: false, allowCustom: true })
  })

  it('returns from feedback to the same plan and preserves its draft', async () => {
    const prompt = vi.fn().mockResolvedValueOnce('Keep planning').mockImplementationOnce(async (request: TuiPrompt) => {
      request.onCancelDraft?.('unfinished revision'); return null
    }).mockResolvedValueOnce('Keep planning').mockResolvedValueOnce('finished revision')
    const { ctx, agent } = await questionContext(prompt)
    await ctx.userQuestions.ask({ agent, questions: [reviewQuestion] })
    expect(prompt.mock.calls[2]?.[0]).toMatchObject({ presentation: 'plan-review', detail: reviewQuestion.detail, initialValue: 'Keep planning', notify: false })
    expect(prompt.mock.calls[3]?.[0].initialInput).toBe('unfinished revision')
  })

  it('dismisses without approving and rejects a late answer after cancellation', async () => {
    const prompt = vi.fn().mockResolvedValueOnce(null)
    const { ctx, agent } = await questionContext(prompt)
    await expect(ctx.userQuestions.ask({ agent, questions: [reviewQuestion] })).rejects.toMatchObject({ code: 'ASK_CANCELLED' })
    const abort = new AbortController()
    prompt.mockImplementationOnce(async () => { abort.abort(); return 'Approve' })
    await expect(ctx.userQuestions.ask({ agent, questions: [reviewQuestion], signal: abort.signal })).rejects.toMatchObject({ code: 'ASK_ABORTED' })
  })

  it.each([false, true])('preserves interruption during review or feedback (%s)', async feedback => {
    const prompt = vi.fn(async (request: TuiPrompt) => { request.interrupt?.(); return 'Approve' })
    if (feedback) prompt.mockImplementationOnce(async () => 'Keep planning')
    const { ctx, agent } = await questionContext(prompt)
    await expect(ctx.userQuestions.ask({ agent, questions: [reviewQuestion] })).rejects.toMatchObject({ code: 'ASK_ABORTED' })
  })
})

async function questionContext(prompt: (request: TuiPrompt) => Promise<string | null>) {
  const ctx = new Context()
  ensureSessionData(ctx)
  await ctx.plugin(AgentRegistry)
  await ctx.plugin(SessionProjectionRegistry)
  await ctx.plugin(UserQuestionService)
  await ctx.plugin(CommandRuntime)
  const session = createTestSession(SessionId('questions-test'), { ctx })
  const nextStep: UserMessage[] = []
  const steer = vi.fn((message: UserMessage) => { nextStep.push(message) })
  const agent = { id: session.id, session, inbox: { nextTurn: [], nextStep }, steer } as unknown as Agent
  ctx.agents.enter(agent, undefined)
  const dispose = bindHumanInteraction(ctx, { prompt } as unknown as TuiService, () => agent)
  onTestFinished(async () => { await dispose(); await ctx.fiber.dispose(); vi.useRealTimers() })
  return { ctx, agent, steer, dispose }
}

function pendingCall(agent: Agent, ptc = false): void {
  agent.session.append('turn/start', { turn: 1 })
  agent.session.append('step/start', { turn: 1, step: 1 })
  agent.session.append('request/header', {
    header: { config: { provider: 'deepseek-official', model: 'deepseek-v4-flash' }, tools: [{
      name: 'ask_user_question', description: 'Ask',
      parameters: { type: 'object', properties: { questions: { type: 'array' }, timeout: { type: 'integer' } } },
    }] }, reason: 'initial',
  })
  if (ptc) {
    agent.session.append('tool/ptc-dispatch', {
      rootCallId: ToolCallId('program-1'), parentCallId: ToolCallId('program-1'), subCallId: callId,
      name: 'ask_user_question', arguments: { questions: questionBatch },
      isError: false, content: [{ type: 'text', text: JSON.stringify({ pending: true, callId }) }],
    })
  } else {
    agent.session.append('tool/call', {
      turn: 1, step: 1, callId, name: 'ask_user_question', arguments: JSON.stringify({ questions: questionBatch }),
    })
    agent.session.append('tool/result', {
      turn: 1, step: 1, message: createToolResultMessage({
        callId, isError: false, content: [{ type: 'text', text: JSON.stringify({ pending: true, callId }) }],
      }),
    }, { surfaceOp: 'append' })
  }
}

/** A real prompt settles when its presentation signal ends. */
function awaitingPrompt(request: TuiPrompt): Promise<null> {
  return new Promise(resolve => {
    if (request.signal?.aborted) resolve(null)
    else request.signal?.addEventListener('abort', () => { resolve(null) }, { once: true })
  })
}

describe('timed TUI questions', () => {
  it('claims a foreground wait and returns pending at the local deadline', async () => {
    vi.useFakeTimers()
    const prompt = vi.fn(awaitingPrompt)
    const { ctx, agent } = await questionContext(prompt)
    const result = ctx.userQuestions.askTimed({ agent, questions: questionBatch }, callId, 2_000)
    await vi.advanceTimersByTimeAsync(0)
    expect(prompt).toHaveBeenCalledOnce()
    expect(prompt.mock.calls[0]?.[0].wait?.deadline).toBe(Date.now() + 2_000)
    await vi.advanceTimersByTimeAsync(2_000)
    await expect(result).resolves.toEqual({ pending: true, callId })
    expect(vi.getTimerCount()).toBe(0)
  })

  it('shows and enforces a Host question deadline', async () => {
    vi.useFakeTimers()
    const prompt = vi.fn(awaitingPrompt)
    const { ctx, agent } = await questionContext(prompt)
    const result = ctx.userQuestions.ask({ agent, questions: questionBatch, timeoutMs: 2_000 })
    const checked = expect(result).rejects.toMatchObject({ code: 'ASK_TIMED_OUT' })
    await vi.advanceTimersByTimeAsync(0)
    const request = prompt.mock.calls[0]?.[0] as TuiPrompt | undefined
    expect(request?.wait).toMatchObject({ mode: 'reject', deadline: Date.now() + 2_000 })
    await vi.advanceTimersByTimeAsync(2_000)
    await checked
    expect(vi.getTimerCount()).toBe(0)
  })

  it('holds a Host question deadline until the answer arrives', async () => {
    vi.useFakeTimers()
    const entered = Promise.withResolvers<string | null>()
    const prompt = vi.fn((_request: TuiPrompt) => entered.promise)
    const { ctx, agent } = await questionContext(prompt)
    const result = ctx.userQuestions.ask({ agent, questions: questionBatch, timeoutMs: 2_000 })
    await vi.advanceTimersByTimeAsync(0)
    const request = prompt.mock.calls[0]?.[0] as TuiPrompt | undefined
    request?.wait?.hold()
    let settled = false
    void result.then(() => { settled = true })
    await vi.advanceTimersByTimeAsync(5_000)
    expect(settled).toBe(false)
    entered.resolve('1')
    await expect(result).resolves.toEqual({ answers: [{ id: 'scope', selected: ['Project'] }] })
    expect(vi.getTimerCount()).toBe(0)
  })

  it('cancels rather than times out when a Host-timeout prompt is dismissed', async () => {
    vi.useFakeTimers()
    const prompt = vi.fn(async () => null)
    const { ctx, agent } = await questionContext(prompt)
    await expect(ctx.userQuestions.ask({ agent, questions: questionBatch, timeoutMs: 2_000 }))
      .rejects.toMatchObject({ code: 'ASK_CANCELLED' })
    expect(vi.getTimerCount()).toBe(0)
  })

  it('settles a queued Host timeout behind a held first prompt', async () => {
    vi.useFakeTimers()
    const entered = Promise.withResolvers<string | null>()
    const prompt = vi.fn((_request: TuiPrompt) => entered.promise)
    const { ctx, agent } = await questionContext(prompt)
    const first = ctx.userQuestions.ask({ agent, questions: questionBatch, timeoutMs: 5_000 })
    const second = ctx.userQuestions.ask({ agent, questions: questionBatch, timeoutMs: 1_000 })
    await vi.advanceTimersByTimeAsync(0)
    expect(prompt).toHaveBeenCalledOnce()
    prompt.mock.calls[0]?.[0].wait?.hold()
    const checked = expect(second).rejects.toMatchObject({ code: 'ASK_TIMED_OUT' })
    await vi.advanceTimersByTimeAsync(1_000)
    await checked
    expect(prompt).toHaveBeenCalledOnce()
    entered.resolve('1')
    await expect(first).resolves.toEqual({ answers: [{ id: 'scope', selected: ['Project'] }] })
  })

  it('does not time out when another observer holds the Host deadline', async () => {
    vi.useFakeTimers()
    const entered = Promise.withResolvers<string | null>()
    const prompt = vi.fn((_request: TuiPrompt) => entered.promise)
    const { ctx, agent } = await questionContext(prompt)
    let timeoutId: QuestionTimeoutId | undefined
    const original = ctx.userQuestions.watchTimeout.bind(ctx.userQuestions)
    const watch = vi.spyOn(ctx.userQuestions, 'watchTimeout').mockImplementation((agentArg, id, signalArg) => {
      timeoutId = id
      return original(agentArg, id, signalArg)
    })
    const result = ctx.userQuestions.ask({ agent, questions: questionBatch, timeoutMs: 2_000 })
    await vi.advanceTimersByTimeAsync(0)
    expect(timeoutId).toBeDefined()
    expect(ctx.userQuestions.holdTimeout(agent, timeoutId!)).toBe(true)
    let settled = false
    void result.then(() => { settled = true })
    await vi.advanceTimersByTimeAsync(5_000)
    expect(settled).toBe(false)
    entered.resolve('1')
    await expect(result).resolves.toEqual({ answers: [{ id: 'scope', selected: ['Project'] }] })
    watch.mockRestore()
  })

  it('holds the whole batch after editing or Take time', async () => {
    vi.useFakeTimers()
    const entered = Promise.withResolvers<string | null>()
    const prompt = vi.fn((_request: TuiPrompt) => entered.promise)
    const { ctx, agent } = await questionContext(prompt)
    const result = ctx.userQuestions.askTimed({ agent, questions: questionBatch }, callId, 2_000)
    await vi.advanceTimersByTimeAsync(0)
    const request = prompt.mock.calls[0]?.[0] as TuiPrompt | undefined
    request?.wait?.hold()
    let settled = false
    void result.then(() => { settled = true })
    await vi.advanceTimersByTimeAsync(5_000)
    expect(settled).toBe(false)
    entered.resolve('2')
    await expect(result).resolves.toEqual({ answers: [{ id: 'scope', selected: ['Global'] }] })
    expect(vi.getTimerCount()).toBe(0)
  })

  it('uses one deadline across questions and never submits a partial batch', async () => {
    vi.useFakeTimers()
    const prompt = vi.fn().mockImplementationOnce(async () => '1').mockImplementation(awaitingPrompt)
    const { ctx, agent } = await questionContext(prompt)
    const result = ctx.userQuestions.askTimed({ agent, questions: [...questionBatch, { id: 'why', question: 'Why?' }] }, callId, 1_000)
    await vi.advanceTimersByTimeAsync(0)
    expect(prompt).toHaveBeenCalledTimes(2)
    expect(prompt.mock.calls[0]?.[0].wait.deadline).toBe(prompt.mock.calls[1]?.[0].wait.deadline)
    await vi.advanceTimersByTimeAsync(1_000)
    await expect(result).resolves.toEqual({ pending: true, callId })
  })

  it('treats Later as pending and only an explicit skip as an empty answer', async () => {
    const prompt = vi.fn().mockResolvedValueOnce(null).mockResolvedValueOnce('')
    const { ctx, agent } = await questionContext(prompt)
    await expect(ctx.userQuestions.askTimed({ agent, questions: questionBatch }, callId, 2_000))
      .resolves.toEqual({ pending: true, callId })
    await expect(ctx.userQuestions.askTimed({ agent, questions: questionBatch }, ToolCallId('question-2'), 2_000))
      .resolves.toEqual({ answers: [{ id: 'scope', selected: [] }] })
  })

  it('keeps indefinite and legacy calls blocking and dismisses them as cancellation', async () => {
    const prompt = vi.fn(async () => null)
    const { ctx, agent } = await questionContext(prompt)
    await expect(ctx.userQuestions.ask({ agent, questions: questionBatch, wait: { callId } }))
      .rejects.toMatchObject({ code: 'ASK_CANCELLED' })
    expect(prompt.mock.calls[0]?.[0].wait).toBeUndefined()
  })

  it('aborts rather than returning skipped answers when the turn ends', async () => {
    const prompt = vi.fn(awaitingPrompt)
    const { ctx, agent } = await questionContext(prompt)
    const operation = new AbortController()
    const result = ctx.userQuestions.askTimed({ agent, questions: questionBatch, signal: operation.signal }, callId, 2_000)
    const checked = expect(result).rejects.toMatchObject({ code: 'ASK_ABORTED' })
    await vi.waitFor(() => { expect(prompt).toHaveBeenCalledOnce() })
    operation.abort()
    await checked
  })

  it('releases a held prompt when the adapter unmounts', async () => {
    const prompt = vi.fn(awaitingPrompt)
    const { ctx, agent, dispose } = await questionContext(prompt)
    const result = ctx.userQuestions.askTimed({ agent, questions: questionBatch }, callId, 2_000)
    const checked = expect(result).rejects.toMatchObject({ code: 'ASK_ABORTED' })
    await vi.waitFor(() => { expect(prompt).toHaveBeenCalledOnce() })
    prompt.mock.calls[0]?.[0].wait?.hold()
    await dispose()
    await checked
    expect(ctx.commands.list(agent).some(command => command.name === 'questions')).toBe(false)
  })

  it('serializes sibling waits without claiming a question still in the UI queue', async () => {
    vi.useFakeTimers()
    const prompt = vi.fn(awaitingPrompt)
    const { ctx, agent } = await questionContext(prompt)
    const first = ctx.userQuestions.askTimed({ agent, questions: questionBatch }, callId, 2_000)
    const secondId = ToolCallId('question-2')
    const second = ctx.userQuestions.askTimed({ agent, questions: questionBatch }, secondId, 1_000)
    await vi.advanceTimersByTimeAsync(1_000)
    await expect(second).resolves.toEqual({ pending: true, callId: secondId })
    expect(prompt).toHaveBeenCalledOnce()
    await vi.advanceTimersByTimeAsync(1_000)
    await expect(first).resolves.toEqual({ pending: true, callId })
    expect(prompt).toHaveBeenCalledOnce()
  })
})

describe('/questions', () => {
  it.each([false, true])('answers a continued call through the public projection (PTC=%s)', async (ptc) => {
    const prompt = vi.fn(async () => '1')
    const { ctx, agent, steer } = await questionContext(prompt)
    pendingCall(agent, ptc)
    await expect(ctx.commands.execute(agent, '/questions', [], new AbortController().signal))
      .resolves.toMatchObject({ result: { kind: 'success', text: 'Answer queued for the next model step.' } })
    expect(steer).toHaveBeenCalledOnce()
    const reply = steer.mock.calls[0]?.[0]
    expect(reply?.source).toMatchObject({ kind: 'user-question-reply', callId })
    expect(ctx.sessionProjections.getProjections(agent.session).values.userQuestions?.active).toHaveLength(1)
    // The same log can be projected after reconnect before the queued reply is admitted.
    await expect(ctx.commands.execute(agent, '/questions', [], new AbortController().signal))
      .resolves.toMatchObject({ result: { kind: 'error' } })
    expect(steer).toHaveBeenCalledOnce()
    if (reply !== undefined) agent.session.append('user/message', reply, { surfaceOp: 'append' })
    expect(ctx.sessionProjections.getProjections(agent.session).values.userQuestions?.active).toEqual([])
    expect(ctx.sessionProjections.getProjections(agent.session).values.userQuestions?.settled).toMatchObject([
      { callId, answers: [{ id: 'scope', selected: ['Project'] }] },
    ])
  })

  it('leaves a dismissed continued question answerable without steering', async () => {
    const prompt = vi.fn(async () => null)
    const { ctx, agent, steer } = await questionContext(prompt)
    pendingCall(agent)
    await expect(ctx.commands.execute(agent, '/questions', [], new AbortController().signal))
      .resolves.toMatchObject({ result: { kind: 'success' } })
    expect(steer).not.toHaveBeenCalled()
    expect(ctx.sessionProjections.getProjections(agent.session).values.userQuestions?.active).toHaveLength(1)
  })

  it('recovers unanswered questions from a restored canonical log', async () => {
    const prompt = vi.fn(async () => '1')
    const { ctx, agent, steer } = await questionContext(prompt)
    pendingCall(agent)
    const restored = createTestSession(agent.session.id, { ctx, seed: JSON.parse(JSON.stringify(agent.session.snapshotEvents())), header: agent.session.header, mode: 'restore' })
    Object.assign(agent, { session: restored })
    expect(ctx.sessionProjections.getProjections(restored).values.userQuestions?.active).toMatchObject([
      { callId, state: 'continued' },
    ])
    await expect(ctx.commands.execute(agent, '/questions', [], new AbortController().signal))
      .resolves.toMatchObject({ result: { kind: 'success', text: 'Answer queued for the next model step.' } })
    expect(steer).toHaveBeenCalledOnce()
  })

  it('interrupts a finite wait instead of claiming the deadline expired', async () => {
    const prompt = vi.fn((request: TuiPrompt) => {
      request.interrupt?.()
      return Promise.resolve(null)
    })
    const { ctx, agent } = await questionContext(prompt)
    await expect(ctx.userQuestions.askTimed({ agent, questions: questionBatch }, callId, 2_000))
      .rejects.toMatchObject({ code: 'ASK_ABORTED' })
  })

  it('ignores already settled questions and validates command input', async () => {
    const prompt = vi.fn(async () => '1')
    const { ctx, agent } = await questionContext(prompt)
    await expect(ctx.commands.execute(agent, '/questions', [], new AbortController().signal))
      .resolves.toMatchObject({ result: { kind: 'success', text: 'No pending questions in this session.' } })
    await expect(ctx.commands.execute(agent, '/questions extra', [], new AbortController().signal))
      .resolves.toMatchObject({ result: { kind: 'error', text: 'Usage: /questions' } })
    expect(prompt).not.toHaveBeenCalled()
  })
})

it('labels descendant approval and reads the child tool call instead of the visible parent', async () => {
  const ctx = new Context()
  const session = createTestSession(SessionId('approval-child'))
  const child = { id: session.id, session } as Agent
  session.append('tool/call', { turn: 1, step: 1, callId: ToolCallId('shared-id'), name: 'bash', arguments: '{"command":"child command"}' })
  const prompt = vi.fn(async () => 'Allow once'), finish = vi.fn()
  let handler: ((request: ApprovalRequest, next: () => Promise<unknown>) => Promise<unknown>) | undefined
  ;(ctx as unknown as { get: (name: string) => unknown }).get = name => name === 'approval' ? {} : undefined
  ;(ctx as unknown as { on: (name: string, fn: NonNullable<typeof handler>) => () => void }).on = (name, fn) => {
    if (name === 'approval/request') handler = fn
    return () => {}
  }
  const dispose = bindHumanInteraction(ctx, { prompt, toolCallContext: () => 'wrong parent command' } as unknown as TuiService, () => undefined,
    agent => agent === child ? { label: 'Research', signal: new AbortController().signal, finish } : undefined)
  try {
    expect(await handler!({ agent: child, toolName: 'bash', callId: ToolCallId('shared-id') }, async () => 'unavailable')).toBe('allowed-once')
    expect(prompt.mock.calls[0]?.[0]).toMatchObject({ title: 'Research · Approval required', detail: 'bash {"command":"child command"}' })
    expect(finish).toHaveBeenCalledOnce()
    expect(await handler!({ agent: {} as Agent, toolName: 'bash' }, async () => 'unavailable')).toBe('unavailable')
    expect(prompt).toHaveBeenCalledOnce()
  } finally { await dispose(); await ctx.fiber.dispose() }
})

describe('interaction ownership across session replacement', () => {
  it('cancels the visible and queued questions without presenting them in the next session', async () => {
    const ctx = new Context()
    ensureSessionData(ctx)
    await ctx.plugin(AgentRegistry)
    await ctx.plugin(SessionProjectionRegistry)
    await ctx.plugin(UserQuestionService)
    const first = { id: SessionId('first'), session: createTestSession(SessionId('first'), { ctx }) } as Agent
    const next = { id: SessionId('next'), session: createTestSession(SessionId('next'), { ctx }) } as Agent
    ctx.agents.enter(first, undefined); ctx.agents.enter(next, undefined)
    let active = first, scope = new AbortController()
    const prompt = vi.fn(awaitingPrompt)
    const off = bindHumanInteraction(ctx, { prompt } as unknown as TuiService, () => active, undefined, () => scope.signal)
    try {
      const requests = [1, 2].map(id => ctx.userQuestions.ask({ agent: first, questions: [{ id: String(id), question: 'Old question' }] }))
      const results = Promise.allSettled(requests)
      await vi.waitFor(() => expect(prompt).toHaveBeenCalledOnce())
      active = next; scope.abort(); scope = new AbortController()
      expect((await results).every(result => result.status === 'rejected')).toBe(true)
      expect(prompt).toHaveBeenCalledOnce()
      prompt.mockImplementationOnce(async () => 'New answer' as never)
      const answer = await ctx.userQuestions.ask({ agent: next, questions: [{ id: 'new', question: 'New question' }] })
      expect(answer.answers[0]?.custom).toBe('New answer')
    } finally { await off(); await ctx.fiber.dispose() }
  })

  it.each([['y', 'allowed-once'], ['yes', 'allowed-once'], ['allow', 'allowed-once'], ['no', 'rejected']])(
    'preserves the plain approval answer %s', async (answer, result) => {
      const { default: ApprovalService } = await import('@deepseek-ai/dsh-user-approval')
      const ctx = new Context()
      ensureSessionData(ctx)
      await ctx.plugin(SessionProjectionRegistry)
      await ctx.plugin(ApprovalService, { policy: 'ask' })
      const id = SessionId('approval-pipe')
      const agent = { id, session: createTestSession(id, { ctx }) } as unknown as Agent
      agent.session.append('turn/start', { turn: 1 })
      const input = new PassThrough()
      const tui = new LocalTui({ input, output: { write() {} }, width: () => 80, height: () => 24 }, 'm', false)
      const off = bindHumanInteraction(ctx, tui, () => agent)
      try {
        const request = ctx.approval.request({ agent, toolName: 'probe' })
        input.end(answer + '\n')
        expect(await request).toBe(result)
      } finally { await off(); await tui.dispose(); await ctx.fiber.dispose() }
    },
  )

  it.each(['Allow once', 'reject-note', 'remember-allow'])('ignores a late %s answer after the presentation scope ends', async action => {
    const { default: ApprovalService } = await import('@deepseek-ai/dsh-user-approval')
    const ctx = new Context(); ensureSessionData(ctx); await ctx.plugin(SessionProjectionRegistry); await ctx.plugin(ApprovalService, { policy: 'ask' })
    const agent = { id: SessionId('approval-root'), session: createTestSession(SessionId('approval-root'), { ctx }), steer: vi.fn() } as unknown as Agent
    agent.session.append('turn/start', { turn: 1 })
    const scope = new AbortController(), remember = vi.fn()
    ctx.provide('omdshApprovalRules', { describe: () => ({ tool: 'probe', arguments: '{}', cwd: '/', workspace: '/', sandbox: 'workspace-write', reason: '' }), remember } as never)
    let release!: (value: string) => void
    const prompt = vi.fn(async (_request: TuiPrompt): Promise<string | null> => new Promise(resolve => { release = resolve }))
    const off = bindHumanInteraction(ctx, { prompt } as unknown as TuiService, () => agent, undefined, () => scope.signal)
    try {
      const request = ctx.approval.request({ agent, toolName: 'probe' })
      await vi.waitFor(() => expect(prompt).toHaveBeenCalledOnce())
      if (action !== 'Allow once') { release(action); await vi.waitFor(() => expect(prompt).toHaveBeenCalledTimes(2)) }
      scope.abort(); release(action === 'remember-allow' ? 'session' : action === 'reject-note' ? 'late guidance' : action)
      expect(await request).toBe('cancelled')
      expect(remember).not.toHaveBeenCalled(); expect(agent.steer).not.toHaveBeenCalled()
    } finally { await off(); await ctx.fiber.dispose() }
  })

  it('serializes child approvals, cancels a waiting child, and retains the next child identity', async () => {
    const { default: ApprovalService } = await import('@deepseek-ai/dsh-user-approval')
    const ctx = new Context(); ensureSessionData(ctx); await ctx.plugin(SessionProjectionRegistry); await ctx.plugin(ApprovalService, { policy: 'ask' })
    const make = (id: string) => ({ id: SessionId(id), session: createTestSession(SessionId(id), { ctx }) }) as Agent
    const root = make('root'), children = [make('one'), make('two'), make('three')]
    for (const agent of children) agent.session.append('turn/start', { turn: 1 })
    const signals = children.map(() => new AbortController()), finished = vi.fn()
    const replies: Array<(value: string) => void> = []
    const prompt = vi.fn(async (_request: TuiPrompt): Promise<string | null> => new Promise(resolve => { replies.push(resolve) }))
    const off = bindHumanInteraction(ctx, { prompt } as unknown as TuiService, () => root, agent => {
      const index = children.indexOf(agent)
      return index < 0 ? undefined : { label: String(agent.id), signal: signals[index]!.signal, finish: () => finished(agent.id) }
    })
    try {
      const requests = children.map(agent => ctx.approval.request({ agent, toolName: 'probe' }))
      await vi.waitFor(() => expect(prompt).toHaveBeenCalledOnce())
      signals[1]!.abort(); expect(await requests[1]).toBe('cancelled')
      replies[0]!('Allow once'); expect(await requests[0]).toBe('allowed-once')
      await vi.waitFor(() => expect(prompt).toHaveBeenCalledTimes(2))
      expect(prompt.mock.calls[1]![0].title).toBe('three · Approval required')
      replies[1]!('Reject'); expect(await requests[2]).toBe('rejected')
      expect(finished).toHaveBeenCalledTimes(3)
    } finally { await off(); await ctx.fiber.dispose() }
  })
})
