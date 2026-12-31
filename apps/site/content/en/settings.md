---
description: Complete /settings guide in UI tab order (General, Models, Features, Terminal), including exact labels, defaults, apply timing, status-line densities, and every save location.
---

# Settings

Run `/settings` (alias `/set`) to open the bottom-docked settings panel right above the live status footer—keeping your conversation above and your real status footer below visible the entire time.

- `Tab` / `Shift+Tab` switches tabs; `↑` / `↓` moves focus; `←` / `→` (or `Space` / `Enter` on inline values) changes the selected value; `Enter` also opens a sub-form or configuration page when the row has no inline value.
- Press **`/`** (or start typing) to search across every tab; `Esc` clears search and then closes settings (or returns from a sub-form).
- Press **`Ctrl+R`** when the footer offers reset to restore the selected item’s inherited default. Reset removes only this Profile’s override; the bundle, environment, or deployment default underneath remains.
- Appearance and status-line changes **apply and save immediately**, displaying a brief confirmation on the panel footer without cluttering the transcript. Multi-field forms—Shell, Subagents, Model providers, Web search and fetch—stage changes as a draft until you choose **`Apply`**; leaving a draft with unsaved changes asks before discarding it.
- Secondary settings pages share one hierarchy: a key-value status summary with semantic glyphs and colors at the top, grouped actions with right-aligned state badges, and a muted explanation for the selected row at the bottom. Status stays readable under `NO_COLOR` through text and glyphs.
- The panel always shows the save timing for the selected row in its behavior line: `Profile · Saves immediately`, `Profile · Apply to save`, `Next launch`, `Next turn`, or `New sessions`.

## Five high-impact adjustments

| Goal | Where to change it |
|---|---|
| Trim or expand the status footer live | `Terminal` → `Status line` (updates and underlines items directly on the real footer below) |
| Drag-to-select freely in tmux | `Terminal` → `Input` → `Mouse interaction` → `native` |
| Get pinged when long work finishes or needs approval | `Terminal` → `Notifications` → `unfocused` (Away) |
| Enable per-turn file undo checkpoints | `Features` → `Tools` → `File recovery snapshots` |
| Make `Enter` steer instead of queue while busy | `Terminal` → `Input` → `Send behavior while busy` → `Steer` |

The sections below follow the exact tab order in `/settings`.

---

## 1. General

| Setting | Values | Default | Effect |
|---|---|---|---|
| **UI language** | `Auto` / `English` / `简体中文` | `Auto` | Switches menus, prompts, and settings immediately (`Auto` checks `LC_ALL`, `LC_MESSAGES`, `LANG`). Commands, model names, Agent preset names, plugin and package names, field paths, file contents, and footer metric labels stay in their original form. |
| **Response language** | `Follow UI` / `Auto` / `Simplified Chinese` / `English` | `Follow UI` (new profiles) | Controls the assistant’s prose language starting on the next turn (code, identifiers, and explicit prompt requests always take priority). |
| **Default access** | `Read only` / `Workspace write` / `Full access` | `Workspace write` | Default permission level for new sessions; use `/permission` to change the current session. |
| **Current access** | Same as `/permission` (includes `Auto review`) | Active session | Changes permissions for the current session only. |
| **Default Agent preset** | `Standard` / `PTC` / `Minimal` / `Creator` | `Standard` | Sets the preset for future sessions; use `/agent` to change a blank session without changing this default. |
| **Current session preset** | Preset roster | Active session | Switchable on blank sessions before the first message and on resumed sessions with no recorded preset until the next turn starts; once locked, use `/agent inspect` or `/agent creator`. See [Tools and presets](tools.md). |
| **Current goal** | Edit / pause / resume / clear | None | Manages the active `/goal` objective. |
| **Work steps display** | `Compact steps` / `Standard steps` / `Detailed steps` / `Verbose steps` | `Standard steps` | Controls work-step detail: Compact hides settled thought previews; Detailed and Verbose show thinking expanded inside visible work steps; Verbose never folds completed turns. |
| **When work steps collapse** | `After answer` / `Next message` | `After answer` | Choose when completed turns fold their work steps. |
| **Replies after collapse** | `All replies` / `Final answer only` | `All replies` | When work details are folded, keep every assistant reply or only the turn’s final answer; opening a turn (`Ctrl+O`) still shows every reply. |
| **Performance & usage** | `Compact summary` / `Detailed summary` | `Compact summary` | Detailed shows per-turn token usage at the end of each completed turn; Compact keeps the transcript compact. |
| **File change summary** | `on` / `off` | `on` | Shows per-turn `Changed` summaries in the transcript (turning off keeps `/diff turn` available). |

---

## 2. Models

| Entry | Purpose |
|---|---|
| **Model and reasoning** | Opens `/model` to choose the saved default model and reasoning effort, or press `Ctrl+D` there to change only the current session. |
| **Auxiliary models** | Configures the shared auxiliary model (with live `Automatic` resolution preview), the shared reasoning effort, and per-task overrides for background tasks such as session titles, Timeline reports, and Auto review. Each task can inherit the task default, use the shared auxiliary route, follow the primary model, or pick a specific model and effort; restore inherited defaults from the page or with `Ctrl+R`. |
| **DeepSeek account** | Signs in or out of the shared DeepSeek account, views the profile, recharge and bonus wallet balances, and account notices, or picks the `deepseek-account` route. The shared account grant lives in the managed credential store’s `records`, not in the settings patch. |
| **Sign in / add API key** | Activates a built-in provider and stores its API key in the local credential store, signs in to a provider account flow, or adds a custom API provider. |
| **Sign out / remove key** | Signs out of the shared account, drops a provider profile route, or deletes a locally stored API key or OAuth record. Environment credentials are left untouched. |
| **Endpoints and model lists** | Edits provider base URL, API protocol (`OpenAI Chat Completions`, `OpenAI Responses`, `Anthropic Messages`), model definitions (ID, name, context window, max output, text/image input types—newly added DeepSeek entries default to `text, image`—and reasoning levels including editable `off` API wire values), `pi-ai` **`Compatibility overrides`** (`compat` booleans, enums, integers, and JSON objects at provider or per-model level), or cleans up stale `modelOverrides` for models removed from an installed `pi-ai` catalog. **`Fetch available models`** discovers models from the endpoint and adds them to the draft; custom providers also support display name, protocol, delete, and restore default models. Provider edits are staged until **`Apply`**. |

> Secret inputs are masked and never echoed; leaving an API key blank preserves the existing credential. Native DeepSeek routes require a Messages-compatible endpoint (`baseURL` only—`protocol` is fixed). If another process changes the settings document while a provider or model draft is open, the form offers **`Load latest and keep draft`**.

---

## 3. Features

Organizes curated product capabilities by what you want the agent to do—combining enable/disable switches with each capability's curated options—without exposing raw plugin schemas or bundle internals:

### Tools

- **Shell:** Exposes **`Default timeout`** (used when a command has no explicit timeout; accepts ms, s, m, or h; applies to new commands) and **`Output limit`** (in-memory cap for each output stream, overflow spills to a temporary file; accepts B, KB, KiB, MB, MiB, GB, or GiB). Both are staged until **`Apply`**. Maximum timeout, retained spill-file limit, shutdown grace, and platform executable fields remain under `/plugins` → `Configure plugins` (namespace `bash` or `pwsh`) or in `cordis.patch.yml`.
- **Parallel tool calls:** Maximum parallel-safe tool calls in one step (separate from subagent concurrency and does not change subagent capacity); edits save immediately and apply to subsequent tool batches.
- **Computer use:** Available on macOS and Windows only (off by default in omdsh, even though upstream defaults it on; Linux leaves the rows disabled). Opening the row manages enablement and curated options together: enabling or disabling mounts or unloads the native desktop provider live without restarting, withdraws or exposes `cua` inside `run_code` under the `code` (PTC) preset and `cua_run_code` under other presets, and registers the upstream `computer-use` skill while enabled. The page shows Accessibility and Screen Recording state on macOS, desktop session/window capture/privilege on Windows, and allows requesting or opening system permission settings (after granting Screen Recording on macOS, choose **Quit & Reopen** or toggle Computer use off and on). It controls whether the model may send system-wide mouse and keyboard input (`blockSystemInput`; allowed by default once enabled—block it to keep automation window-only), and lists saved per-application allow/deny decisions with options to ask again or clear them. On first application access a one-time notice appears; application and system-input approvals use a 30-second Host timeout by default, the TUI shows a countdown, and `Ctrl+T` or starting an answer holds it.
- **File recovery snapshots:** Off by default. Captures per-turn snapshots for new Turns (changes apply to the next Turn; existing snapshots remain readable) so you can restore files with `Alt+R` in the Session Tree. Restore is blocked under `Read only`. See [Sessions and recovery](sessions.md#3-recovering-turn-files-file-recovery-snapshots).
- **Record file changes:** On by default. Writes to the managed feature-toggle block in `$OMDSH_HOME/profiles/omdsh/cordis.patch.yml` (preserving comments, hand-written rows, and `!!js` expressions) and applies live when supported or on the next launch. Turning it off skips Git snapshots for future turns and removes the `Changed` summary/`/diff turn` backing data.
- **Keep worktrees on archive:** Shown when Git Worktrees is enabled; defaults to `true` so archiving a session in `/resume` keeps its worktree. Turning it off removes clean, unreferenced worktree checkouts on archive while keeping the branch.
- **Terminal pane context:** On by default and active only inside real POSIX tmux, Herdr, or Zellij panes; appends session, pane, and layout context when the pane layout changes and has zero overhead outside those multiplexers. The minimum refresh interval (`refreshIntervalMs`) remains under `/plugins` → `Configure plugins` (`tmux-context`) or YAML; changes apply to the next Turn.

### Agents

- **Subagents:** One staged form edits delegation limits and model choices together, then **`Apply`** saves:
- **Delegation depth (`maxDepth`)**: defaults to `1` (main agent depth `0`, direct children `1`); a tool’s own depth limit takes precedence and changes apply to future delegations.
- **Concurrent subagents (`maxActiveSubagents`)**: defaults to `8` (from the published Harness schema); counts live subagents at every depth under one main agent, excluding the main agent, and lowering it does not stop existing children.
- **Default model (`defaultModel`)**: optional route used when a delegation does not specify a model, applied independently of the model allowlist; leave unset (`Inherit parent model`) to inherit the parent route.
- **Model selection / Allowed models**: `enabled` turns on the allowed-model allowlist for the next delegation in every session; enabling requires at least one selected provider/model route. Forked children keep the parent route; disabling keeps the saved list. Use `Refresh models` if a provider catalog fails.
- **Agent team:** Off by default. Controls whether new sessions start with the shared `/team` task board enabled automatically; you can still toggle any session with `/team`.
- **Timeline task tree:** Off by default. Opening the row manages enablement (written to the managed block in `cordis.patch.yml`, applying live when supported) and curated options together: **`Timed reports`** (off by default because reports use background auxiliary-model calls), **`Report interval`** (when timed reports are on, accepting durations such as `15m`, `30m`, or `1h`), **`Language`** (`Follow UI`, `Match conversation`, or an explicit language), and **`Allow Todo alongside Timeline`**. Advanced fields such as `rollupFactors`, reminder cadence, and prompt templates remain under `/plugins` → `Configure plugins` (`timeline`).
- **Session history tools:** On by default (managed block in `cordis.patch.yml`). Five tools that let the model search, trace, and read its own earlier sessions (`session_search`, `session_trace`, and related); turning it off removes those five tool schemas from every request.
- **Repeated tool reminder:** On by default (managed block in `cordis.patch.yml`). Nudges the model out of identical tool-call loops; turning it off removes the advisory text those nudges inject into context.

### Integrations

- **Web search and fetch:** Staged form for search and fetch providers. Defaults are the hosted `deepseek-search-api` and `deepseek-fetch-api` (avoiding local proxy/DNS failures); fallbacks are `DeepSeek (legacy)` (`deepseek-official`) and `Direct fetch` (`http`, which accesses localhost/internal networks with local DNS). Results per search is 1–50; search/fetch billing is `Automatic`, `DeepSeek account`, or `API key`; the legacy Messages provider also exposes endpoint, model, token limit, search limit, API version, and API key. Changes save on **`Apply`**. Low-level rate limits, custom endpoints, and credential-reference overrides remain under `/plugins` → `Configure plugins` (`web-deepseek-api`, `web-search-deepseek`).
- **MCP servers:** Opens the live `/mcp` manager to add `stdio` or Streamable HTTP servers, enable/disable, `Probe connection`, `Restart server`, authorize OAuth in the browser, sign out, remove, or restore inherited definitions without restarting omdsh. `${credential:NAME}` templates resolve from the local credential store; static `.dsh/mcp.json` and `$OMDSH_HOME/mcp.json` servers continue to mount alongside runtime servers. See [Skills and MCP](skills-and-mcp.md).
- **Forge PR/MR:** Off by default; requires the `gh` or `glab` CLI. Opening the row manages enablement (enabling all four Forge rows in `cordis.patch.yml` and exposing `/pr`) and curated **`GitHub hosts`** / **`GitLab hosts`** lists (comma-separated hostnames, including GitHub Enterprise Server and self-hosted GitLab). Additional Forge timeouts and batch limits remain under `/plugins` → `Configure plugins` (`forge-github`, `forge-gitlab`) or `cordis.patch.yml`.

### Plugins

- **Manage plugins:** Single jump entry at the bottom of **Features** that opens `/plugins` to install bundles, toggle individual components, inspect diagnostics, or edit raw configuration fields for any active plugin.

---

## 4. Terminal

### Appearance

| Setting | Values | Default | Effect |
|---|---|---|---|
| **Theme** | `dark` / `light` / `system` | `dark` | Palettes adapted from Catppuccin Mocha/Latte with DeepSeek brand layers (full terminal ink for prose, ocean-teal tool verbs, amethyst thinking accents); `system` derives surfaces and text from the terminal’s reported colors and follows light/dark changes on supporting terminals. |
| **Color** | `on` / `off` | `on` | Terminal SGR colors (explicit choice overrides `NO_COLOR`). |
| **Motion** | `full` / `reduced` / `off` | `full` | `full` smooth streaming + subtle shimmer; `reduced` removes shimmer; `off` follows provider chunks with static activity marks (display only; never delays model output). |
| **Math in replies** | `auto` / `source` | `auto` | Typesets supported inline/block math in terminal glyphs, or preserves raw LaTeX; copy and export retain source. |
| **Mermaid in replies** | `auto` / `source` | `auto` | Draws complete diagrams that fit (flowcharts, sequence, state, ER, class, Git) in terminal characters, or shows raw source; unsupported or incomplete diagrams keep source. |
| **Thinking in turns** | `Shown` / `Hidden` | `Hidden` | Default visibility for thinking blocks (`Ctrl+T` toggles globally; `Ctrl+O` browses individual items). |
| **Terminal title** | `status` / `session` / `workspace` / `off` | `status` | Sets the terminal window/tab title to status and session, session only, status and workspace, or Off. |
| **Terminal status** | `auto` / `on` / `off` | `auto` | Reports activity/progress lifecycle to compatible terminals (including Herdr and OSC 9;4 progress); `auto` detects support, `on` forces it, `off` clears both. |

### Input

| Setting | Values | Default | Effect |
|---|---|---|---|
| **Editor** | `Auto` / detected editors | `Auto` | External editor for `Ctrl+X` prompt editing and `E` in file previews (VS Code, Cursor, VSCodium, Neovim, Vim, Nano, Vi; respects `$VISUAL`/`$EDITOR`). |
| **Keybindings** | Default / custom count | Default | Interactive key rebinding and key tester (`Test keys`), saved to `keybindings.json` and applied immediately; reset restores defaults. |
| **Mouse interaction** | `auto` / `tui` / `native` | `auto` | `auto` supports scrolling/selection and respects tmux `mouse off`; `tui` forces clicks and wheel; `native` leaves the mouse to the terminal for native selection. |
| **Send behavior while busy** | `Queue` / `Steer` | `Queue` | What `Enter` does while the agent is running: Queue waits for the next turn; Steer guides the next model step. `Cmd/Ctrl+Enter` uses the other behavior; explicit Queue and Steer shortcuts keep their meaning. |
| **Paste protection** | `on` / `off` | `on` | Prevents unmarked multi-line pastes from submitting early. |
| **Copy on select** | `on` / `off` | `on` | Copies when mouse drag ends; with this off, copy with `Alt+C`, `Enter`, or right-click. |

### Notifications

| Setting | Values | Default | Effect |
|---|---|---|---|
| **Notifications** | `off` / `unfocused` / `always` | `off` | Both non-`off` modes notify when input is required. `unfocused` (described as `Away`) also reports long turns after the terminal loses focus, using a fixed 30-second minimum; `always` reports every turn regardless of focus. Event bursts coalesce, with input requests and failures taking priority. |

### Startup

| Setting | Values | Default | Effect |
|---|---|---|---|
| **Update checks** | `on` / `off` | `on` | Daily cached npm version check; notifies only and never auto-installs. Takes effect on the next launch. |
| **Release notes** | `summary` / `expanded` / `hidden` | `summary` | One-time release-note display after upgrading. Takes effect on the next launch. |

### Status line (`Terminal → Status line`)

Changes under `Status line` **update immediately on the live status footer beneath the panel, with the focused item underlined**:

- **Session metrics:** Toggles the telemetry line below line 1. Turning it off reclaims the second and third lines; line 1 remains visible.
- **Density:** Each density is cumulative and also selects first-line pieces, label style, and context form; a per-item toggle is a delta from the density and never freezes another item:
- `minimal` — first line `model` and `path`; second line `context` + `cache` only, percent context, compact labels.
- `standard` (default) — first line adds `effort` and `git`; second line adds `speed` (TTFT and tok/s); percent context, compact labels; two lines.
- `verbose` — first line adds `session`; second line adds `tokens` (input in · output out) and uses full labels; context uses the detailed form (`Context 1.6% · 16.4K/1M`); `duration` and `turns/steps` get a **third line** only when the entire second telemetry row fits (an explicit Customize items override can also add these groups to another density). Narrow terminals drop groups in priority order (turns/steps → duration → latency/tokens/cache) and the third line disappears if the second row is not whole.
- **Tokens display conditions:** The `tokens` group appears only when cumulative input or output tokens are above zero and the active density (or an explicit override) includes it; `cache` needs input tokens above zero; `context` needs a positive context window; `speed` needs completed steps and a timing sample (TTFT or enough decode time). Tokens stay on line 2; line 3 carries only duration and turns/steps.
- **Fixed layout and graceful degradation:**
- Line 1: identity on the left (model, effort, optional session title) and workspace on the right (path, Git branch with dirty marker).
- Line 2: occupancy and time on the left (Context, Cache, plus Duration on line 3), throughput and amount on the right (Tokens, TTFT/tok/s, plus Turns/steps on line 3).
- Items never swap sides; degradation always drops complete groups from the lowest priority so the visible set is a prefix of the priority order.
- **Customize items…:** Opens a subpage listing all **11** footer items—`Model`, `Effort`, `Path`, `Git`, `Session`, `Context`, `Cache`, `Tokens`, `Latency / speed`, `Duration`, `Turns / steps`. `Enter` or `Space` shows/hides the selected item as a positive or negative delta on top of the current density; explicit overrides persist across density changes. **`Restore layout`** restores the inherited density and visibility.

---

## Where settings are saved

| Location | Contents and write behavior |
|---|---|
| `$OMDSH_HOME/profiles/omdsh/cordis.patch.yml` | Product preferences from `/settings`, saved default model/route settings from `/model` and provider profiles from `/login`, plugin-form configuration, and the managed optional-feature toggle block. Concurrent external edits trigger **`Load latest and keep draft`** on staged forms so edits can be merged safely. Feature toggles apply next launch or after the host config watcher recomposes the tree. |
| `$OMDSH_HOME/cordis.patch.yml` | Separate machine-local home patch layered above the Profile patch; edit by hand or inspect with `--dump-config`. |
| `$OMDSH_HOME/omdsh/keybindings.json` | Sparse overrides relative to shipped keybindings (`"key": "action-id"`, `null` to unbind). The Keybindings page writes and reloads it immediately; external edits apply on the next launch. |
| `$OMDSH_HOME/omdsh/model-favorites.json` | Favorite model cycle for `/model favorite` and `Ctrl+P`/`Shift+Ctrl+P`, capped at 16 entries. |
| Managed credential store `$OMDSH_HOME/.credentials.yaml` | Owner-only **plaintext YAML**, created with mode `0600` (directory `0700`); POSIX refuses to load a file that group/others can read and tells you to `chmod 600`. `refs` holds API keys by reference name; `records` holds per-plugin credentials such as `pi-ai` OAuth grants and the shared DeepSeek account grant (`deepseek-account-platform/default`). It is not encrypted, and agent tool processes run as the same OS user, so local filesystem access is secret access. |
| `$OMDSH_HOME/omdsh/drafts/` | Per-session `draft.json` plus content-addressed image bytes (mode `0600`), and `pending/` for unaccepted queued inputs. Drafts save on pause, switch, exit, and after the 500 ms typing debounce; they clear when sent or explicitly cleared and are excluded from exports. Interactive TTY only. |
| Shared DeepSeek account store | The account grant is a `grant` record inside the managed credential store; profile, wallet balances, and notices are read through the account service, not stored in `cordis.patch.yml`. |

Credential resolution precedence is **stored file > launch environment > project `.env` > `$OMDSH_HOME/.env`**. `/login` writes the stored file and leaves environment variables untouched; `/logout` removes only stored entries. Environment-owned credentials are never replaced or removed by `/login`/`/logout`: when the active credential is owned by the launch environment or a `.env` file, `/login` refuses to replace it and names the source to change or unset before restarting.

`/settings` shows only curated product settings and never dumps raw plugin schemas or bundle internals. Raw plugin configuration—including unclaimed fields, `system-prompt`, custom-page (`autoGenerate: false`) plugin namespaces, and per-component Enable/Disable switches—lives under `/plugins` (`Configure plugins`, `Bundles` → `Components` / `Settings`, or `Plugin entries`) and directly in the profile patch; disabled plugins expose configuration once their component is enabled. See [Sessions and recovery](sessions.md#8-local-data-files) for the full local file map.

## Related

- [Tune your terminal and models](tutorials/environment.md) — guided setup walkthrough
- [Keyboard and mouse](keyboard.md) — settings navigation keys, overloaded keys, and `keybindings.json`
- [Troubleshooting](troubleshooting.md) — color, mouse, notifications, and sign-in fixes
