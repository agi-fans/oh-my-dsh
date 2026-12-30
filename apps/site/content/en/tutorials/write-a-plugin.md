---
description: "For developers: build a plugin package with slash commands, live Config settings, and tests using /agent creator or from scratch, install it safely, and publish."
---

# Write and publish a plugin

When a task goes beyond what `SKILL.md` or an MCP server can do—such as adding an interactive slash command, registering a new tool, or integrating a custom runtime service—author an omdsh plugin package: an npm package declaring `dsh.bundle.patch` on DeepSeek Harness's Cordis plugin architecture.

Make sure `pnpm` is available on `PATH` before starting.

## Shortcut: Use built-in `/agent creator`

omdsh ships a dedicated **Creator** preset equipped with the bundled authoring skills (`dsh-doc` and `dsh-upgrade-plugin`), read-only runtime inspection (`cordis_inspect`), and profile management (`plugin_manager`):

1. Start `omdsh` in a fresh folder and run **`/agent creator`** (or choose **`Let the agent create a plugin`** inside `/plugins`). This does not change your default preset.
2. Describe what your plugin should do; Creator inspects live host interfaces and helps generate the package, patch file, and tests. `plugin_manager` actions need full host access or explicit approval, and dependency script approval stays separate; profile changes affect every session using the profile.

To understand every file by hand, follow the walkthrough below (or inspect the minimal fixture in [`examples/hello`](https://github.com/agi-fans/oh-my-dsh/tree/main/examples/hello)).

## Step 1: Check the installed runtime versions and compatibility

For the current omdsh release, plugins match **Cordis `~4.3.0`** (runtime `4.3.0`), **DSH `0.4.0-rc.2`**, and **Schemastery `3.21.0`**. Do not copy a placeholder range from an old tutorial: check the release your installed omdsh actually ships.

The installed `@agi-fans/oh-my-dsh` package exports its manifest (`@agi-fans/oh-my-dsh/package.json`). From a directory where Node can resolve the package (or from its install path), read the exact versions:

```sh
node -e "const m = require(require.resolve('@agi-fans/oh-my-dsh/package.json')); console.log(m.dependencies['@deepseek-ai/cordis'], m.dependencies['@deepseek-ai/dsh-commands'], m.dependencies['@deepseek-ai/schemastery'])"
```

`omdsh --version` prints the omdsh package version, not the DSH runtime version, and `omdsh --dump-config` prints the composed plugin tree rather than dependency versions. Creator's `cordis_inspect` can also query `{ platform: 'host', provider: 'Runtime', method: 'getVersion' }` for the running DSH version.

Compatibility rules enforced at startup, by the plugin manager, and by the omdsh CLI:

- Put all `@deepseek-ai/*` runtime packages in `peerDependencies`, never in `dependencies`; the omdsh CLI rejects a new core package in `dependencies` that would nest a second copy. Add `@agi-fans/dsh-tui` as a peer at the shipped version if you import it.
- `engines.dsh` is an optional SemVer range. When present it alone decides DSH compatibility and DSH peers are ignored; when absent, every `@deepseek-ai/dsh` and `@deepseek-ai/dsh-*` peer range must match the single running DSH version. Prereleases participate in range matching; empty, invalid, or `workspace:` ranges in `engines.dsh` reject every version, and a non-string value is malformed. A manifest with neither declaration imposes no constraint.
- Never use `workspace:` dependencies in a published plugin. Refusals report `incompatible-version` with the package, runtime version, and unmet `requirements`; exact-version exemptions live in the profile's `compatibility.json` and require explicit accepted risk through Creator's `plugin_manager` (never ordinary installation).

## Step 2: Create the package and its three core files

Create a standalone directory outside the omdsh workspace (never add it to `pnpm-workspace.yaml` or use `workspace:` dependencies):

```sh
mkdir greet-plugin
cd greet-plugin
```

A minimal plugin needs three files: `package.json`, `cordis.patch.yml`, and `index.js`.

### 1. `package.json`

```json
{
  "name": "greet-plugin",
  "version": "0.1.0",
  "description": "A minimal omdsh command and settings example",
  "type": "module",
  "exports": {
    ".": "./index.js",
    "./package.json": "./package.json"
  },
  "files": ["index.js", "cordis.patch.yml", "README.md"],
  "license": "MIT",
  "dsh": {
    "bundle": {
      "patch": "./cordis.patch.yml"
    }
  },
  "engines": {
    "dsh": "^0.4.0-rc.2"
  },
  "peerDependencies": {
    "@deepseek-ai/cordis": "~4.3.0",
    "@deepseek-ai/dsh-commands": "0.4.0-rc.2",
    "@deepseek-ai/schemastery": "3.21.0"
  }
}
```

Three rules keep installation and runtime resolution safe:

- Keep all `@deepseek-ai/*` packages in `peerDependencies`, never `dependencies`, and declare only the peer packages your code imports.
- Keep `dsh.bundle.patch` pointing to your patch file (it may be one file or an ordered list). Without it, the package installs only as a plain library and mounts no layer; a later update that adds it activates automatically.
- Keep `engines.dsh` aligned with the DSH release you support, and list in `files` every runtime file, patch, and optional README/locale/icon resource you publish.

### 2. `cordis.patch.yml`

```yaml
- insert:
    - id: greet
      name: greet-plugin
      config:
        greeting: Hello
        punctuation: '!'
```

- `name` must match the npm package name so Node resolves the module.
- `id` must be unique in the plugin tree. A later patch targeting the same `id` replaces its `config` object wholesale rather than deep-merging; a patch targeting an unknown `id` is warned and skipped at boot.
- `config` is validated against the plugin's exported `Config` schema at activation.

### 3. `index.js`

This example registers a slash command and exposes two live settings fields:

```js
import z from '@deepseek-ai/schemastery'

export const name = 'greet-plugin'
export const inject = ['commands']

export const Config = z.object({
  greeting: z.string().default('Hello').description('Word placed before the name.').volatile(),
  punctuation: z.string().default('!').description('Punctuation appended to the greeting.').volatile(),
})

export function apply(ctx, config) {
  ctx.effect(function* () {
    yield ctx.commands.register({
      name: 'greet',
      description: 'Print a greeting from this plugin',
      input: { hint: '[name]' },
      handler(invocation) {
        const who = invocation.rawInput.trim() || 'omdsh'
        return {
          kind: 'success',
          text: `${config.greeting.get()}, ${who}${config.punctuation.get()}`,
        }
      },
    })
  }, 'greet-plugin')
}
```

Key boundaries for a well-behaved plugin:

- **Command names:** lowercase with no leading `/`. `invocation.rawInput` is the verbatim text after the command name (including separator whitespace), so trim it when needed. Registration returns a disposer; yielding it from `ctx.effect` unregisters the command on unload. A thrown or aborted handler settles as an error and logs `command/done`.
- **Plugin settings:** declare a Cordis `Config` schema with `.volatile()` on fields that should be editable live; read them with `.get()` when starting an operation. omdsh projects these fields into generated forms under `/plugins → Configure plugins` (for row `greet`, namespace `greet`) and persists edits through the Config Editor into the profile patch or overriding home patch. There is no `ctx.settings.register`; do not write the user's `cordis.patch.yml` by hand or patch the `/settings` UI. Ordinary non-volatile fields stay in YAML and restart the plugin when edited.
- **Prompting the user:** inject `'tui'` and call `ctx.tui.prompt(...)` for choices, text input, or document readers, passing `invocation.signal` (or `exec.signal` in a tool). Never take over the TTY or call `process.stdin` directly.
- **Secrets and errors:** store sensitive values through `ctx.credentials` and reference them from config; credentials are owner-only plaintext YAML, not encrypted. Honor cancellation signals, clean up in `finally`/`ctx.effect`, and return `{ kind: 'error', text }` or throw for failures.

## Step 3: Install locally, test, and iterate

From the parent directory containing `greet-plugin`:

```sh
omdsh plugin add ./greet-plugin
omdsh --dump-config
```

Verify in two steps:

1. Confirm `greet-plugin` appears after `@agi-fans/oh-my-dsh` in `omdsh --dump-config` with `id: greet`.
2. Restart `omdsh`, then test `/greet`, `/greet Ada`, and `/help`:
- In interactive `/help`, `/greet` appears directly in the searchable command picker.
- In non-interactive text help, plugin commands are grouped under **`Extensions`**.
- Open `/plugins` → `Configure plugins` and find the `Greet` advanced plugin entry with `greeting` and `punctuation` fields; edit one to confirm it persists while the plugin stays mounted.

### What the install transaction does

- **CLI (`omdsh plugin add`):** runs pnpm in `$OMDSH_HOME/profiles/omdsh/` under the shared profile manifest lock (up to 120 seconds), resolves a local `./path` against your invoking directory, checks DSH requirements and nested core dependencies, rolls back an incompatible install/upgrade (removing added packages for a failed `add`, or restoring `package.json` and `pnpm-lock.yaml` then reinstalling for an upgrade), warns when a package has no `dsh.bundle`, and reconciles `dsh.profile.bundles`. Restart `omdsh` after CLI package operations.
- **`/plugins → Install bundle`:** inspects the spec, asks confirmation with a warning that host code runs with your user permissions across all sessions in the profile, and shows progress with a log path. `Esc` or `Ctrl+C` cancels while installing and restores the manifest and lockfile; once applying starts it cannot be cancelled. Failed, cancelled, or invalid package runs restore `package.json` and `pnpm-lock.yaml`. If pnpm blocks dependency scripts, `/plugins` shows `pendingBuilds` and **Dependency scripts** → **Allow these scripts and retry?**; approval is written by the plugin manager under `allowBuilds` in `$OMDSH_HOME/profiles/omdsh/pnpm-workspace.yaml`, persists by package key, and pins a Git-hosted package to its commit. With HMR, successful operations report `application: applied`; otherwise the result reports `restart-required` with `restartReason` (`no-hmr`, `package-moved`, `host-module`, `unmanaged-plugin`, or `module-comparison`). Full installation logs live under `$OMDSH_HOME/profiles/omdsh/.plugin-manager/logs`; press `Alt+D` on the result for details.

### Add a runnable test

Create `test/greet.test.js`:

```js
import assert from 'node:assert/strict'
import test from 'node:test'
import { Context } from '@deepseek-ai/cordis'
import CommandRuntime from '@deepseek-ai/dsh-commands'
import * as plugin from '../index.js'

test('registers /greet and reads live config', async () => {
  const ctx = new Context()
  await ctx.plugin(CommandRuntime)
  const fiber = await ctx.plugin(plugin, { greeting: 'Hi' })
  const agent = { id: 'test', session: { id: 'test' } }
  assert.equal(ctx.commands.find(agent, 'greet')?.description, 'Print a greeting from this plugin')
  const command = ctx.commands.find(agent, 'greet')
  assert.deepEqual(
    command.handler({ rawInput: ' Ada ', signal: new AbortController().signal, agent }),
    { kind: 'success', text: 'Hi, Ada!' },
  )
  await fiber.dispose()
  assert.equal(ctx.commands.find(agent, 'greet'), undefined)
  await ctx.fiber.dispose()
})
```

Install matching test-only dependencies and run the test with Node's built-in runner:

```sh
pnpm add -D @deepseek-ai/cordis@~4.3.0 @deepseek-ai/dsh-commands@0.4.0-rc.2 @deepseek-ai/schemastery@3.21.0
node --test test/greet.test.js
```

`devDependencies` are for local tests only and are not loaded by omdsh. For custom tools, also assert the tool's `output.schema` and presenters, and consider `@deepseek-ai/dsh-tool-testkit` for definition/execution fixtures.

### Iterating on changes

- With a local path install (`./greet-plugin`), your profile links to that folder: edit `index.js` or `cordis.patch.yml` and **restart `omdsh`** to load changes (a bundle toggle or profile recomposition can also reload changed files while HMR is active). Volatile `Config` fields change live through the generated settings form.
- To clean up afterwards, run `omdsh plugin remove greet-plugin` (use the package name, not a path).

## Step 4: Publish and distribute

- **npm:** Publish to npm so users can install via `/plugins` or `omdsh plugin add greet-plugin`.
- **Tarball:** Run `pnpm pack` and share the `.tgz`; users install with `omdsh plugin add ./greet-plugin-0.1.0.tgz` or through `/plugins → Install bundle` with its absolute path.
- **Git:** Users install with `omdsh plugin add github:<owner>/greet-plugin`. If the repository builds during `prepare`, users approve the reported dependency script in `/plugins` or add the exact `allowBuilds` key to `$OMDSH_HOME/profiles/omdsh/pnpm-workspace.yaml` and retry.

Pre-publish checklist:

- `package.json` has the intended name, version, `files`, existing `exports` targets, `dsh.bundle.patch`, and `engines.dsh` or DSH peers matching the omdsh release you support; no `workspace:` dependencies and no `@deepseek-ai/*` runtime packages in `dependencies`.
- Runtime files, patch, README, and any declared locale/icon/detail resources are present in `npm pack --dry-run` output; optional display metadata lives under `locale/*.json` and `./icon`, with `./package.json` exported for fallback.
- Tests pass; installing the packed tarball through `/plugins` or the CLI reports `application: applied` (or a documented restart reason), `/greet` and `/help` work, the settings form renders and persists, and `/plugins → Plugin entries` has no diagnostics.
- The plugin imports only published package exports, does not assume a public HTTP/Web host (the only HTTP listener is the loopback OAuth callback host for DeepSeek account sign-in), does not touch the TTY, stores secrets through credentials, and handles cancellation and cleanup through `ctx.effect`/`signal`.

## Next steps

- Code examples for custom tools and presenters, commands, prompts, Config settings, and credentials: [Plugin internals](../plugin-internals.md).
- Full compatibility contract and host boundaries: [Plugins and integrations](../plugins.md) and [Architecture](../architecture.md).
- Installation and diagnostics details: [Install plugins and built-in integrations](install-plugin.md).
