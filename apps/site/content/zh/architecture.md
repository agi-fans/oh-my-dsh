---
description: omdsh 如何基于已发布的 DeepSeek Harness 插件构建终端编程助手，包括软件包分层、功能地图、配置层次、本地数据流、投影与回退、渲染保证、管道模式与验证体系。
---

# 架构概览

oh-my-dsh 构建在已发布的 **DeepSeek Harness（DSH）** 软件包之上：会话、模型、工具、命令、权限、Skills、MCP、LSP 与统计计量均由 Harness 插件负责，omdsh 专注于把这些能力呈现为清晰、流畅、可靠的终端体验，刻意避免重造第二套 Agent Core。

## 一、仓库与依赖边界

- **运行时依赖**：所有 `@deepseek-ai/*` 软件包均以固定版本从 npm 消费，仅使用公开导出。
- **产品包**：
- `apps/omdsh`（`@agi-fans/oh-my-dsh`）：CLI 参数解析、启动引导、`omdsh doctor`、`omdsh exec`、`omdsh plugin` 安装器与默认 Profile 清单。
- `packages/tui/omdsh-tui`（`@agi-fans/dsh-tui`）：可复用的终端 UI 套件（服务定义、本地终端 Provider、会话运行时、命令插件、Markdown/工具渲染与交互视图）。
- **只读参考目录**：`refs/deepseek-harness` 与 `refs/pi` 仅作设计与 API 研究参考，绝不参与依赖解析、构建、测试或运行。

```text
apps/omdsh/                         @agi-fans/oh-my-dsh
├── src/bin.ts                      CLI 入口与参数解析
├── src/boot.ts                     启动并组合插件树
├── src/doctor.ts                   只读诊断 (`omdsh doctor`)
├── src/exec.ts                     脚本模式 (`omdsh exec --json`)
├── src/plugin.ts                   `omdsh plugin` 管理命令
├── src/profile.ts                  Profile 层次与补丁组合
└── config/cordis.yml               默认产品组合清单

packages/tui/omdsh-tui/             @agi-fans/dsh-tui
├── src/definition.ts               与实现无关的 TUI Service 定义
├── src/runtime/                    本地终端 Provider、会话运行时、Runner、设置表单
├── src/commands/                   斜杠命令插件（model/session/team/plugins/mcp 等）
├── src/chrome/                     主题、显示宽度、Markdown、工具卡片、状态栏
├── src/input/                      按键解析、编辑器、剪贴板、粘贴保护与快捷键
├── src/views/                      对话视口、设置面板、Diff/文件/轨迹/搜索视图
└── src/session/                    会话控制器、投影、草稿、队列与恢复辅助
```

## 二、功能地图

| 功能 | 入口 | 参考页 | 所属包或层次 |
|---|---|---|---|
| 设置、偏好与保存位置 | `/settings`（别名 `/set`）、`/model`、`/login` | [设置](settings.md) | `@agi-fans/dsh-tui` runtime/views；通过 `@deepseek-ai/dsh-settings` 与 `config-editor` 持久化 |
| 快捷键、编辑、输入框、鼠标与 Keybindings | `/settings` → `快捷键`、`keybindings.json`、`/help` | [快捷键与鼠标](keyboard.md) | `@agi-fans/dsh-tui` `input/` + `runtime/provider-local` |
| 会话、会话库、会话树、草稿、队列、恢复快照与归档 | `/resume`、连按两次 `Esc`、`/queue`、`/export`、`/import` | [会话与恢复](sessions.md) | `@agi-fans/dsh-tui` session/runtime + DSH 持久化、session-data、attachments、checkpoint policy |
| 模型、账户、辅助模型、服务商目录与自定义服务商 | `/model`、`/login`/`/logout`、`/settings` → `模型` | [设置](settings.md)、[功能概览](features.md) | DSH `llm`、`llm-pi-ai`、`deepseek-account`、`credentials`、`auxiliary-model`；TUI 模型/账户设置 |
| 权限、审批、记住的规则与沙箱升权 | `/permission`、审批卡片、`/settings` → `常规` | [权限与安全](permissions.md) | DSH `permission-presets`/`sandbox`/`approval`/`authorization`；TUI `approval-rules` |
| 工具、预设、Shell/终端、后台任务、提醒、目标、计划、旁路提问、团队、worktree、Forge | `/tools`、`/agent`、Shell 工具、`/jobs`、`/schedule`、`/goal`、`/plan`、`/btw`、`/team`、`/worktree`、`/pr` | [内置工具与预设](tools.md)、[命令参考](commands.md)、[子智能体](subagents.md) | DSH 工具与预设包；TUI 展示层与命令插件 |
| Skills、MCP、LSP | Skill 根目录、`/mcp`、`.dsh/mcp.json`、`$OMDSH_HOME/mcp.json`、`lsp.json` | [Skills 与 MCP](skills-and-mcp.md)、[语言服务器](language-servers.md) | DSH `skill-filesystem`/`upstream-skills`/`mcp-*`/`lsp-*`；TUI 集成与 MCP 设置 |
| 插件、bundle、连接器与 Profile 组合 | `/plugins`、`omdsh plugin`、`omdsh --dump-config` | [插件与内置集成](plugins.md)、[命令行](cli.md) | `@agi-fans/oh-my-dsh` `profile/plugin`；DSH `app-boot` 与插件管理器 |
| 诊断、状态栏、上下文、轨迹、Diff、doctor、日志 | 状态栏、`/context`、`/trajectory`、`/diff`、`/mcp`、`omdsh doctor` | [状态与诊断](observability.md)、[性能与边界](performance.md) | DSH `session-stats`/`token-meter`/`session-persistence`；TUI 视图；`@agi-fans/oh-my-dsh` doctor |
| CLI、脚本模式、管道模式与补全 | `omdsh`、`omdsh exec --json`、`omdsh doctor`、`omdsh completions` | [命令行](cli.md) | `@agi-fans/oh-my-dsh` CLI/boot/exec；TUI 纯文本行读取器 |
| 可选功能：CUA、Timeline、Forge 与开关 | `/settings` → `插件` → `可选功能`、`/timeline`、`/pr` | [设置](settings.md)、[状态与诊断](observability.md) | `cordis.yml` + Profile 补丁的行级组合；DSH `cua`、实验性 Forge/Timeline 插件 |

## 三、运行时组合概览与配置层次

[`apps/omdsh/config/cordis.yml`](https://github.com/agi-fans/oh-my-dsh/blob/main/apps/omdsh/config/cordis.yml) 将以下模块组合到用户的 `$OMDSH_HOME/profiles/omdsh` 之上：

- **基础设施与模型**：Cordis Loader、DeepSeek 账户/API Key 双路由与本地 OAuth 回调宿主、多服务商适配器、凭据库、设置与默认模型；
- **会话与安全保护**：持久化 JSONL 会话；SQLite FTS5 **trigram** 全文搜索索引（在标题、提问、回复、思考与工具文本上建立 trigram 倒排与 CJK 二元组；位于 `cache/session-search.sqlite` 的可丢弃缓存）；会话标题与统计计量；审批规则（`approval-rules`）；文件恢复快照（`file-recovery`）；每轮改动汇总（`workspace-changes`）；spill、工具结果剪枝、图片卸载与重复工具提醒；
- **平台工具与工作流**：按平台挂载单套 Shell（POSIX `bash` / Windows `pwsh`）、持久交互终端（`terminal`）、后台任务（`jobs`）、定时提醒（`schedule`）、网页搜索抓取、Todo、`/goal`、`/plan` 与 `/btw` 旁路提问；
- **预设与多智能体**：`Standard` / `PTC` / `Minimal` / `Creator` 预设、三种子智能体通道（`subagent`、`subagent_fork`、`subagent_isolated`）、按会话开启的 Agent Teams（`/team`），以及 Git Worktrees、自动审查与终端多路复用位置上下文扩展；
- **扩展协议**：文件系统 Skills 与上游 GitHub 技能入口解析（`dsh-upstream-skills`）、实时 `/mcp` 服务器管理、静态 `mcp.json` 与只读 `lsp.json` 语言服务器；
- **终端层**：本地 TUI Provider、工具展示桥、人机审批交互适配器、斜杠命令集与 Runner。

### 配置层次

配置按以下顺序解析：

1. **环境快照：** 启动（进程）环境变量 > 项目 `.env` > `$OMDSH_HOME/.env`。`--model` / `--provider` 在挂载前写入进程环境。只有进程继承的 `OMDSH_HOME` 才会决定受信任的 `$OMDSH_HOME/.env` 层级；在项目 `.env` 中设置 `OMDSH_HOME` 仅影响后续 Profile/配置路径解析，不会把该目录提升为受信任用户主目录 `.env` 来源。
2. **插件组合：** 产品 bundle `@agi-fans/oh-my-dsh` → 其他 Profile bundle（如 Auto review、Worktrees 与用户安装 bundle）→ `$OMDSH_HOME/profiles/omdsh/cordis.patch.yml` → `$OMDSH_HOME/cordis.patch.yml` → `mcp.json` 插入 → `lsp.json` 插入。
3. **插件行：** bundle 行在挂载时读取环境表达式（例如默认服务商/模型或权限模式），但 Profile 补丁在 bundle **之后**叠加，可以用显式值替换这些行，从而覆盖环境变量驱动的配置。每个 Cordis 行都可以在这一层禁用或改写配置；可选功能开关会在此写入受管的 `disabled` 区块。用 `omdsh --dump-config` 查看最终组合树，用 `omdsh doctor` 检查本地前置条件。

凭据独立解析：托管 `.credentials.yaml` 文件 > 启动环境变量 > 项目 `.env` > `$OMDSH_HOME/.env`。

## 四、核心所有权、本地数据流与投影

```text
终端输入 / 信号
  → 本地 TUI Provider（raw mode、按键解码、光标、鼠标、原子写入）
  → Composer / Editor / Keybindings / Clipboard / 草稿与待发输入存储
  → Runner / 命令注册表（斜杠命令、弹窗、审批）
  → Session Controller 与 Session Runtime → Harness 服务
      （agents、sessions 与持久化、tools、permissions、skills、MCP/LSP、jobs、
       token meter、compaction、title、auxiliary models）
  → 持久化 JSONL 事件日志 + Harness 投影 + 本地辅助存储
  → 纯函数视图模块（event views、transcript render、trajectory、diff、readers、settings）
  → 布局缓存 + 差分终端 Renderer → 终端行 / 原生滚动历史
```

- **本地终端 Provider**：唯一负责 raw mode、按键解码、光标定位、鼠标事件与原子化终端写入。
- **Session Runtime 与 Session Controller**：负责创建/恢复会话、管理模型与预设、挂载工具展示映射、维护子智能体列表、草稿、待发输入以及客户端可见的投影快照（通过公开 `SubagentRuntime.prompt` 接口对可续跑子智能体发送文本与图片追问，并支持冷子会话恢复）。
- **工具与命令插件**：命令统一注册到 `dsh-commands`，工具通过 `presentCall`/`presentResult` 表达展示意图，TUI 统一处理留白、配色和回退。
- **计量、投影与本地回退：** Token、上下文压力、用量分桶、耗时、标题与会话统计全部直接读取自 Harness 投影，TUI 不维护第二套计数器。会话控制器在 `sessionStats`、`tokenUsage`、`contextPressure` 都存在时把它们作为精确来源；缺少必要投影时，在本地折叠持久事件日志作为回退。耗时字段始终取首尾事件时间戳。`/context` 的占用来自校准后的投影，而其分类构成明确是独立启发式估算。
- **本地辅助存储：** `$OMDSH_HOME` 保存会话、`storages/`、`cache/session-search.sqlite`（trigram 索引）、`profiles/omdsh/cordis.patch.yml`、`omdsh/keybindings.json`、`omdsh/model-favorites.json`、`omdsh/history.jsonl`、`omdsh/drafts/`（含 `pending/`）、`omdsh/session-library.json`、`omdsh/file-recovery/`、`omdsh/approval-rules/`、`omdsh/logs/omdsh.log` 与仅属主可读的明文 `.credentials.yaml`。完整清单见[会话与恢复](sessions.md#八本地数据文件清单)。
- **纯算法模块**：ANSI 宽字符计算、Markdown 排版、帧差分、视图状态转换等保持为纯函数内部模块，不强行拆成运行时插件。

## 五、终端渲染与交互保证

### 主屏与原生滚动历史

- 严格按终端**显示单元格宽度**排版（正确处理 ANSI 序列、中文、emoji、组合字符与超长命令），底部锚定输入框与状态栏。
- **绝不擦除终端原生滚动历史**：已滚出视口的行作为当时的不可变快照保留；`/clear`、切换会话、`/resume` 和分叉会在一条带标签的分界线下方追加新视图（`/new` 仅在原实时对话有实质内容时画分界线）。
- 仅在真正全屏的浏览界面且为直连终端时借用备用屏幕；在 tmux / screen / ConPTY 下合并 resize 突发并保留宿主滚动历史。

### 增量差分与帧同步

- 已完成回合的布局按区块缓存；流式追加复用尾部活动单元之前的稳定转录前缀（分组、折叠、搜索、宽度/主题、链接定义或活动状态变化时回退完整渲染），滚动或流式更新时只重绘发生变化的可见行，每帧包裹在一次 DEC 2026 同步写入中减少闪烁。吸顶提示按区块、宽度与主题缓存已绘制结果。
- 流式增量在 8 ms 窗口内合并渲染，用户按键、工具状态切换与控制事件仍同步即时刷新；已冻结的滚动历史行跳过清洗与链接扫描。

### 焦点、鼠标与安全退出

- 弹窗和底部面板在关闭前独占输入与光标焦点；审批弹窗始终优先于普通浏览，完成后恢复原界面与草稿。
- 鼠标支持（1000/1006）尊重 `Mouse interaction`（`auto`/`tui`/`native`）设置及 tmux `mouse off`；原生模式下所有键盘操作完整可用。
- 运行中 `Ctrl+C` 先清空非空草稿（即使忙碌），无草稿时再按才中断；空闲连按两次 `Ctrl+C`（或空输入框 `Ctrl+D`）退出并打印 `--resume` 提示。`Esc` 一次只收回一层；空闲且输入框为空时连按两次打开会话树。
- **管道模式限制：** `stdin` 或 `stdout` 不是 TTY 时，omdsh 退化为按行 readline 输入与纯追加输出。它复用同一套命令与会话语义，但没有 raw 按键处理、鼠标上报、全屏覆盖层、自动补全、外部编辑器、图片粘贴、草稿/待发输入持久化，也不发送终端标题/进度协议输出；弹窗改由文本行回答。自动化请优先使用 `omdsh exec --json`。

## 六、术语表

| 术语 | 含义 |
|---|---|
| **会话（Session）** | 由会话 ID 标识的持久化对话日志，可跨进程恢复。 |
| **回合（Turn）** | 一次用户请求及其助手工作与最终回答，包含一个或多个步骤。 |
| **步骤（Step）** | 回合内的一次模型请求/响应周期，携带工具调用与结果。 |
| **Harness 投影（Projection）** | DSH 插件暴露、由 TUI 读取的增量维护持久视图（统计、Token 用量、上下文压力、构成等）。 |
| **本地回退（Local fallback）** | 必要投影不可用时，对持久会话事件做线性折叠；耗时始终取事件时间戳。 |
| **预设（Preset）** | 控制挂载工具与提示行为的 Agent 组合档案（`Standard`、`PTC`、`Minimal`、`Creator`）。 |
| **Agent / 子智能体（Subagent）** | 主代理或被委派的子代理（进程内 spawn/fork 或 ACP 隔离进程），拥有自己的会话与转录。 |
| **Profile / bundle / patch** | `$OMDSH_HOME/profiles/omdsh` 组合根、安装到其中的插件 bundle，以及覆盖它们的 `cordis.patch.yml` 行。 |
| **Harness home / agents home** | `$OMDSH_HOME`（回退 `$DSH_HOME` 或 `~/.dsh`）保存运行时数据；`$DSH_AGENTS_HOME`（回退 `~/.agents`）保存共享 agent 指令与 Skills。 |
| **工作区（Workspace）** | 限定文件/Shell 访问与 @ 提及的当前工作目录（及额外工作区目录）。 |
| **Skill / MCP / LSP** | 按需加载的指令包；Model Context Protocol 服务器与工具；Language Server Protocol 服务器。 |
| **PTC / `run_code`** | 程序化工具调用：模型编写 JavaScript 在 `run_code` 中调用已注册工具。 |
| **Goal / Plan / 旁路提问** | 持久化的同会话完成目标（`/goal`）；先调研后产出可审阅计划的规划流程（`/plan`）；不改变主对话的临时旁路会话（`/btw`）。 |
| **审批规则（Approval rule）** | 绑定到会话或工作区作用域的精确匹配允许/拒绝记忆决策。 |
| **文件恢复快照（File recovery snapshot）** | 按回合保存工作区文件字节与元数据的私有快照，供 `Alt+R` 恢复使用。 |
| **会话库 / 会话树** | `/resume` 的浏览、置顶/归档与搜索界面；以及在空闲空输入框连按两次 `Esc` 打开的分支/标记/预览树。 |
| **trigram 索引** | 可丢弃的 SQLite FTS5 搜索索引，使用折叠文本的 trigram 倒排与 CJK 二元组支持子串与中文会话检索。 |
| **管道模式（Pipe mode）** | 非 TTY 下的按行输入与纯追加文本输出；相较交互式 TUI 有功能限制，也与 `exec` NDJSON 不同。 |

## 七、验证体系

- **纯渲染、合约与假终端测试**：覆盖宽字符、ANSI/中文/emoji 布局、Markdown、工具卡片、视口缓存、按键路由、同名按键优先级、生命周期清理、设置表单与纯文本/exec 模式；
- **端到端冒烟测试**：`pnpm smoke:happy`（模拟模型完整流程）与 `pnpm smoke`（真实 PTY 交互测试）；
- **边界与文档门禁**：`pnpm check:boundaries` 确保零依赖落入 `refs/`，`pnpm check:md` 与站点构建校验全站双语文档。详见 [`AGENTS.md`](https://github.com/agi-fans/oh-my-dsh/blob/main/AGENTS.md)。
