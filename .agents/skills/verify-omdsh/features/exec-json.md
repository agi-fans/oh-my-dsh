# Headless JSON execution

`omdsh exec --json` runs a single prompt without opening the TUI or changing terminal modes, streams versioned NDJSON protocol events to `stdout`, persists a durable session under `$OMDSH_HOME/sessions/`, and supports continuing that session with `--resume`.

## Sub-features

- `exec-positional` executes a positional prompt and emits `run.started`, `session.created`, `assistant.message`, and `run.finished` with exit code `0`.
- `exec-stdin` reads a UTF-8 prompt from `stdin` (with `-` or omitted prompt) and emits the same NDJSON lifecycle.
- `exec-resume` continues an existing session ID with `--resume <session-id>`, emitting `session.resumed` and cumulative `sessionTotals`.
- `exec-invalid-input` rejects missing `--json` or empty prompt input with exit code `2` and no partial session creation.
- `exec-durable-log` writes a readable durable JSONL session file under `$OMDSH_HOME/sessions/`.

## How to get to it (user POV)

- Run `omdsh exec --json "<prompt>"` in a terminal or CI script.
- Pipe stdin into `omdsh exec --json -` or `omdsh exec --json`.
- Continue a previous session with `omdsh exec --json --resume <session-id> "<prompt>"`.

## Driving it with omdsh-verify

Preconditions:

- `pnpm build` has produced `apps/omdsh/lib/bin.js`.
- Run initialized with a 3-turn mock LLM sequence and disabled title LLM: `RUN_ID="exec-$(date +%s)" && .agents/skills/verify-omdsh/scripts/omdsh-verify.mjs init --run "$RUN_ID" --mock-config '{"sequence":["success","success","success"],"successText":"hello from exec","chunkSize":16,"chunkDelayMs":10}' --patch $'- id: agent-preset-registry\n  config:\n    default: code\n- id: session-title-llm\n  disabled: true\n'`.
- `.agents/skills/verify-omdsh/scripts/omdsh-verify.mjs doctor --run "$RUN_ID"` exits `0` with `"healthy": true`.

- **Positional prompt.** Run `.agents/skills/verify-omdsh/scripts/omdsh-verify.mjs cli --run "$RUN_ID" --capture exec-positional -- exec --json "summarize workspace"`. Exit code is `0`; stdout lines are valid JSON with `schemaVersion: 1`, monotonic `sequence`, `session.created`, `assistant.message`, and `run.finished` containing `"outcome":"completed"` and `"text":"hello from exec"`.
- **Extract session ID and verify durable side effect.** Extract `sessionId` from `/tmp/omdsh-verify-evidence/$RUN_ID/exec-positional.stdout.txt` (`session.created.data.sessionId`) and verify a matching session file exists under `/tmp/omdsh-verify-$RUN_ID/home/sessions/`. The session directory is non-empty and contains the durable log for `sessionId`.
- **Resume existing session.** Run `.agents/skills/verify-omdsh/scripts/omdsh-verify.mjs cli --run "$RUN_ID" --capture exec-resume -- exec --json --resume "$SESSION_ID" "follow-up check"`. Exit code is `0`; stdout emits `session.resumed` (not `session.created`) with the same `sessionId` and ends with `run.finished` (`"outcome":"completed"`).
- **Stdin prompt.** Run `.agents/skills/verify-omdsh/scripts/omdsh-verify.mjs cli --run "$RUN_ID" --capture exec-stdin --stdin $'prompt from stdin\n' -- exec --json -`. Exit code is `0`; stdout emits a new `session.created` and `run.finished` with `"text":"hello from exec"`.
- **Invalid input rejection.** Run `.agents/skills/verify-omdsh/scripts/omdsh-verify.mjs cli --run "$RUN_ID" --allow-nonzero --capture exec-invalid -- exec "missing json flag"`. Exit code is `2` and stderr reports `omdsh: exec requires --json`.
- **Cleanup and proof check.** Run `.agents/skills/verify-omdsh/scripts/omdsh-verify.mjs cleanup --run "$RUN_ID"`. Output reports `"evidenceExists": true` and lists `exec-positional.json`, `exec-resume.json`, `exec-stdin.json`, and `exec-invalid.json` alongside their `.stdout.txt` files.

## Gotchas

- `exec` treats slash commands and `!command` inside the prompt as plain text, not TUI commands.
- Always pass `--patch` with `session-title-llm` disabled (or pad the mock `sequence`) so background session-title generation does not consume an extra response from the mock LLM queue.
- Running `omdsh exec --json` without a positional prompt on an interactive TTY exits `2` (`INVALID_INPUT`); always pipe stdin or pass `--stdin` when testing the stdin entry point.
- Unattended execution exits `3` (`REQUIRES_INPUT`) if a tool requires human approval; `exec` intentionally never fabricates approvals.
