---
description: Know when to pick Skills, MCP, LSP, or plugins, create a project Skill that hot-refreshes, and add MCP servers live in /mcp with OAuth, credentials, and all eight states.
---

# Extend projects with Skills and MCP

Two needs come up quickly in real projects: teaching the agent your team’s repeatable workflows (review checklists, release steps), and connecting it to external tools or data (docs, databases, issue trackers).

Before configuring anything, pick the lightest tool that solves the job—**most projects never need a custom plugin**.

## 1. Choose the right extension mechanism

| Mechanism | What it is | Setup effort | Best for |
|---|---|---|---|
| **Skill (`SKILL.md`)** | A reusable Markdown instruction playbook for the model and/or the user | **Lowest** (one Markdown file) | Code review checklists, commit conventions, debugging runbooks, output templates. |
| **MCP server** | A standard protocol exposing **external tools and resources** | **Low** (add a command or URL in `/mcp`) | Internal docs, databases, ticket trackers, custom HTTP APIs. |
| **Language server (LSP)** | Accurate **code navigation**: definitions, references, implementations, and hover | **Low** (install a server + `lsp.json`) | Large TypeScript, Go, Rust, or Python repos where plain grep is noisy. Diagnostics are not part of the built-in `lsp` tool. |
| **Plugin package** | Adds new slash commands, built-in tools, or model providers | **Medium** (install a package or author one) | Custom `/commands`, new provider protocols, or deep local integrations. |

This tutorial walks through the first two: **a project Skill** and **a live MCP server in `/mcp`**. For installing plugins see [Install plugins and built-in integrations](install-plugin.md); for LSP see [Language servers](../language-servers.md).

## 2. Create a project Skill

A Skill is a `SKILL.md` directory bundle or a flat `<name>.md` file placed directly under a scanned root. The project root is the nearest ancestor containing `.git` (or the current directory when there is none); lower rank wins same-name duplicates:

| Rank | Scope | Path |
|---|---|---|
| 100 | Project (DSH) | `<projectRoot>/.dsh/skills/` |
| 200 | Project (agents) | `<projectRoot>/.agents/skills/` |
| 300 | Custom | configured `customSkillDirs` (none by default) |
| 400 | User (DSH) | `$OMDSH_HOME/skills/` (fallback `$DSH_HOME/skills/`, `~/.dsh/skills/`) |
| 500 | User (agents) | `$DSH_AGENTS_HOME/skills/` (default `~/.agents/skills/`) |
| 600 | Bundled | configured `bundledSkillDir` or `$DSH_BUNDLED_SKILL_DIR` |

Only `<root>/<name>/SKILL.md` and `<root>/<name>.md` one level below a root are discovered; nested `**/SKILL.md` trees are ignored. A malformed skill or invalid invocation value is skipped with a warning.

### Write your first Skill

Create `.dsh/skills/code-review/SKILL.md` in your repository:

```markdown
---
name: code-review
description: Review changes for correctness, edge cases, and regression test coverage using team standards
whenToUse: When reviewing changes or preparing a pull request
metadata:
  owner: platform-team
disable-model-invocation: false
user-invocable: true
---

When reviewing changes, structure the response in this order:

1. List high-risk logic bugs, concurrency or boundary issues, and missing error handling with exact file paths and lines.
2. Check whether matching unit or regression tests exist; if not, suggest concrete test cases.
3. End with a summary of at most 3 lines without repeating unchanged code.
```

| Field | Required | Effect |
|---|---|---|
| `name` | Yes | Kebab-case identifier; exposed as `/<name>` when user-invocable. |
| `description` | Yes | Non-empty description shown in `/` completion and used by the model catalog to decide when to load the Skill. |
| `whenToUse` | No | Optional extra routing guidance stored in the Skill summary; the current model-facing catalog routes by name and a capped description and does not render it. |
| `metadata` | No | Optional YAML mapping preserved on Skill summaries and loaded definitions for provider/tooling metadata; no built-in routing effect. |
| `disable-model-invocation` | No | `true` removes the Skill from the model-facing catalog and `skill` loader so the model cannot load it automatically. Omitted or `false` allows model invocation. |
| `user-invocable` | No | `false` hides the Skill from human slash completion and `/<name>` invocation. Omitted or `true` allows user invocation. |

The invocation keys accept YAML booleans plus case-insensitive `true`/`false`, `yes`/`no`, `on`/`off`, and `1`/`0`. Omitting both permits both surfaces; setting `disable-model-invocation: true` with `user-invocable: false` hides the Skill from both. An invalid value drops the whole Skill with a warning.

### How to invoke it

You do **not** need to restart omdsh:

- **Explicit command:** Type `/` to see `/code-review` in completion, then run `/code-review Check the recent changes in src/auth`. User-invocable Skills accept images and file attachments. Built-in slash commands take precedence on name collisions; you can still reference the Skill in plain text (for example “Use the `code-review` skill”).
- **Automatic selection:** Unless `disable-model-invocation: true`, the model can load matching Skills automatically through the `skill` tool when your request matches the description.
- **Hot refresh:** Existing roots are watched at depth 1. Adding, renaming, or deleting a Skill, adding a flat `.md`, or editing a direct `SKILL.md` / its frontmatter invalidates the catalog so the next model step sees the change—no restart required. Every load re-reads the current file body; edits inside `references/`, `scripts/`, `assets/` and other bundle resources are not watched. The first-party `write` and `edit` tools invalidate watched roots immediately.

## 3. Add an MCP server live in `/mcp` (no restart required)

MCP (Model Context Protocol) connects the agent to external tools and resources. omdsh includes a live MCP manager so you can **add, probe, restart, authorize, disable, or remove servers directly inside `/mcp` without editing JSON or restarting**.

### Add a server interactively

Run `/mcp`, choose **`Add server…`**, and follow the prompts:

1. **Name:** 1–32 characters from `[A-Za-z0-9_-]`, unique among configured servers; tools register as `mcp__<server>__<tool>`.
2. **Transport:**
- **`stdio` (local command):** Enter the executable and arguments, e.g. `npx -y @modelcontextprotocol/server-memory`, plus optional `KEY=VALUE` environment variables.
- **`streamable-http` (remote HTTP endpoint):** Enter the URL, e.g. `https://mcp.example.com/mcp`, plus optional `Header=Value` headers.
3. **Secrets and credential references:**
- Avoid pasting raw secrets into config files. Use **`${credential:SECRET_NAME}`** in `command`, `args`, `env` values, `cwd`, `url`, or `headers` (for example `Authorization: Bearer ${credential:DOCS_MCP_TOKEN}`). The wizard stores only the reference in configuration.
- The named value lives in the managed credential store at **`$OMDSH_HOME/.credentials.yaml`** (fallback `$DSH_HOME`, then `~/.dsh`), under `refs:`. It is an **owner-only plaintext YAML** file, **not encrypted**: on POSIX it is created with mode `0600` (directory `0700`), omdsh refuses to load it if group or others can read it (`chmod 600` fixes that), and processes running as your OS user—including the agent’s tools—can read it. Store provider API keys through `/login` or `Settings → Models`; for other references you can edit `refs:` directly (the store reloads automatically). Stored values win over launch environment, project `.env`, and `$OMDSH_HOME/.env` fallbacks. A missing reference leaves the server in `waiting-credentials`.

### OAuth servers and Connectors

- **OAuth authorization:** Managed Streamable HTTP entries configured with an `oauth` object and a stable `oauth.credentialKey` (for example `mcp-client/<id>`, set through profile settings/patch) use browser OAuth; it cannot be combined with an `Authorization` header. Authorization and MCP requests require HTTPS except loopback, reject redirects (so `url` must be the final endpoint), and need the browser to reach the local callback on the machine running omdsh (forward the port if using SSH). In `/mcp`, select the server and use **`Authorize in browser`** when it is `waiting-authorization`, **`Re-authorize in browser`** for a new grant, **`Cancel authorization`** to withdraw an attempt, or **`Sign out`** to delete the local grant without revoking it remotely. Changing the resolved `url`, client id, or scope invalidates the saved grant’s binding. A probe may refresh and save an expired grant.
- **Connectors:** Official connector bundles are installed separately under `/plugins` → `Connectors` on demand; they may download a native CLI and ask you to approve build/install scripts. Their credentials may live in the vendor CLI or OS keychain outside the workspace and are shared with your terminal; connectors that expose an OAuth MCP server show its account state and connect/authorize/cancel/sign-out/retry actions in `/plugins`.

### Verify with Probe and all eight live states

Select your new server inside `/mcp`:

- **All eight states:**

| State | Meaning and next action |
|---|---|
| `connected` | Healthy and ready; displays exposed tool count. |
| `connecting` | Establishing the initial connection (may show the attempt number). |
| `waiting-credentials` | A referenced `${credential:...}` secret is missing; store it (hot reload retries) and choose `Restart` if needed. |
| `waiting-authorization` | OAuth grant missing, expired, rejected, insufficient scope, or no longer matching configuration; use `Authorize in browser` / `Re-authorize in browser`. |
| `reconnecting` | Recovering after a drop with backoff (default up to 10 attempts, 500 ms–30 s); `Restart` resets the budget. |
| `disabled` | Manually turned off; its tools stay out of model context. |
| `closed` | Connection closed; choose `Restart` when needed (a cleanup error is shown). |
| `failed` | Startup, connection, or cleanup error; inspect diagnostics, then `Probe` or `Restart`. A cleanup failure retains the row and blocks replacement/probes until omdsh restarts. |

- **`Probe`:** Tests connectivity and tool discovery without tearing down an active connection, reporting stages and duration.
- **`Restart` / `Enable` / `Disable` / `Remove`:** Restart replaces the instance and resets its reconnect budget; disabled servers keep their tools out of model context; `Remove` restores inherited configuration if this profile overrode one.
- **Reconnect behavior:** After a connection drop, the client reconnects automatically with exponential backoff (default 500 ms–30 s, up to 10 attempts) and refreshes the tool set; when the budget runs out, the server’s tools are withdrawn until you restart or reload.
- **Environment scrubbing:** A `stdio` child starts from the scrubbed ambient environment—names matching `KEY`, `PASSWORD`, `SECRET`, or `TOKEN` (case-insensitive) and ambient `DSH_*` names are dropped—then the configured `env` merges on top, so explicit overrides survive.
- **Tools and recent calls:** Connected tools appear under `/tools` and `/mcp` → `Available tools`. Open `Recent calls in this session` to review outcomes and error details for the last 10 calls—listed **without duration**; outcomes are historical and an error may come from the remote tool rather than the connection.

### When to use `.dsh/mcp.json` instead

| Approach | Best for | Restart needed? |
|---|---|---|
| **Live `/mcp` manager (recommended)** | Personal setup, testing new servers, remote servers with private credentials or OAuth | **No—applies immediately** |
| **Project `.dsh/mcp.json`** | Checking a shared server setup into Git for the whole team | Yes, after editing the file |

Place static config in `<projectRoot>/.dsh/mcp.json` (project) or `$OMDSH_HOME/mcp.json` (user; project overrides user on name match). It supports `stdio` (`command`, `args`, `env`, `cwd`) and Streamable HTTP (`url`, `headers`), plus `enabled: false`, `toolCallTimeoutMs`, `failOnStartupError`, and `reconnect`; it expands `${NAME}` / `${NAME:-fallback}` from the launch environment at boot and does not enable credential templates or OAuth. Changes require restarting omdsh.

```json
{
  "mcpServers": {
    "memory": {
      "command": "npx",
      "args": ["-y", "@modelcontextprotocol/server-memory"]
    }
  }
}
```

## Practical pitfalls

- **Too many connected tools slow turns down:** Every active MCP server adds its tool schemas to context (visible under `Tool schemas` in `/context`). Disable servers you are not using in `/mcp` and re-enable them when needed.
- **`stdio` server fails to start:** Run `!which npx` or test the command directly with `!command --help` from the input box to verify it is on `PATH`.
- **Credential safety:** The credential file is plaintext and readable by same-user processes; treat local filesystem access as secret access and never paste secrets into shared `mcp.json` or profile patches. See [Permissions and safety](../permissions.md).

## Next steps

- Ready to install plugins or configure Git Worktree integrations? Continue to [Install plugins and built-in integrations](install-plugin.md).
- For every `SKILL.md` field, discovery priority, all eight MCP states, OAuth details, and advanced options, see [Skills and MCP](../skills-and-mcp.md). For LSP configuration see [Language servers](../language-servers.md).
