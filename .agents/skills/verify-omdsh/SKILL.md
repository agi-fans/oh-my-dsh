---
name: verify-omdsh
description: Drive the real built oh-my-dsh (omdsh) TUI coding agent and CLI subcommands (exec --json, doctor --json, completions, --resume) in isolated PTY and subprocess runs, capture verifiable transcript and side-effect evidence, and clean up safely. Use whenever you need to prove user-facing omdsh behavior end to end rather than relying only on unit tests.
---

# Verify omdsh

Drive the real built `omdsh` application (`apps/omdsh/lib/bin.js` + `@agi-fans/dsh-tui`) through its user-facing terminal and CLI surfaces, capture reproducible proof, and leave the workspace and process table clean.

- **Primary surface:** `omdsh` interactive TUI (keyboard, mouse, slash commands, `!` shell cards, overlays, session tree, settings, resume) and its non-interactive CLI subcommands (`omdsh exec --json`, `omdsh doctor --json`, `omdsh --dump-config`, `omdsh completions`, `omdsh plugin`).
- **Secondary surface (not driven by this skill):** `apps/site`, the Astro documentation site (`pnpm docs:dev` / `pnpm docs:preview`).
- **Isolation:** Multiple runs can execute side by side without interfering. Each `--run <id>` gets its own `/tmp/omdsh-verify-<id>/home` (`OMDSH_HOME`), disposable `/tmp/omdsh-verify-<id>/workspace`, ephemeral `127.0.0.1:0` mock LLM port (when enabled), and dedicated Unix socket (`pty.sock`). Starting a second PTY against the same `--run <id>` is refused so a live terminal session is never double-driven.

Read [`features/README.md`](features/README.md) before driving a feature.

## Launch

Build the workspace packages once from the repository root whenever source files changed:

```sh
pnpm build
```

Then initialize an isolated verification run with the shipped helper `.agents/skills/verify-omdsh/scripts/omdsh-verify.mjs`. Choose a unique `--run <id>` (for example `RUN_ID="run-$(date +%s)"`).

For a keyless deterministic run backed by the repo's published `@deepseek-ai/dsh-llm-mock-server` (which speaks the real Messages HTTP wire format at `DEEPSEEK_BASE_URL`):

```sh
.agents/skills/verify-omdsh/scripts/omdsh-verify.mjs init \
  --run "$RUN_ID" \
  --mock-config '{"sequence":["success","success"],"successText":"hello from omdsh","chunkSize":16,"chunkDelayMs":10}' \
  --patch $'- id: agent-preset-registry\n  config:\n    default: code\n- id: session-title-llm\n  disabled: true\n'
```

For a run that needs no LLM calls (or that deliberately tests invalid credentials / offline UI):

```sh
.agents/skills/verify-omdsh/scripts/omdsh-verify.mjs init --run "$RUN_ID" --no-mock
```

Because `omdsh` is a short-lived CLI/TUI rather than a shared daemon, launch each interactive drive in its own isolated `node-pty` session:

```sh
.agents/skills/verify-omdsh/scripts/omdsh-verify.mjs pty start --run "$RUN_ID" --cols 100 --rows 30
.agents/skills/verify-omdsh/scripts/omdsh-verify.mjs pty wait --run "$RUN_ID" --contains "Into the Unknown" --timeout 30000
.agents/skills/verify-omdsh/scripts/omdsh-verify.mjs pty wait --run "$RUN_ID" --regex "deepseek-flash · (?:off|high|max)" --timeout 30000 --full
```

**Ready means usable, not merely spawned:**

- `init` returns JSON with `home`, `workspace`, `evidenceDir`, and (when mocked) a bound `mockBaseUrl` and `mockPid`.
- Interactive TUI is ready only after both the startup header (`Into the Unknown`) and the footer model/effort state (`deepseek-flash · off|high|max` or composer placeholder `Ask anything`) render.
- When running `apps/omdsh/lib/bin.js` directly outside the helper in a workspace checkout, set `NODE_PATH="$PWD/node_modules/.pnpm/node_modules"` so `@deepseek-ai/dsh-app-boot` resolves the `@agi-fans/oh-my-dsh` product bundle from the pnpm store. The helper sets this automatically and strips outer `OMDSH`, `TMUX`, `TMUX_PANE`, `HERDR_*`, and `HC_*` variables plus sets `LC_ALL=C` for deterministic English UI labels.

Always finish (including after failed attempts) with the **Cleanup** command below.

## Doctor

Run this read-only health check immediately after `init` and whenever anything behaves unexpectedly:

```sh
.agents/skills/verify-omdsh/scripts/omdsh-verify.mjs doctor --run "$RUN_ID"
```

`doctor` verifies without modifying any state or starting plugins/LLM calls:

1. `apps/omdsh/lib/bin.js` exists and reports the version matching `apps/omdsh/package.json` plus current `git rev-parse --short HEAD`.
2. `omdsh doctor --json` inside the run's isolated `OMDSH_HOME` exits `0` with zero failed checks (`node`, `workspace`, `shell`, `bundle:0` for `@agi-fans/oh-my-dsh`, `composition`, and all bundled plugins checked).
3. Any mock LLM server or PTY daemon started by this run is still alive and responding on its own socket/PID.

Exit code `0` (`"healthy": true`) means the instance is worth driving. Do not drive a run whose `doctor` fails.

## Drive

Use the helper script for step-by-step control over both non-interactive CLI subcommands and interactive PTY sessions. Follow the concrete recipes in [`features/`](features/README.md).

### Driving CLI subcommands (`exec --json`, `doctor --json`, `completions`, `--dump-config`)

```sh
.agents/skills/verify-omdsh/scripts/omdsh-verify.mjs cli \
  --run "$RUN_ID" \
  --capture exec-hello \
  -- exec --json "say hello"
```

- Pass `--stdin "prompt text\n"` to pipe stdin to `omdsh exec --json -` or plain pipe mode.
- Pass `--allow-nonzero` when verifying an expected failure exit code (such as exit `2` for invalid `exec` arguments) while still capturing proof.
- Pass `--env KEY=VALUE` to override environment variables for a single invocation without mutating the run state.

### Driving the interactive TUI (real `node-pty`)

```sh
# 1. Submit text + Enter (advances the output mark automatically before writing)
.agents/skills/verify-omdsh/scripts/omdsh-verify.mjs pty send --run "$RUN_ID" --text "call a tool"
.agents/skills/verify-omdsh/scripts/omdsh-verify.mjs pty send --run "$RUN_ID" --key enter --keep-mark

# 2. Wait for stable rendered handles, never fixed sleeps
.agents/skills/verify-omdsh/scripts/omdsh-verify.mjs pty wait --run "$RUN_ID" --contains "Ctrl+O to expand" --timeout 30000

# 3. Capture action log + clean output + terminal mode balance counts
.agents/skills/verify-omdsh/scripts/omdsh-verify.mjs pty snapshot --run "$RUN_ID" --name settled-run

# 4. Send navigation/control keys (enter, esc, kitty-esc, ctrl-c, ctrl-o, ctrl-u, ctrl-r, up, down, left, right, end, pgup, pgdn, alt-a, alt-b, alt-d, alt-i, alt-l, alt-o, alt-q, alt-s, alt-v)
.agents/skills/verify-omdsh/scripts/omdsh-verify.mjs pty send --run "$RUN_ID" --key ctrl-o
.agents/skills/verify-omdsh/scripts/omdsh-verify.mjs pty wait --run "$RUN_ID" --contains "Latest · End"

# 5. Send bracketed paste verbatim
.agents/skills/verify-omdsh/scripts/omdsh-verify.mjs pty send --run "$RUN_ID" --paste "!echo PASTE_SHOULD_NOT_RUN"

# 6. Resize the terminal
.agents/skills/verify-omdsh/scripts/omdsh-verify.mjs pty resize --run "$RUN_ID" --cols 80 --rows 20

# 7. Clean idle exit (double Ctrl+C) and assert terminal mode restoration
.agents/skills/verify-omdsh/scripts/omdsh-verify.mjs pty send --run "$RUN_ID" --key ctrl-c
sleep 0.2
.agents/skills/verify-omdsh/scripts/omdsh-verify.mjs pty send --run "$RUN_ID" --key ctrl-c --keep-mark
.agents/skills/verify-omdsh/scripts/omdsh-verify.mjs pty wait-exit --run "$RUN_ID" --timeout 20000
```

Prefer stable UI handles over coordinates or tab order: `Into the Unknown`, `Ask anything`, `Ctrl+O to expand`, `Latest · End`, `Settings`, `Session Tree`, `Alt+A archive`, `Resume this session with:`, `omdsh --resume session-`.

### Existing repository smoke suites (broad regression sweeps)

When you also want the repo's full scripted PTY/happy-path sweeps, run:

```sh
pnpm smoke:happy     # keyless mock-LLM pipe-mode happy path
pnpm smoke           # full PTY suite (pty-smoke, pty-modes-smoke, pty-inspect-smoke)
pnpm smoke:interrupt # streaming Ctrl+C latency under dense reasoning burst
```

## Evidence

Proof artifacts are stored under `/tmp/omdsh-verify-evidence/<run-id>/` (or the path passed to `init --evidence-dir <dir>`), which is strictly outside the scratch run directory `/tmp/omdsh-verify-<run-id>/` so cleanup never deletes proof.

Apply these proof standards on every verification run:

- **Real user path only:** Exercise the shipped `omdsh` CLI or interactive PTY entry point (`apps/omdsh/lib/bin.js`). Never call internal TUI state setters or private plugin methods as a substitute for user actions.
- **Action plus resulting state:** Capture snapshots or CLI records before and after key transitions (for example: submitted prompt -> settled turn -> expanded `Ctrl+O` tool card -> clean exit), not only a final screen. Each `pty snapshot` records the ordered action log alongside clean output and terminal-mode counters.
- **Verify side effects on disk and terminal state:** Confirm durable files written under `$OMDSH_HOME` (`sessions/*.jsonl`, `omdsh/session-library.json`, `omdsh/drafts/<sha256>/draft.json`), exit codes, and balanced terminal modes (`bracketedPaste`, `focusReporting`, `mouseTracking`, `kittyKeyboard`, `alternateScreen`, `colorSchemeNotify` all ending off).
- **Production-boundary mocks only:** Keyless runs replace only the external HTTP model endpoint at `DEEPSEEK_BASE_URL` using `@deepseek-ai/dsh-llm-mock-server`. Never claim a mock-server run proves live DeepSeek provider authentication or remote model quality; disclose whether a mock server or real provider ran.
- **Verify what read-only/keyless modes actually skip:** When running `omdsh doctor --json` or a mock-backed flow, inspect the output and `$OMDSH_HOME` to confirm no unexpected files, credentials, or external network requests were created (`model-auth` stays `not-checked` in `doctor`, and `DEEPSEEK_BASE_URL` points exclusively to `127.0.0.1`).

## Cleanup

Tear down every run after completing or failing verification:

```sh
.agents/skills/verify-omdsh/scripts/omdsh-verify.mjs cleanup --run "$RUN_ID"
```

Cleanup behavior:

- Stops **only** the exact PIDs recorded in `/tmp/omdsh-verify-<run-id>/state.json` (`ptyChildPid`, `ptyDaemonPid`, `mockPid`) via `SIGTERM` then `SIGKILL` if needed. Never kills processes by name (`pkill`/`killall`).
- Removes `/tmp/omdsh-verify-<run-id>/` (disposable `OMDSH_HOME`, owned `workspace/`, socket, and state file). If you passed an existing `--workspace <dir>`, it is not deleted.
- **Preserves** `/tmp/omdsh-verify-evidence/<run-id>/` and prints `evidenceExists: true` plus the list of surviving artifact files. Confirm those files exist after cleanup before reporting success.

## Helpers

`.agents/skills/verify-omdsh/scripts/omdsh-verify.mjs` (executable Node.js ESM script, no external binaries required beyond Node.js and repo `pnpm install`):

| Subcommand | Purpose |
|---|---|
| `init --run <id> [--workspace <dir>] [--evidence-dir <dir>] [--mock-config <json> \| --no-mock] [--patch <yaml>]` | Create isolated scratch home/workspace/evidence dirs, write optional `cordis.patch.yml`, and optionally start a bound `@deepseek-ai/dsh-llm-mock-server`. |
| `doctor --run <id>` | Read-only check of built `apps/omdsh/lib/bin.js`, `omdsh doctor --json` (zero failed checks), and owned mock/PTY liveness. |
| `cli --run <id> [--capture <name>] [--stdin <text>] [--env K=V] [--allow-nonzero] [--timeout <ms>] -- <args...>` | Run a non-interactive `omdsh` command in the isolated environment and save structured JSON + stdout/stderr evidence. |
| `pty start --run <id> [--cols 100] [--rows 30] [--no-color] [--env K=V] -- [args...]` | Launch `omdsh` inside a detached `node-pty` daemon listening on `pty.sock`. Refuses to double-drive an active run. |
| `pty send --run <id> (--text <str> \| --key <name> \| --paste <str>) [--keep-mark]` | Send text, named key sequence, or bracketed paste to the live PTY and record the action. |
| `pty wait --run <id> [--contains <str>] [--not-contains <str>] [--regex <pat>] [--timeout 30000] [--full]` | Poll ANSI-stripped output since the last mark (or full buffer with `--full`) until the condition matches. |
| `pty resize --run <id> --cols <n> --rows <n>` | Resize the live PTY and advance the mark. |
| `pty snapshot --run <id> --name <label> [--full]` | Save action log, clean transcript, exit state, and terminal mode balance counts to `<evidenceDir>/<label>.{json,txt}`. |
| `pty wait-exit --run <id> [--timeout 20000]` | Wait for the `omdsh` process in the PTY to exit and return exit code plus mode balance. |
| `cleanup --run <id>` | Kill only PIDs recorded by this run, delete scratch state under `/tmp/omdsh-verify-<id>`, and confirm evidence survives. |
