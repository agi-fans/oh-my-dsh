---
description: Understand what omdsh sends to the model — instructions, dynamic context, session history tools, loop reminders, attachments — and how spill, pruning, image offload, and compaction protect the context window.
---

# Context and safeguards

Every model request in omdsh is assembled from several layers: a preset persona and instructions, tool schemas, fixed guidance, the conversation history, and a few bounded dynamic injections. Understanding those layers explains why the agent knows where it is running, why large outputs do not always flood the request, and which switches trade context tokens for capability. For the surrounding UI, see [Status and diagnostics](observability.md) and [Settings](settings.md).

## What the model sees

| Layer | Source | What it contributes | Main control |
|---|---|---|---|
| Persona and instructions | Agent preset, repository instructions, working directory | Role, behavior rules, `AGENTS.md` / `CLAUDE.md` guidance, workspace and Git context | Preset via `/agent`; instruction files in the repository |
| Tool schemas | Built-in tools, enabled features, Skills, LSP, MCP | Names, descriptions, and JSON input schemas for every visible tool | Preset, optional features, `/mcp`, `lsp.json`, Skills |
| Fixed guidance | Tool plugins, session history tools, file references, progress updates | Short usage rules such as how to search history or reference files | Plugin rows; **Session history tools** toggle |
| Conversation | User messages, assistant replies, thinking, tool inputs and results, attachments | The actual task and its evidence | `/new`, `/compact`, `/clear`, context controls |
| Dynamic context | Time, multiplexer location, working directory, goal state, reminders | Small, append-only readings injected at specific moments | Plugin settings and automatic change detection |

The status footer `Ctx` reading and `/context` page show occupancy against the active model's context window. The same page also contains an **Estimated composition** breakdown (system prompt, tool schemas, conversation messages). That breakdown is an estimate; occupied tokens and cache metrics come from the runtime's metering projection, with a local fallback when a projection is unavailable.

## 1. Presets, persona, and tool schemas

The four presets choose a persona prefix and a tool registry. **Standard** exposes the full everyday coding toolset; **PTC** exposes `run_code` with a generated TypeScript SDK over the same tool registry; **Minimal** exposes only the persistent platform shell and `str_replace_editor` with a short persona and no runtime-context block; **Creator** adds plugin-authoring skills, `cordis_inspect`, and `plugin_manager`. Each visible tool schema is sent on every request, so enabling many MCP servers or optional tools grows the fixed part of the prompt. `/tools` searches the exact current catalog; see [Tools and presets](tools.md).

## 2. Repository instructions and working directory

omdsh injects repository guidance from instruction files such as `AGENTS.md` and `CLAUDE.md` into the system context, bounded by a 64 KiB instruction budget. Guidance is treated as operational instructions for the workspace, not as an extension of your access permissions.

The active working directory and its workspace context are included so the model resolves relative paths and Git operations consistently. `/env dirs` manages additional workspace directories; added directories become visible and writable on the next turn under **Workspace write**. Changing directories with `cd` does not widen the session's workspace boundary, and instructions remain subject to the active [permission level](permissions.md).

## 3. Dynamic context injections

### Time context

Standard, PTC, and Creator presets carry a clock reading in the model context. The context refreshes at least every ten minutes so the agent can reason about relative dates and scheduled work; the TUI process time zone is the fallback display zone. Minimal omits this context to stay lean.

### Terminal pane context

When omdsh runs inside a real **tmux**, **Herdr**, or **Zellij** pane on POSIX, the built-in **Terminal pane context** injects the current location on the first step of a turn. It is enabled by default and stays completely unmounted outside those environments, so it has zero overhead in a plain terminal.

- **tmux:** verifies that the process tty matches the tmux pane tty, then reports session, window, pane, active flags, and window layout.
- **Herdr:** supports both the current `herdr-core` / `herdr-app` protocol (using `HC_TERMINAL_ID`, `hc get`, and `herdr-app ls/status` to report space, tab, pane, focus, size, and cwd) and the legacy `HERDR_ENV` / `HERDR_PANE_ID` layout CLI. The current protocol requires the queried terminal address to match the resolved terminal; the legacy protocol requires `HERDR_PANE_ID` to exist in the returned layout.
- **Zellij:** queries `zellij action list-panes --json`, requires the calling `ZELLIJ_PANE_ID` to exist in the returned pane list, and reports session/tab/pane geometry, focus, floating, and fullscreen state.

The reading is injected only when the stable location changed since the last injection. `refreshIntervalMs` (default `0`) can impose a minimum interval between injections; it remains available in `/plugins` → `Configure plugins` (`tmux-context`) or YAML. Only metadata about your own pane and its siblings is read — never pane text or screen contents — and a failed query never interrupts the turn. Queries are bounded by a short timeout and malformed or option-like environment values are ignored. Only tmux compares the process tty with the pane tty; the other providers rely on matching the environment's pane or terminal identifier against the provider's live listing, so an inherited variable can still describe a live parent pane after nesting another terminal. If several multiplexer variables are inherited, providers are tried in order: tmux, current Herdr, legacy Herdr, then Zellij. Configure it under `/settings` → **Features → Tools → Terminal pane context**.

## 4. References, history, and deliverables

- **`@` references:** `@` completion inserts workspace file paths, prior-session references, and plugins. The file-reference provider adds a stable instruction explaining how to resolve paths; selecting a candidate inserts a path rather than silently attaching content. Clicking `#L` / `:line` locators previews the file.
- **`@session` and session history tools:** When **Session history tools** is enabled (default on), the model receives five read-only tools: `session_search`, `session_event_search`, `session_trace`, `session_event_trace`, and `session_event_read`. Cross-session access is conservative: the target session's `cwd` must exactly equal the caller's; sessions without a `cwd` can inspect only themselves; unauthorized lineage boundaries appear as markers without hidden IDs. Search always excludes the caller session, uses the shared trigram full-text index (titles, prompts, responses, thinking, tool calls; CJK and substring aware), and stops before the invoking step when searching the current session. Turning the toggle off removes all five tool schemas plus their fixed guidance from every request; your own `/resume` and session library search are unaffected.
- **Deliverables:** The `present` tool lets the model declare finished workspace files so the TUI shows a deliverable card with clickable paths. The files are not copied or preserved by `present`; the card lists their source paths. Deliverable file references guide clickable previews and `#L` locators.

## 5. Repeated tool reminder

**Repeated tool reminder** is an advisory loop guard, enabled by default. After an agent makes the same tool call with canonically identical arguments, it receives a gentle reminder at the 3rd consecutive repeat and detailed reminders at the 5th and 8th. Only exact matches count; a different tracked call resets the chain. Bookkeeping calls (`todo_write`, `team_task_update`, `update_goal`) are excluded so they neither count nor hide a loop. Successful `wait_agent`, `job_output`, and `ask_user_question` calls reset the chain because waiting for a subagent, job, or answer changes state. A new user message also resets the chain. Reminders are appended as synthetic context after the repeated tool result and never block or rewrite the call. Turning the toggle off removes those advisory messages; it does not change tool execution.

## 6. Attachments and images

Images can arrive by clipboard paste or as attachments alongside a prompt; `/attach <path>` stages files. Local image admission accepts up to 50 MiB per source image, 20 images and 200 MiB of source bytes per message, and normalizes the stored image under a 2048×2048 total-pixel budget with a 4 MiB target. Each model route then applies its own request image budget (for example, pi-ai defaults to a 20 MiB aggregate budget and offloads the oldest images when exceeded). The local preview decoder accepts PNG, JPEG, WebP, and GIF up to 32 MiB / 40 MP and scales large images to fit within 2048 px per side. If the active model route does not support images, image content cannot be interpreted by that model; check the model's declared input modalities under **Models → Endpoints and model lists**.

## 7. Protecting the context window

Several independent mechanisms keep long sessions from overflowing:

| Mechanism | When it runs | What it does | What remains |
|---|---|---|---|
| **Spill policy** | A tool result exceeds `maxInlineTokens: 50000` | Writes the oversized result to a private spill file and gives the model a bounded preview plus the path | The full output stays available in the spill file; the session log carries the replacement |
| **Tool-result pruner** | Context-overflow recovery or a summary request does not fit its model | Shortens oversized results to a 4096-character head, 1024-character tail, and 8192-character threshold | Full originals remain in the session log |
| **Image offload** | An image-capable route rejects a request for exceeding its image budget | Replaces the oldest images with placeholders on the request surface and retries | Full image history remains in the session log |
| **Basic compaction** | Manual `/compact` or automatic summary | Summarizes earlier conversation into a compact summary | The same session continues with the summary above newer turns; `Ctrl+O` can open the saved summary |
| **Manual reset** | `/new` or `/clear` | `/new` starts a new empty session; `/clear` only clears the visible transcript and adds a divider | `/clear` does not reduce model context or erase native scrollback; use `/new` or `/compact` instead |

`/context` shows occupancy warnings above 75% and 90% and offers Details, Copy session ID, and Compact. Use `/trajectory` when you need the exact event ledger, or `/tools` to see which tool schemas are consuming space. Disabling optional features such as **Session history tools** reduces fixed schema overhead; disabling **Repeated tool reminder** removes only its occasional advisory messages.

## 8. Privacy and local boundaries

All session logs, indexes, drafts, recovery snapshots, approval rules, and credentials stay locally under `$OMDSH_HOME` (default `~/.dsh`). Cross-session history tools require exact working-directory equality and are read-only. Multiplexer context never reads pane text. Archives are unredacted and exclude drafts and file recovery snapshots. Saved credentials are owner-only plaintext YAML, not encrypted; any process running as your OS user can read them. See [Sessions and recovery](sessions.md#8-local-data-files) and [Permissions and safety](permissions.md) for the full storage and security model.

## Related

- [Feature overview](features.md) — how these capabilities fit together
- [Tools and presets](tools.md) — complete tool catalog and preset exposure
- [Sessions and recovery](sessions.md) — logs, history search, snapshots, and exports
- [Status and diagnostics](observability.md) — `/context`, `/trajectory`, and the status footer
- [Settings](settings.md) — toggles, refresh intervals, and model settings
