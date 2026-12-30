---
description: 对比 Standard、PTC、Minimal、Creator 四种 Agent 预设，查阅每个内置工具的准确名称与用途，并管理可选工具开关。
---

# 内置工具与预设

运行 `/tools` 可以打开当前会话直接可见工具的可搜索列表，并阅读每个工具的完整说明；非交互文本模式会把同一目录打印成表格。当前生效的工具集由会话的 **Agent 预设**、已挂载的内置插件、可选功能、已配置的 MCP 服务器和已配置的语言服务器共同决定。

## 四种 Agent 预设怎么选

在空白会话上，或在尚未记录预设的恢复会话下一回合开始前，可以用 `/agent` 切换预设。新会话的默认预设位于 `/settings` → **`常规` → `会话控制` → `新会话默认预设`**。一旦某个回合在已记录预设的情况下运行过，该会话的预设就会锁定，以保持模型工具历史一致；随时运行 `/agent inspect [preset-id]` 可以查看声明与实际保留的组件组合。

| 预设 | 定位 | 包含的工具 | 适用场景 |
|---|---|---|---|
| **`Standard`**（默认） | 全功能日常编程助手 | 下方列出的共享工具目录：文件读写搜索与图片读取、一次性 Shell、持久终端、技能、网页搜索/抓取、Todo、计划模式、长期目标、后台任务、定时提醒、用户提问、交付物、会话历史、子智能体及控制工具、启用后的 Agent Teams、启用内置 Worktree 集成后的工作树工具、MCP 工具、按条件挂载的 LSP，以及启用后的电脑操作工具 | 日常开发、调试与重构 |
| **`PTC`**（`code`） | 程序化工具编排 | PTC 根注册表，唯一可直接调用的工具是 **`run_code`**；会话可见的其他工具会生成 TypeScript SDK（`tools.name(args)`）并在 `run_code` 内调用，运行在按 Agent 保持的持久内存 scoped REPL 中 | 在一个程序里批量完成多次读取、过滤或检查，减少模型往返 |
| **`Minimal`** | 极简双工具模式 | 只有两个工具：持久 Shell（`shell` 别名在 macOS/Linux 解析为 **`bash`**，在 Windows 解析为 **`pwsh`**，单条命令超时 300 秒）和 **`str_replace_editor`** | 极低上下文预算或极简基线对比 |
| **`Creator`**（`cordis`） | 插件作者开发模式 | 共享工具目录，加上内置作者技能（`dsh-doc` 与 `dsh-upgrade-plugin`）、只读运行时检查（`cordis_inspect`）和配置档案管理（`plugin_manager`） | 用 `/agent creator` 编写或调试 omdsh 插件，不改变默认预设 |

### PTC 的工作方式

`PTC` 在预设自身作用域挂载 `@deepseek-ai/dsh-tool-registry-ptc`。模型看到 `run_code` 的 schema，以及该作用域内每个可见工具对应的生成 TypeScript SDK 声明，并在程序里通过 `await tools.name(args)` 调用。`run_code` 需要必填的 `code` 与 `description`，运行时支持时还接受可选的 `timeoutMs` 与沙箱提权字段。Node 运行时是持久 scoped REPL：在当前存活 Agent 的进程生命周期内，顶层变量、函数和导入模块会跨 `run_code` 调用与回合保留；但内存从不写入磁盘，重启、Agent 释放、运行时卸载、权限或工作区变更、重置失败都会清空。不支持顶层 `return`；使用 `inspect(...values)` 显示选中的文本和图片，调用工具必须 `await`。嵌套调用失败会以 `ToolCallError` 拒绝。omdsh 把 PTC 运行时默认超时固定为 180 秒（上限 600 秒），并保留注册表默认的每运行分钟 1,024 次嵌套工具调用上限和 10 个并行安全子调用上限。生成的 SDK 和 `inspect` 结果都是程序内绑定：只有 `run_code` 可直接由模型调用，PTC 会话中的 `/tools` 也只列出 `run_code`。

### Minimal 的差异

`Minimal` 挂载自己隔离的持久 Shell 组，并通过工具限制只保留 `shell` 与 `str_replace_editor`。它的 persona 是完整覆盖模式，会抑制普通提示词 section 与运行时上下文。持久 Shell 对同一个 Agent 跨调用保留 cwd、导出的变量、函数和后台任务，单条命令超时 300 秒；`str_replace_editor` 在绝对路径上提供 `view`、`create`、`str_replace`、`insert`。会话历史、定时提醒、长期目标、网页工具、子智能体、工作树与 MCP 工具都会被该限制隐藏。

## 完整内置工具参考

以下工具由随包产品组合挂载，并被 `Standard`、`PTC`（作为 SDK 绑定）和 `Creator` 共享，除非另有说明；`Minimal` 只保留上面的两个工具。准确 schema 可在 `/tools` 与 Harness 工具目录中查看。

### 文件与检索

| 工具 | 用途与备注 |
|---|---|
| `read` | 读取 UTF-8 文件，返回带行号内容；`offset` 从 1 开始，`limit` 默认且最大为 2,000 行。相对路径基于会话工作目录解析。 |
| `write` | 创建或完整替换 UTF-8 文件；遵守已挂载的文件系统观察策略与沙箱。 |
| `edit` | 对已有 UTF-8 文件做字面替换；除非 `replace_all` 为 true，否则要求唯一匹配。 |
| `apply_patch` | 用一个补丁添加、更新、删除或移动文件。先对整个补丁预检，再顺序提交；后续沙箱拒绝可能保留先前已执行的操作，并逐项报告状态。 |
| `read_image` | 将 PNG、JPEG、WebP 或 GIF 读取为图片；无扩展名路径按文件内容识别格式，大图会在下一次请求前缩放。需要附件存储与接受图片输入的模型路由。 |
| `str_replace_editor` | 独立编辑器，在绝对路径上提供 `view`、`create`、`str_replace`、`insert` 命令；`view` 显示带行号文件内容或浅层目录列表，`str_replace` 要求唯一字面匹配，写操作遵守文件系统观察与沙箱策略。它也是 Minimal 保留的编辑器。 |
| `glob` | 按 glob 模式查找文件（不返回目录），包含隐藏和忽略文件但排除 VCS 元数据；结果按修改时间排序，内联上限 100 条，超出时溢出保存完整列表。 |
| `grep` | 使用 ripgrep 正则搜索文件内容，按文件分组并带行号，内联上限 250 条，超出时溢出保存完整匹配列表。`include` 只接受一个正向 glob。 |

文件与检索工具遵守当前 `/permission` 模式与沙箱策略；超大输出会保留有界内联预览并提供取回信息。详见[权限与安全](permissions.md)。

### Shell、持久终端与后台任务

| 工具 | 用途与备注 |
|---|---|
| `bash`（POSIX）/ `pwsh`（Windows） | 一次性平台 Shell。每次调用都会启动新 Shell，cwd、变量和函数不会保留，应改用 `workdir` 而不是 `cd`。随包默认超时 120 秒，可在 `/settings` → **`插件` → `工具` → `Shell`** 调整。长命令可用 `run_in_background: true` 运行；在 omdsh 中前台命令超时会转成后台任务。沙箱拒绝后可用更宽的 `sandbox_permissions` 与 `justification` 在同一回合重试一次，并由审批决定是否授予。 |
| `terminal_open` | 从已注册的后端类型创建按所有者隔离的持久终端会话，用于需要跨调用维持状态的 REPL 或交互式工作。 |
| `terminal_send` | 向持久终端发送文本，可选择提交回车，并等待提示符、stdin 等待、输出静默、超时或退出；`run_in_background: true` 返回任务 ID。 |
| `terminal_read` | 不发送输入，读取持久终端保留输出的有界分页。 |
| `terminal_signal` | 向终端前台进程组发送一个允许的信号。 |
| `terminal_close` | 关闭持久终端并等待其受管进程树结束。 |
| `terminal_list` | 列出当前 Agent 拥有的持久终端。 |
| `job_output` | 读取后台任务自上次读取以来的输出，或已结束的最终输出任务结果；`wait: true` 会阻塞到配置的超时。 |
| `job_list` | 列出当前 Agent 的后台任务及其 ID、类型和状态。 |
| `job_kill` | 请求取消正在运行的后台任务。 |

有界操作用一次性 Shell 或 `read`，只有需要交互式 stdin 或跨调用终端状态时才使用持久终端。在 `/jobs` 中查看任务不会消耗模型自己的任务输出游标。

### 技能、网页与语言服务器

| 工具 | 用途与备注 |
|---|---|
| `skill` | 按会话技能目录中的准确名称加载技能完整说明。用户可调用的技能也可直接输入 `/<skill-name>`。 |
| `web_search` | 搜索网页，返回可选摘要答案与来源 URL；默认使用 DeepSeek 托管搜索接口（`deepseek-search-api`）。 |
| `web_fetch` | 抓取 HTTP(S) URL 并返回解码后的文本；默认使用 DeepSeek 托管抓取接口（`deepseek-fetch-api`）。需要访问 `localhost` 或内网地址时，可在 `/settings` → **`插件` → `集成` → `网页搜索与抓取`** 将抓取后端改为 **`直接抓取`**（`http`）。 |
| `lsp` | 查询已配置的语言服务器，支持 `goToDefinition`、`findReferences`、`goToImplementation` 和 `hover`；`line` 与 `character` 是从 1 开始的 UTF-16 位置。只有 `lsp.json` 至少配置了一个启用服务器时才会挂载：读取用户 `$OMDSH_HOME/lsp.json` 与项目 `<repo>/.dsh/lsp.json`，同名项目条目覆盖用户条目；没有任何服务器时不挂载。详见[语言服务器（LSP）](language-servers.md)。 |

### 任务规划、长期目标、定时提醒、提问与交付物

| 工具 | 用途与备注 |
|---|---|
| `todo_write` | 用完整列表替换会话任务清单，没有局部更新；工作并行时可同时存在一个或多个 `in_progress` 条目。 |
| `exit_plan_mode` | 提交以 `#` 标题开头的完整 Markdown 计划供用户审核；只在计划模式激活时可用。用户可以批准（退出计划模式）或继续规划（反馈回到工具结果）。用 `/plan` 进入计划模式，随时用 `/plans` 重新打开已提交的计划。 |
| `get_goal` | 读取当前持久目标，包括准确的 id、revision、阶段、已运行轮数、轮数上限、阻塞原因与继续授权状态。 |
| `create_goal` | 根据直接的人类顶层请求创建长期目标，可设置 `max_goal_rounds`。 |
| `update_goal` | 以准确 revision 执行 `edit`、`pause`、`resume`、`complete` 或 `blocked` 的比较并交换更新。受人类授权与默认连续三轮阻塞规则约束；可与 `/goal`、`Alt+G` 配合。 |
| `schedule_create` | 用 `title`、`prompt`、两行 RFC 5545 子集 `rrule` 与投递目标（`this_session`、`new_once` 或 `new`）创建定时任务；只能按用户明确请求使用。 |
| `schedule_list` | 分页列出 Host 定时任务（包括其他会话创建的任务）；活跃任务按下次触发时间排列在前。 |
| `schedule_view` | 按 id 读取一个定时任务。 |
| `schedule_edit` | 按 id 更新、暂停、恢复或删除定时任务，可用 `expectedUpdatedAt` 防止并发覆盖。也可用 `/schedule` 可视化管理和查看投递历史。 |
| `ask_user_question` | 向用户提出一个或多个结构化问题，带稳定 id 与可选选项。配置为限时模式，默认等待 120 秒：超时返回 pending 结果，用户仍可通过 `/questions` 作答，`Ctrl+T` 或开始输入答案可暂停倒计时。用户跳过的问题不视为授权。 |
| `present` | 声明 1–8 个已存在的常规文件作为最终交付物（建议 1–2 个，每次最多 4 个）；Host 会在回合结束后展示。 |

### 会话历史

| 工具 | 用途与备注 |
|---|---|
| `session_search` | 搜索同一工作区历史会话的标题、提示、回复、思考与工具活动，每个会话返回一条代表性匹配；永远排除调用者会话。 |
| `session_event_search` | 在单个已授权会话内搜索事件；对当前会话只搜索到发起本步骤之前。 |
| `session_trace` | 读取某个会话已授权的祖先链与后代树。 |
| `session_event_trace` | 读取某个事件的直接替换与引用源事件关系。 |
| `session_event_read` | 以 JSON 读取一条完整事件，并可附带相邻事件摘要。 |

五个工具都是只读的，且只有目标会话的 cwd 与调用者完全一致时才允许跨会话访问。在 `/settings` → **`插件` → `可选功能`** 中关闭 **会话历史工具**，即可从每次请求中移除这五个 schema。

### 委派与 Agent Teams

| 工具 | 用途与备注 |
|---|---|
| `subagent` | 委派给进程内、全新上下文的子智能体；返回持久 ID，默认后台运行，可用 `send_message` 继续对话。 |
| `subagent_fork` | 委派给进程内子智能体，继承父会话已完成的对话历史与模型路由。 |
| `subagent_isolated` | 在独立进程中进行一次性委派（需要 `PATH` 上有带 `acp` profile 的 `dsh`）；不可插话或追问。 |
| `send_message` | 按 `list_agents` 显示的名称向其他代理发消息；工作中的代理在下一步接收，空闲代理会开启新回合。 |
| `wait_agent` | 在下一步等待输入（消息、完成通知或用户插话）；有输入待处理时立即返回。 |
| `list_agents` | 列出当前 Agent 的子智能体树，包括名称、描述、状态与共享容量。 |
| `interrupt_agent` | 请求取消子智能体当前回合。omdsh 默认关闭；可在配置档案补丁中覆盖 `subagent-control` 行（`interrupt: true`）启用。 |
| `team_task_create` | 在共享 Agent Teams 任务板创建无主待办任务，可附带阻塞依赖；仅在 `/team on` 后激活。 |
| `team_task_list` | 列出共享任务的就绪状态、所有者、revision、阻塞依赖与写入范围警告。 |
| `team_task_get` | 读取单个共享任务的最新完整值。 |
| `team_task_update` | 使用期望 revision 对共享任务执行比较并交换更新。 |

深度与并发限制见[子智能体与团队协作](subagents.md)。

### 工作树、电脑操作、Creator 工具与 MCP

| 工具 | 用途与备注 |
|---|---|
| `enter_worktree` | 将会话工作目录切换到 Git worktree：已有同名 worktree 时直接进入，否则从本地 commit、分支或 tag 创建新分支与 worktree；未提交文件留在源检出目录。由随包 Worktree 集成添加（插件包 `@deepseek-ai/dsh-experimental-tool-worktree`），默认启用。 |
| `exit_worktree` | 将会话工作目录切回源检出目录；worktree 及其分支保留。 |
| `cua_run_code` | 运行带现成 `cua` 全局对象的 TypeScript 桌面自动化程序；在 macOS 与 Windows 上启用 **电脑操作** 后，于 PTC 之外的预设中可用。 |
| `cua` | 原始桌面控制（查看应用/窗口、辅助功能状态、截图、输入）；在启用电脑操作后，以 PTC SDK 绑定形式出现在 PTC 预设的 `run_code` 内。启用电脑操作还会注册 `computer-use` 技能。 |
| `cordis_inspect` | 仅 Creator：只读发现 Host 与 Client 运行时 provider、方法和 schema，不能调用业务方法或修改运行时。 |
| `plugin_manager` | 仅 Creator：列出并更改当前配置档案的插件与插件包、安装/移除插件包、管理版本豁免。需要完整宿主权限或审批；依赖脚本需要单独审批；改动影响使用该配置档案的所有会话。 |

连接 MCP 服务器后，每个服务器暴露的工具会以 `mcp__<serverName>__<toolName>` 动态出现，并按预设作为直接工具或 PTC SDK 绑定交给模型。只要作用域内配置了至少一个 MCP 服务器，还会提供三个共享资源工具：`list_mcp_resources`、`list_mcp_resource_templates` 和 `read_mcp_resource`。可通过 `/mcp` 或 `mcp.json` 连接服务器，详见 [Skills 与 MCP](skills-and-mcp.md)。

## 按需开关可选工具与功能

大多数内置开关不需要编辑文件，直接位于 `/settings` → **`插件`**：

- **工具：** 配置 **Shell**（默认超时、输出上限）、**工具并行度**、**文件恢复快照**、**归档时保留 worktree**（仅在 Git Worktrees 启用时显示）、**终端多路复用位置上下文**，以及仅在 macOS 与 Windows 显示的 **电脑操作**（默认关闭；开启后免重启在 PTC 的 `run_code` 中实时挂载 `cua`，在其他预设挂载 `cua_run_code`；自动引导操作系统与应用权限配置；显示首次使用说明与 30 秒审批倒计时，`Ctrl+T` 或开始输入可暂停；同时注册 `computer-use` 技能）。终端多路复用位置上下文内置于产品组合，不是 `插件包` 中的独立条目；它的 `refreshIntervalMs`（默认 `0`，每次变化都注入）位于高级字段或 YAML 覆盖中。
- **智能体：** 配置 **子代理** 的深度、并发上限与可选模型选择。
- **集成：** 管理 **MCP 服务器** 与 **网页搜索与抓取** 后端。
- **可选功能：** 开关 **记录文件变更**、**会话历史工具**、**重复工具提醒**、**Forge PR/MR 集成（实验性）**（默认关闭；`/pr` 与 `/mr`；需要 `gh` 或 `glab`）与 **Timeline 任务树（实验性）**（默认关闭；`Alt+T` 或无参 `/timeline`；定时报告在启用前保持关闭）。开关会写入配置档案补丁中的受管区块，并在支持时热生效。

已安装插件的设置与更少见的字段位于 `/plugins` → **`配置插件`**。这里按 **工具**、**智能体**、**集成**、**其他设置**、**补充配置**、**插件配置** 分组展示，未认领字段带高级标签：既有产品定制表单，也会为任何在 `Config` 中声明 `.volatile()` live 字段的活跃插件生成表单，显示继承/覆盖状态并执行带 revision 校验的写入。未被定制表单认领的内置字段会作为高级条目出现；第三方插件 schema 会以其配置档案行 id 为键，出现在高级插件配置条目中。

只有表单未暴露的细粒度覆盖才需要编辑配置档案补丁 `$OMDSH_HOME/profiles/omdsh/cordis.patch.yml`（`$OMDSH_HOME/cordis.patch.yml` 的 home 补丁优先级更高）。补丁条目按行 id 定位，并整体替换该行的 `config` 对象，因此要写出你想要的完整配置。例如，禁用搜索但保留抓取，或启用模型主动中断子智能体：

```yaml
- id: tool-web
  config:
    search: false
    fetch: true
    searchTimeoutMs: 60000
- id: subagent-control
  config:
    interrupt: true
```

编辑后可运行 `omdsh --dump-config` 检查最终组合树；安装、兼容性与配置档案管理见[插件与内置集成](plugins.md)。

## 相关

- [权限与安全](permissions.md) —— 4 种权限模式如何约束文件与 Shell 工具
- [子智能体与团队协作](subagents.md) —— 子智能体与 `/team` 任务板工具详解
- [Skills 与 MCP](skills-and-mcp.md) —— 给模型接入外部 MCP 工具
- [语言服务器（LSP）](language-servers.md) —— 配置只读 `lsp` 代码导航工具
- [插件与内置集成](plugins.md) —— 内置集成与可选功能开关
