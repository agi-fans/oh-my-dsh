---
description: Keyboard and mouse reference for omdsh — daily shortcuts, editing, navigation, overloaded-key precedence, panel controls, !command shell, and all 38 keybindings.json actions.
---

# Keyboard and mouse

Open **`/help`** inside omdsh for the essential shortcut list, or run **`/help full`** (or open the shortcuts entry from Help) to inspect every shortcut active in your terminal. **`Alt+K` is not a global shortcut:** it opens the shortcut catalog only while the `/help` picker is focused. Open `/settings` → **`Terminal` → `Input` → `Keybindings`** to rebind keys interactively or run **`Test keys`** to see the exact sequence your terminal sends.

## Start with these 10 shortcuts

You do not need to memorize everything—these ten cover most daily use:

| Shortcut | What it does |
|---|---|
| `Enter` / `Shift+Enter` (or `Ctrl+J`) | Send message / insert newline (`Ctrl+J` works in almost every terminal) |
| `Esc` | Give back exactly one layer: leave the current overlay or prompt, abort a running shell, interrupt a turn, or with an empty idle composer press twice to open the Session Tree |
| `Ctrl+C` | With a non-empty draft, clear the draft first—even while busy; the next `Ctrl+C` without a draft interrupts. At idle, press twice to exit |
| `Ctrl+O` | Browse thinking and tool details for completed or active turns |
| `Ctrl+L` | Open the model and reasoning picker |
| `Shift+Tab` | Cycle reasoning effort for the active model |
| `Alt+S` / `Alt+Enter` (`Ctrl+Q` on Win/WSL) | Steer the next step / queue for the next turn while busy |
| `Ctrl+R` | Search prompt history |
| `Ctrl+Shift+F` | Search the current transcript (`Ctrl+F` also works while the input box is empty) |
| `Esc` twice | With an empty idle input box, open the Session Tree to branch conversations or press `Alt+R` to restore turn files |

> **Platform notes:** On macOS, `Ctrl` is Control and `Alt` is Option (enable “Use Option as Meta key” in your terminal so Option does not type `å`/`¥`). Windows and local WSL default to `Ctrl+Q` for queueing, `Alt+P` for previous favorite model, and `Ctrl+Alt+V` for clipboard paste (`Alt+V` stays file preview), and do not support `Ctrl+Z` suspend. On other platforms `Ctrl+Shift+P` is primary and `Alt+P` is accepted as an alias; `Alt+Enter` and `Ctrl+Q` swap primary/alias roles between Windows/WSL and other platforms.

## Input box editing and cursor movement

| Shortcut | Action |
|---|---|
| Arrow keys | Move cursor; browse input history when the input box is empty |
| `Ctrl+A` / `Home` / `Cmd+←` | Start of line |
| `Ctrl+E` / `End` / `Cmd+→` | End of line |
| `Alt+B` / `Alt+←`, `Alt+F` / `Alt+→` | Previous / next word |
| `Ctrl+W` / `Alt+Backspace`, `Alt+D` | Delete previous / next word |
| `Ctrl+U` / `Cmd+Backspace`, `Ctrl+K` | Delete to start / end of line |
| `Ctrl+Y` / `Alt+Y` | Yank deleted text / cycle kill ring (**Note: when text is selected in the view, `Alt+Y` quotes the selection into the input box first**) |
| `Ctrl+-` / `Cmd+Z` | Undo edit, or restore a just-cleared draft |
| `Ctrl+D` | Delete forward; exit omdsh when the input box is empty |
| `Ctrl+V` / `Cmd+V` (macOS) / `Ctrl+Alt+V` (Win/WSL) | Paste clipboard text or an image |
| `Alt+M` | Preview draft images (or the latest session image when the draft has none) |
| `Alt+I` | Expand a collapsed paste block (`[Pasted …]`, triggered over 10 lines or 1,000 chars) |
| `Ctrl+S` | Stash current draft; press again (or send a message) to restore |
| `Ctrl+X` / `Ctrl+G` | Draft in your external editor and return on save/close |
| `Alt+C` / `Ctrl+Alt+C` | Copy selection (or whole prompt when nothing is selected) / copy current line |
| `Cmd+Enter` (macOS) / `Ctrl+Enter` | Use the alternate busy-send mode (queue ↔ steer) while busy; normal send at idle |
| `Alt+↑` | Recall the latest queued message into the input box for editing (if a queue item exists); when no queue item exists with an empty composer, it enters the nearest bar (Agents before Timeline) |
| `Alt+Q` / `Alt+G` / `Alt+T` | Open the queue manager / goal manager / Timeline task tree while keeping your draft |

> **Paste protection** (on by default) detects unmarked multi-line pastes so embedded newlines do not submit early; disable under `/settings` → **`Terminal` → `Input`** if it affects typing in your terminal.

## Escape and Ctrl+C layers

Escape resolves one layer at a time, from the most transient surface to the least:

1. Close an open autocomplete or clear an active filter, then close the prompt or overlay (file browser, trajectory, transcript search, settings, history search, aside panel). A document reader returns one page or level.
2. Abort a pending file review or a running `!` shell command with an empty composer.
3. In an inspected child transcript, clear a writable draft first; otherwise return to the parent (an Escape fence prevents repeated Escape from also closing the parent).
4. While a turn is active, interrupt it.
5. With an empty idle input box, the first `Esc` arms and the second within 500 ms opens the Session Tree. With text present, `Esc` is left to the editor rather than opening the tree.

`Ctrl+C` closes an overlay or prompt first, aborts a review or a running `!` shell with an empty composer, and then checks the composer: **while busy, a non-empty draft (or an edited queued message) is cleared first** and its undo is available via `Ctrl+-`; only a second `Ctrl+C` with no draft interrupts the active turn. At idle, pressing `Ctrl+C` with no draft arms exit; pressing it again within 1.5 s exits with a `--resume` hint when possible. `Esc` or `Ctrl+C` cancels a running shortcut shell command when the composer is empty.

## Transcript navigation and mouse controls

### Keyboard navigation

| Shortcut | Action |
|---|---|
| `PgUp` / `PgDn`, `Shift+↑` / `Shift+↓` | Page or fast-scroll the transcript |
| `Ctrl+Shift+↑` / `Ctrl+Shift+↓` | Jump to previous or next user prompt |
| `End` | Return to the live bottom and close turn details (moves to line end when already at bottom) |
| `Ctrl+O` | Browse thinking and tool rows (`↑`/`↓` select, `Enter` or `←`/`→` toggle, `Home` jump to header, `Esc` leave) |
| `Alt+O` | Toggle full tool inputs and results for every tool in the current turn |
| `Alt+A` | Open actions for the current tool (copy command/output, preview declared files) |
| `Alt+V` | Preview files referenced by the current tool (or point to `/diff` if none) |
| `Alt+Y` | Append selected text as a Markdown quote into the input box |
| `Ctrl+T` | Show or hide thinking globally across the transcript |
| `Ctrl+Shift+F` (`Ctrl+F` when empty) | Search transcript (`n`/`N` step through matches) |

### Mouse controls

- **Scroll and expand:** Use the scroll wheel in the transcript, `/settings`, history search, `/diff`, and `/trajectory`. Click disclosure arrows on thinking/tool rows to toggle them, or click `Changed` file summaries to open `/diff`.
- **Select and copy:** With in-app mouse handling (`auto` or `tui`), dragging selects text and copies on release (double-click word, triple-click line, `Shift`-click extend) and surfaces `[Copy]` / `[Quote]` buttons below the input box. Disable `Copy on select` in settings to copy manually with `Alt+C`, `Enter`, or right-click.
- **Click or right-click file preview:** With colors enabled (OSC 8 hyperlinks) and in-app mouse handling (`auto` or `tui`), click any local file link in a Markdown reply (including `#L…` or `:line` locators) to open the built-in file or image preview at that line. Inside the preview, click relative links in rendered Markdown to follow them, press `M` to toggle Markdown/Source, `R` to reload, `B` to return to the previous previewed file, and `Esc` to go back or close. Without a text selection, right-clicking a tool card or `Changed` file row also previews its files directly.
- **Native terminal mouse:** Hold `Shift` while dragging for native selection, or set `/settings` → **`Terminal` → `Input` → `Mouse interaction`** to **`native`**. The UI values are `auto`, `tui`, and `native`—not “Off”.

## Session and model shortcuts

| Shortcut | Action |
|---|---|
| `/`, `@` / `./` / `~` / `Tab` | Command completion / path, session, and plugin completion / accept completion |
| `/help` picker → `Alt+K` | Open keyboard shortcuts catalog (only inside `/help`; not a global binding) |
| `Ctrl+L` | Choose model and reasoning effort (inside picker `Alt+F` favorite, `Alt+A` toggle all/favorites, `Alt+R` refresh) |
| `Ctrl+P` / `Ctrl+Shift+P` (or `Alt+P`) | Cycle forward / backward through favorite models |
| `Shift+Tab` (alias `Ctrl+Shift+T`) | Cycle reasoning effort |
| `Alt+R` | Continue a recoverable failed generation when the input box is empty |
| `↓` (empty input box) | Focus the subagent/Agents bar above the input box (`Enter` inspect, `Esc` return); `↑` from its first row moves to the Timeline bar when available, otherwise to prompt history |
| `Alt+L` | Repaint the live display (useful after window resize or tmux reattach) |
| `Ctrl+Z` | Suspend to background (macOS / Linux / WSL only) |

## Bars, queue recovery, Session Tree, and file recovery

### Timeline and Agents bars

- **`Alt+T`** or bare `/timeline` opens the Timeline task tree panel. The panel supports list navigation, filtering when more than six tasks exist, `Enter` to read a selected task, task-tree switching when several trees exist, read-only report browsing, and checkpoint import/export; `Esc` closes it.
- With the Timeline or Agents bar visible and an empty composer, `↑` highlights the nearest bar first (the Agents bar before the Timeline bar). Inside a bar, `↑`/`↓` move through its rows and cross to the adjacent bar; `Enter` opens the selected row; `Esc` clears the highlight. `↑` past the Timeline bar continues to prompt history; typing or starting a queued-message edit releases the bar selection.

### Queue controls and recovered inputs

- **`Alt+↑`** with no queued item and an empty composer highlights the Agents/Timeline bar; with a queued item it recalls the latest queued message into the composer (parking any displaced draft).
- **`Alt+Q`** or `/queue` opens the **Message Queue**, grouped as `Steer · next step`, `Queue · next turn`, and `Sending · not yet accepted`. Entries saved by a previous process are labeled **`Recovered · review before sending`**.
- `Enter` edits the selected entry while keeping attachments; `Alt+S` promotes an accepted Queue message to steering while a turn runs; `Alt+D` withdraws it; `Alt+↑` / `Alt+↓` reorder within a group; `Alt+Enter` resumes queued messages after a stop when available; **`Alt+R` sends the selected recovered input**; `Esc` closes without losing drafts. Recovered inputs never auto-send.
- Preview text in the queue is truncated at 8,192 characters; labels are shortened to 120 cells.

### Session Tree (`Esc` twice)

| Shortcut | Action |
|---|---|
| Typing | Filter the tree; `Esc` clears the filter first, then closes |
| `←` / `→` | Fold or unfold a branch |
| `Ctrl+↑` / `Ctrl+↓` | Scroll the preview pane |
| `Enter` | On a turn: edit/branch from before that turn (restoring its prompt and attachments); on a branch: continue that branch |
| `Alt+Enter` | Continue the selected branch |
| `Alt+L` / `Alt+U` | Add or clear a local label (up to 120 characters) |
| `Alt+B` | Toggle between the marked-nodes view and the full tree |
| `Alt+R` | Restore the selected Turn’s files (file recovery snapshots must be enabled for that Turn) |

### File recovery review

- Select a Turn in the Session Tree and press `Alt+R`. The review card lists restorable files (remove a created file, recreate a deleted file, or restore contents and mode) with conflicts preserved and skipped; type to filter, use `Space` to toggle files, and `Enter` to review.
- Per-file previews show `Before Turn` / `After Turn`; use `Previous` / `Next`, `Review restoration`, or `Cancel`. The confirmation defaults to `Cancel`; choose `Restore selected files` to proceed.
- If saved reports exist, `Alt+H` opens them. Restore is blocked under `Read only`, and interrupted restorations still print a report with completion status and backups.

## Panels and readers

| Surface | Keys |
|---|---|
| **Settings (`/settings`)** | `Tab`/`Shift+Tab` switch tabs, `↑`/`↓` move, `←`/`→`/`Space` change value, `Enter` open sub-form/config, `Home`/`End` jump within section, `/` search, `Backspace`/`Ctrl+U` edit or clear search, `Ctrl+R` reset selected item, mouse wheel scrolls, `Esc` clear/back/close, `Ctrl+C` close |
| **History search (`Ctrl+R`)** | Type tokens to filter, `↑`/`↓`/`PgUp`/`PgDn`/wheel navigate, `Enter` insert, `Esc` cancel |
| **Transcript search (`Ctrl+Shift+F`)** | Type query, `Ctrl+N`/`Ctrl+P` jump while editing, `Enter` confirm then `n`/`N` jump, `/` edit query, `Esc` close |
| **Diff & file viewer (`/diff`)** | `Tab` switch panes (wide), `V` diff/current file, `W` toggle wrap, `Alt+←`/`Alt+→` pan, `/` search, `G` go to line, `[`/`]` next/prev hunk, `C` switch diff scope, `S`/`U`/`X` stage/unstage/restore (or delete untracked) with confirmation, `Shift+S`/`Shift+U` stage/unstage all, `Q` or selection with `Alt+Y` to quote into input box, `O` system open, `E` editor, `?` help |
| **Trajectory (`/trajectory`)** | `Enter` open details, `Tab` switch panes, `←`/`→` switch tabs, `Space` expand context/subcalls, `t`/`c` fold turns/calls, `e` toggle Problems filter (errors, warnings, interrupted turns/calls, and retries), `s` sort slowest first, `f` zoom, `y` copy, `/` search |
| **Session Library (`/resume`)** | `Alt+S` full-text search, `Alt+L` workspace list/all sessions, `Alt+N` load more search results, `Alt+P` pin, `Alt+R` rename, `Alt+A` archive/restore, `Alt+X` archive workspace after confirmation, `Alt+V` archived/active view |
| **Message Queue (`/queue`)** | `Enter` edit, `Alt+S` steer accepted queued message, `Alt+D` withdraw, `Alt+↑`/`Alt+↓` reorder within group, `Alt+Enter` resume queue, `Alt+R` send selected recovered input, `Esc` close |
| **Document readers (`/help`, `/context` details, etc.)** | `↑`/`↓`/`PgUp`/`PgDn`/wheel scroll, `/` find, `Ctrl+N`/`Ctrl+P` matches, `S` sections, `Y` copy page/fields, `Esc` back |

## Shortcut Shell (`!command` and `!!command`)

Start a line in an empty input box with **`!`** (the border turns green) to run commands in a persistent shell scoped to the current session:

- **`!command`:** Runs locally and displays output for you only—**excluded from model context**.
- **`!!command`:** Shares the output into the conversation once the command finishes.
- Obeys the active access level. Press **`Ctrl+C`** (or **`Esc`** from an empty input box) to interrupt a running command. Pasted text starting with `!` stays literal.

## Overloaded key precedence

Different surfaces reuse the same chords. The resolution order is: an open prompt/overlay handles its own actions first, then the global action dispatch, then composer navigation or bar selection. Aliases resolve only when they are not overridden or unbound.

| Key | Precedence, highest first |
|---|---|
| `Alt+R` | Prompt action: `/queue` send recovered → Session Tree restore Turn files → `/resume` rename → `/model` refresh → global `retry` in an empty composer |
| `Alt+S` | Prompt action: `/queue` steer next step → `/resume` content search → global `steer-turn` while a turn runs |
| `Alt+P` | Prompt action: `/resume` pin/unpin → global `cycle-model-backward` (alias on non-Windows, primary on Windows) |
| `Alt+L` | Prompt action: Session Tree label → `/resume` all sessions → global `reset-display` repaint |
| `Alt+V` | Prompt action: `/resume` archived/active view → global `review-changes` preview tool files |
| `Alt+A` | Prompt action: `/model` all/favorites toggle → `/resume` archive/restore → global `tool-actions` |
| `Alt+↑` | Prompt action: `/queue` move earlier or model-list move up → global `dequeue` recall when a queued item exists → Agents/Timeline bar navigation with an empty composer → prompt history |
| `Alt+↓` | Prompt action: `/queue` move later or model-list move down → Agents/Timeline bar navigation |
| `Alt+Enter` | Prompt action: `/queue` resume queue or Session Tree continue branch → global `follow-up` queue draft (alias `Ctrl+Q` swap on Windows/WSL) |
| `Alt+K` | `/help` picker only; no global binding |

## Custom keybindings (`keybindings.json`)

Rebind interactively in `/settings` → **`Terminal` → `Input` → `Keybindings`** (applies immediately), or edit `$OMDSH_HOME/omdsh/keybindings.json` (`"key": "action-id"`, or `null` to unbind):

```json
{
  "ctrl+j": "search-transcript",
  "ctrl+r": "retry",
  "ctrl+s": null
}
```

Join modifiers with `+` (`ctrl`/`control`, `alt`/`option`, `shift`, `super`/`cmd`/`command`), plus `f1`–`f12` and lowercase named keys (`escape`, `pageup`, `pagedown`, `left`, `right`, `up`, `down`). User entries override shipped bindings for the same key and apply immediately when saved from the Keybindings page; external edits take effect on the next launch. If an existing `keybindings.json` cannot be read, contains invalid JSON, or is not a JSON object, omdsh emits a non-blocking startup notice and falls back to default shortcuts; unknown action IDs or invalid rows are ignored independently. All **38** valid action IDs:

| Action ID | Default key(s) | Accepted aliases | Action |
|---|---|---|---|
| `interrupt` | `escape` | — | Interrupt turn or leave current surface |
| `clear-composer` | `ctrl+c` | — | Clear draft or interrupt; press twice at idle to exit |
| `quit` | `ctrl+d` | — | Exit when the input box is empty |
| `suspend` | `ctrl+z` (POSIX only) | — | Suspend to background; unbound on Windows |
| `reset-display` | `alt+l` | — | Repaint terminal display |
| `external-editor` | `ctrl+x` / `ctrl+g` | — | Open prompt in external editor |
| `stash-draft` | `ctrl+s` | — | Stash or restore draft |
| `paste-clipboard` | `ctrl+v` / `cmd+v` (macOS) / `ctrl+alt+v` (Win/WSL) | — | Paste clipboard text or image |
| `expand-paste` | `alt+i` | — | Expand collapsed paste block |
| `preview-images` | `alt+m` | — | Preview draft or latest session image |
| `copy-prompt` | `alt+c` | — | Copy selection or current prompt |
| `copy-line` | `ctrl+alt+c` | — | Copy current line |
| `alternate-send` | `cmd+enter` / `ctrl+enter` (macOS) or `ctrl+enter` | `super+enter` (non-macOS) | Send with alternate busy behavior |
| `follow-up` | `alt+enter` (or `ctrl+q` on Win/WSL) | `alt+enter` on Win/WSL | Queue draft for next turn |
| `dequeue` | `alt+up` | — | Recall latest queued message |
| `steer-turn` | `alt+s` | — | Steer the active turn’s next step |
| `manage-goal` | `alt+g` | — | Manage the current goal |
| `manage-timeline` | `alt+t` | — | Open the Timeline task tree |
| `manage-queue` | `alt+q` | — | Manage queued messages |
| `retry` | `alt+r` | — | Continue failed generation when empty |
| `select-model` | `ctrl+l` | — | Choose model and reasoning effort |
| `cycle-model-forward` | `ctrl+p` | — | Next favorite model |
| `cycle-model-backward` | `ctrl+shift+p` (or `alt+p` on Win/WSL) | `alt+p` (or `ctrl+shift+p` on Win/WSL) | Previous favorite model |
| `cycle-thinking` | `shift+tab` | `ctrl+shift+t` | Cycle reasoning effort |
| `toggle-thinking` | `ctrl+t` | — | Show or hide thinking globally |
| `tool-actions` | `alt+a` | — | Open actions for current tool |
| `quote-selection` | `alt+y` | — | Quote selected text into input box |
| `toggle-tools` | `ctrl+o` | — | Browse thinking and tool calls |
| `toggle-tool-details` | `alt+o` | — | Toggle full tool inputs and results for current turn |
| `review-changes` | `alt+v` | — | Preview files declared by current tool |
| `search-history` | `ctrl+r` | — | Search prompt history |
| `search-transcript` | `ctrl+shift+f` | `ctrl+f` (ignored when the composer has content) | Search current transcript |
| `scroll-page-up` | `pageup` | — | Scroll up one page |
| `scroll-page-down` | `pagedown` | — | Scroll down one page |
| `scroll-fast-up` | `shift+up` | — | Fast-scroll up |
| `scroll-fast-down` | `shift+down` | — | Fast-scroll down |
| `previous-turn` | `ctrl+shift+up` | — | Jump to previous prompt |
| `next-turn` | `ctrl+shift+down` | — | Jump to next prompt |

## Related

- [Commands](commands.md) — full slash-command and reader reference
- [Settings](settings.md) — mouse, theme, notifications, status line, and save locations
- [Troubleshooting](troubleshooting.md) — macOS Option keys, newlines, and tmux tips
