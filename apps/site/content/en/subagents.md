---
description: Complete reference for built-in subagents, isolated one-shot runs, Agent Teams shared task boards, limits, queue/draft/approval boundaries, and interrupt_agent.
---

# Subagents and Agent Teams

For a guided walkthrough with real examples, see [Subagents and Agent Teams tutorial](tutorials/multi-agent.md). This page documents the complete behavior and configuration reference.

## 1. Built-in subagent modes

The main agent delegates work through three channels depending on isolation and context needs:

| Tool | Execution mode | Context | Typical use |
|---|---|---|---|
| **`subagent`** | In-process, fresh context; continuable and steerable | Starts clean | Parallel module audits, independent tests, focused research |
| **`subagent_fork`** | In-process, forked from parent; continuable and steerable | Inherits committed parent history and model route | Deepening an investigation already underway in the main thread |
| **`subagent_isolated`** | Separate process over ACP (one-shot) | Fresh process, own session, model, and tools; no parent conversation | Heavyweight self-contained work needing process isolation |

`subagent_isolated` spawns the configured ACP agent (by default `dsh` with the `acp` profile, overridable with `OMDSH_ACP_COMMAND` / `OMDSH_ACP_ARGS`) and gives the child its own home under `acp-child`. It advertises no parent-controlled start capabilities or follow-ups: it cannot be steered or asked follow-up questions, keeps no local transcript in omdsh, and its permission prompts are answered by the configured ACP policy without prompting you (the shipped composition sets `permission: allow`). Only its final result and settlement notice return to the parent session.

### Inspecting, following up, and steering

- **Subagent list:** Whenever a session has child subagents (including earlier unloaded children declared in the durable catalog after `/resume`), a live list appears above the input box showing hierarchy, name/label, and status/phase (including `Needs approval`). The main list does not show elapsed time.
- **Enter & return:** Press **`↓`** from an empty composer (or click a row) to focus the list and press `Enter` to open a local child’s transcript; press `Esc` to return to the parent. A one-shot local child is read-only. For an `external` child such as `subagent_isolated`, `Enter` prints a structured, foldable summary of its status (including elapsed time when known), mode, session, parent, depth, workflow/phase, settlement result, and recent activity instead of opening a transcript.
- **Follow-ups and steering:** Continuable in-process subagents accept follow-ups from their own composer. While the child is running, `Enter` follows the busy-send setting, `Alt+S` steers at the next step, and `Alt+Enter` (`Ctrl+Q` on Windows/WSL) queues for the next turn; send `send_message` to steer or continue a child from the root. Each child keeps its own queue, draft, and local pending-input recovery; `/queue` and `Alt+Q` show only that child’s accepted inbox when inspecting it. A cold continuable child is not loaded just by opening it; send it a message to resume it, and load it locally before managing its queue.
- **Attachment rule:** Subagent follow-ups accept **text and images only**; file attachments are rejected with an error and the draft stays in the composer.
- **Approvals:** Subagent approval prompts clearly name the requesting child and queue sequentially; switching the main session cancels pending approvals and deliveries from the previous session and its local children. `subagent_isolated` prompts are not surfaced to you.

## 2. Agent Teams (`/team` shared task board)

When multiple continuable subagents edit different parts of the same codebase concurrently, use `/team` to coordinate ownership and record intended write scopes:

- **Toggle:** `/team on` exposes `team_task_*` tools across the current session tree (root agent + continuable subagents); `/team off` hides the tools on future steps while keeping recorded tasks.
- **Inspect:**
- `/team` opens the interactive board with filtering, refresh, toggle, and task details (`Enter` shows full description, `blockedBy` dependencies, and write-scope overlap warnings).
- `/team status` prints a Markdown board summary (also works non-interactively).
- Running `/team` while viewing a subagent automatically resolves to the root agent’s board.
- **Concurrency & safety:** Backed by Compare-and-Set updates (up to **256** non-deleted tasks per session tree; deleted tasks remain history tombstones and do not consume the limit). `writeScopes` produce **advisory overlap warnings only** when they overlap another in-progress task—they never lock files, block claims, or authorize writes.

## 3. Limits and advanced overrides

### Depth, concurrency, and allowed models

Enter `/settings` → **`Features` → `Agents` → `Subagents`** and save with **`Apply`**:

- **Delegation depth (`maxDepth`):** Defaults to `1` (root is `0`, direct children are `1`; a stricter tool-level limit takes precedence, and `subagent_isolated` is provider-managed). `0` disables delegation through tools inheriting the setting. Changes apply to future delegations.
- **Concurrent subagents (`maxActiveSubagents`):** Defaults to `8`. Caps active local and external children at every depth under one root (excluding the root), including starting, idle resident, stopping, and external children. Lowering it affects new spawns and cold resumes without killing running children; capacity failures report `ACTIVATION_LIMIT_REACHED`.
- **Default model (`defaultModel`):** Optional provider/model route used when a delegation does not specify a model. It applies independently of model selection; tool-configured or provider-owned route defaults take precedence, and leaving it unset inherits the parent route. Read at each call, so an edit applies to the next delegation.
- **Model selection and allowed models:** Off by default. When enabled, the model may choose a child route only from the allowlist (enabling requires at least one route). The setting is read at the next delegation in every session; disabling keeps the saved list. `subagent_fork` always keeps the parent route and does not offer model selection.

### Optional overrides

- **Enable `interrupt_agent`:** Disabled by default (`subagent-control` sets `interrupt: false`). To allow the model to interrupt a descendant’s current turn, override that row in `$OMDSH_HOME/profiles/omdsh/cordis.patch.yml` and restart omdsh if the change is not picked up live:

```yaml
- id: subagent-control
  config:
    interrupt: true
```

An accepted interrupt stops only the target’s current turn: local queued messages stay parked, descendants keep running, and the child remains available for follow-ups; an external run stops permanently. Only an ancestor can interrupt a descendant, and self, sibling, stale, or unrelated targets are rejected.

## Related

- [Subagents and Agent Teams tutorial](tutorials/multi-agent.md) — hands-on examples
- [Tools and presets](tools.md) — orchestration tools per preset
- [Plugins and integrations](plugins.md) — managing built-in integrations and external plugins
- [Sessions and recovery](sessions.md) — queue recovery, drafts, and session data
