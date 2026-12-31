---
description: Complete reference for Skills (SKILL.md roots, priority, frontmatter fields, hot refresh) and MCP servers (live /mcp management, credentials, OAuth, all 8 states, Connectors, resources, and static mcp.json).
---

# Skills and MCP

Capture repeatable team workflows as **Skills**, and connect external tools or data sources via **MCP (Model Context Protocol)**—neither requires writing a plugin. For a hands-on walkthrough see [Extend projects with Skills and MCP](tutorials/skills-and-mcp.md).

## 1. Skills (`SKILL.md`)

### Discovery locations

omdsh discovers a directory bundle `<skill-name>/SKILL.md` or a flat file `<skill-name>.md` one level below each scanned root. The project root is the nearest ancestor containing `.git`, or the current directory when there is none. Lower rank wins same-name duplicates:

| Rank | Scope | Path | Purpose |
|---|---|---|---|
| 100 | **Project (DSH)** | `<projectRoot>/.dsh/skills/` | Checked into Git and shared across the team |
| 200 | **Project (agents)** | `<projectRoot>/.agents/skills/` | Shared agent-format skills |
| 300 | **Custom** | configured `customSkillDirs` (none by default) | Additional local skill roots |
| 400 | **User (DSH)** | `$OMDSH_HOME/skills/` (fallback `$DSH_HOME/skills/`, `~/.dsh/skills/`; skips its `.system` child) | Personal workflows available in every repo |
| 500 | **User (agents)** | `$DSH_AGENTS_HOME/skills/` (default `~/.agents/skills/`) | Shared personal agent-format skills |
| 600 | **Bundled** | configured `bundledSkillDir` or `$DSH_BUNDLED_SKILL_DIR` | Skills shipped with an installation or plugin |

Nested `**/SKILL.md` trees are not discovered. A malformed skill, invalid name, or invalid invocation boolean is skipped with a warning.

### Format and frontmatter fields

```markdown
---
name: release-check
description: Verify changelog entries, version alignment, and build checks before cutting a release
whenToUse: Before tagging or publishing a release
metadata:
  owner: release-team
disable-model-invocation: false
user-invocable: true
---

When running a release check, verify each item in order:

1. Confirm the root manifest and workspace package versions match.
2. Confirm CHANGELOG.md Unreleased covers every user-visible change.
3. Run typecheck, test, and build and report any failures.
```

| Field | Required | Effect |
|---|---|---|
| `name` | Yes | Kebab-case identifier; exposed as `/<name>` when user-invocable. |
| `description` | Yes | Non-empty description shown in `/` completion and used by the model catalog to decide when to load the Skill. |
| `whenToUse` | No | Optional extra routing guidance stored in the Skill summary. The current model-facing catalog routes by name and a capped description and does not render it. |
| `metadata` | No | Optional YAML mapping preserved on Skill summaries and loaded definitions for provider/tooling metadata; it has no built-in routing effect. |
| `disable-model-invocation` | No | `true` removes the Skill from the model-facing catalog and `skill` loader so the model cannot load it automatically. Omitted or `false` allows model invocation. |
| `user-invocable` | No | `false` hides the Skill from human slash completion and `/<name>` invocation. Omitted or `true` allows user invocation. |

The two invocation keys accept YAML booleans plus case-insensitive `true`/`false`, `yes`/`no`, `on`/`off`, and `1`/`0`. Omitting both permits both surfaces; setting `disable-model-invocation: true` with `user-invocable: false` hides the Skill from both. An invalid value drops the whole Skill with a warning rather than silently permitting a surface.

### Invocation, precedence, and hot refresh

- Type `/<name>` in a prompt to invoke a user-invocable Skill (supports images and file attachments). Built-in slash commands take precedence on name collisions; you can still reference the Skill in plain text (for example “Use the `release-check` skill”) or through the model's `skill` tool when it is model-invocable.
- Unless `disable-model-invocation: true`, the model can load matching Skills automatically through the `skill` tool; the catalog exposes only model-invocable entries.
- **Priority:** within one layer, lower rank wins (project DSH > project agents > custom > user DSH > user agents > bundled); a nearer preset/scope layer shadows global entries of the same name.
- **Watcher (no restart needed):** existing roots are watched at depth 1. Adding, renaming, or deleting a Skill, adding a flat `.md`, or editing a direct `SKILL.md`/frontmatter invalidates the catalog so the next model step sees the change; edits below `references/`, `scripts/`, `assets/`, and other bundle resources are not watched. First-party `write`/`edit` tools invalidate watched roots immediately, and every Skill load re-reads the current file body.

---

## 2. MCP servers

omdsh supports both **live management in `/mcp`** and **static `mcp.json` files**:

| Aspect | Live `/mcp` manager (recommended) | Static `mcp.json` file |
|---|---|---|
| **Restart required** | **No**—add, toggle, restart, and remove apply live | Yes, after editing the file |
| **Secrets** | Managed entries expand `${credential:NAME}` references at runtime and redact resolved values from diagnostics; OAuth grants are stored in the credential store | Use `${NAME}` / `${NAME:-fallback}` environment expansion at boot or environment variables; avoid committing raw tokens. Template credentials and OAuth are not enabled for static rows |
| **Operations** | Non-disruptive **`Probe`**, **`Restart`**, **`Disable`**, and OAuth browser authorization controls | Read-only registration status and diagnostics |
| **Best for** | Personal servers, remote HTTP endpoints, private tokens, OAuth | Team-standard servers committed into Git without secrets |

### Managing servers live in `/mcp`

Run `/mcp` (or open `/settings` → **`Features` → `Integrations` → `MCP servers`**):

- **Add server (`Add server…`):**
- Server names must match `[A-Za-z0-9_-]{1,32}` and be unique; tools register as `mcp__<name>__<tool>`.
- `stdio`: local executable, space-separated or JSON-array args, and optional environment variables.
- `streamable-http`: remote HTTP endpoint URL and optional headers.
- **Safe secrets with `${credential:NAME}`:** Managed entries expand templates in `command`, `args`, `env` values, `cwd`, `url`, and `headers` values at runtime, keeping only the reference in configuration. The `/mcp` wizard saves the reference, not the secret; store the named value in the credential store (`refs:` in `$OMDSH_HOME/.credentials.yaml`, owner-only plaintext YAML, or `/login` for model-provider keys). Stored values win over launch and `.env` fallbacks, and the store hot-reloads. A missing reference leaves the server in `waiting-credentials`.
- **Live controls:** Select any managed server to **`Probe`** (checks connectivity and tools without restarting), **`Restart`** (fresh retry budget), **`Enable/Disable`**, **`Remove`** or restore inherited configuration. A managed server may also be defined through profile settings/patch to use advanced fields such as `oauth`, `startupTimeoutMs`, `toolLoading: on-demand`, or a custom `reconnect` policy.

### OAuth authorization

OAuth applies to managed Streamable HTTP entries configured with an `oauth` object and a stable `oauth.credentialKey` (for example `mcp-client/<id>`); it cannot be combined with an `Authorization` header. Authorization and MCP requests require HTTPS except loopback, reject redirects (so `url` must be the final endpoint), and the browser must reach the local callback on the machine running omdsh (forward the port if you use SSH). In `/mcp`, select the server and use **`Authorize in browser`** when it is `waiting-authorization`, **`Re-authorize in browser`** for a new grant, **`Cancel authorization`** to withdraw an in-progress attempt, or **`Sign out`** to delete the local grant without revoking it remotely. Authorization updates and grants replace the live connection; changing the resolved `url`, client id, or scope invalidates the saved grant's binding and requires re-authorization. Probes may refresh and save an expired grant. `waiting-authorization` includes reasons such as missing, expired, binding mismatch, rejected token, or insufficient scope.

### Static `mcp.json` (for Git-shared setups)

Place in `<projectRoot>/.dsh/mcp.json` (project) or `$OMDSH_HOME/mcp.json` (user; project overrides user on name match). The adapter supports stdio (`command`, `args`, `env`, `cwd`) and Streamable HTTP (`url`, `headers`), plus `enabled: false`, `toolCallTimeoutMs`, `failOnStartupError`, and `reconnect`; it expands `${NAME}` / `${NAME:-fallback}` from the launch environment at boot and does not enable credential templates or OAuth. Changes require restarting omdsh.

```json
{
  "mcpServers": {
    "memory": {
      "command": "npx",
      "args": ["-y", "@modelcontextprotocol/server-memory"]
    },
    "docs": {
      "url": "https://mcp.example.com/mcp",
      "headers": { "Authorization": "Bearer ${DOCS_MCP_TOKEN}" }
    }
  }
}
```

### All eight connection states

| State | Meaning and next action |
|---|---|
| `connected` | Healthy and ready; displays exposed tool count |
| `connecting` | Establishing initial connection (may show attempt number) |
| `waiting-credentials` | A referenced `${credential:...}` secret is missing; store it (hot reload retries) and choose **`Restart`** if needed |
| `waiting-authorization` | OAuth grant is missing, expired, rejected, has insufficient scope, or no longer matches configuration; use **`Authorize in browser`** or **`Re-authorize in browser`** in `/mcp`, or cancel an active attempt |
| `reconnecting` | Recovering after a connection drop with backoff (default up to 10 attempts, 500 ms–30 s); **`Restart`** resets the budget |
| `disabled` | Manually turned off; its tools stay out of model context |
| `closed` | Connection closed; choose **`Restart`** when needed (any cleanup error is shown) |
| `failed` | Startup, connection, or cleanup error; inspect diagnostics, then **`Probe`** or **`Restart`**. A cleanup failure retains the row and blocks replacement/probes until omdsh restarts |

### Tools, resources, Connectors, and recent calls

- Connected servers expose tools as `mcp__<server>__<tool>` in `/tools` and `/mcp` → **`Available tools`**. The shared `mcp-resources` service adds three tools—`list_mcp_resources`, `list_mcp_resource_templates`, and `read_mcp_resource`—whenever the caller’s scope has a configured MCP server; each call takes an explicit server name. Text resources enter conversation history; binary payloads remain available to programmatic callers (such as `PTC` `run_code`) and render as descriptions to the model. Resource subscriptions and MCP prompt templates are unsupported; server instructions join the logged system prompt as literal text.
- **Connectors** are installed separately under `/plugins` → `Connectors`: official connector bundles are installed on demand, may download a native CLI, and may ask you to approve build/install scripts. Their credentials may live in the vendor CLI or OS keychain outside the workspace and are shared with your terminal; sandboxed token refreshes may require approval. Connectors that expose an OAuth MCP server show its account state and actions (connect/authorize again/cancel/sign out/retry) in `/plugins`.
- Open `/mcp` → **`Recent calls in this session`** to review outcomes and error details for the last 10 calls. Calls are listed without duration; recorded outcomes are historical and do not prove the connection is currently healthy (an error may come from the remote tool itself rather than the connection).

### Credential storage and security boundary

`${credential:NAME}` references, provider keys, and OAuth grants resolve from the managed credential store at `$OMDSH_HOME/.credentials.yaml` (falling back to `$DSH_HOME`, then `~/.dsh`). It is a versioned **plaintext YAML** file—`refs:` holds named secret values and `records:` holds per-plugin grants—not encrypted. On POSIX it must be owner-readable only (`0600`); omdsh refuses a file readable by other users and reports the path to fix. Processes running as your OS user, including the agent’s tool processes, can read it, so file permissions are not isolation from the agent. Do not paste raw secrets into `mcp.json` or profile patches; keep them in the credential store or environment fallbacks.

## Related

- [Extend projects with Skills and MCP (tutorial)](tutorials/skills-and-mcp.md) — comparison table and step-by-step walkthrough
- [Status and diagnostics](observability.md) — checking how tool schemas affect context budget
- [Language servers](language-servers.md) — configuring read-only `lsp` code navigation
- [Permissions and safety](permissions.md) — access levels, approvals, and credential security
