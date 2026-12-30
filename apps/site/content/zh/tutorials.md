---
description: 按任务导读循序渐进地掌握 omdsh 的日常编程、长任务控制、多智能体协作、长会话恢复与扩展能力，并链接完整功能地图与参考页。
---

# 教程导读

omdsh 是一个运行在终端里的编程助手。你在底部输入框里描述任务，它会读取项目、修改代码、执行命令，并把过程以清晰可读的方式呈现在终端里。

这套教程是文档中的**引导层**：每篇带你按真实使用顺序跑通一个工作流。想了解完整能力地图、边界和各项能力如何配合，请看[功能地图与概览](features.md)；需要查某个命令、快捷键、字段或默认值时，请跳到链接的参考页。你不需要一口气全部读完——按当前需要挑选章节即可。

## 按任务查找

| 我想做什么 | 对应教程 | 详细参考 |
|---|---|---|
| 完成第一次安装、登录、改动与 Diff 验收 | [快速上手：完成第一个改动](tutorials/first-task.md) | [命令参考](commands.md)、[快捷键与鼠标](keyboard.md) |
| 调主题、界面与回复语言、状态栏、通知、编辑器与模型 | [调好终端与模型偏好](tutorials/environment.md) | [设置](settings.md) |
| 精准提供上下文、附加文件、跑 Shell 快捷命令与旁路提问 | [精准上下文与快捷操作](tutorials/precise-context.md) | [命令参考](commands.md)、[上下文与保护机制](context.md) |
| 先制定计划，再排队、插话、设目标并跟进作业与定时提醒 | [掌控长任务与后台作业](tutorials/guide-a-turn.md) | [命令参考](commands.md)、[权限与安全](permissions.md) |
| 把任务拆给子智能体或 Agent Teams 并行推进 | [多智能体协作与 Agent Teams](tutorials/multi-agent.md) | [子智能体与 Agent Teams](subagents.md) |
| 恢复会话、分支试方案、恢复文件、压缩与导出 | [管理长会话与安全回退](tutorials/long-session.md) | [会话与恢复](sessions.md)、[上下文与保护机制](context.md) |
| 用 Skills、MCP 或 LSP 扩展项目能力 | [用 Skills 与 MCP 扩展能力](tutorials/skills-and-mcp.md) | [Skills 与 MCP](skills-and-mcp.md)、[语言服务器](language-servers.md) |
| 安装插件与内置集成 | [安装插件与内置集成](tutorials/install-plugin.md) | [插件与集成](plugins.md) |
| 自己编写并发布插件包 | [开发者进阶：编写与发布插件](tutorials/write-a-plugin.md) | [插件开发内部机制](plugin-internals.md)、[架构概览](architecture.md) |

## 第一阶段：快速上手

开始前请准备 Node.js `^24.22.3 || >=26.13.1`（用 `node -v` 检查）、一个交互式终端，以及 DeepSeek 账户或 API Key。

| 教程 | 学完后你能做到 |
|---|---|
| [快速上手：完成第一个改动](tutorials/first-task.md) | 安装、登录、选模型，让助手读项目并完成一处小改动，理解权限确认与自动审查，并用 Changed 汇总与 `/diff` 验收。 |
| [调好终端与模型偏好](tutorials/environment.md) | 熟悉 `/settings` 四个标签页及其子页，调整主题、界面与回复语言、实时状态栏、通知、编辑器、常用模型和推理强度（默认顺手可跳过）。 |

## 第二阶段：日常高效编程

这一阶段覆盖真实开发中最常用的功能，帮你在复杂需求下始终握住方向盘。

| 教程 | 学完后你能做到 |
|---|---|
| [精准上下文与快捷操作](tutorials/precise-context.md) | 区分 `@文件`、`/attach`、`@历史会话` 与剪贴板粘贴截图；用 `!命令` 和 `!!命令` 使用持久 Shell；用 `/btw` 旁路查问题。 |
| [掌控长任务与后台作业](tutorials/guide-a-turn.md) | 用 `/plan` 先定方案再动手，学会在运行中排队、插话或打断，并用 Todo、`/goal`、`/jobs` 与 `/schedule` 跟进任务。 |
| [多智能体协作与 Agent Teams](tutorials/multi-agent.md) | 分清可续跑的内置子智能体、一次性隔离子智能体与 `/team` 共享任务板。 |
| [管理长会话与安全回退](tutorials/long-session.md) | 恢复历史会话、在会话树里开分支试方案、用文件恢复快照安全撤销改动，以及压缩与导出对话。 |

## 第三阶段：按需扩展项目

当你需要沉淀团队规范、连接外部系统或启用更多工具时，再看这两篇：

| 教程 | 学完后你能做到 |
|---|---|
| [用 Skills 与 MCP 扩展能力](tutorials/skills-and-mcp.md) | 看懂 Skills、MCP、LSP、插件怎么选；写一个免重启刷新的项目 Skill，并在 `/mcp` 中免重启接入外部服务。 |
| [安装插件与内置集成](tutorials/install-plugin.md) | 在 `/plugins` 中浏览和安装第三方插件，配置 Git Worktree、自动审查与终端多路复用位置上下文。 |

如果需要代码跳转和引用查找，可以直接阅读[语言服务器（LSP）](language-servers.md)。

## 第四阶段：开发者进阶

如果你希望自己为团队或社区编写新命令、新工具或新模型服务商扩展：

| 教程 | 学完后你能做到 |
|---|---|
| [开发者进阶：编写与发布插件](tutorials/write-a-plugin.md) | 借助 `/agent creator` 或脚手架从零编写插件包，在本地安装调试并准备发布。 |

## 功能地图与参考页

教程教你怎么做；下面的页面回答“有哪些能力、边界在哪里、具体由哪个按键或字段控制”。先看[功能地图与概览](features.md)了解完整能力地图，再看[上下文与保护机制](context.md)了解模型每次请求能看到什么。

| 主题 | 参考页 |
|---|---|
| 斜杠命令、快捷键与鼠标 | [命令参考](commands.md)、[快捷键与鼠标](keyboard.md) |
| 设置项、保存位置与生效时机 | [设置](settings.md) |
| 权限级别、审批、自动审查与凭据安全 | [权限与安全](permissions.md) |
| 会话存储、分支、队列恢复、快照与归档 | [会话与恢复](sessions.md) |
| 提示上下文、动态注入与压缩保护 | [上下文与保护机制](context.md) |
| 状态栏、`/context`、`/trajectory` 与 `/diff` | [状态与诊断](observability.md) |
| 内置工具、预设与 PTC | [内置工具与预设](tools.md) |
| 子智能体、Agent Teams、限制与 `interrupt_agent` | [子智能体与 Agent Teams](subagents.md) |
| Skills、MCP 服务器、OAuth 与全部状态 | [Skills 与 MCP](skills-and-mcp.md) |
| 语言服务器与 `lsp.json` | [语言服务器（LSP）](language-servers.md) |
| 插件、扩展包、连接器与内置集成 | [插件与集成](plugins.md) |
| 插件开发、组合与架构 | [插件开发内部机制](plugin-internals.md)、[架构概览](architecture.md) |
| 脚本、CI、`omdsh doctor` 与环境变量 | [命令行与脚本模式](cli.md) |
| 启动、登录、密钥、鼠标与 MCP 故障处理 | [故障排查](troubleshooting.md) |

在 omdsh 里，随时输入 `/help` 搜索命令，输入 `/help full` 查看当前生效的全部快捷键，输入 `/changelog` 查看近期更新。
