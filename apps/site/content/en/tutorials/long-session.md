---
description: Resume and organize sessions, explore branches in the session tree, restore file snapshots with Alt+R, compare session commands, and compact or export long conversations.
---

# Manage long sessions and recover files

Real work often spans days, dozens of turns, and a few dead ends. This guide puts together the skills that keep long sessions safe and manageable: finding past sessions, branching, rolling back unwanted file edits, understanding the session commands, and trimming or exporting context before it fills up.

## 1. Resume and organize past sessions (`/resume`)

Whether you restarted your terminal or want to pick up yesterday’s task:

- **Direct CLI resume:** When you exit omdsh, it prints `omdsh --resume <session-id>` so you can jump straight back in.
- **Interactive search:** Inside omdsh, run `/resume` (or `/resume <query>` for full-text search across session content), pick a match, and press `Enter`. `/resume <session-id>` opens a specific session directly, even from another directory.

> **Common pitfall: Why is yesterday’s session missing from `/resume`?** By default, the library lists sessions tied to your **current working directory**. If you launched omdsh from a parent or sibling folder, switch back to the original project directory or resume directly by ID with `omdsh --resume <session-id>`.

Inside the `/resume` list you can keep important sessions tidy:

- **`Alt+P`:** Pin or unpin a session to the top.
- **`Alt+R`:** Rename a session (for example, `Order export refactor`) so it is easy to spot later.
- **`Alt+A` / `Alt+V`:** Archive or restore a session, or toggle the archived view.
- **`Alt+X`:** Archive all active sessions in the current workspace after confirmation (without touching unlisted or hidden empty sessions). Their pins are cleared; any active session that refuses archival is kept and reported.
- **`Alt+S` / `Alt+L`:** Search full session content, or return to the full workspace list (search results add `Alt+N` to load more).
- **Migration note:** Older logs show `migration required`; opening one asks before writing a versioned successor file while leaving the original untouched.

If you switched away from a session with queued follow-ups, returning to it and opening `/queue` shows those saved entries as **`Recovered · review before sending`**; press `Alt+R` to send one after the confirmation check or `Enter` to edit it first.

## 2. Explore alternate paths with the Session Tree (`Esc` twice)

Suppose turn 3 went fine, but by turn 7 you realize you want to try a different design without losing what you already learned:

1. From an empty input box, **press `Esc` twice** to open the Session Tree (wide terminals show the branch tree on the left and a live turn preview on the right; `←`/`→` fold branches, typing filters, `Ctrl+↑`/`Ctrl+↓` scrolls the preview).
2. **Branch or continue:** Press `Enter` on a **turn** to create a branch right before that message and restore its original text, images, and file references into the input box without auto-sending. Press `Enter` on a **branch node**, or press **`Alt+Enter`** on any node to continue from that branch’s latest state. The earlier branch stays intact so you can always switch back and compare.
3. **Label milestones:** Highlight any node and press `Alt+L` to attach or edit a local label (up to 120 characters; labels are never sent to the model), press **`Alt+U`** to clear it, and press `Alt+B` to filter to labeled nodes.

> **Branches vs. files on disk:** Switching branches in the Session Tree changes **conversation history only**; it does not touch files on disk. To roll files back to how they looked before a turn, use File recovery snapshots below.

## 3. Undo unwanted file edits safely with File recovery snapshots (`Alt+R`)

If an edit goes sideways before you have made a Git commit, File recovery snapshots act as a per-turn undo button:

1. **Enable once:** Open `Settings → Features → Tools → File recovery snapshots` (off by default). The change takes effect on the **next turn**; from then on every new turn captures before/after file snapshots automatically.
2. **Preview and restore:** Press `Esc` twice to open the Session Tree, highlight the turn you want to undo, and press **`Alt+R`**:
- Select which files to restore (files you edited manually *after* that turn are flagged as conflicts and skipped so your own edits are never overwritten; displaced files are kept as `.omdsh-recovery-<id>.backup` backups).
- Preview the before/after contents for each selected file.
- Confirm to restore and review the printed recovery report. In the recovery review, press `Alt+H` to read saved recovery reports.
3. **Limits and storage:** Snapshots live under `$OMDSH_HOME/omdsh/file-recovery/` (never pruned automatically; delete the folder to reclaim space) and are **not included** in `/export archive`. Restoration is blocked under `Read only`; files over 128 MiB, snapshots over 1 GiB, or workspaces over 10,000 entries skip checkpointing rather than creating partial snapshots.

> Snapshots stay local to your profile directory and complement—not replace—regular `git commit` checkpoints. See [Sessions and recovery](../sessions.md#3-recovering-turn-files-file-recovery-snapshots) for the full contract.

## 4. Easily confused session commands compared

| Command | What it actually does | When to use it |
|---|---|---|
| `/continue` (or `Alt+R` with an empty composer) | Continues generation without re-sending your prompt after an eligible transient failure: `RATE_LIMIT`, `SERVER`, `TIMEOUT`, `TRANSPORT`, `EMPTY_RESPONSE`, or `STREAM_CLOSED`, after built-in retries are exhausted | A transient network/provider failure cut off a good response. Manual interrupts, auth/config errors, and tool errors are **not** transient failures. |
| `/retry` | Re-sends your last human prompt with its original text, images, and files as a fresh turn | You want a different attempt after switching models, raising reasoning effort, or after a non-transient ending. |
| `/compact` | Summarizes earlier turns into a compact block inside the same session | Context occupancy (`Ctx`) is turning yellow/red and you want to keep working in the same session. |
| `/new` | Starts a brand-new session with fresh model context (allowing a fresh Agent preset before the first message) | You are moving to an unrelated task and want a clean slate. |
| `/clear` | Clears only the visible transcript below a labeled divider; model context, queues, Todos, status, and native scrollback stay intact | You want to reduce on-screen clutter without resetting the conversation. Use `/compact` or `/new` to change what the model sees. |

Both `/continue` and `/retry` require an idle main session with no pending queue items, local pending inputs, approval prompts, or open questions.

## 5. Watch context usage and compact at the right time

As a conversation grows, every turn sends more history, increasing latency and cost:

1. **Watch the footer:** Keep an eye on `Ctx` in the second footer line. It shifts to warning color above 75% and error color above 90%.
2. **Inspect details (`/context`):** Run `/context` to see used/window occupancy with percentage, a single-line progress bar, remaining budget, and the estimated breakdown across system prompt, tool schemas, and conversation messages. Select `Details` for full token counters and session stats, `Copy session ID`, or `Compact` directly.
3. **Compact with focus (`/compact`):** Run `/compact` on its own or tell it what must survive; `Ctrl+O` can reopen the saved summary:

```text
/compact Keep the final API schema, list of modified files, and the 2 remaining failing tests; summarize earlier exploration
```

Because compaction drops verbatim early details, it works best right after key decisions are captured in code or docs.

## 6. Export and share a conversation (`/export`)

Run `/export` when you want to share an investigation or archive a completed task:

| Format | What is included | Best for |
|---|---|---|
| **Markdown (`.md`)** | Clean text transcript and code blocks | Pasting into PR descriptions, wikis, or postmortems. |
| **HTML (`.html`)** | Self-contained styled web page with collapsible sections | Sharing with teammates who do not have omdsh installed. |
| **Archive (`.zip`)** | Logical session JSONL, descendant subagent logs, verified original image and file attachments, and `manifest.json` | Long-term backup and inspection. |

Archive details: `/export archive [path]` has a **64 MiB uncompressed cap**, refuses to overwrite an existing file, and is **not redacted**—treat it as private data. Archives are intended for backup and inspection rather than automated re-import into omdsh, and they exclude file recovery snapshots and drafts.

## 7. Local data files

All local data lives under `$OMDSH_HOME` (falling back to `$DSH_HOME`, then `~/.dsh`):

| Path | Contents |
|---|---|
| `sessions/` | Durable session logs (JSONL, possibly compressed with checksums—do not hand-edit), including subagent logs. |
| `cache/session-search.sqlite` | Derived full-text trigram search index (supports substring and CJK search; rebuilt automatically if deleted). |
| `storages/` | Persistent key-value data, workspace registry, and scheduled reminders. |
| `profiles/omdsh/` | User plugin profile and persisted settings patch (`cordis.patch.yml`). |
| `.credentials.yaml` | Versioned plaintext YAML credential document (`refs:` named secrets, `records:` per-plugin grants and records), **not encrypted**; on POSIX it must be owner-only (`0600`) and files readable by others are refused. Processes running as your OS user—including the agent’s tool processes—can read it. |
| `attachments/v1/` | Durable original image and file attachment objects (images normalized and deduplicated; generic files stored byte-for-byte; never deleted automatically). |
| `cache/attachments/request-images/` | Derived per-route request image variants; clearing it preserves durable attachments and variants regenerate on demand. |
| `omdsh/drafts/` | Unsent drafts and draft image bytes per session, plus `pending/` local pending-input recovery entries. |
| `omdsh/history.jsonl` | Prompt history used by `Ctrl+R`. |
| `omdsh/keybindings.json` | Custom application keybinding overrides. |
| `omdsh/model-favorites.json` | Favorite model cycle list (`/model favorite`, up to 16 entries). |
| `omdsh/session-library.json` | Pinned/archived flags and local Session Tree labels. |
| `omdsh/recent-sessions.json` | Cached session-library labels (rebuilt if deleted). |
| `omdsh/file-recovery/` | Per-turn file recovery snapshots, manifests, and recovery reports. |
| `omdsh/approval-rules/` | Remembered approval allow/reject rules (up to 500, each `0600`). |
| `omdsh/logs/omdsh.log` | Redirected plugin diagnostic logs during interactive runs (delete to reset). |
| `omdsh/last-changelog-version` | Marker for one-time release-note display. |
| `omdsh/update-check.json` | Cached daily npm update-check result. |
| `omdsh/bundle-defaults.json` | One-time default seeding record for bundled integrations. |

See [Sessions and recovery](../sessions.md) for the complete lifecycle reference and [Permissions and safety](../permissions.md) for credential security and sandbox boundaries.

## Next steps

With everyday session control covered, learn how to teach omdsh your team’s conventions and connect external tools:

- [Extend projects with Skills and MCP](skills-and-mcp.md) — choosing between Skills, MCP, LSP, and plugins, plus live `/mcp` setup.
- [Sessions and recovery](../sessions.md) — local storage paths and full lifecycle details.
- [Context and safeguards](../context.md) — what the model sees and how oversized context is protected.
