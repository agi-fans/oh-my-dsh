---
description: How to choose among the four permission levels, approval cards, remembered rules, Auto review, shell limits, platform differences, and credential safety.
---

# Permissions and safety

Every omdsh session runs with an explicit **access level** (configured via `/permission`). It governs both filesystem and shell sandboxing and decides when out-of-bounds actions pause for your approval.

- Run `/permission` to change the **active session’s** access level.
- Open `/settings` → **`General` → `Default access`** to set the default for new sessions (or set `OMDSH_PERMISSION_MODE` in your environment).

## Choosing an access level

| Access level | Sandbox mode | Approval prompts | Best for |
|---|---|---|---|
| **`Read only`** | `read-only` | Asks when escalating | Exploring unfamiliar repos, audits, and analysis where no files should be modified. |
| **`Workspace write`** (default) | `workspace-write` | Asks when out of bounds | **Everyday coding.** Free reads/writes and tests inside the workspace; asks before touching paths outside it. |
| **`Full access`** | `danger-full-access` | Never asks | Disposable containers, trusted sandboxes, or fully unattended local runs. |
| **`Auto review`** (session only) | Full access sandbox + pre-execution model review | Asks when review denies an action | Fewer manual clicks while checking every tool call with an automated reviewer before it runs. |

### Key behaviors and common misconceptions

- **Unified sandbox for files and shell:** Under `Read only` and `Workspace write`, file tools and shell commands share the same boundary. Attempts to write outside the workspace (for example `~/.ssh`) are blocked consistently; the agent can request approval to retry the exact call once with a wider mode, and the footer badge always reflects the active level. The sandbox constrains **file effects only**: network access, process visibility, and credential access are outside its guarantee, and a denied call fails closed with `SANDBOX_UNAVAILABLE` if no backend can enforce the mode.
- **Adding workspace directories widens the workspace:** `/env dirs add <path>` adds a directory to the workspace environment; it becomes model-visible and writable on the next model turn under `Workspace write` (and stays writable only within the sandbox boundary). `/env dirs remove <path>` narrows it again; the main workspace directory cannot be removed. Ordinary working-directory changes do not by themselves widen the sandbox, and `Read only` still denies all writes.
- **About `Auto review`:** Provided by the bundled `@deepseek-ai/dsh-experimental-auto-review` extension (enabled by default; disable anytime in `/plugins` → `Bundles`). It is opt-in per session and never stored as `Default access`. Every native tool call and every started PTC inner tool call is reviewed once before its body; the outer `run_code` transport and direct Node side effects inside a PTC program are not reviewed. Each review adds an extra model request (no caching, retries, truncation, or separate output budget), so expect extra latency and token usage. An allowed call executes with Full access; a denied call asks you and executes only after you approve, while in-process delegated children pin the `never` policy so their denials are final. The reviewer can falsely allow or deny actions, and malformed output fails the call with `AUTO_REVIEW_FAILED` (or a final denial with `AUTO_REVIEW_DENIED`) without executing it.
- **Why does `/plan` still show `Workspace write`?** `/plan` is a workflow mode that instructs the agent to research and draft a plan first; actual execution permissions always belong to `/permission`.
- **Does changing directories widen access?** It moves the boundary, not unrelated paths: the workspace root comes from the session’s working directory, so entering or leaving a Git worktree moves the boundary with the session (a linked worktree’s Git directory can stay outside it and be denied until granted). Ordinary shell `cd` does not move the session root; `/env dirs add` explicitly grants additional directories, and `Read only` still denies all writes.

## How approval prompts work

When an action requires confirmation, a **warning-bordered approval card** opens at the bottom of the screen:

- It shows the exact command, target path, or diff summary first, followed by the reason.
- Approval cards take priority over non-urgent views (such as `/trajectory` or `/settings`) and restore your previous view once answered, so you never approve something blindly behind a stale overlay.
- When several subagents request approval concurrently, prompts appear one by one and clearly name the requesting subagent.
- Switching sessions cancels pending approvals from the previous session (including its subagents) so nothing is approved in the background.

## Remembering approval decisions

On tool-backed approval cards, choose **`Remember allow`** or **`Remember reject`** and pick a scope (**`This session`** or **`This workspace`**):

- **This session:** Persists across `/resume` for this session, without propagating to forked sessions or subagents.
- **This workspace:** Applies to sessions sharing the same original workspace boundary, including child sessions.
- Inspect or revoke saved rules anytime under `/permission` → **`Approval rules`** (revoking affects future calls only).

### Exact-match safety

To prevent over-broad auto-approvals, a remembered rule matches **only** when all six fields match exactly: tool name, full canonical JSON arguments (object key order and whitespace are normalized), working directory, original workspace, active access level, and approval reason.

- **Example:** Remembering `git status` will **still prompt** for `git status -s`—shell strings are matched literally without wildcard or prefix expansion.
- **Guardrails:** Remembered rules cannot override hard sandbox constraints or permanently widen access. Rules whose canonical arguments or reason exceed 64 KiB cannot be saved, up to 500 rules are stored under `$OMDSH_HOME/omdsh/approval-rules/` (each a `0600` file), and unreadable or corrupt rule storage fails closed by rejecting the request.

## Other permission-governed tools and platforms

- **Persistent terminals:** The interactive `shell` terminal backend starts its shell under the effective sandbox for the session’s whole life. Changing access mode is rejected while the owner still has open persistent terminal sessions or a spawn in progress—close them first. Persistent terminals are process-local and do not survive an omdsh restart.
- **Computer Use (CUA):** Off by default in omdsh and available only on macOS and Windows. CUA tool calls still pass through the ordinary session tool-approval/Auto review path, while its application consent is an additional check separate from the session tool-approval policy: each conversation must approve each application on first use (delegated subagents share their root conversation’s consent; a subagent cannot request a new application on its own), system mouse/keyboard input needs its own approval, and grants persist across restarts and disabling CUA. Enabling CUA does not grant OS Accessibility or Screen Recording permissions; macOS shows those controls in the plugin settings.
- **File recovery snapshots:** Off by default. Restoring files is refused under `Read only`; under the confined modes the captured directory must remain inside the current Access workspace boundary. Files changed after the turn are flagged as conflicts and left untouched.
- **Windows vs. POSIX sandboxing:** On POSIX, omdsh mounts `bash` under a platform runner (bubblewrap or Landlock on Linux, Seatbelt on macOS). On Windows, omdsh mounts `pwsh` under the ACL restricted-token runner; it restricts writes only (reads are unrestricted) and enforcement is reported as partial. Additional `/env dirs` roots are enforced by file tools on Windows, while Windows subprocesses ignore them. On both platforms, shell processes receive a credential-scrubbed ambient environment; sandbox modes never restrict network access.

## Shell limits

omdsh mounts a platform-appropriate shell (`bash` on macOS/Linux, `pwsh` on Windows) with a default 120-second timeout. `/settings` → **`Features` → `Tools` → `Shell`** exposes the default timeout and output limit; maximum timeout, shutdown grace, spill/output caps, and other advanced fields remain available under `/plugins` → `Configure plugins` or in `$OMDSH_HOME/profiles/omdsh/cordis.patch.yml`. Long-running background commands can be inspected or stopped in `/jobs`.

## Credentials security

- **Location:** The managed credential store is `$OMDSH_HOME/.credentials.yaml`, falling back to `$DSH_HOME/.credentials.yaml` and then `~/.dsh/.credentials.yaml` when `OMDSH_HOME` is unset.
- **Not encrypted:** It is a versioned **plaintext YAML** document with `refs:` (named secrets) and `records:` (per-plugin OAuth grants and API-key records). On POSIX, omdsh creates it owner-only and refuses to load a file readable by group or others; fix permissions with `chmod 600` on the resolved path. Windows has no POSIX mode check.
- **Same-user read access:** Only your OS user can normally read the file, but processes running as that user—including the agent’s own tool processes—can read it. File permissions are not a boundary against the agent; do not treat the store as isolation from the model.
- **Precedence and fallbacks:** A stored value wins over the launch environment, project `.env`, and harness-home `.env` (in that order); `/logout` or removing a `refs` entry reveals the lower layer. Never paste secrets into profile patches or shared `mcp.json`; use `${credential:NAME}` references where supported.
- **Diagnostics and failures:** `omdsh doctor` checks the document's syntax/version/entries and POSIX permissions without printing values. An invalid document blocks startup with `CREDENTIALS_DOCUMENT_INVALID`; see [Troubleshooting](troubleshooting.md).
- **Other credentials:** Connector CLIs and OAuth accounts may keep their own credentials in a vendor CLI or OS keychain outside the workspace, shared with your terminal; those are not stored in `.credentials.yaml`.

## Related

- [Commands](commands.md) — `/permission`, `/plan`, and `/env`
- [Tools and presets](tools.md) — what each preset exposes inside these boundaries
- [Command line](cli.md) — `OMDSH_PERMISSION_MODE`
