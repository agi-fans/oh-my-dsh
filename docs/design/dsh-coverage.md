# DSH 能力覆盖表

omdsh 以已发布 Harness 的能力与语义为基线，并按 [设计哲学](philosophy.md) 决定终端入口。覆盖表记录已实现、受上游限制和有意不提供的能力；底层服务已挂载不等于交互已经对齐。

官方客户端用于研究用户意图和生命周期，终端形态由 omdsh 的输入、空间和原生历史契约决定，不整套复制 Web 或 Pi 界面。判断替代入口是否足够，要核对它能否表达相同操作与失败状态。

## 一、形态规则

| 内容 | 形态 |
|---|---|
| 静态命令结果与报告 | 转录结果；长内容显示十二行预览，点击标题或 `Ctrl+O` 展开，Read 或 `Alt+A` 打开可搜索阅读器 |
| 需要人在若干项里选一个 | 贴底卡片；行在卡片内滚动，打字过滤，选中项预览 |
| 需要逐行读的长文与 diff | 阅读器，提供行号、查找与阅读位置；复杂树与浏览列表也可按实际空间需要占屏 |
| 参数可枚举的命令 | 输入即补全，Enter 执行已写的那一行 |
| 高频动作 | 键，不必敲命令 |

DSH 官方客户端是 Web GUI，一个表面可以同时容纳侧栏、右栏、模态与通知。终端只有一个纵向视口，所以同一个能力在 omdsh 里往往落在一个更小的形态上——这是允许的差异，因为被削减的是并行度，不是能力。

## 二、Web 外壳：不需要 TUI 对应物

这些包解决的是浏览器布局、品牌与扩展点，终端里没有对应问题。

`ui-layout` `ui-dockkit` `ui-sidebar` `ui-sidebar-right` `ui-renderer` `ui-slots` `ui-primitives` `ui-session` `ui-brand-official` `ui-deepseek-model-label-1017` `ui-entry-customization` `ui-file-drag` `ui-sidebar-browser` `ui-directory-picker-native`

`ui-file-drag` 与 `ui-sidebar-browser` 列在这里而不是缺口：前者是浏览器到浏览器或桌面的拖拽，终端里粘贴与 `@` 路径已覆盖同一意图；后者在沙箱内浏览网页，终端没有浏览器，同一个 web 能力由模型侧的 `tool-web` 承担。

## 三、已覆盖

| DSH | omdsh 表面 |
|---|---|
| `ui-chat` `ui-conversation` | 转录与 composer |
| `ui-tool` | 工具卡；`Ctrl+O` 展开回合、`Alt+O` 查看该回合完整工具详情 |
| `ui-approval` | 审批卡片（动作、原因与精确匹配规则都在卡片上） |
| `ui-user-questions` | 问题卡片；`/questions` 补答 |
| `ui-plan` | `/plan` 与 plan review 卡片 |
| `ui-goal` | `/goal`、区分 activation 的目标条、`Alt+G` 与 General → Current goal 管理页 |
| `ui-jobs` | `/jobs` 实时选择器、非消费式输出阅读器与停止确认；行模式保留运行叙述 |
| `ui-workflow-run` | 名册中的 Workflow 树、成员导航与 `/jobs <id>` 的输出观察 |
| `ui-subagent` | 转录里的子 Agent 行与检查 |
| `ui-model-selection` | `/model`（列表与参数补全） |
| `ui-permission-presets` `dsh-experimental-auto-review` | `/permission`（默认启用 bundle，含会话级 `Auto review` 确认与警告徽标） |
| `ui-agent-preset` | `/agent` |
| `ui-trajectory` | `/trajectory` |
| `ui-deliverables` `dsh-deliverable-file-references` | `present` 工具卡、Changed files 卡、`/diff` 与交付物／`#L…` 引用提示 |
| `ui-attachment` | `/attach` 与消息图片 |
| `ui-reference` `ui-input-trigger` `ui-skill` | `@` 补全、内联提示、`/<skill-name>` |
| `ui-commands` | 斜杠补全与参数补全 |
| `ui-shortcuts` | `/help full` |
| `ui-sidebar-documentpreview` | 文档阅读器 |
| `ui-sidebar-files` | `@` 补全与 `/diff` 文件列表 |
| `ui-sidebar-terminal` | `!cmd`、`!!cmd` 原地 Shell 卡片；不提供独立终端控制台 |
| `ui-workspace` `dsh-session-title-all-prompts-llm` `dsh-experimental-tool-worktree` | `/resume`（含搜索、pin、archive／恢复同步 `workspaceRegistry`、fork、默认开启的多轮自动标题刷新，以及默认启用 `enter_worktree` / `exit_worktree` 与归档保留 worktree 设置） |
| `ui-schedule` | `/schedule` |
| `ui-secret-mask` | 转录里绘制的用户消息；凭证尾部打码 |
| `ui-theme` | `/settings → Terminal → Theme` |
| `ui-open-in-app` `dsh-native-command` | 阅读器、图片预览、`/attach` 与 `/export` 的 Open（`openNativePath`）及 Editor |
| `ui-settings` | `/settings` |
| `ui-settings-general` | `/settings → General` |
| `ui-settings-models` | `/login` 与 `/settings → Models` |
| `ui-settings-account` | `/login` 与 `/settings → Models → DeepSeek account`（含账户通知阅读、动作与忽略上报） |
| `ui-settings-mcp` `dsh-mcp-manager` | `/mcp` 与 `/settings → Plugins → Integrations → MCP servers`（实时增删、启停、`probe` 探测、`restart` 重连，与静态 `mcp.json` 并存） |
| `dsh-agent-team` `dsh-tool-agent-team` | `/team [on\|off\|status]` 与 `team_task_*` 工具卡（按会话开启的 CAS 共享任务面板） |
| `dsh-tmux-context` | `/settings → Plugins → Tools → Tmux location context`（默认开启，真实 POSIX tmux 窗格下自动挂载并注入布局上下文，非 tmux 零开销） |
| `ui-settings-shell` | `/settings → Plugins` |
| `ui-settings-web-search` | `/settings → Plugins`（含 Search/Fetch `billing` 模式切换） |
| `ui-settings-agent-loop` | `/settings → Plugins → Tool parallelism` |
| `ui-settings-subagent` | `/settings → Plugins` |
| `ui-plugin-manager` | `/plugins` 与 `/settings → Plugins`（含 bundle `Details`、`Update` 版本选择／Git 更新与回滚展示，以及以 Harness 设置 schema 表单提供的插件配置入口） |
| `ui-plugin-market` | `/plugins → Discover`（`dsh-plugin-market` Host 服务呈现安装／可更新／内置状态，可更新项走 `updateBundle`） |
| `ui-connector-account` `dsh-cli-account` `dsh-mcp-account` | `/plugins → Connectors`（官方连接器按需安装、账号状态与操作；TUI 原生 `connectorAccounts` 注册表，不依赖 Web/Typert） |
| `dsh-experimental-forge` `dsh-experimental-forge-session` `ui-forge` | `/pr`（别名 `/mr`）：绑定 PR/MR 列表、复用 `/diff` 渲染器查看 Diff、Checks/Threads 只读浏览并引用到 composer；可选功能默认关闭 |
| `dsh-timeline` | 可选 Timeline：composer 上方单行进度条、`Alt+T`/无参 `/timeline` 任务树与历史报告只读面板、检查点导入导出；默认关闭且 `reportsEnabled: false` |

## 四、缺口

按影响排序。

### `ui-settings-session-log`：会话日志上传开关

这个设置页由 `session-log-deepseek` 的 Host 设置提供，而 omdsh 没有挂载它，所以设置本身不存在——不是表面缺失，是能力未挂载。要在终端里提供它，先决定是否接受「随官方 API 请求上传会话日志」，这属于产品政策问题而不是 UI 问题。

## 五、呈现层的分工

覆盖一个能力面不等于用同一个容器。通用卡片只承诺**选项、筛选、预览、选择结果、共享行与导航**；一个界面若必须持续编辑（设置的行内改值）、按事件结构分组并跟随（trajectory 的账本）、或同时显示两个独立视口，它拥有自己的控制器与布局，只复用纯粹的渲染原语。三个界面现在都已复用共享导航，settings 另外复用了共享行；统一在**原语**层已经发生，不必再统一在**布局**层。

判据写在 [philosophy.md](philosophy.md)：把交互写成按键序列与状态断言，能在不改通用卡片公共类型、控制器或按键语义的前提下通过，就用卡片；否则专用。

### 子代理条取代了 Agent Hub

Agent Hub 曾是三项里被反复讨论的「该不该统一」之一。结论不是统一到通用卡片，而是**整块删掉，把唯一不可替代的动作搬进子代理条**：`↓` 选中一行、`Enter` 打开那个子会话。

它独占过四样东西，逐条有了去处：

| 曾是 Hub 独占 | 现在 |
|---|---|
| 打开子会话转录（唯一的 `#openInspect` 入口） | 条上 `Enter` 直接打开 |
| 完整的 roster（条只显示 5 行） | 条本身就是名册；`↑↓` 在其中移动 |
| external 子代理的详情（它们没有转录） | `Enter` 打印成转录结果，可折叠 |
| workflow 运行状态（最近三次） | 条首的 `Workflow · …` 行 |

教训是**「唯一入口」不等于「需要一块屏」**：Hub 之所以存在，是因为它是 `#openInspect` 的唯一触发点，而那不是布局需求，是一次按键没接上。接上之后，228 行的界面、它的 `Alt+A`、它自己的按键表、`T` 开关与双视口都随它消失。

## 六、有意不提供

| DSH | 理由 |
|---|---|
| `ui-message-feedback` | DSH 自己的契约写明：评分是「关于输出的信号，永不作为输入」，是只写进日志再由官方产品面读取的数据。omdsh 不是官方客户端，没有那个下游，`/rate` 会变成写进日志再没人读的记录。 |
| `ui-directory-picker-browse` | 选择一个工作目录的浏览器内界面。终端里启动目录由 shell 决定，`--cwd` 与 `omdsh` 的工作目录参数已经回答同一个问题。 |

## 七、外部子代理默认关闭

`@deepseek-ai/dsh-subagent-codex` 与 `@deepseek-ai/dsh-subagent-claude-code` 随包安装（`availability: installation`），但**默认 `enabled: false`**，只能由读者在 `/plugins → Bundles` 显式开启。这不是保守，是三个具体事实的结果：

1. **Codex 那条钉死在自己的载荷上。** 插件 `resolve` 自己的依赖 `@openai/codex`，不读 PATH，也没有宿主 CLI 回退（README：「no host-CLI fallback」）。它钉的是 **0.153.4**，而同期上游 CLI 已到 0.166.0——相差十余个版本。插件 README 写明换掉它需要「重新生成上游 schema 证据并重跑带凭据的 nonce 测试」。
2. **这条钉法不随 DSH 版本变化。** `0.2.1-rc.5`、`0.2.2-rc.1` 与 `0.2.2-rc.3` 的 `lib/index.js` 逐字节相同（SHA-256 `68dfa5d6…`），同一个 Codex 版本声明，同一句协议基线。升级 DSH 不会移动它。
3. **它没有人类审批通道。** 已知的审批请求直接拒绝，未知的服务器请求 fail closed（同上 README）。需要批准才能完成的任务在 Codex 子代理里必然失败，而失败只回一句安全诊断。

所以默认关闭的理由是**适配性风险**，不是偏好：开启它等于把一个自己钉住协议版本、且无法接受审批的外部代理放进会话。Claude Code 那条没有这个问题（走 `@anthropic-ai/claude-agent-sdk`，不钉 CLI 版本），但两条保持同一个默认值，因为开启它们是同一种决定——把一个外部进程接进来。

判断它是否仍然必要，用 `omdsh doctor` 之前先看 `node -p "require('@deepseek-ai/dsh-subagent-codex/package.json').dependencies['@openai/codex']"` 与分析版 CLI 是否接近；差距在一个大版本内再考虑默认开启。

## 八、维护

这张表随 DSH 版本更新。升级到新的 DSH cohort 时，先 `ls packages/client | grep '^ui-'` 比对本文，把新增包按「已覆盖 / 缺口 / Web 外壳 / 有意不提供」归档，再决定是否实现。

一个能力面在表里处于「缺口」是允许的状态，但必须写在这里并给出理由——否则它会在下一次清理里被误当作冗余删掉，`/trajectory` 就是这样丢过一次。
