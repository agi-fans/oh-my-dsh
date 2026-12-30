# Interactive turn and process inspection

Submitting a prompt in the interactive `omdsh` TUI streams the turn, runs tools in a compact process row that folds when settled, lets the user browse and expand individual tool outputs (`Ctrl+O`, `Enter`, `Alt+O`, `Left`, `End`), and restores all terminal modes with a resume hint on double `Ctrl+C` exit.

## Sub-features

- `turn-boot` renders the welcome card (`Into the Unknown`) and effective footer model/effort state.
- `turn-tool-run` submits a user prompt, runs a tool call (`bash`), and settles into a folded summary (`Ctrl+O to expand`).
- `inspect-open-expand` opens the browsing frame (`Ctrl+O`, `Latest · End`) without expanding payloads until `Enter` opens readable output and `Alt+O` reveals raw JSON parameters.
- `inspect-collapse-return` collapses the item (`Left`), returns to live tail (`End`), and reopens cleanly (`Ctrl+O`).
- `turn-clean-exit` exits with code `0` on double `Ctrl+C`, prints `Resume this session with: omdsh --resume session-...`, and balances every enabled terminal mode.

## How to get to it (user POV)

- Launch `omdsh` in a terminal, type a prompt at the `🐳` composer, and press `Enter`.
- After a turn with tool calls settles, press `Ctrl+O` to enter process inspection, `Enter` to open the selected tool output, `Alt+O` to show raw parameters, `Left` to collapse, and `End` to return to the live tail.
- Press `Ctrl+C` twice while idle to exit cleanly.

## Driving it with omdsh-verify

Preconditions:

- `pnpm build` has produced `apps/omdsh/lib/bin.js`.
- Run initialized with a tool-call mock sequence padded with trailing successes: `RUN_ID="inspect-$(date +%s)" && .agents/skills/verify-omdsh/scripts/omdsh-verify.mjs init --run "$RUN_ID" --mock-config '{"sequence":["tool_call_success","success","success","success","success"],"successText":"done","toolName":"bash","toolArguments":"{\"command\":\"echo omdsh-verify-tool\",\"description\":\"Echo marker for verify\"}","chunkSize":32,"chunkDelayMs":10}' --patch $'- id: session-title-llm\n  disabled: true\n'`.
- `.agents/skills/verify-omdsh/scripts/omdsh-verify.mjs doctor --run "$RUN_ID"` exits `0` with `"healthy": true`.

- **Start TUI and wait for ready.** Run `.agents/skills/verify-omdsh/scripts/omdsh-verify.mjs pty start --run "$RUN_ID" --cols 100 --rows 30`, then `pty wait --run "$RUN_ID" --contains "Into the Unknown"`, then `pty wait --run "$RUN_ID" --regex "deepseek-flash · (?:off|high|max)" --full`. Capture baseline with `pty snapshot --run "$RUN_ID" --name 01-ready --full`. Both welcome branding and active model/effort appear.
- **Submit prompt and wait for settled tool run.** Run `pty send --run "$RUN_ID" --text "call a tool"` and `pty send --run "$RUN_ID" --key enter --keep-mark`. Wait for compact tool row with `pty wait --run "$RUN_ID" --contains "Echo marker for verify"` and settled fold with `pty wait --run "$RUN_ID" --contains "Ctrl+O to expand"`. Capture `pty snapshot --run "$RUN_ID" --name 02-settled`.
- **Open browsing frame without auto-expanding payload.** Run `pty send --run "$RUN_ID" --key ctrl-o` and `pty wait --run "$RUN_ID" --contains "Latest · End" --not-contains "omdsh-verify-tool"`. Capture `pty snapshot --run "$RUN_ID" --name 03-inspect-compact`. The frame opens (`Latest · End`) and keeps tool stdout hidden until selected.
- **Expand readable output, then raw parameters.** Run `pty send --run "$RUN_ID" --key enter` and `pty wait --run "$RUN_ID" --contains "omdsh-verify-tool" --not-contains '"command"'`. Capture `pty snapshot --run "$RUN_ID" --name 04-tool-readable`. Then run `pty send --run "$RUN_ID" --key alt-o` and `pty wait --run "$RUN_ID" --contains '"command"'`. Capture `pty snapshot --run "$RUN_ID" --name 05-tool-raw`.
- **Collapse item, return to tail, and reopen.** Run `pty send --run "$RUN_ID" --key left` and `pty wait --run "$RUN_ID" --contains "Echo marker for verify" --not-contains "omdsh-verify-tool"`. Run `pty send --run "$RUN_ID" --key end` and `pty wait --run "$RUN_ID" --not-contains "Latest · End"`. Run `pty send --run "$RUN_ID" --key ctrl-o` and `pty wait --run "$RUN_ID" --contains "Latest · End"`.
- **Clean exit and mode restoration proof.** Send double `Ctrl+C`: `pty send --run "$RUN_ID" --key ctrl-c`, wait `0.2s`, `pty send --run "$RUN_ID" --key ctrl-c --keep-mark`, then `pty wait-exit --run "$RUN_ID" --timeout 20000`. Capture `pty snapshot --run "$RUN_ID" --name 06-exit --full`. Exit code is `0`, output includes `omdsh --resume session-`, and every mode in `modes` (`bracketedPaste`, `focusReporting`, `mouseTracking`, `kittyKeyboard`, `alternateScreen`, `colorSchemeNotify`) reports `"endsOff": true`.
- **Cleanup and proof check.** Run `.agents/skills/verify-omdsh/scripts/omdsh-verify.mjs cleanup --run "$RUN_ID"`. Confirm `evidenceExists: true` and all six snapshot pairs survive.

## Gotchas

- Always pad the mock LLM `sequence` with extra `"success"` responses after `"tool_call_success"`; running out of mocked responses causes an error the harness retries indefinitely, so the turn never settles and `Ctrl+O` cannot open it.
- `Ctrl+O` on a blank transcript (no completed turns) intentionally does nothing; you must complete a turn first.
- On exit, wait briefly (~150–250 ms) between the first `Ctrl+C` (shows exit confirmation) and the second `Ctrl+C` (exits cleanly with code `0`).
- Rows scrolled above the viewport into native scrollback are immutable by design; assert against live viewport updates since the last action mark.
