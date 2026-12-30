---
description: Choose between @file, /attach, @session, and screenshots, run persistent shell commands with !cmd, and ask tool-free side questions with /btw.
---

# Give precise context and quick inputs

The fastest way to get accurate edits from a coding agent is to hand it exact context up front—and to run quick lookups or shell checks without derailing your main conversation. This guide covers the everyday input habits that pay off immediately.

## Choose the right way to share context

| Method | What it does | Best for |
|---|---|---|
| `@path`, `./path`, or `~/path` | Inserts a highlighted path reference; the agent reads the file on demand. It is guidance for the model, not a security boundary | **Everyday default.** Pointing to source, config, or test files without flooding context. |
| `/attach <path>` | Stages a file as a durable attachment in your draft | Reference specs, logs, or files outside the current directory. |
| `@session` (type `@` and pick a session) | Inserts a bounded read-only snapshot of an earlier session without switching away; same-working-directory sessions rank first | Carrying yesterday’s debugging conclusions into a fresh task. |
| Paste or attach an image | Sends a screenshot or mockup to a vision-capable model | Error screenshots, UI layout bugs, terminal comparisons, or diagrams. |

## 1. Point to files and past sessions with `@`

Type `@` in the input box and keep typing any part of a name. The completion list is grouped into workspace files/folders, prior session conversations, and installed plugins:

- Use `↑` / `↓` to pick an entry and `Tab` or `Enter` to insert it. Selecting a file inserts a path rather than attaching its contents; the model reads it on demand.
- Shortcuts `@diff`, `@staged`, and `@git` mention changed/staged files or the Git diff/status when no file list is available.
- Typing `./` or `~/` triggers path completion for relative or home-directory paths. Quoted `@"…"` tokens stay file-only.
- File references are guidance for the model, not a security boundary—tool reads and writes still obey the active [permission level](../permissions.md).
- In replies and tool cards, local file links and `#L` / `:line` / `:line:col` locators are clickable previews (relative paths, absolute paths, `~/…`, and local `file://` URLs with `#L…` fragments).

A strong prompt states **the goal, the exact files, and the boundary or verification**:

- Vague: `Login seems broken, please check.` (forces the agent to search broadly and guess your intent)
- Precise:

```text
@src/auth/session.ts @src/auth/session.spec.ts
Check whether token refresh has a race condition when two requests expire at once. Keep the public signature unchanged, add a failing test first, then fix it.
```

### Reference an earlier session

To pull context from a previous conversation without dragging in hundreds of old turns, type `@` and select the earlier session:

```text
Using the findings from @payment-timeout-investigation, check whether @src/orders/checkout.ts has the same retry timeout risk.
```

omdsh attaches a **bounded, immutable, read-only snapshot** of that session’s projected conversation as untrusted background context—up to three referenced sessions per message, each sized to a per-source budget. Same-working-directory candidates are ranked first, and the snapshot does not create a live link or modify the source session. A fresh `@` mention after the source changes captures the then-current surface; the earlier target transcript keeps its captured snapshot.

## 2. Attach files explicitly with `/attach`

When a file lives outside your workspace or you want to attach it directly to the message:

```text
/attach ../specs/api-v2.md
```

Paths resolve relative to the current working directory and accept `~/`. `/attach` stages the file as a durable attachment in your draft; add your message and press `Enter` to send. You can attach multiple files before sending, and deleting the attachment’s marker removes it from the draft.

Running `/attach` with no arguments opens the **Attachments** picker. It lists **all attachments stored for this session** (with an `Add a file` entry at the top): selecting an image decodes and previews it, and selecting a text or file attachment opens a preview/review. In non-interactive mode, `/attach` prints the same list as text.

- **Formats and limits:** Images may be PNG, JPEG, WebP, or GIF. Admission accepts up to **50 MiB per source image**, **20 images** and **200 MiB** of source bytes per message, then normalizes the stored image under a 2048×2048 total-pixel budget with a 4 MiB target; each model route applies its own request image budget (for example, pi-ai defaults to a 20 MiB aggregate budget). The local preview decoder accepts up to 32 MiB / 40 MP and scales large images to fit within 2048 px per side. Generic files of any format are stored byte-for-byte without an admission size limit; audio and video have no dedicated handling.
- **Storage:** Durable attachments live under `$OMDSH_HOME/attachments/v1/` (fallback `$DSH_HOME`, then `~/.dsh`). Images are normalized and deduplicated; generic files preserve original bytes; stored objects are never deleted automatically. Per-route request image variants are cached under `cache/attachments/request-images/`.
- **Outside the workspace:** `/attach` is your own action, so it can read any file your OS user can read—including `../specs/api-v2.md`—and hand it to the model as an attachment. This does **not** widen the model’s tool sandbox; other reads, writes, and shell commands remain governed by your active Access level.

## 3. Paste and preview screenshots

> **Check model vision support first:** Many default text models reject images. Open `/settings` → `Models` → `Endpoints and model lists`, select the model, and confirm its declared input types include `Image`.

Two ways to attach an image:

- **Paste from clipboard:** `Cmd+V` (or `Ctrl+V`) on macOS, `Ctrl+V` on Linux, `Ctrl+Alt+V` on Windows/WSL.
- **Attach a file:** run `/attach /path/to/screenshot.png`.

The TUI has no desktop drag-and-drop handler, so dragging an image file onto the terminal is not a supported attachment path—use clipboard paste or `/attach`.

The input box displays a compact placeholder like `[Image #1]`:

- Press `Alt+M` to preview draft images (inline in Kitty, Ghostty, WezTerm, iTerm2, and compatible terminals, with an `Open` option for your system viewer).
- Press `Backspace` on the placeholder to remove the whole image.
- **Size note:** Source images can be up to 50 MiB each, but stored images are normalized and further scaled per route before sending to protect your context budget. See [Commands](../commands.md) for exact limits.

## 4. Draft long prompts cleanly

- **Multiline and external editor:** Press `Shift+Enter` or `Ctrl+J` for newlines. For long specs or detailed review feedback, press `Ctrl+X` (or `Ctrl+G`) to write in your external editor and return automatically when you save and close.
- **Stash a draft:** Need to ask something else mid-draft? Press `Ctrl+S` to stash the current text and press `Ctrl+S` again later to restore it.
- **Large pastes:** Multi-line pastes fold into a `[Pasted N lines]` token once they exceed 10 lines or 1,000 characters so the input box stays tidy. Press `Alt+I` to expand and edit inline. Pasted text starting with `/` is kept literal rather than accidentally running as a slash command.

## 5. Run quick shell commands with `!command`

When you want to check `git status`, run a single test, or inspect a port without leaving omdsh or spending model tokens:

- Type **`!`** in an empty input box (the border turns green), then your command:

```text
!git status -sb
```

- **`!command` (single bang):** Runs locally in a live card and prints output for you only—**never added to model context**.
- **`!!command` (double bang):** Runs in the same shell and, once the command settles, **automatically shares the non-empty output with the agent** as a user message for the next model step so it can analyze errors or test output. If sharing fails, omdsh offers `Retry sharing` (re-sends the captured output without re-running the command) or `Keep output in terminal`. Interrupting before the command settles shares nothing.
- **Persistent shell lifecycle:** The shortcut shell is a **persistent terminal scoped to the current live Agent/session**, reused across `!` lines so `!cd packages/api` and environment changes carry over. It is created on demand, is not shared with other sessions or subagents, and is **not retained across `/resume` or restart**—a resumed session starts with a fresh shell. It obeys the active Access level; **switching Access closes the composer shell** so the session is not pinned to the old sandbox mode.
- Press `Ctrl+C` (or `Esc` from an empty input box) to stop a long-running command. Pasted text starting with `!` stays literal, and inputs with attachments or literal-pasted text are not executed as Shell lines.

## 6. Ask side questions with `/btw` without cluttering the thread

If a side question pops up mid-refactor (“Does Node 22 support `AbortSignal.any`?” or “Is that status enum hardcoded in our SQL migrations?”), send it with `/btw`:

```text
/btw Is the OrderStatus enum we just changed hardcoded anywhere in the migration scripts?
```

- `/btw` (alias `/side`) runs a **read-only side query** in its own **independent durable side session**, seeded from the committed parent conversation snapshot and linked to its parent. It uses the active model and **current reasoning effort** at the moment you ask, has **no tools** (the side-only policy blocks tool calls), and caps output at **8,192 tokens**.
- It streams into a compact pane above the input box; press `Esc` to dismiss it and stop a running consultation. A finished answer folds into a `/btw <question>` row in the transcript; re-expand it later with `Ctrl+O` or copy it with `/copy` (shown as a side answer). The answer is **not** added to future main-thread context.
- Only one side consultation can run for a parent session at a time, and `/btw` cannot be nested inside a side session. The detail line shows the side session’s status, token usage, and its separate session ID. To continue asking about that side conversation, open it later with `/resume <session-id>`; each new `/btw` starts a fresh side session from the main conversation’s current snapshot.

## Next steps

Now that your inputs are sharp, learn how to steer the agent once it is actively running:

- [Steer long tasks and background work](guide-a-turn.md) — `/plan`, queueing vs. steering vs. interrupting, `/goal`, `/jobs`, and `/schedule`.
