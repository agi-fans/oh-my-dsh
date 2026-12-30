---
description: For plugin authors — published extension points, current tool output and presenter examples, command registration, Config-derived settings, credentials, personas, and terminal ownership.
---

# Plugin internals

omdsh plugins extend the running Cordis plugin tree through published DeepSeek Harness (DSH) services and the published TUI service. For installation and compatibility rules see [Plugins and integrations](plugins.md); for a step-by-step build walkthrough see [Write and publish a plugin](tutorials/write-a-plugin.md).

## 1. Available extension points

| Capability | Service / interface | Terminal behavior |
|---|---|---|
| Slash commands | `commands` (`@deepseek-ai/dsh-commands`) | Lowercase name enters `/` completion, `/help`, and the extensions group automatically; the handler returns `success` or `error` text without creating a model message. |
| Model tools | `tools` (`@deepseek-ai/dsh-tools`) with `defineTool`, required `output` schema/render, and optional `presentCall`/`presentResult` | Rendered as card-tagged `ToolCallView`/`ToolResultView` cards with padding, wrapping, and a generic fallback; PTC exposes the tool as a typed SDK binding automatically. |
| Models & auth | `llm`, `authorization` | Appears in `/model` and `/login` flows automatically. |
| Settings & credentials | Plugin `Config` (Schemastery, live `.volatile()` fields), `credentials` | Volatile Config fields project into generated forms under `/plugins → Configure plugins`; secret values live in the credentials store, not Config. |
| User prompts & notices | `tui` (`prompt`, `notice`, `commandOutput`, `copyText`, optional `interactive`/`prefs`) | Local terminal owns focus, cancellation, keyboard/mouse input, and composer return; prompt supports cards, trees, plan review, document/progress readers, secrets, and countdown waits. |
| Session behavior | `agent` / `session` services and durable events | Scoped to your plugin's Cordis lifecycle; persisted events must follow published session schemas. |
| Personas & Skills | Agent preset rows, `@deepseek-ai/dsh-persona`, Skill registry | Chosen via `/agent` (before a recorded turn locks the session) or `/<skill-name>`; the model loads skills with the `skill` tool. |

Declare required services in `inject` and register resources inside `ctx.effect(...)` (or `ctx.on(...)`) in `apply(ctx)` so unloading disposes them cleanly. The published TUI entry points are listed in the [TUI manifest](https://github.com/agi-fans/oh-my-dsh/blob/main/packages/tui/omdsh-tui/package.json).

## 2. Common plugin patterns

### Register a slash command

`ctx.commands.register()` returns a disposer; yield it from `ctx.effect` to tie registration to the plugin fiber. Command names are lowercase without a leading `/`, and `invocation.rawInput` is the verbatim text after the command name.

```js
export const name = 'greet-plugin'
export const inject = ['commands']

export function apply(ctx) {
  ctx.effect(function* () {
    yield ctx.commands.register({
      name: 'greet',
      description: 'Print a greeting from this plugin',
      input: { hint: '[name]' },
      handler(invocation) {
        const who = invocation.rawInput.trim() || 'omdsh'
        return { kind: 'success', text: `Hello, ${who}.` }
      },
    })
  }, 'greet-plugin')
}
```

A handler receives `{ commandId, agent, rawInput, attachments, signal }` and returns `{ kind: 'success', text?, sourceEventSeq? }` or `{ kind: 'error', text }`. A thrown or aborted handler settles as an error and logs `command/done`; honor `invocation.signal` for external work. Set `recordInput: false` only when an authoritative domain event already carries the payload. Declare `input.attachments: true` to accept composer images/files and read them from `invocation.attachments`.

### Register a tool with canonical output and card presenters

Use `defineTool` from `@deepseek-ai/dsh-tools`. The tool must declare a canonical `output` with a JSON schema and pure `render` function; `execute` returns only the validated canonical value. Optional `presentCall` and `presentResult` return card-tagged `ToolCallView` and `ToolResultView` values for the terminal, never hand-built borders or ANSI codes:

```js
import { defineTool, ToolArgsError } from '@deepseek-ai/dsh-tools'

export const name = 'metrics-tool'
export const inject = ['tools']

export function apply(ctx) {
  ctx.effect(function* () {
    yield ctx.tools.register(defineTool({
      name: 'query_metrics',
      description: 'Read the p95 latency for a service over a short window.',
      parameters: {
        service: { type: 'string', required: true, description: 'Service name.' },
      },
      output: {
        schema: {
          type: 'object',
          additionalProperties: false,
          properties: {
            service: { type: 'string', required: true },
            p95: { type: 'number', required: true },
          },
        },
        render: (_args, value) => [{ type: 'text', text: `${value.service}: p95 ${value.p95} ms` }],
        presentationMeta: (_args, value) => ({ p95: value.p95 }),
      },
      async execute(args, exec) {
        if (args.service.trim() === '') throw new ToolArgsError(['service must not be empty'])
        exec.signal.throwIfAborted()
        return { service: args.service.trim(), p95: 42 }
      },
      presentCall: (args) => ({ card: 'generic', title: `Metrics · ${args.service}`, kind: 'read' }),
      presentResult: (args, result) => ({
        card: 'generic',
        title: `Metrics · ${args.service}`,
        content: result.isError
          ? result.content
          : [{ type: 'text', text: `p95 ${typeof result.meta?.p95 === 'number' ? result.meta.p95 : 'unknown'} ms` }],
      }),
    }))
  }, 'metrics-tool')
}
```

Card rules:

- `presentCall(args)` returns a `ToolCallView`: `{ card: 'generic', title, kind?, rawInput?, content?, locations? }`, `{ card: 'terminal', title, description?, cwd? }`, or `{ card: 'diff', title, diffs, locations? }`.
- `presentResult(args, result)` receives `{ content, isError, meta? }` and returns a `ToolResultView`: `generic`, `terminal`, `diff`, `read`, `search`, or `web`. `output.presentationMeta(args, value)` projects replayable card data into `result.meta`; a mutation tool usually returns a `diff` result so the completed view does not revert to raw text. Omitting either presenter falls back to the generic card, and `defineTool` soft-validates arguments so malformed historical calls fall back instead of throwing.
- Presenters must be pure functions of the arguments and result: no I/O, session reads, clock, or randomness, because they run during live streaming and session replay. Model-facing prose belongs in `output.render`; UI-only formatting belongs in the card presenters and metadata.
- Return canonical JSON from `execute`; never return content blocks or make PTC callers parse prose. In PTC mode every visible tool automatically becomes a generated `tools.name(args)` binding with the exact declared argument and return types; failed calls reject with `ToolCallError`.

### Prompt the user safely through `ctx.tui.prompt`

Never touch `process.stdin`, raw terminal bytes, or TTY modes directly. Use `ctx.tui.prompt` and forward a cancellation signal so the terminal can restore focus and the composer cleanly:

```js
const choice = await ctx.tui.prompt({
  title: 'Deploy target',
  question: 'Choose an environment',
  options: [
    { label: 'Staging', value: 'staging' },
    { label: 'Production', value: 'prod' },
  ],
  allowCustom: false,
  signal: invocation.signal,
})
if (choice === null) return { kind: 'error', text: 'Deployment cancelled.' }
return { kind: 'success', text: `Selected ${choice}.` }
```

Use `exec.signal` inside a tool and `invocation.signal` inside a command. `prompt()` returns the selected value, custom input, or `null` on dismissal/abort. It supports `presentation: 'card' | 'tree' | 'plan-review' | 'document' | 'progress'`, `options`, `detail`, `multiSelect`, `secret`, `initialValue`, `allowCustom`, `filterable`, and `signal`. For non-interactive output use `ctx.tui.notice(text, options)`, `ctx.tui.commandOutput(command, text)`, or `ctx.tui.copyText(text, label)`.

### Declare live settings through `Config` (not `ctx.settings.register`)

A plugin's form fields come from its exported Cordis `Config` schema. There is no `ctx.settings.register` API: `ctx.settings` is the service that projects volatile fields of active profile entries into forms and performs revision-checked mutations. Declare the fields you want editable live with `.volatile()`, then read each with `.get()` at the start of an operation:

```js
import z from '@deepseek-ai/schemastery'

export const name = 'metrics-tool'
export const inject = ['tools']

export const Config = z.object({
  endpoint: z.string().default('http://127.0.0.1:9090/metrics').description('Metrics endpoint URL.').volatile(),
  timeoutMs: z.number().min(100).default(5000).description('Request timeout in milliseconds.').volatile(),
})

export function apply(ctx, config) {
  ctx.on('loader/volatile-update', () => {
    ctx.logger.info('Metrics endpoint: %s', config.endpoint.get())
  })
  // Read config.endpoint.get() and config.timeoutMs.get() when starting an operation.
}
```

Cordis validates the row's `config` against `Config` at activation. Forms are identified by the plugin's profile entry id (for the `greet` row, namespace `greet`), show inherited/override status, and persist edits through the Config Editor into the active profile's `cordis.patch.yml`, or into `$OMDSH_HOME/cordis.patch.yml` when that home patch overrides the entry. Editing a `.volatile()` field updates in place and the plugin stays mounted; editing an ordinary (non-volatile) field restarts the plugin and rebuilds its state. Omitting `Config` or marking no field volatile means no generated form; ordinary fields are edited in YAML. Do not rewrite the user's profile patch by hand; a plugin that must save its own configuration after `apply` uses `ctx.fiber.entry` and `ctx.get('configEditor').edit(entry, current => ...)`, and reports a missing editor or rejection instead of claiming success.

### Store secrets through `credentials`

Store secrets through `ctx.credentials`, never in `Config` values or hand-written key files. Keys are referenced by environment-shaped names; per-plugin records are addressed by `<scope>/<id>`:

```js
import { credentialKey, credentialRef } from '@deepseek-ai/dsh-credentials'

const ref = credentialRef('METRICS_API_TOKEN')
await ctx.credentials.set(ref, 'token-value')
const info = await ctx.credentials.describe(ref) // configured/writable/source, never the value

const key = credentialKey('metrics-tool', 'service-a')
await ctx.credentials.modifyRecord(key, () => ({
  kind: 'grant',
  payload: { access: 'token-value' },
}))
```

`set`, `unset`, `resolve`, and `describe` manage references; `readRecord`, `describeRecord`, `listRecords`, `modifyRecord`, and `deleteRecord` manage records. Configuration carries references (for example `apiKeyEnv: DEEPSEEK_API_KEY`) and requests resolve the current value per operation, so rotation needs no restart.

**Security model:** the local provider stores credentials in `$OMDSH_HOME/.credentials.yaml` (or its configured path) as an owner-only **plaintext YAML** document—versioned `refs`/record `records`, not encrypted. On POSIX it refuses to load a file that any other user can read (use `chmod 600`); Windows has no mode check. Tool processes run as your OS user, so they can read the file if they know its path; the product does not give the path to the agent and does not load values into the environment, but file permissions cannot isolate secrets from the same user's agent. A stored file value outranks the launch environment, project `.env`, and home `.env`; an empty value cannot be stored.

### Respect Response language in a `complete: true` persona

omdsh injects the user's **Response language** preference through a system-prompt section. Because a custom persona with `complete: true` suppresses ordinary sections, include `{{omdsh_agent_behavior}}` in its `prefix` so the preference continues to apply:

```yaml
- id: persona
  name: '@deepseek-ai/dsh-persona'
  config:
    complete: true
    prefix: |
      You are a focused review assistant.
      {{omdsh_agent_behavior}}
```

`@deepseek-ai/dsh-persona` takes `prefix` (required string), `suffix` (default empty), `complete` (default false), and `includeRuntimeContext` (default true; set false to suppress the runtime-context section). There is no `template` field. See [Agent behavior design](https://github.com/agi-fans/oh-my-dsh/blob/main/docs/design/agent-behavior.md) for snapshot timing details.

## 3. Lifecycle, cancellation, and error handling

- **Register with effects:** register tools, commands, event listeners, timers, and services through `ctx.effect(function* () { yield disposer }, 'label')`, `ctx.effect(() => cleanup)`, or `ctx.on(...)`. Disposal waits for teardown; do not leave work that writes after disposal.
- **Tools:** `defineTool` validates model arguments before `execute`. Throw a `HarnessError` subclass such as `ToolArgsError` for expected failures so the structured code is preserved; return canonical values for successful domain outcomes. Honor `exec.signal` in async work and let the abort reason or a dependency's `AbortError` propagate; clean up in `finally`. Invalid output or renderer failures become tool errors rather than crashing the loop.
- **Commands:** honor `invocation.signal`; return `{ kind: 'error', text }` for expected failures or throw, which settles and logs a `command/done` error. A cancelled handler may keep its own side effects only if it ignores the signal, so check it before and after awaits.
- **Prompts:** always pass `signal`, handle `null` as cancellation, and never retain the terminal or drive raw input.
- **Notices and errors:** use `ctx.tui.notice` for user-facing failures the command returns; do not print to stdout/stderr in a way that corrupts the terminal viewport.

## 4. Manifest, exports, and `engines.dsh`

A bundle package declares its runtime entry, files, patch layer, DSH compatibility, and peers:

```json
{
  "name": "metrics-tool",
  "version": "1.0.0",
  "type": "module",
  "exports": {
    ".": "./index.js",
    "./package.json": "./package.json"
  },
  "files": ["index.js", "cordis.patch.yml", "README.md"],
  "dsh": {
    "bundle": {
      "patch": "./cordis.patch.yml"
    }
  },
  "engines": {
    "dsh": "^0.4.0-rc.2"
  },
  "peerDependencies": {
    "@deepseek-ai/cordis": "~4.3.0",
    "@deepseek-ai/dsh-tools": "0.4.0-rc.2",
    "@deepseek-ai/schemastery": "3.21.0"
  }
}
```

- `exports` must expose files that actually exist; declare only peer packages your code imports (add `@deepseek-ai/dsh-credentials` when you use the credentials service shown above). Add `"@agi-fans/dsh-tui"` to `peerDependencies` at the matching shipped version if you use the TUI service. Never use `workspace:` dependencies or put `@deepseek-ai/*` runtime packages in `dependencies` (the omdsh CLI rejects nested core copies).
- `engines.dsh` is an optional SemVer range. When present it alone decides DSH compatibility and DSH peers are ignored; when absent, every `@deepseek-ai/dsh` and `@deepseek-ai/dsh-*` peer range must accept the running version. Prereleases participate in matching; an empty, invalid, or `workspace:` range rejects every version, and a non-string value is malformed. A package with neither declaration imposes no constraint.
- `dsh.bundle.patch` may name one patch file or an ordered list of files. Without it, the package installs as a plain library and mounts no layer.
- Optional display metadata lives in exported locale JSON (`./locale/en.json` with `meta.title` and `meta.description`, plus other locales) and an icon (`./icon` or manifest `icon`, up to 256 KiB); expose `./package.json` for manifest fallback. Include the files in `files`. A localized `meta.detail` Markdown document may replace the README fallback on the bundle detail page.

## 5. Testing, installation, and TUI boundaries

Test plugins with a real Cordis `Context` and the published services: mount `@deepseek-ai/dsh-commands` or the tool registry, load your plugin with `ctx.plugin(plugin, config)`, assert discovery and handlers, then dispose the fiber and assert cleanup. Tools can use `@deepseek-ai/dsh-tool-testkit` for definition and execution fixtures. A runnable command-plugin test is included in [Write and publish a plugin](tutorials/write-a-plugin.md). Install with `/agent creator`, `/plugins → Install bundle`, or `omdsh plugin add`; inspect `application`, `restartReason`, `pendingBuilds`, and the full log path, and run `omdsh doctor` for read-only compatibility and configuration checks.

Terminal ownership and host boundaries:

- **Single terminal owner:** the local TUI provider exclusively owns raw mode, key decoding, cursor placement, viewport layout, and mouse tracking. Approvals, questions, and plan reviews take priority over routine browsing and restore the prior view on completion.
- **Available TUI surface:** `ctx.tui.prompt` (card/tree/plan-review/document/progress, options, custom input, secrets, multi-select, countdown waits for timed approvals, cancellation), `notice`, `commandOutput`, `copyText`, `interactive`, and `prefs()`; optional capabilities such as `openContext`, `insertText`, `stageFileAttachment`, `reviewFiles`, `shellCommand`, and `asideQuestion` exist on the service. Product-owned controls such as `setTools`, `setCommands`, and `featureStates` are not a third-party customization registry.
- **No speculative UI registries:** custom widget factories, theme registries, and custom footer segments have no public APIs until a genuine second independent owner justifies the seam. There is no custom TUI page or browser slot to register from an omdsh plugin.
- **No public Web or HTTP host assumption:** the host serves no Web UI, browser app, or general HTTP API. Its only HTTP listener is the loopback-only OAuth callback host (`@deepseek-ai/dsh-host-webserver` on `127.0.0.1` with an OS-assigned port) that registers only `/oauth/callback` during a DeepSeek account sign-in attempt. Do not assume a public HTTP endpoint, Typert remote, or browser page.
- **Durable events and safety:** persisted events must obey published session schemas (unknown events are skipped only when explicitly marked ignorable); permission decisions always pass through Harness approval and auditing, never bypass the sandbox or approval channel.
- **Reload semantics:** CLI package installs require a restart. Live `/plugins` actions report `applied`, `overridden`, `cancelled`, or `restart-required` with a `restartReason`, and existing sessions keep their mounted Agent preset revision.

## Related

- [Plugins and integrations](plugins.md) — installation and compatibility contract
- [Write and publish a plugin](tutorials/write-a-plugin.md) — step-by-step build and publish guide
- [Architecture](architecture.md) — package boundaries and data flow
