---
description: Complete reference for built-in subagents, /team Agent Teams shared task boards, OAR external subagents, and depth/concurrency limits.
---

# Subagents and Agent Teams

For a guided walkthrough with real examples, see [Subagents and Agent Teams tutorial](tutorials/multi-agent.md). This page documents the complete behavior and configuration reference.

## 1. Built-in subagent modes

The main agent delegates work through three channels depending on isolation and context needs:

| Tool | Execution mode | Context | Typical use |
|---|---|---|---|
| **`subagent`** | In-process, fresh context | Starts clean | Parallel module audits, independent tests, focused research |
| **`subagent_fork`** | In-process, forked from parent | Inherits committed parent history and model route | Deepening an investigation already underway in the main thread |
| **`subagent_isolated`** | Isolated child process | Separate process/profile (requires `dsh` with an `acp` profile on `PATH`) | Heavyweight self-contained work needing process isolation |

### Inspecting, following up, and steering

- **Subagent list:** Whenever a session has child subagents (including earlier unloaded children after `/resume`), a live list appears above the input box showing name, status, and elapsed time.
- **Enter & return:** Press **`↓`** from an empty input box (or click a row) and press `Enter` to open a subagent’s transcript; press `Esc` to return to the parent.
- **Follow-ups and steering:** For continuable subagents, send follow-ups directly in the subagent’s input box or press `Alt+S` to steer mid-run.
- **Attachment rule:** Subagent follow-ups accept **text and images only**; file attachments are rejected with an error.
- **Approvals:** Subagent approval prompts clearly name the requesting child and queue sequentially; switching the main session cancels pending approvals from the previous session and its local children.

## 2. Agent Teams (`/team` shared task board)

When multiple continuable subagents edit different parts of the same codebase concurrently, use `/team` to coordinate ownership and prevent collisions:

- **Toggle:** `/team on` exposes `team_task_*` tools across the current session tree (root agent + continuable subagents); `/team off` hides the tools on future steps while keeping recorded tasks.
- **Inspect:**
- `/team` opens the interactive board with filtering, refresh, toggle, and task details (`Enter` shows full description, `blockedBy` dependencies, and write-scope overlap warnings).
- `/team status` prints a Markdown board summary (also works non-interactively).
- Running `/team` while viewing a subagent automatically resolves to the root agent’s board.
- **Concurrency & safety:** Backed by Compare-and-Set updates (up to **256** tasks per session tree). Tasks declare **`writeScopes`** so overlapping file/directory scopes surface explicit warnings before agents collide.

## 3. External subagents: OAR (seven runtimes)

omdsh delegates external one-shot tasks through OAR (`@deepseek-ai/dsh-experimental-subagent-oar` and `@deepseek-ai/dsh-experimental-tool-subagent-oar`), replacing the former bundled Codex and Claude Code platform runtimes with locally installed CLIs and the bundled Pi SDK:

- **Where to configure:** `/settings` → **`Plugins` → `Agents` → `External agents (OAR)`** opens one hub that owns every OAR switch and lists only active runtimes (`Codex`, `Claude Code`, and additional agents once enabled). Open an active row to configure that runtime. OAR has no duplicate rows under **Optional features**.
- **Default exposure:** `Codex` and `Claude Code` are enabled by default. **Enable additional agents** adds `Antigravity`, `Grok`, `Kimi Code`, `OpenCode`, and `Pi` after a permission-boundary confirmation because OAR runs those CLI runtimes in YOLO / auto-approve mode, and Pi runs in-process with the workspace auto-trusted and no DSH sandbox. **Disable additional agents** removes just those five; **Disable external agents** unloads `subagent_oar` and all OAR runtimes.
- **Readiness and installation:** the hub and each active runtime page show installation and sign-in status before delegation. A missing CLI runtime offers **Install runtime**, which displays OAR's vendor install plan and runs it after confirmation, plus **Recheck** after a manual install or sign-in. Antigravity is bridged automatically from the installed `agy` CLI (see below); sign-in and updates remain with each native CLI.
- **Runtime requirements:** `codex`, `claude`, `grok`, `kimi`, and `opencode` must be installed on `PATH` (or named by their `OAR_*_BIN` override), signed in, and configured natively. `antigravity` uses a generated per-user launcher that runs the installed Antigravity CLI (`agy acp --process-per-session`) when needed; an existing `agy_acp_server.par` (or `agy_acp_server.exe` on Windows) on `PATH` or an explicit `OAR_ANTIGRAVITY_BIN` takes precedence. `pi` runs through the bundled Pi SDK with no separate executable. Enabled but missing executables are reported in the OAR hub and by `omdsh doctor`. Only Codex and Claude Code have upstream native e2e coverage; the other runtimes require real-environment verification.
- **One tool, runtime selection:** the global `subagent_oar` tool accepts `runtime: "codex" | "claude" | "antigravity" | "grok" | "kimi" | "opencode" | "pi"`. When an additional runtime’s optional feature is off, its provider is not active and calls fail at invocation time. Native login, model defaults, tool settings, and native history remain with the selected runtime.
- **Permissions:** native flags live in each provider’s launch arguments. The defaults are Codex `-c sandbox_mode="workspace-write"` and Claude `--permission-mode dontAsk --permission-prompts none`; there is no DSH approval UI for these external processes, and Claude without an explicit permission mode inherits OAR’s permission-bypass default. The additional CLI runtimes use OAR auto-approve / YOLO, and Pi executes in-process with no DSH sandbox or approval prompt.
- **Configuration:** each active runtime’s settings page edits Model, Reasoning effort, and Timeout under Configuration, plus Launch arguments (not available for Pi) and Environment overrides under Advanced. Changes write the profile patch and reload the provider; launch arguments are a JSON string array that replaces the whole array.
- **One-shot text-only tasks:** Returns only the selected root answer or safe failure notice to the parent, with no continuation, progress stream, or local child transcript. OAR owns the native processes, so DSH subprocess sandboxing and managed descendant cleanup do not apply; file changes made before cancellation remain.
- Credential-shaped ambient environment variables are scrubbed before explicit environment overrides, so parent API keys are not leaked implicitly.

## 4. Limits and advanced overrides

### Depth, concurrency, and allowed models

Configure under `/settings` → **`Plugins` → `Agents` → `Subagents`**:

- **Max depth (`maxDepth`):** Defaults to `1` (root is `0`, direct children are `1`; stricter tool-level limits take precedence).
- **Concurrency cap:** Caps active local and external children across the session tree (excluding the root); lowering it affects new spawns without killing running children.
- **Allowed models:** Off by default; when enabled, restricts new subagent sessions to the chosen allowlist (`subagent_fork` keeps the parent route).

### Optional overrides

- **Enable `interrupt_agent`:** Disabled by default; to re-enable, add this entry to `$OMDSH_HOME/profiles/omdsh/cordis.patch.yml` and restart `omdsh`:

```yaml
- id: tool-interrupt-agent
  disabled: false
```

## Related

- [Subagents and Agent Teams tutorial](tutorials/multi-agent.md) — hands-on examples
- [Tools and presets](tools.md) — orchestration tools per preset
- [Plugins and integrations](plugins.md) — managing built-in integrations and external plugins
