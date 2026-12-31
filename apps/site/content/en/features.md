---
description: A complete guide to every omdsh feature — day-to-day input, sessions, long-running work, permissions, context, extension points, diagnostics, and command-line automation.
---

# Feature overview

omdsh is a terminal coding agent built on DeepSeek Harness. This page explains **what each capability does, why it exists, where to use it, and what boundaries to expect**, then links to the detailed reference pages. Use it when you want to understand the product as a whole; use the linked reference when you need every key, field, or command form.

## Feature map

| Area | What it covers | Detailed reference |
|---|---|---|
| Daily conversation | Streaming replies, thinking and tool cards, work-step folding, model and reasoning selection, prompt history, drafts | [Settings](settings.md), [Keyboard and mouse](keyboard.md), [Commands](commands.md) |
| Input and attachments | `@` references, `/attach`, clipboard images, `!command` / `!!command`, `/btw` side questions | [Give precise context](tutorials/precise-context.md) |
| Sessions and recovery | Durable logs, Session Library, Session Tree branching, file recovery snapshots, queueing and steering, exports | [Sessions and recovery](sessions.md) |
| Long-running work | Todo lists, Plan mode, Goals, background jobs, persistent terminals, scheduled reminders, Timeline | [Commands](commands.md), [Steer long tasks](tutorials/guide-a-turn.md) |
| Permissions and safety | Access levels, sandbox, Auto review, approval cards, remembered rules, additional workspace folders | [Permissions and safety](permissions.md) |
| Subagents and teams | Three delegation modes, subagent roster, Agent Teams shared task board, Git worktrees | [Subagents and Agent Teams](subagents.md) |
| Context and safeguards | Instructions, dynamic context injections, session history tools, loop reminders, compaction and pruning | [Context and safeguards](context.md) |
| Tools and execution | Built-in tools, presets, PTC programmatic calls, Shell vs terminal, web, LSP, MCP, computer use | [Tools and presets](tools.md) |
| Extensions | Skills, MCP servers, LSP servers, plugins, bundles, connectors, optional integrations | [Skills and MCP](skills-and-mcp.md), [Plugins and integrations](plugins.md) |
| Diagnostics and terminal | Status footer, `/context`, `/trajectory`, `/diff`, notifications, themes, math and Mermaid, terminal status | [Status and diagnostics](observability.md), [Settings](settings.md) |
| Automation | CLI flags, `omdsh doctor`, `omdsh exec --json`, plugin CLI, completions, environment variables | [Command line](cli.md) |

## 1. Daily conversation and input

### Conversation rendering and work-step folding

Assistant replies stream into the transcript with Markdown, code blocks, tables, and terminal-friendly typography. Thinking blocks and tool calls appear as compact, foldable rows; completed turns can fold their process while keeping replies and errors visible. Under `/settings` → **General → Session preferences** you can choose **Work steps display**, **When work steps collapse**, **Replies after collapse**, and **Performance & usage** (per-turn token usage). Press `Ctrl+O` to browse turn details, `Alt+O` to expand full tool inputs/results, and `Ctrl+T` to toggle thinking.

### Models, accounts, and reasoning

Run `/login` to sign in with a DeepSeek account, store an API key for a built-in provider, or add a custom API provider. `/model` switches the saved default model; add `--session` or press `Ctrl+D` to change only the current session. Maintain a favorite cycle with `/model favorite` and cycle it with `Ctrl+P` / `Alt+P`, or cycle reasoning effort with `Shift+Tab`. `/settings` → **Models** also manages **Auxiliary models** for background tasks such as session titles, Timeline reports, and Auto review, plus endpoints, protocols, model metadata, and `pi-ai` compatibility overrides.

### References, attachments, and side questions

- **`@` references:** Type `@` to complete workspace paths (including `./` and `~`), prior sessions, and plugins. File paths and `#L` / `:line` locators in replies are clickable previews. File references are guidance for the model, not a security boundary — tools still enforce [permissions](permissions.md).
- **Attachments and images:** Stage files with `/attach <path>`; `/attach` without a path lists this session's attachments and previews images. Paste screenshots from the clipboard or pass images with prompts. Image admission accepts up to 50 MiB per source image (20 images / 200 MiB per message), stores a normalized version under a 2048×2048 total-pixel budget with a 4 MiB target, and lets each model route apply its own request budget; preview decoding accepts PNG, JPEG, WebP, and GIF up to 32 MiB / 40 MP. Use `Alt+M` to preview draft images.
- **Shortcut shell:** Start an empty line with `!command` to run a command in a persistent shell scoped to the current live session; output stays local. Use `!!command` when you want the finished output shared with the model. Both obey the active access level and reset when the live session or permission scope changes.
- **Side questions (`/btw`):** Ask a read-only question against the committed conversation without interrupting or polluting the main thread. `/btw` uses the active model and effort with no tools and an 8,192-token output cap; it runs in an isolated durable side session and supports follow-ups.

## 2. Sessions, memory, and recovery

### Durable sessions and the Session Library

Every conversation is stored as a durable local log. `/resume` opens the library scoped to the current working directory, with full-text search over titles, prompts, replies, thinking, and tool calls (the SQLite trigram index supports CJK and substring queries). The library can pin, rename, archive, restore, and bulk-archive sessions, and `/resume <session-id>` opens a session directly from another directory.

### Session Tree and branching

Press `Esc` twice in an empty input box to open the Session Tree. You can navigate branches, filter nodes, add local labels, create a branch before a turn (restoring that turn's original prompt and attachments), or continue from a branch. Branching changes conversation history only; [file recovery snapshots](sessions.md#3-recovering-turn-files-file-recovery-snapshots) separately restore files.

### Recovery: snapshots versus change history

| Feature | Default | Purpose | Limits and boundaries |
|---|---|---|---|
| **Record file changes** | On | Records per-turn changed files and Git working-tree comparisons, powering the transcript **Changed** summary and `/diff turn` | A review aid, not a restore mechanism; skipping it disables future-turn Git snapshots |
| **File recovery snapshots** | Off | Captures real file contents before and after each turn so you can restore files with `Alt+R` in the Session Tree | Takes effect on the next turn; blocked under Read only; conflicts leave files untouched and create backups; files over 128 MiB, snapshots over 1 GiB, or workspaces over 10,000 entries are skipped |

File recovery data lives under `$OMDSH_HOME/omdsh/file-recovery/` and is never included in exports or pruned automatically.

### Failure recovery, queueing, and drafts

- **`/continue`** resumes a generation after a transient failure (rate limit, server error, timeout, transport error, empty response, or closed stream) without re-sending your prompt. **`/retry`** re-sends your last human prompt with its original attachments. Manual interrupts are not treated as transient failures.
- **Queue or steer while busy:** `Alt+S` injects a steering message before the next model step without aborting running tools; `Alt+Enter` (or `Ctrl+Q` on Windows/WSL) queues a follow-up for the next turn. Change the default busy `Enter` behavior under `/settings` → **Terminal → Input → Send behavior while busy**. `/queue` manages both groups; accepted items can survive a session switch as **Recovered** entries that require confirmation with `/queue resume`.
- **Drafts:** Unsent text, cursor position, collapsed pastes, and attachments are saved per session (including per subagent) and cleared when sent or discarded. Drafts are excluded from archives.
- **Clear, compact, or start over:** `/clear` only clears the visible transcript and adds a divider; it does **not** clear model context or erase native scrollback. `/compact` summarizes earlier context in the same session. `/new` starts a fresh session.

### Portable exports

`/export` writes Markdown or HTML; `/export archive [path]` creates a ZIP containing logical session JSONL, child subagent logs, verified original image/file attachments, and a `manifest.json`. Archives are unredacted, refuse to overwrite existing files, do not include file recovery snapshots or drafts, and are intended for backup/inspection rather than re-import. See [Sessions and recovery](sessions.md#7-portable-archives-export-archive).

## 3. Long-running work and automation

- **Todo lists and Plan mode:** The model maintains a Todo checklist for multi-step work. `/plan` enters Plan mode, where the agent investigates without editing and submits a reviewable plan via `exit_plan_mode`. Approve to leave Plan mode and implement; Keep planning sends revision feedback. Dismissing the review ends the turn but keeps Plan mode active. `/plans` reopens submitted plans. Plan mode is independent from [access permissions](permissions.md).
- **Goals (`/goal`, `Alt+G`):** A goal tracks a multi-turn objective with automatic continuation rounds and pause/resume management. On resume after a restart, an active goal waits in **Goal waiting** until you explicitly authorize continuing. Manage it from the composer, `/goal`, or **General → Current goal**.
- **Background jobs (`/jobs`):** Commands started in the background appear in `/jobs` with live output (up to roughly 256 KiB / 10,000 lines per view), can be inspected without interfering with the agent's own output reads, and require confirmation to stop. The model manages them with `job_list`, `job_output`, and `job_kill`.
- **Persistent terminals:** The `terminal_open` / `terminal_send` / `terminal_read` / `terminal_signal` / `terminal_close` tool family keeps interactive state across steps for REPLs, debuggers, and long-lived shells. One-shot `bash` / `pwsh` remains the default for bounded commands.
- **Scheduled reminders (`/schedule`):** Create reminders with `after`, `every` (minimum 60 seconds), `daily`, `weekly`, `cron`, or `at` timing; edit, pause/resume, delete, run now, and inspect delivery history. Delivery targets include this session, a reused new session, or a fresh session per run. Cold sessions can be resumed in the background to deliver a reminder. Delivery receipts confirm inbox delivery, not model completion.
- **Timeline (optional):** Disabled by default. Enable **Timeline task tree** under `/settings` → **`Features` → `Agents`** to expose the Timeline bar, `Alt+T` / bare `/timeline` task-tree panel, reports, and checkpoint import/export, and configure timed reports, interval, language, and Todo coexistence in the same panel.
- **Notifications and progress:** In-terminal notifications fire when long work finishes while unfocused or when approval is needed; compatible terminals and Herdr receive lifecycle/progress updates through **Terminal title** and **Terminal status**. See [Settings](settings.md#4-terminal).

## 4. Permissions, approvals, and safety

Every session has an explicit **access level** managed by `/permission`: **Read only**, **Workspace write** (default), **Full access**, and session-only **Auto review**. File tools and shell share one sandbox boundary; commands and edits outside the boundary pause for a warning-bordered approval card showing the exact action and reason. Remembered allow/reject rules match all six fields exactly (tool, full arguments, cwd, original workspace, access level, reason), live under `$OMDSH_HOME/omdsh/approval-rules/`, and cannot widen the sandbox or override hard constraints. `/env dirs` adds additional workspace directories that become visible and writable on the next turn under Workspace write.

**Auto review** is an opt-in per-session preset from the bundled Auto review integration: before tool execution, an auxiliary model reviews the call and asks you when it flags risk. It adds latency and tokens, and direct side effects inside PTC `run_code` bypass internal tool review. **Computer use** (macOS/Windows, off by default) has its own per-application and system-input approval policy, first-use notice, and 30-second countdown that `Ctrl+T` can pause.

**Credentials are not encrypted:** stored API keys and credential references live in a local YAML file readable only by your OS user (POSIX `0600`), and the agent runs as the same user. Treat local filesystem access as secret access; environment-provided credentials and `/logout` behavior are described in [Permissions and safety](permissions.md).

## 5. Subagents and teams

The main agent can delegate through **`subagent`** (fresh in-process child), **`subagent_fork`** (forked from committed parent history in-process), or **`subagent_isolated`** (one-shot isolated ACP child process). In-process children are continuable and inspectable; isolated children run separately, cannot be steered or followed up, and have no local transcript. A live roster above the composer shows child names and status; press `↓` from an empty composer and `Enter` to inspect in-process children, `Esc` to return. External children print status/activity rather than a transcript. Follow-ups accept text and images only; approvals from multiple children queue sequentially.

**Agent Teams** is opt-in per session with `/team on` (or enabled by default for new sessions under **Features → Agents → Agent team**): it exposes `team_task_*` tools to the root agent and continuable subagents, backed by a CAS task board (up to 256 tasks) with `writeScopes` overlap warnings. Overlap warnings are advisory, not locks; agents share one checkout unless you isolate work with Git worktrees. Configuration for depth, concurrency (default 8), default subagent model, and allowed models lives under **Features → Agents → Subagents**.

**Git Worktrees** let a session work in an isolated checkout via `/worktree` and the `enter_worktree` / `exit_worktree` tools; archiving retains worktrees by default (`Retain worktree on archive`). **Forge PR/MR** is optional and off by default; open **Forge PR/MR** under `/settings` → **`Features` → `Integrations`** to enable `/pr` and configure custom GitHub/GitLab hosts through `gh` or `glab`.

## 6. Tools, context, and model behavior

Built-in tools cover files and search, sandboxed shell, persistent terminals, web search/fetch, planning and todos, goals, reminders, jobs, skills, subagents, teams, deliverables (`present`), user questions, session history, worktrees, and optional computer use. `/tools` searches the exact tool catalog visible to the current agent. Four presets shape it: **Standard** (full daily coding set), **PTC** (`run_code` with a generated tools SDK), **Minimal** (persistent Shell + `str_replace_editor`), and **Creator** (plugin authoring tools and skills). See [Tools and presets](tools.md) for the full catalog.

Beyond tool calls, omdsh injects bounded context and safeguards: repository instructions (`AGENTS.md` / `CLAUDE.md`, up to 64 KiB), working-directory context, clock readings, multiplexer location context for tmux/Herdr/Zellij, `@` references, session history tools, and the advisory repeat-tool reminder. Oversized tool outputs spill to files, context overflow prunes old tool results and offloads old images, and `/compact` summarizes history. See [Context and safeguards](context.md) for the complete model-visible picture.

## 7. Extensions and integrations

- **Skills:** Reusable instructions in `SKILL.md` files under project `.dsh/skills/` and user `$OMDSH_HOME/skills/`, plus `.agents/skills` and bundled skills. Type `/<skill-name>` to invoke manually; the model can load matching skills automatically unless `disable-model-invocation: true`; set `user-invocable: false` to hide the slash command. Files refresh without restarting.
- **MCP servers:** Manage servers live in `/mcp` (stdio or streamable HTTP, probe, restart, enable/disable, remove, OAuth authorization/sign-out) or commit static `.dsh/mcp.json` / `$OMDSH_HOME/mcp.json`. Connected tools appear as `mcp__<server>__<tool>`; resources are available through `mcp-resources` tools. Eight states cover `connected`, `connecting`, `waiting-credentials`, `waiting-authorization`, `reconnecting`, `disabled`, `closed`, and `failed`.
- **LSP:** Configure local language servers in `lsp.json` to expose the read-only `lsp` tool with `goToDefinition`, `findReferences`, `goToImplementation`, and `hover`.
- **Plugins and integrations:** `/plugins` is the full plugin control plane for **Bundles** (with component lists, per-component switches, and raw plugin settings), **Connectors**, **Plugin entries**, **Configure plugins**, **Install bundle**, and Creator. **Settings → Features** organizes curated capability switches and options under **Tools**, **Agents**, and **Integrations**, with a bottom **Manage plugins** entry into `/plugins`. See [Plugins and integrations](plugins.md).

## 8. Diagnostics and terminal experience

- **Live status footer:** Two lines by default — model/effort/session and workspace/Git identity, then context occupancy, cache hit rate, speed, and other metrics prioritized by terminal width. `minimal` shows context and cache; `standard` adds speed/latency; `verbose` adds full labels and a third line for duration and turns/steps. Customize items live under **Terminal → Status line**.
- **`/context`, `/trajectory`, and `/diff`:** `/context` shows occupancy, estimated prompt composition, and session stats with Details, Copy session ID, and Compact actions. `/trajectory` inspects turns, steps, tool calls, and subagents with decoding, slowest-first sort, error/warning/retry filtering, and search. `/diff` reviews Git scopes and saved turn diffs with hunk navigation, search, and quote-into-prompt.
- **Terminal presentation:** Theme (dark/light/system), color, motion, math rendering, Mermaid diagrams, thinking visibility, terminal title/status, external editor, custom keybindings, mouse mode, paste protection, copy-on-select, update checks, and release notes are all configured under `/settings` → **Terminal**.
- **Diagnostics and recovery:** `omdsh doctor` performs read-only environment checks; `/plugins` and `/mcp` surface load and connection diagnostics; plugin logs live under `$OMDSH_HOME/omdsh/logs/omdsh.log`. See [Troubleshooting](troubleshooting.md).

## 9. Command line and automation

Run `omdsh` for the TUI, pass a positional prompt to submit immediately, use `--resume <id>`, or inspect the composed tree with `--dump-config`. `omdsh doctor [--json]` checks local setup without booting plugins or sending requests. `omdsh exec --json` runs one prompt non-interactively with an NDJSON event stream for scripting and CI; it exits with code 3 instead of fabricating answers when human input is required. `omdsh plugin add|update|remove|list` wraps profile plugin management, and `omdsh completions bash|zsh|fish` prints shell completions. Without a TTY, plain `omdsh` falls back to a line-oriented output mode. See [Command line](cli.md).

## 10. Settings and data

`/settings` has four top tabs — **General**, **Models**, **Features**, and **Terminal** — with live search, inline editing, staged multi-field forms, reset-to-inherited (`Ctrl+R`), and conflict-safe draft merging. Settings persist in `$OMDSH_HOME/profiles/omdsh/cordis.patch.yml`; keybindings, favorites, session library metadata, drafts, prompt history, recovery snapshots, approval rules, and logs live in separate files under `$OMDSH_HOME`. Configuration layers and the full storage map are covered in [Settings](settings.md#where-settings-are-saved), [Sessions and recovery](sessions.md#8-local-data-files), and [Architecture](architecture.md).

## Related

- [Commands](commands.md) — every slash command and subcommand form
- [Keyboard and mouse](keyboard.md) — shortcuts, panels, and custom keybindings
- [Sessions and recovery](sessions.md) — logs, branches, snapshots, queues, and archives
- [Context and safeguards](context.md) — what the model sees and how oversized context is protected
- [Tools and presets](tools.md) — complete tool catalog and preset differences
- [Settings](settings.md) — every user-facing setting
