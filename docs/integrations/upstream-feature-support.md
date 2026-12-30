# DeepSeek Harness 功能支持盘点

状态：原始能力分组于 2026-10-04 按 DSH `dsh-v0.2.1-alpha.1` 核对；2026-10-09 补充 `0.2.1-alpha.2` 适配状态，2026-10-13 更新翻译和独立思考阅读的产品取舍，2026-10-18 补充 `0.2.1-rc.2` 迁移结果，2026-11-14 补充 `0.2.2-rc.3` 迁移结果，2026-11-23 补充 `0.2.3-alpha.2` 迁移结果，2026-12-06 补充 `0.2.3-alpha.4` 迁移结果，2026-12-12 补充 `0.3.0-alpha.1` 迁移结果，2026-12-14 补充 `0.3.0-rc.2` 迁移结果，2026-12-18 补充 `0.3.0-rc.4` 迁移结果，2026-12-25 补充 `0.4.0-alpha.1` 迁移结果，2026-12-27 补充 `0.4.0-rc.1` 迁移与内置能力补齐结果，2026-12-29 补充 `0.4.0-rc.2` 迁移结果。此文件记录功能覆盖与接入条件，已实现项单独标记，不替代真实平台与环境验收。当前依赖基线见 [DeepSeek Harness 集成与兼容](deepseek-harness.md)。

统计单位是用户能力而不是 npm 包数。一个能力可能由 service、provider、tool 和 UI 多个包组成；已经有一个可用 provider 时，不因没有安装所有替代 provider 而记为整项缺失。产品支持自定义 Profile 与插件组合，因此“未产品化”表示缺少随产品交付、配置、展示和验证的完整路径，不表示底层完全无法挂载。

## 当前基线补充

当前依赖为 DSH `0.4.0-rc.2`、Cordis `4.3.0`（Loader / Group / Include `1.3.0`）、Timer `1.4.0`、Schemastery `3.21.0`、`pi-ai` `1.11.0` 与 Node.js `^24.22.3 || >=26.13.1`。除此前已适配能力外，`0.2.3-alpha.2`—`0.4.0-rc.2` 期间已完成以下上游对齐：挂载 `@deepseek-ai/dsh-deepseek-auth` 共享鉴权服务；移除上游已退役的 `dsh-tool-working-directory`，将目录追踪切换为 `workspace-root/change`，并在 `0.3.0-alpha.1` 补挂拆分出的 `@deepseek-ai/dsh-working-directory-context`；Git Worktree 对齐 `enter_worktree` / `exit_worktree` 并新增 `/worktree` 人类控制命令；Node PTC 跟随上游默认的 `persistent-in-memory` scoped REPL，并在转录折叠行展示 `run_code` 子调用计数摘要；工具注册迁移到 `@deepseek-ai/dsh-tool-registry-native` / `-ptc`；会话存储随拆分迁至 `@deepseek-ai/dsh-session-store` 与 `@deepseek-ai/dsh-session-data-persisted`，并对齐 `sessionData` 状态图与 `ArraySessionData` 服务绑定；`/btw` / `/side` 记录 `origin: 'side'`、禁止嵌套侧边提问，并清理未使用的私有 `/btw` 历史索引；挂载 `@deepseek-ai/dsh-upstream-skills` 解析上游 GitHub 技能入口；`/resume` 增加 `Alt+X` 按确认列表批量归档会话，并在 `0.4.0-rc.1` 接入 `@deepseek-ai/dsh-session-search-sqlite`（`ctx.sessionSearch`，支持中文与子串检索）；`/settings → Models` 接入 `pi-ai` 按协议筛选的 `Compatibility overrides`（`compat`）编辑器；Workspace v3 多目录工作区通过 `/env dirs` 管理；在 macOS 与 Windows 按默认关闭方式接入内置桌面 Computer Use（`@deepseek-ai/dsh-cua`、`@deepseek-ai/dsh-computer-use` 及按平台可选安装的 `@deepseek-ai/dsh-cua-macos` / `@deepseek-ai/dsh-cua-windows`，Linux 禁用），可在 `/settings → 插件 → 工具 → 电脑操作` 实时开关、管理键鼠策略、系统权限与已保存应用授权，并格式化呈现 `cua` / `cua_run_code` 工具卡（真实桌面操作与 OS 权限仍需 macOS/Windows 本机人工验收）；同时移除 `dsh-agent-loop` 已退役的声明式 `agents` 配置。`0.4.0-alpha.1`—`0.4.0-rc.2` 期间进一步移除上游已删除的 `workflow` / `ralph` 工具与可选开关（保留历史日志 `tool-workflow/*` 回放），挂载 `@deepseek-ai/dsh-auxiliary-model` 及其四项任务槽位、`@deepseek-ai/dsh-session-environment`、预设中的 `@deepseek-ai/dsh-progress-updates` 与独立的 `@deepseek-ai/dsh-session-search-sqlite`；补齐 `/pr`（迁移至 Forge 六域子服务并支持 `/pr discover`、写操作与评审讨论回复/解决）、`/schedule`（新建提醒与修改触发规则）、`/diff`（四类对比范围与暂存/取消暂存/恢复文件）、`/plans`（重读历史计划文档）；将 seeded 会话与分支创建迁至 `sessionData.create()` + `agents.createFromData()`，将 Cordis 监听器选项迁至 `{ prepend: true }`，将 `MessageSourceMap` 扩展迁至 `@deepseek-ai/dsh-llm/types`，并在后台任务通知中忽略未转入后台的 `attached` 前台命令；`0.4.0-rc.2` 将 POSIX 下 `write` / `apply_patch` / `ctx.fs.writeText` 新建文本文件默认权限调整为 `0644`（受宿主 `umask` 约束），218 个 DSH 包统一对齐到 `0.4.0-rc.2`。上游新增的实验性会话重启自动续跑（`dsh-session-auto-resume`）维持不默认挂载，待后续按独立终端场景另行评估。下方能力分组与 tarball 检查保留原调查版本和范围，不能视为对当前上游全部包重新验收的结果。当前交互以[命令文档](../../apps/site/content/zh/commands.md)和[设置文档](../../apps/site/content/zh/settings.md)为准。

## 0.4.0-rc.2 未接入能力清单（暂不接入）

以下清单对照 DSH `0.4.0-rc.2` 的 [official-bundles](https://github.com/deepseek-ai/deepseek-harness/blob/dsh-v0.4.0-rc.2/packages/util/official-bundles/src/bundles.ts)、[base 组合](https://github.com/deepseek-ai/deepseek-harness/blob/dsh-v0.4.0-rc.2/packages/bundle/base/cordis.patch.yml) 与 [web-app 组合](https://github.com/deepseek-ai/deepseek-harness/blob/dsh-v0.4.0-rc.2/packages/bundle/web-app/cordis.patch.yml) 整理，记录官方已有但 omdsh 当前暂不接入的能力，便于后续按优先级评估。

### 一、TUI 场景下高价值待评估（3 项）

| 能力 | 上游包 | 能力说明 | 暂未接入原因与后续接入前提 |
| --- | --- | --- | --- |
| DeepSeek 网页聊天记录导入 | `@deepseek-ai/dsh-deepseek-chat-import` | 从已登录的 DeepSeek 账号或 `deepseek_data-*.zip` 导入 `chat.deepseek.com` 对话到本地工作区并继续会话，保留附件、思考与搜索卡。 | 上游默认通过 Web 设置页与 Typert Remote 暴露，接入 TUI 需要确认是否提供不依赖 Web Remote 的直连导入入口及终端命令/交互。 |
| 官方 Office 文档工具套件 | `@deepseek-ai/dsh-skill-office`、`@deepseek-ai/dsh-office-kit`、`@deepseek-ai/dsh-tool-document`、`@deepseek-ai/dsh-tool-workspace-dependencies` | 面向 Word / PowerPoint / Excel 的生成、转换、公式重算与渲染校验。 | 依赖宿主机 Python、authoring libraries 与 LibreOffice 等外部运行时，需明确依赖探测与失败降级策略后再接入。 |
| 官方浏览器自动化 Provider | `@deepseek-ai/dsh-browser-use`、`dsh-experimental-browser-use-playwright-mcp`、`dsh-experimental-browser-use-chrome-devtools-mcp`、`dsh-experimental-browser-use-stagehand-native` | 按会话托管 Chromium 浏览器生命周期、页面操作与截图回传。 | 当前可通过通用 `/mcp` 或外部 Skill 解决；官方实现均为实验性且 Chromium-only，接入前需选定单一主 provider 并做会话清理验收。 |

2026-12-15 已补齐：`@deepseek-ai/dsh-cli-account`、`@deepseek-ai/dsh-mcp-account` 与 TUI 原生 `connectorAccounts` 注册表已默认挂载，`/plugins → Connectors` 提供官方连接器按需安装与账号操作；Forge 一期（`dsh-experimental-forge` + `dsh-experimental-forge-github` + `dsh-forge-gitlab` + `dsh-experimental-forge-session`）与 Timeline 一期（`@deepseek-ai/dsh-timeline`）以默认关闭的可选功能开关接入，分别提供 `/pr` 只读评审闭环与 `Alt+T`/无参 `/timeline` 任务树、历史报告和检查点导入导出。

### 二、偏特殊工作流、按需才考虑（5 项）

| 能力 | 上游包 | 能力说明 | 暂未接入说明 |
| --- | --- | --- | --- |
| IM 机器人远程控制 | `@deepseek-ai/dsh-experimental-im-connector`、`dsh-experimental-im-connector-lark`、`dsh-experimental-im-connector-qq`、`dsh-experimental-im-telegram-store`、`dsh-experimental-im-bundle` | 通过飞书、QQ、Telegram 机器人远程向本机 Session 发消息并接收结果。 | 面向常驻后台宿主与扫码/凭证配置，与交互式终端主流程距离较远。 |
| 重启自动续跑 | `@deepseek-ai/dsh-session-auto-resume` | 宿主进程崩溃或重启后自动恢复上次中断的运行中会话。 | 面向常驻 Web / Desktop 宿主，在独立 CLI 进程中需额外评估多进程锁与用户预期。 |
| 语音输入与朗读 | `@deepseek-ai/dsh-experimental-voice-input-bundle`、`dsh-experimental-speech-to-text-deepseek`、`dsh-experimental-speech-to-text-sensevoice`、`dsh-read-aloud-bundle`、`dsh-experimental-text-to-speech-deepseek` | 语音转文字输入与回复语音朗读。 | 终端缺乏原生录音/播放适配，且本地 SenseVoice 含额外模型与磁盘下载成本。 |
| Claude Code Mods 兼容 | `@deepseek-ai/dsh-experimental-claude-code-mods` | 加载 Claude Code mods 扩展模块及其 hook 链。 | Command hooks 兼容桥已移除；Mods 的 UI band 与操作集仍属上游 alpha 演示。 |
| 跨会话发消息、Webhook 与 CUA MCP 暴露 | `@deepseek-ai/dsh-tool-session-control`、`@deepseek-ai/dsh-experimental-webhook-github`、`@deepseek-ai/dsh-cua-mcp`、`@deepseek-ai/dsh-tool-session-list` | 模型向其他普通会话发消息、由 GitHub Webhook 自动创建会话，或把本机 CUA 以 MCP stdio 形式暴露给外部 Agent。 | 均属特定自动化/后台集成场景，需要独立的权限边界与宿主生命周期设计。 |

### 三、明确不纳入 TUI 的类别（4 类）

- **Web / Desktop 专属图形界面能力**：`@deepseek-ai/dsh-app-cast`（Electron 共享纹理窗口直播）、`@deepseek-ai/dsh-cua-animations`（桌面操作浮动边框与虚拟鼠标动画，且 npm 发布包不含原生二进制）、`@deepseek-ai/dsh-action-cards`（回答下方的推荐页面/插件卡片）、`@deepseek-ai/dsh-office-frame-forwarding-bundle`，以及 80 余个 `dsh-client-ui-*` 与 BFF `dsh-api-*` 包。
- **独立宿主或运行形态**：`@deepseek-ai/dsh-sdk-jsonrpc-server`（作为 SDK 服务端）、`@deepseek-ai/dsh-acp`（自身作为 ACP 服务端）、`@deepseek-ai/dsh-webworker-runtime` / `dsh-webworker-packer`（浏览器内 Web Worker 运行时）、`@deepseek-ai/dsh-experimental-liveshare`（多人协同），属于不同程序入口，不混入交互式 TUI。
- **官方遥测、静默外发与只写反馈**：`@deepseek-ai/dsh-otel`、`@deepseek-ai/dsh-session-telemetry-otel`、`@deepseek-ai/dsh-session-log-deepseek`、`@deepseek-ai/dsh-plugin-package-inventory-deepseek`、`@deepseek-ai/dsh-host-product-telemetry-otel`、`@deepseek-ai/dsh-command-feedback` 与 `@deepseek-ai/dsh-message-feedback`。不静默外发会话日志，也不保留缺少消费方的只写反馈路径。
- **同能力替代后端与实验翻译**：`@deepseek-ai/dsh-storage-sqlite`、`@deepseek-ai/dsh-session-persistence-sqlite`、`@deepseek-ai/dsh-web-search-exa` / `perplexity`、`@deepseek-ai/dsh-session-title-first-prompt-llm`、`@deepseek-ai/dsh-subagent-dsh-sdk`、`@deepseek-ai/dsh-experimental-cot-translation-bundle` 与 `@deepseek-ai/dsh-experimental-badge-skill-bundle`，已有主实现或已明确不做。

## 0.2.1-alpha.2 补充

- 工作目录服务与 `working_directory` 已挂载；文件操作、补全、新终端和状态路径跟随当前目录，原项目、权限和现有进程保持不变。
- 子代理使用 runtime-managed activation；本地孩子继续支持追问，ACP 等外部执行以 `external` 模式呈现生命周期，结果回到父会话，没有本地转录。EOF 与会话释放已接入等待和后代清理。
- 外部子代理集成不随包提供：原 Codex / Claude Code 随包 bundle 已退役；`/plugins` 仍支持官方与第三方 bundle 的安装／重装／更新／卸载、取消与脚本审批，旧 Codex/Claude bundle 在 `/plugins → Bundles` 中隐藏，旧 Profile 选择在启动时清理。
- Git worktree 的能力由 `/plugins` 中随产品安装的 bundle 提供（alpha.2 默认关闭，`0.2.2-rc.3` 起默认启用）：启用后使用公开 service/tool 和原 Access 创建与切换 checkout，不自动删除产物。
- 实验翻译和独立思考阅读未保留为产品能力，思考沿用 Turn 展示与过程展开。Worktree 不包含在下方历史 35 组口径中。
- Session Library 使用 `formatStatus` 标记历史日志，仅列出 header 与已有标签提示；启动不再批量迁移。列表、搜索结果和 `/resume` 的恢复入口确认后才激活迁移，CLI `--resume` 保留明确恢复语义。

## 0.2.1-rc.2 补充

- 插件兼容性按 `engines.dsh` 优先判定，未声明时才看 DSH peer；`omdsh plugin` 的预检已改用 app-boot 的公开评估函数，`/plugins` 展示 `requirements` 和 `restart-required` 的具体原因。C02 因此不再需要自行推导 peer 规则。
- 可替换插件在启用热重载时更新即生效，不能热重载时返回 `restartReason`；CLI 安装后仍需重启。C02 的入口与文案已对齐，真实替换仍按平台和运行模式验收。
- `standard`/`ptc`/`cordis` preset 已跟进上游 `dsh-time-context`，`minimal` 不挂；定时/新闻/日志类请求不再依赖模型猜日期。
- 上游新增官方 DeepSeek Search/Fetch API；TUI 已默认挂载并选择 `deepseek-search-api`/`deepseek-fetch-api`，使用上游 `DEEPSEEK_API_KEY` 或共享账户 token，并完成真实 key 的搜索与 news.qq.com 抓取验收。`dsh-web-search-deepseek` 与 `dsh-web-fetch-http` 仍挂载为可切换的 fallback。DeepSeek 账户路由已挂载，既复用 DSH 已有 grant，也能从 `/login` 经 loopback webServer 完成浏览器登录。
- 新增 `conversation.input.model.label`、用户消息、文本/图片展示、新会话页和模型选择器扩展位，属于 Web 客户端 slot；omdsh 自绘终端 Chrome，不消费这些 slot。
- 新增实验性 Session 状态记录接口与插件市场 bundle。前者可供 E11/E16 一类未来插件使用，后者是 Web 插件页能力；均未改变现有 TUI 能力口径。
- `dsh-session-persistence-jsonl` 改为 Cordis 插件；产品组合、会话格式（v4）和恢复路径不变，只有直接挂载该包的测试改为命名空间插件。
- 子代理请求移除 `toolFilter`/`persona`、新增 `agentPreset`；omdsh 的 ACP 组合本来就不设置前两者。C05 后因没有反馈消费方而移除，见下表。

## 统计结论

| 范围 | 数量 | 口径 |
| --- | --- | --- |
| 核心交互与运行时 | 11 项跟踪，8 项已实现、2 项部分支持、1 项已移除 | C01–C04、C07、C09–C11 已实现对应产品入口；C05 已移除；C06 以 `!` 卡片执行命令行，不提供全屏控制台；C08 保留文件预览但不再提供目录浏览；Windows 仍待实机验收 |
| 可选或实验扩展 | 19 组 | E01–E04、E08、E11–E12、E17 已实现（其中 E08 真实桌面与 OS 权限仍待本机人工验收）；其余部分已有通用 MCP、Skill 或 provider seam，但缺少对应官方能力的配置、交互与真实环境验证 |
| 独立宿主模式 | 4 组 | SDK、ACP server、Web/Desktop 与浏览器 Worker，需要独立入口和生命周期 |
| 同能力替代 provider | 1 组 | Search、Storage、Title 已有实现，不计为整项缺失 |

初始盘点的 35 个能力组不是 35 个 bug，也不等同于 35 个包；其中九项已完成对应产品入口，持久终端提供行输入控制台。若“全部支持”指上游所有可交付能力，应分别验收默认核心功能、按需启用的扩展和独立宿主；不能将互斥 provider、实验权限模式或外发日志全部默认启用。这个盘点没有给覆盖率百分比：上游包粒度不同，且真实平台/外部环境尚未逐一验收。

## 核心交互与运行时跟踪（11 项）

这组按可交付的用户能力统计。运行时已有功能与缺少的专门交互分别标明，不能因 Web 页面未移植就称后端不存在。

| ID | 能力 | 状态 | 当前实现与缺口 | 补齐条件 | 证据 |
| --- | --- | --- | --- | --- | --- |
| C01 | 异步问答 timed | 已实现 | timed 默认 120 秒，已接入 claim/倒计时、编辑与 Take time、显式跳过、pending 提示、/questions 和补答转录；legacy 与 -1 保留。 | 已覆盖整批 deadline、排队超时、取消/卸载、重复补答、日志恢复以及 Standard/PTC 真实 CLI；PTC 外层执行预算不随 Take time 暂停，未记录结果的中断问题仍受上游恢复限制。 | [上游](https://github.com/deepseek-ai/deepseek-harness/blob/dsh-v0.2.1-alpha.1/packages/interaction/tool-ask-user/README.md)；[omdsh](../../packages/tui/omdsh-tui/src/session/interaction-adapter.ts) |
| C02 | 运行中的插件管理与 HMR | 已实现 | /plugins 提供运行态条目、bundle 启停与安装/移除，显示阶段、取消及完整诊断路径；已挂 published plugin-manager/HMR。 | CLI 与运行态安装共用 Profile 写锁；待执行脚本显式授权，失败/取消由上游事务恢复文件。已安装代码替换仍要求重启，源码监视需显式指定目录。 | [上游](https://github.com/deepseek-ai/deepseek-harness/blob/dsh-v0.2.1-alpha.1/packages/boot/plugin-manager/README.md)；[omdsh](../../packages/tui/omdsh-tui/src/commands/plugins.ts)；[真实入口测试](../../apps/omdsh/src/plugin-management.spec.ts) |
| C03 | 官方插件配置面板 | 已实现常用配置表单 | /settings 按 General、Models、Plugins、Terminal 收编自带能力，不再设顶层 Advanced 标签；未收编 live 字段与后装插件字段通过 /plugins → Configure plugins 或 YAML 配置；子代理模型白名单默认关闭，并在新会话取样。 | 按路径编辑并校验、显示继承/覆盖、重置、拒绝旧 revision；API-key/ref 配对走 credentials。插件名称使用易读标签，字段显示 schema 帮助；Subagent 允许模型使用可搜索多选目录，其余结构化字段使用 JSON；包含密钥的复合字段保留给 /login 或所属配置入口，普通非 live 选项仍用 Profile。 | [上游](https://github.com/deepseek-ai/deepseek-harness/blob/dsh-v0.2.1-alpha.1/packages/settings/settings/README.md)；[omdsh](../../packages/tui/omdsh-tui/src/runtime/plugin-settings.ts) |
| C04 | Creator/Cordis 创作与 preset 诊断 | 已实现 | Cordis 加载已发布组合/插件开发 Skills、只读 API 查询与权限门控 plugin_manager；/agent 展示 broken preset，/agent inspect 显示声明、激活/隔离失败及当前会话保留的实际模块。 | 安装复用 C02；已有 Agent 保留原 revision。公开 API 不提供可展示的 revision 编号，因此展示其真实保留组成，不发明编号。 | [上游](https://github.com/deepseek-ai/deepseek-harness/blob/dsh-v0.2.1-alpha.1/packages/bundle/web-app/presets/cordis.patch.yml)；[omdsh](../../apps/omdsh/config/presets/cordis.patch.yml)；[诊断](../../packages/tui/omdsh-tui/src/commands/session-configuration.ts) |
| C05 | 逐条 Assistant 消息反馈 | 已移除 | 曾由 `/rate` 提供：列出 append-origin 的正式 Assistant 消息，记录正面/负面评价、固定分类与可选备注。移除理由：反馈只写入本地 Session 日志，没有读取、导出或外发消费方，读者记录后没有任何路径会用到它，符合 `docs/design/philosophy.md` 范围原则中"不写没人需要的能力"。`dsh-message-feedback` 服务随之从组合中撤下。 | 上游 session 级 `/feedback` 同样因缺少读取/外发消费方而不挂载；若将来接入真正的消费方（如产品统计或 OTel 上报），应连同该消费方一起重新评估。 | [上游](https://github.com/deepseek-ai/deepseek-harness/blob/dsh-v0.2.1-alpha.1/packages/feedback/message-feedback/README.md)；[组合](../../apps/omdsh/config/cordis.yml) |
| C06 | 用户可操作的持久终端 | 不提供独立控制台 | `!` 在 composer 中执行一行命令，输出作为卡片流式写入转录并就地定型；`Ctrl+C` 中断。上游 terminals 注册表仍由 composer Shell 复用，保留目录、环境与独占 send。 | 曾经的全屏终端控制台已移除：在 TUI 里再跑一个交互式 TUI 体验差，需要长期观察进程的用户应当直接用自己的终端。原始 PTY 附着、任意全屏程序及 resize 转发因此不再支持。 |
| C07 | 通用文件附件与历史附件查看 | 已实现 | `/attach` 流式保存、可取消并返回字节回执；composer 暂存引用，支持文件单独提交、排队编辑和回退。`/attach`（不带路径）校验并预览或打开历史原件。 | 路径选择为 TUI 文本输入；外部打开需要 provider 提供本地路径。图片沿用终端能力降级。 | [上游](https://github.com/deepseek-ai/deepseek-harness/blob/dsh-v0.2.1-alpha.1/packages/client/file-upload/README.md)；[omdsh](../../packages/tui/omdsh-tui/src/commands/files.ts) |
| C08 | 文件浏览、预览与交付物打开 | 部分实现，浏览入口已移除 | 文件预览仍由工具卡片的路径、`/attach` 和 `/diff` 复用：文本/Markdown/代码渲染、同目录 Previous/Next、Open 与 Editor 动作。工作区文件定位由 `@` 补全承担，Agent 写出的文件由回合的 Changed files 报告。 | 曾有的 `/files` 全屏目录浏览已移除：`@`、工具路径与 Changed files 已覆盖它提供的一切，而它要求读者额外学一个模式。因此不再提供逐级目录树作为独立入口。 | [上游](https://github.com/deepseek-ai/deepseek-harness/blob/dsh-v0.2.1-alpha.1/packages/client/ui-deliverables/README.md)；[omdsh](../../packages/tui/omdsh-tui/src/runtime/file-review.ts) |
| C09 | Workflow 分阶段运行呈现 | 已实现 | 子代理条基于 tool-workflow/* durable events 以首行显示最近三次运行的名称、状态与最新阶段；与实时生命周期状态分别呈现，恢复时重放。 | Enter 打开已有子会话；完整记录通过 /trajectory 查看。不提供拓扑编辑器或脚本日志。 | [上游](https://github.com/deepseek-ai/deepseek-harness/blob/dsh-v0.2.1-alpha.1/packages/client/ui-workflow-run/README.md)；[omdsh](../../packages/tui/omdsh-tui/src/session/workflow-projection.ts) |
| C10 | 完整 Session 日志归档 | 已实现 | `/export archive [path]` 使用公开 persistence read handles 导出逻辑 header/event JSONL、后代子会话及校验后的原始附件，manifest 将 opaque IDs 映射到安全路径。 | ZIP 未压缩上限 64 MiB，不覆盖已有目标，失败/取消删除本次残缺输出。运行中会话分别取样；归档不脱敏，不提供自动导入。 | [上游](https://github.com/deepseek-ai/deepseek-harness/blob/dsh-v0.2.1-alpha.1/packages/session-query/session-log-export/README.md)；[omdsh](../../packages/tui/omdsh-tui/src/runtime/session-archive.ts) |
| C11 | Windows 持久终端 dialect | 已实现配置，待 Windows 实机验收 | 持久终端按 process.platform 选择 pwsh/bash，沿用上游默认 shellPath/args；组合回归已覆盖当前平台。 | Windows 原生 open/send/read/interrupt/close 仍需对应环境；macOS 和配置测试不能替代该验证。 | [上游](https://github.com/deepseek-ai/deepseek-harness/blob/dsh-v0.2.1-alpha.1/packages/terminal/terminal-bash/README.md)；[omdsh 配置](../../apps/omdsh/config/cordis.yml#L335-L336) |

## 扩展与可选能力

以下状态依据 [产品组合](../../apps/omdsh/config/cordis.yml)、[CLI 依赖](../../apps/omdsh/package.json)、[Profile 组合入口](../../apps/omdsh/src/profile.ts)和 [TUI 源码](../../packages/tui/omdsh-tui/src)。上游固定 tag 链接是能力契约和限制的来源；默认未挂载的可选能力不会自动变成产品缺陷。

| ID | 能力 | 当前支持 | 补齐的实际工作 | 上游限制与来源 |
| --- | --- | --- | --- | --- |
| E01 | Claude Code / Codex command hooks 兼容 | 已移除：曾挂载 `hook-settings` 兼容桥，但只覆盖同步 command hook 子集，无法覆盖完整语义，且作者不使用外部 hook 配置 | 不再挂载 `@deepseek-ai/dsh-hooks-codex` / `@deepseek-ai/dsh-hooks-claude-code`；旧 Profile 中的 `hook-settings` 覆盖行由启动清理移除。原生能力使用 DSH 插件、命令与工具 | 上游桥接只支持部分事件与参数形状，无法承诺完整 Claude Code / Codex hook 语义；强行兼容容易引入静默差异。[Claude bridge](https://github.com/deepseek-ai/deepseek-harness/blob/dsh-v0.2.1-alpha.1/packages/hooks/hooks-claude-code/README.md)、[Codex bridge](https://github.com/deepseek-ai/deepseek-harness/blob/dsh-v0.2.1-alpha.1/packages/hooks/hooks-codex/README.md) |
| E02 | 持久提醒与定时任务 | 已实现 | `dsh-schedule` 挂在 storage-domain 之后，`dsh-tool-schedule` 作为全局工具行（minimal 的 allow 列表自然隐藏，子代理由工具自身拒绝）。TUI 提供 `sessionController.resolveAgent` 后台适配：活会话直接返回，冷会话按记录 preset 与当前默认模型恢复并常驻，只 `followup` + flush，不切换当前界面。`/schedule` 支持列表、实时状态、分页投递记录、改名称/指令、暂停、恢复、立即投递与删除；立即投递不移动下一次执行时间，定时修改由模型工具完成。进程内 `/loop` 已移除。 | 已用真实入口验证服务启动、空列表与 standard/minimal 工具可见性；真实定时器测试覆盖活会话投递，以及重启后冷会话恢复投递（`after_seconds` 到期）。Windows 实机仍待验收。 | 支持一次、固定间隔、daily、weekly、五字段 cron；宿主必须运行，非恰好一次、没有自动失败重试定时器；任务只投递原会话，不支持子 Agent 创建。[Schedule](https://github.com/deepseek-ai/deepseek-harness/blob/dsh-v0.2.1-alpha.1/packages/schedule/schedule/README.md)、[工具](https://github.com/deepseek-ai/deepseek-harness/blob/dsh-v0.2.1-alpha.1/packages/schedule/tool-schedule/README.md)、[适配器](../../apps/omdsh/src/session-controller.ts)、[命令](../../packages/tui/omdsh-tui/src/commands/schedule.ts) |
| E03 | 模型时间与时区上下文 | 已实现 | Standard/PTC/Cordis preset 挂载上游 `dsh-time-context`，Minimal 与 BTW 不挂；注入带 ISO 时间、终端进程时区与 elapsed，默认 10 分钟节流。真实回合断言 Standard 注入、Minimal 不注入。 | 终端宿主使用进程时区，没有浏览器请求级时区；注入是 durable user-role 消息，会占用模型输入 token，但转录不显示、Markdown/HTML 导出也跳过。 | [Time context](https://github.com/deepseek-ai/deepseek-harness/blob/dsh-v0.2.1-alpha.1/packages/context/time-context/README.md)、[preset 测试](../../apps/omdsh/src/time-context.spec.ts) |
| E04 | 终端多路复用位置上下文 | 已实现默认开启：Settings → Plugins → Tools 的 Multiplexer location context 默认开启，不在受支持窗格时零开销不挂载 | 由 `@agi-fans/dsh-tui/multiplexer-settings` 包装自带 `multiplexer-context`，统一支持 tmux、Herdr、Zellij，并在主表单暴露实时 `enabled`，`refreshIntervalMs` 保留在高级插件字段或 YAML；各 provider 先验证实际窗格再注入会话/标签/窗格/布局变更 | 每个 Turn 首步检查自己的位置，只提供元数据与布局，不读取相邻窗格正文；POSIX 检测不可用时不注入；Herdr 通过 `HERDR_ENV=1`、`HERDR_PANE_ID` 与 `pane.layout` CLI 读取布局，Zellij 通过 `ZELLIJ_PANE_ID` 与 `action list-panes --json` 读取，tmux 通过 tty 校验与 `display-message` 读取。[包装器](../../packages/tui/omdsh-tui/src/runtime/multiplexer-settings.ts)、[核心](../../packages/tui/omdsh-tui/src/runtime/multiplexer-context.ts) |
| E05 | 官方 Office 工作流与结构校验 | 已有通用 Skill 加载，但未提供官方 `office-docx/pptx/xlsx` 的完整环境 | 选配 `dsh-skill-office`，提供 Python 与 authoring libraries、独立 Node/LibreOffice Kit 路径、文件交付和需要时的图片预览；可使用宿主现有环境，也可单独交付受支持的 runtime payload | Skill 包不安装 Python/authoring libraries；结构检查不能证明分页、字体或公式重算。`load_workspace_dependencies` 必须有真实 payload，不应为包齐全而虚构路径。[Office](https://github.com/deepseek-ai/deepseek-harness/blob/dsh-v0.2.1-alpha.1/packages/skill/skill-office/README.md)、[运行时查询](https://github.com/deepseek-ai/deepseek-harness/blob/dsh-v0.2.1-alpha.1/packages/skill/tool-workspace-dependencies/README.md) |
| E06 | 官方 DSH badge Skill | 已有 Skill seam；官方 badge provider 未挂载，上游默认禁用 | 可选挂载 `dsh-skill-badge`，验证其目录资源/PNG 能被现有工具使用即可，无需另建 TUI | 仅一个固定 attribution Skill；远程 Markdown 依赖 Shields.io，可使用附带 PNG。应保持可选，不能强制代理给所有产物加徽标。[Badge](https://github.com/deepseek-ai/deepseek-harness/blob/dsh-v0.2.1-alpha.1/packages/skill/skill-badge/README.md) |
| E07 | 浏览器自动化 | MCP 是现有通用入口；没有官方专用 browser-use provider 的产品配置/验证 | 选择一个 provider：Playwright MCP、Chrome DevTools MCP 或 Stagehand；补会话级启动/连接/清理、浏览器复用/attach 配置、截图附件及失败诊断。无需同时挂三个 provider | 均实验且 Chromium-only；attach 排他性不是跨进程锁；恢复日志不恢复浏览器状态，取消不能撤销已点击的动作。Stagehand 另需其原生模型，当前不支持 DeepSeek endpoint/baseURL。[Playwright](https://github.com/deepseek-ai/deepseek-harness/blob/dsh-v0.2.1-alpha.1/packages/experimental/browser-use-playwright-mcp/README.md)、[DevTools](https://github.com/deepseek-ai/deepseek-harness/blob/dsh-v0.2.1-alpha.1/packages/experimental/browser-use-chrome-devtools-mcp/README.md)、[Stagehand](https://github.com/deepseek-ai/deepseek-harness/blob/dsh-v0.2.1-alpha.1/packages/experimental/browser-use-stagehand-native/README.md) |
| E08 | 桌面 computer-use | 已实现按需开启（macOS / Windows，默认关闭；Linux 禁用）：挂 `dsh-cua`、`dsh-computer-use` 与按平台可选的 `dsh-cua-macos` / `dsh-cua-windows`；上游 `0.3.0-rc.3` 默认改为开启，omdsh 在组合中显式保留 `ui-cua.enabled: false` | `/settings → Plugins → Tools → Computer use` 提供免重启实时开关、系统键鼠输入策略、macOS 辅助功能/屏幕录制权限检查与申请、Windows 桌面/截图/提权状态查看以及已保存应用授权撤销/重试；运行时应用与系统输入确认复用现有 Harness User Questions，支持上游首次使用说明与默认 30 秒 `approvalTimeoutMs`（TUI 显示超时倒计时并可用 Ctrl+T 暂停），`offerSkill: true` 随上游默认启用 `computer-use` skill；转录工具卡支持 `cua` 与 `cua_run_code`；不挂载 Desktop 专用的 `dsh-cua-animations` 与 `dsh-app-cast`。真实桌面执行与系统权限弹窗仍需 macOS/Windows 本机人工验收 | 仅支持 macOS 与 Windows，安装 npm 包不自动授予 OS 权限，也不能回滚已经发送的键鼠输入。[Computer Use 子系统](https://github.com/deepseek-ai/deepseek-harness/blob/dsh-v0.3.0-rc.4/docs/subsystems/computer-use.md)、[设置入口](../../packages/tui/omdsh-tui/src/runtime/cua-settings.ts)、[产品组合](../../apps/omdsh/config/cordis.yml) |
| E09 | 通过 SSH 远程工作区执行 | 已移除：曾以实验性 `exec-host` 方案提供远端 SSH 执行环境；按桌面版插件清单不再随包提供，产品固定使用本地 fs/subprocess/sandbox provider | 若未来随桌面版恢复远端工作区，再按上游方案重新评估；当前不挂载相关包、`/env` 远程切换与 `--env` 参数 | 上游只支持 POSIX host→POSIX endpoint，无自动 provisioning、重连或 replay；直接复用上游 Web 工作区 UI 仍有本地路径假设。[SSH](https://github.com/deepseek-ai/deepseek-harness/blob/dsh-v0.2.1-alpha.1/packages/ssh/ssh/README.md) |
| E11 | Agent Teams：可继续子代理与共享 CAS 任务面板 | 已实现按会话开启：挂载 `dsh-agent-team`（默认关闭，最大 256 任务）与 `dsh-tool-agent-team` | `/team [on\|off\|status]` 按会话开启／关闭 Team 模式并查看共享任务面板、前置依赖、负责人与 `writeScopes` 冲突提示；转录工具卡提供 `team_task_*` 语义化呈现，与 `subagent`／`send_message`／`wait_agent` 共存 | 单进程共享同一 checkout，无自动 worktree/merge/文件锁；`writeScopes` 只是 advisory。[Team](https://github.com/deepseek-ai/deepseek-harness/blob/dsh-v0.2.2-rc.3/packages/subagent/agent-team/README.md)、[命令](../../packages/tui/omdsh-tui/src/commands/team.ts) |
| E12 | Auto permission：LLM 自动审查工具动作 | 已实现默认启用 bundle：`dsh-experimental-auto-review` 随产品安装并在 `/plugins` → Bundles 默认启用（默认会话 Access 仍为 `workspace-write`） | `/permission` 提供会话级 **Auto review**（`auto`），切换前弹出无沙箱风险与额外模型开销确认，composer 显示警告色徽标，审批提示优先展示多语言 `displayReason`（记住规则仍哈希语言无关 `reason`） | 不写入 Default access；不是文件沙箱，PTC 程序的直接 Node effects 与外层 `run_code` 不受 inner-tool review；分类可能错判，不能承诺安全保证。[Auto review](https://github.com/deepseek-ai/deepseek-harness/blob/dsh-v0.2.2-rc.3/packages/experimental/auto-review/README.md)、[权限选择器](../../packages/tui/omdsh-tui/src/commands/permission.ts) |
| E13 | Claude Code Mods 兼容与 AbovePrompt band | 没有挂载 bridge，也没有适配 mod UI band | 挂实验 bridge 和受支持 mods，映射其 command/tool/hook 贡献；实现 omdsh-native band 与按钮事件，保持 footer/composer/滚动契约 | 只是 alpha 接口兼容演示；只有 AbovePrompt 绘制位置，Pane/Input/hotkeys 和多种 UI 操作未服务，不能承诺完整 Claude Mods。[Bridge](https://github.com/deepseek-ai/deepseek-harness/blob/dsh-v0.2.1-alpha.1/packages/experimental/claude-code-mods/README.md)、[Web band](https://github.com/deepseek-ai/deepseek-harness/blob/dsh-v0.2.1-alpha.1/packages/experimental/client-ui-claude-code-mods/README.md) |
| E14 | 语音输入与转写 | TUI 没有录音入口；未产品化 | 复用 speech-to-text seam 与 SenseVoice provider，增加终端宿主录音/设备/取消适配，转写结果先放入可编辑 composer；Web microphone/Remote UI 不能直接用于 TUI | 上游 bundle 默认禁用，只有本地 recognizer；native runtime 与首次模型下载有真实磁盘/网络成本，语音本身不直接进入模型。[Voice bundle](https://github.com/deepseek-ai/deepseek-harness/blob/dsh-v0.2.1-alpha.1/packages/experimental/voice-input-bundle/README.md)、[SenseVoice](https://github.com/deepseek-ai/deepseek-harness/blob/dsh-v0.2.1-alpha.1/packages/experimental/speech-to-text-sensevoice/README.md) |
| E15 | Python PTC runtime | 上游已于 `0.2.3-alpha.2` 移除；已有 Node PTC（默认 scoped REPL） | 不再适用：上游已退役 `ptc-runtime-python`，Node PTC 统一演进为 `persistent-in-memory` scoped REPL | 历史记录见 [`dsh-v0.2.1-alpha.1` Python PTC](https://github.com/deepseek-ai/deepseek-harness/blob/dsh-v0.2.1-alpha.1/packages/experimental/ptc-runtime-python/README.md) |
| E16 | 原始 Session/Chat inspector 与 Host CDP 调试 | 已有 TUI `/trajectory` 和子 Agent 检查；不含 Web 原始日志/Chat node inspector 或跨 realm CDP | 原始日志可用自己的 TUI inspector 消费已公开事件；若要原样的 Web inspector/CDP，需要额外 HTTP/client 宿主与开发工具 composition，不能将 Web widgets 直接装到 TUI | Raw data 不脱敏；旧日志需分页；CDP 的 Memory/Performance 是 Host，Client active debugging 不支持。属于开发工具，不能因缺失而称会话不可观察。[Session inspector](https://github.com/deepseek-ai/deepseek-harness/blob/dsh-v0.2.1-alpha.1/packages/experimental/session-inspector/README.md)、[CDP inspector](https://github.com/deepseek-ai/deepseek-harness/blob/dsh-v0.2.1-alpha.1/packages/experimental/inspector/README.md) |
| E17 | DeepSeek 账户浏览器登录与 account-token 模型路由 | 已实现 | 挂载 `deepseek-account`、`llm-deepseek-account` 与 `dsh-host-webserver`；`/login` 可发起浏览器登录（loopback 127.0.0.1 随机端口、仅 `/oauth/callback`），也可复用 DSH Web/Desktop 已建立的 grant；账户状态、登出、取消/过期、有效账户通知查看／动作／忽略上报与 `/model` 账户路由均已接入 | 远程宿主需要 SSH local forwarding；上游无 token refresh flow，登出重试不持久化；API key 路由继续可用 | [账户](https://github.com/deepseek-ai/deepseek-harness/blob/dsh-v0.2.2-rc.3/packages/credentials/deepseek-account/README.md)、[账户模型路由](https://github.com/deepseek-ai/deepseek-harness/blob/dsh-v0.2.2-rc.3/packages/llm/llm-deepseek-account/README.md) |
| E18 | 外发会话日志与产品统计 | 有本地会话日志；没有这几种外发路径 | 分别接入：① `dsh-session-log-deepseek` 向 official API 附带增量 canonical log；② OTel session backend 在明确 feedback 后发授权前缀；③ product telemetry 由产品显式提交使用事件。三者配置/接收端/触发不同，需各自披露、可关闭、redaction 与失败语义，不能混称已上传 | official API suffix 没有内建脱敏且拒绝字段会使模型请求失败；OTel 是 best-effort 且默认需明确 feedback 才上传，挂包不代表 warehouse 收到；产品统计挂载本身不自动采集。[API 日志](https://github.com/deepseek-ai/deepseek-harness/blob/dsh-v0.2.1-alpha.1/packages/session/session-log-deepseek/README.md)、[OTel 日志](https://github.com/deepseek-ai/deepseek-harness/blob/dsh-v0.2.1-alpha.1/packages/session/session-telemetry-otel/README.md)、[产品事件](https://github.com/deepseek-ai/deepseek-harness/blob/dsh-v0.2.1-alpha.1/packages/host/product-telemetry-otel/README.md) |
| E19 | 向 DeepSeek 请求报告 active plugin package inventory | 当前有配置 dump 与插件 CLI 管理，但未向 official API 附带 `dsh_plugin_packages` | 可选挂 `dsh-plugin-package-inventory-deepseek`（需要 Loader/live agents/deepseekLlmApiExtensions），明确数据去向并验证 Agent 所属实际激活包。UI 上的运行时 inventory 另归核心插件管理，不重复统计 | 只识别 Loader-backed npm package；不含无 package identity 的动态 child fibers，原地更换 package manifest 的版本需重启。[请求 inventory](https://github.com/deepseek-ai/deepseek-harness/blob/dsh-v0.2.1-alpha.1/packages/llm/plugin-package-inventory-deepseek/README.md) |
| E20 | GitHub webhook 自动创建工作会话 | TUI 无公网 HTTP ingress，也没有 webhook rule/runtime | 需要 opt-in 后台/HTTP 宿主、webhook runtime、签名验证 adapter 与可信 rules；接入 workspace/session lifecycle，提供新会话发现入口，不能让外部请求直接争夺当前 composer | fire-and-forget，无 durable queue/retry/dedup，HTTP 202 不代表 Agent 成功；TLS由部署方提供，重复投递可能重复会话。[Webhook](https://github.com/deepseek-ai/deepseek-harness/blob/dsh-v0.2.1-alpha.1/packages/webhook/webhook/README.md)、[GitHub adapter](https://github.com/deepseek-ai/deepseek-harness/blob/dsh-v0.2.1-alpha.1/packages/webhook/webhook-github/README.md) |

## 可替换 Provider 的覆盖口径

| ID | 组合选择 | 当前支持 | 接入条件与来源 |
| --- | --- | --- | --- |
| P01 | Search / Storage / Title 的替代实现 | Web search、存储、自动标题均已支持，其中默认会话标题已切换为 `@deepseek-ai/dsh-session-title-all-prompts-llm`（`maxOutputTokens: 4096`）；未内置所有替代 provider 不计为整项能力缺失 | Exa/Perplexity 可替换或补充已有 DeepSeek search，并配置 provider selection；SQLite KV 可替换 JSON storage；多轮 `all-prompts` 标题已在 `session-title-llm` 行默认挂载。应通过公开 seams、精确版本与组合配置接入，避免同名 service 双挂。[Exa](https://github.com/deepseek-ai/deepseek-harness/blob/dsh-v0.2.1-alpha.1/packages/web/web-search-exa/README.md)、[Perplexity](https://github.com/deepseek-ai/deepseek-harness/blob/dsh-v0.2.1-alpha.1/packages/web/web-search-perplexity/README.md)、[SQLite storage](https://github.com/deepseek-ai/deepseek-harness/blob/dsh-v0.2.1-alpha.1/packages/storage/storage-sqlite/README.md)、[all-prompts title](https://github.com/deepseek-ai/deepseek-harness/blob/dsh-v0.2.2-rc.3/packages/session/session-title-all-prompts-llm/README.md) |

## 跨宿主能力

这些是另一种程序入口或客户端，不是 TUI 内多一个按钮。若“全部支持”包括这些能力，需要明确 omdsh 是否也要成为 SDK、HTTP 与 Desktop 宿主；不能默认挂载全部上游 bundle，因为它们拥有不同 stdin/stdout、服务和生命周期。

| ID | 能力 | 当前支持 | 所需边界与上游来源 |
| --- | --- | --- | --- |
| H01 | omdsh 自身作为 TypeScript/Python SDK JSON-RPC runtime | 没有公开 SDK stdio 模式；SDK child provider 是消费远程子进程，不能算导出自己的 SDK | 可复用 `dsh-sdk-jsonrpc-server`，但需独立启动 composition/入口、stdout 协议纯净、EOF/信号/关闭/恢复验证；不能与交互式 TUI 同时拥有 stdio。[SDK app](https://github.com/deepseek-ai/deepseek-harness/blob/dsh-v0.2.1-alpha.1/packages/bundle/sdk-app/README.md)、[TS SDK](https://github.com/deepseek-ai/deepseek-harness/blob/dsh-v0.2.1-alpha.1/packages/sdk/client/README.md)、[Python SDK](https://github.com/deepseek-ai/deepseek-harness/blob/dsh-v0.2.1-alpha.1/python/sdk/README.md) |
| H02 | omdsh 自身作为 ACP server | 已可消费 `dsh --profile acp` 子 Agent；omdsh 自己未提供 ACP stdio server | 独立 composition 挂 `dsh-acp`，验证 ACP methods/capabilities、路由/推理参数、取消、标准 MCP 声明与持久会话；上游 automation-only 能力不能冒充完整 IDE 私有扩展。[ACP app](https://github.com/deepseek-ai/deepseek-harness/blob/dsh-v0.2.1-alpha.1/packages/bundle/acp-app/README.md)、[协议支持矩阵](https://github.com/deepseek-ai/deepseek-harness/blob/dsh-v0.2.1-alpha.1/packages/acp/acp/README.md) |
| H03 | Web / Desktop 客户端宿主 | 产品是终端 TUI，公开 Astro 站点只是文档，不是 Agent Web host | 若纳入目标，需要独立 omdsh-owned app 与 HTTP/Remote/client composition，决定是否复用上游客户端公开包。不能把整个上游 Web/desktop 模型直接搬入当前 TUI；Web 专用设置、预览、开发工具归该宿主。[Web app](https://github.com/deepseek-ai/deepseek-harness/tree/dsh-v0.2.1-alpha.1/apps/web)、[Desktop app](https://github.com/deepseek-ai/deepseek-harness/tree/dsh-v0.2.1-alpha.1/apps/desktop)、[Web bundle](https://github.com/deepseek-ai/deepseek-harness/blob/dsh-v0.2.1-alpha.1/packages/bundle/web-app/cordis.patch.yml) |
| H04 | 浏览器内 Web Worker Harness runtime | 当前为 Node 终端宿主；未提供 browser-only runtime | 独立前端 app，配套 webworker runtime/packer、VFS image、Node compatibility 与 postMessage tunnel；不应在 Node TUI 中同时挂另一整套 runtime。[公开包与 exports](https://github.com/deepseek-ai/deepseek-harness/blob/dsh-v0.2.1-alpha.1/packages/experimental/webworker-runtime/package.json)、[worker-host](https://github.com/deepseek-ai/deepseek-harness/blob/dsh-v0.2.1-alpha.1/packages/experimental/webworker-runtime/src/worker-host.ts)、[packer](https://github.com/deepseek-ai/deepseek-harness/blob/dsh-v0.2.1-alpha.1/packages/experimental/webworker-packer/package.json) |

## 已有能力与不重复统计项

当前组合已经提供流式对话、Node PTC、模型与推理选择、API-key/账户/pi-ai 路由、辅助模型槽位、多目录工作区会话环境、时间上下文与多步进度汇报指引、读写编辑与搜索、平台化 shell 工具、沙箱与审批、Plan、持久会话与恢复/回退、会话库/标题/pin、全文检索与会话引用、Skills/项目指令、MCP tools/resources、按配置启用的 LSP、Web search/fetch、目标循环与 todo、进程内 spawn/fork 和 ACP 隔离子任务、子代理名册/steering、后台任务、present/changed-file/diff、Token/Cache/TTFT 统计，以及转录与 trajectory 检查。历史日志中的 Workflow 运行与成员记录继续在 Agent Hub 中只读展示。依据为[产品配置](../../apps/omdsh/config/cordis.yml)、[preset](../../apps/omdsh/config/presets)、[命令注册](../../packages/tui/omdsh-tui/src/commands)和[会话控制器](../../packages/tui/omdsh-tui/src/session/session-controller.ts)；这里的“已有”不宣称所有 provider 与平台组合均完成真实环境验收。

- 多轮 LLM 自动标题（`dsh-session-title-all-prompts-llm`）与 `session-projection-cache` 已挂载，不能再计作遗漏。[产品配置](../../apps/omdsh/config/cordis.yml)
- `/trajectory` 已有 Turn/Step 导航；`session-turn-outline` 可以作为分页/摘要的可选实现，但没挂这个投影不能直接算缺少整项导航能力。只有证实当前性能或定位能力不足时才接入。[现有视图](../../packages/tui/omdsh-tui/src/views/trajectory.ts)、[上游投影](https://github.com/deepseek-ai/deepseek-harness/blob/dsh-v0.2.1-alpha.1/packages/session/session-turn-outline/README.md)
- MCP prompt templates 在该上游版本本身尚未支持，不属于 omdsh 遗漏。[MCP client](https://github.com/deepseek-ai/deepseek-harness/blob/dsh-v0.2.1-alpha.1/packages/mcp/mcp-client/README.md)
- `dsh-invariants` 已被目标上游版本移除，产品随之清理；不为支持旧包而恢复已撤销的能力。[迁移记录](deepseek-harness.md#依赖基线)

## 建议补齐顺序

1. C01–C04 与 C11 已完成当前批次实现。插件/设置/preset 基础提供后续扩展共用的安装、启停、诊断与配置路径；保留表中列出的平台及编辑边界。
2. C07–C10 已提供附件、文件预览、Workflow 状态及完整 ZIP 归档；C05 的逐条消息反馈已移除，C06 以 `!` 卡片执行命令行。原始 PTY 附着是明确放弃的能力，不是待办：需要在 TUI 内长期观察进程的用户应当直接使用自己的终端。不移植 Web 组件。
3. 按可选组合补齐清单中保留的扩展条目。E01 已移除 command hooks 兼容桥，E02 已提供持久提醒，E03 已挂载时间上下文，E04 已默认开启带真实窗格校验的通用终端多路复用位置上下文（支持 tmux、Herdr、Zellij），E08 已在 macOS/Windows 提供默认关闭的内置桌面 Computer Use（真实桌面与 OS 权限仍需本机验收），E11 已提供按会话开启的 Agent Teams，E12 已默认启用 Auto review bundle，E17 已提供账户登录与路由；后续优先 Office 等可选扩展；浏览器、SSH、原生子 Agent 和语音需配套真实环境。Agent Teams、Auto review、Mods、Python PTC 等维持实验标识和平台限制。
4. H01–H04 独立规划为宿主入口。SDK/ACP 不与 TUI 争用 stdio；Web/Desktop/Worker 不混入现有终端 composition。

每个能力的完成标准是发布产物可用、配置入口可发现、失败/取消可呈现、恢复与清理符合自身契约，并通过相应平台和环境的验证。E18/E19 的外发数据路径单独提供明确启用与关闭方式，不将本地支持等同远端已经收到数据。实施进度以核心表状态为准；其余扩展与宿主未因升级依赖而自动获得完整支持。

## 验证范围

2026-10-04，在 macOS 工作区通过 `pnpm install`、`pnpm typecheck`、`pnpm test`、`pnpm build`、`pnpm check:md`、`pnpm check:boundaries`、`pnpm smoke:happy`、`pnpm smoke` 与 `git diff --check`。Standard/PTC 问答、插件安装/启停/移除、配置冲突、两种 command-hook bridge 的首轮调用和 ZIP 归档均通过真实 CLI 或已发布 mock LLM 验证。回归覆盖分页读句柄关闭、附件流取消与草稿恢复、Workflow 重放、浮层返回、编辑器失败后 raw input 恢复，以及 Plugins 设置的并发版本和 credential reference 保护。

真实 PTY 覆盖文件预览、持久终端的输入/重连/确认关闭、附件暂存、Settings 字段表单返回、回退及退出。没有使用真实模型账号验证，也未在 Windows 上执行持久终端；长时间 hook 脚本与额外外部环境仍按对应能力单独验收。

## 发布产物检查与不纳入项

两个产品包从构建输出暂存打包，全部 56 个 export 目标都存在于 tarball 中。真实 tarball 隔离安装后，通过原生 Node 的完整 PTY 流程；安装目录的包布局用于这一验证，不依赖开发时 PNPM/tsx 的工作区搜索路径。参考子模块内部保持干净，运行时依赖和符号链接没有指向 `refs/`。

本次从 npm registry 读取 72 个精确 `0.2.1-alpha.1` 包的元数据，并下载对应 tarball 校验 registry integrity 与非 wildcard exports 的目标文件：全部通过，没有缺失入口，发布依赖/peer 中没有 `workspace:` 协议。范围包含扩展表涉及的 service/provider/tool/client 包，以及 `hmr`、`plugin-manager`、`host-plugin-inventory`、`message-feedback`、`session-turn-outline`、`session-log-export` 和 `session-title-all-prompts-llm` 等核心候选。此检查仅证明所核对的发布入口存在，不证明整个可选 composition 已安装并运行；wildcard exports 也不代表其每个匹配路径均存在。没有从 `refs/` 构建或运行任何代码。

`E2B` 未在该 tag 的 packages/apps manifest 和实现中找到实际 provider，不能承诺存在可直接适配的上游功能；若后续出现独立官方项目或新版本，应另查其发布契约。`dsh-skill-badge`、tmux、voice、Auto review、Agent Teams 等上游本就可选或实验，必须保留其真实默认值与限制。浏览器/桌面/SSH 和原生子 Agent 都依赖额外环境、账号或权限，公开 npm exports 不能替代对应真实环境的验收。
