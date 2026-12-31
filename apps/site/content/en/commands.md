---
description: Complete omdsh slash-command reference — sessions and context, models and settings, turn and team control, /diff and file/image readers, clipboard/export, and Skills.
---

# Commands

Type `/` in the input box to search commands by name, alias, description, or localized task keywords. Commands that operate on existing items—such as `/model` and `/resume`—also complete their arguments. `[brackets]` mark optional arguments, `|` marks alternatives, and commands with interactive pickers work without arguments.

> Common document-reader keys (`/help full`, `/changelog`, `/context` details, and `[Read]` on long command output): wheel or `↑`/`↓`/`PgUp`/`PgDn` to scroll, `/` to find, `Ctrl+N`/`Ctrl+P` to cycle matches, `S` for sections, `Y` to copy the page or a field, `Esc` to go back.

## Sessions

| Command | Action |
|---|---|
| `/new` | Start a fresh, empty session and model context (use `/agent` before sending the first message to change presets). |
| `/resume [session-id\|query]` | Open the current directory’s Session Library (`Alt+A` archive/restore, `Alt+X` archive workspace after confirmation, `Alt+P` pin, `Alt+R` rename); pass a query for full-text search, or an ID to resume directly. |
| `/continue` | Continue an eligible transiently failed generation without re-sending your prompt (`Alt+R` when empty). |
| `/retry` | Re-send your last user prompt with its original text, images, and files as a new turn. |
| `/clear` | Clear the visible transcript below a labeled divider without clearing model context, active queues, Todos, or native scrollback. |
| `/compact` | Summarize earlier conversation history in the same session (takes no arguments; queued inputs continue; `Ctrl+O` opens the saved summary). |

## Models, accounts, and configuration

| Command | Action |
|---|---|
| `/login` | Sign in with a DeepSeek account, save an API key, activate a built-in provider, or add a custom API provider. |
| `/logout` | Sign out of the shared DeepSeek account or remove locally stored API keys (environment variables stay untouched). |
| `/settings` (alias `/set`) | Open the bottom-docked settings panel directly above the live status footer. |
| `/permission` | Switch session access (`Read only` / `Workspace write` / `Full access` / `Auto review`) or manage remembered approval rules. |
| `/agent` | Pick an Agent preset on a blank session or a resumed session with no recorded preset yet (`Standard`, `PTC`, `Minimal`, `Creator`); `/agent inspect [preset-id]` inspects composition; `/agent creator` launches Creator without changing your default preset. |
| `/env [dirs ...\|status]` | Manage Workspace v3 multi-directory folders (`/env dirs [list\|add <path>\|remove <path>]`) and inspect the session's workspace directories. |
| `/worktree [status\|create [branch [from]]\|enter <name>\|exit\|restore\|cancel]` | Inspect, create (with base-branch picker), enter, leave, restore missing, or cancel pending Git worktree checkouts for the current session. |

### `/model` forms

| Form | Effect |
|---|---|
| `/model` | Open the searchable model picker across all providers: `Enter` updates the saved default, `Ctrl+D` applies to this session only; `Alt+F` toggles favorite, `Alt+A` switches all/favorites, `Alt+R` refreshes. |
| `/model <query>` | Resolve `provider/model` or fuzzy match; switches immediately on an exact hit or opens a filtered picker. |
| `/model --session [query]` | Switch for this session only without changing the saved default. |
| `/model favorite` / `/model unfavorite` | Add or remove the active model from your quick-cycle favorites (`Ctrl+P` / `Alt+P`). |
| `/model favorites` | Open the favorite-models picker. |
| `/model next` / `/model previous` | Cycle to the next or previous favorite model. |
| `/model reasoning` | Cycle reasoning effort for the active model. |

## Turn control, long tasks, and teams

| Command | Action |
|---|---|
| `/plan [off\|<message>]` | Enter Plan mode (optionally sending an initial prompt with attachments); `off` exits. |
| `/plans [latest\|<number>]` | Reopen plans submitted in this session (`exit_plan_mode`) in the full scrollable Markdown reader, including after approval, revision, or dismissal. |
| `/btw <question>` | Ask a read-only side question against committed conversation context without polluting the main thread. |
| `/queue [resume]` | Inspect, edit, reorder, promote to steer, or delete pending messages (`Alt+Q`); `/queue resume` wakes messages parked after an interrupt (also `Alt+Enter` inside the queue). |
| `/goal [<objective>\|edit <objective>\|pause\|resume\|clear]` | Set or manage a multi-turn session goal (`Alt+G` opens the panel). |
| `/team [on\|off\|status]` | Toggle Agent Teams (`on`/`off`), open the interactive shared task board (`/team`), or print a Markdown summary (`/team status`). |
| `/jobs [<id>\|kill <id>]` | Browse background jobs, tail output live, or confirm stopping a job. |
| `/schedule` | Manage scheduled reminders for this session: create new reminders, edit titles, instructions, or timing rules (`after`, `every`, `daily`, `weekly`, `cron`, `at`), pause/resume, run now, delete, and inspect delivery history. |
| `/timeline [@checkpoint.timeline.json [--continue] [--copy]]` | Open the optional Timeline task tree (`Alt+T`), browse read-only reports, import/export checkpoints; arguments are passed to the Harness checkpoint importer. |
| `/questions` | Answer questions left waiting after a countdown (including after `/resume`). |

### Key workflow details

- **Display vs. context (`/clear`, `/new`, `/compact`):** `/clear` only replaces the visible transcript below a labeled divider; model context, queues, Todos, and native scrollback stay intact. `/new` starts a different session with an empty context, while `/compact` compresses earlier history inside the current session and takes no arguments.
- **Plan mode (`/plan` and `/plans`):** The agent investigates and submits a plan in a scrollable review view. Choose **`Approve`** to exit Plan mode and implement, or **`Keep planning`** to send revision feedback (`Ctrl+X` opens your external editor). Use `/plans` (or `/plans latest`) at any time later in the session to reopen submitted plans in the Markdown reader. Execution permissions remain controlled by `/permission`.
- **Side queries (`/btw`):** Runs in an isolated read-only context using the active model and effort (no tools, 8,192-token output cap) and streams above the input box. Dismissing with `Esc` folds it into a `/btw <question>` row without adding it to future main-thread context; expand later with `Ctrl+O` or copy with `/copy`.
- **Long goals (`/goal`):** Press `Alt+G` for the control panel. After restarting and resuming a session with an active goal, the bar waits in **`Goal waiting`** until you explicitly authorize continuing.
- **Agent Teams (`/team`):** `/team on` exposes `team_task_*` tools to the root agent and continuable subagents. The interactive board shows status (`pending (ready)`, `pending (blocked)`, `in progress`, `completed`), owner, and write-scope overlap warnings; press `Enter` on any task for full details. `writeScopes` are advisory warnings only, not locks, and a tree holds up to 256 tasks. Running `/team` inside a subagent resolves to the root agent. See [Subagents and Agent Teams](subagents.md).
- **Background jobs (`/jobs`):** Streams up to the latest ~256 KiB / 10,000 lines (scroll up to pause, `End` to follow) **without affecting the agent’s own output reading**. Stopping requires confirmation.
- **Scheduled reminders (`/schedule`):** Create new reminders directly from `/schedule`, edit timing rules (`after`, `every`, `daily`, `weekly`, `cron`, `at`), trigger one-click `Run now` (without altering the schedule), and browse paginated delivery history (20 receipts per page; receipts confirm inbox delivery, not model completion). The agent can also manage reminders through `schedule_*` tools.
- **Failed generations (`/continue`):** Eligible only when the latest model request failed with `RATE_LIMIT`, `SERVER`, `TIMEOUT`, `TRANSPORT`, `EMPTY_RESPONSE`, or `STREAM_CLOSED`. Manual interrupts, normal completion, auth/config errors, and tool errors do not qualify; use `/retry` for a fresh attempt. Both need an idle main session without pending queue items or open approval prompts.

## Diagnostics, extensions, and tools

| Command | Action |
|---|---|
| `/context` | Open the live occupancy summary with used/window tokens and percentage, a single-line progress bar, remaining budget, session stats, and estimated breakdown, with `Details`, `Copy session ID`, and `Compact` actions. |
| `/diff [branch\|uncommitted\|unstaged\|staged\|path\|turn [number]]` | Open the interactive diff viewer for `uncommitted` (default), `branch`, `unstaged`, or `staged` Git scopes, one file, or a saved turn snapshot (`/diff turn`); switch scopes (`C`) and run explicit per-file or batch Git actions (`S` stage, `U` unstage, `X` restore/delete with confirmation, `Shift+S` stage all, `Shift+U` unstage all). |
| `/trajectory` | Inspect turns, steps, and tool calls with duration, status, decoded input/result, and raw events; supports slowest-first (`s`), errors-only (`e`), and full search (`/`). |
| `/mcp` | Manage live MCP servers (add, enable/disable, `Probe`, `Restart`, remove, and OAuth authorize/re-authorize/cancel/sign out), inspect static `mcp.json` registration, available tools and resources, and the last 10 calls with recorded outcomes. |
| `/plugins` | Install/update/remove plugins, manage `Bundles` and `Connectors`, configure built-in integrations (Worktree, Auto review) and installed plugins, or launch `/agent creator`. |
| `/pr [url\|discover]` | With Forge integration enabled, inspect and act on change requests bound to this session: track a URL, auto-detect and discover the current Git branch (`/pr discover`), review My reviews, view diffs in the shared reader, browse checks and review threads, reply to or resolve/unresolve threads, quote feedback into the composer, and run confirmed Forge actions (merge, auto-merge, update branch, rerun failed checks, ready/draft/close/reopen). GitHub reads `gh auth login` credentials and ignores `GH_TOKEN`/`GITHUB_TOKEN`. |
| `/tools` | Search every tool visible to the agent and read its full description. |

## `/diff`, file attachments, and image viewer

| Command | Action |
|---|---|
| `/attach [path]` | Stage a file attachment in your draft without sending; run without a path to list stored session attachments and preview images. |

Start a line with `!command` in an empty input box to run a persistent shell command locally (`!!command` shares output with the model). See [Keyboard and mouse](keyboard.md#shortcut-shell-command-and-command).

### Diff and source reader controls

- **Layout:** Side-by-side file list and viewer at ≥100 columns, single-pane on narrower terminals (`Tab` switches panes, `Enter` opens, `A` actions menu, `?` help).
- **Views & movement:** `V` toggles diff vs. current file; `[` / `]` jumps hunks; `/` or `Ctrl+F` searches (`Ctrl+N`/`Ctrl+P` matches); `G` jumps to a line; `W` toggles wrap and `Alt+←`/`Alt+→` pans horizontally; `M` toggles Markdown source/rendered view.
- **Large files:** Loads the first 128 KiB and doubles with `L` (`Load more`) up to 4 MiB. Press `O` to open in your system app or `E` for your configured external editor.
- **Quote straight into your prompt:** Select lines and press **`Alt+Y`** or **`Q`** to append a Markdown quote into the input box (with no selection, `Q` inserts `@path:line`).

### Image preview and attachment notes

- Press **`Alt+M`** to preview draft images (or the latest session image), or open stored images from `/attach` (supports PNG, JPEG, WebP, GIF).
- Inline graphics render automatically in Kitty, Ghostty, WezTerm, Warp, iTerm2, and compatible terminals; in tmux/screen/Zellij use **`Open`** for your system viewer, or override detection with `OMDSH_IMAGE_PROTOCOL=kitty|iterm2|none`.
- Preview decoding supports up to 32 MiB / 40 MP (scaled to 2048 px per side). Image attachments are admitted up to 50 MiB per image (20 images / 200 MiB per message) and normalized under a 2048×2048 total-pixel budget with a 4 MiB target; each model route applies its own request image budget (for example, pi-ai defaults to a 20 MiB aggregate budget).

## Clipboard, export, Skills, and app

| Command | Action |
|---|---|
| `/copy` | Pick what to copy: recent assistant replies, individual fenced code blocks, recent shell output, or completed `/btw` answers (`Alt+C` copies active text selections first). |
| `/export [markdown\|html\|archive] [path]` | Export as Markdown, HTML, or a ZIP archive with child subagents and original attachments (refuses to overwrite existing files). |
| `/changelog [full]` | Browse release notes by version (`S` for categories); `full` shows the complete packaged history. |
| `/<skill-name>` | Run an installed project or user Skill that is user-invocable (accepts images and files); built-in commands take precedence on name collisions, and `user-invocable: false` hides a Skill from slash invocation. See [Skills and MCP](skills-and-mcp.md). |
| `/help [full]` (aliases `/h`, `/?`) | Search and insert commands; `Alt+K` or `full` opens active keyboard shortcuts. |
| `/quit` (aliases `/q`, `/exit`) | Exit omdsh. |

## Related

- [Keyboard and mouse](keyboard.md) — editing, navigation, and `keybindings.json`
- [Settings](settings.md) — every option under `/settings`
- [Permissions and safety](permissions.md) — access levels and approval rules
- [Command line](cli.md) — CLI flags, `omdsh doctor`, and `omdsh exec`
