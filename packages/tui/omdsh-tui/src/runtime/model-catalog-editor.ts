/** Model drafts owned by the provider form; only its Apply action persists them. */
import type { Context } from '@deepseek-ai/cordis'
import z from '@deepseek-ai/schemastery'
import { resolveUiLanguage, uiText } from '../locale/index.ts'
import { askPrompt } from '../prompt-intents.ts'

export interface CompatFieldDescriptor {
  key: string
  kind: 'boolean' | 'enum' | 'integer' | 'json-object'
  values?: readonly string[]
  description?: string
  protocols?: readonly string[]
}

const OPENAI_RESPONSES_COMPAT_FIELDS = [
  'supportsDeveloperRole',
  'supportsMaxOutputTokens',
  'supportsStrictMode',
  'promptCacheKeyMode',
  'supportsLongCacheRetention',
] as const

const COMPAT_FIELDS_BY_API: Readonly<Record<string, readonly string[]>> = {
  'openai-completions': [
    'supportsStore',
    'supportsDeveloperRole',
    'supportsReasoningEffort',
    'supportsUsageInStreaming',
    'supportsFinishReason',
    'maxTokensField',
    'requiresToolResultName',
    'requiresAssistantAfterToolResult',
    'requiresNonNullAssistantContent',
    'requiresToolsWithToolHistory',
    'requiresThinkingAsText',
    'requiresReasoningContentOnAssistantMessages',
    'thinkingFormat',
    'chatTemplateKwargs',
    'chatTemplateArgs',
    'supportsThinkingTokenBudget',
    'thinkingTokenBudgetField',
    'vllmPriority',
    'supportsStrictMode',
    'cacheControlFormat',
    'promptCacheKeyMode',
    'supportsLongCacheRetention',
  ],
  'openai-responses': OPENAI_RESPONSES_COMPAT_FIELDS,
  'azure-openai-responses': OPENAI_RESPONSES_COMPAT_FIELDS,
  'openai-codex-responses': OPENAI_RESPONSES_COMPAT_FIELDS,
  'anthropic-messages': [
    'supportsEagerToolInputStreaming',
    'supportsLongCacheRetention',
    'supportsCacheControlOnTools',
    'supportsTemperature',
    'forceAdaptiveThinking',
    'allowEmptySignature',
    'supportsStrictTools',
    'supportsMessageThreads',
  ],
  'bedrock-converse-stream': ['supportsStrictMode'],
  'mistral-conversations': ['supportsStrictMode'],
  'google-generative-ai': ['supportsStrictMode'],
  'google-vertex': ['supportsStrictMode'],
  'pi-messages': [],
}

const BUILTIN_PROVIDER_APIS: Readonly<Record<string, readonly string[]>> = {
  'amazon-bedrock': ['bedrock-converse-stream'],
  'ant-ling': ['openai-completions'],
  anthropic: ['anthropic-messages'],
  azure: ['azure-openai-responses', 'openai-completions'],
  baseten: ['openai-completions'],
  cerebras: ['openai-completions'],
  'cloudflare-ai-gateway': ['anthropic-messages', 'openai-completions', 'openai-responses'],
  'cloudflare-workers-ai': ['openai-completions'],
  deepseek: ['openai-completions'],
  fireworks: ['anthropic-messages', 'openai-completions'],
  'github-copilot': ['anthropic-messages', 'openai-completions', 'openai-responses'],
  google: ['google-generative-ai'],
  'google-vertex': ['google-vertex'],
  groq: ['openai-completions'],
  huggingface: ['openai-completions'],
  'kimi-coding': ['openai-completions'],
  meta: ['openai-responses'],
  minimax: ['anthropic-messages'],
  'minimax-cn': ['anthropic-messages'],
  mistral: ['mistral-conversations'],
  moonshotai: ['openai-completions'],
  'moonshotai-cn': ['openai-completions'],
  nvidia: ['openai-completions'],
  openai: ['openai-responses'],
  'openai-codex': ['openai-codex-responses'],
  opencode: ['anthropic-messages', 'google-generative-ai', 'openai-completions', 'openai-responses'],
  'opencode-go': ['anthropic-messages', 'google-generative-ai', 'openai-completions', 'openai-responses'],
  openrouter: ['anthropic-messages', 'openai-completions'],
  'qwen-token-plan': ['openai-completions'],
  'qwen-token-plan-cn': ['openai-completions'],
  'qwen-token-plan-individual': ['openai-completions'],
  'qwen-token-plan-individual-cn': ['openai-completions'],
  radius: ['pi-messages'],
  together: ['openai-completions'],
  'vercel-ai-gateway': ['anthropic-messages'],
  xai: ['openai-responses'],
  xiaomi: ['openai-completions'],
  'xiaomi-token-plan-ams': ['openai-completions'],
  'xiaomi-token-plan-cn': ['openai-completions'],
  'xiaomi-token-plan-sgp': ['openai-completions'],
  zai: ['openai-completions'],
  'zai-coding-cn': ['openai-completions'],
}

function compatProtocolsForField(key: string): string[] {
  return Object.entries(COMPAT_FIELDS_BY_API)
    .filter(([, keys]) => keys.includes(key))
    .map(([api]) => api)
}

/** Narrow schema-derived `compat` fields by the provider's configured or built-in protocol(s). */
export function compatFieldsForProvider(
  fields: readonly CompatFieldDescriptor[],
  options: { api?: string; provider?: string; custom?: boolean },
): CompatFieldDescriptor[] {
  const explicit = options.api?.trim()
  const apis = explicit ? [explicit] : !options.custom && options.provider ? BUILTIN_PROVIDER_APIS[options.provider] : undefined
  if (apis !== undefined && apis.every(api => api in COMPAT_FIELDS_BY_API)) {
    const allowed = new Set(apis.flatMap(api => COMPAT_FIELDS_BY_API[api]!))
    const filtered = fields.filter(descriptor => allowed.has(descriptor.key) || compatProtocolsForField(descriptor.key).length === 0)
    if (apis.length === 1) return filtered
    const apiSet = new Set(apis)
    return filtered.map(descriptor => {
      const protocols = compatProtocolsForField(descriptor.key).filter(api => apiSet.has(api))
      return protocols.length > 0 ? { ...descriptor, protocols } : descriptor
    })
  }
  return fields.map(descriptor => {
    const protocols = compatProtocolsForField(descriptor.key)
    return protocols.length > 0 ? { ...descriptor, protocols } : descriptor
  })
}

type Model = Record<string, unknown>
interface CatalogOptions {
  models: readonly Model[]
  inputField: 'input' | 'inputModalities'
  reasoningLevels: readonly string[]
  compatFields?: readonly CompatFieldDescriptor[]
}
const object = (value: unknown): Model => typeof value === 'object' && value !== null && !Array.isArray(value) ? value as Model : {}
const plainObject = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value)
const string = (value: unknown): string => typeof value === 'string' ? value : ''
const text = (ctx: Context, source: string, values?: Record<string, string | number>): string => uiText(resolveUiLanguage(ctx.tui.prefs().uiLanguage), source, values)
const list = { allowCustom: false, notify: false, localize: ['title', 'question', 'actions'] } as const

function unwrapOptionalBranch(schema: z): z {
  if (schema.type !== 'union') return schema
  const active = (schema.list ?? []).filter(branch => !(branch.type === 'const' && branch.value === undefined))
  return active.length === 1 ? active[0]! : schema
}

function compatDescriptor(key: string, schema: z): CompatFieldDescriptor | undefined {
  const node = unwrapOptionalBranch(schema)
  const description = typeof schema.meta?.description === 'string' ? schema.meta.description
    : typeof node.meta?.description === 'string' ? node.meta.description : undefined
  const meta = description === undefined ? {} : { description }
  if (node.type === 'boolean') return { key, kind: 'boolean', ...meta }
  if (node.type === 'number') return { key, kind: 'integer', ...meta }
  if (node.type === 'dict') return { key, kind: 'json-object', ...meta }
  if (node.type === 'union') {
    const branches = (node.list ?? []).filter(branch => !(branch.type === 'const' && branch.value === undefined))
    const values = branches.flatMap(branch => branch.type === 'const' && typeof branch.value === 'string' ? [branch.value] : [])
    if (values.length > 0 && values.length === branches.length) return { key, kind: 'enum', values, ...meta }
  }
  return undefined
}

/** Extract `pi-ai` provider/model `compat` fields from a rehydrated JSON settings schema. */
export function modelCompatFields(schema: unknown): CompatFieldDescriptor[] {
  const root = new z(schema as Partial<z>)
  const compat = root.dict?.providers?.inner?.dict?.compat ?? root.dict?.providers?.inner?.dict?.models?.inner?.dict?.compat
  const fields = compat?.dict ?? compat?.list?.find(branch => branch.type === 'object')?.dict
  if (fields === undefined) return []
  const descriptors: CompatFieldDescriptor[] = []
  for (const [key, fieldSchema] of Object.entries(fields)) {
    const descriptor = compatDescriptor(key, fieldSchema)
    if (descriptor !== undefined) descriptors.push(descriptor)
  }
  return descriptors
}

/** Drop `undefined` and schema-synthesized empty `{}` dicts while preserving unknown compat keys. */
export function cleanCompat(value: unknown): Record<string, unknown> {
  const cleaned: Record<string, unknown> = {}
  for (const [key, entry] of Object.entries(object(value))) {
    if (entry === undefined) continue
    if (plainObject(entry) && Object.keys(entry).length === 0) continue
    cleaned[key] = plainObject(entry) ? structuredClone(entry) : entry
  }
  return cleaned
}

export function compatSummary(ctx: Context, value: unknown): string {
  const keys = Object.keys(cleanCompat(value))
  if (keys.length === 0) return text(ctx, 'Inherited')
  if (keys.length === 1) return text(ctx, '1 override ({keys})', { keys: keys[0]! })
  const preview = keys.slice(0, 2).join(', ')
  return text(ctx, '{count} overrides ({keys})', { count: keys.length, keys: keys.length > 2 ? `${preview}, …` : preview })
}

export function modelReasoningLevels(schema: unknown): string[] {
  const root = new z(schema as Partial<z>)
  const efforts = root.dict?.providers?.inner?.dict?.models?.inner?.dict?.reasoningEfforts
  return (efforts?.list?.find(branch => branch.type === 'dict')?.sKey?.list ?? [])
    .flatMap(level => typeof level.value === 'string' ? [level.value] : [])
}

async function field(
  ctx: Context,
  title: string,
  label: string,
  initial: unknown,
  parse: (raw: string) => unknown,
  signal: AbortSignal,
  hint = 'Leave empty to restore inheritance.',
): Promise<{ value: unknown } | null> {
  let draft = initial === undefined || initial === null ? '' : String(initial), error = ''
  while (!signal.aborted) {
    const raw = await ctx.tui.prompt(askPrompt({ localize: ['question', 'actions'], title, question: label,
      detail: text(ctx, error || (label === 'Model ID' ? 'Enter one unique model ID.' : hint)), initialInput: draft, signal }))
    if (raw === null) return null
    draft = raw
    try { return { value: parse(raw.trim()) } }
    catch (cause) { error = cause instanceof Error ? cause.message : String(cause) }
  }
  return null
}

function modelId(raw: string, others: readonly Model[]): string {
  if (!raw || /[\s,\p{Cc}]/u.test(raw)) throw new Error('Enter one unique model ID.')
  if (others.some(model => model.id === raw)) throw new Error('Model ids must be unique.')
  return raw
}

function capacity(raw: string): number | undefined {
  if (raw === '') return undefined
  const value = Number(raw)
  if (!/^\d+$/u.test(raw) || !Number.isSafeInteger(value) || value <= 0) throw new Error('Enter a positive whole number of tokens.')
  return value
}

/** null discards this visit; undefined means the catalog was merely inspected. */
export async function editModelCatalog(ctx: Context, options: CatalogOptions, signal: AbortSignal): Promise<Model[] | null | undefined> {
  let rows = options.models.map(row => ({ ...row })), changed = false, selected = ''
  while (!signal.aborted) {
    const choice = await ctx.tui.prompt({ ...list, title: 'Model list', question: 'Edit models, then keep the list in the provider draft',
      detail: text(ctx, 'Apply in Provider settings saves the draft. Cancel discards this list edit.'), presentation: 'card', filterable: true, initialValue: selected,
      options: [
        ...rows.map((row, index) => ({ label: string(row.id), value: `model:${index}`, ...(string(row.name) === '' ? {} : { preview: string(row.name) }) })),
        { label: text(ctx, 'Add model'), value: '@add', group: text(ctx, 'Actions') },
        { label: text(ctx, 'Keep list'), value: '@keep', group: text(ctx, 'Actions') },
        { label: text(ctx, 'Cancel'), value: '@cancel', tone: 'muted' as const },
      ], dismissLabel: text(ctx, 'Back'),
      actions: [{ key: 'Alt+Up', label: 'Move up', valuePrefix: 'up:' }, { key: 'Alt+Down', label: 'Move down', valuePrefix: 'down:' }], signal })
    if (choice === null || choice === '@cancel') return null
    if (choice === '@keep') return changed ? rows : undefined
    if (choice === '@add') {
      const id = await field(ctx, text(ctx, 'Add model'), 'Model ID', '', raw => modelId(raw, rows), signal)
      if (id !== null) {
        rows.push(options.inputField === 'inputModalities'
          ? { id: id.value, inputModalities: ['text', 'image'] }
          : { id: id.value })
        changed = true
        selected = `model:${rows.length - 1}`
      }
      continue
    }
    const match = /^(?:(up|down):)?model:(\d+)$/u.exec(choice)
    if (match === null) continue
    const index = Number(match[2]), row = rows[index]
    if (row === undefined) continue
    selected = `model:${index}`
    if (match[1] !== undefined) {
      const next = index + (match[1] === 'up' ? -1 : 1)
      if (rows[next] !== undefined) { [rows[index], rows[next]] = [rows[next]!, row]; selected = `model:${next}`; changed = true }
      continue
    }
    const edited = await editModel(ctx, row, rows.filter((_, at) => at !== index), options, signal)
    if (edited === null) continue
    if (edited === 'delete') { rows.splice(index, 1); changed = true }
    else if (JSON.stringify(edited) !== JSON.stringify(row)) { rows[index] = edited; changed = true }
  }
  return null
}

async function editModel(ctx: Context, original: Model, others: readonly Model[], options: CatalogOptions, signal: AbortSignal): Promise<Model | 'delete' | null> {
  const draft = { ...original }
  const write = (key: string, value: unknown): void => { if (value === undefined) delete draft[key]; else draft[key] = value }
  const fields: [string, string][] = [['id', 'Model ID'], ['name', 'Display name'], ['contextWindow', 'Context window'], ['maxTokens', 'Maximum output tokens']]
  while (!signal.aborted) {
    const hasCompat = (options.compatFields?.length ?? 0) > 0 || Object.keys(cleanCompat(draft.compat)).length > 0
    const choice = await ctx.tui.prompt({ ...list, title: 'Model settings', question: 'Edit this model', detail: string(draft.id),
      options: [
        ...fields.map(([key, label]) => ({ label: text(ctx, label), value: key, group: text(ctx, 'Model'), badge: { label: draft[key] === undefined ? text(ctx, 'Inherited') : String(draft[key]), tone: 'muted' as const } })),
        { label: text(ctx, 'Input types'), value: 'input', group: text(ctx, 'Capabilities'), badge: { label: Array.isArray(draft[options.inputField]) ? (draft[options.inputField] as string[]).join(', ') : text(ctx, 'Inherited'), tone: 'muted' as const } },
        ...(options.reasoningLevels.length ? [{ label: text(ctx, 'Reasoning levels'), value: 'reasoning', group: text(ctx, 'Capabilities'), badge: { label: draft.reasoningEfforts === false ? text(ctx, 'Disabled') : Object.keys(object(draft.reasoningEfforts)).join(', ') || text(ctx, 'Inherited'), tone: 'muted' as const } }] : []),
        ...(hasCompat ? [{ label: text(ctx, 'Compatibility overrides'), value: 'compat', group: text(ctx, 'Capabilities'), badge: { label: compatSummary(ctx, draft.compat), tone: 'muted' as const } }] : []),
        { label: text(ctx, 'Keep model'), value: 'keep', group: text(ctx, 'Actions') },
        { label: text(ctx, 'Delete model'), value: 'delete', group: text(ctx, 'Actions'), tone: 'danger' as const, submitLabel: text(ctx, 'Delete') },
        { label: text(ctx, 'Cancel'), value: 'cancel', tone: 'muted' as const },
      ], dismissLabel: text(ctx, 'Back'), signal })
    if (choice === null || choice === 'cancel') return null
    if (choice === 'keep') return draft
    if (choice === 'delete') {
      const confirm = await ctx.tui.prompt({ ...list, title: 'Delete model', question: 'Remove this model from the draft?', detail: string(draft.id), initialValue: 'cancel',
        options: [{ label: text(ctx, 'Cancel'), value: 'cancel', tone: 'muted' as const }, { label: text(ctx, 'Delete model'), value: 'delete', tone: 'danger' as const, submitLabel: text(ctx, 'Delete') }], dismissLabel: text(ctx, 'Back'), signal })
      if (confirm === 'delete') return 'delete'
      continue
    }
    if (choice === 'input') {
      const mode = await ctx.tui.prompt({ ...list, title: 'Input types', question: 'Choose input types or restore inheritance',
        options: [{ label: text(ctx, 'Choose'), value: 'choose' }, { label: text(ctx, 'Restore inheritance'), value: 'inherit' }], signal })
      if (mode === 'inherit') {
        delete draft[options.inputField]
        // DeepSeek defaults an omitted input declaration to text only.
        if (options.inputField === 'inputModalities') { delete draft.imagePixelBudget; delete draft.imageTargetBytes; delete draft.imageMaxBytes }
        continue
      }
      if (mode !== 'choose') continue
      const picked = await ctx.tui.prompt({ ...list, title: 'Input types', question: 'Select at least one input type', multiSelect: true,
        initialValues: Array.isArray(draft[options.inputField]) ? draft[options.inputField] as string[] : ['text'],
        options: [{ label: text(ctx, 'Text'), value: 'text' }, { label: text(ctx, 'Image'), value: 'image' }], signal })
      if (picked === null) continue
      const values = picked.split(',').map(value => value.trim()).filter(value => value === 'text' || value === 'image')
      if (!values.length) { ctx.tui.notice('Select at least one input type', { level: 'error' }); continue }
      draft[options.inputField] = values
      if (options.inputField === 'inputModalities' && !values.includes('image')) { delete draft.imagePixelBudget; delete draft.imageTargetBytes; delete draft.imageMaxBytes }
      continue
    }
    if (choice === 'reasoning' && options.reasoningLevels.length) {
      const result = await editReasoning(ctx, draft.reasoningEfforts, options.reasoningLevels, signal)
      if (result !== null) write('reasoningEfforts', result.value)
      continue
    }
    if (choice === 'compat' && hasCompat) {
      const edited = await editCompatOverrides(ctx, draft.compat, options.compatFields ?? [], signal)
      if (edited !== null && edited !== undefined) write('compat', Object.keys(edited).length > 0 ? edited : undefined)
      continue
    }
    const label = fields.find(([key]) => key === choice)?.[1]
    if (label === undefined) continue
    const result = await field(ctx, string(draft.id), label, draft[choice], raw => choice === 'id' ? modelId(raw, others) : choice === 'name' ? raw || undefined : capacity(raw), signal)
    if (result !== null) write(choice, result.value)
  }
  return null
}

async function editReasoning(ctx: Context, initial: unknown, levels: readonly string[], signal: AbortSignal): Promise<{ value: unknown } | null> {
  let value = initial, error = ''
  while (!signal.aborted) {
    const entries = object(value)
    const choice = await ctx.tui.prompt({ ...list, title: 'Reasoning levels', question: 'Configure levels and API values', detail: text(ctx, error),
      options: [
        { label: text(ctx, 'Choose levels'), value: '@levels', group: text(ctx, 'Levels') },
        ...Object.entries(entries).map(([level, wire]) => ({
          label: level,
          value: `level:${level}`,
          group: text(ctx, 'Levels'),
          preview: level === 'off' && wire === null ? text(ctx, 'Protocol default (omit value)') : String(wire),
        })),
        { label: text(ctx, 'Disable reasoning'), value: '@disable', group: text(ctx, 'Actions') },
        { label: text(ctx, 'Restore inheritance'), value: '@inherit', group: text(ctx, 'Actions') },
        { label: text(ctx, 'Done'), value: '@done', group: text(ctx, 'Actions'), submitLabel: text(ctx, 'Done') },
        { label: text(ctx, 'Cancel'), value: '@cancel', tone: 'muted' as const },
      ], dismissLabel: text(ctx, 'Back'), signal })
    if (choice === null || choice === '@cancel') return null
    if (choice === '@disable') return { value: false }
    if (choice === '@inherit') return { value: undefined }
    if (choice === '@done') {
      if (value !== undefined && value !== false && (!Object.keys(entries).some(level => level !== 'off') || Object.entries(entries).some(([level, wire]) => !(typeof wire === 'string' && wire.trim() || level === 'off' && wire === null)))) {
        error = 'Reasoning needs a thinking level and a nonempty API value for each level.'; continue
      }
      return { value }
    }
    if (choice === '@levels') {
      const picked = await ctx.tui.prompt({ ...list, title: 'Reasoning levels', question: 'Choose levels', multiSelect: true,
        initialValues: value === undefined || value === false ? levels.filter(level => ['off', 'low', 'medium', 'high'].includes(level)) : Object.keys(entries).filter(level => levels.includes(level)),
        options: levels.map(level => ({ label: level, value: level })), signal })
      if (picked === null) continue
      const selected = new Set(picked.split(',').map(value => value.trim()))
      value = { ...Object.fromEntries(Object.entries(entries).filter(([level]) => !levels.includes(level))),
        ...Object.fromEntries(levels.filter(level => selected.has(level)).map(level => [level, Object.hasOwn(entries, level) ? entries[level] : level === 'off' ? null : level])) }
      error = ''; continue
    }
    if (choice.startsWith('level:')) {
      const level = choice.slice(6)
      if (!Object.hasOwn(entries, level)) continue
      const hint = level === 'off'
        ? 'Leave empty to use the protocol default (disable without a wire value).'
        : 'Leave empty to use the level name.'
      const result = await field(ctx, level, 'API value', entries[level], raw => level === 'off' ? (raw === '' ? null : raw) : (raw || level), signal, hint)
      if (result !== null) { value = { ...entries, [level]: result.value }; error = '' }
    }
  }
  return null
}

function sameJsonValue(a: unknown, b: unknown): boolean {
  if (Object.is(a, b)) return true
  if (plainObject(a) && plainObject(b)) {
    const keys = Object.keys(a)
    return keys.length === Object.keys(b).length && keys.every(key => Object.hasOwn(b, key) && sameJsonValue(a[key], b[key]))
  }
  if (Array.isArray(a) && Array.isArray(b)) {
    return a.length === b.length && a.every((entry, index) => sameJsonValue(entry, b[index]))
  }
  return false
}

function compatFieldValueDescription(ctx: Context, value: unknown): string {
  if (value === undefined) return text(ctx, 'Inherited')
  if (value === true) return text(ctx, 'Enabled')
  if (value === false) return text(ctx, 'Disabled')
  if (plainObject(value)) return JSON.stringify(value)
  return String(value)
}

function compatInteger(raw: string): number | undefined {
  if (raw === '') return undefined
  const value = Number(raw)
  if (!/^-?\d+$/u.test(raw) || !Number.isSafeInteger(value)) throw new Error('Enter a whole number.')
  return value
}

function compatJsonObject(raw: string): Record<string, unknown> | undefined {
  if (raw === '') return undefined
  let parsed: unknown
  try { parsed = JSON.parse(raw) }
  catch { throw new Error('Enter a valid JSON object.') }
  if (!plainObject(parsed)) throw new Error('Enter a JSON object (for example {"key": true}).')
  return Object.keys(parsed).length === 0 ? undefined : parsed
}

/**
 * Edit a provider- or model-scoped `compat` override map from its schema fields while preserving unknown keys.
 * Returns `null` on cancel/abort, `undefined` when kept unchanged, `{}` when cleared, or the updated object.
 */
export async function editCompatOverrides(
  ctx: Context,
  original: unknown,
  fields: readonly CompatFieldDescriptor[],
  signal: AbortSignal,
): Promise<Record<string, unknown> | undefined | null> {
  const baseline = cleanCompat(original)
  let draft: Record<string, unknown> = structuredClone(baseline), selected = ''
  const fieldMap = new Map(fields.map(descriptor => [descriptor.key, descriptor]))
  while (!signal.aborted) {
    const staleKeys = Object.keys(draft).filter(key => !fieldMap.has(key) && compatProtocolsForField(key).length > 0)
    const choice = await ctx.tui.prompt({
      ...list,
      title: 'Compatibility overrides',
      question: 'Edit request compatibility overrides',
      detail: text(ctx, 'Set fields or restore inheritance. Apply in Provider settings saves the draft.'),
      presentation: 'card',
      filterable: true,
      initialValue: selected,
      options: [
        ...fields.map(descriptor => {
          const summary = compatFieldValueDescription(ctx, draft[descriptor.key])
          const scope = descriptor.protocols === undefined || descriptor.protocols.length === 0 ? '' : descriptor.protocols.join(', ')
          return {
            label: descriptor.key,
            value: `field:${descriptor.key}`,
            badge: { label: summary, tone: 'muted' as const },
            ...(scope === '' ? {} : { preview: text(ctx, 'Protocols: {protocols}', { protocols: scope }) }),
          }
        }),
        ...staleKeys.map(key => ({
          label: key,
          value: `stale:${key}`,
          badge: { label: compatFieldValueDescription(ctx, draft[key]), tone: 'warning' as const },
          preview: text(ctx, 'Unsupported for this protocol'),
        })),
        { label: text(ctx, 'Keep overrides'), value: '@keep', group: text(ctx, 'Actions') },
        ...(Object.keys(draft).length > 0 ? [{ label: text(ctx, 'Reset all'), value: '@reset', group: text(ctx, 'Actions') }] : []),
        { label: text(ctx, 'Cancel'), value: '@cancel', tone: 'muted' as const },
      ],
      signal,
    })
    if (choice === null || choice === '@cancel') return null
    if (choice === '@keep') {
      const cleaned = cleanCompat(draft)
      return sameJsonValue(cleaned, baseline) ? undefined : cleaned
    }
    if (choice === '@reset') {
      draft = {}
      selected = ''
      continue
    }
    if (choice.startsWith('stale:')) {
      const key = choice.slice('stale:'.length)
      if (!Object.hasOwn(draft, key)) continue
      selected = choice
      const picked = await ctx.tui.prompt({
        allowCustom: false,
        notify: false,
        localize: ['question', 'actions'],
        title: key,
        question: 'Choose compatibility value',
        detail: text(ctx, 'Not supported by the selected protocol. Restore inheritance to clear it.'),
        initialValue: '@inherit',
        options: [
          { label: text(ctx, 'Restore inheritance'), value: '@inherit' },
          { label: text(ctx, 'Cancel'), value: '@cancel' },
        ],
        signal,
      })
      if (picked === '@inherit') delete draft[key]
      continue
    }
    if (!choice.startsWith('field:')) continue
    const key = choice.slice('field:'.length)
    const descriptor = fieldMap.get(key)
    if (descriptor === undefined) continue
    selected = choice
    const current = draft[key]
    const protocolHint = descriptor.protocols === undefined || descriptor.protocols.length === 0
      ? undefined
      : text(ctx, 'Protocols: {protocols}', { protocols: descriptor.protocols.join(', ') })
    if (descriptor.kind === 'boolean' || descriptor.kind === 'enum') {
      const values = descriptor.kind === 'boolean' ? ['true', 'false'] : (descriptor.values ?? [])
      const detail = [descriptor.description, protocolHint].filter(Boolean).join('\n')
      const picked = await ctx.tui.prompt({
        allowCustom: false,
        notify: false,
        localize: ['question', 'actions'],
        title: descriptor.key,
        question: 'Choose compatibility value',
        ...(detail === '' ? {} : { detail }),
        initialValue: descriptor.kind === 'boolean'
          ? (current === true ? 'true' : current === false ? 'false' : '@inherit')
          : (typeof current === 'string' && values.includes(current) ? current : '@inherit'),
        options: [
          ...(descriptor.kind === 'boolean'
            ? [{ label: text(ctx, 'Enabled'), value: 'true' }, { label: text(ctx, 'Disabled'), value: 'false' }]
            : values.map(value => ({ label: value, value }))),
          { label: text(ctx, 'Restore inheritance'), value: '@inherit' },
          { label: text(ctx, 'Cancel'), value: '@cancel' },
        ],
        signal,
      })
      if (picked === null || picked === '@cancel') continue
      if (picked === '@inherit') delete draft[key]
      else draft[key] = descriptor.kind === 'boolean' ? picked === 'true' : picked
      continue
    }
    const hintSuffix = protocolHint === undefined ? '' : ` ${protocolHint}`
    const result = descriptor.kind === 'integer'
      ? await field(ctx, descriptor.key, 'Whole number', current, compatInteger, signal, `Enter a whole number, or leave empty to restore inheritance.${hintSuffix}`)
      : await field(ctx, descriptor.key, 'JSON object', plainObject(current) ? JSON.stringify(current) : current, compatJsonObject, signal, `Enter a JSON object (for example {"key": true}), or leave empty to restore inheritance.${hintSuffix}`)
    if (result === null) continue
    if (result.value === undefined) delete draft[key]
    else draft[key] = result.value
  }
  return null
}
