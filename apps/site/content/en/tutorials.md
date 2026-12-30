---
description: Learn omdsh step by step with task-based guides, then use the feature map and reference pages for complete details.
---

# Tutorials

omdsh is a coding agent that lives in your terminal. You describe a task in the input box at the bottom; it reads your codebase, edits files, runs commands, and shows its work in a clean, readable layout.

These tutorials are the guided layer of the documentation: each page walks through one real workflow, in the order you grow into the tool. For the full capability map, boundaries, and how features fit together, see the [Feature overview](features.md). When you need every command, key, field, or default, follow the linked reference page. You do not need to read everything up front—pick up each guide when you need it.

## Start by task

| What you want to do | Tutorial | Detailed reference |
|---|---|---|
| Complete a first install, sign-in, edit, and diff review | [Complete your first change](tutorials/first-task.md) | [Commands](commands.md), [Keyboard and mouse](keyboard.md) |
| Tune theme, language, status line, notifications, editor, and models | [Tune your terminal and models](tutorials/environment.md) | [Settings](settings.md) |
| Give precise context, attach files, run Shell shortcuts, and ask side questions | [Give precise context and quick inputs](tutorials/precise-context.md) | [Commands](commands.md), [Context and safeguards](context.md) |
| Plan, queue, steer, set goals, and track jobs or reminders | [Steer long tasks and background work](tutorials/guide-a-turn.md) | [Commands](commands.md), [Permissions and safety](permissions.md) |
| Split work across subagents or Agent Teams | [Subagents and Agent Teams](tutorials/multi-agent.md) | [Subagents and Agent Teams](subagents.md) |
| Resume sessions, branch, recover files, compact, and export | [Manage long sessions and recover files](tutorials/long-session.md) | [Sessions and recovery](sessions.md), [Context and safeguards](context.md) |
| Add Skills, MCP servers, or LSP code navigation | [Extend projects with Skills and MCP](tutorials/skills-and-mcp.md) | [Skills and MCP](skills-and-mcp.md), [Language servers](language-servers.md) |
| Install plugins and bundled integrations | [Install plugins and built-in integrations](tutorials/install-plugin.md) | [Plugins and integrations](plugins.md) |
| Author your own plugin package | [Write and publish a plugin](tutorials/write-a-plugin.md) | [Plugin internals](plugin-internals.md), [Architecture](architecture.md) |

## Stage 1: Get started

Before you begin, have Node.js `^24.22.3 || >=26.13.1` (check with `node -v`), an interactive terminal, and a DeepSeek account or API key ready.

| Tutorial | What you will accomplish |
|---|---|
| [Complete your first change](tutorials/first-task.md) | Install, sign in, pick a model, inspect a project, make a small edit, understand permissions and Auto review, and verify the change with the Changed summary and `/diff`. |
| [Tune your terminal and models](tutorials/environment.md) | Adjust the four `/settings` tabs, theme, UI and response languages, live status line, notifications, editor, favorite models, and reasoning effort (optional if defaults feel right). |

## Stage 2: Everyday coding workflows

These four guides cover the controls that keep you in the driver’s seat during real development work.

| Tutorial | What you will accomplish |
|---|---|
| [Give precise context and quick inputs](tutorials/precise-context.md) | Choose between `@file`, `/attach`, `@session`, and clipboard-pasted screenshots; run persistent shell commands with `!cmd` and `!!cmd`; ask side questions with `/btw`. |
| [Steer long tasks and background work](tutorials/guide-a-turn.md) | Shape plans with `/plan`, choose between queueing, steering, and interrupting mid-turn, and track work with Todos, `/goal`, `/jobs`, and `/schedule`. |
| [Subagents and Agent Teams](tutorials/multi-agent.md) | Understand continuable in-process subagents, one-shot isolated children, and `/team` shared task boards. |
| [Manage long sessions and recover files](tutorials/long-session.md) | Resume sessions, branch in the session tree, restore file snapshots with `Alt+R`, and compact or export long histories. |

## Stage 3: Extend your project

Read these when you want reusable team conventions, external tools, or extra capabilities.

| Tutorial | What you will accomplish |
|---|---|
| [Extend projects with Skills and MCP](tutorials/skills-and-mcp.md) | Understand when to choose Skills, MCP, LSP, or plugins; create a project Skill that refreshes without a restart and add an MCP server live in `/mcp`. |
| [Install plugins and built-in integrations](tutorials/install-plugin.md) | Browse and install plugins in `/plugins`, and configure Git Worktree, Auto review, and multiplexer location context integrations. |

If you want accurate go-to-definition and symbol references, see [Language servers](language-servers.md).

## Stage 4: Build your own plugin

When you want to author custom commands, tools, or provider extensions for your team or the community:

| Tutorial | What you will accomplish |
|---|---|
| [Write and publish a plugin](tutorials/write-a-plugin.md) | Build a plugin package from scratch (or with `/agent creator`), test it locally, and prepare it for publishing. |

## Feature map and reference pages

The tutorials teach workflows; these pages answer “what exists, what are the limits, and which exact key or field controls it?” Start with [Feature overview](features.md) for the capability map and [Context and safeguards](context.md) for what the model sees on each request.

| Area | Reference |
|---|---|
| Commands, keyboard, and mouse | [Commands](commands.md), [Keyboard and mouse](keyboard.md) |
| Preferences, save locations, and apply timing | [Settings](settings.md) |
| Permission levels, approvals, Auto review, and credential safety | [Permissions and safety](permissions.md) |
| Session storage, branching, queue recovery, snapshots, and archives | [Sessions and recovery](sessions.md) |
| Prompt context, injections, and compaction safeguards | [Context and safeguards](context.md) |
| Status footer, `/context`, `/trajectory`, and `/diff` | [Status and diagnostics](observability.md) |
| Built-in tools, presets, and PTC | [Tools and presets](tools.md) |
| Subagents, Agent Teams, limits, and `interrupt_agent` | [Subagents and Agent Teams](subagents.md) |
| Skills, MCP servers, OAuth, and states | [Skills and MCP](skills-and-mcp.md) |
| Language servers and `lsp.json` | [Language servers](language-servers.md) |
| Plugins, bundles, connectors, and integrations | [Plugins and integrations](plugins.md) |
| Plugin authoring, composition, and architecture | [Plugin internals](plugin-internals.md), [Architecture](architecture.md) |
| Scripts, CI, `omdsh doctor`, and environment variables | [Command line](cli.md) |
| Startup, sign-in, key, mouse, and MCP fixes | [Troubleshooting](troubleshooting.md) |

Inside omdsh, run `/help` to search commands, `/help full` to inspect your active shortcuts, and `/changelog` for recent release notes.
