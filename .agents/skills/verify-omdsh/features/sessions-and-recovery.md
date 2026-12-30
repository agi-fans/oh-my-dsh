# Session tree, library, and draft recovery

`omdsh` persists conversation turns, labels, archive metadata (`session-library.json`), and unsent composer drafts (`draft.json`) so users can branch from earlier turns via double `Esc`, archive and restore sessions in `/resume`, and recover an unsent pasted draft after an abrupt process kill.

## Sub-features

- `tree-label-fork` opens the Session Tree (`Esc` `Esc`), labels a turn (`Alt+L`), filters marked nodes (`Alt+B`), and forks before turn 1 (`Enter`).
- `library-archive-restore` archives and restores a session in `/resume` (`Alt+A`, `Alt+V`) while preserving turn labels in `$OMDSH_HOME/omdsh/session-library.json`.
- `draft-crash-recovery` autosaves a folded multiline paste into `$OMDSH_HOME/omdsh/drafts/<sha256(sessionId)>/draft.json`, restores it after an abrupt kill + `omdsh --resume <id>`, and deletes `draft.json` on clean discard/exit.

## How to get to it (user POV)

- Press `Esc` twice quickly from the composer to open `Session Tree`, press `Alt+L` to label a node, `Alt+B` to toggle marked-only filtering, and `Enter` to fork from the selected point.
- Run `/resume` to open `Session Library`, press `Alt+A` to archive/restore, and `Alt+V` to switch between active and archived sessions.
- Reopen a session from the shell with `omdsh --resume <session-id>` (copied from the exit hint) after an unexpected crash to recover unsent drafts.

## Driving it with omdsh-verify

Preconditions:

- `pnpm build` has produced `apps/omdsh/lib/bin.js`.
- Run initialized with a 1-turn mock LLM response (or invalid key to produce a quick turn error): `RUN_ID="sessions-$(date +%s)" && .agents/skills/verify-omdsh/scripts/omdsh-verify.mjs init --run "$RUN_ID" --mock-config '{"sequence":["success"],"successText":"turn one complete","chunkSize":16,"chunkDelayMs":10}' --patch $'- id: session-title-llm\n  disabled: true\n'`.
- `.agents/skills/verify-omdsh/scripts/omdsh-verify.mjs doctor --run "$RUN_ID"` exits `0` with `"healthy": true`.

- **Create a turn in the TUI.** Run `pty start --run "$RUN_ID" --cols 80 --rows 30`, wait for `Into the Unknown` and `deepseek-flash · (?:off|high|max)` (`--full`). Submit `hello turn one` + `enter` and wait for `turn one complete`.
- **Label, filter, and fork in Session Tree.** Send `esc`, wait `0.1s`, send `esc --keep-mark`, and wait for `Session Tree`. Press `alt-l`, wait for `Label Conversation Node`, send `Verify checkpoint` + `enter`, wait for `Session Tree`. Press `alt-b`, wait for `Session Tree · Marked`; press `alt-b` again to restore full tree. Capture `pty snapshot --run "$RUN_ID" --name 01-session-tree`. Press `enter` and wait for `Editing from before turn 1.`.
- **Archive and restore in `/resume` and verify `session-library.json`.** Clear restored draft and open library: send `ctrl-u`, send `/resume` + `enter`, wait for `Alt+A archive`. Press `alt-a` to archive and verify `/tmp/omdsh-verify-$RUN_ID/home/omdsh/session-library.json` lists `archived.length === 1`. Press `alt-v`, wait for `Session Library · Archived`. Capture `pty snapshot --run "$RUN_ID" --name 02-archived`. Press `alt-a` to restore, wait for `No archived sessions`, and confirm `session-library.json` has `archived.length === 0` while still containing the label `Verify checkpoint`. Close library with `ctrl-c`.
- **Exit cleanly and capture `session-id`.** Send double `Ctrl+C` (with `0.2s` pause), run `pty wait-exit --run "$RUN_ID"`, and extract `RESUME_ID` from `Resume this session with: omdsh --resume (session-...)`.
- **Trigger abrupt kill with unsent multiline paste.** Start a fresh PTY on the same run with `pty start --run "$RUN_ID" --cols 80 --rows 30 -- --resume "$RESUME_ID"`, wait for `Resumed $RESUME_ID.`. Send a 12-line bracketed paste (`pty send --paste "..."`), wait for `[Pasted #1: 12 lines]` and confirm `/tmp/omdsh-verify-$RUN_ID/home/omdsh/drafts/<sha256(RESUME_ID)>/draft.json` appears on disk. Abruptly kill only the `omdsh` child PID recorded in `state.json` (`kill -9 "$PTY_CHILD_PID"`), then `pty wait-exit --run "$RUN_ID"`.
- **Reopen with `--resume` and confirm draft recovery + cleanup on discard.** Start another PTY with `pty start --run "$RUN_ID" --cols 80 --rows 30 -- --resume "$RESUME_ID"`, wait for `[Pasted #1: 12 lines]`. Expand with `alt-i` and verify the pasted last line appears. Capture `pty snapshot --run "$RUN_ID" --name 03-draft-recovered`. Discard and exit with double `Ctrl+C`, run `pty wait-exit --run "$RUN_ID"`, and confirm `draft.json` was removed from disk.
- **Cleanup and proof check.** Run `.agents/skills/verify-omdsh/scripts/omdsh-verify.mjs cleanup --run "$RUN_ID"`. Confirm `evidenceExists: true` and all three snapshots survive.

## Gotchas

- Wait for `Alt+A archive` rather than `Session Library` when opening `/resume`, because slash autocomplete displays the text `Session Library` before you press `Enter`.
- Draft autosave writes to `$OMDSH_HOME/omdsh/drafts/<sha256(sessionId)>/draft.json`; wait for the file to exist on disk before killing the process so you do not race the debounce timer.
- Normal exit does not save accepted inbox messages (only unsent composer drafts); test draft recovery with an unsent composer draft and an abrupt kill (`SIGKILL`).
- `pty start` refuses to start a second PTY while an active `omdsh` child is still running in the same `--run`; once `pty wait-exit` confirms the previous child has exited, `pty start` cleanly retires the old daemon and starts the resumed session.
