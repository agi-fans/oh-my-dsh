# omdsh verification map

This directory is the maintained source for verifying user-facing behavior of `omdsh`. Read this index before driving the app, then follow the matching feature file as the exact recipe.

## Baseline preconditions

- Build the workspace packages with `pnpm build` so `apps/omdsh/lib/bin.js` and `packages/tui/omdsh-tui/lib/` match the working tree.
- Choose a unique `RUN_ID` per run and initialize isolated state via `.agents/skills/verify-omdsh/scripts/omdsh-verify.mjs init --run "$RUN_ID" ...`.
- Run `.agents/skills/verify-omdsh/scripts/omdsh-verify.mjs doctor --run "$RUN_ID"` and require exit code `0` (`"healthy": true`) before driving any feature.
- Never drive an `omdsh` instance or user `$HOME/.dsh` directory that was not created by this verification run.

## Driving conventions

- Start every recipe from its stated preconditions inside a fresh `--run "$RUN_ID"`.
- Drive non-interactive commands through `omdsh-verify.mjs cli --run "$RUN_ID" -- ...` and interactive TUI steps through `omdsh-verify.mjs pty ... --run "$RUN_ID"`.
- Match stable rendered handles (`Into the Unknown`, `Ask anything`, `Ctrl+O to expand`, `Latest · End`, `Settings`, `Session Tree`, `Alt+A archive`, `Resume this session with:`) rather than screen coordinates or fixed sleeps.
- Keep quoted flags, key names, and `--mock-config` payloads literal.
- Always run `omdsh-verify.mjs cleanup --run "$RUN_ID"` after every run (pass or fail). Cleanup removes `/tmp/omdsh-verify-$RUN_ID` and stops recorded PIDs while preserving `/tmp/omdsh-verify-evidence/$RUN_ID`.

## Proof and skip reporting

- Capture both the action and the resulting state, not only the final screen.
- Interactive TUI proof includes `pty snapshot` artifacts (`.txt` + `.json`), the ordered action list, observable UI states, and balanced terminal-mode counts on exit (`bracketedPaste`, `focusReporting`, `mouseTracking`, `alternateScreen`, `kittyKeyboard`, `colorSchemeNotify` all ending off).
- CLI proof includes the `--capture <name>` JSON record (`command`, `exitCode`, `stdout`, `stderr`) and any durable side-effect files written under `$OMDSH_HOME`.
- State clearly whether a run used the local `@deepseek-ai/dsh-llm-mock-server` at `DEEPSEEK_BASE_URL` or a live provider.
- Record the feature ID and entry point used with every artifact.
- Report any unreachable path with the attempted command and unmet precondition. Do not claim an untested entry point passed through a different path.

## Feature entry contract

Each feature file starts with an H1 title and one paragraph describing the user-visible behavior. It then uses exactly four H2 sections in this order.

1. `Sub-features` lists short IDs with one line for each behavior.
2. `How to get to it (user POV)` lists every user entry point.
3. `Driving it with omdsh-verify` starts with `Preconditions:` and uses labeled bullets that pair each user action with an exact command and observable result.
4. `Gotchas` lists traps that can waste or invalidate a verification run.

Keep internal implementation details out of the map. Name only user paths, stable handles, required state, commands, and observable proof.

## Features

- [Headless JSON execution](./exec-json.md) covers `omdsh exec --json` positional prompts, stdin prompts, `--resume` continuation, invalid-input exit codes, and durable JSONL session persistence.
- [Interactive turn and process inspection](./turn-and-inspect.md) covers TUI startup, tool-call turn execution, `Ctrl+O` compact process browsing, expanding/collapsing tool payloads and raw parameters, `End` tail return, and clean exit mode restoration.
- [Composer shell and paste safety](./composer-shell.md) covers bracketed paste protection for leading `!`, inline `!command` shell cards without LLM traffic, persistent shell state across calls, and `Ctrl+C` interruption.
- [Settings panel and agent presets](./settings-and-presets.md) covers `/settings` cross-category search and staged forms, `/agent` preset switching (`PTC`, `Minimal`, `Creator`), `/tools` catalog filtering, `/plan`, and `/permission`.
- [Session tree, library, and draft recovery](./sessions-and-recovery.md) covers `Esc Esc` Session Tree labeling and historical turn forking, `/resume` archiving/restoring with `session-library.json` persistence, and abrupt-kill `draft.json` recovery.
