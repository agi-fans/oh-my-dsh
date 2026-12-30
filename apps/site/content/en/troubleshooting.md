---
description: Symptom-driven troubleshooting for omdsh startup, doctor checks, sign-in, credentials, keys, mouse and tmux, inline images, queues, MCP OAuth/LSP, and plugin script approval or rollback.
---

# Troubleshooting

Start any investigation with the built-in health check—it catches most runtime, credential, config, and plugin problems in one pass:

```sh
omdsh doctor
```

`omdsh doctor` is read-only: it loads no plugins, starts no server or shell, makes no model request, and modifies no profile. It checks the launch environment layers, Node.js version (`24.22.3+` on the 24.x line or `26.13.1+`), working-directory readability, the platform shell executable lookup, the profile manifest and compatibility records, bundle patches, each plugin entry and DSH peer compatibility, profile/home patch syntax, static MCP/LSP configuration and executable lookup (connections and protocol initialization remain `not-checked`), composition, DeepSeek image-limit configuration, the managed credentials document and POSIX permissions without printing values, `DEEPSEEK_API_KEY` presence (not authenticated), and terminal interactivity/image-protocol detection. Model authentication and live connections are never verified.

Run `omdsh doctor --json` for machine-readable output: one JSON object with `schemaVersion: 1`, `version`, and `checks` entries containing `id`, `status` (`ok`, `failed`, `not-checked`, or `not-configured`), `summary`, and optional `remedy`. It prints no ANSI escapes; exit code `0` means no failed checks, `1` means at least one failed check, and `2` means invalid arguments. A passing check or `not-checked` result is not proof that a server or model connection works. Below are fixes organized by symptom.

## 1. Sign-in, credentials, and model errors

### DeepSeek account sign-in opens Desktop or never returns to the terminal
- Running `/login` → **`DeepSeek account`** opens the authorization flow with a local callback URL and finishes on a page containing `login_source=web` (“Authorization complete”). You can close that browser tab once it reports success; omdsh returns automatically.
- If the browser launches DeepSeek Harness Desktop (`login_source=desktop` or missing `login_source`), close that tab and start a fresh `/login` flow from omdsh instead of reusing an old link.
- **Over SSH:** Forward the local callback port printed by omdsh (`ssh -L <port>:127.0.0.1:<port> ...`) so your local browser can reach the remote TUI.

### Saved API key does not take effect, or credential file permission errors
- **Precedence:** The managed credential file wins over the launch environment, project `.env`, and harness-home `.env` (in that order). If an older `DEEPSEEK_API_KEY` export seems to be ignored, a stored `refs:` entry is taking priority; run `/logout` or remove that entry. Conversely, an exported key only acts as a fallback—export it before launching omdsh because the launch environment is snapshotted at startup; `/login` and `/logout` never modify environment variables.
- **Location and permissions:** The file is `$OMDSH_HOME/.credentials.yaml`, falling back to `$DSH_HOME/.credentials.yaml` and then `~/.dsh/.credentials.yaml`. It is **plaintext** versioned YAML, not encrypted. On POSIX it must be readable only by its owner; fix the actual path with `chmod 600 "${OMDSH_HOME:-${DSH_HOME:-$HOME/.dsh}}/.credentials.yaml"`. Windows skips the POSIX mode check. Processes running as your OS user, including the agent’s tools, can read it.
- **`CREDENTIALS_DOCUMENT_INVALID`:** Startup refuses to continue when the document cannot be trusted, reports the file path and a classified issue (invalid YAML syntax with line/column, unsupported document version, invalid `refs`/`records` entry, or unrecognized layout), and never echoes secret values. `omdsh exec --json` returns error code `CREDENTIALS_DOCUMENT_INVALID`; `omdsh doctor` reports the same issue with a remedy. Stored credentials are left untouched—repair the file or move it aside to a backup file to start with an empty store, then verify with `omdsh doctor`. A live reload failure keeps the last good snapshot and logs a warning instead of stopping the process.

### Content refusal (`CONTENT_REFUSED`)
- When DeepSeek refuses a request for policy reasons, the interactive TUI displays the refusal message directly and `omdsh exec --json` returns error code `CONTENT_REFUSED`. Rephrase or trim the triggering input and retry.

## 2. Keyboard, newline, and paste issues

### `Alt+...` inserts characters like `å` or `¥` on macOS
- macOS terminals default `Option` to special characters instead of sending `Alt/Meta`.
- **Fix:** Enable “Use Option as Meta key” in your terminal preferences (iTerm2, Ghostty, WezTerm, Apple Terminal), then verify in `/settings` → **`Terminal` → `Input` → `Keybindings` → `Test keys`**.

### `Shift+Enter` sends the message instead of inserting a newline
- Legacy terminals do not distinguish `Shift+Enter` from `Enter`. Use **`Ctrl+J`** (works everywhere), or switch to a terminal supporting the Kitty keyboard protocol (Kitty, Ghostty, WezTerm, modern iTerm2).

### Multi-line paste submits early, or typing feels slightly delayed
- **Paste protection** uses heuristics to stop unmarked multi-line pastes from submitting prematurely. If it interferes with your terminal, turn it off under `/settings` → **`Terminal` → `Input`**; terminals that support bracketed paste still protect pastes safely.

### `Esc` or `Ctrl+C` behaves oddly in your shell after a crash
- omdsh restores your terminal’s original keyboard mode on exit, `Ctrl+Z`, and external editor handoff. If a hard kill leaves Kitty keyboard mode active, run:

```sh
printf '\033[<u'
```

## 3. Mouse selection, scrollback, colors, and tmux

### Dragging with the mouse does not select text
- `Mouse interaction` defaults to `Auto` so scroll-wheel and click controls work inside omdsh. Hold **`Shift`** (or **`Option`** in some macOS terminals) while dragging for native terminal selection, or set `/settings` → **`Terminal` → `Mouse interaction`** to **`Off`** (`native`) to hand mouse selection completely back to your terminal.
- When in-app selection is enabled, releasing the drag copies automatically unless you disable `Copy on select` (then use `Alt+C` or `Enter`).

### Garbled layout after resizing tmux/screen, or older lines look different when scrolling up
- **Stale screen after resize/reattach:** Press **`Alt+L`** to repaint the live view without clearing scrollback.
- **Why do scrolled-off lines still show older expanded states?** omdsh never rewrites lines that have crossed into native terminal scrollback—they remain immutable snapshots of what appeared at the time. **Only the live view below the latest divider is the current transcript.**

### Missing colors or wrong palette
- `NO_COLOR` or `FORCE_COLOR=0` disables colors unless you explicitly enable colors in `/settings` (which takes effect immediately).
- Apple Terminal falls back to 256 colors due to unreliable truecolor support; export `COLORTERM=truecolor` to force 24-bit color.

## 4. Inline images, sessions, MCP/LSP, and plugins

### Inline image preview does not render (or fails inside tmux)
- Inline previews require Kitty or iTerm2 graphics support (Kitty, Ghostty, WezTerm, Warp, iTerm2). In unsupported terminals, click **`Open`** in the preview to launch your system image viewer.
- Override protocol detection with `OMDSH_IMAGE_PROTOCOL=kitty|iterm2|none`.

### `/resume` does not show yesterday’s session
- `/resume` lists sessions tied to your **current working directory**. Change back to the original project folder, or launch with `omdsh --resume <session-id>`. Use `/resume <query>` inside the original directory to search full session text.

### Queue messages stay paused, or disappear after switching or exiting
- **After an interrupt:** Accepted messages remain in the Harness inbox but can stay paused. Open `/queue` and press **`Alt+Enter`**, or run **`/queue resume`**, to wake them.
- **Recovered entries:** `/queue` labels local recovery entries **`Recovered · review before sending`**. They never send automatically: select one and press **`Alt+R`** to send after confirmation, **`Enter`** to edit first (attachments kept), or recall the latest queued input with **`Alt+Up`** from an empty composer. Switching sessions saves accepted user inbox messages into this local recovery list before the old handle is released; a **normal exit does not**—Harness disposal cancels accepted inbox messages, leaving only unsent drafts and local pending inputs that were never accepted or remain unconfirmed. See [Sessions and recovery](sessions.md#5-pending-messages-while-busy-queueing-steering-and-recovery).

### MCP server shows `waiting-credentials`, `waiting-authorization`, or `failed`
- Open `/mcp` and select the server:
- `waiting-credentials`: Store the missing `${credential:...}` secret in `refs:` of `$OMDSH_HOME/.credentials.yaml` (or supply the environment fallback), then choose **`Restart`** if it does not retry on the credential update.
- `waiting-authorization` (“waiting for authorization”): The OAuth grant is missing, expired, rejected, lacks scope, or no longer matches `url`/client id/scope. Use **`Authorize in browser`** (or **`Re-authorize in browser`**), complete authorization in a browser on the machine running omdsh (forward the local callback port over SSH), and use **`Cancel authorization`** to withdraw a stuck attempt. **`Sign out`** deletes the local grant only and does not revoke tokens remotely. OAuth configuration and stable `oauth.credentialKey` belong on managed Streamable HTTP entries.
- `failed`: Read the error detail, verify the binary with `!which <cmd>`, then run **`Probe`** or **`Restart`**. A cleanup failure retains the row and blocks replacement/probes until omdsh restarts.
- Static `mcp.json` rows do not enable `${credential:...}` template expansion or OAuth; they only expand `${NAME}` from the launch environment at boot. For those features, configure a managed server through `/mcp`/profile settings instead.

### Language server (`lsp`) unavailable
- Verify the language server binary (`typescript-language-server`, `gopls`, `rust-analyzer`, etc.) is on `PATH` and your `lsp.json` is valid, then restart omdsh because the file is read at startup. Check the reported `LSP_*` code and the error-code table in [Language servers](language-servers.md#error-codes).

### Plugin fails to load or its command is missing
- Run `omdsh doctor` and `omdsh --dump-config` to check DeepSeek Harness version compatibility, missing `dsh.bundle.patch`, or duplicate dependencies.
- Remove a broken package with `omdsh plugin remove <package>`, or disable it under `/plugins`.
- In interactive runs, plugin `console` logs are redirected to **`$OMDSH_HOME/omdsh/logs/omdsh.log`** so they never corrupt the TUI—inspect or delete that file anytime. Plugin package operations keep diagnostic logs under **`$OMDSH_HOME/profiles/omdsh/.plugin-manager/logs/`**.

### Plugin installation asks about dependency scripts, or needs rollback
- When pnpm blocks a dependency’s build/install scripts, the failed installation reports the pending package keys and `/plugins` offers **`Allow scripts and retry`**. Approval persists by recorded package key in the profile’s `pnpm-workspace.yaml`, runs scripts with your user permissions, and cannot override an existing denial or wildcard rule. Only currently pending names can be approved.
- A failed or cancelled package installation restores the profile’s `package.json` and `pnpm-lock.yaml`; files pnpm already downloaded under `node_modules` or its store may remain. A failed update also restores the previously installed version when possible; if restoration fails, the package may be left uninstalled. A bundle that installs successfully but fails to activate keeps the saved dependency and selection, and can then be disabled or removed. Check `omdsh doctor` and the plugin-manager logs before retrying.

### Interrupting, exiting, and piped runs
- **Interrupt vs. exit:** While busy, `Esc` or `Ctrl+C` (on an empty input box) interrupts only the active turn. At idle, press **`Ctrl+C` twice** (or `Ctrl+D` when empty) to exit and print `omdsh --resume <session-id>`.
- **Stuck background job or missed prompt:** Check `/jobs` to stop runaway commands or `/questions` for pending questions.
- **Non-TTY / CI usage:** When stdin or stdout is not a TTY, omdsh switches to line-oriented append-only output. For scripts and CI, prefer `omdsh exec --json`—see [Command line](cli.md).
- **`omdsh exec --json` failures:** A run that ends without completion returns `outcome: failed` with `error.code: RUN_INCOMPLETE` and exit code `1` (for example, a turn stopped for a non-completion reason); inspect the session or resume it interactively. `MAX_TOKENS` also exits `1`. `REQUIRES_INPUT` exits `3` when a human decision is needed, and `CANCELLED` exits `130` after interruption. Invalid credentials return `CREDENTIALS_DOCUMENT_INVALID`.

## Related

- [Command line](cli.md) — `omdsh doctor`, `omdsh exec`, and environment variables
- [Sessions and recovery](sessions.md) — local file paths, queue recovery, and legacy log compatibility
- [Permissions and safety](permissions.md) — access levels, approvals, and credential security
- [Settings](settings.md) — mouse, theme, notifications, and keybindings
