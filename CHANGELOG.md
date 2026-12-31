# Changelog

All notable changes to this project will be documented in this file.

The format is based on [Keep a Changelog], and this project adheres to [Semantic Versioning].

## [Unreleased]

## [0.38.1] - 2026-12-31

### Fixed

- Calibrated the startup Braille whale logo aspect ratio (`REFERENCE_CELL_ASPECT = 2.75`) and capped adaptive resampling at the canonical 20 columns so taller-line-height terminals keep the original proportions instead of stretching the whale horizontally.

## [0.38.0] - 2026-12-31

### Added

- Added bundle component inspection and per-component management in `/plugins`: `Bundles` lists each bundle's contributed components with localized metadata, ids, status, diagnostics, confirmation-guarded Enable/Disable switches, and direct `Settings` access; `Plugin entries` also opens matching raw plugin settings.
- Added **Agent team** (`agent-team.defaultEnabled`) under `/settings` → **Features** → **Agents**, and unified **Forge PR/MR** (toggle plus GitHub/GitLab host editing) and **Timeline task tree** (toggle plus timed reports, interval, language, and Todo coexistence) panels so each capability's enablement and curated options live in one entry.

### Changed

- Clarified the boundary between `/settings` and `/plugins`: renamed the third `/settings` tab from **Plugins** to **Features**, removed auto-generated `Plugin configuration` / `Additional fields` schema dumps, **Bundles and components**, and the separate **Optional features** bucket from `/settings`, moved single-switch features (**Record file changes**, **Session history tools**, **Repeated tool reminder**) into **Tools** / **Agents**, moved **MCP servers** into **Integrations**, and kept one bottom **Manage plugins** jump row into `/plugins`. `/plugins` (`Configure plugins`, `Bundles`, and `Plugin entries`) now exposes the complete raw schema fields for every configurable plugin namespace, including custom-page (`autoGenerate: false`) plugins.
- Polished `/settings` interaction and copy: single-switch toggles change inline on `Enter` / `Space` / `←` / `→` without opening a redundant sub-page, text/number/secret inputs render inside a single framed card instead of a detached custom-answer box, short menus hide `type to filter`, reset copy is shortened to `Reset to default`, boolean values across all tabs use uniform `On` / `Off` coloring, and **Features** labels and summaries are simplified (**Parallel tool calls**, **Terminal pane context**, **Keep worktrees on archive**, **Agent team**, **Repeated tool reminder**, compact `2m · 64 KB` Shell summary).
- Simplified `/context` by removing the 5×8 occupancy dot grid: it now shows used/context-window tokens and percentage, a single-line progress bar, remaining budget, session statistics, estimated composition, and `Details` / `Copy session ID` / `Compact` actions.

### Removed

- Removed the `auxiliary-model-translation` task slot; auxiliary background tasks are session titles, Timeline reports, and Auto review.
- Removed the `/mr` alias for `/pr` and the `/side` alias for `/btw`.
- Removed dead public package exports (`./command-permission`, `./command-terminal`, `./model-readiness`) and unreachable `bar`/`tokens` status-line context styles; status context now uses only `percent` and `detailed`.

## [0.37.0] - 2026-12-31

### Added

- Added **General → Session preferences** with **Work steps display** (compact, standard, detailed, verbose), **When work steps collapse** (after answer or next message), **Replies after collapse** (all replies or final answer only), and **Performance & usage** (compact or per-turn token usage). Defaults preserve the previous transcript behavior.

### Changed

- Upgraded the tmux-only location context to a generic **Multiplexer location context** that detects and queries tmux, Herdr, and Zellij panes, reporting session/tab/pane/layout metadata on the first step of a turn only when it changes. Current Herdr uses `HC_TERMINAL_ID` with `hc get` and `herdr-app ls/status`, older Herdr uses `HERDR_ENV` with `pane layout`, and Zellij uses `list-panes --json`; tmux keeps its tty-verified pane check. Removed the `@deepseek-ai/dsh-tmux-context` dependency.

### Removed

- Removed the Command hooks compatibility bridge: the `hook-settings` wrapper, its **Command hooks** settings form, the `@deepseek-ai/dsh-hooks-codex` / `@deepseek-ai/dsh-hooks-claude-code` dependencies, and the retired `hook-settings` Profile row cleanup. It only covered a synchronous command-hook subset of Claude Code / Codex and is not a native omdsh extension point.
- Removed the experimental plugin market and `/plugins → Discover`: no plugin index sources ship by default, so Discover opened without browseable content. Plugin installation remains under `/plugins → Install bundle` and `Bundles`. Removed the `@deepseek-ai/dsh-plugin-market` Host row, its Creator preset tool row and package dependencies, the **Plugin market** settings form, and Discover/index-source management UI.

### Fixed

- Migrated existing Profile and home patch rows so a retained `tmux-context` row written with the legacy `@agi-fans/dsh-tui/tmux-settings` package name follows the renamed multiplexer settings entry without losing its `enabled` or refresh configuration, and retired leftover `plugin-market` / `tool-plugin-market` rows during startup cleanup and `omdsh doctor`.
- Hardened multiplexer location queries: added a 3-second query timeout, validated pane/terminal identifiers and process IDs, rejected option-like or control-character environment values, restored deterministic provider precedence with current Herdr ahead of legacy Zellij variables, validated legacy Herdr pane membership, stopped trusting `HERDR_BIN_PATH`, and logged mount failures even when no TUI notice host is available.
- Fixed session preference rendering: detailed per-turn usage now appears for completed pure-text turns without a process group, trailing process blocks render when a run is expanded, and **Detailed** / **Verbose** work-step display expands thinking inside visible work steps instead of duplicating the **Next message** collapse timing.

## [0.36.0] - 2026-12-30

### Changed

- Simplified `/settings` to match DeepSeek Harness's curated settings model: removed the top-level **Advanced** tab so unclaimed plugin fields stay under `/plugins → Configure plugins` or in YAML, and trimmed primary forms to their high-frequency fields—Shell now shows only default timeout and output limit, Tmux location context only its toggle, Command hooks only its compatibility selector, and Plugin market only its index URLs; deployment fields such as maximum timeout, spill limit, shutdown grace, refresh interval, hook config path, fetch timeout, and cache TTL remain available in advanced plugin configuration or the profile patch.

### Fixed

- Hardened startup cleanup of retired Profile rows: trailing feature-toggle comments stay with the remaining file, files reduced to an empty patch stay valid for later feature writes, empty `insert` blocks keep their comments, and `/plugins → Configure plugins` group headings stay contiguous.
- Fixed Agents bar keyboard navigation: `Up` now enters the nearest visible agent row, traverses every agent before falling back to prompt history when Timeline is unavailable, and typing releases the bar selection instead of being swallowed.
- Kept external-agent inspection blocks append-only unless the same block is already at the tail, preserving historical block indices and scrollback boundaries when new transcript content arrives.
- Restored numeric validation for Shell executor fields edited through `/plugins → Configure plugins`, and grouped/labeled advanced entries there so they no longer collide with primary forms.
- Rendered external subagent inspection as a single structured summary under the agent's name (status, mode, session, parent, depth, activity, and the result or failure diagnostic carried by the parent's settlement notice) instead of a Markdown-collapsed `Completed · —` line, and replaced the previous detail block on repeat opens instead of appending duplicates.
- Aligned stacked bar navigation with visual order: `Up` from an empty composer now highlights the nearest bar first (Agents before Timeline), `Down` from Timeline moves into Agents instead of leaving both bars selected, and the Agents bar advertises `↑↓` selection.
- Collapsed turn summaries now hide failed tool-call rows with the rest of the process while keeping the header's failure count and independent error notices visible; expand the turn (`Ctrl+O`) or a call (`Alt+O`) to inspect failure details, matching DeepSeek Harness.

### Removed

- Removed the experimental OAR external-subagent integration: the `subagent_oar` tool, seven OAR runtime provider rows and their **External agents (OAR)** settings hub, the OAR runtime probe and Antigravity bridge services, `omdsh doctor` OAR runtime checks, the `subagent-oar` and `subagent-oar-experimental` feature toggles, and the `@botiverse/oar` and DSH OAR package dependencies; native subagents and `/team` Agent Teams remain unchanged. Existing profiles that still carry retired OAR override rows are migrated at startup: writable Profile and home patches are atomically cleaned with comments and other rows preserved before composition, while read-only layers are filtered in memory, keeping later settings edits and HMR free of rejected-patch warnings.
- Removed the experimental Remote SSH execution environment feature to align with the desktop plugin set: the `exec-host`, `exec-host-ssh-config`, and `exec-host-policy` rows and their upstream packages and feature toggle, `/env` remote host switching and `/env allow` host management, `--env` CLI and `exec` targeting, and the footer `ssh:<host>` indicator are gone; local `/env dirs` workspace directory management and historical remote-session replay fallback remain. Existing profiles that still reference retired Remote SSH rows (including older `tool-exec-host` and `environment` rows) are cleaned by the same startup migration, or filtered in memory for read-only layers.

## [0.35.2] - 2026-12-29

### Changed

- Upgraded the pinned DeepSeek Harness cohort to `0.4.0-rc.2` (218 resolved DSH packages; Cordis `4.3.0`, Loader/Group/Include `1.3.0`, Timer `1.4.0`, Schemastery `3.21.0`, Cosmokit `1.11.0`, and `@earendil-works/pi-ai` `1.11.0` unchanged) and advanced the read-only `refs/deepseek-harness` (`dsh-v0.4.0-rc.2`) and `refs/pi` submodules; newly created POSIX text files from `write`, `apply_patch`, and `ctx.fs.writeText` now default to `0644` subject to the host `umask` instead of `0600`.

## [0.35.1] - 2026-12-29

### Changed

- Probed terminal cell pixel aspect ratios (`CSI 16 t`) during the startup capability check and resampled the 6-row DeepSeek Braille header mark horizontally to match the actual cell proportions, preventing the whale from looking stretched or flattened across different terminals, fonts, and line heights.
- Refined the Dark and Light TUI palettes and process-row styling to separate conversation prose, bold sky-blue Markdown headings, ocean-teal tool verbs, and muted amethyst italic Thinking rows; stripped redundant workspace prefixes in collapsed file-tool rows, omitted trailing raw filesystem paths beside clickable local `file://` Markdown links, deduplicated web link labels that match their URL, and hid redundant web URL suffixes in OSC 8 terminals while preserving host disclosure when a domain-like label points to a different host.
- Made the loading animation smoother in full motion mode, unified the spinner and streaming reveal timers into one paced frame clock, reused unchanged streaming reveal projections, and moved running-tool spinner animation out of the transcript body cache so animation ticks no longer re-render streaming Markdown or tool output.
- Sped up search and result navigation in long sessions, large tool outputs, Trajectory record navigation, horizontal panning in the document reader, and `@` project file search across large repositories.
- Incrementalized streaming Markdown prefix lexing, streaming code-block highlighting, streaming table lexing and row painting, and long-session transcript framing, cached welcome header and keybinding hints, and loaded Prism grammars and Mermaid rendering on demand.

### Fixed

- Stopped syncing plugin settings entries on session, model, and command updates while `/settings` is closed, skipped redundant settings syncs on stats-only session updates while open, collapsed repeated `settings.describe()` snapshots inside `pluginSettingsEntries()` into one call, and cached editor discovery, `@` plugin bundle lookups, slash-command search indexes, and `tools/change` burst refreshes to remove pre-request stalls, `@` autocomplete pauses, and teardown repaint storms.
- Moved Git checks into the background so startup, directory changes, turn completion, and `@` suggestions no longer pause typing or the loading animation while Git runs.

## [0.35.0] - 2026-12-28

### Added

- Added `/settings → Models → Auxiliary models` (`@deepseek-ai/dsh-auxiliary-model`) to configure the shared auxiliary model (with live `Automatic` resolution preview), shared reasoning effort, and per-task overrides for active background tasks such as session titles, Timeline reports, and Auto review.
- Added stopped-queue resume support via `agent.wake()`: press `Alt+Enter` inside `/queue` (`Alt+Q`) or run `/queue resume` when queued messages remain paused after an interrupt.
- Added classified `.credentials.yaml` failure diagnostics and recovery guidance (`CREDENTIALS_DOCUMENT_INVALID`) in `omdsh doctor`, interactive boot, and `omdsh exec`, reporting exact file paths and issues (syntax, version, entry, content, or unsafe POSIX permissions) without echoing secrets.
- Surfaced Workspace v3 multi-directory environment folders (`ctx.workspaceRegistry.environments`) in `/context` details and `/env status`, and added `/env dirs` (`list`, `add <path>`, `remove <path>`, and interactive manager via `workspaceRegistry.environments.setResources`) to attach or remove additional local workspace directories even when remote SSH environments are disabled.
- Added `/worktree` (`status`, `create [branch [from]]`, `enter <name>`, `exit`, `restore`, `cancel`, and an interactive menu with base-branch selection) over `ctx.worktrees` so Git worktrees can be created, entered, exited, restored, or cancelled directly from the terminal.
- Expanded `/pr` and `/mr` with automatic Git remote/branch detection (`/pr discover` and pre-filled discovery prompts), confirmed Forge write actions (merge, auto-merge toggle, branch update, failed-check rerun, and ready/draft/close/reopen state changes), and review-thread replies and resolve/unresolve actions (`ctx.forge.review.write`).
- Added reminder creation (`Create reminder…` via `ctx.schedule.create`) and timing-rule editing (`after`, `every`, `daily`, `weekly`, `cron`, `at` via `ctx.schedule.edit`) to `/schedule`.
- Added Git comparison scopes (`branch`, `uncommitted`, `unstaged`, `staged`, switched with `C` or `/diff <scope>`) and explicit per-file/batch Git write actions (`S` stage, `U` unstage, `X` confirmed restore/delete, `Shift+S` stage all, `Shift+U` unstage all) to `/diff` and the shared file-comparison browser.
- Added `/plans [latest|<number>]` to reopen plans submitted via `exit_plan_mode` (both direct calls and PTC dispatches) in the full Markdown document reader with approval/revision/dismissal status badges.
- Added the **Plugin market** settings form under `/settings → Plugins → Integrations`, direct market index source management (`Alt+U` in `/plugins → Discover` via `ctx.pluginMarket.setIndexes`), and mounted `@deepseek-ai/dsh-plugin-market/tools` in the Creator preset.
- Expanded remote SSH execution environment support across `/env` and the CLI: added delayed live SSH connection/bootstrap stage progress and classified recovery diagnostics (`EXEC_HOST_*` / `SANDBOX_UNAVAILABLE`), filtered `localAlias` host conflicts, added multi-host allowlist management (`/env allow <host[:path]> ...` and interactive toggle UI) to enable model `list_host` / `change_host` switching, and added `--env <host[:path]>` for both interactive `omdsh` and headless `omdsh exec --json`.

### Changed

- Upgraded the pinned DeepSeek Harness cohort to `0.4.0-rc.1` (Cordis `4.3.0`, Loader/Group/Include `1.3.0`, Timer `1.4.0`, Schemastery `3.21.0`, Cosmokit `1.11.0`, keeping `@earendil-works/pi-ai` `1.11.0`) and advanced the read-only `refs/deepseek-harness` (`dsh-v0.4.0-rc.1`) and `refs/pi` (past `v1.12.0`) submodules to upstream heads.
- Mounted `@deepseek-ai/dsh-session-search-sqlite` (`ctx.sessionSearch`, lazy `warmup: false`) for CJK-capable substring search across `/resume` and model `session_search` / `session_event_search` tools, kept `@deepseek-ai/dsh-session-query-sqlite` at `openAt: never` for exact reads/lineage, migrated `/pr` and `/mr` to the `0.4.0-rc.1` Forge domain sub-services (`forge:status`, `forge:actions`, `forge:code`, `forge:review`, `forge:viewer`), and moved `MessageSourceMap` module augmentations to `@deepseek-ai/dsh-llm/types`.
- Mounted `@deepseek-ai/dsh-auxiliary-model` (with session-title, Timeline, translation, and Auto review task slots), `@deepseek-ai/dsh-session-environment` for multi-directory workspaces, and `@deepseek-ai/dsh-progress-updates` in the Standard, PTC, and Creator presets.
- Migrated opt-in SSH execution environments from `@deepseek-ai/dsh-tool-exec-host` (`tool-exec-host`) to `@deepseek-ai/dsh-exec-host-policy` (`exec-host-policy` / `ctx.execHostPolicy`), using per-session single-machine `setAllowedHosts` + `setCurrentHost` transitions with rollback on failure.
- Migrated Cordis listener options to `{ prepend: true }`, moved `/btw` and Session Tree turn-edit forks to `ctx.sessionData.create()` + `ctx.agents.createFromData()`, and suppressed background-job completion notices for foreground (`attached`) shell commands that never detached.
- Preferred `job.description` over raw command strings across `/jobs` lists, interactive output headings, and completion notices while preserving the full command in previews and headers.
- Aligned `/settings → Models` with `0.4.0-alpha.1` and `pi-ai 1.11.0`: `off` reasoning effort wire values are editable (empty restores `null` protocol default), newly added DeepSeek catalog entries default `inputModalities` to `['text', 'image']`, and stale `modelOverrides` for models removed from the installed `pi-ai` catalog can be inspected and removed in one action.
- Updated Computer Use (`ui-cua`) settings to match upstream `0.4.0-alpha.1`'s `blockSystemInput: false` default and labeled relative `cua` `mouseMove` (`moveBy: true`) calls in tool cards.
- Improved selector fuzzy search to match compound model-and-version queries (such as `opus55`, `55opus`, `deepseek4`, and `snnt55`) without collecting scattered letters across unrelated prose.
- Resolved existing local Markdown file links in the live transcript to `file://` OSC 8 hyperlinks (with Git repository root fallback and `#L` line fragments) so terminal native clicks work in scrollback, while degrading unopenable or unsafe link schemes to plain text.
- Paced streaming transcript repaints adaptively from the rolling median of the last five content-frame render costs (capped at 100 ms) while keeping interactive scrolling and typing immediate, and cached `wrapIndexed` output per logical line so editing or moving the cursor inside long multiline drafts avoids re-wrapping unchanged lines.
- Accepted `Shift+Backspace` and `Shift+Delete` across the composer and inline search inputs, and dismissed stale autocomplete menus cleanly without overwriting unrelated text when the cursor moves out of the active token.
- Rendered idle direct submissions immediately as live-pinned user bubbles (and painted the post-Enter frame before non-critical history and draft disk writes), reconciling seamlessly with zero row shift when durable `user/message` events settle after prompt assembly and pre-step hooks.
- Surfaced waking non-human turn triggers (`schedule`, `goal`, `tool-jobs`, `subagent-settled`, `agent-message`, `team-message`, `webhook`, and `cordis-host-runner`) as concise single-line transcript notices (with `Ctrl+O` expansion for multi-line or long payloads) while keeping ordinary context injections in `/trajectory`.

### Removed

- Removed the upstream-retired workflow and Ralph tool rows (`@deepseek-ai/dsh-workflow`, `@deepseek-ai/dsh-workflow-ptc`, `@deepseek-ai/dsh-tool-workflow`, and `@deepseek-ai/dsh-tool-ralph`) and the **Ralph loop** optional feature toggle; historical `tool-workflow/*` records in earlier session logs still replay read-only.

## [0.34.2] - 2026-12-18

### Added

- Added the connector account registry and `/plugins` → Connectors: install official connectors on demand and manage their account status, login links, and actions in the terminal without Web or Typert dependencies.
- Added opt-in Forge PR/MR integration (experimental, off by default): `/pr` and `/mr` inspect bound change requests, reuse the Diff reader, browse checks and review threads, show readiness/sign-in guidance, and quote feedback into the composer draft.
- Added the opt-in Timeline task tree (experimental, off by default with timed reports disabled): a one-line progress bar above the composer, `Alt+T` and bare `/timeline` controls with a tree browser, read-only report reader, task details, and `.timeline.json` import/export.

### Changed

- Collapsed the Terminal status-line item toggles and reset into a **Customize items…** subpage, added live state summaries to Subagents, Web search and fetch, and Endpoints and model lists, made Tool parallelism save directly without a draft, and added discard confirmation when leaving staged settings forms with unsaved changes.
- Merged the former **Agent presets** settings tab into **General → Session controls** alongside Default/Current access: default and current-session Agent preset now live in General while preserving the Harness preset registry semantics, reducing top-level Settings tabs from six to five.
- Simplified OAR runtime settings into one **External agents (OAR)** hub under `/settings` → `Plugins` → `Agents`: the main list shows one hub row instead of seven runtime rows, the hub owns every switch and lists only active runtimes, enabling additional agents requires a permission-boundary confirmation, runtime pages split Configuration and Advanced, and the two OAR toggles are hidden from Optional features to remove duplicate entry points.
- Upgraded the pinned DeepSeek Harness cohort to `0.3.0-rc.4` (216 resolved DSH packages; Cordis `4.2.1`, Loader/Group/Include `1.2.1`, Timer `1.3.1`, Schemastery `3.20.1`, `@earendil-works/pi-ai` and `@earendil-works/pi-coding-agent` `1.10.0`). Computer use remains off by default via an explicit `ui-cua.enabled: false` override, and when enabled gains the upstream first-use notice, 30-second approval timeout with TUI countdown/hold, and default `computer-use` skill; Bash execution now accepts an omitted `description`.
- Pinned `@deepseek-ai/cordis@4.2.1` and `@deepseek-ai/cordis-plugin-loader` / `-group` / `-include@1.2.1` so fresh npm installs of the packed application resolve the Cordis cohort without peer conflicts.
- Switched external subagents to OAR (`@deepseek-ai/dsh-experimental-subagent-oar` + `@deepseek-ai/dsh-experimental-tool-subagent-oar`): one `subagent_oar` tool supports the seven default runtimes, with Codex and Claude Code enabled by default and Antigravity, Grok, Kimi Code, OpenCode, and Pi off by default behind a permission-boundary confirmation in the **External agents (OAR)** hub (OAR auto-approves/YOLO for those CLI runtimes and runs Pi in-process without a DSH sandbox); replaced the bundled platform runtimes and legacy bundle integrations, and added per-runtime OAR settings (model, effort, timeout, launch arguments, environment overrides).
- Unified the settings hierarchy across `/settings` and its secondary panels: semantic status summaries with color and glyphs, grouped actions with right-aligned state badges, selected-row explanations in previews, danger/muted emphasis, and plugin summary tones in the main settings overlay.
- Improved streaming responsiveness in long sessions by reusing the rendered transcript prefix before the active tail and caching painted sticky prompt labels.

### Fixed

- Stop an idle direct message from briefly flashing as a queued row above the composer before the Harness claims it.
- Let an empty composer highlight the Timeline progress bar with `Up` and open the Timeline controls with `Enter`, while keeping `Alt+T` and bare `/timeline`.
- Improved Simplified Chinese localization for Session Tree labels, actions, and outcomes, status-line visibility labels, restored-setting summaries and notices, plugin settings entries, and Agent preset labels while keeping model, preset, plugin, and field names verbatim; open settings now refresh immediately when the UI language changes.
- Raised the changed-file summary git baseline timeout so slow first-run Linux sandbox startup no longer drops a turn's workspace summary.

## [0.33.0] - 2026-12-15

### Added

- Added opt-in built-in desktop Computer Use (`@deepseek-ai/dsh-cua`, `@deepseek-ai/dsh-computer-use`, and platform-optional `@deepseek-ai/dsh-cua-macos` / `@deepseek-ai/dsh-cua-windows` on macOS and Windows with `agentPreset: code`), disabled by default and toggled live under `/settings → Plugins → Tools → Computer use` with automatic post-enable permission setup guidance, OS permission inspection and requests, system mouse and keyboard policy controls, saved application permission management, and formatted `cua` / `cua_run_code` tool cards.

### Changed

- Upgraded the pinned DeepSeek Harness cohort to `0.3.0-rc.2` (keeping Cordis `4.2.0`, Loader `1.2.0`, Timer `1.3.0`, Schemastery `3.20.0`, and `@earendil-works/pi-ai@1.9.1` aligned across all 209 resolved DSH packages), bringing in upstream `dsh-llm-pi-ai` default `2000px` request image dimension caps, reduced DeepSeek model-listing log noise, and `dsh-agent` test-registration separation.

## [0.32.0] - 2026-12-12

### Added

- Added matched-character highlighting in `@` completion popups and ranked shallow prefix matches in the fallback project file search alongside exact names before deeper hits.
- Added a non-blocking startup warning notice when `keybindings.json` cannot be read, contains invalid JSON, or is not a JSON object while keeping default keybindings active.
- Added DEC Mode 2027 (`?2027`) grapheme cluster width negotiation in `TerminalSession` so supporting terminals enable Mode 2027 when reset and restore it cleanly on handoff and exit while leaving already host-enabled modes untouched.

### Changed

- Upgraded the pinned DeepSeek Harness cohort to `0.3.0-alpha.1` (Cordis `4.2.0`, Loader `1.2.0`, Timer `1.3.0`, Schemastery `3.20.0`, `pi-ai` `1.9.1`), migrating opt-in SSH execution environments to `@deepseek-ai/dsh-exec-host`, `@deepseek-ai/dsh-exec-host-ssh`, `@deepseek-ai/dsh-exec-host-ssh-config`, and `@deepseek-ai/dsh-tool-exec-host` while preserving legacy `workspace-root/change` replay compatibility for earlier remote sessions, mounting `@deepseek-ai/dsh-working-directory-context`, removing the retired `agents` key from `dsh-agent-loop`, and binding `ArraySessionData` instances and `SessionProjectionRegistry` reads (`getProjections`) to `ctx.sessionData`.
- Allowed `/agent` preset selection before the next turn on resumed sessions that have no recorded preset yet via the Harness `agentPresetSelectable` projection.
- Improved TUI rendering responsiveness by lazily sanitizing and skipping frozen scrollback rows during follow paints and OSC 8 link checks, extending non-ASCII fast paths in terminal cell width/slice/link helpers, bounding block-math scanning per paragraph, and reusing unchanged blocks' inline Markdown lexes across streaming updates.

## [0.31.0] - 2026-12-07

### Added

- Mounted `@deepseek-ai/dsh-upstream-skills` in the shipped Cordis composition so CLI connector plugins injecting `upstreamSkills` resolve their GitHub-hosted entry skills on demand.
- Added `Alt+X` (`archive workspace`) in the `/resume` active Session Library view to confirm and archive the listed active sessions via `WorkspaceRegistry.archiveSession` (falling back to local Session Library entries when unavailable), clearing pins while keeping active refusing sessions protected.
- Added collapsed PTC `run_code` sub-call count summaries (`1 sub-call · 1 running`, `2 sub-calls`, `2 sub-calls · 1 failed`) to transcript process rows, invalidating row caches whenever sub-call counts or failure states change.
- Added schema-driven `Compatibility overrides` (`compat`) editors in `/settings → Models` at both provider and per-model levels for `pi-ai` adapters, preserving unknown fields and clearing cleanly via `unset` or `{}` depending on deployment base overrides.
- Added opt-in experimental remote SSH execution environments (`@deepseek-ai/dsh-environment`, `@deepseek-ai/dsh-environment-ssh-config`, `@deepseek-ai/dsh-tool-environment`) behind `/settings → Plugins → Optional features`, with `/env` host and remote directory selection, SHA256 SSH host-key trust confirmation, status-footer and `/context` environment visibility, and local-path guards preventing remote tool cards from opening local files.

### Changed

- Upgraded the pinned DeepSeek Harness cohort to `0.2.3-alpha.4` (Cordis `4.2.0-alpha.3`, Loader `1.2.0-alpha.3`, Timer `1.3.0-alpha.3`, Schemastery `3.20.0-alpha.3`, `pi-ai` `1.8.0`), migrating session store composition and session data handling to `@deepseek-ai/dsh-session-store`, `@deepseek-ai/dsh-session-data`, and `@deepseek-ai/dsh-session-data-persisted`.
- Prevented nested `/btw` and `/side` side consultations inside an already `origin: 'side'` side session, aligning side-conversation semantics with upstream DeepSeek Harness.

### Removed

- Removed the unused `$OMDSH_HOME/omdsh/btw/` private JSON topic index and unreferenced `BtwService.list`, `BtwService.read`, and `topicId` continuation paths while keeping Harness-persisted side-question sessions (`origin: 'side'`).

### Fixed

- Waited for confirmed session persistence (`sessions.flush` returning non-`false`) before clearing local pending-input recovery entries on send and inspected subagent delivery, demoting unpersisted in-flight entries into `/queue` recovery (`retain`) until a subsequent confirmed flush reconciles them.
- Serialized background `resolveAgent`, foreground `/resume`, and `/rename` operations behind per-session handoff locks and adopted resident background handles directly on `/resume` without aborting actively running reminder turns.
- Atomically saved undelivered user-authored `nextStep` and `nextTurn` inbox messages into `/queue` recovery before switching sessions (rolling back on write failure and deduplicating entries still live in Harness inbox after mid-switch restarts).
- Pushed only the actually visible transcript body rows from the last main-screen paint into native scrollback on `/clear` and session boundaries (surviving scroll + refresh sequences), and honored the cleared event sequence across subsequent refreshes.
- Started the `omdsh exec` shutdown timeout immediately on `SIGINT`, `SIGTERM`, and hangup signals even when a plugin stalls boot (still force-exiting at the bounded deadline on stdout `EPIPE`), and restored hidden main-screen cursors on suspend without moving the cursor row or pushing composer chrome into scrollback.
- Kept read-only `omdsh plugin` commands (`list`, `why`, `outdated`, etc., plus `help`) free of profile initialization while treating `audit --fix` as mutating, kept disabled bundles off across offline reinstalls when `node_modules` was absent, and rolled back incompatible upgrades via manifest and lockfile restoration.
- Aligned `.env` layer resolution across `omdsh`, `omdsh doctor`, and startup log setup with process-inherited `$OMDSH_HOME` before resolving home paths without leaking a synthetic `DSH_HOME` into the launch environment snapshot.

## [0.30.0] - 2026-11-30

### Added

- Added a **Default model** (`defaultModel`) selector to `/settings → Agent → Subagents` so new delegations without an explicit model route can default to a chosen provider/model independently of the allowed-model allowlist, or stay unset to inherit the parent route.
- Added `/side` as an alias for `/btw` and recorded `origin: 'side'` on newly created side consultation sessions so they interoperate cleanly with upstream DSH side-conversation filtering.
- Added `@` composer completion and accent mention highlighting for installed plugins (`@[label](dsh-plugin:<package>)`), feeding Harness’s `dsh-plugin-manager` plugin-reference resolver without extra configuration.
- Added Program Resume Protocol (OSC 7577) reporting when `OSC7577_TOKEN` is provided by the terminal, claiming and removing the token from `process.env` before child processes spawn, reporting `omdsh --resume <session-id>` with the workspace directory, and clearing it on exit or terminal handoff.

### Changed

- Upgraded the pinned DeepSeek Harness cohort to `0.2.3-alpha.3` (Cordis `4.2.0-alpha.2`, Loader `1.2.0-alpha.2`, Timer `1.3.0-alpha.2`, Schemastery `3.20.0-alpha.2`, `node-addon-require-builtin@^0.1.10`) and raised the supported Node.js version requirement to `^24.22.3 || >=26.13.1` across manifests, CI, and `omdsh doctor`.
- Aligned runtime composition and TUI behavior with DeepSeek Harness `0.2.3-alpha.3`: migrated from `@deepseek-ai/dsh-tool-executor-native` / `-ptc` to the root tool registry plugins `@deepseek-ai/dsh-tool-registry-native` / `-ptc` (preserving PTC sub-call tool cards and `/mcp` tool discovery via unscoped native-root fallback), removed the retired `@deepseek-ai/dsh-tool-cordis/host` row now that `@deepseek-ai/dsh-cordis-host-runner` registers Host inspect providers (`Service`, `Event`, `Config`, `Runtime`, `Tool`), adopted upstream’s default `apply_patch` availability alongside `edit`, aligned `repeat-tool-reminder` exclusions and wait resets (`todo_write`, `team_task_update`, `update_goal`, `wait_agent`, `job_output`, `ask_user_question`), excluded `origin: 'side'` side-conversation sessions from TUI session trees, recent session lists, and turn file recovery, mounted `@deepseek-ai/dsh-deepseek-auth`, removed the retired `@deepseek-ai/dsh-tool-working-directory` package and migrated live session directory tracking to `workspace-root/change` (pre-`0.2.3` worktree sessions resume in their original project directory and re-enter via `enter_worktree`, logs written with `workspace-root/change` are rejected by older omdsh/DSH readers, while historical tool cards continue resolving relative paths across both event formats), aligned Git Worktrees with `enter_worktree` / `exit_worktree`, let Node PTC follow upstream’s `persistent-in-memory` scoped REPL default (retaining variables across `run_code` calls in a session without top-level `return`), automatically migrated legacy DeepSeek `imageMaxBytes` profile overrides to `imageTargetBytes` with 32 MiB diagnostics, enabled catalog `pi-ai` `reasoningEfforts` editing through `modelOverrides` without pinning the catalog, clarified static `/mcp` connection-status diagnostics and added browser OAuth authorization/cancellation/sign-out actions for `waiting-authorization` managed servers, and updated subagent model selection copy to reflect live per-delegation authorization across sessions.
- Printed the exit resume command (`omdsh --resume <session-id>`) on its own line below the prompt label so terminals can triple-click copy it directly.
- Deduplicated input history across sessions and on submission by moving repeated entries to the newest slot instead of stacking duplicates.
- Displayed a muted column-requirement note above fallback Mermaid source blocks when a valid diagram is wider than the current viewport.

### Fixed

- Handled external `SIGTSTP` signals cleanly in `LocalTui` by restoring terminal modes before suspending and reattaching on `SIGCONT`, added Windows `SIGBREAK` graceful shutdown in `omdsh` and `omdsh exec`, and waited up to 500 ms for backpressured `stdout` to drain before forced signal exit.
- Downgraded GNU `screen` sessions to 256-color output even when `COLORTERM=truecolor` is inherited from the outer terminal, passed `--type text/plain` to Wayland `wl-copy` so text copies are not misclassified as binary, and recognized `ORCA_IMAGE_PROTOCOL=kitty` for inline image previews.
- Stopped unclosed currency amounts (`$50`, `+$50`) from swallowing subsequent Markdown formatting (`_italic_`, `**bold**`) as pending math, omitted inline and block HTML comments (`<!-- ... -->`) from rendered output, capped OSC 8 hyperlink payloads at 8192 bytes, and stopped bare GFM URLs before CJK and fullwidth punctuation.
- Applied the selected autocomplete item before submitting follow-up (`Alt+Enter`), steer (`Alt+S`), or alternate-send drafts, and preserved the highlighted option in filterable lists and file-browser search when moving the filter cursor without changing the query text.

## [0.29.4] - 2026-11-22

### Fixed

- Aligned in-turn process notices (such as background job settlement rows) to the standard two-cell process margin instead of column 0, and styled intentionally stopped (`killed`) background job notices as neutral info rather than red errors.

## [0.29.3] - 2026-11-22

### Changed

- Styled `/btw` side-question panes and folded/expanded transcript aside blocks with a dedicated mauve surface (`asideBg`) and matching vertical padding across dark, light, and system themes so side answers stay visually distinct from main conversation messages and tool cards.

### Fixed

- Added top and bottom tinted padding rows to `!` shell command cards so their vertical spacing matches regular user messages and tool cards, and avoided an extra blank row when shell output contains only a trailing prompt.

## [0.29.2] - 2026-11-21

### Added

- Clicking local file links (including relative paths, `~/...`, `file://` URIs, and `#L…` / `:line` locators) in Markdown replies now opens the built-in full-screen file/image previewer at the referenced line without disturbing native scrollback; rendered Markdown previews also support clicking relative links with a back stack and `R` to reload.

### Fixed

- Closed active SGR attributes (`underline`, `strike`, `inverse`, `bold`/`dim`, `italic`, foreground, and background) at wrapped line breaks in `restabilizeWrapSegments` so wrapped Markdown links and styled spans no longer bleed underlines or styling into trailing row padding or the next line's leading indentation.

## [0.29.1] - 2026-11-21

### Changed

- Improved long-session and streaming TUI responsiveness by caching streaming Markdown prefixes, `fitFrame` width checks, theme palettes/SGR sequences, and transcript sticky headers, and fixing quadratic draft line-wrapping in `wrapIndexed`.
- Removed the no-op `tui-command-terminal` composition mount, unused `/loop` footer rendering and timers, and unused package dependencies (`@deepseek-ai/dsh-experimental-worktree` from `@agi-fans/dsh-tui` and `@deepseek-ai/dsh-tmux-context` from `@agi-fans/oh-my-dsh`).

### Deprecated

- Deprecated `TuiLoopStatus` and `TuiService.setLoopStatus` in `@agi-fans/dsh-tui` (now a no-op retained for backward compatibility after `/loop` removal).

### Fixed

- Guarded `LocalTui`, `TerminalSession`, `SessionRuntime`, and `runner` against post-disposal terminal writes, stale cold subagent transcript inspections overwriting a newly opened session, superseded `/btw` responses painting into the active pane, leaked abort listeners, concurrent model/skill/settings updates, and `/rewind` cancellation clobbering.
- Prevented `MainScreenRenderer` from retaining unconfirmable resize records, failing to recover tail tracking after an unfollowed width wrap, or carrying old-document credits across `startEpoch()`, while bounding scrollback history memory and making steady-state credit checks O(1).
- Fixed short-session width clamping (`fitFrame` double-counted `topPad`), `colorDepth`/`compactLinks`/`turnDetailsKey` transcript cache keys, V8 argument-spread `RangeError` on very large transcripts, throttled Shell card output flushing on failure, supplementary CJK / combining-mark / ZWSP width measurement, compound SGR wrap preservation, duplicate OSC 8 link closing in `sliceCells`, `omdsh doctor` environment propagation for inline image detection, and missing Chinese UI translations (`Expand`, `search`, and plugin-market notices).

## [0.29.0] - 2026-11-20

### Changed

- Upgraded DeepSeek Harness to `0.2.2-rc.5`. The terminal displays DeepSeek’s content-refusal error, and `omdsh exec --json` reports **`CONTENT_REFUSED`** for these refusals in place of `MALFORMED_RESPONSE`.
- Docked `/settings` as a compact panel above the live status footer so the live transcript and footer remain visible while editing. Status line changes apply and highlight directly on the real footer below the panel (removing the duplicate in-panel example preview), and save confirmations display transiently in the panel instead of appending transcript notices.
- Reserved warning-colored prompt card borders for permission approvals and armed confirmations while routine pickers use calm borders. Removed the redundant `omdsh · ` prefix from reader, plan-review, image-preview, and session-tree headers, omitted the empty double header line on subtitle-free document readers, deduplicated leading document and section headings that repeat the frame title or subtitle, and aligned the `/context` 5×8 occupancy grid with its summary rows. Unified history search and file browser selection chrome (`❯`, edge scroll markers, and `(n/total)` counters), and collapsed unfocused Todos and Subagents to single-line summaries on cramped terminals.

### Fixed

- Multi-step flows launched from `/settings` transition directly between prompts without flashing Settings or the composer between steps. Opening a bottom card on a short session keeps the transcript anchored above the card instead of jumping to the top. Settings search now displays a cursor at the query position, and composer bottom-border confirmations keep symmetrical padding.
- Settings, history search, and completion handle their own navigation keys. The composer navigates wrapped lines and displays pasted tabs. Kitty keypad digits enter text, and history editing preserves whole emoji.
- Model menus keep all selected modalities and reasoning levels, and choice lists reject disabled items. Long prompt details page separately while keeping choices or the answer field visible.
- Transcript search opens with a draft in the composer, accepts pasted queries, and jumps to the matching row in expanded command output and side answers while preserving native scrollback. Sticky prompt labels mask secrets.
- Clearing a recalled follow-up releases the queue. If recall displaced an unsent draft, cancellation restores it and returns the original message to the queue for delivery. Other waiting messages resume delivery without another keypress, and cleared drafts remain undoable. Deleting a pasted command clears its literal-text guard, and undo restores it.
- Status settings restore inherited density and item visibility. Document paging keeps boundary lines readable. File review restores the previous reading position on filter cancellation and blocks actions when the filter finds no files.
- Settings and history search scroll with the mouse. The session tree scrolls its preview under the pointer, image preview actions respond to clicks, and in-progress todos have a distinct marker in monochrome.
- Invalid attachment paths and MCP wizard fields stay open for correction. Esc can interrupt a running Shell command from an empty composer.
- Terminal wrapping preserves Markdown styling, hyperlink boundaries, and tool-output indentation. Narrow settings rows retain their values, and triple-click selects a line from its trailing space. Piped prompts accept input before the composer starts, preserve approval answers such as `yes`, and accept numbered choices with custom text. Buffered input resumes when a progress prompt closes.
- Slash completion selects the best match as the query changes. File and session completion counts only selectable results.
- Sticky transcript labels leave visible transcript content intact. During a turn, Ctrl+C clears a draft or interrupts work. At idle, a prompt confirms the second-press exit gesture.
- Expanded PTC cards show source and output in separate sections. Shell cards show the exit code once when a job reports it.
- Ctrl+O opens tool details after resuming a session.
- Chinese UI copy covers transcript summaries, completion hints, and more command and model-picker labels.
- Narrow footers keep the end of the workspace path and prioritize the Git branch. Throughput waits for a measurable decode interval, and transcript summaries label sub-second turns as `<1s`.

## [0.28.0] - 2026-11-15

### Added

- Live runtime MCP server management (`@deepseek-ai/dsh-mcp-manager`) in `/mcp` and **Settings → Plugins → Integrations → MCP servers**: add `stdio` or `streamable-http` servers with `${credential:NAME}` secret templates, enable or disable servers, run non-disruptive `probe` checks, `restart` connections, remove or restore inherited definitions, and inspect live connection status alongside static `mcp.json` entries.
- Opt-in Agent Teams shared task board (`@deepseek-ai/dsh-agent-team` and `@deepseek-ai/dsh-tool-agent-team`): toggle session-scoped Team mode and inspect tasks, dependencies, owners, and write-scope overlap warnings with `/team [on|off|status]`, with dedicated `team_task_*` transcript cards.
- **Tmux location context** (`@deepseek-ai/dsh-tmux-context`) in **Settings → Plugins → Tools**, enabled by default: mounts automatically inside real POSIX tmux panes (`$TMUX_PANE`) with zero overhead outside tmux and injects session, window, pane, and layout context when the pane layout changes.
- Active account notifications in **Settings → Models → DeepSeek account**, with localized content, action links, and per-notice dismissal without interrupting turns.
- **Search billing** and **Fetch billing** (`auto`, `account`, or `api-key`) in **Settings → Plugins → Web search and fetch** for the DeepSeek Search and Fetch APIs.
- **Details** (bundle README and documentation) and **Update** (registry version picker and Git commit updates with cancellation and rollback summaries) in `/plugins` → Bundles, plus `Update available` and `Included with omdsh` statuses in **Discover** with in-place bundle updates.
- Default-enabled `@deepseek-ai/dsh-experimental-tool-worktree` bundle (can be disabled in `/plugins` → Bundles), exposing `create_worktree` and **Keep worktrees when archiving** in **Settings → Plugins → Tools** seeded to On (`retainOnArchive: true`) so archiving a session in `/resume` preserves its session-created worktrees unless turned off.
- Default-enabled `@deepseek-ai/dsh-experimental-auto-review` bundle (can be disabled in `/plugins` → Bundles), adding the session-scoped **Auto review** Access mode in `/permission` behind explicit confirmation (while keeping **Workspace write** as the default Access), with model pre-execution review and localized approval reasons whose remembered rules remain language-invariant.
- Shared deliverable and workspace file-reference prompt guidance (`@deepseek-ai/dsh-deliverable-file-references`) in the Standard, PTC (`code`), and Creator (`cordis`) presets.
- Fallback tool-card formatting for `wait_agent` and named subagent catalog entries (`name` and slash-separated `path`) across transcript cards, the subagent roster, and `/trajectory`.

### Changed

- Automatic session titles use `@deepseek-ai/dsh-session-title-all-prompts-llm` by default (`maxOutputTokens: 4096`, matching upstream `dsh-base`), summarizing the first prompt and refreshing automatic titles only when later messages materially shift the topic while leaving manual renames untouched.
- `subagent-control` defaults `interrupt: false` to match upstream `dsh-base`, leaving model coordination on `send_message`, `wait_agent`, and `list_agents` while keeping manual `Ctrl+C` interruption in child inspection.
- Subagent roster and `omdsh exec` tracking include delegated descendants across all depths (`depth >= 1`), including cold grandchildren on resumed sessions.
- Session Library archive and restore actions (`Alt+A` in `/resume`) synchronize with the Harness workspace registry.

### Fixed

- System **Open** actions in the file reader, image preview, `/attach`, and `/export` use `@deepseek-ai/dsh-native-command`, honoring cancellation, preferring `$BROWSER` or browser opening for `.html`/`.htm`/`.svg` files, handing WSL paths to the Windows desktop via `wslpath -w`, and treating Windows `explorer.exe` delegated exit code `1` as success with URI-character escaping.
- `send_message` and `interrupt_agent` tool cards read the `0.2.2-rc.3` `{ agent }` argument before legacy ID fields, and `subagent` / `subagent_fork` cards include `args.name` when present.
- Removed the unused `apiKeyEnv` override on `web-deepseek-api` in the shipped composition, aligned its settings field mapping with `0.2.2-rc.3`, and updated the **Direct fetch** (`http`) description to state accurately that local and intranet addresses are reachable.

### Removed

- Dropped the unmounted `@deepseek-ai/dsh-command-feedback` and `@deepseek-ai/dsh-message-feedback` runtime dependencies.

## [0.27.0] - 2026-11-14

### Changed

- Upgraded the pinned DeepSeek Harness cohort from `0.2.2-rc.1` to `0.2.2-rc.3`. The unified `@deepseek-ai/dsh-deepseek-account` now owns browser sign-in, profile, balance, and account notifications; the retired `dsh-deepseek-account-platform` is no longer installed.
- Subagent follow-ups now deliver through the published host prompt API and accept text and images; a draft that contains files is rejected with a notice. A continuable child can receive a follow-up even when its parent is no longer live.
- The `cordis` preset now exposes the published `dsh-doc` authoring skill, which replaces the four previous Creator skills.
- Releases publish both npm packages from GitHub Actions through npm trusted publishing (OIDC) with provenance when a `vX.Y.Z` tag is pushed, and the GitHub Release is created from `CHANGELOG.md` after both packages publish.

## [0.26.1] - 2026-11-12

### Fixed

- OSC 7501 lifecycle reporting emits live `done`, `blocked`, and `error` states immediately instead of clearing program status when turns finish or notifications are muted, keeping completed sessions visible in Herdr App. Session names use the OSC 7501 `title` field, context compaction reports `working`, native-status terminals omit duplicate state and app labels from window titles, clipboard copies forward over OSC 52 in `herdr-core` terminals, and nested `omdsh` processes no longer claim a parent Herdr pane.

## [0.26.0] - 2026-11-10

### Added

- Click composer text to position the caret and click or scroll completions without sending. Ctrl+Shift+Up/Down jumps between prompts while preserving the draft.
- Selected text in the Diff browser's comparison and current-file views can be quoted into the composer with Alt+Y or Q.

### Changed

- Keyboard defaults account for local WSL, retain terminal lifecycle controls, and offer clipboard alternatives without taking over file-preview shortcuts. Forwarded Command keys support line editing, undo and macOS clipboard input; custom bindings accept Command/Option names. Busy-send hints use confirmed keyboard support and retain fixed Queue/Steer fallbacks.
- **Breaking:** Ctrl+Enter now sends instead of inserting a newline. Shift+Enter and Ctrl+J retain newlines, and existing Queue/Steer shortcuts keep their meaning. The setting “Send behavior while busy” follows DeepSeek Harness, with Cmd/Ctrl+Enter selecting the other Queue/Steer mode.

### Fixed

- Subagent inspection shows the viewed child's model, statistics and Access rather than the parent's; unavailable values remain unspecified. Activity totals exclude inherited parent history, window titles retain the root session's workspace, and returning restores its directory and completions.
- Resuming a content-search result opens the same query in the transcript after preserving native history, including when the Session Library refresh fails. Search positions survive redraws, tool-catalog refreshes, resizing and closing the search.
- Prompt jumps move from the current reading position, respect history-search input ownership and reset their anchor after other navigation.
- Clicking composer text refreshes completions and returns keyboard focus from transcript search, process browsing and the subagent roster.
- File-reader selection quoting respects search, help and action-menu input ownership and is disabled in read-only child views.
- Release validation stays responsive during slow package installs and recognizes the Windows paste shortcut correctly.

## [0.25.0] - 2026-11-09

### Added

- Terminals receive the active session directory, indeterminate progress, paused and failed states, and permission, question, or sign-in waiting reasons.

### Fixed

- Transcript repaints preserve terminal activity, and suspension, external editors, and emergency exits release owned terminal metadata before handing control back.
- Native lifecycle notifications and terminal notices share notification preferences, focus checks, and event coalescing to prevent duplicate or stale alerts.
- Submitted and resumed image messages use numbered image labels with available dimensions, matching the composer format across image conversions and mixed content.
- Copies inside Herdr reach the attached terminal and its clipboard confirmation even after a successful local clipboard write.
- Automatic selection copies show delivery feedback in the transcript and document, Diff, and Trajectory readers, with Copy and Quote actions alongside feedback when space permits.
- Queue, Steer, and send placeholders hide when the composer contains text or images, including writable subagent drafts.
- Completed turns refill the live viewport with earlier replies when Thinking and tool calls fold.
- Linux CI stays on Ubuntu 24.04 while file-recovery sandbox tests on Ubuntu 26.04 are investigated.

## [0.24.1] - 2026-11-09

### Changed

- Collapsed file-edit summaries color added and removed line counts with the active Diff palette.
- Expanded tool details use distinct pending, successful, and failed background surfaces in formatted and raw views.

### Fixed

- Multiline and wrapped user messages keep consistent left and right padding while preserving indentation and blank lines.
- Restored long pastes and image drafts retain their payloads and positions through repeated marker labels, editing, undo, and saved drafts.
- Image pastes cancel when the session or prompt changes, including Enter keys waiting for the cancelled paste.
- Image path batches retain readable files, report unreadable ones, and check each loaded image through Harness admission.
- Clipboard text normalizes CRLF and CR line endings, and mixed image messages preserve original indentation and whitespace.

## [0.24.0] - 2026-11-08

### Added

- Click a Changed summary to browse its recorded turn comparison, or a file row to select that file directly. Drag selection and composer drafts are preserved.
- General settings end with a File change summary toggle, enabled by default, that controls summary visibility while retaining recorded comparisons.

### Changed

- General, Agent presets, Plugins and Advanced settings group controls by purpose. Record file changes names the recording feature separately from the File change summary display preference.
- Models settings group model selection, accounts and API keys, and connection settings under clear headings. Sign-in and sign-out actions name their API key behavior, and provider configuration is labelled Endpoints and model lists.

### Fixed

- Thinking in turns and File change summary no longer repeat in Advanced settings.
- Scrolling a transcript that fits the viewport keeps its position stable during live updates.
- Collapsed Thinking and tool rows use consistent spacing as replies stream in, with gaps retained around prose and expanded details.

## [0.23.1] - 2026-11-07

### Changed

- Resume completion leads with conversation titles, activity time, and status instead of long session IDs. Titles and IDs remain searchable; duplicate titles show a short ID for distinction.

### Fixed

- Command completion loads model providers independently, retains the last successful catalog after failures, and updates session candidates without waiting for model catalogs. Superseded results cannot overwrite newer choices.
- Login no longer offers unsupported provider arguments in completion. `/login` opens the provider chooser.
- Completing a command or argument with the cursor in the middle replaces its remaining text correctly. Command-name completion preserves existing arguments.
- Relative export paths resolve from the session's current working directory.
- Cancelling or leaving an empty path in Add a file returns to the attachment picker.
- Wrapped diff and source previews no longer leak syntax colors into file names or pane padding.
- Editing an earlier turn from Session Tree cancels inherited pending input in the new branch, so sending the edited draft runs the revised request directly.
- Model shortcuts accept the same `provider/model` IDs shown by completion and the picker, including model IDs with slashes or colon tags.
- Sending a message while idle no longer flashes a queue-consumption notice; queued follow-ups and steering retain their confirmations.
- Session Library, resume completion, recent-session shortcuts, and content search stay within the current working directory. Explicit session IDs can still resume sessions from other directories.

## [0.23.0] - 2026-11-06

### Added

- Model selection shows ready providers while slower catalogs load, keeps the picker responsive during refresh, and discards results after closing or starting a newer refresh.

- Session Library loads additional content-search matches and preserves the list after a failed resume or cancelled migration.

- Plugin discovery supports loading more results, per-source retries and cancellable loading feedback. Successful sources and previously loaded results remain available when another source fails.

- Selected tools offer a clickable action menu; selected text offers Copy and Quote buttons. Read tool actions copy or quote retained source ranges without display line numbers or wrapping.

- Keybindings includes Test keys to inspect terminal input without running shortcuts or editing drafts. Standard F1–F12 terminal sequences and modifiers are recognized.

- Alt+A opens actions for the current tool: copy its command or result, or view declared files. Terminal command copying also supports PowerShell and provider-declared terminal calls.

- Alt+Y appends selected text as a Markdown quote without sending, preserving the draft and attachments and leaving copy-on-select unchanged.

- Search file previews offer each matching line separately, retain its snippet, and open at the selected line while preserving the transcript reading position.

- Process arrows support mouse expansion alongside keyboard navigation. Titles and paths remain selectable, and dragging from an arrow into text selects without toggling.

- Alt+G and Settings → General → Current goal open live goal controls for editing, pausing, resuming and confirmed clearing. The goal bar distinguishes saved active goals awaiting authorization from armed continuation; stale edits retain their draft and exhausted goals explain the round limit.

- `/mcp` offers selectable registration diagnostics, startup errors, available tools, and the session’s latest ten MCP calls, including programmatic sub-calls. Refresh preserves the previous snapshot on failure; live connection and authentication status remain unavailable in the published Harness API.

- `/schedule` supports pause, resume and immediate delivery without moving the next occurrence, live task state, and paginated delivery history. Busy tasks and minimum run intervals are explained; failed refreshes preserve loaded records and concurrent edits cannot silently overwrite newer changes. Task details use compact spacing, and card lists reduce visible choices to make room for details and the footer in short terminals.

- DeepSeek account settings show profile and separate recharge/bonus balances, support refresh, browser sign-in cancellation and confirmed sign-out, and open account model selection directly. Account requests follow the UI language; live credential changes clear stale details and expiry notices are not replayed.

- Web search and fetch settings share one staged editor with live provider choices, availability labels, result and request limits, and write-only legacy credentials. Apply saves provider settings before switching routes and retains unfinished changes for retry.

- Model lists support individual add, delete and keyboard reordering, with editable names, token capacities and input types. Custom APIs expose schema-defined reasoning levels and API values; edits remain in the provider draft until Apply.

- Settings → Models manages provider credentials, endpoints and model lists, with catalog adoption, custom APIs and scoped deletion. Drafts survive save failures, existing model options are retained, and provider edits keep the selected model.

- Workflow runs are selectable in the shared agent roster. Browse live phases and members with filtering and folding, then open eligible running local children without losing the composer draft.

- Subagent views support their own Message Queue through Alt+Q or `/queue`, including editing, withdrawal, reordering and Queue-to-Steer transfer. Alt+Up recalls a child’s latest next-turn message, retaining drafts and attachments across navigation.

- Continuable subagents support the same Queue/Steer input preference and attachment delivery as the parent. Their accepted messages appear in the inspected transcript, and local approval requests identify the child that needs a decision.

- Enter while running can default to Queue or Steer, with a matching composer hint. Explicit shortcuts keep their meaning, and direct steering accepts images and files with failed submissions restored as unsent drafts.

- Message Queue can promote an accepted next-turn message to next-step steering with Alt+S while a turn runs, retaining its identity, text, images and files. Failed transfers return to the queue, or to an unsent draft if the queue cannot be restored.

- Independent UI and response languages: English or Simplified Chinese interface text switches immediately, while responses can follow the UI from the next turn. New profiles default to Follow UI; existing response preferences and terminal history are preserved.

- Settings exposes default access and Agent presets for new sessions, separately from current-session controls. Plugin configuration is also available from `/plugins`.
- `/agent creator` and the Plugins menu open Creator to author Harness plugins, preserving session drafts without sending a prompt or changing the default Agent preset.

### Changed

- Long-session recovery avoids repeated history scans. Markdown previews reuse their layout while scrolling, unwrapped source readers format only visible rows when panning, and streaming replies reuse unchanged Markdown blocks and padded lines.

- Slash completion and Help share localized command search, including common Chinese task keywords. Settings show scope and save behavior in a fixed location, with pending-change counts in staged forms.

- Plugin configuration and bundle pages return through their parent lists with filters and selection preserved. Discover retains search results through cancellation, incompatibility and retry, and plugin operation results stay beside their controls with full logs available on demand. Agent composition opens in a searchable, copyable reader.

- MCP, job, schedule and Session Library lists retain browsing filters across details and actions. Session search feedback stays in the library.

- Native plugin installation status opens in a structured reader with refresh, copying and return to the selected action. Integration menus show a compact summary with full guidance under Usage notes.

- Tools, model favorites and plugin-entry browsing retain filters and selection while navigating details or taking actions. Plugin entries offer scrollable, copyable descriptions, load state and diagnostics, including read-only entries.

- Interactive export retains the format and destination after a save error so the path can be corrected and retried.

- Choice lists support mouse selection, wheel navigation and clickable actions while preserving text selection. Session Library uses Alt+R to rename and Alt+P to pin without interrupting search.

- `/tools` provides a searchable catalog and complete descriptions. MCP browsing adds server entries with tool counts and recent calls. Jobs and stored text attachments open directly in their readers, with actions available alongside the content.

- Model pickers support Alt+F to toggle favorites and Alt+A to browse them. `/model favorites` opens the picker, and the model-switch scope is shown before selection.

- `/export` guides format and path selection and offers Open and Copy path after completion. All export formats protect existing files, and `/export markdown` correctly uses the default Markdown filename.

- `/context` opens a live occupancy and session overview with responsive charts, searchable details, session ID copying, and access to compaction. Text-reader action buttons support mouse clicks.

- Help offers a filterable command picker that inserts commands for review, with searchable shortcut sections including Diff controls. Changelog offers release and category navigation. Command outputs support click-to-expand and a searchable reader with section navigation, page and diagnostic-field copying, and restored reading positions. Session and context summaries prioritize current settings and occupancy.

- Diff review keeps file navigation beside the comparison on wide terminals, with change status, line deltas, filtering, remembered reading positions, clickable file rows and independent wheel scrolling. Narrow terminals retain a single-pane reader, text remains selectable, and secondary actions are grouped in a keyboard-accessible menu. Missing turn comparisons are explicit instead of falling back to current content; untracked files show additions.

- Trajectory uses readable summaries, folded context and nested calls, a wider detail pane, and Overview/Input/Result/Raw sections. Click and wheel navigation preserve text selection; keyboard focus, full-screen details, copying, problem filtering and slow-call navigation make long runs easier to inspect. Timing bars explicitly show accumulated durations without counting enclosed PTC calls twice.

- Refined dark and light palettes based on Catppuccin Mocha and Latte, with blue interaction accents, readable comments and thinking text, and neutral tool details. Theme choices remain dark, light and system.

- Markdown uses quieter heading markers, code-language labels and fewer table dividers. Known hyperlink-capable terminals compact long named web links while preserving full targets and original copied Markdown; other terminals keep visible addresses.

- Long tool details keep their title in the viewport’s existing context row. Home returns to the current tool title, and closing then reopening a tool restores its reading position within the same inspection and layout.

- Expanded tools show readable commands, file contents, diffs and search results on quiet detail surfaces; Alt+O retains complete parameters and results. Process indentation is consistent, Thinking previews follow the latest stable paragraph, and the return-to-latest control is less prominent.

- Thinking and tool calls start as compact, individually expandable rows. Ctrl+O browses live or completed work with arrow keys and Enter; Esc returns to the composer. Completed turns retain every assistant reply and failure fact, and items under inspection stay open through completion. Existing explicit thinking preferences are retained.

- Skills appear as `/<name>` with localized markers for user-only invocation. Requests can carry ordered images and files. Commands take precedence over same-named skills, which remain invocable within a sentence. The `/skill:<name>` spelling is no longer supported.

- `/jobs` offers a live searchable list, progress and terminal reasons, confirmed stopping, and a following output reader. Observing stdout, stderr and narration leaves the model’s output cursor untouched; retention gaps and view clipping are explicit, and browsing yields to approvals.

- Compaction keeps the composer editable and queues new messages until it finishes. Saved summaries expand with Ctrl+O, remain readable after resume, and appear once without a duplicate command result. Closing inspection folds expanded outputs again.

- `Alt+R` and `/continue` continue eligible failed model generations without duplicating the original prompt. The shortcut requires an empty composer and preserves drafts; `/retry` explicitly resends the latest human prompt with its ordered images and files. Resume preserves continuation eligibility without automatic replay.

- Typed slash commands now admit staged files as well as images, including during a running turn. Commands that reject attachments keep the complete draft instead of sending the slash text to the model; pasted literal text and explicit Steer remain messages. Mixed attachment order survives retries and queue recall; TUI submission segments now include file entries.

- Plan mode gives the empty composer a planning hint and separates optional revision feedback from the approval decision.

- Shell and tool parallelism settings now stage edits and inheritance resets until Apply, retain drafts after save failures, and reject stale writes. Shell keeps readable units and validates limits before they can fail a command.

- Subagent settings combine delegation limits and model choices in one draft, with Apply, cancellation, inheritance resets, catalog refresh and retry, and independent recovery from partial save failures.

- TUI integrators receive steering through `readInput()` with `TuiSubmission.delivery: 'steer'`; the text-only `setSteerHandler` callback is removed. Consumers must route the delivery intent through the corresponding Harness entry.

- Running input distinguishes Steer for the next step, Queue for the next turn, and submissions awaiting acceptance, with localized queue controls and brief consumption feedback.

- The bottom status footer and its preview keep English labels in every UI language. Status settings use clearer metric names, explain disabled metrics and narrow-width hiding, and preview the session-title toggle with labelled example data.

- Settings groups Harness controls under General, Models, Agent presets and Plugins, with appearance, input and status-line preferences together under Terminal.
- `/model` selection uses the selected model's default reasoning effort, matching Harness. Use `/model reasoning` to change it explicitly; saved favorites retain their explicit effort.
- The built-in `cordis` preset is displayed as Creator; its configuration and session identity remain `cordis`.

- The pinned DeepSeek Harness cohort moves from `0.2.1-rc.5` to `0.2.2-rc.1` across all 145 runtime packages, and the `examples/hello` fixture follows it. Cordis moves to `4.1.0`, the loader family to `1.1.0`, the timer to `1.2.0`, and Schemastery to `3.19.0`, because the new cohort declares those as peers and refuses to resolve against `4.0.5`.

- Model selection now belongs to the Session. The Harness records a durable `modelSelection` projection and hands every Agent its own `model` reader, so omdsh no longer keeps a selection beside the Agent: `/model`, resume, forks, and side consultations read and record through that one source. A resumed session therefore keeps the model it recorded instead of adopting the model the TUI was showing, which is the Harness's documented resume behaviour.

- Tool execution left the tool registry for explicit executor plugins. The deployment mounts the native executor, the `code` preset mounts the PTC executor in its own scope, and side consultations inherit native instead of declaring a presentation. Because a tool registers into the Agent scope its preset composes, the model-facing `workflow_run` tool now lives in the native presets rather than deployment-wide: the PTC preset simply never registers it, instead of denying a name its own scope could no longer see.

- `/schedule` follows the reshaped reminder contract: an edit is one closed request (`patch` plus the `updatedAt` the editor read), listing is by recorded involvement rather than a single owning session, a paused reminder reads as paused with the instant it will fire, and recurrence can now be an RFC 5545 rule.

- Subagent model discovery is its own opt-in, so the sampled delegation variant asks for `modelDiscovery` explicitly; the model-selectable child fields are requested by `modelSelection`.

- `omdsh exec` disables the Harness module watcher. A one-shot run never observes a reload, and on a fresh home its first-boot refresh stays pending while the loader shuts down, which leaves the timer service waiting on the refresh that is waiting for the timer.

### Fixed

- The website’s terminal illustration follows the compact Header and folded turn presentation, and its performance cards use the November 2026 report.

- The website’s language switch on the 404 page opens the Chinese homepage.

- Shell output sharing confirms accepted delivery, preserves captured output after failure and retries delivery without rerunning the command. Failed and unknown commands restore their input for correction.

- Multi-select questions preserve supplementary text and punctuation in option labels, and restore both choices and text when navigating between questions.

- Model provider and Web settings can load current configuration while retaining drafts and resolving field conflicts before saving.

- Model selection keeps the live status accurate when saving the default fails and offers a retry. Model browsing retains healthy providers and supports refreshing failed catalogs.

- Settings drafts can load concurrent changes and resolve conflicting fields without re-entering edits. DeepSeek API-key sign-in can retry validation or storage in place.

- Custom provider setup retains non-secret drafts when stepping back and retries invalid fields in place. Approval rules return through Access with inline revocation feedback, and export actions remain available after copying, opening or an action failure.

- Browsing approval rules or cancelling Full access confirmation preserves the persistent composer Shell. Shell cleanup happens after confirming an Access change.

- Plugin configuration opens with the required Settings and Credentials service scopes, including native integration settings reached from Bundles.

- List previews reserve indentation before wrapping, keeping long text and Markdown aligned. Filter cursors stay on the input row when questions, diagnostics or previews wrap.

- Text readers accept mouse-wheel and trackpad scrolling, with drag selection and copying. Scrolling stays within the preview and restores the conversation position on close; live source readers pause when scrolled.

- Trajectory correctly associates native and PTC tool results, including failures and empty outputs, and loads tool schemas from request headers. Finished calls no longer remain live; interrupted calls and partial history do not invent successful results or durations. Detail scrolling stops at its bounds and can move back immediately after End. Selecting text in a full-screen view no longer paints chat content over the selection.

- Markdown headings, quotes and nested emphasis retain their styles after inline code and links.

- Copy and quote feedback temporarily overrides process-navigation hints; tool action menus identify the command or file.

- Expanded tool details have top and bottom breathing room. Terminal results no longer receive inferred shell syntax colors, and Read keeps line numbers aligned independently of wrapped source text.

- Process disclosures accept clicks across the left gutter and tolerate small pointer movements and streaming preview updates, while text selection and stale-layout protection remain intact.

- Replacing a session cancels its visible and queued questions and approvals, including local child approvals. Late answers cannot approve actions, send rejection notes, or save rules after cancellation.

- Local pending input stays with its original session and survives restart with attachments and delivery intent. Recovered entries wait for confirmation in Message Queue; recorded Harness message identities prevent accepted input from returning. Failed sends restore to the originating session, and recalling a queue entry retains newer input across navigation and exit.

- Harness plan reviews open the full scrolling reader, keep revision text such as `Approve` from approving a plan, and preserve feedback drafts when returning to review. Cancelling a pending mode change no longer displays the opposite Plan state.

- Filterable lists show a plain placeholder that disappears when typing, without a persistent search glyph; the caret follows the insertion point when editing a query.

- Provider sign-in badges and other list statuses align to the same right edge, including mixed-length labels and narrow terminals.

- Selector scroll hints follow the interface language.

- Quitting the interactive terminal no longer waits indefinitely for background workflows or subagents. Piped input still waits for accepted work to finish.

- Tree selectors translate navigation hints with the interface language and no longer offer Enter on headings or unavailable rows.

- Workflow updates now reach the terminal roster, including runs with no local child rows. Runs abandoned at a crash or fork boundary display Interrupted; ordinary turn completion does not mark background runs as finished.

- Free-text prompts, including queued-message edits, no longer show an unrelated empty-list or no-match warning.

- Subagent shortcuts target the inspected child, Ctrl-C leaves parent turns and Shell commands running, and failed or cancelled submissions return to the original child draft. Stopped children no longer appear as failed, continuable idle children show Ready, and roster selection stays with the same child when rows reorder.

- Interrupting a turn preserves all accepted Queue and Steer messages and attachments instead of clearing the inbox. Interrupted queue edits return to the original session draft; editing a waiting image message sends the revised text instead of stale image-placement text.

### Removed

- Startup Tips, leaving a compact logo, product name, version and slogan.

- `/session`; current-session information is available in `/context`.

## [0.22.0] - 2026-10-31

### Added

- `previewFormat` on a prompt option, and `disabled` on a row. The first ends a real ambiguity: the same `preview` field was rendered as markdown by the tree page and as plain text by the composer card, so an option read differently depending on which surface opened it — markdown is now opt-in and plain is the only default. The second is for a row that groups others: focusable, dimmed, and carrying no answer, so Enter on it stays put instead of closing the surface with a value nobody chose.

- Reaching a `/trajectory` detail pane no longer costs the scroll: `↑`/`↓` and the mouse wheel scroll the open pane instead of moving the record selection under the reader.

- `/trajectory` opens with a timing overview: one bar per lane — model, tools, other — showing where the wall clock went, with each lane's share and duration. The numbers were already in the ledger, but a reader asking why a turn took sixteen minutes had to open each record and add them up. It is a fixed-width bar rather than the desktop client's draggable timeline, because the useful reading is a proportion and a proportion needs no interaction; the span is the recorded activity, not the session wall clock, so idle time between turns cannot shrink every lane.

- Four named prompt intents — `ask`, `choose`, `confirm`, and `read` — alongside the existing `prompt` service. `TuiPrompt` had grown to forty-six optional fields, so every new surface added one: a caller wanting free text had to know that omitting `options` means input and that `allowCustom: false` is what makes a list non-editable. The intents are measured from the 196 existing call sites (109 free text, 45 lists, 14 document readers) and compile to the same request, so the escape hatch stays for the surfaces that genuinely combine several. Call sites migrate as they are touched: 28 so far (worktree, attach, session search and labels, reminders, credentials, access selection, code review, plugin management).

- `Alt+Enter` queues the composer draft behind the running turn, and `Alt+Up` recalls the latest queued message for editing. `Enter` keeps meaning "next turn".

- `Ctrl+L` opens model and reasoning selection, `Shift+Tab` cycles the reasoning effort, and `Ctrl+T` shows or hides thinking across the transcript. Thinking is visible by default and collapses to a one-line `Thinking: …` summary that keeps its first line.

- `Ctrl+Shift+F` searches the current transcript. `Ctrl+F` still does when the composer is empty and keeps moving the caret when it is not.

- `Ctrl+G` edits the prompt in the configured editor, alongside the existing `Ctrl+X`.

- A `system` theme derives its surfaces and text color from the colors the terminal reports about itself, so the TUI sits on the terminal's own background and follows a light terminal. It is selectable in Settings; `dark` stays the default. On terminals that support color-scheme notifications, `system` also follows a light/dark switch mid-session.

- On terminals that support the Kitty keyboard protocol, omdsh enables unambiguous key reporting so `Alt` and `Ctrl` shortcuts are recognized reliably, including inside full-screen overlays.

- The composer's activity reports a pending provider retry (`Retrying in 4s`) and how long a compaction has been running.

- `Alt+M` opens the newest image in the conversation — a pasted attachment or a `read_image` result — in the full-screen preview when the composer has no draft image.

- Inline image detection recognizes Herdr, Rex, Ghostty, WezTerm, Warp and iTerm2, `OMDSH_IMAGE_PROTOCOL=kitty|iterm2|none` overrides detection, and `omdsh doctor` reports the detected protocol.

### Changed

- `/trajectory` now reads as three levels — turn, step, record — the shape the desktop client settled on, instead of one flat list. A turn rule states how many steps it folded and how long it took, a step header marks one model request and lists the tools a folded `c` hid, and each record ends with what it cost: `12.4K→812` and `4.3s` for a model request, duration for everything else. The `T1·1` location column is gone, since the headers now say where a row is.

- The ledger header states turns, steps and wall time instead of `12 records · 6 requests · 9 calls`, and counts errors and warnings only when there are some.

- The timing overview appears once a run has more than one step, and hides while searching. Two rows restating the single request below them was the chrome this view exists to replace.

- A record's detail section list is derived from the record: only sections with content are offered, so `Tab` no longer steps through `No tool schema recorded.`. The reader's last section is remembered and restored when returning to that record, and the active one is marked with `›` so it stays identifiable on a terminal without colour.

- Detail sections are drawn for what they hold instead of everything being printed as code. Facts are label/value rows, a model's answer and a user's message are rendered as Markdown — its reasoning under a `Thinking` label, its answer under `Answer` — and payloads and tool results stay code with syntax highlighting. Timing and token usage moved from their own section into the summary, where a reader looks first.

- Code in the detail pane is numbered only once a line is too long for the pane, and the numbers count source lines: a wrapped continuation leaves the column blank instead of claiming to be another line.

- Record durations use the status line's precision, so the overview can no longer read `0s` beside a row that says `0.4s`.

- `c` folds the tool calls inside every step, not only subtool calls.

- The Codex and Claude Code subagent bundles stay disabled until explicitly enabled, and the documentation now says why: the Codex bundle pins its own `@openai/codex` at 0.153.4, independent of the CLI on `PATH` and unchanged by any DSH release, and it has no human approval channel. Enabling an external agent is a deliberate act, not a default.

- The pinned DeepSeek Harness cohort moves from `0.2.1-rc.3` to `0.2.1-rc.5` across all 145 runtime packages, and the `examples/hello` fixture follows it. No API changes reached this codebase: typecheck, the full suite, and all three PTY smokes pass unchanged. The one real adjustment was the fixture itself — the compatibility check refused it while it still declared `rc.3`, which is the check doing its job.

- The `/copy` picker is the same composer card as every other list. It had been the last bespoke overlay with its own key model: nine hotkey rows of its own, and a filter that stayed inactive until `/` — so a typed letter did nothing and `Space` copied instead of typing a space. Typing filters now, `Enter` copies, and the selected row's payload is the preview.

- A finished `/btw` answer folds into the transcript when its pane closes, as one `/btw <question>` line with the answer behind `Ctrl+O`. Closing the pane used to be the only way to reclaim the screen height, and it cost the text; now the reader never has to choose. A consultation left before it answers records nothing, and the block is local presentation — the session log is untouched, so a resumed session does not carry it, exactly like any other command output.

- The Session Tree opens as a block above the composer instead of taking the whole screen. Double-Esc is a rewind gesture, and the conversation being rewound — the thing the reader needs to see while choosing a point in it — used to disappear behind the tree. It is bounded to a little over half the terminal, matching how pi mounts its tree selector. `Ctrl+↑`/`Ctrl+↓` now scroll the preview they always claimed to.

- `/btw <question>` asks at once and answers in its own pane docked above the composer, streaming as it arrives, scrolled with the arrow keys, and closed with Esc — which also stops the consultation instead of leaving it running unseen. The exchange belongs to a conversation that is not this one, so it occupies the pane rather than a row of the conversation being read, and closing it returns the session exactly as it was. A bare `/btw` prints `Usage: /btw <your question>` instead of opening a prompt: a second way to ask the same command would need learning as well. Gone with the pane are the topic library, the progress card, and the five-item menu.

- The finished `/btw` answer appears in the `/copy` picker as `Side answer`, with the question as its label. The pane is not a transcript row, so without this the answer could be read but not taken anywhere.

- `/help`, `/tools` and `/changelog` are transcript results again, and any command result longer than twelve rows folds behind one line with the rest on `Ctrl+O`. They had been moved into a reader to stop sixty rows landing in immutable scrollback; that traded one interruption for another, since the conversation disappeared while you looked something up. Folding keeps both: one line in the conversation, the whole page behind the key.

- Six more reports stopped opening a surface: saved recovery reports, the file-recovery result, integration status, session content search, approval-rule details, and agent composition. They print into the transcript and fold when long, so reading a status no longer covers the menu it was opened from.

- Approvals and plan review stay on the card that asks for the decision: the requested action, its reason, the exact matching rule and the plan itself are the card's detail, so the decision no longer sits behind a full-screen page. Scope confirmation for a remembered rule keeps its preview on the same card.

### Removed

- The `@agi-fans/oh-my-dsh/advisor` export, which pointed at a module the advisor removal had already deleted, and an unreferenced launcher file left beside it. A published export that resolves to nothing is a crash for anyone who imports it.

### Removed

- `TuiPrompt.presentation`'s `fullscreen-list` became `fullscreen-tree`'s sibling `card`. A list stopped taking the screen when the composer card learned to window its rows, filter by typing and preview the selected row, so the value described a behaviour it no longer had — in an API whose whole point is being readable at the call site.

- `TuiPrompt.optionLayout` and the `choose` intent's `fullscreen` and `spacious` options are gone. `optionLayout` was written in eight places and read in none; `fullscreen` and `spacious` only ever existed to set it, so their two branches could not do anything either.

- The Agent Hub is gone, and its one irreplaceable action moved into the subagent roster: `↓` on an empty composer selects a row, `↑`/`↓` moves, and `Enter` opens that child's transcript. The hub existed because it was the only trigger for `#openInspect` — a missing key binding, not a layout requirement — and paid for it with a full screen, its own nine-row key table, `Alt+A`, a `T` tree toggle and a wide/narrow two-pane layout. Everything it was the only view of now has a home: the roster is the list, an external child (which keeps no local transcript) prints its status and recent activity as a fold-able result, and recorded workflow runs appear as a line at the top of the roster.

- The advisor is gone: `consult_advisor`, `/advisor`, its Integrations setting, and the 810 lines that composed them. It reached the same ACP transport as a Codex or Claude Code subagent, but handed the second model only a question the primary agent wrote plus a context slice it chose — so the advisor answered from a summary of the problem rather than the problem. Claude Code's advisor reads the full conversation because it runs server-side; a local version would have to serialize that itself, at the cost of choosing what to drop. What it did uniquely — ask for an opinion without giving away the ability to act — stays reachable by delegating a read-only subagent instead.

- `/steer` and `/todo` are gone. Steering is `Alt+S` on the draft, which is the same handler without typing a six-character prefix; the todo list is already drawn live above the composer, and printing a copy into immutable scrollback produced a list that was stale the moment it appeared.

- `/copy text|code|cmd|output` lost its kinds. `text` meant "the default", so it was a no-op parameter, and the other three named a row the picker already shows with its content, language and size: the reader had to recall a word to skip a keystroke. `/copy` opens the picker; `Alt+C` still copies a selection when there is one.

- `/tree` is gone: double `Esc` already opened the same Session Tree controller, so the command was a second name for a gesture the shortcut list already documents. Reach it with `Esc` twice on an empty composer.

- `/review`. It resolved a Git target and injected a fixed prompt — the resolution was its only real work, and the prompt itself is something every reader who reviews code already has their own version of, either as a Skill or as habit. A fixed template cannot be better than the reader's own, and by the scope principle in `docs/design/philosophy.md` a capability whose need is not demonstrated is maintenance cost. `/diff` remains: it shows the changes, which is the part a terminal uniquely owns.

- `/rate` and the `dsh-message-feedback` service behind it. The feedback it recorded was log-only: nothing read it, exported it, or sent it anywhere, so a reader who filed a judgment took a four-step flow to write a record with no consumer. This is the scope principle in `docs/design/philosophy.md` applied — a capability with no path to being used is maintenance cost, not a feature.

- `Notifications → Terminal activity`, the opt-in OSC 9 busy/idle indicator. It reported the same lifecycle as Terminal status through a weaker protocol that carried no state, and it cost a keepalive write on every second of a running turn. A terminal tab that answers OSC 7501 already shows what omdsh is doing.

- `/attachments`. `/attach` without a path now opens the same list with an **Add a file** entry at the top, so reviewing what this session attached and attaching something new are one surface rather than two commands to keep apart. A `/attach <path>` invocation and a bare `/attach` in a pipe both behave as before.

### Fixed

- `verbose` gives the session's totals a third footer line — Time on the left, Activity on the right — so the line above it no longer has to shed them on a narrow terminal. The line appears only once the line above is whole: priority is still global, so nothing below a dropped latency appears above it.

- Turning Telemetry off now reclaims its rows instead of leaving them blank; a session without projected stats yet keeps the reserved line, so the composer does not step up when the first numbers arrive.

- The status footer puts occupancy back on the left and cost on the right. `Ctx` and `Cache` hold the left edge; Tokens, Latency, Time and Activity answer from the right, so the same number sits in the same place from session to session instead of the whole row running from the left margin.

- The densities are cumulative again. `minimal` is occupancy (Context and Cache), `standard` adds latency (`TTFT · tok/s`), and `verbose` adds Tokens, Time and Activity with long labels and the detailed context form. On a narrow terminal the visible set is now a prefix of that order: Activity goes before Time, and Time before Latency, rather than a wider group being skipped so a narrower one behind it could fit.

- `Space` on a footer part no longer changes a different part's behaviour. Toggling one took the rendered footer and stored everything it did not show as an explicit hiding, so afterwards `verbose` showed exactly what `standard` had — one switch silently freezing another. Hiding is now a delta from the density, and adding a part the density omits is its own delta, so `Space` on a part the density leaves out finally does something.

- A footer switch no longer flips back on its own. The preferences handed to the settings rows carried the density alone, so any session refresh that reseeded the overlay — which happens on every projection update — redrew the parts the reader had just hidden as `shown`. The document now travels whole, deltas included.

- The `Path` row in Settings is labelled `Path` again instead of printing its own description at full width across the row.

- Diff line numbers no longer step sideways down a hunk. The gutter carried the old and the new number in two sub-columns, so a removal printed its number in the left one and the addition under it in the right one; with one digit each that read as a rendering fault. Each row now states one number on one column — the side it belongs to.

- A step's duration stays on its own line. The padding was counted in string length, so a CJK step label — one character, two cells — pushed the duration onto the next row.

- The Session Tree page draws each option's description and its badge in the option's own tone. Both were dropped when tree rows moved onto this renderer, so a full-screen tree lost an agent's phase colour and its elapsed time — the two things that tell two similar-looking nodes apart.

- A filterable card now draws the query it is filtering on, with what it kept (`⌕ build · 1/1`); a query that matches nothing says so and stops advertising `Enter`; a truncated preview ends with `… N more lines`; and `Esc` clears an active filter before it closes the list, which only the session tree used to do. All four were lost when lists stopped being full-screen pages — the page printed the query, the empty state and the paged preview, and the card did not.

- A run the reader stops stays open instead of folding under them. Interrupting is an action taken while watching that work, so collapsing it at that moment took the rows out from under the reader — and, because a fold shortens the document, left the live viewport starting inside rows already committed to native history. Those rows cannot be repainted, so the screen began with a band of empty rows and, when the boundary landed inside the startup header, a `Tips:` line with no logo above it. The run now keeps its rows until the next submission, which is the point at which the reader has moved on; a turn that ended on its own conclusion still folds immediately, because its summary describes something that finished.

- A short conversation sits next to the composer instead of the top of the screen, and the header stays where it is. The slack now lives between the header and the conversation: a fold shortens the conversation into that slack, so neither the header nor the newest rows move. The first attempt put the slack above the whole frame, which kept the newest rows still but dragged the header to the bottom the moment a message arrived. The transcript used to hug the top and leave its spare rows between the last line and the composer, so folding a run — which shortens the transcript — opened a wide gap in the middle of the screen and shifted nothing the reader was actually looking at. The spare rows are now above the document, which keeps the newest rows where they were when something above them folds. A session with no conversation yet still opens with the header at the top, because with nothing to anchor to the composer the header is the first thing to read.

- A successful tool card on the `system` theme no longer turns pale green. Its fill was a fixed-weight mix of the terminal's own green into the background, so the card's lightness was the terminal's choice: a terminal reporting a bright green produced a fill at 11.7% relative luminance instead of the shipped 4.4%, and dimmed text on it fell to 3.33:1. The three state fills are now held at a target luminance and take only their hue from the terminal, capped so a card stays a surface rather than a swatch. On the same terminal the successful fill lands at 4.48% with every card ink at or above 4.6:1.

- The pending card on the `system` theme was the lightest of the three, inverting the state order. It is now the quietest fill, and it keeps the background's own tint instead of flattening to the foreground's grey.

- A `system` theme on a light terminal no longer washes out its secondary text. `dim` and `muted` were mixed from the foreground toward the background at a fixed weight, which brightens the ink on a dark host but fades it toward the page on paper: `dim` on a light terminal's cards measured 1.75:1, and on a white one 1.64:1. `dim` is now solved against the card fills it is actually drawn on, reproducing the hierarchy the shipped palettes reached (3.64:1 on light where they reach 3.59:1, 3.30:1 on dark where they reach 3.30:1). `muted` simply inherits the palette's swatch, which both shipped themes already set equal to `toolOutput`.

- A `system` theme keeps its card fills light on a light terminal, and the alternating successful surface is a slight step above the primary one instead of jumping to a brightness no card should reach.

- A running turn keeps the access level on the composer's right corner. The activity row was assembled from `fillWidth + 4`, a constant left over from the four-cell corner pair this composer no longer draws, so every running frame was one cell too wide; the renderer truncated the overflow, which is the right-hand rule, and the badge printed as `workspace write…`. The frame is now measured from the pieces it actually prints.

- A `!` command's card shows only what that line produced and carries a state fill. It used to render the whole persistent-shell scrollback, so the command's own echo appeared a second time under the `$ command` header, output from earlier `!` lines was replayed, and the trailing prompt the shell paints after every line stayed in the card. The card now projects from a line-count baseline taken before the command is sent, drops the trailing prompt, and uses the composer's Shell ink with the pending/success/failure fills a tool card uses.

- The `@` mention menu no longer flashes while typing or deleting. Every keystroke cleared it because its search is debounced, so the list vanished for the whole debounce-plus-search interval and reappeared afterwards. The rows already on screen describe the token being extended, so they now stay until a real result replaces them.

- A wrapped line keeps its style on every row. `wrapText` attached escape sequences to the following glyph but never reopened them after a line break, so a long bold command showed its ink on the first row and plain text on the rest. Every painted wrap now uses the restabilizing variant, which tracks the active foreground, weight, slant, underline, inverse, and hyperlink across the break.

- A tool card now shows its state on every terminal, not only on a truecolor one. Pending, successful, and failed cards had three near-black fills that 256-color and 16-color terminals quantized onto the same entry, so a failed call looked exactly like a successful one. The three fills are resolved as a group now, and the failing card keeps a fill of its own.

- A tool card's output is syntax highlighted, and its command line is not. The command stays one bold ink so the reader recognizes their own intent at a glance; the colour belongs to the output they actually have to read. Output used to be coloured one line at a time, so a multi-line payload kept only its first row highlighted, and tokens the highlighter had no colour for fell back to the terminal's default ink, which made a highlighted block read as mostly plain text. Both are fixed: the payload is highlighted as one block, and every token is painted.

- A Markdown heading's level is visible again: `#` and `##` carry weight and an underline, deeper levels keep their marker. Block quotes and horizontal rules use their own `mdQuoteBorder` and `mdHr` inks instead of borrowing the component border colour, and quoted prose is set in italic.

- Image preview and the Harness attachment store load the same `sharp`, so a duplicate libvips warning no longer appears in the middle of the screen.

- Terminal replies that arrive together no longer leak fragments such as `[?62;22c` into the composer, and an unrecognized control sequence is discarded whole.

- A background job's settlement line is separated from the command output by a blank row.

- Every terminal mode omdsh enables — bracketed paste, focus and mouse reporting, and the keyboard protocol — is given back while `Ctrl+Z` or an external editor owns the terminal, and when the process exits without shutting down cleanly, so the shell and the editor receive their usual input.

- Closing the terminal window shuts omdsh down cleanly — the session is saved and terminal handlers run — instead of the process being killed by SIGHUP.

## [0.21.0] - 2026-10-19

### Added

- Standard, PTC, and Cordis presets mount the upstream `dsh-time-context` clock (Minimal does not), so date-sensitive requests no longer depend on the model guessing the current time; transcript exports skip clock and plugin snapshots.
- The DeepSeek account route (`deepseek-account`) is mounted beside the API-key route. `/login` can start the DeepSeek browser sign-in through a loopback-only callback host, reuse a grant established by DSH Web/Desktop, report account state, and sign out; `/model` lists the account route.

- Optional File recovery snapshots in Settings → Tools retain durable Turn file contents. Session Tree’s Alt+R selects and previews files, confirms confined restoration, preserves later edits, and reports partial results and backups without rewinding messages or the Git index.

- Approval prompts can remember an exact invocation decision for a session or workspace; `/permission` previews and revokes rules while Harness retains approval audit, cancellation and independent protections.

- `/btw` opens tool-free side consultations from a fixed conversation snapshot. Saved topics support follow-ups and separate request usage; responses stay outside the primary model context until explicitly handed back with **Share to conversation** or **Quote to composer**, and cancelling the reader leaves the main Turn running.

- `omdsh exec --json` runs prompts through an independent script consumer, with versioned NDJSON events, a final result, durable resume, Harness telemetry, explicit exit codes and managed-child draining. Human questions and approvals fail closed, while diagnostics stay on stderr.

- Composer `!command` opens a session-owned persistent Shell with live output, an interrupt hint and explicit separation from model context, while `!!command` (or pressing `S` / **Share to conversation** in `/terminal`) posts the shell output to the main transcript and session context. Marked pasted commands remain message text, Esc detaches, and Ctrl+C interrupts without cancelling an unrelated model Turn.

- Tool cards and Changed files open current file previews and the configured Editor through right-click; `Alt+V` also previews a tool’s declared files. Paths retain their invocation or summary directory, text selections keep right-click copying, and approvals take priority over previews.
- `omdsh doctor` provides read-only local diagnostics with text or versioned JSON output, explicit failed/unconfigured/unchecked states, secret-free reports and actionable fixes.
- Settings configures terminal titles and program status, sharing the root lifecycle with Herdr and keeping pending-input, completion and failure states visible without exporting prompt bodies.
- `/review` selects current changes, a base branch or one commit (either interactively or directly via `/review changes`, `/review base <branch>` or `/review [commit] <rev>`) and steers a review request to the current Agent, retaining its model, Access and Plan state.
- `/advisor` and `consult_advisor` request independently attributed Codex or Claude Code opinions with read-only workspace inspection, rendering a live `Advisor · Codex` or `Advisor · Claude Code` subagent card with streaming inspection progress in the transcript, tracking the external run and its live activity in the subagent bar and Agent Hub (`Alt+A`), offering one-step interactive bundle enablement when a shipped provider is disabled, and recording completed advice into the session context for follow-up turns. Consultations reuse managed child lifecycles, isolate native processes from workspace writes via outer OS confinement, support `Ctrl+C` cancellation, and can be disabled for model calls in Settings.
- The `working_directory` tool changes the session’s current directory. File browsing, diffs, attachments, completion, new terminals and the footer follow it while the original project and Access remain unchanged.
- `/plugins` offers Install and Reinstall for official on-demand bundles at the running Harness version, retaining installation consent, cancellation and build-script approval.
- `/worktree` creates, enters and switches retained Git checkouts, or returns to the session’s original directory. Creation uses the optional Git Worktrees bundle, off by default, and preserves the current Access policy and source changes.
- Native Codex and Claude Code bundles offer model and permission settings plus profile diagnostics in Settings, with the same form accessible from `/plugins`. Guidance explains their bundled runtimes, native authentication and independent permission policies.
- `/import <archive.zip>` imports a portable `/export archive` bundle into local storage, remapping attachment references, rejecting session ID collisions or oversized archives, and resuming the imported root session.
- `Ctrl+S` (`stash-draft`) stashes or swaps the current composer draft and automatically restores it after sending an intervening message; `Ctrl+-` restores a draft cleared with `Ctrl+C`, and `Alt+Up` recalls the latest queued message into the composer even when an unsent draft is present.
- Source and diff readers add a `Quote` (`Q`) action that inserts `@path:line` at the current reading line into the composer, `/terminal` adds `Share to conversation` (`S`), `Quote to composer` (`Q`) and `Copy output` (`Y`), `/mcp` renders formatted Markdown tables directly in the main transcript, and Plan Review supports `Ctrl+X` to edit multiline revision feedback in the configured external editor.
- Interactive Keybindings in `/settings` (**Interface → Input → Keybindings**) remaps or unbinds shortcuts and reloads `keybindings.json` without restarting.
- `@` autocomplete offers `@diff`, `@staged` and `@git` workspace context shortcuts to insert all modified or staged Git file mentions at once, `/copy` supports live type-to-filter search and `/copy output` (`out`) for tool outputs, and `/files` supports workspace-wide fuzzy search via `Shift+F` or `/files <query>`.
- `/rate` records per-reply feedback for a finalized Assistant message: positive or negative, a fixed category and an optional note, or clears an existing rating. Ratings are versioned log-only Session records that never enter model context; version conflicts retry once against the current value.
- `/schedule` lists this session's durable reminders, opens retained delivery records, renames or re-instructs one, and deletes it after confirmation; creating and retiming reminders stays with the model's `schedule_*` tools. Due reminders deliver as follow-up messages after restart, resuming a cold session in the background without switching the visible one.
- The composer shows an empty-state hint (`Ask anything · / commands · @ files`), while an unconnected session points at `/login` in both the composer and the welcome card instead of leaving only a cursor.

### Changed

- `/login` now stores a DeepSeek API key under the upstream `DEEPSEEK_API_KEY` reference instead of `OMDSH_DEEPSEEK_API_KEY`; an existing product-era key is migrated once, and an environment-owned reference is never overwritten. Web search and fetch share the same reference and prefer the account token on a `deepseek-account` session.

- Web search and page fetch use DeepSeek's Search and Fetch APIs by default and share the upstream `DEEPSEEK_API_KEY` reference, or the account token on a `deepseek-account` session; the Messages search and local HTTP fetch providers remain selectable fallbacks. This removes the separate search key requirement and the fake-IP DNS rejection in page fetch.

- `/resume` now opens the Session Library, searches durable session content with a query, or resumes an id directly; the duplicate `/sessions` entry point is removed.

- Multi-question prompts support `Alt+Left` to step back to the previous question and rescue any unsent custom answer draft into the composer if cancelled or timed out. Approval prompts guard against accidental confirmation for 500ms after opening and add **Reject with note** to deny an action and steer the next model step in one flow.
- Per-turn `Changed files` summaries are persisted as ignorable session records so resumed sessions retain changed-file cards, file previews and `/diff turn` navigation; terminal transcripts also emit `OSC 133;A` semantic prompt markers on user turns.
- Command discovery prioritizes common tasks, searches description keywords and groups help by task. Session Library content search retains pin, rename and archive actions.
- Allowed subagent models use a searchable, preselected multi-select list instead of JSON. Native integration Model and Permissions open directly, and Installation status explicitly reports registration only. Worktree creation can be enabled from its own picker.
- Approval readers preserve multi-line tool input and reasons without compressing them into one row. MCP diagnostics distinguish plugin registration from available tools and do not infer connection health.
- Settings adds cross-category search, visible narrow-screen category navigation, current-value preselection and prefilled input with readable duration and byte units. Agent links reuse model, Access and preset selectors and return to `/settings` with refreshed values; integration summaries show registration state and help explains dependencies and effect scope.
- Settings saves only edited preference fields and offers confirmed restoration of inherited values, including individual status colors or the complete footer layout. Searching and editing retain the selected result.
- Settings groups built-in capabilities under Interface, Agent, Tools, Status line and Integrations, with native-provider enablement and configuration. Advanced retains unclaimed fields and installed plugins, honors automatic-form policy, and omits duplicate and deprecated controls. Common switches and Hook compatibility show their current values and change directly; returning from forms preserves the selected row as available settings change. Bash and PowerShell share the Shell form, and Web search keeps connection and credential fields in Advanced.
- Bundle management offers a confirmed Uninstall for profile-owned packages and explains why shipped integrations use Disable instead.
- Codex and Claude Code bundles ship with omdsh, disabled until enabled in Integration settings; package availability and profile enablement are shown separately.

- Upgrade the published DeepSeek Harness packages to `0.2.1-alpha.2` and adapt delegation to runtime-managed activations. External executions show lifecycle state and deliver results to the parent without a local transcript. Pipe-mode exit waits for progressing children; session teardown drains descendants first.
- The default dark and light palettes now follow the DeepSeek brand blue and cyan from the public site instead of the inherited amber theme, and the welcome logo uses the same brand ramp.
- Settings → Advanced is empty in a default profile and stays hidden until a plugin exposes unclaimed fields: the shell executor's `cwd` is no longer offered, and Web provider selection plus Web search credentials moved into Integrations → Web search.
- Upgrade the published DeepSeek Harness packages to `0.2.1-rc.2` with the matching stable Cordis cohort. Plugin compatibility follows a declared `engines.dsh` range before DSH peers, `/plugins` reports why a change needs a restart, and the JSONL persistence backend mounts as a plugin; stored sessions keep the v4 format.
- Session Library browsing shows migration-required logs without opening or upgrading them. Interactive resume asks before migration; explicit line-input and CLI resume remain supported. Startup no longer migrates the entire stored corpus.

### Removed

- `/feedback`; session-level notes were write-only in the TUI, with no list, export, or delivery path. Reply feedback remains under `/rate`.

- `/workflow`; use `/plan` to enter planning and `/plan off` to leave.
- `/reasoning` and experimental reasoning translation; reasoning remains available in Turn history.

### Fixed

- Plugin console diagnostics no longer write into the TUI composer; the interactive terminal routes them to `$OMDSH_HOME/omdsh/logs/omdsh.log`.

- The startup welcome card no longer keeps a stale "Not connected · /login" line after signing in; first-run readiness now lives only in the live composer placeholder, which is re-read after startup and updates on credential and account changes.

- The shared DeepSeek account now appears in `/logout` and can be signed out there, instead of only from the `/login` account prompt.

- Herdr agent state reporting ignores user-initiated UI pickers, settings forms, file/diff/terminal readers and idle session rehydrations so opening or closing dialogs no longer triggers false `blocked` or `done` notifications, and advertises `resume_argv` (`omdsh --resume <id>`) for session recovery.
- File previews recognize invalid UTF-8 as binary and retain source syntax when viewing cached snapshot content.

- Source-reader shortcut hints omit empty separators when a document has no custom actions.

- Terminal input and close dialogs yield to background approvals, and input failures remain visible in the TUI.
- File shortcuts find visible tools in short expanded turns even when welcome chrome and startup notices remain above the call, instead of falling back to an unrelated workspace diff.
- Partial TUI preference patches no longer crash the welcome card when the initial model label is omitted. The first session frame uses its effective model and reasoning effort.
- Redirected output no longer activates raw terminal rendering or emits title and program-state control sequences.
- Settings show save and integration errors before returning to their forms, restore unsaved preferences, and keep feature switches unchanged on write failure. Unreadable Profile patches are no longer replaced as empty files.
- Codex and Claude Code status checks stay open in a scrollable reading page until dismissed, then return to their settings or bundle picker.
- Plugin installation ignores Enter while waiting, preventing accidental cancellation. Failed and cancelled attempts no longer claim enablement, and progress updates stay in one card.

## [0.20.0] - 2026-10-09

### Added

- Mermaid in replies draws complete supported diagrams with theme-aware terminal characters. Settings switches between Auto and Source; unsupported, incomplete, truncated or oversized diagrams retain Mermaid code. Copy and export keep the original Markdown.
- Math in replies supports terminal text layouts for fractions, roots, scripts, limits, matrices, cases and aligned equations. Settings switches between automatic formatting and LaTeX source; unsupported or oversized formulas retain their complete source.
- Source readers toggle wrapping with `W` and pan horizontally with `Alt+Left`/`Alt+Right`, retaining line numbers, syntax colors and reading positions across actions.

- Image preview pages for composer drafts (`Alt+M`), workspace files, deliverables and stored attachments, with Kitty/iTerm2 graphics on supported direct terminals, original-file opening and a text fallback elsewhere. PNG, JPEG, WebP and GIF previews fit the viewport without changing attachment bytes.

- `/terminal` searches retained output, navigates matching lines, and loads older history in bounded pages. Pausing freezes the reading snapshot; console actions retain position and search, and End resumes following the latest output.

- `/queue` and configurable `Alt+Q` manage individual guidance, follow-ups, and waiting submissions with live previews, text editing, deletion, and reordering. Edits retain attachments and the composer draft; tool questions take priority, and raced edits return as unsent drafts.

- Unsent composer drafts survive session switches and restarts, retaining cursor positions, folded pastes, images, and file references. Sending or clearing input removes its saved draft; question answers and queued messages stay separate.

- File and Diff source readers show line numbers, search loaded text, jump to file lines or diff hunks, retain reading positions across navigation and editor actions, and load text previews beyond 128 KiB up to 4 MiB. Markdown previews switch between source and rendered views.

- Session Tree supports searchable local labels and a marked-node view that preserves ancestor paths. Session Library archives and restores sessions without deleting their logs or attachments; archived sessions stay available through direct resume and content search.

- Long text pastes fold into editable blocks with original content retained through copying, undo, questions, and queued-message editing. Paste protection prevents embedded Enter keys from submitting recognized unmarked pastes.
- `Alt+S` sends text guidance to the active Turn’s next model step, keeps rejected drafts, and distinguishes guidance from next-turn follow-ups. `Alt+I` expands pasted blocks; both shortcuts are configurable.
- Notifications can be limited to unfocused terminals, coalesce event bursts, and prioritize requests for input and failures over completion.

- Mouse text selection works alongside transcript scrolling in folded and expanded views, with word/line selection and optional copying on release. Settings controls mouse ownership and automatic copying; Auto respects tmux mouse off.
- Context style in Settings selects percentage, an occupancy bar, used/window tokens, or detailed values. Context occupancy defaults to percentage only.
- Double Escape and `/tree` open a searchable Session Tree with forks at their conversation boundaries, current-branch markers, and responsive content previews. Enter prepares a branch from a historical Turn or continues a branch; `Alt+Enter` continues the selected node’s branch. Browsing and cancellation preserve the active conversation and draft.

- Settings includes a persistent Editor choice shared by file previews and `Ctrl+X`, with automatic detection of installed editors and compatibility with existing `$VISUAL` or `$EDITOR` preferences.
- Timed questions show a countdown, pause while editing or with `Ctrl+T`, and remain answerable through `/questions` after the wait ends. `Ctrl+S` skips one question; `Esc` leaves a finite timed question pending, and `Ctrl+C` interrupts. Resumed sessions retain pending questions and display late answers in the transcript.
- `/plugins` manages running-profile entries and bundles, with installation progress, cancellation, diagnostic logs, and explicit dependency-script approval. Configuration patches are watched; replacing installed package code still requires a restart.
- `/settings` includes a Plugins section for live configuration, inheritance, resetting overrides, and rejecting stale writes. Enter opens the selected plugin; Esc returns to Settings. API keys with a credential-reference field use the Harness credential store.
- Subagent model selection can be enabled with an exact provider/model allowlist for new sessions. It defaults off; forked delegation continues to inherit its parent route.
- Cordis includes the published Harness authoring Skills and permission-gated `plugin_manager` tool. `/agent` shows unavailable presets, and `/agent inspect [preset-id]` reports declarations, failures, and the composition retained by the current session.

- Interactive `/diff` reviews staged, unstaged, untracked, and retained Turn changes with per-file navigation, previews, and external opening; `Alt+V` opens the current Turn’s review.
- `/terminal` lists session-owned persistent shells with live output, line input, interruption, and confirmed closure. Leaving the console keeps the shell running.
- `/attach` stages general files in the composer; `/attachments` previews stored originals and `/files` browses the workspace and session deliverables.
- Agent Hub displays recent Workflow runs, recorded phases, member outcomes, and links to available child transcripts, including after resume.
- Settings offers opt-in Codex or Claude Code command hooks with a configurable JSON path. Hook failures and blocking decisions appear in the transcript.
- `/export archive [path]` writes a ZIP containing logical session logs, descendant sessions, and verified original attachments without overwriting existing files.

### Changed

- **Compatibility:** Upgrade the published DeepSeek Harness runtime to `0.2.1-alpha.1` with its matching Cordis, loader, timer, and schemastery releases. Plugin consumers must upgrade to Cordis `~4.0.5-alpha.1`. Goal cancellation withdraws queued follow-up messages so subsequent input can proceed.

- Tables that cannot fit useful columns on narrow terminals show labelled records.

- Completed Turn summaries show the configured expansion shortcut when space allows, keeping duration and failures visible at narrow widths.

- Searchable choice lists prioritize exact names and prefixes and support multiword queries and short word abbreviations. Command and project-path completion favor compact matches at word boundaries.
- File-edit tool previews highlight changed identifiers, punctuation, and spacing more precisely, preserve emoji and combining sequences, and retain context in large hunks with small edits.
- Code previews, fenced replies, and tool diff context use Prism syntax grammars with theme-aware colors, including multiline comments and strings, TSX, configuration files, and PowerShell. Diff documents color added and removed lines.
- The default PTC execution budget is 180 seconds, leaving time for the default 120-second question wait and its result. Taking time on a question does not pause the outer program deadline.
- CLI and runtime plugin operations share the profile write lock. Feature toggles apply after the running profile reloads its patch; existing sessions retain their Agent preset revision.

### Fixed

- Returning from file previews and other full-screen pages repaints the live transcript and composer, preventing stale borders and displaced input rows.

- Markdown code retains literal HTML tags, entities and emphasis characters. Incomplete formulas remain readable while streaming, and compound exponents no longer convert only their first digit.

- Herdr status follows the root Agent during session updates and subagent inspection, includes `resume_argv` for session restore, retries failed reports, and waits briefly for release on exit. User-initiated settings and command pickers no longer trigger false `blocked` / `done` status transitions or notification sounds, and background runs and smoke-test terminals no longer claim their caller's Herdr pane.

- Pasting a search term into a source reader updates matching lines immediately.

- Themes pair prompt and tool-card text with their fixed backgrounds, improve tool output, code, and hint contrast, and keep error text visible in 16-color terminals. Nested color resets preserve the surrounding card colors.
- Returning from transcript browsing keeps floating controls out of tmux scrollback even when `scroll-on-clear` is enabled.
- Clipboard copying forwards to tmux clients and remote terminals when needed, distinguishing confirmed local copies from unacknowledged terminal requests.
- Status line settings accurately name the telemetry toggle and context label; disabling telemetry keeps model and workspace metadata visible in the preview.
- Folding a completed Turn or returning from expanded tool details no longer leaves a large blank gap above the reply when the prompt has entered terminal scrollback.

- Markdown tables honor left, center, and right alignment, keep wide characters within column budgets, and isolate wrapped cell styles and hyperlinks from neighboring cells and borders. Views narrower than eight display cells retain the original Markdown table syntax.
- File browsing reviews sibling files, accepts uppercase document shortcuts, keeps all action buttons visible at narrow widths, and shows external-open and editor results in the preview. User-initiated file navigation no longer emits attention notifications.
- Wrapped code preserves indentation, repeated spaces, and syntax colors across continuation rows.
- Interactive `/diff` resolves listed changes from the Git repository root when launched in a subdirectory, keeping patches, previews, and external file actions on the same file.
- Persistent terminal tools use PowerShell on Windows and Bash on POSIX.
- Enabling the Ralph loop in `/settings` now persists across launches. Feature overrides support both enabling a default-off tool and disabling a default-on feature.

## [0.19.0] - 2026-10-03

### Added

- `Alt+O` toggles complete tool inputs and results for the turn being read, including running turns and PTC sub-calls. New calls in an inspected live turn inherit the setting. `Ctrl+O` or returning to the live tail resets tool details; the shortcut is configurable as `toggle-tool-details`.
- Scroll the transcript with the mouse wheel in both folded and expanded views. A clickable `Jump to latest message · End` control returns to the live tail, and the user prompt stays pinned at the top while its reply is being read.
- Each completed turn reports its changed files and added/removed line counts, including untracked files. Lists fold after eight files; `Ctrl+O` opens the turn and its file list. Empty, binary, and oversized changes are labelled. Restored sessions retain the turn record but do not recover its file list.
- Five read-only session-history tools let the model find and inspect earlier work in the same workspace. Cross-session access requires exactly matching working directories; a session without one can inspect only itself.
- `/settings` includes a **Features** section for changed-file summaries, session-history tools, the Ralph loop, and repeat-tool reminders. Changes apply on the next launch and preserve hand-written configuration around the managed block in the Profile patch.

### Changed

- Running turns show thinking text, Markdown replies, and tool previews with theme-aware backgrounds and padding. Completed work folds to a duration summary such as `Worked for 16s`, followed by the complete final answer; failures remain visible.
- `Ctrl+O` restores the completed turn under the viewport to its process preview and toggles back to the folded live tail. Running turns keep their process presentation; `Alt+O` independently opens their tool details.
- Transcript replacement preserves native terminal history. `/clear`, session switches, resume, and forks append a labelled boundary; `/new` adds one after substantive transcript content. Startup and projection refreshes omit it. Previously printed rows remain immutable snapshots, while the live view reflects current folding and results.
- Searches show both the query and scope, such as `Search code · toolArgSubject in packages`. Code blocks use a rail instead of displaying Markdown fences, including on wrapped lines.
- Upgraded the published DeepSeek Harness runtime from `0.1.7-rc.1` to `0.2.0-rc.2`. The API-key route uses `dsh-llm-deepseek-api-key` under the existing `llm-deepseek` configuration row, preserving current Profile patches and login/model commands. Cordis, loader, timer, and schemastery versions are unchanged. Questions retain the blocking `legacy` mode; the experimental timed mode is not supported by this TUI.
- Updated the third-party model catalog and adapters to pi-ai `0.87.1`; saved selections using removed model IDs may need to be selected again. Bash and PowerShell guidance now asks the model to verify resolved paths before deleting or moving files.
- Pinned turn prompts show only the message text, without a leading chevron.
- Tool definition updates for `deepseek-flash` are appended to model history (`toolUpdate: addition-only`); `deepseek-v4-pro` retains in-history updates.

### Removed

- The four transcript density settings and default tool-expansion preference. Legacy `foldDensity` and `expandTools` values are accepted but ignored in favor of the unified turn presentation.

### Fixed

- Persistent PowerShell recognizes completion status lines with trailing spaces, preserving exit codes and hiding internal markers.
- Opening and closing a completed turn, refreshing the transcript, and returning from overlays preserve the live viewport without blank screens or duplicated history.
- Terminal resizing preserves rows pulled back from native history and avoids resending committed rows, including consecutive height increases while an overlay is open.
- Command results and errors become visible immediately after transcript browsing; background notices preserve the reading position.
- PTC tool calls appear as individual sub-calls under `run_code`, including calls recovered during replay and completed-turn inspection.

## [0.18.0] - 2026-09-24

### Added

- A request that a route rejects as over its image budget now sheds its oldest images locally and retries, instead of failing the turn. The session log keeps every image, so a resumed or forked session still knows what was omitted.
- `/feedback <text>` records a private note about the current session: the harness stores a log-only event, the model never sees it, and nothing leaves the machine. The command acknowledges the session and anonymous user ids.
- MCP servers that publish resources now reach the model: when `mcp.json` configures at least one server, the harness's shared resource tools let the model list and read its resources on demand.
- The model can search the web through DeepSeek's hosted search (`web_search`), using the same credential as the conversation route. A search is a complete auxiliary model request, bounded to five server-tool uses per request by default, and the endpoint, model, and token cap of the provider are tunable in its settings section; a deployment without the DeepSeek credential gets a structured error when the tool is called.
- The first launch of a new session format upgrades the stored sessions in the background: each log an earlier release wrote gets a current-format successor beside it, the predecessor file stays byte-identical, and one notice reports how many sessions were upgraded. Until that pass runs, every listing and content search has to decode the historical logs.

### Fixed

- Opening `/resume` no longer reads every stored session log on each launch. Session Library rows are memoized in `$OMDSH_HOME/omdsh/recent-sessions.json` and reused while the stored revision is unchanged, so a launch costs one listing plus a read only for sessions that are new or changed. On a 206-session store the first launch of this release spends about 9 seconds reading the historical logs once, and later launches cost about 50 ms.

### Changed

- Session content search (`/sessions <query>`) keeps its derived index in `$OMDSH_HOME/sessions-query.sqlite` instead of rebuilding it in memory on every launch, so a search reconciles only new and changed logs after the first one. The file is disposable: deleting it makes the next search rebuild from the stored logs.
- Updated the DeepSeek Harness runtime cohort from `0.1.6-alpha.2` to the published `0.1.7-rc.1` release, with the vendored Cordis runtime at `4.0.4`, the Cordis loader at `1.0.5`, the timer at `1.1.6`, and schemastery at `3.18.4`. The DeepSeek adapter now speaks the Messages wire only, so `protocol` is refused rather than honored: a custom gateway must expose a Messages-compatible endpoint and the official endpoint is selected by base URL.
- TUI and Agent settings are live plugin configuration persisted in the Profile patch (`$OMDSH_HOME/profiles/omdsh/cordis.patch.yml`) instead of a `settings.yaml` document. A `settings.yaml` written by an earlier release is imported once at startup into the profile rows of the same id and renamed to `settings.yaml.imported`; a section whose row no longer exists stays only in the renamed file, so a hand-written `agent-presets` or `omdsh-tui` section should be re-applied as a Profile patch.
- Agent presets are ordinary plugin rows now: the `agent-preset-registry` row owns the roster and each preset is an `@deepseek-ai/dsh-agent-preset` row shipped in the product bundle's `config/presets/<id>.patch.yml`. A user preset, or an override of a shipped one, is a Profile patch keyed by that row's id; the `.agent-presets` directory scan and the copy-only authoring flow that came with it are gone.
- Module resolution is one immutable runtime resolution derived at launch from the omdsh installation and the Profile's bundle dependency graph, installed through Node's resolvers instead of materializing fallback links. `@deepseek-ai/*` and `@agi-fans/dsh-tui` still resolve from the installation first and user bundles from the Profile `node_modules`, and a package Node cannot resolve still fails loud at boot.
- The oversized-result spill budget is configured in estimated tokens (`maxInlineTokens: 50000`) instead of bytes, keeping the same headroom over the upstream default.
- Session logs are written in Harness session format V4. A session recorded by an earlier release is migrated when it is opened and its original generation is kept beside the new one, but a V4 log cannot be read by an older omdsh, so downgrading after a session has been opened loses access to that session's new content.
- Updated the DeepSeek Harness runtime cohort from `0.1.5-rc.2` to the published `0.1.6-alpha.1` release. The DeepSeek route now speaks the Messages protocol by default and reuses uploaded images through the Files API. PTC execution and the workflow engine move to their renamed packages, mounted as `ptc-runtime` and `workflow-ptc`.
- `ralph` is off by default, matching the upstream base bundle: the tool description already restricted it to runs the human explicitly asked for, and completion is a worker self-report rather than an independent evaluation. A home overlay restores it with `disabled: false`.
- The `code` (PTC) preset now declares its own presentation and hides `workflow_run`, matching the upstream `ptc` preset: a PTC session has exactly one model-authored orchestration surface (`run_code`) instead of a second one beside it, and other presets keep the native catalog. The presentation is fixed when the preset mounts rather than switched by the TUI per session.
- `web_search` is now exposed by default beside the existing anonymous `web_fetch`; previously the composition mounted fetch only, so a model that needed current information had to be pointed at a URL. A deployment that wants no search turns it back off in `tool-web` through its own overlay.
- Updated the DeepSeek Harness runtime cohort from `0.1.6-alpha.1` to the published `0.1.6-alpha.2` release.
- Delegation is shallower and capped, matching the new upstream host defaults: a spawned subagent no longer delegates further by default (delegation depth resolves to 1 instead of the tool rows' previous 3), and at most eight continuable subagent sessions may run at once — a call past the cap is refused with `ACTIVATION_LIMIT_REACHED`. Both limits are tunable in the host's `subagent` settings section.
- The default DeepSeek catalog dropped `deepseek-v4-flash` and `deepseek-v4-flash-vision-exp`; `deepseek-flash` and `deepseek-v4-pro` remain. A deployment that referenced a removed id must pick another model or declare its own catalog entries.
- The `cordis` preset now exposes read-only runtime inspection (`cordis_inspect_list`, `cordis_inspect_query`); upstream removed the `cordis_define`/`cordis_run`/`cordis_stop`/`cordis_undefine` mutation tools in favor of its plugin-manager flow.
- `@`-mentioning a subagent session now inserts its durable creation label when the runtime provides one, instead of the log title or session id.
- A `sandbox_permissions` retry that repeats the call's current mode runs without an approval prompt; a narrower target still fails before anything executes.

## [0.17.0] - 2026-09-12

### Added

- Sessions now get a summarized title from the first prompt via the harness's LLM title provider, replacing the deterministic fallback (first words or the directory name) on the recent-session list and in the harness web sidebar.
- Sessions are claimed into a durable cwd workspace at activation, so they appear grouped under their project in the harness web instead of under ungrouped — the same membership the web's own session creation performs.
- Cold sessions now checkpoint their projections durably, so the `@` session menu and the session library can label them by title instead of falling back to the raw session id.
- Running inside a Herdr pane now registers omdsh as a first-class agent there: the sidebar follows its `working`, `idle`, and `blocked` state (a block names the pending approval or question), the resumable session id is reported, and the pane is released when omdsh exits. The integration stays inert outside Herdr.

### Changed

- Streaming tool-call previews now recognize `description`, so a delegation call shows its task description while its arguments arrive instead of the raw JSON fragment.
- Durable settlement events no longer repaint the screen one frame per event while a turn is running: step, tool, and assistant settlements share the stream-render timer like status updates already did, so bursts from parallel tool calls or in-process subagents cost one frame per interval instead of one per event. Control events such as command lifecycle and inbox splices still paint immediately.
- Live tool-result presentation resolves its matching call through a streamed index instead of rescanning the whole session log, keeping per-event cost flat as sessions grow.
- The agent is now told when to pick the process-isolated `subagent_isolated` transport: the shipped persona suffix routes heavyweight or parallel self-contained delegations there, keeping in-process `subagent`/`subagent_fork` for work that needs steering or continuation. The isolated transport already shipped in 0.16.0; it previously had no routing guidance, so the model had no reason to choose it.

## [0.16.0] - 2026-09-11

### Added

- Approval prompts now show what they are asking about: the tool card the session already streamed supplies the command, path, or diff summary for the pending call, so a decision no longer requires scrolling back through the transcript to find it. The asker's own reason still follows, after the action.

### Changed

- The main-screen Agents list shows task names and lifecycle states instead of thinking and tool activity. Waiting agents are counted separately from completed runs; detailed tool activity remains in the Agent Hub and full output in each agent's transcript.
- `/trajectory` search no longer rescans the ledger for every step and every frame: the match list is derived once per ledger revision and reused, so `n`/`N` and `Ctrl+N`/`Ctrl+P` navigation and the ledger's own rendering stop costing time proportional to the session length. On a 10,000-record session, 200 navigation steps went from 5.1 s to well under a millisecond.
- A streaming answer is now counted at the cost of the text that just arrived instead of the whole reply, so the reveal animation no longer re-segments the full answer on every frame. A 121,000-character answer measured 2.9 ms per frame before and 0.26 ms after.
- Streaming tool arguments preview as they arrive: a half-written `{"command":"ls -la /tm` reads as `ls -la /tmp` instead of raw JSON, so the seconds before a call is dispatched show what the call will do. A value that cannot be recovered falls back to the raw fragment.

### Fixed

- Background subagent streams no longer redraw the parent interface for every chunk. Status updates are coalesced, child activity is folded incrementally, and failed states survive idle notifications; opening an agent still restores its in-progress output.
- Truncating a plain label no longer inserts an ANSI color reset into colorless output.
- A turn that ends in failure keeps a fixed row above the composer until the next submission. The transcript still records the error in place, but that row scrolls into native history while the composer stays put, so a failed turn used to leave an apparently idle screen behind.
- Editing a minified single-line file no longer stalls the interface while the tool card is running: intra-line diff highlighting is skipped above 400 tokens on either side, where the quadratic alignment table cost 63 ms and about 18 MB of temporary storage per re-render. The line still shows as removed and added, with only the token-level highlighting inside it dropped.
- Terminal cell widths now match what terminals actually draw for multi-code-point graphemes. Zero-width joiners, skin-tone modifiers, emoji presentation selectors, and regional-indicator flags are measured as the single glyph they render as, so box borders, right padding, and the composer cursor no longer drift on emoji-bearing lines. Transport and map symbols such as 🚀 and 🛸 span two cells instead of one, which previously measured a line one column short of what the terminal drew and let the right edge be clipped.
- Fenced code blocks, table cells, `/copy` previews, and other wrapped panel text expand tabs against a tab stop before measuring, so content containing a tab wraps at its real width instead of losing its right side to the terminal's disabled automatic wrap.
- `NO_COLOR` and `FORCE_COLOR=0` are now honored: an unconfigured session stops emitting color at all instead of only dropping to the 16-color fallback, while an explicit color preference (plugin config or a value chosen in `/settings`) still wins, so the environment cannot lock anyone out of color. Turning color on in `/settings` also takes effect immediately; it previously stayed on the 16-color fallback until restart.
- `/help` now lists every configurable action, including the transcript search added in 0.15.0, and names the bindings actually in effect: the high-frequency subset spelled out `Ctrl+R`, `PgUp`/`PgDn` and `Ctrl+O` literally, so rebinding any of them left the help text naming dead keys.
- Overlay panels now document their keys once and render them twice: `/help` gained an Overlays section built from each panel's own key catalog, and each panel's bottom hint is generated from that same catalog, so the two can no longer disagree. The catalogs also cover keys that until now existed only in code, such as `Shift+Tab`, `Home`/`End`, `Space`, `PgUp`/`PgDn`, the editing bindings inside history search, and `Ctrl+C` inside every panel.
- Browsing history no longer hides the terminal's own scrollback. A scroll frame was treated as if it were a full-screen overlay, so outside a multiplexer — the common case — PgUp switched to the alternate buffer, where the terminal's scrollbar, search, and history selection are unavailable, while the same key behaved differently inside tmux. Frames now declare which of the two they are, and only a real overlay borrows the alternate buffer. An alternate-screen overlay also stops repainting itself on every frame after a resize.
- Installing `@agi-fans/oh-my-dsh` no longer resolves a mixed Harness cohort. Publishing `0.1.5-rc.2` re-created the mix that 0.15.0 fixed: direct dependencies were pinned, but the dependency and peer ranges reached transitively still accepted the newer prerelease, so a fresh npm install pulled both prereleases and the packed application failed to boot with `prompt section "deployment:persona-prefix" is already registered`. Every pin now names `0.1.5-rc.2`, including the root dev dependency and the `examples/hello` fixture that the first pass missed.
- The status line no longer wastes columns or leaves fragments on a narrow terminal: a telemetry group that does not fit is skipped so a narrower later group can use the space, and a metadata item with less than eight cells left is dropped whole instead of becoming `m…`. Token counts and durations also carry into the next unit (`1M` instead of `1000K`, `1m` instead of `1m0s`).

## [0.15.0] - 2026-09-10

### Changed

- The session goal bar now renders below the `Deep Driving` activity row instead of above it, so the rows docked below the transcript share one order, and its phase label no longer carries the `◈` icon.
- Updated the DeepSeek Harness runtime cohort from `0.1.5-alpha.2` to the published `0.1.5-rc.1` release. This corridor changes no plugin contract: the only host-facing difference is that `dsh-llm-deepseek` now pre-registers `deepseek-flash` (DeepSeek-V41-Flash, text and image input, in-history system prompt updates) in its default catalog, so `/model` lists one more route. New sessions now start on `deepseek-flash`, matching the upstream base bundle; `deepseek-v4-flash`, `deepseek-v4-pro`, and `deepseek-v4-flash-vision-exp` remain available, and `OMDSH_MODEL` still overrides the default. The adapter registers the route without probing gateway availability, so a gateway that has not enabled the model id answers `INVALID_REQUEST`.
- Updated the DeepSeek Harness runtime cohort from `0.1.3-alpha.2` to the published `0.1.5-alpha.2` release (no `0.1.4` line was ever published). `/trajectory` reads the renamed `tool/ptc-dispatch` and `tool/ptc-dispatch-start` events instead of `tool/code-dispatch`, agents are now created through a `setup(agentCtx, agent)` callback instead of reading the agent off the Cordis context, and resumed older sessions migrate through the new v2→v3 edge, which promotes each system head into a `system/message` event — a resumed log therefore gains two events before its `session/end-seed` boundary and persists as `session.v3.jsonl`.
- Updated the DeepSeek Harness runtime cohort to the published `0.1.3-alpha.2` release (the `0.1.3-alpha.1` tag was never published to npm). Custom persona overrides must move `config.text` to `config.prefix` (optional `config.suffix`, `complete` and `includeRuntimeContext` unchanged). Live assistant streaming no longer publishes `assistant/chunk` session events: the TUI now subscribes to the agent-scoped `agent/assistant-stream` frames for incremental presentation, and durable settlements arrive as `assistant/message` (now embedding the exact timed stream) or the new `assistant/attempt`. `/trajectory` and session stats derive first-token times from the embedded stream.
- Session persistence moved to the handle-based seam: recent-session and subagent transcript reads use `open(id, 'read')` through the new `readColdSessionLog` helper. Existing sessions are migrated read-through to the session-format v2 log (`session.v2.jsonl`, predecessor files retained unchanged). Command submission attachments now declare `type` (`image`), and file/content blocks render as `[file name · N bytes]`.
- `/clear` is now presentation-only: it empties the visible transcript while the running turn, status, todos, and queued follow-ups keep their state, so a later Ctrl-C still interrupts the active work instead of looking like an idle clear of the input. Git workspace metadata (branch and dirty counters in the status footer) now refreshes at each turn end with a short TTL instead of freezing at startup.
- A human approval (or other modal prompt) now displaces an open overlay such as `/trajectory` or the Agent Hub and restores it when settled, so a confirmation can never be accepted behind a stale screen. Large session switching and tool-card replay are faster: tool presentation indexes call IDs in one pass, the recent-session list reuses unchanged rows and coalesces concurrent refreshes, and settled row sanitization plus live reveal segmentation are cached.
- A tool result larger than 200 KB now spills to a private file instead of entering context whole: the model and the transcript both see a bounded preview plus the file path, and expanding that card shows the same preview rather than the full text. The original stays in the spill file for `read` or `grep`.

### Fixed

- Installing `@agi-fans/oh-my-dsh` with npm no longer resolves a mixed Harness cohort. The previous release pinned `0.1.5-alpha.2` directly while downstream packages declared `^0.1.5-alpha.2` peer ranges, and prerelease ranges accept a later prerelease in the same version tuple, so a fresh install mixed alpha.2 and rc.1 copies of eight shared packages and the packed application failed to boot with `prompt section "deployment:persona-prefix" is already registered`. Every dependency now pins `0.1.5-rc.1`, which installs as a single cohort.
- Input is now Unicode-safe end to end: the editor moves and deletes by grapheme boundaries (an emoji can no longer be split into a lone surrogate, and vertical motion snaps out of a surrogate pair), and terminal bytes are decoded across stream chunks so a multi-byte character split between data events is no longer corrupted.
- Pipe mode no longer drops submitted lines when two lines arrive in one stream chunk; buffered lines drain before EOF.
- File writes and edits now honor the session's Access preset: `write`, `edit`, and `str_replace_editor` previously ignored Read only and Workspace write and could modify any path the process could reach. A mutation outside the workspace now returns the shared sandbox denial, and the model may retry it once at a wider mode after approval.
- The composer's Access badge now reports the sandbox mode actually in force, so an approved widening is visible instead of showing only the standing preset.
- Tool cards no longer repeat the raw argument JSON in their Input section when the tool already supplied a semantic title, removing redundant lines from `read` and similar cards.
- Terminal rendering no longer dies on pathologically nested markdown. Deeply nested blockquotes, deeply indented lists, and long `*`/`_` runs used to overflow the call stack inside the markdown lexer and take the whole process down with `RangeError: Maximum call stack size exceeded`. Nesting is now clamped before lexing, and rendering stops descending past a fixed depth, so such content still shows its text.

### Added

- `/trajectory` search gained match navigation: matching scans the full ledger, so collapsed turns and hidden subtools still count, and `n`/`N` (result state) or `Ctrl+N`/`Ctrl+P` (while editing) step across matches; `Enter` locates a hidden match and expands its collapsed turn or subtool call. Matching rows show a `×N` badge, the snippet follows the focused occurrence, and the toolbar reports `(3/10)` plus `End: follow · +N new` while detached. The query editor is grapheme-safe and `/` inside it is a literal character (path queries like `src/foo` type correctly).
- `/model <query>` resolves a provider/model or fuzzy model name against the installed catalog: exact matches switch immediately and print `Default model: …`, ambiguous matches open the picker, and the three closest entries are shown on no match. `/model --session <query>` switches the active session without writing the saved default (fresh starts still use the saved default) and reports `Session model: …`; the flag cannot combine with a subcommand.
- Oversized tool results are trimmed to an 8192-character budget (4096 head, 1024 tail) before conversation compaction runs; the full original stays in the session log.
- Repeated identical tool calls now draw an advisory reminder at 3, 5, and 8 consecutive repeats, and tools that declare a limit now receive a cooperative per-call deadline that reports `tool call timed out after <ms>ms`.
- An active session goal now renders as a bar above the composer with its phase, objective, and admitted-round counter, and clears itself when the goal completes. `/jobs` lists the session's background jobs with status and elapsed time, `/jobs kill <id>` stops one, and a finished background job posts one completion notice.
- The model can now fetch public web pages with `web_fetch`. Web search stays disabled because DeepSeek's native search spends a whole model turn per query.
- Delegation gained `subagent_fork`, which seeds a child with the parent's completed turns so the inherited prefix stays eligible for cache reuse. `/tools` now lists both `subagent` and `subagent_fork`.
- The model can now orchestrate many subagents at once: `workflow_run` takes a JavaScript script that fans work out across delegated children with phases and structured results, and `ralph` iterates fresh agents toward one objective until a worker reports completion or a blocker. Both come from the Harness base composition and were previously unreachable. The orchestration script runs on a worker thread rather than the host event loop, so a large fan-out does not stall the interface. `workflow_run` is named apart from the existing `/workflow` slash command, which still switches the Default/Plan workflow.
- Delegation also gained `subagent_isolated`, which runs a child in its own process rather than on the TUI's event loop. Both currently mounted backends run the child on that loop, so several concurrent audits can pin a core and stall rendering, scrolling, and the `Deep Driving` animation; the isolated backend keeps that work off the TUI thread. It trades features for isolation: an isolated child cannot be steered or followed up after dispatch (use `subagent` for that), cannot inherit the parent's conversation (use `subagent_fork`), accepts no model, persona, or tool filter, and carries no parent-enforced recursion cap. `subagent` and `subagent_fork` are unchanged. The child boots its own Harness profile from an isolated home, so it needs a `dsh` on `PATH` that can serve the `acp` profile; `OMDSH_ACP_COMMAND` and `OMDSH_ACP_ARGS` override the launcher.
- Automatic context compaction now shows the same live `Compacting` activity as `/compact` and records what the model's view lost when it finishes: `Context compacted · 3 events · 12.4K tokens condensed`, or `Context trimmed · 2 results` when the model-free prune pass was enough. A failed compaction reports the error instead of staying silent.
- omdsh can now drive local language servers: add `lsp.json` beside `mcp.json` (user `$DSH_HOME/lsp.json` and project `.dsh/lsp.json`, project wins) and the agent gains a read-only `lsp` tool for definitions, references, implementations, and hover. No server is configured by default, and no `lsp` tool appears until one is.
- omdsh now runs on Windows. Every session gets exactly one confined shell — `pwsh` on Windows, `bash` elsewhere — and the Minimal preset's persistent shell follows the same rule, so the agent never carries a shell tool whose interpreter is missing. CI gained a `windows-latest` job covering install, typecheck, build, and a boot smoke.
- `/sessions <query>` searches durable session content through the mounted full-text index (SQLite FTS5, opened lazily on the first search so startup still avoids `node:sqlite`) and resumes the chosen hit; a bare `/sessions` keeps the Session Library.
- The active session title is written to the terminal window/tab title and can be shown on the status line's first row through the new `Session` item, off by default and configurable in `/settings`.
- The model can now keep persistent terminal sessions: `terminal_open`, `terminal_send`, `terminal_read`, `terminal_signal`, `terminal_close`, and `terminal_list` retain cwd, environment, and interactive children across calls. The one-shot `bash`/`pwsh` tools remain the default for bounded commands.
- Application keybindings now cover transcript scrolling, tool expansion, history search, and transcript search through `keybindings.json` (`scroll-page-up`, `scroll-page-down`, `scroll-fast-up`, `scroll-fast-down`, `toggle-tools`, `search-history`, `search-transcript`); defaults are unchanged.
- `Ctrl+F` on an empty composer searches the current transcript: matching rows paint inverse, `n`/`N` or `Ctrl+N`/`Ctrl+P` step across matches, and `Enter` confirms the query. A non-empty draft keeps the editor's own `Ctrl+F`.
- `/diff` summarizes the workspace changes as a per-file table with added and removed line counts and lists untracked files; `/diff <path>` prints one file's patch. It only reads git state and never stages or commits.
- The model can declare finished deliverables with `present`, which records the workspace files it produced so they stay findable after the turn. The card lists their source paths and descriptions instead of the raw call arguments, and `/trajectory` records each declaration as a `DELIVERABLE` row. Files are referenced where they already live, never copied or preserved.
- Resuming a session now restores the subagents it dispatched. The parent's durable `subagent/catalog` directory puts each direct child back on the roster as a completed run, so the Agent Hub still lists it and its transcript stays openable from disk; previously a resumed parent showed no subagents at all, because its children are neither loaded nor replayed. `/trajectory` records each catalogued child as a `SUBAGENT` row.

## [0.14.0] - 2026-09-04

### Changed

- Updated the published DeepSeek Harness runtime cohort from `0.1.2-alpha.2` to `0.1.2-rc.1` (Cordis foundation versions unchanged). Sessions persisted by the 0.1.2-alpha.3 and 0.1.2-alpha.4 cohorts still resume, including fork-seeded subagent logs and legacy relay frames. The subagent `send_message` tool now takes `agent_id` instead of `subagent_id` (old transcripts still render), delivers as a bidirectional adjacent-agent steer rather than a queued next turn, and continuable subagents are now guided to report back through `send_message`.
- Replaced the removed `@deepseek-ai/dsh-agent-spine-demo` spine row with explicit plugin rows in the product composition (system prompt, tools, skills, goals, jobs, invariants, shell env, workspace instructions, and agent loop). User `cordis.patch.yml` layers that target the `spine` row id no longer apply and must be migrated: `workspaceContext` to `agent-instructions`, `tools` to `tools`, `dshHome` to `skill-filesystem` and `shell-env`, `skills*` to `skill`/`skill-filesystem`/`tool-skill`, `goals*` to `goal`/`tool-goal`/`goal-round-driver`, `toolBash` to `tool-bash` (`false` also suppresses `shell-env`), `toolJobs` to `tool-jobs`, `agents` and `maxParallelToolCalls` to `agent-loop`, and system-prompt/session-title fields to their owning rows. A spine-targeted patch is skipped silently at boot (no stderr warning), so check your home or profile patches.

## [0.13.0] - 2026-08-30

### Added

- Added an Agent language preference to `/settings`, allowing new and resumed turns to default to Simplified Chinese or English without translating code, commands, or logs.
- Added grapheme-safe smooth streaming, a `Motion` preference for full, reduced, or static presentation, color-reactive context-pressure text, and opt-in native terminal activity while omdsh is working.

### Fixed

- Returning from a subagent inspector now fences repeated Escape input, preventing the same exit gesture from interrupting the parent agent and stranding follow-up messages in the queue.
- Output-token truncation and other non-successful turn endings now settle partial previews and unfinished dispatched tools, remain visible in the transcript and `/trajectory`, and use plain-language terminal notifications instead of appearing to stop silently.
- DeepSeek requests now inherit the published 384K output limit without replacing the adapter-owned model catalog or its exact per-model overrides.
- Corrected the documentation for private session-event compatibility and legacy session portability, and linked the guided issue forms from both READMEs.

## [0.12.0] - 2026-08-28

### Changed

- Agent presets now own their model-facing tool exposure: PTC uses the generated TypeScript tools SDK, while Standard, Minimal, and Cordis expose native functions.
- npm package pages for `@agi-fans/oh-my-dsh` and `@agi-fans/dsh-tui` now treat <https://omdsh.agi.fans/> as the homepage, with keywords that name `omdsh`, `oh-my-dsh`, `dsh`, `plugin`, `dsh-plugin`, and the DeepSeek Harness lineage. The documentation site publishes the same names in page keywords and structured data.
- The documentation homepage no longer hydrates Vue for the terminal demo, defers Google Analytics until the browser is idle, ships only Latin variable fonts, and inlines stylesheets so the first visit does not wait on extra CSS round trips.

### Removed

- Removed the independent `/tool-mode` selector and Tools status; choose an Agent preset to select the corresponding tool composition and exposure.

### Fixed

- Newly created omdsh sessions no longer contain the private `omdsh/tools-selected` event, so unmodified DeepSeek Harness readers can open them.
- Documentation pages now publish unique titles and descriptions, canonical URLs match GitHub Pages trailing slashes, crawlers receive a reachable sitemap at `/sitemap.xml`, and the 404 page is marked `noindex`.
- The homepage terminal demo renders the DeepSeek logo in fixed-width character cells again, so browsers that fall back to a wider font for braille glyphs no longer stretch the logo apart.

## [0.11.0] - 2026-08-27

### Added

- Published the official documentation site at <https://omdsh.agi.fans/>, a bilingual Astro build deployed to GitHub Pages. The site wears the product's terminal aesthetic: a two-line TUI status footer with a live `Ctx` readout, a keyboard-first Ctrl+K command palette for search, and a homepage that replays a terminal session, alongside canonical language links, social metadata, structured data, a sitemap, and crawler guidance.

### Changed

- Moved the documentation sources from `docs/` into `apps/site/content/`, so the site content tree is the single source of truth with no build-time sync step; in-source links between pages stay relative Markdown paths, and references beyond the documentation set are full GitHub URLs.
- Rewrote the bilingual tutorials for clarity: each walkthrough now opens with the goal it delivers, dense reference-style paragraphs are split into steps and lists, the Skills and MCP page walks through adding one Skill and one MCP server, and the stale `/permission` alias note is gone.

### Fixed

- Kept composer input and Ctrl-C responsive during long thinking streams by coalescing footer updates with streamed transcript rendering.

## [0.10.0] - 2026-08-26

### Added

- `omdsh completions bash|zsh|fish` prints an instant, network-free completion script generated from the canonical CLI metadata.
- `/export html [path]` creates a standalone, CSP-locked HTML transcript alongside the existing complete Markdown export.
- `/context` prints a projection-backed context diagnostics report into the transcript with occupancy, provider usage, and heuristic prompt composition.
- `/sessions` opens a searchable Session Library where durable sessions can be pinned or renamed with the keyboard before resuming.
- Optional terminal notifications can report completed long-running turns and prompts that need human input; they are disabled by default and configurable in `/settings`.
- Added `/trajectory`, a keyboard-driven full-screen session event ledger with Turn/Step grouping, live following, search, folding, timing and token details, and tool payload, result, and schema inspection.
- Models can now be favorited through `/model favorite` and cycled with `Ctrl+P` or `Alt+P`; `Ctrl+T` cycles the active model's supported reasoning efforts.
- Agent Hub now opens as a keyboard-driven roster and inspector with responsive split-pane details, hierarchy, elapsed time, recent activity, and direct transcript access.

### Fixed

- The first startup header now includes durable recent sessions instead of rendering before persistence discovery completes.
- Terminal layouts now count common emoji symbols such as `✅` at their actual two-cell width, preventing Trajectory and other vertical dividers from shifting on emoji-containing rows.
- Long Trajectory payload, result, schema, timing, and summary details can now be paged with `PgUp` and `PgDn` instead of being clipped to the visible pane.

## [0.9.0] - 2026-08-26

### Added

- Edit-card context lines are now syntax-highlighted from the changed file's language, while added and deleted lines keep their green and red colors with inverse intra-line highlighting. Unknown file types keep the previous dim context.
- `/login` lists registered Harness authorization flows and their methods when a mounted provider offers them. The terminal renders notices and keyboard-selectable prompts; the provider plugin owns the protocol. DeepSeek API-key login remains available when no flow claims that route.

### Changed

- Composer image submissions now admit every attached image in one ordered batch. A failed member keeps the composer text and image drafts instead of saving a partial set.

### Removed

- Removed the duplicate `/access` alias. Use `/permission` to choose Read only, Workspace write, or Full access through the same keyboard selector and Full access confirmation.

### Fixed

- The startup Header now moves its column divider to fit longer model names when terminal space is available, while preserving the Tips and recent-session column at narrower widths.
- `/login` now keeps the official DeepSeek route first, orders signed-in authorization flows before unconfigured providers, and distinguishes environment, local-store, external, in-progress, and signed-in credential ownership with badges. It hides the dormant pi-ai DeepSeek flow, retains an explicitly configured compatibility route, and capitalizes the custom-provider option. `/logout` omits an environment-owned or already-inactive official route when a removable stored sign-in is available and consistently labels every removable provider as signed in.
- A retried model request replaces the live retry notice, drops stale live mutable assistant and partial-tool rows from the failed attempt, and keeps one final terminal error after retries are exhausted. Output that already reached native terminal scrollback is not rewritten.
- `/logout` of a provider authorization record deletes only that credential record. Independent settings profiles, environment credentials, and credential records owned by other plugins stay in place, while a stored pi-ai DeepSeek compatibility credential remains removable even when its login flow is hidden by default.

## [0.8.0] - 2026-08-20

### Changed

- TUI input is now keyboard-only: mouse tracking sequences are no longer emitted and SGR mouse reports are consumed and discarded instead of being typed into the composer or driving state.
- Finalized transcript rows now flow into native terminal scrollback while the live viewport remains keyboard-driven and mouse tracking stays disabled. Production startup waits for the initial session projection, idle replacement replays the complete Header, transcript, and composer, and running replacement pins its mutable tail until settlement. Direct terminals can clear stale scrollback and borrow the alternate screen for transient full-screen surfaces; multiplexers and ConPTY preserve host scrollback, and multiplexer resize bursts are coalesced. Large resumed transcripts replay completely rather than being truncated, while ordinary paints remain one DEC 2026 synchronized write.
- Long sessions now reuse the settled transcript as a stable render prefix, avoiding full-history display-width measurement on every streaming, status, or composer frame.
- Append-only assistant reasoning and text now scroll naturally with the Header and user messages, while mutable running-tool previews remain pinned to the live viewport.
- Dense assistant streaming deltas are now coalesced into short render windows, reducing redundant formatting and terminal writes while preserving immediate interaction, tool, and settlement updates.

### Fixed

- The live Agents roster now exposes a Down-to-focus task launcher plus its Alt+A direct shortcut. Enter opens a searchable fullscreen Agent Hub for arrow-key selection and Enter-to-inspect after mouse interaction was removed.

### Removed

- Removed all mouse-driven interactions, including click-to-caret in the composer, wheel-based transcript and overlay scrolling, and click-to-select in overlays and the subagent roster. Use the existing keyboard shortcuts (arrow keys, PgUp/PgDn, Shift+Up/Down, Tab, Enter, Esc) for the same actions.
- Removed `Mouse wheel` from the help/hotkeys surface.

## [0.7.0] - 2026-08-20

### Added

- Mention other sessions from the composer `@` menu. Unquoted `@` lists project files first, then session titles; `Tab` inserts a session mention, and sending the prompt captures a read-only snapshot for the model. Quoted `@"…` tokens stay file-only. File rows come from Harness `file-reference` discovery and still insert a path without uploading contents.
- Send composer images with `/goal` and `/plan`. Commands that do not accept attachments return an error and keep the original image draft in the composer.
- Mark an assistant reply cut off by an interrupt with a dim `· interrupted` suffix instead of presenting it as a complete reply. A turn interrupted before any visible content still prints the plain `interrupted` notice.

### Changed

- Upgraded every direct DeepSeek Harness dependency to the coherent `0.1.0-rc.8` release. Failed model requests now retry up to five times by default (previously two), and an inapplicable or valueless `compat` switch in a hand-edited `llm-pi-ai` settings section fails startup with an error naming the offending key.
- Refuse attached images over 3.5 MiB or larger than 2000px per side, matching the new Harness admission defaults. The composer checks admission when an image is pasted: a refused image shows an immediate error notice and stays out of the prompt instead of failing the completed submission on send.

### Fixed

- Route `/goal` and `/plan` after dropping TUI image placeholders that match attached drafts, leave handwritten `[Image #N]` text unchanged when nothing is attached, pass command whitespace through to Harness, and keep the original image draft when those commands fail.
- Keep `@` file rows on Harness `file-reference` results when that service is composed, including empty matches; local path search remains only when it is not.

## [0.6.1] - 2026-08-19

### Fixed

- Load user-installed DSH bundles from the omdsh Profile when running the published npm package.

## [0.6.0] - 2026-08-19

### Added

- Add [Write a plugin](https://github.com/agi-fans/oh-my-dsh/blob/main/apps/site/content/en/tutorials/write-a-plugin.md), a walkthrough for writing, installing, and publishing an omdsh plugin bundle.
- Ship [`examples/hello`](https://github.com/agi-fans/oh-my-dsh/tree/main/examples/hello), an installable bundle that registers `/hello` through `dsh-commands`.
- Install user DSH bundles into `$OMDSH_HOME/profiles/omdsh` with `omdsh plugin add` and `omdsh plugin remove`, and compose them after the shipped `@agi-fans/oh-my-dsh` layer at boot.
- Apply `$OMDSH_HOME/cordis.patch.yml` over the shipped composition at boot, and print the composed plugin tree with `omdsh --dump-config`.
- Show live descendant subagents above the composer, with each child's label, run state, and current tool, and present `subagent`, `send_message`, `interrupt_agent`, and `list_agents` cards by their task description instead of raw JSON.
- Open a subagent's own transcript from the Agents roster by clicking a row or pressing Alt+A, and return to the parent with Escape.
- Steer a continuable subagent from its inspect view: the composer delivers a follow-up to that child, while one-shot runs stay read-only.
- Acknowledge [Pi](https://github.com/earendil-works/pi) among the project's design influences.
- Add catalog and custom model providers through the published Harness pi-ai adapter. `/login` can store a catalog key or add a custom route (id, base URL, protocol, optional key, and model ids), `/logout` can drop that route, and `/model` lists every live provider.

### Changed

- Split the tutorials into one page per walkthrough, with [the tutorials index](https://github.com/agi-fans/oh-my-dsh/blob/main/apps/site/content/en/tutorials.md) as the index.
- Highlight leading `/command` tokens in the composer, and paint slash-command names in the completion list, so those lines read as commands rather than ordinary prompt text.
- Use monochrome Unicode marks for pending, warning, todos, and settings instead of emoji-presentation glyphs.

### Fixed

- Fail loud when `omdsh plugin add` is given a missing filesystem path, instead of installing a broken link, and resolve `./examples/hello` from a subdirectory of a checkout.
- Keep ↑/↓ inside the current `/settings` tab instead of crossing into the other section.
- Hide the blinking composer cursor while a read-only subagent transcript is open.
- Paint idle subagents with a check instead of the hourglass pending glyph.

## [0.5.1] - 2026-08-18

### Fixed

- Resume sessions that recorded the omdsh tool-presentation event instead of refusing the log as an unknown harness type.

## [0.5.0] - 2026-08-18

### Added

- Added four independent, Harness-backed session controls: Agent presets (Standard, PTC, Minimal, and Cordis), Workflow (Default or Plan), tool presentation (Native, Code, or Both), and Access (Read only, Workspace write, or Full access).
- Added `/settings` Status line items that match the preview: each of Model, Effort, Path, Git, and the telemetry groups has its own color, left/right column, show/hide, and order.
- Show the session permission mode on the top-right of the composer, opposite the whale label.
- Add catppuccin, dracula, nord, gruvbox, and rose-pine palettes from the oh-my-pi coding themes.

### Changed

- Upgraded every direct DeepSeek Harness dependency to the coherent `0.1.0-rc.7` release and adopted its published Agent preset and Code runtime packages.
- Keep the lowercase Agent mode visible in the fixed footer, reveal Workflow only while Plan is active, show non-default tool presentation without category labels, keep lowercase Access on the composer boundary, and report all four separately in `/session`.
- Reset SGR attributes independently so nested color, bold, italic, and underline no longer wipe each other.
- Paint thinking traces in a quieter gray italic so they stay distinct from assistant body text, including after inline Markdown.
- Let the terminal own body ink across every palette while keeping thinking traces explicitly muted, so themes respect the user's foreground and background pairing.
- Paint thinking traces as readable comment-gray italic on dark palettes, including code, links, and headings inside those traces, so they recede from body text without collapsing into the background or being boosted to white.
- Use a quieter muted border for idle frames, quotes, rules, and tables, and complete the midnight and solarized palettes.

### Fixed

- Refresh the footer's Agent and tool-presentation labels immediately after `/agent` changes a blank session's composition.
- Restore distinct Header title, body, metadata, and frame tones across every palette, including monochrome and 16-color terminals.
- Keep the welcome card on the visible dim frame so Tips, Recent sessions, and the slogan do not sit on a near-invisible border.
- Paint fenced-code keywords with a dedicated syntax color instead of the UI accent.
- Soften inline Markdown code so codespans use a muted gray instead of accent-like orange or lavender; fenced blocks keep a separate, slightly stronger color.
- Render transcript Markdown through a GFM lexer so paragraphs reflow, nested emphasis and escapes stay intact, list items keep their continuations, and reference links resolve.
- Paint file-edit tool cards as aligned diffs: unchanged context stays dim, deletions are red, additions are green, one-line replacements mark the changed tokens, and the header shows `+N/-M`.
- Generate the CLI package README from the repository overview during packing, with npm-safe GitHub links, so npm documentation stays synchronized with the project homepage.
- Clarify that `@agi-fans/dsh-tui` is a non-executable integration library, direct end users to `@agi-fans/oh-my-dsh`, and enforce that distinction during package checks.

## [0.4.0] - 2026-08-16

### Added

- Added an oh-my-pi-inspired `/loop [count|duration] [prompt]` plugin with atomic next-prompt capture, actionable waiting guidance, explicit repeat progress, duration countdown, Ctrl-C pause and resume guidance, transient completion feedback, active-session isolation, and no routine control-message transcript noise.
- Added one-time startup release summaries, `/changelog [full]`, and cached non-blocking npm update notifications with controls in `/settings`.
- Added repository-local Skills for change validation, architecture and UX review, simplification audits, prose maintenance, bilingual documentation synchronization, and reproducible TUI demonstrations.

### Changed

- Made `/help` a compact command directory with essential shortcuts by default, added `/help full` for the complete key catalog, and limited the default `/changelog` view to the latest release.
- Adapted model selectors to use compact prompt cards for short lists and searchable full-screen pages only when the option set is large.
- Clarified that `/steer` affects the active turn's next model step, rejected idle steering, and normalized `/session` permission and token labels with the fixed footer.
- Made the repository release Skill hand npm publication to the user for interactive OTP completion, then resume registry verification and GitHub finalization without repeating completed work.
- Separated tool-call input from output in a single framed card, preserving long inputs after settlement and giving terminal output its own labeled, tail-focused preview.
- Consolidated architecture guidance into one current-state reference covering plugin ownership, runtime composition, data flow, terminal guarantees, public exports, and verification boundaries.

### Fixed

- Made the startup header read the current TUI package version instead of retaining the original `0.1.0` placeholder after releases.

### Removed

- Removed completed implementation plans, a stale oh-my-pi feature-gap snapshot, and the superseded plugin-migration review after preserving their durable constraints in the architecture reference.

## [0.3.0] - 2026-08-16

### Changed

- Replaced `/mode` with an agent-scoped `/permission` selector that offers fixed Harness permission presets and requires confirmation before enabling full access.
- Refined the composer Todo HUD into a bounded tree preview with completion progress, active-work visibility, completed-item strikethrough, and overflow summaries.

### Fixed

- Restored the latest Harness Todo projection above the composer, including live updates, replay restoration, and turn-boundary clearing.
- Prevented stale transcript viewport indicators from stacking after terminal cursor drift by absolutely reanchoring changed paints and filtering content-owned cursor controls.

## [0.2.0] - 2026-08-16

### Added

- Repository-local `publish-oh-my-dsh` Skill for preparing, publishing, recovering, and verifying synchronized npm and GitHub releases.
- Double-Escape conversation rewind with an interactive human-turn selector, non-destructive session forks, and editable restoration of the selected text and images.

### Changed

- Replaced `/queue` and `/dequeue` with a composer-level view of the durable Harness inbox; repeated `↑` presses walk backward through follow-ups for editing without changing their send order.
- Merged the keyboard-shortcut catalog into `/help` so commands and controls live in one discoverable surface.
- Manual `/compact` now enters a visible `Compacting` state, locks composer actions until settlement, and remains cancellable with `Ctrl+C`.

### Fixed

- Prevented exact-width terminal paints from triggering pending-wrap phantom rows, including duplicate `Deep Driving` indicators.
- Removed long-session input and activity lag by caching transcript layout per immutable message block and recomputing only animated or changed blocks.
- Reduced large-session resume work from quadratic to linear by using a private mutable replay builder with indexed tool-call lookup while preserving immutable live updates.
- Avoided rescanning the complete event log for every streaming update when durable Harness statistics, token usage, and context projections are available.

### Removed

- Removed the redundant `/pwd` and `/dirs` commands because the fixed status footer already shows workspace, model, and Git context.
- Removed `/search` and its SQLite session index; prompt-history search remains available through `Ctrl+R`.

## [0.1.1] - 2026-08-15

### Added

- DeepSeek `/login` and `/logout` flows with masked input, API-key validation, persistent Harness credentials, user-selected credential priority, and environment fallback.

### Changed

- Made the model selector skip a sole provider, use compact option rows, and preserve the current model and reasoning choices.
- Made ordinary notices unframed by default while retaining explicit frames for real component and interaction boundaries.

### Fixed

- Isolated settings and credentials under `OMDSH_HOME` so tests and alternate profiles do not read the user's default Harness state.

## [0.1.0] - 2026-08-15

### Added

- Plugin-first `omdsh` terminal application built on the published DeepSeek Harness runtime.
- Durable conversations with resume, search, retry, compaction, Markdown export, prompt history, and queued follow-up messages.
- Interactive model, reasoning-effort, access-mode, settings, tools, hotkeys, Skills, and MCP surfaces.
- Project-aware `@` file search, highlighted path mentions, and clipboard image paste.
- Fixed two-line status footer with model, reasoning, workspace, Git, context, token, latency, cache, timing, turn, and step information.

### Changed

- Split the TUI into Cordis plugins for presentation, session runtime, human interaction, tool presentation, commands, and the runner.
- Redesigned the startup header, composer, status footer, command output, tools, hotkeys, settings, resume, and model-selection experiences around compact terminal interaction.

### Fixed

- Preserved terminal-cell alignment and right padding for long commands, CJK text, emoji, ANSI styling, and narrow viewports.
- Stabilized incremental rendering, transcript scrolling, cursor placement, tool-output folding, and queued input during active turns.

[Unreleased]: https://github.com/agi-fans/oh-my-dsh/compare/v0.38.1...HEAD
[0.38.1]: https://github.com/agi-fans/oh-my-dsh/compare/v0.38.0...v0.38.1
[0.38.0]: https://github.com/agi-fans/oh-my-dsh/compare/v0.37.0...v0.38.0
[0.37.0]: https://github.com/agi-fans/oh-my-dsh/compare/v0.36.0...v0.37.0
[0.36.0]: https://github.com/agi-fans/oh-my-dsh/compare/v0.35.2...v0.36.0
[0.35.2]: https://github.com/agi-fans/oh-my-dsh/compare/v0.35.1...v0.35.2
[0.35.1]: https://github.com/agi-fans/oh-my-dsh/compare/v0.35.0...v0.35.1
[0.35.0]: https://github.com/agi-fans/oh-my-dsh/compare/v0.34.2...v0.35.0
[0.34.2]: https://github.com/agi-fans/oh-my-dsh/compare/v0.33.0...v0.34.2
[0.33.0]: https://github.com/agi-fans/oh-my-dsh/compare/v0.32.0...v0.33.0
[0.32.0]: https://github.com/agi-fans/oh-my-dsh/compare/v0.31.0...v0.32.0
[0.31.0]: https://github.com/agi-fans/oh-my-dsh/compare/v0.30.0...v0.31.0
[0.30.0]: https://github.com/agi-fans/oh-my-dsh/compare/v0.29.4...v0.30.0
[0.29.4]: https://github.com/agi-fans/oh-my-dsh/compare/v0.29.3...v0.29.4
[0.29.3]: https://github.com/agi-fans/oh-my-dsh/compare/v0.29.2...v0.29.3
[0.29.2]: https://github.com/agi-fans/oh-my-dsh/compare/v0.29.1...v0.29.2
[0.29.1]: https://github.com/agi-fans/oh-my-dsh/compare/v0.29.0...v0.29.1
[0.29.0]: https://github.com/agi-fans/oh-my-dsh/compare/v0.28.0...v0.29.0
[0.28.0]: https://github.com/agi-fans/oh-my-dsh/compare/v0.27.0...v0.28.0
[0.27.0]: https://github.com/agi-fans/oh-my-dsh/compare/v0.26.1...v0.27.0
[0.26.1]: https://github.com/agi-fans/oh-my-dsh/compare/v0.26.0...v0.26.1
[0.26.0]: https://github.com/agi-fans/oh-my-dsh/compare/v0.25.0...v0.26.0
[0.25.0]: https://github.com/agi-fans/oh-my-dsh/compare/v0.24.1...v0.25.0
[0.24.1]: https://github.com/agi-fans/oh-my-dsh/compare/v0.24.0...v0.24.1
[0.24.0]: https://github.com/agi-fans/oh-my-dsh/compare/v0.23.1...v0.24.0
[0.23.1]: https://github.com/agi-fans/oh-my-dsh/compare/v0.23.0...v0.23.1
[0.23.0]: https://github.com/agi-fans/oh-my-dsh/compare/v0.22.0...v0.23.0
[0.22.0]: https://github.com/agi-fans/oh-my-dsh/compare/v0.21.0...v0.22.0
[0.21.0]: https://github.com/agi-fans/oh-my-dsh/compare/v0.20.0...v0.21.0
[0.20.0]: https://github.com/agi-fans/oh-my-dsh/compare/v0.19.0...v0.20.0
[0.19.0]: https://github.com/agi-fans/oh-my-dsh/compare/v0.18.0...v0.19.0
[0.18.0]: https://github.com/agi-fans/oh-my-dsh/compare/v0.17.0...v0.18.0
[0.17.0]: https://github.com/agi-fans/oh-my-dsh/compare/v0.16.0...v0.17.0
[0.16.0]: https://github.com/agi-fans/oh-my-dsh/compare/v0.15.0...v0.16.0
[0.15.0]: https://github.com/agi-fans/oh-my-dsh/compare/v0.14.0...v0.15.0
[0.14.0]: https://github.com/agi-fans/oh-my-dsh/compare/v0.13.0...v0.14.0
[0.13.0]: https://github.com/agi-fans/oh-my-dsh/compare/v0.12.0...v0.13.0
[0.12.0]: https://github.com/agi-fans/oh-my-dsh/compare/v0.11.0...v0.12.0
[0.11.0]: https://github.com/agi-fans/oh-my-dsh/compare/v0.10.0...v0.11.0
[0.10.0]: https://github.com/agi-fans/oh-my-dsh/compare/v0.9.0...v0.10.0
[0.9.0]: https://github.com/agi-fans/oh-my-dsh/compare/v0.8.0...v0.9.0
[0.8.0]: https://github.com/agi-fans/oh-my-dsh/compare/v0.7.0...v0.8.0
[0.7.0]: https://github.com/agi-fans/oh-my-dsh/compare/v0.6.1...v0.7.0
[0.6.1]: https://github.com/agi-fans/oh-my-dsh/compare/v0.6.0...v0.6.1
[0.6.0]: https://github.com/agi-fans/oh-my-dsh/compare/v0.5.1...v0.6.0
[0.5.1]: https://github.com/agi-fans/oh-my-dsh/compare/v0.5.0...v0.5.1
[0.5.0]: https://github.com/agi-fans/oh-my-dsh/compare/v0.4.0...v0.5.0
[0.4.0]: https://github.com/agi-fans/oh-my-dsh/compare/v0.3.0...v0.4.0
[0.3.0]: https://github.com/agi-fans/oh-my-dsh/compare/v0.2.0...v0.3.0
[0.2.0]: https://github.com/agi-fans/oh-my-dsh/compare/v0.1.1...v0.2.0
[0.1.1]: https://github.com/agi-fans/oh-my-dsh/compare/v0.1.0...v0.1.1
[0.1.0]: https://github.com/agi-fans/oh-my-dsh/releases/tag/v0.1.0
[Keep a Changelog]: https://keepachangelog.com/en/1.1.0/
[Semantic Versioning]: https://semver.org/spec/v2.0.0.html
