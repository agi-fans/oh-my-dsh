---
description: Diagnose context pressure, slow turns, tool failures, code changes, MCP servers, credentials, extensions, and file recovery with omdsh status views and doctor.
---

# Status and diagnostics

Every metric in omdsh—context occupancy, cache hit rate, latency, changed files, and tool traces—comes from the runtime’s durable logs and Harness projections rather than ad-hoc UI counters. Some views show exact provider-anchored projections, some fold the durable event log locally when a projection is absent, and category breakdowns are explicitly heuristic estimates.

## Pick the right view for the question

| What you want to know | Tool to use |
|---|---|
| Is context nearly full, and what is taking space? | Glance at `Ctx` in the footer, or run **`/context`** |
| Why was that turn slow, or which tool failed? | Run **`/trajectory`**, press **`s`** (slowest first) or **`e`** (Problems filter: errors, warnings, interrupted turns/calls, and retries) |
| Which exact lines did the agent just edit? | Click the turn’s **`Changed`** summary, or run **`/diff`** / **`/diff turn`** |
| Are my MCP servers connected and succeeding? | Run **`/mcp`** for live status, tool counts, and the last 10 calls |
| Did startup, configuration, or credentials fail locally? | Run **`omdsh doctor`** and inspect plugin logs or credential diagnostics |
| Which tools and plugins are mounted? | Run **`/tools`**, **`/plugins`**, **`/mcp`**, or `omdsh --dump-config` |
| Why was an action not auto-approved? | Open **`/permission` → Approval rules** and check the approval card’s reason/scope |
| Can I restore files from an earlier turn? | Open the Session Tree (**`Esc`** twice), select a Turn, press **`Alt+R`**; **`Alt+H`** shows saved reports |

## What each view can and cannot prove

| Question | View or entry | What it can prove | What it cannot prove |
|---|---|---|---|
| How full is the context? | Footer `Ctx`, `/context` occupancy | Provider-anchored projected occupancy and remaining budget, last provider sample, cumulative usage buckets | Exact token cost of each individual message or attachment |
| What makes up the context? | `/context` → Estimated composition | Heuristic size estimates for system prompt, tool schemas, and conversation messages | Exact attribution; the categories are deliberately separate estimates and do not sum to the projected occupancy; attachments are shown as unavailable |
| Which step was slow or failed? | `/trajectory` | Recorded durations, statuses, decoded inputs/results, raw events, retry/warning/error records, slow-call ordering | Wall-clock overlap, provider-side queueing, or failures that never produced a record; `Σ` sums recorded durations, not elapsed time |
| What files changed in a turn? | `Changed` summary, `/diff`, `/diff turn` | Recorded workspace changes, Git scopes, diff hunks, and explicit Git actions | Files changed outside the workspace or after tracking, or content overwritten before recovery snapshots captured it |
| Is an MCP server healthy? | `/mcp` | Live connection state, tool count, recent 10 calls, probe stage diagnostics | Remote service correctness beyond the probe, or future availability |
| Why did my configuration fail? | `omdsh doctor`, `--dump-config`, plugin logs | Local file/schema/permission checks, executable lookup, composed rows, plugin console output | Model authentication or provider reachability, MCP/LSP connectivity, or dynamic runtime behavior |
| Why was this action blocked or approved? | Approval card, `/permission` → Approval rules | Requested reason, chosen scope, and remembered exact-match rules | Whether a denied command would have succeeded, or sandbox enforcement outside the recorded request |
| Can these files be restored? | Session Tree `Alt+R`, `Alt+H` reports | Snapshot availability, per-file before/after, conflicts skipped, restore report and backups | Restoring files excluded by limits, files changed externally after the snapshot, or completion when a worker was interrupted without acknowledgement |
| Which tools are available? | `/tools`, `/plugins`, `/mcp` | Registered tool names/descriptions, plugin rows, and MCP server tool listings | Whether a model will choose a tool or whether a remote provider honors it |

---

## 1. Live status footer

Anchored right below the input box with **fixed left/right semantics** so numbers never jump sides:

- **Line 1:** Identity on the left (model, reasoning effort, optional session title) and workspace on the right (path and Git branch/dirty count). `minimal` hides effort and session; `verbose` adds session.
- **Line 2 (session metrics):** Occupancy and duration on the left (`Context`, `Cache`), throughput and work on the right (`TTFT`/`tok/s`, and `tokens` in `verbose`). Groups follow density: `minimal` shows only `context` + `cache`; `standard` adds `speed`; `verbose` adds `tokens` and long labels/detailed context.
- **Line 3 (normally `verbose` only; an explicit override can add its groups to another density):** Cumulative `LLM`/`Tools` duration on the left and total `turns/steps` on the right. It appears only when at least one third-line group is visible and the **entire second telemetry row fits**; narrow width drops the third line rather than showing an out-of-priority fragment.
- **Display conditions:** `context` requires a positive context window; `cache` requires input tokens above zero; `tokens` requires cumulative input or output tokens above zero and a density (or override) that includes it; `speed` requires completed steps plus a TTFT or decode timing sample. Tokens stay on line 2, never line 3.
- **Narrow-screen degradation:** Drops lowest-priority complete groups in strict order (turns/steps → duration → latency/tokens/cache) so the visible set is a prefix and items never swap sides.
- **Projection or fallback:** Numbers come from Harness projections (`sessionStats`, `tokenUsage`, `contextPressure`). If a required projection is missing, the session controller folds durable events locally; elapsed time always comes from the first and last event timestamps.
- Customize in `/settings` → **`Terminal` → `Status line`** (use **`Customize items…`** for the 11 per-item toggles and **`Restore layout`**)—changes apply **live on the real footer beneath the panel with the focused item underlined**.

## 2. `/context`: occupancy, usage, and estimates

Running `/context` opens a compact live overview:

- Occupancy shows **used / context-window tokens with percentage**, a single-line progress bar, and the **remaining budget**, followed by session statistics (turns/steps, cumulative input/output, active preset and access level).
- Occupancy uses the calibrated `contextPressure` projection (`projectedTokens` over `contextWindow`); warning color starts at **75%** and error color at **90%**.
- The **Cumulative provider usage** detail separates non-cache input, cache read, cache write, and output from the local projection’s `tokenUsage`.
- An **Estimated composition** section shows heuristic estimates for **System prompt**, **Tool schemas** (watch this when many MCP servers are enabled), and **Conversation messages**; attachments are listed as unavailable. The UI explicitly notes these categories use a separate token count and do not sum to the provider-anchored occupancy projection.
- Actions at the bottom open full **`Details`**, **`Copy session ID`**, or trigger **`Compact`** immediately. In Details, the `Occupancy` table separates next-request projected tokens from the last provider sample and remaining budget.

## 3. `/trajectory`: execution traces and latency

When a turn runs dozens of tool calls or spawns subagents, `/trajectory` gives you an event-level ledger:

- Shows turns, steps, tool calls, and named subagents with status, duration, and token counts (context entries and nested subcalls start folded; press `Space` to expand). Status values include running, ok, warning, error, and retry; model retries appear from `llm/retry` records.
- Press `Enter` on any entry to inspect **`Overview`**, decoded **`Input`**, **`Result`**, raw event **`Raw`**, and **`Schema`** (`←`/`→` switches tabs).
- **Three highest-leverage shortcuts:**
- **`s`:** Sort calls slowest-first to pinpoint bottlenecks.
- **`e`:** Toggle the **Problems** filter, which keeps errors, warnings, interrupted turns/calls, and retry records—not only hard errors. Press again to return to all records.
- **`/`:** Search across every record (including folded ones); `y` copies the active section; `f` zooms details; `t`/`c` fold turns/calls.
- Bars marked `Σ` show summed recorded durations (not wall-clock time); parent calls already include `PTC` child calls without double counting.

## 4. `/diff` and turn change summaries

- Turns that modify files display a clickable **`Changed`** summary in the transcript—click the header for the full turn diff or any file row to jump straight to it (hideable via `/settings` → `General` → `File change summary` while keeping `/diff turn` available).
- Run `/diff` for current Git changes (or `branch`/`unstaged`/`staged` scopes) or `/diff turn [number]` for a saved turn snapshot.
- Wide terminals (≥100 columns) split file navigation and diff side by side, with `V` (diff/current file), `C` (scope), `[`/`]` (hunks), `/` (find), `G` (line jump), explicit Git actions (`S`/`U`/`X`, `Shift+S`/`Shift+U`), and **`Alt+Y` / `Q` to quote selected lines directly back into your input box**.

## 5. `/mcp` and native terminal status

- **`/mcp`:** Shows live states for runtime and static servers—**8 states total**: `connected`, `connecting`, `waiting-credentials`, `waiting-authorization`, `reconnecting` (with attempt/maxAttempts and last error), `disabled`, `closed` (including cleanup error), and `failed`. It also shows exposed tool counts and the last 10 MCP calls for the session.
- **Live actions:** Add `stdio` or Streamable HTTP servers, `Probe connection`, `Restart server`, enable/disable, authorize OAuth in the browser, sign out, remove, or restore inherited definitions. Static `.dsh/mcp.json` and `$OMDSH_HOME/mcp.json` entries stay active alongside runtime servers.
- **Native terminal and Herdr integration:** In compatible terminals (such as Herdr or terminals supporting OSC 9;4 progress), tabs and sidebars automatically reflect whether omdsh is working, blocked waiting for approval/input, done, or errored, and sync the working directory for new splits. Configure under `/settings` → **`Terminal` → `Terminal title` / `Terminal status`**.

## 6. Other diagnostic entry points

- **`omdsh doctor` (and `omdsh doctor --json`):** Read-only local health check; never boots plugins, connects MCP/LSP servers, or sends model requests. Each check reports `ok`, `failed` (with remedy), `not-configured`, or `not-checked`. It covers launch environment layers, Node version, workspace readability, platform shell lookup, Profile manifest, compatibility records, bundle patches, profile/home patches, MCP/LSP config, composition coverage, DeepSeek image-limit findings, plugin entry files and DSH peer compatibility, MCP/LSP executable lookup (connection remains `not-checked`), credential file syntax and POSIX owner-only permissions, `DEEPSEEK_API_KEY` presence, terminal attachment, terminal capabilities (unchecked), and inline image protocol. Exit `1` when any check fails, `2` for invalid arguments. See [Command line](cli.md).
- **Plugin logs:** During interactive TTY runs, plugin `console` output is redirected to **`$OMDSH_HOME/omdsh/logs/omdsh.log`** (owner-only file, append mode, no rotation) so it cannot corrupt the TUI; inspect or delete it to reset. It is console text, not the structured session ledger.
- **Approvals and remembered rules:** The approval card shows the requesting tool/action, reason, and access context. Remembered allow/reject rules live under `$OMDSH_HOME/omdsh/approval-rules/` (up to 500 rules; actions/reasons over 64 KiB cannot be remembered; an unreadable rule file fails closed). Inspect, preview, or revoke rules under **`/permission` → `Approval rules`**; revocations affect future calls only.
- **File recovery diagnostics:** Open the Session Tree, select a Turn, and press **`Alt+R`** to see restorable files, conflicts preserved, per-file before/after, and confirmation; **`Alt+H`** reopens saved reports. Snapshots live under `$OMDSH_HOME/omdsh/file-recovery/` and are never pruned automatically; files over 128 MiB, snapshots over 1 GiB, workspaces over 10,000 entries, or oversized manifests are skipped. Reports mark unconfirmed completion when an interrupted worker never acknowledged.
- **Tools, plugins, workspace, and config:** `/tools` searches every visible tool and shows its complete description; `/plugins` manages bundles, connectors, installed plugins, and built-in integration settings; `/mcp` covers MCP servers/tools/calls; `/env` reports workspace directories; `omdsh --dump-config` prints the composed plugin and config tree.

## Related

- [Manage long sessions and recover files](tutorials/long-session.md) — when to run `/compact`
- [Commands](commands.md) — full `/context`, `/trajectory`, `/diff`, `/mcp`, and `/permission` controls
- [Settings](settings.md) — customizing the status footer, notifications, and save locations
- [Command line](cli.md) — `omdsh doctor`, JSON schema, exit codes, and environment variables
