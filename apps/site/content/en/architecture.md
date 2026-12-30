---
description: How oh-my-dsh composes published DeepSeek Harness plugins into a terminal coding agent — package boundaries, feature map, configuration layers, local data flow, rendering guarantees, pipe mode, and verification.
---

# Architecture

oh-my-dsh builds on published **DeepSeek Harness (DSH)** packages: sessions, models, tools, commands, permissions, Skills, MCP, LSP, and metering live in Harness plugins, while omdsh owns terminal presentation and human interaction—deliberately avoiding a second agent core.

## 1. Repository and dependency boundaries

- **Runtime dependencies:** Every `@deepseek-ai/*` package is installed at exact published npm versions and consumed strictly through public exports.
- **Product packages:**
- `apps/omdsh` (`@agi-fans/oh-my-dsh`): CLI parsing, boot composition, `omdsh doctor`, `omdsh exec`, `omdsh plugin` installer, and default Profile manifest.
- `packages/tui/omdsh-tui` (`@agi-fans/dsh-tui`): reusable terminal UI suite (service definition, local terminal provider, session runtime, slash commands, Markdown/tool rendering, and interactive views).
- **Read-only references:** `refs/deepseek-harness` and `refs/pi` are research-only and never participate in resolution, builds, tests, or runtime execution.

```text
apps/omdsh/                         @agi-fans/oh-my-dsh
├── src/bin.ts                      CLI entry and argument parsing
├── src/boot.ts                     Boot and compose plugin tree
├── src/doctor.ts                   Read-only diagnostics (`omdsh doctor`)
├── src/exec.ts                     Script mode (`omdsh exec --json`)
├── src/plugin.ts                   `omdsh plugin` manager
├── src/profile.ts                  Profile layers and patch composition
└── config/cordis.yml               Default product composition

packages/tui/omdsh-tui/             @agi-fans/dsh-tui
├── src/definition.ts               Provider-agnostic TUI Service contract
├── src/runtime/                    Local terminal provider, session runtime, runner, settings forms
├── src/commands/                   Slash-command plugins (model/session/team/plugins/mcp/etc.)
├── src/chrome/                     Themes, display width, Markdown, tool cards, status footer
├── src/input/                      Key decoding, editor, clipboard, paste protection, keybindings
├── src/views/                      Transcript viewport, settings panel, diff/file/trajectory/search views
└── src/session/                    Session controller, projections, drafts, queue, recovery helpers
```

## 2. Feature map

| Feature | Entry point | Reference page | Owning package or layer |
|---|---|---|---|
| Settings, preferences, and save locations | `/settings` (alias `/set`), `/model`, `/login` | [Settings](settings.md) | `@agi-fans/dsh-tui` runtime/views; persisted through `@deepseek-ai/dsh-settings` + `config-editor` |
| Keyboard, editor, composer, mouse, and Keybindings | `/settings` → `Keybindings`, `keybindings.json`, `/help` | [Keyboard and mouse](keyboard.md) | `@agi-fans/dsh-tui` `input/` + `runtime/provider-local` |
| Sessions, Session Library, Session Tree, drafts, queue, recovery snapshots, archives | `/resume`, `Esc` twice, `/queue`, `/export`, `/import` | [Sessions and recovery](sessions.md) | `@agi-fans/dsh-tui` session/runtime + DSH persistence, session-data, attachments, checkpoint policy |
| Models, accounts, auxiliary models, provider catalogs, custom providers | `/model`, `/login`/`/logout`, `/settings` → `Models` | [Settings](settings.md), [Features](features.md) | DSH `llm`, `llm-pi-ai`, `deepseek-account`, `credentials`, `auxiliary-model`; TUI model/account settings |
| Permissions, approvals, remembered rules, sandbox escalation | `/permission`, approval cards, `/settings` → `General` | [Permissions and safety](permissions.md) | DSH `permission-presets`/`sandbox`/`approval`/`authorization`; TUI `approval-rules` |
| Tools, presets, shell/terminal, jobs, schedule, goal, plan, side queries, teams, worktrees, Forge | `/tools`, `/agent`, shell tools, `/jobs`, `/schedule`, `/goal`, `/plan`, `/btw`, `/team`, `/worktree`, `/pr` | [Tools and presets](tools.md), [Commands](commands.md), [Subagents](subagents.md) | DSH tool and preset packages; TUI presentation and command plugins |
| Skills, MCP, LSP | Skill roots, `/mcp`, `.dsh/mcp.json`, `$OMDSH_HOME/mcp.json`, `lsp.json` | [Skills and MCP](skills-and-mcp.md), [Language servers](language-servers.md) | DSH `skill-filesystem`/`upstream-skills`/`mcp-*`/`lsp-*`; TUI integrations and MCP settings |
| Plugins, bundles, connectors, profile composition | `/plugins`, `omdsh plugin`, `omdsh --dump-config` | [Plugins and integrations](plugins.md), [Command line](cli.md) | `@agi-fans/oh-my-dsh` `profile/plugin`; DSH `app-boot` and plugin manager |
| Diagnostics, footer, context, trajectory, diff, doctor, logs | Footer, `/context`, `/trajectory`, `/diff`, `/mcp`, `omdsh doctor` | [Status and diagnostics](observability.md), [Performance and limits](performance.md) | DSH `session-stats`/`token-meter`/`session-persistence`; TUI views; `@agi-fans/oh-my-dsh` doctor |
| CLI, scripting, pipe mode, completions | `omdsh`, `omdsh exec --json`, `omdsh doctor`, `omdsh completions` | [Command line](cli.md) | `@agi-fans/oh-my-dsh` CLI/boot/exec; TUI plain line reader |
| Optional features: CUA, Timeline, Forge, toggles | `/settings` → `Plugins` → `Optional features`, `/timeline`, `/pr` | [Settings](settings.md), [Observability](observability.md) | Row-level composition in `cordis.yml` + Profile patch; DSH `cua`, experimental Forge/Timeline plugins |

## 3. Runtime composition and configuration layers

[`apps/omdsh/config/cordis.yml`](https://github.com/agi-fans/oh-my-dsh/blob/main/apps/omdsh/config/cordis.yml) layers capabilities over `$OMDSH_HOME/profiles/omdsh`:

- **Core & models:** Cordis loader, DeepSeek account + API-key routes with local OAuth callback host, multi-provider adapter, credentials, settings, and default model.
- **Sessions & guardrails:** Durable JSONL sessions; SQLite FTS5 **trigram** full-text search index (trigram postings plus CJK bigrams over titles, prompts, responses, thinking, and tool text; disposable cache at `cache/session-search.sqlite`); auto-titling and metering; remembered approval rules (`approval-rules`); turn file recovery snapshots (`file-recovery`); per-turn changed-file tracking (`workspace-changes`); spill, tool-result pruning, image offload, and repeat-tool reminders.
- **Tools & workflows:** Platform shell (`bash` on POSIX, `pwsh` on Windows), persistent interactive terminals (`terminal`), background jobs (`jobs`), scheduled reminders (`schedule`), web search/fetch, Todo, `/goal`, `/plan`, and `/btw` side queries.
- **Presets & multi-agent:** `Standard`, `PTC`, `Minimal`, and `Creator` presets; three subagent transports (`subagent`, `subagent_fork`, `subagent_isolated`); opt-in Agent Teams (`/team`); plus Git Worktrees, Auto review, and multiplexer location context integrations.
- **Extensions:** Filesystem Skills and upstream GitHub entry skills (`dsh-upstream-skills`), live `/mcp` server manager, static `mcp.json`, and read-only `lsp.json` language servers.
- **Terminal layer:** Local TUI provider, tool presentation bridge, human interaction adapter, slash commands, and runner.

### Configuration layers

Configuration is resolved in this order:

1. **Environment snapshot:** launch (process) environment > project `.env` > `$OMDSH_HOME/.env`. `--model` / `--provider` write the process environment before mounting. Only a process-inherited `OMDSH_HOME` selects the trusted `$OMDSH_HOME/.env` layer; setting `OMDSH_HOME` inside a project `.env` affects later Profile/config lookup without promoting that directory into the trusted home `.env` source.
2. **Composition:** product bundle `@agi-fans/oh-my-dsh` → additional Profile bundles (for example Auto review, Worktrees, user-installed bundles) → `$OMDSH_HOME/profiles/omdsh/cordis.patch.yml` → `$OMDSH_HOME/cordis.patch.yml` → `mcp.json` inserts → `lsp.json` inserts.
3. **Plugin rows:** Bundle rows read environment expressions when mounted (for example default provider/model or permission mode), but the Profile patch is layered **after** bundles and can replace those rows with explicit values, overriding env-driven configuration. Every Cordis row can be disabled or reconfigured through this layer; feature toggles write a managed `disabled` block there. Inspect the final composed tree with `omdsh --dump-config` and validate local prerequisites with `omdsh doctor`.

Credentials resolve independently: managed `.credentials.yaml` stored file > launch environment > project `.env` > `$OMDSH_HOME/.env`.

## 4. Ownership, local data flow, and projections

```text
Terminal input / signals
  → Local TUI Provider (raw mode, key decoding, cursor, mouse, atomic writes)
  → Composer / Editor / Keybindings / Clipboard / Draft & Pending-input stores
  → Runner / Command registry (slash commands, prompts, approvals)
  → Session Controller & Session Runtime → Harness services
      (agents, sessions & persistence, tools, permissions, skills, MCP/LSP, jobs,
       token meter, compaction, title, auxiliary models)
  → Durable JSONL event log + Harness projections + local side stores
  → Pure view modules (event views, transcript render, trajectory, diff, readers, settings)
  → Cached layouts + differential terminal renderer → terminal rows / native scrollback
```

- **Local TUI Provider:** Sole owner of raw mode, key decoding, cursor state, mouse reporting, and atomic terminal writes.
- **Session Runtime and Session Controller:** Manage session creation/resume, model/preset selection, tool presentation mapping, live subagent lists, drafts, pending inputs, and the client-visible projection snapshot (routing text/image follow-ups for continuable subagents through `SubagentRuntime.prompt`).
- **Commands & tools:** Slash commands register via `dsh-commands`; tools declare presentation intent via `presentCall` / `presentResult` while the TUI handles padding, wrapping, and fallback rendering.
- **Metering, projections, and fallback:** Token counts, context pressure, usage buckets, duration, titles, and stats come directly from Harness projections—never duplicate UI counters. The session controller treats `sessionStats`, `tokenUsage`, and `contextPressure` as the exact source when all are present; if a required projection is absent, it folds durable events locally as a fallback. Elapsed time always comes from the first and last event timestamps. `/context` shows occupancy from the calibrated projection while its category breakdown is explicitly heuristic and separate.
- **Local side stores:** `$OMDSH_HOME` holds sessions, `storages/`, `cache/session-search.sqlite` (trigram index), `profiles/omdsh/cordis.patch.yml`, `omdsh/keybindings.json`, `omdsh/model-favorites.json`, `omdsh/history.jsonl`, `omdsh/drafts/` (including `pending/`), `omdsh/session-library.json`, `omdsh/file-recovery/`, `omdsh/approval-rules/`, `omdsh/logs/omdsh.log`, and the owner-only plaintext `.credentials.yaml`. See [Sessions and recovery](sessions.md#8-local-data-files) for the complete map.
- **Pure internal modules:** ANSI cell width, Markdown formatting, frame diffing, and view transitions remain plain modules rather than speculative runtime plugins.

## 5. Terminal rendering guarantees

### Main screen and native scrollback

- Layout is computed in **terminal display cells** (handling ANSI escapes, CJK text, emoji, combining marks, and unbroken lines), with the input box and status footer anchored at the bottom.
- **Native scrollback is never erased:** Scrolled-off rows stay immutable snapshots; `/clear`, session switches, `/resume`, and forks append below a labeled divider (`/new` adds one only when the prior live transcript had substantive content).
- Alternate screen is used only for true full-screen overlays on direct terminals; tmux, screen, and ConPTY coalesce resize bursts and preserve host scrollback.

### Incremental diffing and frame sync

- Completed transcript blocks cache their formatted rows, and streaming updates reuse the stable transcript prefix before the trailing live unit (falling back to a full render when grouping, folds, search, width/theme, link definitions, or active state changes); scrolling and streaming repaint only changed visible rows inside a single DEC 2026 synchronized write. Painted sticky prompt labels are cached per block, width, and theme.
- Streaming deltas coalesce within an 8 ms frame window while user keystrokes, tool state transitions, and control events flush immediately. Frozen scrollback rows skip re-sanitization and link scans.

### Focus, mouse, and safe exit

- Overlays and docked panels own focus cleanly; approval prompts always take priority over routine views and restore your prior surface and draft once resolved.
- Mouse reporting (1000/1006) respects `Mouse interaction` (`auto`/`tui`/`native`) and tmux `mouse off`, with full keyboard parity in native mode.
- `Ctrl+C` clears a non-empty draft first (even while busy); the next `Ctrl+C` without a draft interrupts active work. Pressing `Ctrl+C` twice at idle (or `Ctrl+D` when empty) exits with a `--resume` hint. `Esc` gives back one layer at a time; twice in an empty idle composer opens the Session Tree.
- **Pipe mode limits:** When stdin or stdout is not a TTY, omdsh degrades to line-based readline input and plain append-only output. It shares the same command and session semantics but has no raw-mode key handling, mouse reporting, full-screen overlays, autocomplete, external editor, image paste, draft/pending-input persistence, or terminal title/progress protocol output; prompts are answered by text lines. Prefer `omdsh exec --json` for automation.

## 6. Glossary

| Term | Meaning |
|---|---|
| **Session** | A durable conversation log identified by a session ID, resumable across processes. |
| **Turn** | One user request through its assistant work and final answer; contains one or more steps. |
| **Step** | One model request/response cycle inside a turn, carrying tool calls and their results. |
| **Harness projection** | A durable, incrementally maintained view (stats, token usage, context pressure, breakdown) exposed by DSH plugins and read by the TUI. |
| **Local fallback** | Linear folding of durable session events used when a required projection is unavailable (elapsed time always uses event timestamps). |
| **Preset** | An Agent composition profile (`Standard`, `PTC`, `Minimal`, `Creator`) controlling mounted tools and prompt behavior. |
| **Agent / Subagent** | The main agent or a delegated child (in-process spawn/fork or ACP-isolated) with its own session and transcript. |
| **Profile / bundle / patch** | The `$OMDSH_HOME/profiles/omdsh` composition root, installed plugin bundles layered into it, and the `cordis.patch.yml` rows that override them. |
| **Harness home / agents home** | `$OMDSH_HOME` (fallback `$DSH_HOME` or `~/.dsh`) for runtime data; `$DSH_AGENTS_HOME` (fallback `~/.agents`) for shared agent instructions and Skills. |
| **Workspace** | The active working directory (and additional workspace directories) that bounds file/shell access and @ mentions. |
| **Skill / MCP / LSP** | On-demand instruction bundles; Model Context Protocol servers and tools; Language Server Protocol servers. |
| **PTC / `run_code`** | Programmatic tool calling where the model writes JavaScript that invokes registered tools inside `run_code`. |
| **Goal / Plan / side query** | A persisted same-session completion objective (`/goal`); an investigation-first planning workflow with reviewable plans (`/plan`); a temporary side conversation (`/btw`) that does not alter the main thread. |
| **Approval rule** | A remembered exact-match allow/reject decision bound to a session or workspace scope. |
| **File recovery snapshot** | A private per-turn capture of workspace file bytes and metadata used by `Alt+R` restoration. |
| **Session Library / Session Tree** | The `/resume` browsing, pin/archive, and search interface; and the branch/label/preview tree opened by pressing `Esc` twice on an empty idle composer. |
| **Trigram index** | The disposable SQLite FTS5 search index using folded trigram postings plus CJK bigrams for substring and CJK session search. |
| **Pipe mode** | Non-TTY line input and append-only text output; limited compared with the interactive TUI and separate from `exec` NDJSON. |

## 7. Verification

- **Unit & fake-TTY contract tests:** Cell width, ANSI/CJK/emoji layout, Markdown, tool cards, viewport caching, key routing, overloaded-key precedence, lifecycle disposal, settings forms, and plain/exec modes.
- **End-to-end smoke tests:** `pnpm smoke:happy` (mock LLM happy path) and `pnpm smoke` (real PTY interaction).
- **Boundary & doc gates:** `pnpm check:boundaries` guarantees zero references into `refs/`, while `pnpm check:md` and site builds validate bilingual docs. See [`AGENTS.md`](https://github.com/agi-fans/oh-my-dsh/blob/main/AGENTS.md).
