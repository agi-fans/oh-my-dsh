/** Agent composition selection and diagnostics. */

import type { Context } from '@deepseek-ai/cordis'
import type { CommandInvocation, CommandResult } from '@deepseek-ai/dsh-commands'
import type {} from '../runtime/session-runtime.ts'
import { isAgentPresetSelectable, isBlankSession, formatAgentPreset } from '../session/session-configuration.ts'
import { registerCommands } from './registration.ts'
import type { AgentPresetRegistry } from '@deepseek-ai/dsh-agent-preset-registry'
import { readReference } from '../runtime/reference-reader.ts'
import type { TuiService } from '../definition.ts'
import type { Agent } from '@deepseek-ai/dsh-agent'

export const name = 'omdsh-command-session-configuration'
export const inject = ['commands', 'omdshSession', 'tui', 'agentPresets']

/** Enter Creator without submitting a prompt or changing the default preset. */
export async function startCreator(ctx: Context, invocation: CommandInvocation): Promise<CommandResult> {
  const runtime = ctx.get('omdshSession')
  if (runtime === undefined) return { kind: 'error', text: 'Creator is unavailable in this host.' }
  if (invocation.agent.status === 'running') return { kind: 'error', text: 'Finish or interrupt the active turn before starting Creator.' }
  const preset = (await runtime.agentPresets()).find(preset => preset.id === 'cordis')
  if (preset === undefined || preset.broken !== undefined) return { kind: 'error', text: preset?.broken ?? 'Creator is unavailable in this profile.' }
  invocation.signal.throwIfAborted()
  if (isBlankSession(invocation.agent.session)) await runtime.changeAgentPreset(invocation.agent, preset.id)
  else await runtime.newSession(invocation.agent, preset.id)
  return { kind: 'success', text: 'Creator is ready. Describe the plugin you want to create. The default Agent preset is unchanged.' }
}

async function selectAgent(ctx: Context, invocation: CommandInvocation): Promise<CommandResult> {
  const lifetime = new AbortController()
  invocation = { ...invocation, signal: AbortSignal.any([invocation.signal, lifetime.signal]) }
  const reader = {
    prompt: (request: Parameters<TuiService['prompt']>[0]) => ctx.tui.prompt({ ...request, onSuperseded: () => lifetime.abort() }),
    ...(ctx.tui.copyText === undefined ? {} : { copyText: (text: string, label?: string) => ctx.tui.copyText!(text, label) }),
  }
  const inspect = async (requested?: string): Promise<CommandResult> => {
    const text = await presetDiagnostics(ctx.agentPresets, invocation.agent, requested)
    if (ctx.tui.interactive !== true) return { kind: 'success', text }
    await readReference(reader, 'Agent composition', text, invocation.signal)
    return { kind: 'success' }
  }
  const args = invocation.rawInput.trim().split(/\s+/u)
  if (invocation.rawInput.trim() === 'creator') return startCreator(ctx, invocation)
  if (args[0] === 'inspect' && args.length <= 2) {
    return inspect(args[1])
  }
  if (invocation.rawInput.trim() !== '') return { kind: 'error', text: 'Usage: /agent [creator|inspect [preset-id]]' }
  if (invocation.agent.status === 'running') {
    return { kind: 'error', text: 'Finish or interrupt the active turn before changing the Agent preset.' }
  }
  if (!isAgentPresetSelectable(ctx, invocation.agent.session)) {
    const lockedMessage = 'The Agent preset is fixed for this conversation. Start /new to choose a different preset before sending a message. Use /agent inspect to view its composition.'
    if (ctx.tui.interactive !== true) {
      return { kind: 'success', text: lockedMessage }
    }
    let selected = 'close'
    while (!invocation.signal.aborted) {
      const action = await reader.prompt({ localize: true,
        title: 'Agent',
        question: 'The Agent preset is fixed for this conversation',
        detail: 'Start /new to choose a different preset before sending a message.',
        options: [
          { label: 'Close', value: 'close', description: 'Return to the current conversation' },
          { label: 'Inspect composition', value: 'inspect', description: 'View declared presets and this session’s retained composition' },
        ],
        initialValue: selected,
        allowCustom: false,
        notify: false,
        signal: invocation.signal,
      })
      if (action !== 'inspect') break
      selected = action
      await inspect()
    }
    return { kind: 'success' }
  }
  const controls = ctx.omdshSession.controls(invocation.agent)
  const presets = await ctx.omdshSession.agentPresets()
  if (presets.length === 0) return { kind: 'error', text: 'No Agent presets are configured.' }
  const blank = isBlankSession(invocation.agent.session)
  const selected = await ctx.tui.prompt({ localize: ['title', 'question', 'actions', 'detail'],
    title: 'Agent',
    question: blank ? 'Choose the Agent composition for this blank session' : 'Choose the Agent composition before the next turn',
    detail: blank ? 'Locked after the first prompt · /agent inspect shows composition diagnostics' : 'No preset is recorded for this session yet · locked once the next turn starts',
    options: presets.map(preset => ({
      label: preset.name ?? formatAgentPreset(preset.id),
      value: preset.id,
      description: `${preset.id === controls.agentPreset ? 'Current · ' : ''}${preset.broken ?? preset.description ?? preset.id}`,
      ...(preset.broken === undefined ? {} : { badge: { label: 'Unavailable', tone: 'error' as const } }),
    })),
    ...(controls.agentPreset === undefined ? {} : { initialValue: controls.agentPreset }),
    allowCustom: false,
    notify: false,
    submitLabel: 'apply',
    signal: invocation.signal,
  })
  if (selected === null) return { kind: 'success' }
  const broken = presets.find(preset => preset.id === selected)?.broken
  if (broken !== undefined) return { kind: 'error', text: broken }
  if (selected === controls.agentPreset && ctx.agentPresets.presetForSession?.(invocation.agent.session) !== null) return { kind: 'success' }
  try {
    const agentPreset = await ctx.omdshSession.changeAgentPreset(invocation.agent, selected)
    return { kind: 'success', text: `Agent: ${formatAgentPreset(agentPreset)}` }
  } catch (error: unknown) {
    return { kind: 'error', text: error instanceof Error ? error.message : String(error) }
  }
}

/** Read current declarations beside the exact composition retained by this Agent. */
export async function presetDiagnostics(registry: AgentPresetRegistry, agent: Agent, requested?: string): Promise<string> {
  const declared = await registry.compositionInventory()
  const retained = registry.inspectCompositions(agent.ctx)
  const rows = requested === undefined ? declared : declared.filter(row => row.id === requested)
  if (rows.length === 0) return `No declared preset: ${requested ?? '(none)'}`
  return [
    '# Agent composition',
    'Current declarations apply to new sessions. Existing sessions retain their mounted revision.',
    ...rows.flatMap(row => [
      '', `## ${row.name ?? row.id} (${row.id})${row.isDefault ? ' · default' : ''}${row.broken === undefined ? '' : ' · unavailable'}`,
      ...(row.broken === undefined ? row.rows.map(plugin => `- ${plugin.entryId ?? '(no id)'} · ${plugin.enabled === 'conditional' ? 'conditional' : plugin.enabled ? 'enabled' : 'disabled'} · ${plugin.moduleName}${plugin.fiberState === undefined ? '' : ` · ${['pending', 'loading', 'active', 'failed', 'disposed', 'unloading'][plugin.fiberState] ?? 'unknown'}`}`) : [row.broken]),
    ]),
    '', '## This session’s retained composition',
    ...(retained.length === 0 ? ['No preset composition is bound to this session.'] : retained.flatMap(row => [
      `### ${row.id}`,
      ...row.modules.map(module => `- ${module.moduleName}`),
      ...(row.leakedServices.length === 0 ? [] : [`Isolation errors: ${row.leakedServices.join(', ')}`]),
    ])),
  ].join('\n')
}

export function apply(ctx: Context): void {
  registerCommands(ctx, [
    { name: 'agent', description: 'Choose the session Agent preset', handler: invocation => selectAgent(ctx, invocation) },
  ], 'omdsh session configuration commands')
}
