---
description: Install omdsh, sign in, choose a model, inspect a project, complete one small code edit, and review and verify the diff.
---

# Complete your first change

This tutorial walks you through one complete coding loop in about five minutes: installing omdsh, signing in, asking the agent to inspect a repository, making a small safe edit, and verifying the result in `/diff`.

## Requirements and installation

Before you start, make sure you have:

- Node.js `^24.22.3 || >=26.13.1` (check with `node -v`)
- An interactive terminal (macOS Terminal, iTerm2, Ghostty, Kitty, WezTerm, Windows Terminal, and similar)
- A DeepSeek account or a DeepSeek API key (other providers are supported too)

Install globally and start omdsh inside any repository you want to work on:

```sh
npm install --global @agi-fans/oh-my-dsh
cd /path/to/your-project
omdsh
```

To try omdsh without installing globally, run `npx @agi-fans/oh-my-dsh`.

When omdsh opens, you see three areas: the welcome header at the top, the conversation transcript in the middle, and an anchored **input box** (`🐳`) with the **status footer** at the bottom showing your model, reasoning effort, workspace path, Git branch, and live metrics.

## Sign in and select a model

Run `/login` in the input box and press `Enter`:

1. **DeepSeek account (recommended):** Choose `DeepSeek account`. Your browser opens for authorization, and omdsh saves the sign-in automatically. If you already signed in with DSH Web or Desktop, omdsh reuses that sign-in right away. In `/model`, pick a model under the `deepseek-account` route.
2. **API key:** Choose `DeepSeek` (the picker label for the `deepseek-official` route) and paste your API key. omdsh validates it and stores it in `$OMDSH_HOME/.credentials.yaml` (falling back to `$DSH_HOME`, then `~/.dsh/.credentials.yaml`). This is an **owner-only plaintext YAML** file, not an encrypted store: on POSIX it is created with mode `0600` (directory `0700`), and omdsh refuses to load it if group or others can read it—fix that with `chmod 600 <path>`. Processes running as your OS user, including the agent’s own tool processes, can read it. If you prefer environment variables, set `DEEPSEEK_API_KEY` before launching; the stored file wins over environment and `.env` fallbacks. In `/model`, pick a model under the `deepseek-official` route.

Your chosen model appears immediately on the left of the status footer. If you want a one-off model switch without changing your default, press `Ctrl+D` in the model picker to choose `This session only`.

> **Before sending images:** Confirm the active model accepts image input. Open `/settings` → `Models` → `Endpoints and model lists`, select the model, and check that its declared input types include `Image` (text-only routes cannot interpret images).

## Step 1: Inspect the project first

Start with a read-only question so you can see how omdsh reads files and presents its work:

```text
Summarize this project's directory structure, entry points, and how to run tests. Do not modify any files yet.
```

Watch what happens as it works:

- **Compact progress:** Thinking and tool calls appear as compact rows while running and fold into a single duration line (`Worked for …`) once finished, keeping the final answer expanded.
- **Inspect on demand:** Press `Ctrl+O` to expand or collapse thinking and tool details for completed turns, or click the disclosure arrow next to any step.
- **Live footer metrics:** The second footer line updates with context occupancy (`Ctx`), cache hit rate (`Cache`), time to first token (`TTFT`), and throughput (`tok/s`).

## Step 2: Make a small edit and review it in `/diff`

Now ask for a small, verifiable change—for example adding a unit test or a focused helper improvement:

```text
Inspect the date formatting helper in src/utils, add a unit test for an empty-string input, and run the test suite to verify.
```

This introduces the two safety checks you will use every day:

1. **Permissions (`/permission`):**
- The default `Workspace write` level lets the agent read and edit files inside the current workspace.
- If a command reaches outside the workspace or needs explicit consent, a **warning-bordered approval card** opens at the bottom showing exactly what will run. You can allow once, reject, or remember the rule (`Remember allow` / `Remember reject` for this session or this workspace).
- Switch to `Read only` anytime when exploring unfamiliar code. `Auto review` is a separate, **session-only** preset from the bundled Auto review integration: before **every** native tool call and every started PTC inner tool call runs—not only sensitive operations—an auxiliary model reviews it, and a denied call asks you before executing. Each review adds a model request and extra latency and tokens, and the reviewer can falsely allow or deny actions; direct Node side effects inside a PTC `run_code` program are not reviewed. See [Permissions and safety](../permissions.md).
- **Plan mode is not a permission level:** `/plan` is a workflow mode that asks the agent to investigate and draft a plan first. Actual file and shell permissions always stay with `/permission`.
2. **Changed summary and diff review (`/diff`):**
- When a turn edits files, a `Changed` summary appears in the conversation (controlled by `File change summary`, on by default). Click a filename or run `/diff` to open the interactive diff viewer; `/diff` defaults to uncommitted Git changes, and `/diff turn [number]` shows a saved turn snapshot.
- On wide terminals, `/diff` shows the file list on the left and the diff on the right. Press `V` to toggle between diff and full file view, or `Esc` to return.
- Need a tweak on specific lines? Select them in `/diff` and press `Alt+Y` (or press `Q`) to quote the file location straight back into your input box.
- **Acceptance:** read the `Changed` summary, review the hunks, and confirm the test output—or run the tests yourself—before treating the edit as done.

### When a turn stops early: `/continue` vs. `/retry`

- `/continue` (or `Alt+R` with an empty composer) resumes a generation after an eligible transient failure without re-sending your prompt. Only `RATE_LIMIT`, `SERVER`, `TIMEOUT`, `TRANSPORT`, `EMPTY_RESPONSE`, and `STREAM_CLOSED` qualify after built-in retries are exhausted; manual interrupts, auth/config errors, and tool errors do not.
- `/retry` re-sends your last human prompt with its original text, images, and files as a fresh turn. Use it when you want another attempt—for example after switching models or raising reasoning effort.
- Both need an idle main session with no pending queue items, local pending inputs, approval prompts, or open questions.

## Four habits worth remembering right away

- **Send vs. newline:** `Enter` sends your prompt; `Shift+Enter` or `Ctrl+J` inserts a newline (`Ctrl+J` works in almost every terminal).
- **Selecting text:** Because mouse scrolling and clicks are active by default, hold `Shift` (or `Option` in some macOS terminals) while dragging to select text with your terminal, or adjust `Settings → Terminal → Input → Mouse interaction`.
- **Interrupt and exit:** Press `Esc` while the agent is working to stop the current turn. `Ctrl+C` clears a non-empty draft first; while work continues, the next `Ctrl+C` interrupts it. At idle, the first `Ctrl+C` shows an exit confirmation and the next exits—omdsh prints an `omdsh --resume <session-id>` command so you can pick up right where you left off.
- **Built-in help:** Type `/` for command completion, `/help` to search commands, or `/help full` to browse every active shortcut.

## Next steps

- Want to tweak the theme, language, status footer, or favorite models? Continue to [Tune your terminal and models](environment.md).
- Happy with the defaults? Jump straight to [Give precise context and quick inputs](precise-context.md) for everyday productivity habits.
