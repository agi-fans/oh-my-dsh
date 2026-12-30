---
description: Configure local language servers (LSP) for definitions, references, implementations, and hover, including lsp.json fields, server names, environment filtering, error codes, and cleanup limits.
---

# Language servers (LSP)

Configuring a local language server exposes a read-only **`lsp`** tool to the agent with four precise operations: `goToDefinition`, `findReferences`, `goToImplementation`, and `hover`.

Nothing is mounted until at least one enabled server is configured, so projects without language servers never see a broken `lsp` tool.

## 1. Prerequisites

Install the language server(s) you need and make sure their executables are on `PATH` (omdsh does not bundle or download servers automatically):

| Language | Common server | Command |
|---|---|---|
| TypeScript / JavaScript | `typescript-language-server` | `typescript-language-server --stdio` |
| Python | `pyright` | `pyright-langserver --stdio` |
| Go | `gopls` | `gopls` |
| Rust | `rust-analyzer` | `rust-analyzer` |
| C / C++ | `clangd` | `clangd` |

## 2. Configure `lsp.json`

`lsp.json` lives beside `mcp.json`:

- **User-wide:** `$OMDSH_HOME/lsp.json` (fallback `$DSH_HOME/lsp.json`, `~/.dsh/lsp.json`)
- **Project-scoped (overrides user entries of the same name):** `<projectRoot>/.dsh/lsp.json` (nearest `.git` ancestor, else the current directory)

```json
{
  "servers": {
    "typescript": {
      "command": "typescript-language-server",
      "args": ["--stdio"],
      "extensionToLanguage": {
        ".ts": "typescript",
        ".tsx": "typescriptreact"
      }
    },
    "python": {
      "command": "pyright-langserver",
      "args": ["--stdio"],
      "extensionToLanguage": { ".py": "python" }
    }
  }
}
```

### Fields

| Field | Required | Meaning |
|---|---|---|
| server key | Yes | Stable provider id matching `[A-Za-z0-9_-]{1,32}`; invalid names fail config loading. |
| `command` | Yes | Executable name on `PATH` or an absolute path; empty values fail config loading. |
| `extensionToLanguage` | Yes | Lowercase dot-prefixed extensions (`.ts`) mapped to non-empty LSP language IDs (at least one). |
| `args` | No | Array of command-line arguments passed to the executable. |
| `env` | No | Extra environment variables merged **after** the ambient credential scrub. The ambient environment omits names containing `KEY`, `PASSWORD`, `SECRET`, or `TOKEN`, and all `DSH_*` names; explicitly configured `env` entries are forwarded deliberately. |
| `initializationOptions` | No | Static options sent on LSP `initialize`. |
| `configuration` | No | Static answer to every `workspace/configuration` item. |
| `enabled` | No | Set `false` to keep the entry in the file without mounting it. A project entry with `enabled: false` overrides and disables a same-named user entry. |

`${NAME}` and `${NAME:-fallback}` expand from omdsh’s launch environment across the server entry so machine-specific paths stay out of shared files:

```json
{
  "servers": {
    "typescript": {
      "command": "${LSP_BIN:-typescript-language-server}",
      "args": ["--stdio"],
      "extensionToLanguage": { ".ts": "typescript" }
    }
  }
}
```

## 3. Verify your setup

Restart omdsh after editing `lsp.json` (the file is read at startup), then check two things:

1. Run `omdsh --dump-config` and confirm `lsp`, `lsp-stdio`, and `tool-lsp` appear.
2. Inside omdsh, run `/tools` and search for `lsp`.

## 4. Behavior, limits, and error codes

- **When it shines:** Common symbol names, overloaded methods, and refactors needing exact call sites (`findReferences` always includes the declaration). Plain navigation still uses `grep` and `read`. Cursor positions are one-based line/character (UTF-16) for the model tool.
- **On-demand & fresh:** One pooled server per canonical workspace starts on the first query. Each workspace serializes open/query/close; different workspaces can run in parallel. Every query reads the current file from disk through `didOpen` → request → `didClose`, so buffers never go stale. A failed process during a read-only query is retried once on a fresh process after cleanup.
- **Read-only protocol boundary:** The client speaks only the four navigation operations; it does **not** expose rename, formatting, code actions, diagnostics, symbol lists, call hierarchy, or a generic JSON-RPC escape hatch. It answers `workspace/configuration` from static config, accepts lifecycle bookkeeping requests, and **rejects `workspace/applyEdit`; it never applies edits or runs server-offered commands**. Servers without the requested operation or transient open/close synchronization fail with `LSP_UNSUPPORTED_OPERATION`; non-UTF-16 position encodings fail with `LSP_UNSUPPORTED_ENCODING`.
- **Security note:** Configured servers run with the same filesystem and process permissions as omdsh and are not sandboxed. The host reads source files through the mounted filesystem and rejects missing, non-directory/non-regular, non-UTF-8, oversized (default 4 MiB), or canonically out-of-workspace targets before starting a process, but result locations may point outside the workspace and an external path can never become a query source. Configure only trusted executables. Network access and process confinement are not provided.
- **Restart and cleanup boundary:** Changing the session’s working directory affects subsequent queries but does not move an already running server’s root. On cancellation or config/service disposal, omdsh attempts graceful LSP `shutdown`/`exit` within a bounded timeout and then escalates termination, waiting for the process tree; a cancellation the server ignores past the kill grace terminates only that instance. **A hard-killed omdsh process leaves language servers running until they exit on their own**—graceful cleanup happens only through service disposal or a successful shutdown.

### Error codes

| Code | Meaning and next action |
|---|---|
| `LSP_UNAVAILABLE` | No provider handles the file’s final extension; add the extension to `extensionToLanguage` and restart omdsh. |
| `LSP_WORKSPACE_REQUIRED` | The tool was called without an Agent session/workspace; call it from a session with a working directory. |
| `LSP_INVALID_PROVIDER`, `LSP_CONFLICT` | Invalid or conflicting provider registration (for example two servers claiming the same extension); fix `lsp.json` and restart. |
| `LSP_DISPOSED` | The provider/instance was disposed while the query was in flight; retry after the service is active. |
| `LSP_UNSUPPORTED_OPERATION` | The server lacks the requested operation or the transient open/close text synchronization this host requires; use a compatible server or operation. |
| `LSP_UNSUPPORTED_ENCODING` | The server negotiated a position encoding other than UTF-16; use a UTF-16-capable server. |
| `LSP_MALFORMED_RESPONSE` | The server returned an invalid location/hover payload; check server compatibility and logs. |
| `LSP_SERVER_ERROR` | The server answered with a JSON-RPC error response; inspect the server’s own diagnostics. |
| `LSP_SPAWN_FAILED`, `LSP_SERVER_EXITED` | The process could not start or exited/failed its stream; verify the executable and run it manually. |
| `LSP_PROTOCOL_ERROR`, `LSP_MESSAGE_TOO_LARGE` | The server broke LSP framing or exceeded the message byte cap; check the server or raise limits only for trusted servers. |
| `LSP_FILE_OUTSIDE_WORKSPACE` | The query source resolves outside the canonical workspace; query files inside the workspace. |
| `FsError` (for example `FS_TOO_LARGE`) | Source/workspace resolution failed (missing, non-regular, non-UTF-8, or oversized); fix the target or raise the configured cap. |

### Quick fixes

- **Startup fails immediately:** omdsh validates `lsp.json` and resolves every enabled executable when loading the file, so a malformed definition or unusable command fails loudly instead of silently omitting the server. Check `which <command>` on `PATH`, or temporarily set `"enabled": false`.
- **Model sees `LSP_UNAVAILABLE`:** The queried file’s extension is missing from `extensionToLanguage` (for example `.mts` or `.jsx`). Add the mapping and restart omdsh.
- **Config changes do not apply:** `lsp.json` is read at boot; restart omdsh after editing it.
