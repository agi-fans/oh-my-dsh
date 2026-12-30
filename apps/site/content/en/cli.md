---
description: Complete omdsh CLI reference — flags, configuration and credential precedence, omdsh doctor checks, omdsh exec --json events and errors, plugin CLI, shell completions, pipe mode, and environment variables.
---

# Command line

Running `omdsh` launches the interactive TUI by default. Subcommands handle read-only health checks (`doctor`), machine-readable scripting (`exec --json`), plugin management (`plugin`), and shell completions (`completions`).

## Usage

```text
omdsh [options] [prompt...]
omdsh doctor [--json]
omdsh exec --json [--model <route>] [--provider <route>] [--resume <id>] [--] [prompt...]
omdsh plugin add|update|remove|list [args...]
omdsh completions bash|zsh|fish
```

Positional prompt arguments launch omdsh and submit the joined text as the first message. In `exec`, omitting the prompt or passing `-` reads one UTF-8 prompt from `stdin` through EOF (up to 8 MiB); `--` ends option parsing so prompts beginning with `-` can be passed. In the interactive entry point, `--resume` cannot be combined with a positional prompt, and `--dump-config` cannot be combined with a prompt or `--resume`. Legacy sessions needing format migration must be opened once interactively with `/resume` before `exec` or `--resume` can use them.

## Options

| Option | Effect |
|---|---|
| `--model <route>` | Model for this run. Writes `OMDSH_MODEL` into the process environment before boot, overriding environment layers; the `agent-default-model` row defaults to `deepseek-flash`. |
| `--provider <route>` | Provider for this run. Writes `OMDSH_PROVIDER` before boot, overriding environment layers; the `agent-default-model` row defaults to `deepseek-official`. |
| `-r, --resume <session-id>` | Reopen a durable session by ID. |
| `--dump-config` | Print the resolved plugin and config tree and exit. |
| `-h, --help` | Show CLI help. |
| `--version` | Print installed version. |

### Configuration precedence

Configuration has two independent layers, and a Profile patch can override what an environment-driven bundle row produced:

1. **Environment snapshot:** launch process environment > project `.env` (invoking directory) > `$OMDSH_HOME/.env`. `--model` / `--provider` write the process environment before composition, so they outrank both `.env` layers. Only a process-inherited `OMDSH_HOME` selects the trusted `$OMDSH_HOME/.env` layer; setting `OMDSH_HOME` inside a project `.env` guides later Profile and configuration lookups without promoting that directory into a trusted user-home `.env` source.
2. **Composition layers (later layers override earlier rows):** product bundle `@agi-fans/oh-my-dsh` → additional Profile bundles (for example Auto review and Worktrees, plus user-installed bundles) → `$OMDSH_HOME/profiles/omdsh/cordis.patch.yml` → `$OMDSH_HOME/cordis.patch.yml` → `mcp.json` inserts → `lsp.json` inserts.

Bundle rows read environment expressions when mounted (for example `agent-default-model` reads `OMDSH_PROVIDER` / `OMDSH_MODEL`), but the Profile patch is applied **after** the bundle and may replace those rows with explicit values, overriding env-driven settings. Inspect the final tree with `omdsh --dump-config`. Credential lookup is separate and is ordered **stored `.credentials.yaml` file > launch environment > project `.env` > `$OMDSH_HOME/.env`**; `/login` writes the stored file, `/logout` removes only stored entries, and both leave environment variables untouched. Environment-owned credentials are never replaced or removed by `/login`/`/logout`: when the credential is owned by the launch environment or a `.env` file, `/login` refuses to replace it and names the source to change or unset before restarting.

## 1. Diagnostics (`omdsh doctor`)

`omdsh doctor` is a **read-only** health check—it never boots plugins, starts MCP/LSP servers, connects to them, or sends model requests:

```sh
omdsh doctor         # human-readable report
omdsh doctor --json  # machine-readable JSON (schemaVersion: 1)
```

The JSON report has `schemaVersion: 1`, `version`, and `checks`, where each check has `id`, `status`, `summary`, and an optional `remedy`. Each check reports one of four statuses: `ok`, `failed` (with actionable remediation), `not-configured`, or `not-checked`.

Checks cover launch environment layers (`environment`), Node.js version (`node`), working directory readability (`workspace`), platform shell executable lookup (`shell`, `bash` on POSIX or `pwsh` on Windows), Profile manifest (`profile`), compatibility records (`compatibility`), each bundle’s patches and DSH compatibility (`bundle:<n>`), Profile and home patches (`profile-patch`, `home-patch`), native MCP/LSP configuration (`mcp-config`, `lsp-config`), composed rows (`composition`, `composition-coverage`), optional DeepSeek image-limit findings (`deepseek-image-limit`), plugin entry files and DSH peer compatibility (`plugin:<n>`), MCP/LSP server executable lookup (connection/protocol initialization stays `not-checked`), credential file syntax and POSIX owner-only permissions (`credentials` or `default-credentials`), `DEEPSEEK_API_KEY` presence without authentication (`deepseek-env`), model authentication (always `not-checked`), terminal attachment (`terminal`), terminal capabilities (`terminal-capabilities`, checked only interactively), and inline image protocol detection (`terminal-images`).

| Exit code | Meaning |
|---|---|
| `0` | No failed checks |
| `1` | One or more failed checks |
| `2` | Invalid arguments |

An invalid credentials document blocks startup with classified guidance that never echoes secrets; `exec` reports it as `CREDENTIALS_DOCUMENT_INVALID`. Doctor validates the document and POSIX permissions without starting the provider.

## 2. Scripting and CI (`omdsh exec --json`)

`omdsh exec --json` runs one prompt **without opening the TUI or changing terminal modes**, writing line-delimited JSON (NDJSON) protocol events to `stdout` and diagnostics (including plugin console output) to `stderr`. Stdout is reserved before plugin mounting; pending protocol output is bounded to 32 MiB.

`--json` is required. Give the prompt as positional words, or omit it (or pass `-`) to read one UTF-8 prompt from `stdin` through EOF, up to 8 MiB; an empty prompt or a `stdin` prompt on a TTY without a positional prompt exits with invalid input. `--` ends option parsing. Slash commands and `!command` inside an `exec` prompt are treated as plain prompt text.

> `exec` shares stored credentials and DeepSeek account sign-in with the TUI, but does not open a browser login flow—sign in once via `/login` in interactive `omdsh` before using `deepseek-account` models in scripts. An invalid credential document is reported as `CREDENTIALS_DOCUMENT_INVALID`.

### Practical examples (including `jq`)

```sh
# 1. Run a prompt and save the full event stream
omdsh exec --json "Summarize this repository's structure and test commands" > run.ndjson

# 2. Extract only the final assistant answer (or error code) with jq
omdsh exec --json "Check src/auth for unhandled errors" \
  | jq -r 'select(.type == "run.finished") | if .data.error then "ERROR(\(.data.error.code)): \(.data.error.message)" else .data.text end'

# 3. Read a long prompt from stdin (up to 8 MiB); prompt may be omitted or "-"
cat spec.md | omdsh exec --json - > run.ndjson
cat spec.md | omdsh exec --json > run.ndjson

# 4. Continue an existing session
omdsh exec --json --resume <session-id> "Finish the remaining unit tests" > run.ndjson
```

### Sample NDJSON stream

Every line includes `schemaVersion: 1`, a monotonic `sequence`, `type`, and `data` (consumers should ignore unknown event types), ending with one `run.finished`:

```json
{"schemaVersion":1,"sequence":1,"type":"run.started","data":{"app":"omdsh","version":"0.36.0"}}
{"schemaVersion":1,"sequence":2,"type":"session.created","data":{"sessionId":"session-abc123","model":"deepseek-flash","cwd":"/path/to/repo"}}
{"schemaVersion":1,"sequence":3,"type":"assistant.message","data":{"sessionId":"session-abc123","root":true,"eventSequence":7,"time":1767000000000,"turn":1,"step":1,"message":{"role":"assistant","content":[{"type":"text","text":"This repository contains two packages..."}]}}}
{"schemaVersion":1,"sequence":4,"type":"run.finished","data":{"outcome":"completed","exitCode":0,"sessionId":"session-abc123","text":"This repository contains two packages..."}}
```

- `session.created` carries `{sessionId, model, cwd}`; resuming emits `session.resumed` with the same identity fields instead of `session.created`.
- Complete event types: `run.started`, `session.created`, `session.resumed`, `assistant.stream` (`sessionId`, `root`, `frame`), `assistant.message` (identity plus `root`, `eventSequence`, `time`, `turn`, `step`, `message`, optional `usage`/`interrupted`), `turn.started`/`turn.finished`, `step.started`/`step.finished`, `tool.started`/`tool.finished`, `tool.ptc_result`, `approval.asked`/`approval.decided`, `delegation.catalog`/`delegation.descriptor`, `input.required` (`kind: "approval" | "question"` plus `data`), and the final `run.finished`. Child subagent events carry `root: false` and their own `sessionId`.
- `run.finished.data.text` holds the latest committed root assistant reply from this run; `data.sessionTotals` reports cumulative root-session usage (including earlier turns on `--resume`, excluding child subagent bills). `run.finished.data.error` is `{code, message}` on failure.
- If unattended execution hits an approval or user question, `exec` emits `input.required` and exits safely with code `3` (**never fabricating answers or silently widening access**); resume interactively with `omdsh --resume <session-id>` to answer.

### `exec` exit codes and error codes

| Exit code | Meaning |
|---|---|
| `0` | Completed |
| `1` | Boot, execution, output, or shutdown failure (including hitting max tokens or a broken stdout pipe) |
| `2` | Invalid arguments or input (e.g. > 8 MiB stdin, empty prompt, or missing `--json`) |
| `3` | Human approval or answer required (`REQUIRES_INPUT`) |
| `129` / `130` / `143` | Interrupted by `SIGHUP` / `SIGINT` (or Windows `SIGBREAK`) / `SIGTERM` |

Common `run.finished.data.error.code` values:

- `CONTENT_REFUSED` — provider refused the request under content policy.
- `REQUIRES_INPUT` — paused for human approval or question (exit code `3`).
- `MAX_TOKENS` — stopped at the output token limit before completion.
- `RUN_INCOMPLETE` — execution ended without a completed turn (for example `turn/end` with another reason and no provider error).
- `CANCELLED` — cancelled by signal.
- `CREDENTIALS_DOCUMENT_INVALID` — the managed `.credentials.yaml` file is invalid and blocked startup; guidance names the file and issue without echoing secrets.
- `INVALID_INPUT`, `BOOT_FAILED`, `RUN_FAILED`, `RUNTIME_FAILED` — invalid input, boot error, execution failure, or runtime/cleanup failure.
- `SHUTDOWN_TIMEOUT` — cleanup exceeded the 5-second grace period.

Provider or agent errors can also surface their own code in `data.error.code` when a turn ends with an error record.

## 3. Plugin CLI, shell completions, and pipe mode

- **Plugin management:** `omdsh plugin <args...>` is a thin `pnpm` forwarder inside `$OMDSH_HOME/profiles/omdsh` (after first-use initialization). `add` installs a package name/version, local path, tarball, or Git URL (`git+…`, `github:…`); `remove` removes one; `update` and `list` work as expected; any other `pnpm` verb is forwarded. Filesystem specs (`./path`, `../path`, `file:…`, `link:…`) are rewritten relative to the invoking directory—a missing `./path` walks parent directories with a notice, a missing `..` path fails with exit `2`, and `pnpm` must be on `PATH` (missing exits `127`). Read-only verbs such as `list`, `why`, `outdated`, `audit` (without `--fix`), `licenses`, `view`/`info`, and `root` avoid initializing or mutating the Profile.
- **Compatibility checks and rollback:** After a mutating command, `omdsh plugin` reconciles `dsh.profile.bundles` against packages that declare `dsh.bundle` (the product bundle stays first and is never removed). It rejects packages whose `engines.dsh` or DSH peers disagree with the shipped runtime, whose `@agi-fans/dsh-tui` peer is incompatible, or that would nest a conflicting DSH core dependency. A newly added incompatible package is rolled back with `pnpm remove`; an incompatible upgrade or other Profile mutation restores the previous manifest/lockfile and reinstalls. Dependencies that declare no `dsh.bundle` stay installed as plain dependencies with a warning.
- **Build scripts and Git plugins:** Git-hosted plugins commonly build through a `prepare` script, which `pnpm` blocks until allowed. The failure message tells you to add the exact key `pnpm` prints under `allowBuilds` in the Profile’s `pnpm-workspace.yaml` and re-run. **Restart omdsh after command-line package operations**; `/plugins` can apply changes inside the running Profile with cancellation and explicit results.
- **Shell completions** (local only; never starts the TUI or accesses the network):

```sh
eval "$(omdsh completions zsh)"   # bash and fish are also supported
```

- **Plain pipe mode (non-TTY limits):** Running plain `omdsh` when `stdin` or `stdout` is not a TTY switches to line-oriented readline input and plain append-only output. Each input line is one submission; prompts accept an option number, label, or value (comma-separated for multi-select), and an empty line cancels unless the prompt is skippable. There is no raw-mode key handling, mouse reporting, full-screen overlay, autocomplete, external editor, image paste, draft/pending-input persistence, or terminal title/progress protocol output. Settled blocks print once with full tool bodies. Session and command semantics stay the same, but approvals/questions are answered as text lines. For reliable automation and structured results, prefer `omdsh exec --json`.

## 4. Environment variables

| Variable | Effect |
|---|---|
| `DEEPSEEK_API_KEY` | DeepSeek API key. It is a fallback when the managed credential store has no stored value; `/login` and `/logout` never modify environment variables, and `/login` refuses to replace a non-writable environment-owned credential. |
| `DEEPSEEK_BASE_URL` | Custom DeepSeek-compatible endpoint URL. |
| `OMDSH_MODEL`, `OMDSH_PROVIDER` | Bundle defaults for the default model and provider (lower priority than `--model` / `--provider`; a Profile patch can override the env-driven `agent-default-model` row). |
| `OMDSH_HOME` (fallback `DSH_HOME` → `~/.dsh`) | Root directory for sessions, settings, credentials, Skills, MCP/LSP configs, drafts, recovery, and plugins. |
| `DSH_AGENTS_HOME` (fallback `~/.agents`) | Shared agents configuration root read by instruction and Skill discovery (for example `AGENTS.md` and shared Skills); whitespace-only values are treated as unset. |
| `OMDSH_PERMISSION_MODE` | Initial access level: `read-only`, `workspace-write` (default), or `danger-full-access`. |
| `OMDSH_IMAGE_PROTOCOL` | Override inline image protocol detection: `kitty`, `iterm2`, or `none`. |
| `VISUAL`, `EDITOR` | Default external editor candidates for `Ctrl+X` and file preview `E`. |
| `NO_COLOR`, `FORCE_COLOR=0`, `COLORTERM` | Disable colors or force 24-bit color (`COLORTERM=truecolor`). |
| `DSH_TELEMETRY_DISABLED` | Disable runtime telemetry reporting. |
| `OMDSH_ACP_COMMAND`, `OMDSH_ACP_ARGS` | Custom command and arguments for `subagent_isolated` ACP child processes. The command defaults to `dsh`; arguments default to `--profile acp` and are split on literal spaces (no shell-style quoting, so keep each argument single-token). ACP children boot an isolated home under `$OMDSH_HOME/acp-child`. |

## Related

- [Troubleshooting](troubleshooting.md) — `omdsh doctor` and common failure fixes
- [Sessions and recovery](sessions.md) — `--resume` and local storage paths
- [Permissions and safety](permissions.md) — access levels behind `OMDSH_PERMISSION_MODE`
- [Plugins and integrations](plugins.md) — `/plugins` and Profile plugin management
