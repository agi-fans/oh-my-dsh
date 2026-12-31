---
description: Browse and install third-party plugins in /plugins, manage script approvals, updates, rollbacks, restarts, connectors, and built-in Git Worktrees, Auto review, and multiplexer integrations.
---

# Install plugins and built-in integrations

Beyond Skills and MCP, omdsh supports installable plugin packages (npm packages) that add slash commands, tools, model providers, integrations, or other Cordis plugins. You can discover, inspect, install, update, enable, disable, and remove them inside `/plugins`—changes apply across sessions sharing your profile—or manage packages from the command line with `omdsh plugin`.

## 1. Tour the `/plugins` hub

Run `/plugins` inside omdsh to open the plugin manager. It refuses changes while the current turn is running. The hub has six entries:

| Entry | What it does |
|---|---|
| `Configure plugins` | Open grouped settings for Shell, subagents, web providers, MCP, installed plugin Config forms, and advanced fields |
| `Let the agent create a plugin` | Launch the built-in Creator preset (same as `/agent creator`) without changing your default preset; disabled when Creator is unavailable or broken |
| `Plugin entries` | Inspect individual plugin rows (module, id, enabled/load state, diagnostics), copy details, open active settings, and toggle writable rows; terminal-required, plugin-management, and `@agi-fans/*` rows are read-only |
| `Bundles` | Manage installed external bundles and bundled integrations: `Details`, `Components` with per-component Enable/Disable and `Open settings`, bundle `Settings`, `Update`, enable/disable, reinstall a missing package, uninstall a profile package, or remove a profile selection |
| `Connectors` | Install official third-party connectors at the running DSH version and manage their bundle state, accounts, authorization links, and actions |
| `Install bundle` | Install by npm package name, package with version, Git URL, tarball URL, or absolute local path |

> Changes in `/plugins` affect every session using the same profile under `$OMDSH_HOME` (fallback `DSH_HOME`, then `~/.dsh`). omdsh mounts HMR, so routine toggles and successful package operations report `application: applied` and apply live; when a change cannot apply immediately it reports `restart-required` with a reason. CLI package operations run outside a running process, so restart `omdsh` after them.

## 2. Built-in integrations shipped with omdsh

The default profile starts with the product bundle `@agi-fans/oh-my-dsh`, the Auto review bundle `@deepseek-ai/dsh-experimental-auto-review`, and the Worktrees bundle `@deepseek-ai/dsh-experimental-tool-worktree`. Bundled packages ship and update with omdsh and cannot be uninstalled individually; disabling a bundle persists across upgrades.

### Git Worktrees and Auto review (enabled by default)

- **Git Worktrees** (bundle package `@deepseek-ai/dsh-experimental-tool-worktree`): the bundle inserts the `worktree` plugin row using `@deepseek-ai/dsh-experimental-worktree` and the `tool-worktree` row using `@deepseek-ai/dsh-experimental-tool-worktree`. It adds `enter_worktree`/`exit_worktree` tools and the worktree service behind `/worktree`, isolating experiments in a separate Git worktree without touching your active branch. Configure retention on archive under `/settings` → **`Features` → `Tools` → `Keep worktrees on archive`** (default `retainOnArchive: true`, seeded into the profile patch), or disable the bundle under `/plugins` → `Bundles`.
- **Auto review** (`@deepseek-ai/dsh-experimental-auto-review`): registers the session-level `Auto review` permission mode in `/permission` for an auxiliary-model review before sensitive tool calls. It is opt-in per session and never a default access level. Disable it under `/plugins` → `Bundles`.

### Terminal pane context (enabled by default inside tmux, Herdr, and Zellij)

**Terminal pane context** is built into the product bundle, not a separate bundle: the product row `tmux-context` (`@agi-fans/dsh-tui/multiplexer-settings`) has no separate entry in `Bundles`. Inside a real supported tmux, Herdr, or Zellij pane it tracks session, tab, and pane layout and injects location context on the first step of a turn when the location changed; outside these multiplexers it has zero overhead. Toggle it inline under `/settings` → **`Features` → `Tools` → `Terminal pane context`**; the minimum refresh interval (`refreshIntervalMs`, default `0`) stays under `/plugins` → `Configure plugins` (`tmux-context`) or YAML.

## 3. Install, update, and remove third-party plugins

### Option A: Inside omdsh with `/plugins` (recommended)

1. **Install by specifier:** Open `/plugins` → **`Install bundle`** and enter any of:
- npm package or version: `@scope/my-plugin` or `@scope/my-plugin@1.2.0`
- Git URL: `github:owner/repo`
- Local directory or tarball: `/abs/path/to/my-plugin` or `/abs/path/to/my-plugin.tgz`

`/plugins` inspects the spec first and reports its name, version, description, or a refusal (`invalid-spec`, `already-installed`, `not-found`, `not-a-package`, `not-a-bundle`, `network`, `unknown`). Confirming warns that installed host code runs with your user permissions and affects every session in the profile. The install shows progress and a log path; `Esc` or `Ctrl+C` cancels while installing and restores `package.json` and `pnpm-lock.yaml` (`cancelled`), but cannot cancel once the finished package enters the applying phase. Failed or cancelled package runs restore the manifest and lockfile; downloaded files may remain in `node_modules` or the pnpm store. If pnpm blocks dependency scripts, `/plugins` shows **Dependency scripts** and **Allow these scripts and retry?**; approval persists by package name in `$OMDSH_HOME/profiles/omdsh/pnpm-workspace.yaml` under `allowBuilds`, and scripts run with your user permissions. Read the result: `application: applied` is live; `restart-required` carries a `restartReason`; `overridden` means a higher-priority layer shadows the change; failures include diagnostics and the full log path. Press `Alt+D` on the result for details.
2. **Read docs, manage components, update, or uninstall:** Open `/plugins` → **`Bundles`**, select a package, then use `Details` (bundle `meta.detail` document or README), `Components` (list contributed rows with localized names, descriptions, ids, state, diagnostics, per-row Enable/Disable, and `Open settings`), `Settings` (the bundle's raw plugin settings), `Update`, `Enable`/`Disable`, `Reinstall` when files are missing, `Uninstall` (unload and remove the profile package), or `Remove from profile` (deselect without uninstalling). **Disable** keeps the dependency and only deselects the layer; **Enable** appends the bundle at the end of the order, which can change configuration precedence. Updates are offered for registry-saved bundles (choose a newer published version from the picker; incompatible or non-bundle versions are disabled) and for Git bundles saved as a full-commit spec (enter target Git URL and package version). With HMR, an update removes the old version, installs the target, and on failure or cancellation restores the old version and reports the restore outcome/log; without HMR it installs over the running version and reports `restart-required`. Local-path and tarball installs are not auto-updatable; reinstall them. Raw plugin configuration for any active plugin lives under `/plugins` → **`Configure plugins`**, while curated product capabilities live under `/settings` → **`Features`**.

### Option B: From the command line with `omdsh plugin`

For scripts or pre-launch setup (requires `pnpm` on `PATH`):

```sh
omdsh plugin add @scope/my-plugin     # npm spec, pkg@version, Git URL, or ./local-path
omdsh plugin list                     # list installed bundles
omdsh plugin update @scope/my-plugin  # update through pnpm in the profile
omdsh plugin remove @scope/my-plugin  # uninstall the bundle
```

`omdsh plugin` forwards other arguments to `pnpm` in `$OMDSH_HOME/profiles/omdsh/`. Relative filesystem specs resolve against the invoking directory; a missing `./path` walks parents for the same relative path, while `..` stays cwd-relative. Read-only commands do not initialize a profile; mutating commands initialize it, acquire the profile manifest writer lock (waiting up to 120 seconds by default), reject DSH version conflicts and core packages nested in `dependencies`, roll back incompatible installs or upgrades, warn when a package declares no `dsh.bundle` (installed as a plain library, activated automatically if a later update adds the field), and reconcile `dsh.profile.bundles` while keeping the product bundle first and preserving disabled bundles. Removing a bundle is allowed even if another dependency is incompatible. Restart `omdsh` after CLI package operations.

## 4. Connectors and accounts

`Connectors` manages official third-party connectors on demand. The shipped catalog includes Feishu, WeCom, DingTalk, Tencent Meeting, Notion, Tencent Docs, and Linear. Installing an entry uses the running DSH version (`<package>@<running DSH version>`) and checks its platform declaration; installation may download a vendor native CLI and require build-script approval. The connector page then offers enable/disable, `Details`, uninstall/remove from profile, status and error diagnostics, and an account section with the connector-provided status, detail, notes, failures, and action buttons. When an operation provides an authorization URL, the page best-effort opens the browser (HTTP/HTTPS only), shows the URL, and offers **Open authorization page** and **Copy authorization link**; account buttons start sign-in or cancel a pending operation (with confirmation when required), and **Refresh** re-reads status and account state. Credentials are stored by the vendor CLI or OS keychain outside the workspace and shared with your terminal; sandboxed token refreshes may request approval. Uninstalling removes the connector package for every session in the profile while keeping native login and user settings.

DeepSeek account sign-in is managed separately under `/settings` → **`Models` → `DeepSeek account`** or `/login`. Its browser flow uses the host's loopback-only OAuth callback listener (`127.0.0.1`, OS-assigned port, only the exact `/oauth/callback` route while an attempt runs), supporting local or SSH-forwarded loopback rather than a public server.

## 5. Compatibility, restart reasons, and diagnostics

- **Compatibility:** `engines.dsh` alone decides when present; otherwise every `@deepseek-ai/dsh` and `@deepseek-ai/dsh-*` peer range must accept the running DSH version. Prereleases participate; empty, invalid, or `workspace:` ranges in `engines.dsh` are incompatible. Refusals report `incompatible-version` with package name/version, runtime version, and unmet `requirements`. The CLI also rejects nested core packages in `dependencies` and a mismatched non-optional `@agi-fans/dsh-tui` peer. Exact-version risk exemptions live in the profile's `compatibility.json` and are managed only through Creator's `plugin_manager` tool after explicit risk acceptance; `omdsh doctor` never grants exemptions.
- **Restart reasons:** `no-hmr` (profile applies changes only at startup), `package-moved` (a package now resolves to another directory or replaces an installation-provided package), `host-module` (change reaches modules DSH itself loaded), `unmanaged-plugin` (plugin runs outside the Loader tree), or `module-comparison` (loaded modules could not be compared with disk). Existing sessions keep their mounted Agent preset revision.
- **Script approvals:** pending keys appear in `pendingBuilds`; approve them through **Dependency scripts** in `/plugins` or add the exact key under `allowBuilds` in `$OMDSH_HOME/profiles/omdsh/pnpm-workspace.yaml`. The plugin manager records reported names itself; only currently undecided keys can be approved, existing denials/wildcards are not overridable, YAML anchors/aliases are rejected, and approval persists by key (pinning a Git package to its commit). An approved key remains after the plugin moves to another commit.
- **Profile locking:** `/plugins` and `omdsh plugin` share the profile manifest writer lock, so concurrent package changes serialize; lock acquisition waits up to 120 seconds by default and times out with `FILE_LOCK_TIMEOUT` naming the lock path. The plugin manager records each running package operation in `.plugin-manager/run.json` and terminates a service run silent for 10 minutes by default.
- **Logs and doctor:** full installation logs are under `$OMDSH_HOME/profiles/omdsh/.plugin-manager/logs` and the result shows the exact path; `Alt+D` on a `/plugins` result shows the complete change details. `omdsh doctor [--json]` is read-only: it validates the launch environment, Node, workspace, shell lookup, profile manifest, `compatibility.json`, each selected bundle's resolution/compatibility/patch parsing, profile/home patch syntax, `mcp.json`/`lsp.json`, composed rows, runtime package resolution and entry files with DSH compatibility, credentials document permissions/format, and terminal capabilities—without starting plugins, servers, or model requests. `omdsh --dump-config` prints the composed tree for manual inspection.

## Common questions

- **Why can't built-in integrations be uninstalled?** The Git Worktrees bundle (`@deepseek-ai/dsh-experimental-tool-worktree`) and Auto review (`@deepseek-ai/dsh-experimental-auto-review`) ship and update alongside omdsh; disable them in `/plugins` → `Bundles`. **Terminal pane context** is built into the product bundle and is not a bundle at all; turn it off under `/settings` → `Features` → `Tools`.
- **Installed a plugin but its command didn't appear?** Check the result and `/plugins` → `Plugin entries` for `failed`, `restart-required`, and its `restartReason`; if you installed through the CLI, restart `omdsh`. Verify compatibility and local configuration with `omdsh doctor` or `omdsh --dump-config`, and inspect the installation log path when a package failed. Existing sessions keep their mounted Agent preset revision.
- **Why were dependency scripts blocked?** Review `pendingBuilds`, approve them through **Dependency scripts** or add the exact keys to `allowBuilds` in `$OMDSH_HOME/profiles/omdsh/pnpm-workspace.yaml`, then retry the install.

## Next steps

- Full compatibility contract and plugin behavior: [Plugins and integrations](../plugins.md).
- Want to build your own command, tool, or integration plugin? Continue to [Write and publish a plugin](write-a-plugin.md).
- Diagnostics and failure recovery: [Troubleshooting](../troubleshooting.md).
