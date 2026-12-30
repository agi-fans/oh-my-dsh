# Settings panel and agent presets

`/settings` opens a bottom-docked panel directly above the live status footer with cross-category search and staged forms, while `/agent`, `/tools`, `/plan`, and `/permission` let a user inspect and switch session presets, tool catalogs, planning mode, and workspace access levels before sending a message.

## Sub-features

- `settings-search-form` opens `/settings`, searches across categories (`Shell`, `Web search`), opens a staged form, and cancels back to the category view without mutating config.
- `agent-preset-switch` switches blank-session agent presets (`PTC`, `Minimal`, `Creator`) via `/agent` and updates the status footer and visible tools.
- `tools-catalog-filter` confirms `/tools` reflects the active preset (`Minimal` restricts tools to `bash` and `str_replace_editor`, excluding `todo_write`).
- `plan-and-permission` toggles `/plan` (`Plan mode on.`) and switches `/permission` (`Access: Read only`).

## How to get to it (user POV)

- Type `/settings` (or `/set`) in the composer and press `Enter`; type directly to search settings, press `Enter` to open a setting form, and `Esc` to go back or close.
- On a blank session, run `/agent` and use `↑`/`↓` + `Enter` to choose `Standard`, `PTC`, `Minimal`, or `Creator`.
- Run `/tools` to search and inspect available tools, `/plan` to toggle Plan mode, and `/permission` to pick an access level.

## Driving it with omdsh-verify

Preconditions:

- `pnpm build` has produced `apps/omdsh/lib/bin.js`.
- Run initialized without a mock server: `RUN_ID="settings-$(date +%s)" && .agents/skills/verify-omdsh/scripts/omdsh-verify.mjs init --run "$RUN_ID" --no-mock`.
- `.agents/skills/verify-omdsh/scripts/omdsh-verify.mjs doctor --run "$RUN_ID"` exits `0` with `"healthy": true`.

- **Start TUI on a blank session.** Run `.agents/skills/verify-omdsh/scripts/omdsh-verify.mjs pty start --run "$RUN_ID" --cols 100 --rows 30 --env DEEPSEEK_API_KEY=sk-settings-only`, then wait for `Into the Unknown` and `deepseek-flash · (?:off|high|max)` (`--full`).
- **Open `/settings` and search across categories.** Send `/settings` + `enter`, wait for `General`. Type `Shell` (`pty send --text "Shell"`), wait for `Search: Shell`. Press `enter`, wait for `Default timeout` and `Restore inherited setting`. Capture `pty snapshot --run "$RUN_ID" --name 01-settings-shell`.
- **Cancel staged form and return to composer.** Send `kitty-esc` (returns to `Search: Shell`), `ctrl-u` (clears search), then `kitty-esc` until `Ask anything` returns. Capture `pty snapshot --run "$RUN_ID" --name 02-settings-closed`. Confirm `/tmp/omdsh-verify-$RUN_ID/home/profiles/omdsh/cordis.patch.yml` was not modified with unintended Shell overrides.
- **Switch `/agent` to `PTC` then `Minimal` and inspect `/tools`.** Send `/agent` + `enter`, wait for `Choose the Agent composition for this blank session`. Send `down` + `enter`, wait for `Agent: PTC` and `ptc`. Open `/agent` again, send `down` + `enter`, wait for `Agent: Minimal`. Send `/tools` + `enter`, wait for `Tools`, `bash`, and `str_replace_editor` (`--not-contains "todo_write"`). Capture `pty snapshot --run "$RUN_ID" --name 03-minimal-tools`. Close `/tools` with `ctrl-c`.
- **Toggle `/plan` and switch `/permission` to Read only.** Send `/plan` + `enter`, wait for `Plan mode on.`. Send `/permission` + `enter`, wait for `Choose how omdsh may access your workspace`. Send `up` + `enter`, wait for `Access: Read only`. Capture `pty snapshot --run "$RUN_ID" --name 04-plan-permission`.
- **Clean exit and cleanup.** Send double `Ctrl+C`, run `pty wait-exit --run "$RUN_ID"` (assert exit `0` and all modes ending off), then run `cleanup --run "$RUN_ID"`. Confirm `evidenceExists: true` and all four snapshots survive.

## Gotchas

- `/agent` only allows switching presets on a blank session (before the first message) or a resumed session with no recorded preset; once a turn runs, `/agent` cannot switch presets for that session.
- Use `kitty-esc` (`\x1b[27u`) rather than bare `esc` when stepping cleanly out of nested `/settings` views so the escape key is never coalesced with a following sequence or interpreted as double-`Esc` Session Tree.
- Bottom status-footer labels stay English in every UI language, while `/settings` descriptions follow the UI language; `omdsh-verify.mjs` forces `LC_ALL=C` so English labels match deterministically.
