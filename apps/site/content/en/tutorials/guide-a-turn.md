---
description: Shape changes with /plan before editing, choose between queueing, steering, and interrupting mid-turn, recover paused queues, and track long work with Todos, /goal, /jobs, and /schedule.
---

# Steer long tasks and background work

On larger features or cross-file refactors, the real risk is not speed—it is letting the agent edit fifteen files in the wrong direction. This guide shows how to align on a plan first, steer mid-turn, and keep long-running work under control.

## 1. Align before editing with `/plan`

Before touching multiple modules, schemas, or tricky architecture choices, start in Plan mode:

```text
/plan Add an async export queue with retries for orders; inspect the codebase first and propose a plan
```

You can also run `/plan` with no arguments to enter Plan mode before sending your prompt. In Plan mode:

1. **Investigate first:** The agent reads files and drafts a structured implementation plan instead of jumping straight into code edits. Plan mode is a workflow mode; actual file and shell permissions are still governed independently by `/permission`.
2. **Review and iterate in the reader:** When the plan is ready, a scrollable review view opens (`↑`/`↓`, `PgUp`/`PgDn`, `/` to find). At the bottom, pick:
- **`Approve`:** Accept the plan, leave Plan mode, and start implementing.
- **`Keep planning`:** Send revision feedback so the agent refines the plan. Press `Ctrl+X` to write longer feedback in your external editor.
3. **Pause or leave:** Pressing `Esc` in the plan review dismisses the card and **ends the current turn, but keeps Plan mode active**—it neither approves the plan nor exits Plan mode. Run `/plan off` to exit Plan mode, or use `/plans` (or `/plans latest`) to reopen submitted plans in the scrollable reader.

## 2. Mid-turn controls: queue, steer, or interrupt?

When the agent is already working through a multi-step turn, you do not have to wait passively. Pick the control that matches what just happened:

| Your goal | How to do it | When to use it |
|---|---|---|
| **Queue for next turn** | `Alt+Enter` (`Ctrl+Q` on Windows/WSL), or `Enter` with the default setting | The current work is on track and you want to line up the **next** request (for example, “After fixing it, run the integration suite and update the docs”). |
| **Steer the next step** | `Alt+S` | The agent is **starting to drift**, but the context it already gathered is valuable—nudge it before its next model step (for example, “Don’t add moment; use dayjs like the rest of the repo”). |
| **Interrupt immediately** | `Esc` or `Ctrl+C` (if your draft is non-empty, the first `Ctrl+C` clears the draft first) | The direction is fundamentally wrong or a slow command needs to stop right now. |

> **Tip:** If you prefer `Enter` while busy to steer instead of queueing, change `Settings → Terminal → Input → Send behavior while busy`. `Cmd+Enter` / `Ctrl+Enter` always triggers the opposite action.

### Managing queued messages and recovery

Pending messages appear above the input box labeled as steering (`next step`) or follow-up (`next turn`):

- Press **`Alt+↑`** in an empty composer to pull the most recent locally queued message back into the input box for editing (any existing draft is preserved and restored if you cancel).
- Run **`/queue`** (or press `Alt+Q`) to inspect, edit, reorder, delete, steer, or resume pending messages. Items are grouped as `Steer · next step`, `Queue · next turn`, `Sending · not yet accepted`, and `Recovered · review before sending`. `Enter` edits while keeping attachments; `Alt+S` promotes an accepted queued item to steering while a turn runs; `Alt+D` removes it; `Alt+↑`/`Alt+↓` reorder within the group; `Esc` closes without losing drafts.
- **After an interrupt:** `Esc` or `Ctrl+C` interrupts the active turn but keeps accepted queued items in the Harness inbox. If they remain paused, press **`Alt+Enter` inside `/queue`** or run **`/queue resume`** to wake them; this needs an idle session with queued messages.
- **Normal exit vs. session switch:** switching sessions saves accepted user inbox messages (both next-step and next-turn) into that session’s local recovery store as recovered entries, so they appear in `/queue` after you return and can be reviewed and sent explicitly. A **normal exit does not save accepted inbox messages**—Harness disposal cancels them, so they do not reappear after restart; only unsent composer drafts and local pending inputs that were never accepted remain as recovered entries. Recovered entries never send automatically: select one and press `Alt+R` to send it after the confirmation check, or press `Enter` to edit it first.

## 3. Track multi-turn work with Todos and `/goal`

### Todo list

For multi-step tasks, the agent maintains a Todo checklist near the bottom of the screen so you can track completed and remaining steps at a glance. On cramped terminals, when the terminal height minus all docked bars leaves fewer than 6 rows for the transcript, the checklist collapses to a single summary line—this is triggered by available height, not by focus—so it does not squeeze the conversation.

### Long-horizon goals with `/goal`

When a task spans many turns (for example, migrating dozens of endpoints and making the whole test suite pass), set a persistent goal:

```text
/goal Migrate all endpoints under src/api/v1 to zod validation and make pnpm test pass
```

- A goal bar appears above the input box. Press **`Alt+G`** or run `/goal` anytime to edit the objective, pause/resume, or clear it. The same control is available under `Settings → General → Current goal`.
- **States:** an active goal shows automatic continuation while it is armed. After a restart or `/resume`, it waits in **`Goal waiting`** with continuation disarmed until you explicitly authorize continuing; paused goals show `Goal paused`, blocked goals show `Goal blocked`, and completed goals leave the bar. If the round limit is reached, Resume stays disabled until the agent raises the limit.

## 4. Monitor background jobs and scheduled reminders

### Inspect background jobs with `/jobs`

When a build, server, or long test keeps running in the background, open `/jobs`:

- View every running or finished job (using its human-readable description when provided, with the full command in previews) and its elapsed time.
- Select a job to tail its stdout/stderr live (up to roughly 256 KiB / 10,000 lines; scroll up to pause, `End` to follow)—**reading output in `/jobs` does not interfere with the agent’s own output reading**.
- Stop a stuck or unwanted job cleanly with confirmation.

### Manage reminders with `/schedule`

When a session uses scheduled reminders (for example, periodic build checks), run `/schedule` to inspect them:

- Create reminders directly from `/schedule`, or manage ones the agent created. Timing rules are `after`, `every` (minimum 60 seconds), `daily`, `weekly`, `cron` (five-field Vixie cron), and `at`. Daily, weekly, and cron rules use the local time zone resolved from your system (displayed with the rule); one-shot `at` accepts RFC 3339 or local date/time.
- **Destination targets:** `This session` delivers back into the current conversation; `New session (reused)` creates one dedicated session on first delivery; `Fresh session each run` starts a new session every time it fires. A cold destination session can be resumed in the background to deliver the reminder.
- Pause, resume, `Run now` (delivers immediately without moving the scheduled occurrence), rename, edit instructions or timing, or delete a reminder.
- **Concurrency and safety:** edits carry the revision you were viewing (compare-and-set); if the reminder changed elsewhere, omdsh reports it and asks you to review the current state and retry. While a task is queued or running, editing or running it is locked—manage that execution in its destination conversation—and `Run now` is also blocked when the destination is archived or the minimum run interval has not passed.
- Open **Delivery history** to browse paginated delivery receipts (20 receipts per page). Receipts confirm inbox delivery, not that the model finished executing the instruction.

## Next steps

When one agent working sequentially is too slow and you want to split work across parallel specialists, continue to:

- [Subagents and Agent Teams](multi-agent.md) — continuable and isolated subagents, queues, drafts, approvals, and `/team` shared task boards.
