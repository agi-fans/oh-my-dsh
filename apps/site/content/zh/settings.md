---
description: omdsh /settings 完整指南：按真实标签页顺序（常规、模型、功能、终端）说明每项设置的准确标签、默认值、生效时机、状态栏密度与全部保存位置。
---

# 设置

运行 `/settings`（别名 `/set`）会在实时状态栏正上方打开底部停靠的设置面板，上方对话记录与下方真实状态栏保持可见。

- `Tab` / `Shift+Tab` 切换顶部分类标签，`↑` / `↓` 移动光标，`←` / `→`（或行内值上的 `Space` / `Enter`）修改当前项的值，`Enter` 在无行内值的行上打开子表单或配置页。
- 按 **`/`**（或直接输入关键词）跨全部标签搜索任意设置项，按 `Esc` 依次清空搜索词并退出（或从子表单返回）。
- 当底栏显示恢复提示时，按 **`Ctrl+R`** 可把当前选中的配置项恢复为继承默认值。恢复只移除当前配置档案里的覆盖值，下层 bundle、环境或部署默认值仍然保留。
- 终端外观和状态栏改动**立即生效并自动保存**，面板底部会闪现一行短暂确认，不会往对话记录里插噪声。Shell、子代理、模型服务商、网页搜索抓取等多字段表单支持先改草稿再统一 **`应用`（`Apply`）** 保存，有未保存修改时离开会先确认是否放弃。
- 二级设置页统一采用同一套层级：顶部是带语义字形与配色的键值状态摘要，中间是带右侧状态徽标的分组操作，底部用弱化文字解释当前选中项。关闭颜色（`NO_COLOR`）时，状态仍可通过文字与字形完整辨认。
- 面板的行为提示行会标明当前项的保存与生效时机：`Profile · Saves immediately`、`Profile · Apply to save`、`Next launch`、`Next turn` 或 `New sessions`。

## 按场景推荐的 5 项常用设置

| 你的需求 | 推荐位置与改法 |
|---|---|
| 实时精简或丰富底部状态栏 | `终端` → `状态栏`（修改直接反映在面板下方的真实状态栏并下划线高亮） |
| 在 tmux 里直接用鼠标拖选复制 | `终端` → `输入` → `鼠标交互` 设为 `native` |
| 切到其他窗口干活，希望完成或需审批时提醒 | `终端` → `通知` 设为 `unfocused`（离开时） |
| 改乱代码时能按回合一键恢复文件 | `功能` → `工具` → 打开 `文件恢复快照` |
| 模型运行中习惯按 `Enter` 直接插话纠偏 | `终端` → `输入` → `繁忙时的发送行为` 设为 `插话` |

下面按 `/settings` 顶部标签页的真实顺序逐一说明。

---

## 1. 常规（`General`）

| 设置项 | 可选值 | 默认值 | 作用 |
|---|---|---|---|
| **界面语言**（`UI language`） | `自动` / `简体中文` / `English` | `自动` | 立即切换界面菜单、提示与设置文案。`自动` 按 `LC_ALL` / `LC_MESSAGES` / `LANG` 判断中文或英文；命令、模型名、Agent 预设名、插件与包名、字段路径、文件内容与底部状态栏标签保持原文。 |
| **回复语言**（`Response language`） | `跟随界面` / `自动` / `简体中文` / `English` | 新配置默认 `跟随界面` | 从下一回合起控制助手与你沟通的自然语言（代码、标识符和日志保持原样；当前对话里的显式语言要求优先）。 |
| **默认权限**（`Default access`） | `只读` / `工作区可写` / `完全访问` | `工作区可写` | 新会话的默认权限模式；当前会话请用 `/permission` 调整。 |
| **当前权限**（`Current access`） | 同 `/permission`（含 `自动审查`） | 当前会话值 | 仅调整当前会话权限。 |
| **新会话默认预设**（`Default Agent preset`） | `Standard` / `PTC` / `Minimal` / `Creator` | `Standard` | 选择之后新建会话默认使用的预设；在空白会话可用 `/agent` 临时切换而不改默认值。 |
| **当前会话预设**（`Current session preset`） | 预设列表 | 当前会话值 | 可在尚未发送首条消息的空白会话，以及尚未记录预设的恢复会话中于下一回合开始前切换；锁定后可用 `/agent inspect` 查看构成，或用 `/agent creator` 另起插件开发会话。各预设差异见[内置工具与预设](tools.md)。 |
| **当前目标**（`Current goal`） | 编辑 / 暂停 / 继续 / 清除 | 无 | 管理当前会话的 `/goal` 长期目标。 |
| **工作步骤展示**（`Work steps display`） | `简洁` / `标准` / `详细` / `完全展开` | `标准` | 控制工作步骤细节：简洁隐藏已结束思考的首行预览；详细与完全展开在可见的工作步骤中展开思考内容；完全展开从不折叠已完成回合。 |
| **工作步骤收起时机**（`When work steps collapse`） | `回答结束后` / `下次有新消息时` | `回答结束后` | 选择已完成回合收起工作步骤的时机。 |
| **收起后显示的回复**（`Replies after collapse`） | `全部回复` / `仅最终回答` | `全部回复` | 工作步骤收起后保留全部助手回复，或只保留本轮最终回答；展开回合（`Ctrl+O`）仍显示全部回复。 |
| **性能与用量**（`Performance & usage`） | `简洁` / `详细` | `简洁` | 详细模式在每个已完成回合末尾显示本轮 token 用量；简洁模式保持转录紧凑。 |
| **文件变更摘要**（`File change summary`） | `开` / `关` | `开` | 在对话记录里显示每轮的 `Changed` 改动文件摘要；关闭后仍可用 `/diff turn` 查看。 |

---

## 2. 模型（`Models`）

| 入口 | 用途 |
|---|---|
| **模型与推理强度** | 打开 `/model` 选择保存的默认模型与推理强度，或在该界面按 `Ctrl+D` 仅修改当前会话。 |
| **辅助模型** | 配置后台任务共用的辅助模型（带实时 `Automatic` 解析预览）、共用推理强度，以及会话标题、Timeline 报告、自动审查等分任务覆盖。每个任务可继承任务默认、使用共用辅助路由、跟随主模型，或指定具体模型与推理强度；可在页面内或按 `Ctrl+R` 恢复继承默认值。 |
| **DeepSeek 账户** | 登录/退出共享的 DeepSeek 账户，查看账户资料、充值与赠送钱包余额和平台通知，或选用 `deepseek-account` 路由。共享账户授权保存在托管凭据存储的 `records` 中，不写入设置补丁。 |
| **登录 / 添加 API Key** | 激活内置模型服务商并把 API Key 存入本地凭据存储，登录服务商账户流程，或添加自定义 API 服务商。 |
| **退出登录 / 移除密钥** | 退出共享账户、移除服务商配置档案路由，或删除本地保存的 API Key / OAuth 记录；不会修改环境变量中的凭据。 |
| **服务地址与模型列表** | 编辑服务商 Base URL、API 协议（`OpenAI Chat Completions`、`OpenAI Responses`、`Anthropic Messages`）、模型定义（ID、名称、上下文容量、最大输出、文本/图片输入类型——新增 DeepSeek 条目默认 `text, image`——以及含可编辑 `off` API wire 值的推理等级）、`pi-ai` 服务商与单模型级 **`兼容性覆盖`**（`compat` 布尔项、枚举项、整数项与 JSON 对象），或清理已从当前 `pi-ai` 目录移除模型的过期 `modelOverrides`。**`获取可用模型`** 会从端点发现模型并加入草稿；自定义服务商还支持显示名、协议、删除与恢复默认模型。服务商编辑需先进入草稿，按 **`应用`** 才会保存。 |

> 密钥输入全程遮蔽，不会回显；编辑服务商时密钥留空表示保留原凭据。DeepSeek 原生端点仅兼容 Messages 协议（只填写兼容的 `baseURL`，`protocol` 固定）。如果其他进程在草稿打开期间改写了设置文档，表单会提供 **`载入最新并保留草稿`（`Load latest and keep draft`）**。

---

## 3. 功能（`Features`）

该标签页按用户任务组织经过挑选的产品能力，把每项能力的开关和常用设置放在同一入口，不铺开原始插件 schema 或插件包内部细节：

### 工具（`Tools`）

- **Shell**：暴露 **`默认超时`（`Default timeout`）**（命令未显式指定超时时使用，接受 ms、s、m、h，作用于新命令）与 **`输出上限`（`Output limit`）**（每条输出流的内存上限，溢出写入临时文件，接受 B、KB、KiB、MB、MiB、GB、GiB）。两项都先进入草稿，按 **`应用`** 保存。最大超时、临时文件保留上限、终止宽限时间与平台可执行文件字段保留在 `/plugins` → `配置插件`（`bash` 或 `pwsh`）或 `cordis.patch.yml` 中。
- **并行工具调用数（`Parallel tool calls`）**：限制单步内允许并行执行的安全工具调用数（独立于子智能体并发，也不改变子智能体容量）；修改立即保存，作用于后续工具批次。
- **桌面操控（`Computer use`）**：仅在 macOS 与 Windows 显示（omdsh 显式保持默认关闭，尽管上游已改为默认开启；Linux 上相关行禁用）。进入该行即可同时管理启停与精选选项：启用或停用会免重启实时挂载/卸载原生桌面提供方；启用时在 `code`（PTC）预设的 `run_code` 中提供 `cua`，其他预设提供 `cua_run_code`，并注册上游 `computer-use` skill。页面显示 macOS 的辅助功能与屏幕录制状态，或 Windows 的桌面会话/窗口捕获/权限级别状态，并可请求或打开系统权限设置（macOS 开启屏幕录制后需点**退出并重新打开**或在此关开一次 Computer use）。它还控制模型能否发送全局系统键鼠输入（`blockSystemInput`；启用后默认允许，可禁止以仅限窗口级自动化），并列出已保存的应用允许/拒绝记录，可改为重新询问或清除。首次访问应用时会显示一次性说明；应用与系统键鼠审批默认使用 30 秒 Host 超时，TUI 显示倒计时，按 `Ctrl+T` 或开始输入答案可暂停倒计时。
- **文件恢复快照（`File recovery snapshots`）**：默认关闭。开启后为新回合捕获快照（修改从下一回合起生效，已保存快照仍可读取），改乱代码时可在会话树按 `Alt+R` 逐文件比对恢复；`只读` 权限下禁止恢复。详见[会话与恢复](sessions.md#三按回合恢复文件文件恢复快照)。
- **记录文件变更（`Record file changes`）**：默认开启。开关只改写 `$OMDSH_HOME/profiles/omdsh/cordis.patch.yml` 中的受管区块（保留注释、手写行与 `!!js` 表达式），支持时热生效，否则下次启动生效；关闭后不再为后续回合做 Git 快照，也不再生成 `Changed` 摘要与 `/diff turn` 所需数据。
- **归档时保留 worktree（`Keep worktrees on archive`）**：当内置 Git Worktrees 扩展启用时显示，默认 `true`，在 `/resume` 归档会话时保留该会话创建的 worktree；关闭后归档时会清理干净且未被引用的 worktree 检出，同时保留分支。
- **终端窗格上下文（`Terminal pane context`）**：默认开启，仅在真实 POSIX `tmux`、Herdr 或 Zellij 窗格内自动生效，在窗格布局变化时追加会话、窗格与布局上下文；不在这些环境中时零开销。最短刷新间隔（`refreshIntervalMs`）保留在 `/plugins` → `配置插件`（`tmux-context`）或 YAML 中，修改从下一回合起生效。

### 智能体（`Agents`）

- **子代理（`Subagents`）**：用一个草稿表单统一编辑派生上限与模型选择，按 **`应用`** 保存：
- **最大派生深度（`maxDepth`）**：默认 `1`（主代理为 `0`，直接子代理为 `1`）；工具自身配置了更严格的深度上限时以工具为准，修改作用于后续委派。
- **最大并行子智能体数（`maxActiveSubagents`）**：默认 `8`（来自已发布的 Harness schema）；统计单个主代理下所有层级的活动子智能体，不含主代理本身，调低不会停止已在运行的子代理。
- **默认模型（`defaultModel`）**：可选路由，用于委派未显式指定模型时，独立于模型白名单生效；留空（`继承父模型`）则继承父会话路由。
- **模型选择 / 允许的模型**：`enabled` 为所有会话的后续委派启用允许模型白名单；启用时至少需要一个已选的服务商/模型路由。分叉出的子代理保留父路由；禁用会保留已保存的列表。目录加载失败时可选择 `刷新模型` 重试。
- **智能体团队（`Agent team`）**：默认关闭。控制新会话是否自动启用共享的 `/team` 任务板；无论开或关，仍可随时用 `/team` 切换当前会话。
- **Timeline 任务树（`Timeline task tree`）**：默认关闭。进入该行即可同时管理启停（写入 `cordis.patch.yml` 受管区块，支持时热生效）与精选选项：**`定时报告`**（默认关闭，因为报告会调用后台辅助模型）、**`报告间隔`**（开启定时报告后显示，接受 `15m`、`30m`、`1h` 等时长）、**`语言`**（`跟随界面`、`跟随对话语言` 或具体语言）与 **`与 Timeline 同时允许 Todo`**。`rollupFactors`、提醒轮次与提示词模板等底层字段保留在 `/plugins` → `配置插件`（`timeline`）。
- **会话历史工具（`Session history tools`）**：默认开启（受管区块写入 `cordis.patch.yml`）。提供五个让模型检索、追踪并读取自身历史会话的工具（`session_search`、`session_trace` 等）；关闭后从每次请求中移除这五个工具 schema。
- **重复调用提醒（`Repeated tool reminder`）**：默认开启（受管区块写入 `cordis.patch.yml`）。在模型重复相同工具调用时给出脱离循环的提醒；关闭后不再向上下文注入相应提示文本。

### 外部集成（`Integrations`）

- **网页搜索与抓取**：草稿表单选择搜索与抓取后端。默认使用 DeepSeek 托管接口 `deepseek-search-api` 与 `deepseek-fetch-api`（避免本地代理/DNS 故障），回退为 `DeepSeek（旧版）`（`deepseek-official`）和 `直接抓取`（`http`，通过本地 DNS 访问 localhost/内网）。每次搜索结果数 1–50；搜索/抓取计费来源支持 `自动`、`DeepSeek 账户` 或 `API Key`；旧版 Messages 提供方还可配置端点、模型、Token 上限、搜索次数上限、API 版本和 API Key。修改按 **`应用`** 保存。速率限制、自定义端点与凭据引用覆盖等底层字段保留在 `/plugins` → `配置插件`（`web-deepseek-api`、`web-search-deepseek`）。
- **MCP 服务器**：打开实时 `/mcp` 管理界面，免重启添加 `stdio` 或 Streamable HTTP 服务器，启停、`探测连接`、`重启服务器`、在浏览器授权 OAuth、退出登录、移除或恢复继承定义。`${credential:NAME}` 模板从本地凭据存储解析；静态 `.dsh/mcp.json` 与 `$OMDSH_HOME/mcp.json` 服务器仍与运行时服务器同时挂载。详见 [Skills 与 MCP](skills-and-mcp.md)。
- **Forge PR/MR**：默认关闭，需要 `gh` 或 `glab` CLI。进入该行即可同时管理启停（在 `cordis.patch.yml` 中启停四个 Forge 行并暴露 `/pr`）与 **`GitHub 主机`** / **`GitLab 主机`** 列表（逗号分隔主机名，支持 GitHub Enterprise Server 与自托管 GitLab）。其余超时与批量限制字段保留在 `/plugins` → `配置插件`（`forge-github`、`forge-gitlab`）或 `cordis.patch.yml`。

### 插件（`Plugins`）

- **管理插件（`Manage plugins`）**：位于**功能**标签页底部的单个跳转入口，用于打开 `/plugins` 安装插件包、逐组件启停、查看诊断或编辑任意已激活插件的原始配置字段。

---

## 4. 终端（`Terminal`）

### 外观（`Appearance`）

| 设置项 | 可选值 | 默认 | 作用 |
|---|---|---|---|
| **主题（`Theme`）** | `dark` / `light` / `system` | `dark` | 基于 Catppuccin Mocha/Latte 并叠加 DeepSeek 品牌配色层（正文使用完整终端墨色、工具动词为海洋青、思考强调为紫水晶色）；`system` 根据终端自报颜色推导表面与文字并跟随明暗切换。 |
| **颜色（`Color`）** | `on` / `off` | `on` | 开关终端 SGR 着色（显式设置优先于 `NO_COLOR`）。 |
| **动效（`Motion`）** | `full` / `reduced` / `off` | `full` | `full` 平滑流式 + 活动微光；`reduced` 去微光；`off` 按提供方分块静态展示活动标记（仅影响展示，不拖慢模型接收）。 |
| **回复中的公式（`Math in replies`）** | `auto` / `source` | `auto` | 在终端排版支持的常见数学公式，或保留原始 LaTeX 源码；复制与导出仍保留源码。 |
| **回复中的 Mermaid（`Mermaid in replies`）** | `auto` / `source` | `auto` | 在空间足够时用字符绘制完整图表（流程图、时序图、状态图、ER、类图、Git 图），或显示原始 Mermaid 代码；不支持或不完整的图表保留源码。 |
| **思考展示（`Thinking in turns`）** | `显示` / `隐藏` | `隐藏` | 控制思考块默认状态（`Ctrl+T` 全局切换，`Ctrl+O` 浏览单项）。 |
| **终端标题（`Terminal title`）** | `status` / `session` / `workspace` / `off` | `status` | 同步窗口/标签页标题为状态与会话、仅会话、状态与工作区，或关闭。 |
| **终端状态（`Terminal status`）** | `auto` / `on` / `off` | `auto` | 向支持原生进度/状态的终端（含 Herdr、OSC 9;4 等）上报活动与进度生命周期；`auto` 自动检测，`on` 强制报告，`off` 两者都清除。 |

### 输入（`Input`）

| 设置项 | 可选值 | 默认 | 作用 |
|---|---|---|---|
| **外部编辑器（`Editor`）** | `Auto` / 已探测编辑器 | `Auto` | 用于 `Ctrl+X` 编写提示与文件预览中的 `E` 打开编辑（支持 VS Code、Cursor、VSCodium、Neovim、Vim、Nano、Vi，优先尊重 `$VISUAL`/`$EDITOR`）。 |
| **快捷键（`Keybindings`）** | 默认 / 自定义数 | 默认 | 交互式重绑与按键测试（`测试按键`），保存到 `keybindings.json` 并立即生效；重置会恢复默认。 |
| **鼠标交互（`Mouse interaction`）** | `auto` / `tui` / `native` | `auto` | `auto` 支持滚动与选择并尊重 tmux `mouse off`；`tui` 强制启用点击与滚轮；`native` 将鼠标交还终端原生选字。 |
| **繁忙时的发送行为（`Send behavior while busy`）** | `排队` / `插话` | `排队` | 决定模型运行中按 `Enter` 的默认动作：排队等下一回合，插话引导模型下一步。`Cmd/Ctrl+Enter` 使用另一种行为；显式排队与插话快捷键保持各自语义。 |
| **粘贴保护（`Paste protection`）** | `on` / `off` | `on` | 防止不标记括号粘贴的终端把多行粘贴误提前提交。 |
| **选中即复制（`Copy on select`）** | `on` / `off` | `on` | 鼠标拖选松手即复制；关闭后可用 `Alt+C`、`Enter` 或右键复制。 |

### 通知（`Notifications`）

| 设置项 | 可选值 | 默认 | 作用 |
|---|---|---|---|
| **通知（`Notifications`）** | `off` / `unfocused` / `always` | `off` | 两种非关闭模式都会在需要输入时通知。`unfocused`（说明中称 `Away`）还会在终端失焦后报告耗时回合，固定最短 30 秒；`always` 不受焦点影响，每个回合都通知。突发事件会合并，需要输入与失败优先。 |

### 启动（`Startup`）

| 设置项 | 可选值 | 默认 | 作用 |
|---|---|---|---|
| **更新检查（`Update checks`）** | `on` / `off` | `on` | 每天至多检查一次缓存的 npm 新版本，仅提示不自动安装；下次启动生效。 |
| **更新说明（`Release notes`）** | `summary` / `expanded` / `hidden` | `summary` | 升级后启动时展示一次更新摘要、展开说明或隐藏；下次启动生效。 |

### 状态栏（`Terminal → Status line`）

调整以下选项时，**设置面板正下方的真实状态栏会实时更新并下划线标出当前聚焦项**（标签在所有语言下保持英文以确保排版稳定）：

- **会话统计（`Session metrics`）**：开关首行下方的指标行；关闭后收回第二、三行，首行模型与路径仍保留。
- **信息密度（`Density`）**：各密度是累积的，同时决定首行项目、标签风格与上下文写法；单项开关是在密度之上的增减量，不会冻结其他项：
- `minimal`：首行 `model` + `path`；第二行仅 `context` + `cache`，上下文用百分比、紧凑标签。
- `standard`（默认）：首行增加 `effort` 与 `git`；第二行增加 `speed`（TTFT 与 tok/s）；上下文用百分比、紧凑标签；共两行。
- `verbose`：首行增加 `session`；第二行增加 `tokens`（输入 in · 输出 out）并使用完整标签；上下文使用详细形式（`Context 1.6% · 16.4K/1M`）；`duration` 与 `turns/steps` 只在整条第二行放得下时才获得**第三行**（通过“自定义项目”显式覆盖也可以把这两组加到其他密度中）。窄屏按优先级顺序整组隐藏（轮次/步数 → 耗时 → 延迟/Token/缓存），第二行不完整时第三行也随之消失。
- **Token 展示条件：** `tokens` 组仅在累计输入或输出 Token 大于 0 且当前密度（或显式覆盖）包含它时出现；`cache` 需要输入 Token 大于 0；`context` 需要有效上下文窗口；`speed` 需要已完成步骤以及计时样本（TTFT 或足够解码时长）。Token 始终在第二行，第三行只放耗时与轮次/步数。
- **固定左右语义与宽度降级：**
- 首行左为身份（Model、Effort、可选 Session 标题），右为工作位置（Path、Git 分支及脏标记）。
- 第二行左为占用与耗时（Context、Cache，第三行还有 Duration），右为吞吐与工作量（Tokens、TTFT/tok/s，第三行还有 Turns/steps）。
- 项目永不换边；宽度不足时总是从最低优先级开始整组隐藏，使可见集合始终是优先级序列的前缀。
- **自定义项目（`Customize items…`）**：打开子页列出全部 **11** 个底栏项目——`Model`、`Effort`、`Path`、`Git`、`Session`、`Context`、`Cache`、`Tokens`、`Latency / speed`、`Duration`、`Turns / steps`。按 `Enter` 或 `Space` 在当前密度之上单独显示或隐藏选中项（正负增量）；显式覆盖在切换密度后依然保留。**`恢复布局`（`Restore layout`）** 会恢复继承的密度与可见性。

---

## 配置保存位置

| 位置 | 内容与写入行为 |
|---|---|
| `$OMDSH_HOME/profiles/omdsh/cordis.patch.yml` | `/settings` 修改的产品偏好、`/model` 保存的默认模型/路由、`/login` 写入的服务商配置档案、插件表单配置，以及受管的可选功能开关区块。如果其他进程并发修改设置文档，草稿表单会提供 **`载入最新并保留草稿`** 以安全合并。功能开关在下次启动或宿主配置监听器重组插件树后生效。 |
| `$OMDSH_HOME/cordis.patch.yml` | 独立的机器本地 home 补丁层，叠加在 Profile 补丁之上；可手工编辑或用 `--dump-config` 查看。 |
| `$OMDSH_HOME/omdsh/keybindings.json` | 相对出厂快捷键的稀疏覆盖（`"key": "action-id"`，设为 `null` 解除绑定）。快捷键页面写入并立即重新加载；外部编辑在下次启动生效。 |
| `$OMDSH_HOME/omdsh/model-favorites.json` | `/model favorite` 与 `Ctrl+P`/`Shift+Ctrl+P` 使用的收藏模型轮换列表，最多 16 项。 |
| 托管凭据存储 `$OMDSH_HOME/.credentials.yaml` | **仅属主可读的明文 YAML**，创建权限 `0600`（目录 `0700`）；POSIX 下若文件可被同组或其他用户读取则拒绝加载，并提示运行 `chmod 600`。`refs` 按引用名保存 API Key；`records` 保存按插件区分的凭据，如 `pi-ai` 的 OAuth 授权与共享 DeepSeek 账户授权（`deepseek-account-platform/default`）。文件未加密，且 agent 工具进程以同一 OS 用户运行，因此本地文件系统访问即等同于接触密钥。 |
| `$OMDSH_HOME/omdsh/drafts/` | 按会话保存的 `draft.json` 与内容寻址图片字节（权限 `0600`），以及 `pending/` 中尚未被接收的排队输入。草稿在暂停、切换会话、退出时保存，输入停顿 500 ms 后也会自动落盘；发送或显式清空后删除，不包含在导出中。仅交互式 TTY 启用。 |
| 共享 DeepSeek 账户存储 | 账户授权保存在托管凭据存储的 `records` 授权记录中；账户资料、钱包余额与通知通过账号服务读取，不保存在 `cordis.patch.yml` 中。 |

凭据解析优先级为 **托管文件 > 启动环境变量 > 项目 `.env` > `$OMDSH_HOME/.env`**。`/login` 写入托管文件且不改动环境变量；`/logout` 只移除托管条目。环境持有的凭据不会被 `/login`/`/logout` 替换或移除：当当前凭据由启动环境或 `.env` 文件持有时，`/login` 会拒绝替换，并说明需先修改或取消该来源再重启。

`/settings` 只展示经过挑选的产品设置，不会自动铺开原始插件 schema 或插件包内部细节。原始插件配置——包括高级字段、`system-prompt`、自定义设置页（`autoGenerate: false`）插件命名空间与逐组件开关——统一归属 `/plugins`（`配置插件`、`插件包` → `组件` / `设置` 或 `插件条目`）以及配置补丁；停用插件需先启用对应组件才会暴露配置。完整本地文件路径见[会话与恢复](sessions.md#八本地数据文件清单)。

## 相关

- [调好终端与模型偏好](tutorials/environment.md) —— 新手一步步调优指南
- [快捷键与鼠标](keyboard.md) —— 面板操作键、同名按键优先级与 `keybindings.json`
- [故障排查](troubleshooting.md) —— 颜色、鼠标、通知与登录问题排查
