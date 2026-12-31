---
description: Use the four-tab /settings panel to configure theme, languages, live status line, notifications, editor, startup behavior, and models, and learn where choices are saved and when they apply.
---

# Tune your terminal and models

The defaults work well out of the box. Use this guide whenever you want to adjust colors, languages, the status footer, notifications, editor behavior, or model switching—and to know where each preference is stored and when it takes effect.

## Open the bottom-docked `/settings` panel

Run `/settings` (alias `/set`) and press `Enter`. The panel **docks directly above the live status footer** instead of taking over the whole screen—your conversation stays visible above and your real status footer stays visible right underneath.

- `Tab` / `Shift+Tab` switches tabs; `↑` / `↓` moves focus; `←` / `→` (or `Space` / `Enter` on inline values) changes the selected row, and `Enter` opens a sub-form or configuration page when the row has no inline value.
- Press `/` (or start typing) to search across all tabs; `Esc` clears the search and then closes settings or returns from a sub-form.
- Press `Ctrl+R` when the footer offers reset to restore the selected item’s inherited default. Reset removes only this profile’s override; the bundle, environment, or deployment default underneath remains.
- Appearance and status-line preferences **apply and save immediately**, showing a brief confirmation on the panel’s bottom hint line without cluttering your conversation. Multi-field forms (Shell, Subagents, Model providers, Web search and fetch) stage changes as a draft until you choose `Apply`; leaving a draft with unsaved changes asks before discarding it, and a concurrent external edit offers `Load latest and keep draft`.
- The panel’s behavior line states the save timing for the selected row: `Profile · Saves immediately`, `Profile · Apply to save`, `Next turn`, `Next launch`, or `New sessions`.

## Four tabs and their subpages

| Tab | Subpages and settings |
|---|---|
| `General` | `Language` (UI language, Response language); `Session controls` (Default access, Current session access, Default Agent preset, Current session preset, Current goal); `Session preferences` (Work steps display, When work steps collapse, Replies after collapse, Performance & usage, File change summary); `Other settings` |
| `Models` | `Model selection` (Model and reasoning, Auxiliary models); `Accounts and API keys` (DeepSeek account, Sign in / add API key, Sign out / remove key); `Connection settings` (Endpoints and model lists) |
| `Features` | `Tools` (Shell, Parallel tool calls, Computer use, File recovery snapshots, Record file changes, Keep worktrees on archive, Terminal pane context); `Agents` (Subagents, Agent team, Timeline task tree, Session history tools, Repeated tool reminder); `Integrations` (Web search and fetch, MCP servers, Forge PR/MR); `Plugins` (Manage plugins) |
| `Terminal` | `Appearance` (Theme, Color, Motion, Math in replies, Mermaid in replies, Thinking in turns, Terminal title, Terminal status); `Input` (Editor, Keybindings, Mouse interaction, Send behavior while busy, Paste protection, Copy on select); `Notifications` (Notifications); `Startup` (Update checks, Release notes); `Status line` (Session metrics, Density, Customize items…) |

## Where settings are saved and when they apply

| Location | Contents and behavior |
|---|---|
| `$OMDSH_HOME/profiles/omdsh/cordis.patch.yml` | Product preferences from `/settings`, saved default model/routes from `/model`, provider profiles from `/login`, plugin-form configuration, and the managed optional-feature block. Staged forms offer `Load latest and keep draft` after concurrent external edits; feature toggles apply on the next launch or when the config watcher recomposes the tree. |
| `$OMDSH_HOME/omdsh/keybindings.json` | Sparse keybinding overrides. The Keybindings page writes and reloads it immediately; external edits apply on the next launch. |
| `$OMDSH_HOME/omdsh/model-favorites.json` | Favorite model cycle for `/model favorite` and `Ctrl+P` / `Alt+P` (up to 16 entries). |
| `$OMDSH_HOME/.credentials.yaml` | Managed credential store: **owner-only plaintext YAML**, created with mode `0600` (directory `0700`), **not encrypted**. POSIX refuses a file that group or others can read and tells you to run `chmod 600`; processes running as your OS user, including the agent’s tools, can read it. `refs` holds named secrets and `records` holds OAuth grants/provider records. |

**Apply timing in practice:** visual changes, UI language, mouse behavior, and status-line settings apply now; Response language, File recovery snapshots, and multiplexer location context apply from the next turn; Update checks, Release notes, and some feature toggles take effect on the next launch; Default access and Default Agent preset apply to new sessions only; multi-field forms wait for `Apply`. See [Settings](../settings.md#where-settings-are-saved) and [Sessions and recovery](../sessions.md#8-local-data-files).

## Adjustments that make the biggest difference

### 1. Theme and languages

- **Theme** (`Terminal` → `Appearance` → `Theme`): `dark` (default) and `light` use palettes adapted from Catppuccin Mocha/Latte with DeepSeek brand layers—full terminal ink for prose, calm ocean-teal tool verbs, and amethyst thinking accents. `system` derives surfaces and text from the terminal’s reported colors and follows light/dark changes on supporting terminals.
- **Color** (`Appearance` → `Color`): `on` / `off` for terminal SGR colors; an explicit choice overrides `NO_COLOR`.
- **UI language** (`General` → `Language` → `UI language`): `Auto` / `English` / `简体中文`; changes menus, prompts, and settings immediately. `Auto` follows `LC_ALL`, `LC_MESSAGES`, and `LANG`; commands, model names, Agent preset names, plugin/package names, field paths, file contents, and footer metric labels keep their original form.
- **Response language** (`General` → `Language` → `Response language`): `Follow UI` (default for new profiles) / `Auto` / `English` / `Simplified Chinese`; controls the assistant’s prose language starting on the next turn. Code, identifiers, and explicit requests in the prompt always take priority.

### 2. Customize the status footer live

When you move through `Terminal` → `Status line` or its `Customize items…` subpage, **changes take effect directly on the real status footer beneath the panel, with the focused item underlined live**:

- **Session metrics:** toggles the telemetry line below line 1; turning it off reclaims the second and third lines while line 1 stays visible.
- **Density (cumulative):**
- `minimal` — first line `model` and `path`; second line `context` + `cache` only, percent context, compact labels.
- `standard` (default) — first line adds `effort` and `git`; second line adds `speed` (`TTFT` and `tok/s`); percent context, compact labels, two lines.
- `verbose` — first line adds `session`; second line adds `tokens` (input · output), full labels, and the detailed context form (`Context 1.6% · 16.4K/1M`); `duration` and `turns/steps` appear on a **third line** only when the whole second telemetry row fits. Narrow terminals drop groups in priority order (turns/steps → duration → latency/tokens/cache).
- **Per-item overrides:** Open `Customize items…`, choose any of the 11 footer items, and press `Enter` / `Space` to show or hide it as a positive or negative delta on top of the density; overrides persist across density changes. Choose `Restore layout` to restore inherited defaults.
- Metric labels (`Ctx`, `Cache`, `TTFT`) stay in English across UI languages so widths and positions never jump around.

### 3. General session controls and preferences

`General` → `Session controls` sets `Default access` (new sessions), `Current session access` (same as `/permission`), `Default Agent preset`, `Current session preset` (before the first prompt), and `Current goal`. `General` → `Session preferences` controls Work steps display, When work steps collapse, Replies after collapse, Performance & usage, and the `Changed` file summary. Defaults apply to future sessions; current-session controls apply now.

### 4. Models, accounts, and endpoints

Open `Models` for:

- `Model and reasoning` — opens `/model`; `Enter` saves the default, `Ctrl+D` applies only to the current session.
- `Auxiliary models` — shared model and reasoning effort plus per-task overrides for session titles, Timeline reports, and Auto review.
- `DeepSeek account` / `Sign in / add API key` / `Sign out / remove key` — manage the shared DeepSeek account or provider keys. API keys are stored in the credential file above; environment credentials are never modified by sign-out.
- `Endpoints and model lists` — edit base URL, API protocol (`OpenAI Chat Completions`, `OpenAI Responses`, `Anthropic Messages`), model definitions (ID, context window, max output, input types such as `text` and `image`, reasoning levels), compatibility overrides, or fetch available models. This is also where you confirm a model’s declared `Image` input support before sending screenshots.

### 5. Features, tools, and integrations

`Features` holds curated product capabilities without raw plugin schemas:

- `Tools`: `Shell` default timeout (120 s) and output limit; `Parallel tool calls` (parallel-safe tool calls per step, separate from subagents); `Computer use` (macOS/Windows, off by default); `File recovery snapshots` (off by default, takes effect on the next turn); `Record file changes`; `Keep worktrees on archive`; `Terminal pane context` (tmux/Herdr/Zellij, next turn).
- `Agents`: `Subagents` (delegation depth, concurrent subagents, optional default model, allowlist), `Agent team`, `Timeline task tree` (toggle plus timed reports, interval, language, and Todo coexistence), `Session history tools`, and `Repeated tool reminder`.
- `Integrations`: `Web search and fetch` (providers and billing), `MCP servers` (opens `/mcp`), and `Forge PR/MR` (toggle plus GitHub/GitLab hosts).
- `Plugins`: the bottom `Manage plugins` row jumps to `/plugins` for bundle install/update, per-component switches, diagnostics, and full raw plugin configuration.

### 6. Editor, input, and mouse

Under `Terminal` → `Input`:

- `Editor` is the external editor for `Ctrl+X` prompt drafting and `E` in file previews. It defaults to `Auto` and detects VS Code, Cursor, VSCodium, Neovim, Vim, Nano, and Vi, respecting `$VISUAL` / `$EDITOR`; you can also pick an editor explicitly.
- `Keybindings` opens interactive rebinding and `Test keys`, saved live to `keybindings.json`.
- `Mouse interaction`: `auto` respects tmux `mouse off` and supports scrolling and text selection; `tui` forces in-app wheel and clicks; `native` hands the mouse back to your terminal for drag-to-select.
- `Send behavior while busy`: `Queue` waits for the next turn; `Steer` guides the next model step; `Cmd/Ctrl+Enter` always runs the opposite action. `Paste protection` and `Copy on select` live here too.

### 7. Desktop notifications

`Terminal` → `Notifications` has three values: `off` (default), `unfocused` (shown as `Away`), and `always`. Both non-off modes notify when input is required (such as an approval prompt). `Away` also reports long turns after the terminal loses focus, using a fixed 30-second minimum; `Always` reports every turn regardless of focus. Event bursts coalesce, with input requests and failures taking priority.

### 8. Startup behavior

`Update checks` and `Release notes` live under `Terminal` → `Startup`—not under `General`—and both take effect on the **next launch**. `Update checks` runs a daily cached npm version check and only notifies you; it never auto-installs. `Release notes` (`summary` default / `expanded` / `hidden`) shows new release notes once after an upgrade.

### 9. Motion, math, Mermaid, thinking, and terminal title

`Terminal` → `Appearance` also sets `Motion` (`full` smooth streaming + shimmer, `reduced`, `off`), `Math in replies` and `Mermaid in replies` (`auto` / `source`), `Thinking in turns` (`Shown` / `Hidden`, toggled globally with `Ctrl+T`), `Terminal title` (`status` / `session` / `workspace` / `off`), and `Terminal status` (`auto` / `on` / `off`).

## Fast model switching and reasoning effort

Real coding often alternates between a fast model for quick lookups and a stronger reasoning model for hard bugs:

1. **Favorite models:** Run `/model favorite` to add the current model to your quick-cycle list (`/model unfavorite` removes it). Press `Ctrl+P` / `Alt+P` anytime to cycle through favorites.
2. **Default vs. one-session switch:** Pressing `Enter` in `/model` updates the default for new sessions as well. To switch only for the active conversation, press `Ctrl+D` (`This session only`) or run `/model --session`.
3. **Reasoning effort:** Press `Shift+Tab` to cycle reasoning effort (shown on the left of the status footer): lower effort for quick file lookups and small fixes, higher effort for refactors, tricky debugging, and architecture design.
4. **Thinking visibility:** Press `Ctrl+T` to show or hide thinking blocks in the conversation.

## Adding other model providers

Beyond DeepSeek, open `/login` or `Settings` → `Models` to configure other OpenAI- or Anthropic-compatible providers:

- Activate a provider from the built-in list with an API key (stored in the managed credential file), or
- Add a custom provider with your own ID, base URL, API protocol (`OpenAI Chat Completions`, `OpenAI Responses`, or `Anthropic Messages`), and model IDs under `Endpoints and model lists`.

## Quick local health check

If startup fails, models are missing, or sign-in behaves unexpectedly, run:

```sh
omdsh doctor
```

It checks your runtime environment, credentials, configuration, and plugins, and prints actionable fixes. See [Troubleshooting](../troubleshooting.md) for common symptoms and solutions.

## Next steps

- Ready for daily coding habits? Continue to [Give precise context and quick inputs](precise-context.md).
- Looking for every option and custom keybinding format? See [Settings](../settings.md), [Keyboard and mouse](../keyboard.md), and [Commands](../commands.md).
- Want to read context usage or execution traces? See [Status and diagnostics](../observability.md).
