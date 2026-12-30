---
description: 全面理解 omdsh 的每一项功能——日常输入、会话恢复、长任务、权限、上下文、扩展、诊断与命令行自动化。
---

# 功能全览

omdsh 是基于 DeepSeek Harness 构建的终端编程助手。本页说明**每项功能做什么、为什么存在、从哪里使用、有哪些边界**，并链接到更详细的参考页。想整体理解产品时读这一页；需要精确的按键、字段或命令形式时进入对应参考页。

## 功能地图

| 领域 | 包含什么 | 详细参考 |
|---|---|---|
| 日常对话 | 流式回复、思考与工具卡、工作步骤折叠、模型与推理强度、提示词历史、草稿 | [设置](settings.md)、[快捷键与鼠标](keyboard.md)、[命令参考](commands.md) |
| 输入与附件 | `@` 引用、`/attach`、剪贴板图片、`!命令` / `!!命令`、`/btw` 旁路提问 | [精准上下文与快捷操作](tutorials/precise-context.md) |
| 会话与恢复 | 持久日志、会话库、会话树分支、文件恢复快照、排队与插话、导出 | [会话与恢复](sessions.md) |
| 长任务 | Todo、Plan 模式、Goal、后台任务、持久终端、定时提醒、Timeline | [命令参考](commands.md)、[掌控长任务与后台作业](tutorials/guide-a-turn.md) |
| 权限与安全 | 访问级别、沙箱、Auto review、审批卡片、记忆规则、附加工作区目录 | [权限与安全](permissions.md) |
| 子智能体与团队 | 三种委派方式、子智能体名册、Agent Teams 共享任务板、Git Worktree | [子智能体与团队协作](subagents.md) |
| 上下文与保护 | 指令、动态上下文注入、会话历史工具、重复工具提醒、压缩与剪裁 | [上下文与提示保护](context.md) |
| 工具与执行 | 内置工具、预设、PTC 程序化调用、Shell 与终端、网页、LSP、MCP、电脑操作 | [内置工具与预设](tools.md) |
| 扩展 | Skills、MCP 服务器、LSP 服务器、插件、bundle、连接器、可选集成 | [Skills 与 MCP](skills-and-mcp.md)、[插件与内置集成](plugins.md) |
| 诊断与终端 | 状态栏、`/context`、`/trajectory`、`/diff`、通知、主题、数学与 Mermaid、终端状态 | [状态与诊断](observability.md)、[设置](settings.md) |
| 自动化 | CLI 参数、`omdsh doctor`、`omdsh exec --json`、插件 CLI、Shell 补全、环境变量 | [命令行与脚本模式](cli.md) |

## 1. 日常对话与输入

### 回复渲染与工作步骤折叠

助手回复以 Markdown、代码块、表格和适合终端的排版流式显示。思考内容和工具调用默认显示为紧凑、可折叠的行；完成的回合可以折叠过程，同时保留回复和错误。在 `/settings` → **常规 → 会话偏好** 中可以调整 **工作步骤展示**、**工作步骤收起时机**、**收起后显示的回复**、**性能与用量**（每回合 Token 用量）和 **文件变更摘要**。按 `Ctrl+O` 浏览回合详情，`Alt+O` 展开完整工具输入/结果，`Ctrl+T` 切换思考内容显示。

### 模型、账户与推理强度

运行 `/login` 可登录 DeepSeek 账户、保存内置服务商的 API Key 或添加自定义模型服务商。`/model` 切换保存的默认模型；加上 `--session` 或按 `Ctrl+D` 只改变当前会话。用 `/model favorite` 维护收藏列表并用 `Ctrl+P` / `Alt+P` 轮换，或用 `Shift+Tab` 切换推理强度。`/settings` → **模型** 还可以配置用于会话标题、Timeline 报告、翻译和 Auto review 等后台任务的 **辅助模型**，以及端点、协议、模型元数据和 `pi-ai` 兼容性覆盖。

### 引用、附件与旁路提问

- **`@` 引用：** 输入 `@` 可补全工作区路径（包括 `./` 与 `~`）、历史会话和插件。回复中的文件路径以及 `#L` / `:line` 定位是可点击预览。文件引用是给模型的引导，不是安全边界——工具仍受[权限](permissions.md)约束。
- **附件与图片：** 用 `/attach <path>` 暂存文件；不带参数的 `/attach` 会列出本会话全部附件并预览图片。可以从剪贴板粘贴截图，或随消息附带图片。图片准入上限为单图 50 MiB（每条消息最多 20 张、合计 200 MiB），按 2048×2048 总像素预算归一化存储并目标 4 MiB，各模型路由再应用自己的请求预算；预览解码支持 PNG、JPEG、WebP、GIF，上限 32 MiB / 40 MP。按 `Alt+M` 预览草稿图片。
- **快捷 Shell：** 在空输入行以 `!command` 在当前活跃会话的持久 Shell 中运行命令，输出只留在本地；用 `!!command` 则会在命令完成后把输出共享给模型。两者都遵守当前访问级别，并在活跃会话或权限范围切换时重置。
- **旁路提问（`/btw`）：** 在不打断、不污染主对话的前提下，对已提交对话做只读提问。`/btw` 使用当前模型与推理强度、不带工具、输出上限 8,192 Token，在独立的持久旁路会话中运行，并支持继续追问。

## 2. 会话、记忆与恢复

### 持久会话与会话库

每次对话都持久保存在本地日志中。`/resume` 打开按当前工作目录限定的会话库，支持对标题、提问、回复、思考和工具调用做全文搜索（SQLite trigram 索引支持 CJK 与子串查询）。会话库可以置顶、重命名、归档、恢复和批量归档；`/resume <session-id>` 可以直接打开其他目录下的会话。

### 会话树与分支

在空输入框连按两次 `Esc` 打开会话树。可以浏览分支、过滤节点、添加本地标签、在某回合前创建分支（恢复该回合原始提问和附件），或从某个分支继续。分支只改变对话历史；[文件恢复快照](sessions.md) 另行负责还原文件。

### 恢复：快照与变更记录的区别

| 功能 | 默认 | 目的 | 限制与边界 |
|---|---|---|---|
| **记录文件变更** | 开 | 记录每回合改动文件和 Git 工作树对比，用于转录里的 **Changed** 摘要和 `/diff turn` | 是审阅辅助，不是恢复机制；关闭后跳过后续回合的 Git 快照 |
| **文件恢复快照** | 关 | 在每回合前后保存真实文件内容，可在会话树中按 `Alt+R` 恢复文件 | 下一回合生效；只读模式禁止；检测到后续改动会保留冲突并生成备份；单文件超过 128 MiB、快照超过 1 GiB 或工作区超过 10,000 项时跳过 |

文件恢复数据位于 `$OMDSH_HOME/omdsh/file-recovery/`，不会进入导出，也不会自动清理。

### 失败恢复、排队与草稿

- **`/continue`** 在瞬时失败（限流、服务端错误、超时、传输错误、空响应或流关闭）后继续生成，不会重发你的提问。**`/retry`** 会带上原始文本和附件重新发送上一条人类提问。手动中断不算瞬时失败。
- **运行中排队或插话：** `Alt+S` 在不中止正在运行工具的情况下，于下一个模型步骤前注入插话；`Alt+Enter`（Windows/WSL 为 `Ctrl+Q`）把后续消息排队到下一回合。可在 `/settings` → **终端 → 输入 → 忙碌时的发送行为** 更改默认的忙碌 `Enter` 行为。`/queue` 管理这两类消息；切换会话时，已接收条目可能保留为 **Recovered** 条目，需要用 `/queue resume` 确认发送。
- **草稿：** 未发送的文字、光标位置、折叠的粘贴内容和附件按会话（包括每个子智能体）自动保存，发送或放弃时清除。草稿不会进入归档。
- **清屏、压缩或重新开始：** `/clear` 只清空当前可见转录并插入分隔线，**不会**清除模型上下文，也不会擦除终端原生滚动历史。`/compact` 在同一会话中压缩较早的上下文。`/new` 开启全新会话。

### 便携导出

`/export` 可导出 Markdown 或 HTML；`/export archive [path]` 生成 ZIP，包含逻辑会话 JSONL、子智能体日志、校验过的原始图片/文件附件和 `manifest.json`。归档不脱敏、不覆盖已有文件、不包含文件恢复快照和草稿，主要用于备份与检查，不支持自动导回。详见[会话与恢复](sessions.md)。

## 3. 长任务与自动化

- **Todo 与 Plan 模式：** 模型用 Todo 清单跟踪多步骤工作。`/plan` 进入 Plan 模式，助手只调研不修改，通过 `exit_plan_mode` 提交可审阅的方案。选择 **批准** 离开 Plan 模式并实施；选择 **继续规划** 提交修改意见。按 Esc 关闭审阅只结束当前回合，Plan 模式仍然保持。`/plans` 可重新打开已提交方案。Plan 模式与[访问权限](permissions.md)相互独立。
- **Goal（`/goal`、`Alt+G`）：** 跟踪跨回合目标，支持自动继续、暂停/恢复和清除。重启并恢复会话后，活跃 Goal 会停在 **Goal 等待**，直到你明确授权继续。可从输入框上方、`/goal` 或 **常规 → 当前目标** 管理。
- **后台任务（`/jobs`）：** 后台运行中的命令会出现在 `/jobs`，支持实时输出（每个视图约 256 KiB / 10,000 行），查看不会干扰模型自己的输出读取，停止需要确认。模型通过 `job_list`、`job_output` 和 `job_kill` 管理。
- **持久终端：** `terminal_open` / `terminal_send` / `terminal_read` / `terminal_signal` / `terminal_close` 工具族在步骤之间保留交互状态，适合 REPL、调试器和长期 Shell。一次性 `bash` / `pwsh` 仍是有限命令的默认选择。
- **定时提醒（`/schedule`）：** 支持 `after`、`every`（最小 60 秒）、`daily`、`weekly`、`cron`、`at` 规则；可编辑、暂停/恢复、删除、立即运行并查看投递历史。投递目标包括当前会话、复用同一个新会话、每次运行新建会话。冷会话可在后台恢复以投递提醒。投递回执只确认进入收件箱，不代表模型已完成。
- **Timeline（可选）：** 默认关闭。开启 **Timeline 任务树（实验性）** 后可用 Timeline 进度条、`Alt+T` / 裸 `/timeline` 任务树面板、报告与检查点导入导出；定时报告生成仍保持关闭，需在插件设置中启用。
- **通知与进度：** 长任务在未聚焦时完成，或需要审批时，可触发终端通知；兼容终端与 Herdr 通过 **终端标题** 和 **终端状态** 接收生命周期/进度更新。详见[设置](settings.md)。

## 4. 权限、审批与安全

每个会话都有由 `/permission` 管理的明确**访问级别**：**只读**、**工作区写入**（默认）、**完全访问**以及仅当前会话的 **Auto review**。文件工具与 Shell 共享同一个沙箱边界；超出边界的命令和修改会弹出带警告边框的审批卡，显示精确动作和原因。记住的允许/拒绝规则要求六个字段完全匹配（工具、完整参数、当前目录、原始工作区、访问级别、原因），存放在 `$OMDSH_HOME/omdsh/approval-rules/`，不能扩大沙箱或覆盖硬限制。`/env dirs` 可添加额外工作区目录，在“工作区写入”下下一回合起可见且可写。

**Auto review** 是内置 Auto review 集成提供的会话级选项：执行工具前由辅助模型审查该调用，发现风险时询问你。它会增加延迟和 Token 消耗；PTC `run_code` 内部直接产生的副作用不经过内部工具审查。**电脑操作**（macOS/Windows，默认关闭）有按应用与系统输入的审批策略、首次使用说明，以及可被 `Ctrl+T` 暂停的 30 秒倒计时。

**凭据不是加密存储：** 保存的 API Key 和凭据引用位于本地 YAML 文件，仅当前系统用户可读（POSIX `0600`），而 Agent 以同一用户运行。请把本地文件访问权限视为密钥访问权限；环境变量提供的凭据与 `/logout` 行为见[权限与安全](permissions.md)。

## 5. 子智能体与团队

主智能体可通过 **`subagent`**（进程内全新子智能体）、**`subagent_fork`**（进程内继承父级已提交历史）或 **`subagent_isolated`**（一次性隔离 ACP 子进程）委派工作。进程内子智能体可继续追问、可切进去查看；隔离子智能体独立运行，不能插话或追问，也没有本地转录。输入框上方会显示子智能体名册（名称与状态）；在空输入框按 `↓` 再按 `Enter` 打开进程内子智能体，按 `Esc` 返回。外部子智能体只打印状态/活动，而不是转录。追问只接受文字和图片；多个子智能体的审批会依次排队。

**Agent Teams** 通过 `/team on` 按会话开启：向根智能体和可继续子智能体暴露 `team_task_*` 工具，背后是 CAS 共享任务板（最多 256 个任务），并显示 `writeScopes` 重叠警告。重叠警告只是提示而非强制锁；除非用 Git Worktree 隔离，否则智能体共享同一个 checkout。深度、并发（默认 8）、默认子智能体模型和允许模型列表位于 **插件 → Agents → 子智能体**。

**Git Worktree** 让会话通过 `/worktree` 以及 `enter_worktree` / `exit_worktree` 工具在独立 checkout 中工作；默认归档时保留 worktree（**归档时保留 worktree**）。**Forge PR/MR 集成**为可选功能，默认关闭，通过 `gh` 或 `glab` 提供 `/pr` / `/mr` 来查看和操作合并请求。

## 6. 工具、上下文与模型行为

内置工具覆盖文件与搜索、沙箱 Shell、持久终端、网页搜索/抓取、规划与 Todo、Goal、定时提醒、后台任务、Skills、子智能体、团队、交付物（`present`）、用户提问、会话历史、Worktree 以及可选电脑操作。`/tools` 可搜索当前智能体实际可见的工具目录。四个预设决定工具组合：**Standard**（完整日常编程工具）、**PTC**（`run_code` 加生成式工具 SDK）、**Minimal**（持久 Shell + `str_replace_editor`）和 **Creator**（插件作者工具与技能）。完整目录见[内置工具与预设](tools.md)。

除工具调用外，omdsh 还会注入有边界的上下文和保护机制：仓库指令（`AGENTS.md` / `CLAUDE.md`，上限 64 KiB）、工作目录上下文、时钟读数、tmux/Herdr/Zellij 多路复用位置上下文、`@` 引用、会话历史工具以及建议性的重复工具提醒。过大的工具输出会溢出到文件，上下文溢出时裁剪旧工具结果并卸载旧图片，`/compact` 可总结历史。模型实际看到的完整图景见[上下文与提示保护](context.md)。

## 7. 扩展与集成

- **Skills：** 可复用指令放在项目 `.dsh/skills/` 和用户 `$OMDSH_HOME/skills/` 下的 `SKILL.md`，同时发现 `.agents/skills` 与内置 Skills。输入 `/<skill-name>` 可手动调用；除非设置 `disable-model-invocation: true`，模型也能自动加载匹配的 Skill；设置 `user-invocable: false` 可隐藏斜杠命令。文件修改无需重启即可刷新。
- **MCP 服务器：** 通过 `/mcp` 实时管理（stdio 或 streamable HTTP，支持 probe、重启、启停、移除、OAuth 授权/登出），或提交静态 `.dsh/mcp.json` / `$OMDSH_HOME/mcp.json`。连接后的工具名为 `mcp__<server>__<tool>`；资源通过 `mcp-resources` 工具使用。八个状态包括 `connected`、`connecting`、`waiting-credentials`、`waiting-authorization`、`reconnecting`、`disabled`、`closed`、`failed`。
- **LSP：** 在 `lsp.json` 配置本地语言服务器后开放只读 `lsp` 工具，提供 `goToDefinition`、`findReferences`、`goToImplementation` 和 `hover`。
- **插件与集成：** `/plugins` 管理 **Bundles**、**Connectors**、**Plugin entries**、**Configure plugins**、**Install bundle** 和 Creator。内置集成包括 Git Worktree、Auto review 与终端多路复用位置上下文；可选开关包括记录文件变更、会话历史工具、重复工具提醒、Forge PR/MR、Timeline 和电脑操作。详见[插件与内置集成](plugins.md)。

## 8. 诊断与终端体验

- **实时状态栏：** 默认两行——第一行显示模型/推理强度/会话与工作区/Git；第二行按终端宽度显示上下文占用、缓存命中率、速度等指标。`minimal` 显示上下文与缓存；`standard` 增加速度/延迟；`verbose` 使用完整标签并在第二行完整时增加时长与回合数第三行。可在 **终端 → 状态栏** 中实时自定义项目。
- **`/context`、`/trajectory` 与 `/diff`：** `/context` 展示占用、估算的提示词构成与会话统计，并提供 Details、复制会话 ID、Compact 操作。`/trajectory` 查看回合、步骤、工具调用和子智能体，支持解码输入/结果、按最慢排序、过滤错误/警告/重试和搜索。`/diff` 审阅 Git 范围与保存的回合差异，支持跳 hunk、搜索和引用到输入框。
- **终端呈现：** 主题（深色/浅色/跟随系统）、颜色、动画、数学渲染、Mermaid 图、思考内容可见性、终端标题/状态、外部编辑器、自定义快捷键、鼠标模式、粘贴保护、选中即复制、更新检查和版本说明都在 `/settings` → **终端** 中配置。
- **诊断与恢复：** `omdsh doctor` 执行只读环境检查；`/plugins` 与 `/mcp` 显示加载和连接诊断；插件日志位于 `$OMDSH_HOME/omdsh/logs/omdsh.log`。详见[故障排查](troubleshooting.md)。

## 9. 命令行与自动化

运行 `omdsh` 进入 TUI，可用位置参数直接提交首条消息，`--resume <id>` 恢复指定会话，`--dump-config` 查看组合后的配置树。`omdsh doctor [--json]` 在不启动插件、不发送请求的情况下检查本地环境。`omdsh exec --json` 以非交互方式运行一次提示词并输出 NDJSON 事件流，适合脚本和 CI；需要人工输入时以退出码 3 结束，不会伪造回答。`omdsh plugin add|update|remove|list` 包装 Profile 插件管理，`omdsh completions bash|zsh|fish` 输出 Shell 补全。没有 TTY 时，普通 `omdsh` 回退到行模式输出。详见[命令行与脚本模式](cli.md)。

## 10. 设置与数据

`/settings` 有四个顶层标签——**常规**、**模型**、**插件**、**终端**——支持实时搜索、行内编辑、多字段表单、`Ctrl+R` 恢复继承值和冲突安全的草稿合并。设置保存在 `$OMDSH_HOME/profiles/omdsh/cordis.patch.yml`；快捷键、模型收藏、会话库元数据、草稿、提示词历史、恢复快照、审批规则和日志位于 `$OMDSH_HOME` 下的独立文件。配置层次与完整存储地图见[设置](settings.md)、[会话与恢复](sessions.md)与[架构概览](architecture.md)。

## 相关

- [命令参考](commands.md) —— 所有斜杠命令与子命令形式
- [快捷键与鼠标](keyboard.md) —— 快捷键、面板与自定义键位
- [会话与恢复](sessions.md) —— 日志、分支、快照、队列与归档
- [上下文与提示保护](context.md) —— 模型看到什么，以及超限上下文如何被保护
- [内置工具与预设](tools.md) —— 完整工具目录与预设差异
- [设置](settings.md) —— 每一项用户设置
