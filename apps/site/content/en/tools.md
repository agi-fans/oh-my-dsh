---
description: Compare the four Agent presets (Standard, PTC, Minimal, Creator), browse every built-in tool with its exact name and purpose, and control optional tool features.
---

# Tools and presets

Run `/tools` to open a searchable list of every tool directly visible to the current session and read each tool's full description. In non-interactive text mode the same catalog prints as a table. The active toolset is determined by the session's **Agent preset**, mounted built-in plugins, optional features, configured MCP servers, and configured language servers.

## Comparing the four Agent presets

Switch presets on a blank session—or on a resumed session that has no recorded preset yet, before its next turn starts—with `/agent`. Set the default for new sessions under `/settings` → **`General` → `Session controls` → `Default Agent preset`**. Once a turn has run with a recorded preset, the session's preset is locked so its tool history stays consistent. Run `/agent inspect [preset-id]` anytime to inspect the declared and retained composition.

| Preset | Focus | Tools included | Best for |
|---|---|---|---|
| **`Standard`** (default) | Full everyday coding agent | The shared catalog described below: file read/write/search/image tools, one-shot shell, persistent terminals, skills, web search/fetch, Todos, Plan mode, goals, background jobs, schedules, user questions, deliverables, session history, subagents and control, Agent Teams when enabled, worktree tools when the bundled integration is enabled, MCP tools, conditional LSP, and Computer use when enabled | Everyday coding, debugging, and refactors |
| **`PTC`** (`code`) | Programmatic tool orchestration | A PTC root registry whose only directly callable tool is **`run_code`**. The session's other visible tools become a generated TypeScript SDK (`tools.name(args)`) inside `run_code`, which executes in a persistent per-Agent in-memory scoped REPL | Batching many reads, filters, or checks in one program with fewer model round-trips |
| **`Minimal`** | Lean two-tool setup | Exactly two tools: a persistent shell (the `shell` alias resolves to **`bash`** on macOS/Linux and **`pwsh`** on Windows, 300-second per-command timeout) and **`str_replace_editor`** | Tight context budgets or minimal baseline comparisons |
| **`Creator`** (`cordis`) | Plugin authoring | The shared catalog plus the bundled authoring skills (`dsh-doc` and `dsh-upgrade-plugin`), read-only runtime inspection (`cordis_inspect`), and profile management (`plugin_manager`) | Building or debugging omdsh plugins via `/agent creator` without changing the default preset |

### How PTC works

`PTC` mounts `@deepseek-ai/dsh-tool-registry-ptc` in the preset's own scope. The model sees the `run_code` schema and a generated TypeScript SDK declaration for every tool visible in that scope; it calls those declarations as `await tools.name(args)` inside the program. `run_code` takes required `code` and `description` arguments and accepts optional `timeoutMs` and sandbox escalation fields when the runtime supports them. The Node runtime is a persistent scoped REPL: top-level variables, functions, and imported modules survive across `run_code` calls and turns while the live Agent keeps its process, but the memory is never written to disk and is lost on restart, Agent disposal, runtime unload, permission or workspace changes, or a failed reset. Top-level `return` is not supported; use `inspect(...values)` to display selected text and images, and call tools only with `await`. A failed nested call rejects with `ToolCallError`. omdsh pins the PTC runtime's default timeout to 180 seconds (600-second cap) and leaves the registry's defaults of 1,024 nested tool calls per minute of timeout and 10 parallel safe subcalls. The generated SDK and `inspect` results are program-only bindings: only `run_code` is directly model-callable, and `/tools` in a PTC session lists only `run_code`.

### How Minimal differs

`Minimal` mounts its own isolated persistent shell group and restricts inherited tools to `shell` and `str_replace_editor`. Its persona is complete and suppresses ordinary prompt sections and runtime context. The persistent shell keeps cwd, exported variables, functions, and background jobs across calls for one Agent, with a 300-second per-command timeout; `str_replace_editor` provides `view`, `create`, `str_replace`, and `insert` on absolute paths. Session history, schedules, goals, web tools, subagents, worktrees, and MCP tools are hidden by the restriction.

## Complete built-in tool reference

The following tools are mounted by the shipped product composition and shared by `Standard`, `PTC` (as SDK bindings), and `Creator` unless noted; `Minimal` keeps only the two tools above. Exact schemas are shown by `/tools` and by the Harness catalog.

### Files and search

| Tool | Purpose and notes |
|---|---|
| `read` | Read a UTF-8 file as line-numbered content; `offset` is 1-based and `limit` defaults to and caps at 2,000 lines. Relative paths use the session working directory. |
| `write` | Create or fully replace a UTF-8 file. Honors the mounted filesystem observation policy and sandbox. |
| `edit` | Literal replacement in an existing UTF-8 file; requires a unique match unless `replace_all` is true. |
| `apply_patch` | Add, update, delete, or move files with one patch. Preflights the whole patch, then commits sequentially; a later sandbox denial can leave earlier operations applied, with per-operation status reported. |
| `read_image` | Read a PNG, JPEG, WebP, or GIF file as an image; format is detected from content when the path has no extension and large images are downscaled before the next request. Requires the attachment store and a model route that accepts image input. |
| `str_replace_editor` | Standalone editor with `view`, `create`, `str_replace`, and `insert` commands on absolute paths; `view` shows numbered file content or a shallow directory listing, `str_replace` requires one unique literal match, and mutations honor the filesystem observation/sandbox policy. This is the editor retained by Minimal. |
| `glob` | Find files, not directories, by glob pattern, including hidden and ignored files while excluding VCS metadata. Results are modification-time ordered, capped at 100 inline, with the complete list spilled when capped. |
| `grep` | Search file contents with a ripgrep regular expression; results are grouped by file with line numbers, capped at 250 inline, with the complete match list spilled when capped. `include` accepts one positive glob. |

File and search tools obey the current `/permission` mode and sandbox policy; oversized outputs keep a bounded inline preview with retrieval details. See [Permissions and safety](permissions.md).

### Shell, terminals, and background jobs

| Tool | Purpose and notes |
|---|---|
| `bash` (POSIX) / `pwsh` (Windows) | One-shot platform shell. Every call starts a fresh shell, so cwd, variables, and functions do not persist; use `workdir` instead of `cd`. The shipped default timeout is 120 seconds, configured under `/settings` → **`Plugins` → `Tools` → `Shell`**. Long commands can run with `run_in_background: true`, and in omdsh a foreground timeout promotes the command to a background job. A sandbox denial can be retried once with a wider `sandbox_permissions` and `justification`, subject to approval. |
| `terminal_open` | Create a persistent, owner-isolated terminal session from a registered backend type, for REPL or interactive state that must survive across calls. |
| `terminal_send` | Send text to a persistent terminal, optionally submitting Enter, and wait for a prompt, stdin wait, silence, timeout, or exit; `run_in_background: true` returns a job id. |
| `terminal_read` | Read a bounded page of retained terminal output without sending input. |
| `terminal_signal` | Deliver one allowed signal to the terminal's foreground process group. |
| `terminal_close` | Close a persistent terminal and wait for its captured owned process tree to end. |
| `terminal_list` | List persistent terminals owned by the current Agent. |
| `job_output` | Read a background job's output since the previous read, or the result of a finished final-output job; `wait: true` blocks up to the configured timeout. |
| `job_list` | List the Agent's background jobs with ids, kinds, and statuses. |
| `job_kill` | Request cancellation of a running background job. |

Use one-shot shell or `read` for bounded work and persistent terminals only when interactive stdin or cross-call terminal state is needed. Inspecting jobs from `/jobs` does not consume the model's own job output cursor.

### Skills, web, and language servers

| Tool | Purpose and notes |
|---|---|
| `skill` | Load the full instructions for an exact skill name from the session skill catalog. User-invocable Skills are also available as `/<skill-name>`. |
| `web_search` | Search the web and return an optional summary answer plus source URLs. Defaults to the hosted DeepSeek search API (`deepseek-search-api`). |
| `web_fetch` | Fetch an HTTP(S) URL and return decoded text. Defaults to the hosted DeepSeek fetch API (`deepseek-fetch-api`); switch the fetch provider to **`Direct fetch`** (`http`) under `/settings` → **`Plugins` → `Integrations` → `Web search and fetch`** to reach `localhost` or internal URLs. |
| `lsp` | Query a configured language server for `goToDefinition`, `findReferences`, `goToImplementation`, or `hover`; `line` and `character` are one-based UTF-16 positions. Mounted only when `lsp.json` configures at least one enabled server: user `$OMDSH_HOME/lsp.json` and project `<repo>/.dsh/lsp.json` are merged with project entries overriding same-named user entries. Nothing is mounted when no server is configured. See [Language servers](language-servers.md). |

### Planning, goals, schedules, questions, and deliverables

| Tool | Purpose and notes |
|---|---|
| `todo_write` | Replace the session's complete task list; there are no partial updates. Supports one or several `in_progress` items while work runs in parallel. |
| `exit_plan_mode` | Submit the complete Markdown plan, starting with a `#` heading, for user review. Usable only while Plan mode is active; the user can Approve (leaving Plan mode) or Keep planning (feedback returns in the tool result). Enter Plan mode with `/plan`; reopen submitted plans with `/plans`. |
| `get_goal` | Read the current persisted goal with its exact id, revision, phase, rounds, cap, blocker, and continuation activation state. |
| `create_goal` | Create a long-running goal from a direct top-level human request; optionally set `max_goal_rounds`. |
| `update_goal` | Compare-and-set the exact goal revision with `edit`, `pause`, `resume`, `complete`, or `blocked`. Human-authority and three-consecutive-round blocking rules apply; pair with `/goal` and `Alt+G`. |
| `schedule_create` | Create a scheduled task from a `title`, `prompt`, two-line RFC 5545 subset `rrule`, and delivery target (`this_session`, `new_once`, or `new`). Used only at explicit user request. |
| `schedule_list` | List one page of Host scheduled tasks, including tasks from other sessions; active tasks come first by next occurrence. |
| `schedule_view` | Read one scheduled task by id. |
| `schedule_edit` | Update, pause, resume, or delete one scheduled task by id, optionally guarded by `expectedUpdatedAt`. Manage reminders visually with `/schedule`. |
| `ask_user_question` | Ask the user one or more structured questions with stable ids and optional choices. Configured in timed mode with a 120-second default wait: a timeout returns a pending result, the user can still answer it through `/questions`, and `Ctrl+T` or starting an answer pauses the countdown. A skipped question is not permission. |
| `present` | Declare 1 to 8 existing regular files as final deliverables for the user (1–2 recommended, at most 4 per call); the host shows them after the turn ends. |

### Session history

| Tool | Purpose and notes |
|---|---|
| `session_search` | Search titles, prompts, responses, thinking, and tool activity of prior sessions in the same workspace and return one representative match per session. Always excludes the caller session. |
| `session_event_search` | Search events within one authorized session; for the current session it stops before the invoking step. |
| `session_trace` | Read the authorized ancestor chain and descendant tree around one session. |
| `session_event_trace` | Read direct replacements and cited-source relationships for one event. |
| `session_event_read` | Read one complete event as JSON with optional neighboring summaries. |

All five tools are read-only and scope cross-session access to an exact working-directory match. Disable **Session history tools** under `/settings` → **`Plugins` → `Optional features`** to remove all five schemas from every request.

### Delegation and Agent Teams

| Tool | Purpose and notes |
|---|---|
| `subagent` | Delegate to an in-process child with a fresh context; returns a durable id and runs in the background by default, with continuation through `send_message`. |
| `subagent_fork` | Delegate to an in-process child that inherits the parent's completed conversation history and model route. |
| `subagent_isolated` | One-shot delegation in a separate process (`subagent_isolated` requires `dsh` with an `acp` profile on `PATH`); no steering or follow-up. |
| `send_message` | Send a message to another agent by its name from `list_agents`; a working agent receives it at its next step and an idle agent starts a new turn. |
| `wait_agent` | Wait for input at the next step (messages, completion notices, steering); returns immediately when input is pending. |
| `list_agents` | List the Agent's subagent tree with names, descriptions, status, and shared capacity. |
| `interrupt_agent` | Request cancellation of a subagent's current turn. Disabled by default in omdsh; enable it with a profile patch override on `subagent-control` (`interrupt: true`). |
| `team_task_create` | Create an unowned pending task on the shared Agent Teams board, with optional blockers. Active only after `/team on`. |
| `team_task_list` | List shared tasks with readiness, owner, revision, blockers, and write-scope warnings. |
| `team_task_get` | Read the complete latest value of one shared task. |
| `team_task_update` | Compare-and-set a shared task action using the expected revision. |

See [Subagents and Agent Teams](subagents.md) for depth and concurrency limits.

### Worktrees, Computer use, Creator tools, and MCP

| Tool | Purpose and notes |
|---|---|
| `enter_worktree` | Change the session's working directory to a Git worktree, entering an existing named worktree or creating a new branch and worktree from a local commit, branch, or tag; uncommitted files stay in the source checkout. Added by the bundled Worktree integration (bundle package `@deepseek-ai/dsh-experimental-tool-worktree`), enabled by default. |
| `exit_worktree` | Return the session's working directory to the source checkout; the worktree and its branch remain. |
| `cua_run_code` | Run a TypeScript desktop-automation program with the ready `cua` global; available on macOS and Windows after enabling **Computer use**, in presets other than PTC. |
| `cua` | Raw desktop control (inspect apps/windows, accessibility state, screenshots, input), exposed inside `run_code` as a PTC SDK binding under the PTC preset when Computer use is enabled. Enabling Computer use also registers the `computer-use` skill. |
| `cordis_inspect` | Creator only: read-only discovery of Host and Client runtime providers, methods, and schemas; cannot invoke business methods or modify the runtime. |
| `plugin_manager` | Creator only: list and change the current profile's plugins and bundles, install/remove bundles, and manage version exemptions. Requires full host access or explicit approval; dependency scripts require separate approval; changes affect every session using the profile. |

MCP tools appear dynamically as `mcp__<serverName>__<toolName>` for each connected server, and the model receives them as direct tools or PTC SDK bindings according to the preset. When at least one MCP server is configured in scope, three shared resource tools are also available: `list_mcp_resources`, `list_mcp_resource_templates`, and `read_mcp_resource`. Connect servers through `/mcp` or `mcp.json`; see [Skills and MCP](skills-and-mcp.md).

## Turning optional tools and features on or off

Most built-in controls need no file editing and live under `/settings` → **`Plugins`**:

- **Tools:** configure **Shell** (default timeout, output limit), **Tool parallelism**, **File recovery snapshots**, **Keep worktrees when archiving** (shown while Git Worktrees is enabled), **Multiplexer location context**, and—on macOS and Windows only—**Computer use** (off by default; live-mounts `cua` in PTC's `run_code` and `cua_run_code` elsewhere without restarting; guides OS and application permissions; shows a first-use notice and a 30-second approval countdown that `Ctrl+T` or typing can pause; registers the `computer-use` skill). Multiplexer location context is also built into the product bundle rather than a separate `Bundles` entry; its `refreshIntervalMs` (default `0`, inject on every change) is an advanced field or YAML override.
- **Agents:** configure **Subagents** depth and concurrency limits and optional model selection.
- **Integrations:** manage **MCP servers** and **Web search and fetch** providers.
- **Optional features:** toggle **Record file changes**, **Session history tools**, **Repeat-tool reminder**, **Forge PR/MR integration (experimental)** (off by default; `/pr` and `/mr`; requires `gh` or `glab`), and **Timeline task tree (experimental)** (off by default; `Alt+T` or bare `/timeline`; timed reports stay off until enabled). Toggles write a managed block in the Profile patch and apply live when supported.

For installed plugins and less common fields, open `/plugins` → **`Configure plugins`**. It presents grouped **Tools**, **Agents**, **Integrations**, **Other settings**, **Additional fields**, and **Plugin configuration** entries, with advanced labels for unclaimed fields: curated product forms plus generated forms for any active plugin whose `Config` declares live `.volatile()` fields, with inherited/override status and revision-checked writes. Built-in fields not claimed by a curated form appear as advanced entries; third-party plugin schemas appear as advanced plugin configuration entries keyed by their profile row id.

Only fine-grained overrides that no form exposes require editing the Profile patch `$OMDSH_HOME/profiles/omdsh/cordis.patch.yml` (a home patch at `$OMDSH_HOME/cordis.patch.yml` has higher priority). Patch entries target a row id and replace that row's `config` object, so provide the complete configuration you want. For example, keep fetch while disabling search, or enable model-initiated subagent interruption:

```yaml
- id: tool-web
  config:
    search: false
    fetch: true
    searchTimeoutMs: 60000
- id: subagent-control
  config:
    interrupt: true
```

Run `omdsh --dump-config` to inspect the composed tree after editing, and see [Plugins and integrations](plugins.md) for installation, compatibility, and profile management.

## Related

- [Permissions and safety](permissions.md) — how access levels constrain files and shell
- [Subagents and Agent Teams](subagents.md) — delegation and `/team` task boards
- [Skills and MCP](skills-and-mcp.md) — connecting external MCP tools
- [Language servers](language-servers.md) — configuring read-only `lsp` code navigation
- [Plugins and integrations](plugins.md) — built-in integrations and optional features
