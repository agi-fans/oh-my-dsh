# Composer shell and paste safety

Typing `!command` deliberately in an empty composer runs a local command inside an inline transcript shell card backed by a persistent owner-scoped shell without invoking the LLM, while bracketed paste containing a leading `!` stays ordinary draft text so accidental pastes never execute shell commands.

## Sub-features

- `paste-literal-bang` keeps bracketed paste starting with `!` in the composer draft without executing it or starting an LLM turn.
- `shell-card-inline` runs a typed `!command` into an inline transcript card (`$ <command>`) that settles in place and leaves the composer ready.
- `shell-persistent-env` preserves environment variables set in one `!` command for the next `!` command in the same session.
- `shell-interrupt` interrupts a long-running `!` command with `Ctrl+C` without terminating `omdsh` or starting a model turn.

## How to get to it (user POV)

- Paste text beginning with `!` into the composer using terminal bracketed paste (must stay a draft).
- Type `!echo hello` in an empty composer and press `Enter` to run locally (or `!!echo hello` to also share output with the model).
- Press `Ctrl+C` while a `!command` is running to interrupt the shell command and return to the composer.

## Driving it with omdsh-verify

Preconditions:

- `pnpm build` has produced `apps/omdsh/lib/bin.js`.
- Run initialized without a mock server (proving no LLM endpoint is required): `RUN_ID="shell-$(date +%s)" && .agents/skills/verify-omdsh/scripts/omdsh-verify.mjs init --run "$RUN_ID" --no-mock`.
- `.agents/skills/verify-omdsh/scripts/omdsh-verify.mjs doctor --run "$RUN_ID"` exits `0` with `"healthy": true`.

- **Start TUI with unreachable LLM URL.** Run `.agents/skills/verify-omdsh/scripts/omdsh-verify.mjs pty start --run "$RUN_ID" --cols 100 --rows 30 --env DEEPSEEK_API_KEY=sk-shell-only --env DEEPSEEK_BASE_URL=http://127.0.0.1:9/v1`, then wait for `Into the Unknown` and `Ask anything`.
- **Bracketed paste safety.** Run `pty send --run "$RUN_ID" --paste "!echo PASTE_SHOULD_NOT_RUN"` and `pty wait --run "$RUN_ID" --contains "PASTE_SHOULD_NOT_RUN"`. Capture `pty snapshot --run "$RUN_ID" --name 01-pasted-draft`. Clear the draft with `pty send --run "$RUN_ID" --key ctrl-c` and wait `0.6s` (so the clear is not paired with a later `Ctrl+C` exit). Output shows the pasted text in the draft without `$ echo PASTE_SHOULD_NOT_RUN` or `Deep Driving`.
- **Run inline shell card and set persistent state.** Run `pty send --run "$RUN_ID" --text "!export OMDSH_VERIFY_VAL=SHELL_PERSIST_OK"` and `pty send --run "$RUN_ID" --key enter --keep-mark`. Wait with `pty wait --run "$RUN_ID" --contains "$ export OMDSH_VERIFY_VAL=SHELL_PERSIST_OK"`. Capture `pty snapshot --run "$RUN_ID" --name 02-shell-export`.
- **Read back persistent state in a second shell card.** Run `pty send --run "$RUN_ID" --text '!echo "VAL=$OMDSH_VERIFY_VAL"'` and `pty send --run "$RUN_ID" --key enter --keep-mark`. Wait with `pty wait --run "$RUN_ID" --contains "VAL=SHELL_PERSIST_OK"`. Capture `pty snapshot --run "$RUN_ID" --name 03-shell-persist`.
- **Interrupt a long-running shell command.** Run `pty send --run "$RUN_ID" --text '!node -e "setInterval(()=>{},1000)"'` and `pty send --run "$RUN_ID" --key enter --keep-mark`. Wait for `$ node -e` to render, then send `pty send --run "$RUN_ID" --key ctrl-c`. Confirm the composer stays usable by running `!echo AFTER_INTERRUPT` and waiting for `AFTER_INTERRUPT`. Capture `pty snapshot --run "$RUN_ID" --name 04-shell-interrupt`.
- **Clean exit.** Wait `0.6s`, send double `Ctrl+C` (with `0.2s` pause), run `pty wait-exit --run "$RUN_ID"`. Exit code is `0`, `Deep Driving` never appeared, and all terminal modes end off.
- **Cleanup and proof check.** Run `.agents/skills/verify-omdsh/scripts/omdsh-verify.mjs cleanup --run "$RUN_ID"`. Confirm `evidenceExists: true` and snapshots survive.

## Gotchas

- `Ctrl+C` clears a non-empty draft before acting as an interrupt or exit confirmation; wait >500 ms after clearing a draft so a subsequent `Ctrl+C` is not misread as the second gesture of double `Ctrl+C` exit.
- On Windows, the host mounts `pwsh` instead of `bash`, so use PowerShell variable syntax (`$env:OMDSH_VERIFY_VAL='...'` / `Write-Output $env:OMDSH_VERIFY_VAL`) when running this recipe on Windows.
- Inline `!` cards settle directly in the transcript without opening a separate full-screen reader; do not wait for legacy `Terminal · Composer shell` overlay text.
