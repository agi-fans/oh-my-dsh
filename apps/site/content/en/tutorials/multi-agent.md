---
description: Know when to use continuable in-process subagents, one-shot isolated children, or /team Agent Teams, and manage queues, drafts, approvals, and cold resumes.
---

# Subagents and Agent Teams

On larger tasks, cramming every investigation, edit, and test run into one thread is slow and fills your context window fast. omdsh gives you two ways to delegate work in parallel while staying visible and in control.

## Choose the right collaboration mode

| Mode | Execution and context | Follow-up and inspection | Best for |
|---|---|---|---|
| **`subagent`** (built-in, delegated by the main agent) | In-process child with a fresh session; starts clean | Continuable, steerable, and inspectable; own transcript, queue, draft, and pending-input recovery | Parallel codebase research, independent test suites, focused audits. |
| **`subagent_fork`** (built-in) | In-process child forked from committed parent history; inherits the parent model route | Continuable, steerable, and inspectable | Deepening an investigation already underway in the main thread. |
| **`subagent_isolated`** (built-in) | Separate process over ACP (by default `dsh` with the `acp` profile, overridable with `OMDSH_ACP_COMMAND` / `OMDSH_ACP_ARGS`); its own session, model, tools, and home under `acp-child` | **One-shot:** cannot be steered or followed up, and keeps **no local transcript**; pressing `Enter` prints a status/activity summary | Heavyweight self-contained tasks or many parallel delegations that would starve the main session’s event loop. |
| **Agent Teams (`/team`)** | Session-wide shared task board for the root agent and continuable subagents; CAS updates, up to 256 non-deleted tasks, `blockedBy` dependencies | Shared task list and advisory write-scope overlap warnings; members share one checkout and filesystem | Multi-module refactors where several agents edit code concurrently and need coordination. |

> **Rule of thumb:** Ask the main agent to parallelize work first—it automatically picks a suitable built-in subagent. Prefer `subagent_isolated` for several independent heavyweight tasks or when you do not need steering; use continuable `subagent` / `subagent_fork` when you may steer or follow up. Turn on `/team on` only when multiple continuable agents will edit code concurrently and need a shared task board and dependencies.

## Scenario 1: Delegate subagents, inspect live, and steer them

You do not need special syntax—just state the independent tasks clearly:

```text
Launch two subagents in parallel:
1. Audit error codes across all handlers in @src/auth for consistency.
2. Check webhook signature verification in @src/billing for edge-case bugs.
Summarize both findings into one prioritized fix list.
```

### Watching, opening, and steering active subagents

When subagents are active, a **subagent list appears above the input box** showing each agent’s hierarchy, name/label, and status or phase (starting, running, ready, done, stopped, failed, or `Needs approval`). **The main list does not show elapsed time.**

1. **Open a child:** Press `↓` from an empty composer (or click a row) to focus the list, then press `Enter` (or click it) to view a local child’s live conversation transcript. Press `Esc` to return to the parent conversation while results flow back.
2. **External/isolated children:** For an `external` child such as `subagent_isolated`, `Enter` does not open a transcript—it prints a structured, foldable summary of its status (including elapsed time when known), mode, session, parent, depth, workflow/phase, settlement result, and recent activity. Its results still arrive in the parent session.
3. **Follow up or steer a continuable child:** From a continuable in-process child’s own composer, send follow-ups while it is ready; while it is running, `Enter` follows the busy-send setting, `Alt+S` steers the next step, and `Alt+Enter` (`Ctrl+Q` on Windows/WSL) queues for the next turn. From the root, `send_message` can steer or continue a child. Subagent follow-ups accept **text and images only**; file attachments are rejected and the draft stays in the composer.
4. **Child queues and drafts:** Each child keeps its own queue, saved draft, and local pending-input recovery. When inspecting a loaded local child, `/queue` and `Alt+Q` show only that child’s accepted inbox. A cold continuable child is not loaded just by opening it—send it a message to resume it, and load it locally before managing its queue.
5. **Approvals:** Subagent approval prompts clearly name the requesting child and queue sequentially. Switching the main session cancels pending approvals and deliveries from the previous session and its local children. `subagent_isolated` permission prompts are answered by the configured ACP policy instead of being surfaced to you (the shipped composition sets `permission: allow`).

## Scenario 2: Coordinate concurrent edits with `/team` Agent Teams

When several continuable agents need to modify different parts of a codebase at the same time, enable Agent Teams to record ownership and catch overlap early:

### 1. Enable Team mode

```text
/team on
```

This exposes the shared task-board tools (`team_task_*`) to the root agent and its continuable subagents for the current session tree. `/team off` hides the tools on future steps while keeping recorded tasks intact.

### 2. Give a clear multi-task objective

```text
Use the shared task board to split "Export history page" into 3 tasks:
- Task 1: Backend API and types (write scope: src/server/export/)
- Task 2: Frontend list component (blocked by Task 1; write scope: src/web/export/)
- Task 3: End-to-end tests (blocked by Tasks 1 and 2; write scope: tests/export/)
Create the tasks with write scopes first, then delegate them to subagents.
```

### 3. Monitor the board with `/team`

Run `/team` anytime to open the interactive board (or `/team status` to print a Markdown summary; running `/team` while viewing a subagent resolves to the root agent’s board):

- **Status and ownership:** Every task shows `pending (ready)`, `pending (blocked)`, `in progress`, or `completed`, along with its owner.
- **Write-scope warnings are advisory:** If two tasks declare overlapping write scopes, the board and task detail view flag the overlap. `writeScopes` **only warn**—they never lock files, block claims, or authorize writes.
- **Task details:** Select any task and press `Enter` to read its full description, dependencies, and warnings.
- **Consistency and limits:** Every task change is compare-and-set with a revision, so stale updates fail instead of overwriting newer work. The board allows up to **256 non-deleted tasks** per session tree; deleted tasks stay as history tombstones and no longer consume the limit.
- **Shared checkout:** Team members share the same working directory and filesystem, so edits are immediately visible to everyone. Use Git worktrees when you need isolated checkouts rather than relying on write scopes.

## Queue, drafts, approvals, and cold resume at a glance

| State | Continuable in-process child | One-shot isolated/external child |
|---|---|---|
| **Queue** | Own inbox; queue or steer from its composer; interrupt keeps accepted items paused; `/queue` works when the child is loaded and inspected | No follow-ups or queue. |
| **Drafts** | Saved per session including each subagent; clear when sent or explicitly cleared; `Esc` in a child with a draft clears the draft before leaving the inspector | No child composer. |
| **Approvals** | Shared serialized queue, labeled with the requesting child; switching the main session cancels pending prompts from the previous session and its children | Handled by the ACP policy; not surfaced in omdsh. |
| **Cold resume** | After `/resume`, durable catalog children are listed again: continuable children show Ready, their transcripts open from disk, and sending a message resumes them; nothing auto-runs | Listed after resume as done/read-only with no local transcript; `Enter` prints the status summary. |

## Practical tips and limits

- **Don’t over-split tiny tasks:** Spawning a subagent adds overhead; a two-file fix is usually faster in the main thread.
- **Configure limits:** Open `/settings` → `Features` → `Agents` → `Subagents` and save with `Apply`:
- `Delegation depth` (`maxDepth`) defaults to `1` (root is `0`, direct children are `1`; a stricter tool-level limit takes precedence, and `subagent_isolated` is provider-managed). Changes apply to future delegations; `0` disables delegation through tools inheriting the setting.
- `Concurrent subagents` (`maxActiveSubagents`) defaults to `8`. It counts active local and external children at every depth under one root, excluding the root. Lowering it affects new spawns and cold resumes without killing running children; capacity failures report `ACTIVATION_LIMIT_REACHED`.
- `Default model` (`defaultModel`) is the optional route used when a delegation does not specify a model. It applies independently of model selection; tool-configured or provider-owned route defaults take precedence, and leaving it unset inherits the parent route. It is read at each call, so an edit applies to the next delegation.
- `Model selection` and `Allowed models` are off by default. When enabled, the model may choose only exact provider/model routes from the allowlist, and enabling requires at least one route. The setting is read at the next delegation in every session; disabling keeps the saved list. `subagent_fork` always keeps the parent route and does not offer model selection.
- **Enable `interrupt_agent` (optional):** Model-initiated interruption is off by default (`subagent-control` sets `interrupt: false`). To let the model interrupt descendants, override that row in `$OMDSH_HOME/profiles/omdsh/cordis.patch.yml` and restart omdsh if the change is not picked up live:

```yaml
- id: subagent-control
  config:
    interrupt: true
```

An accepted interrupt stops only the target’s current turn: local queued messages stay parked, descendants keep running, and the child remains available for follow-ups; an external run stops permanently. Only an ancestor can interrupt a descendant—self, sibling, stale, or unrelated targets are rejected.

- **Full reference:** See [Subagents and Agent Teams](../subagents.md) for runtime modes, configuration, and advanced `cordis.patch.yml` overrides, [Sessions and recovery](../sessions.md) for queue/draft recovery, and [Permissions and safety](../permissions.md) for approvals.

## Next steps

Next, learn how to pick up yesterday’s session, explore alternate branches, recover edited files, and keep long histories healthy:

- [Manage long sessions and recover files](long-session.md) — session library, Session Tree, file recovery snapshots, compaction, and exports.
