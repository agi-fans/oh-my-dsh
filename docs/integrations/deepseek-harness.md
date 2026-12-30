# DeepSeek Harness 集成与兼容

当前工作区为 omdsh `0.37.0`，直接 DSH 依赖为 `0.4.0-rc.2`。升级流程见 [dsh-upgrade 技能](../../.agents/skills/dsh-upgrade/SKILL.md)，产品架构见[站点文档](../../apps/site/content/zh/architecture.md)。

## 依赖基线

| 层 | 当前版本与来源 |
| --- | --- |
| omdsh 根、CLI、TUI | `0.37.0`，保持同步，后续行为变更记录在 Unreleased |
| 直接 DSH 运行时依赖 | npm `0.4.0-rc.2`，锁文件中 218 个 DSH 包统一使用该版本 |
| Cordis / Loader / Timer / Schemastery | `4.3.0` / `1.3.0`（Loader / Group / Include）/ `1.4.0` / `3.21.0`，Cosmokit 为 `1.11.0`，`node-addon-require-builtin` 为 `^0.1.10` |
| Node.js 引擎区间 | `^24.22.3 \|\| >=26.13.1`（manifests、CI 与 `omdsh doctor` 一致） |
| pi-ai | lockfile 解析到 `@earendil-works/pi-ai@1.11.0`（Pi runtime 同步使用 `@earendil-works/pi-coding-agent@1.11.0`） |

事实来源是[CLI manifest](../../apps/omdsh/package.json)、[TUI manifest](../../packages/tui/omdsh-tui/package.json)、[lockfile](../../pnpm-lock.yaml)和[产品组合](../../apps/omdsh/config/cordis.yml)。`refs/` 仅用于研究，不参与解析、编译、测试或运行；`examples/hello` 是独立插件示例，不是 workspace 成员。

2026-10-02 的 rc.1 → rc.2 迁移保留了阻塞式问答，更新模型目录并带入上游 PowerShell 完成标记修复。[原始升级记录](https://github.com/agi-fans/oh-my-dsh/blob/7c6dae0/docs/dsh-0.2.0-rc.2-upgrade.md)记录当时的完整检查和隔离打包安装结果；它实施时的产品版本为 `0.18.0`，随后随 `0.19.0` 发布。记录中的测试数量和 macOS 结果不能冒充当前测试数量或 Windows 实测。

2026-10-04 迁移至 [DSH `0.2.1-alpha.1`](https://github.com/deepseek-ai/deepseek-harness/releases/tag/dsh-v0.2.1-alpha.1)，同步升级 Cordis 配套包。上游移除了 `dsh-invariants` 和五个 `/invariant` 插件导出，产品组合随之移除这六行；不保留旧包兜底。插件的 Cordis peer 使用 `~4.0.5-alpha.1`，因为旧的稳定版区间不接受预发布版本。目标循环取消时会撤回仍在 inbox 中的自动消息，避免后续用户输入被阻塞。会话事件、工具参数、preset 注册和 legacy 问答的产品消费接口保持兼容；默认 preset、Ralph 开关与 TUI 折叠行为不变。

2026-10-09 迁移至 [DSH `0.2.1-alpha.2`](https://github.com/deepseek-ai/deepseek-harness/releases/tag/dsh-v0.2.1-alpha.2)。删除已合并的 `dsh-subagent-in-process-driver` 依赖，挂载 `dsh-working-directory` 和 `dsh-tool-working-directory`。三个 preset 不再引用已移除的 `{{cwd}}` 变量，当前目录由上游模型上下文贡献提供。子代理工具移除 `backgroundMode` 配置，执行与结果回传由 runtime-managed activation 拥有。Session 格式仍为 v4；旧日志、历史 one-shot 子转录和 fork 种子保留原有恢复路径。

2026-10-18 迁移至 [DSH `0.2.1-rc.2`](https://github.com/deepseek-ai/deepseek-harness/releases/tag/dsh-v0.2.1-rc.2)，同步 Cordis 稳定线（`4.0.5` / `1.0.6` / `1.1.7` / `3.18.5`），并把 `node-addon-require-builtin` 提到 `^0.1.9`，满足 loader `1.0.6` 的新 peer。插件兼容判断改用 app-boot 导出的 `evaluatePluginCompatibility`：声明 `engines.dsh` 时只按该区间判定，否则才看 DSH peer；`/plugins` 相应展示 `requirements` 与 `restartReason`，不再自行推导 peer 规则。`dsh-session-persistence-jsonl` 不再默认导出持久化类，改为 Cordis 插件；YAML 组合不变，直接挂载它的测试改用命名空间。子代理能力声明移除 `toolFilter`/`persona`、新增 `agentPreset`，产品本来就不传这两个字段。headless 凭据优先级变化只发生在上游 `headless` profile 的组合里，`omdsh exec` 使用自己的 profile，仍读取已保存凭据。Session 格式仍为 v4，token 投影的公开形状未变。完整证据见[升级记录](../history/dsh-0.2.1-rc.2-upgrade.md)。

2026-11-04 升级至 `0.2.2-rc.1`，模型选择改由 `agent.model` 与 Session 持久投影拥有，工具执行使用独立 native/PTC 执行器，定时提醒通过 `schedule.edit` 更新，子模型选择和发现分别配置。发布产物检查、兼容适配和验证范围见[升级记录](../history/dsh-0.2.2-rc.1-upgrade.md)。

2026-11-14 升级至 `0.2.2-rc.3`。上游把 DeepSeek 账户与浏览器登录合并进 `dsh-deepseek-account`，`dsh-deepseek-account-platform` 不再发布；子代理的 live lineage 与 host prompt 入口移入 `dsh-subagent`，`AgentRegistry.roots()`/`isOwnedBy()` 与 `@deepseek-ai/dsh-subagent/internal` 被移除；账户 `watch()` 改为返回 `AccountUpdate`；Creator 的四个 skill 合并为 `dsh-doc`。随后发布的 omdsh `0.28.0` 补齐了该版本的细节适配与新能力接入：移除未使用的 `dsh-command-feedback` 与 `dsh-message-feedback` 运行时依赖，清理 `web-deepseek-api` 行上的无效 `apiKeyEnv` 配置并补入 `searchBilling`/`fetchBilling` 设置，`subagent-control` 显式配置 `interrupt: false` 并适配 `{ agent }`/`{ name }`/`wait_agent` 卡片与全深度后代名册，默认启用 `dsh-experimental-tool-worktree` 并一次性写入 `retainOnArchive: true` 且 `/resume` 归档操作同步 `workspaceRegistry`，`/plugins` 增加 bundle `Details`、`Update` 与 Discover 就地更新，系统级文件打开切换为 `dsh-native-command`（`openNativePath`），默认挂载 `dsh-deliverable-file-references` 补充交付物与 `#L…` 文件引用提示，默认启用 `dsh-experimental-auto-review`（会话级 `Auto review` 风险确认、警告徽标与 `displayReason` 本地化展示，默认会话权限仍为 `workspace-write`），将默认会话自动标题切换为 `dsh-session-title-all-prompts-llm`（`maxOutputTokens: 4096`），同时挂载运行态 `dsh-mcp-manager`（`/mcp` 与 Settings → Integrations）、默认开启并带 `$TMUX_PANE` 守卫的 `dsh-tmux-context`（Settings → Plugins → Tools）、按会话开启的 `dsh-agent-team` + `dsh-tool-agent-team`（`/team` 与 `team_task_*` 卡片），并在 DeepSeek 账户页接入通知阅读、动作与忽略上报。适配与初始验证范围见[升级记录](../history/dsh-0.2.2-rc.3-upgrade.md)。

升级至 [`0.2.2-rc.5`](https://github.com/deepseek-ai/deepseek-harness/compare/dsh-v0.2.2-rc.3...dsh-v0.2.2-rc.5) 后，DeepSeek 流式拒答以 `CONTENT_REFUSED` 结束。终端展示提供方的错误消息，`omdsh exec --json` 会在 `turn.finished` 和 `run.finished` 中透传该错误码。产品组合继续显式选择 `deepseek-search-api` 和 `deepseek-fetch-api`。Harness 会在未指定搜索提供方时按模型路由选择搜索后端。

2026-11-23 升级至 [`0.2.3-alpha.2`](https://github.com/deepseek-ai/deepseek-harness/releases/tag/dsh-v0.2.3-alpha.2)，同步 Cordis `4.2.0-alpha.1` 一族、`node-addon-require-builtin@^0.1.10` 与 Node.js `^24.22.3 || >=26.13.1` 引擎要求（`doctor` 按严格 SemVer 2.0.0 校验）。组合新增 `@deepseek-ai/dsh-deepseek-auth` 与 `@deepseek-ai/dsh-tool-cordis/host`（在 Host 侧注册 `Service`、`Event`、`Config`、`Runtime`、`Tool` 五个首方检查提供方），移除上游已删除的 `@deepseek-ai/dsh-tool-working-directory`；启动前自动将旧 Profile/Home 补丁中的 DeepSeek `imageMaxBytes` 迁移到 `imageTargetBytes`（保留显式新键，超过 32 MiB 时给出明确诊断）；实时会话目录改由 `workspace-root/change` 拥有（旧 worktree 会话恢复回原项目、含新事件的日志旧版拒读），历史工具卡路径回放同时兼容两种事件；Git Worktree 工具对齐 `enter_worktree` / `exit_worktree`；`ProfileContext.overlayPaths` 将启动时的运行期叠加补丁落盘为临时文件并在异常或释放时安全清理；`ptc-runtime` 跟随上游默认 `persistent-in-memory` scoped REPL 执行模式（跨调用保留内存状态且不接受顶层 `return`）；Creator 预设对齐合并后的 `cordis_inspect`；目录 `pi-ai` 模型开放 `reasoningEfforts` 编辑并在未改动模型成员与顺序时通过 `modelOverrides` 持久化；`/mcp` 为静态服务器明确标注连接状态未知，并为 `waiting-authorization` 托管服务器接入浏览器 OAuth 授权、取消与退出操作；子代理模型选择说明改为实时作用于所有会话的下一次委派。完整迁移与验证记录见[升级记录](../history/dsh-0.2.3-alpha.2-upgrade.md)。

2026-12-06 升级至 [`0.2.3-alpha.4`](https://github.com/deepseek-ai/deepseek-harness/releases/tag/dsh-v0.2.3-alpha.4)，同步 Cordis `4.2.0-alpha.3` 一族与 `@earendil-works/pi-ai@1.8.0`。上游将 `@deepseek-ai/dsh-session` 拆分为纯接口/校验库 `@deepseek-ai/dsh-session`、插件服务 `@deepseek-ai/dsh-session-store` 以及数据层 `@deepseek-ai/dsh-session-data` / `@deepseek-ai/dsh-session-data-persisted` 并移除 `Session.create` 等旧构造工厂：产品组合随即将 `session` 行改为 `@deepseek-ai/dsh-session-store` 并补挂 `@deepseek-ai/dsh-session-data-persisted`，插件记录读写迁移到 `@deepseek-ai/dsh-session-store`，`/btw` 种子构建改用 `ArraySessionData` + `Session.fromData`，同时在 `BtwService.consult` 增加禁止在 `origin: 'side'` 侧边会话内嵌套 `/btw` 的保护，并清理未使用的 `$OMDSH_HOME/omdsh/btw/` 私有目录与 `BtwService.list`/`read`/`topicId` 死代码。同时在 `skill-filesystem` 之后挂载 `@deepseek-ai/dsh-upstream-skills`（`upstream-skills`），按需解析依赖 GitHub 上游技能包的 CLI 插件入口；在 `/resume` 会话库活跃视图新增 `Alt+X` 批量归档工作区动作（确认后按当前确认列表逐条调用 `WorkspaceRegistry.archiveSession` 归档并清除置顶，同时保留未列出的隐藏/空会话并汇报活跃会话拒绝）；在转录渲染器为折叠态 PTC `run_code` 行补入子调用状态计数摘要（含 `running` 与 `failed` 提示）；在 `/settings → Models` 为 `pi-ai` 适配器接入基于 Schema 的服务商与单模型级 `Compatibility overrides`（`compat`）编辑器；并以默认关闭的实验性开关（`Remote SSH environments (experimental)`）组合 `@deepseek-ai/dsh-environment`、`@deepseek-ai/dsh-environment-ssh-config` 和 `@deepseek-ai/dsh-tool-environment`（`allowHostSwitch: false`），配合 `/env` 主机/目录选择器、SHA256 主机密钥确认、底部状态栏与 `/context` 显式展示，以及针对远端工具调用禁用本地文件打开的守卫。上游新增的实验性 `@deepseek-ai/dsh-session-auto-resume`（面向常驻 Web/Desktop 宿主的重启恢复卡片）维持不默认挂载。

2026-12-12 升级至 [`0.3.0-alpha.1`](https://github.com/deepseek-ai/deepseek-harness/releases/tag/dsh-v0.3.0-alpha.1)，同步 Cordis 稳定线（`4.2.0` / `1.2.0` / `1.3.0` / `3.20.0`，Cosmokit `1.10.0`）与 `@earendil-works/pi-ai@1.9.1`。上游将实验性执行环境包整体重命名为 `@deepseek-ai/dsh-exec-host`、`@deepseek-ai/dsh-exec-host-ssh`、`@deepseek-ai/dsh-exec-host-ssh-config` 与 `@deepseek-ai/dsh-tool-exec-host`（对应 `execHosts` / `toolExecHosts` 服务、`workingDirectory.host` 与 `workspace-root/change` 的 `host` 字段，并将 SSH bootstrap 选项收归 `bootstrap` 与 `$DSH_HOME/state/exec-host-ssh/known_hosts`），产品组合、`/env` 命令、可选功能开关（`tool-exec-host`）及本地回退策略随之切换，同时在转录回放中保留对旧 `data.environment` 字段的兼容；将模型上下文中的当前工作目录声明与请求前目录校验从 `dsh-working-directory` 拆出为 `@deepseek-ai/dsh-working-directory-context`，产品在 `working-directory` 之后显式补挂该插件；移除 `dsh-agent-loop` 声明式 `agents` 配置支持，产品移除 `cordis.yml` 中的 `agents: []`；并将 `SessionProjectionRegistry`（`getProjections`）与 `ArraySessionData` 绑定到 `sessionData` 服务，`/btw` 种子与测试夹具同步传入对应的 `SessionDataService` 实例。

2026-12-14 升级至 [`0.3.0-rc.2`](https://github.com/deepseek-ai/deepseek-harness/releases/tag/dsh-v0.3.0-rc.2)，锁文件中 209 个 DSH 包统一对齐该版本，Cordis 稳定线（`4.2.0` / `1.2.0` / `1.3.0` / `3.20.0`，Cosmokit `1.10.0`）与 `@earendil-works/pi-ai@1.9.1` 保持不变。上游从 `@deepseek-ai/dsh-agent` 移除仅面向测试的 `ctx.agents.register` 并迁入 `@deepseek-ai/dsh-agent-loop-testkit`（omdsh 全仓未调用 `agents.register`，无破坏性影响），`@deepseek-ai/dsh-llm-pi-ai` 为模型目录未声明图片宽高上限的提供方引入默认 `2000px` 限制（可通过 `requestImageMaxDimension` 覆盖），DeepSeek 模型列表缓存仅在列表变化时记录加载日志，`dsh-agent-loop` 恢复对旧 Profile 中 `agents` 配置字段的兼容，同时移除实验包 `@deepseek-ai/dsh-client-ui-rewind`（omdsh 未挂载）。随后接入上游内置桌面 Computer Use 能力：在组合中按平台挂载 `ui-cua`（`@deepseek-ai/dsh-cua`）与 `cua-runtime`（`@deepseek-ai/dsh-cua/runtime-group`，含 `@deepseek-ai/dsh-computer-use` 以及作为 `optionalDependencies` 安装的 `@deepseek-ai/dsh-cua-macos` / `@deepseek-ai/dsh-cua-windows`，Linux 两行均禁用，`agentPreset: code` 对齐 omdsh 的 PTC 预设 ID），默认 `ui-cua.enabled: false`；在 `/settings → Plugins → Tools → Computer use` 提供免重启实时开关、开启后自动权限引导、系统键鼠输入策略、macOS 辅助功能/屏幕录制权限检查与申请（含屏幕录制重启提示）、Windows 桌面/截图/提权状态查看以及已保存应用授权管理，并在工具卡渲染器支持 `cua` 与 `cua_run_code` 呈现（应用与系统输入运行时确认复用现有 Harness User Questions 适配；桌面端专用的 `dsh-cua-animations` 与 `dsh-app-cast` 不挂载）。同步更新版本与组合回归测试及参考子模块。

2026-12-17 将 Cordis 稳定线对齐到 `4.2.1`、`cordis-plugin-loader/include/group` 到 `1.2.1`，避免新发布的 `4.2.1` / `1.2.1` 与旧精确依赖在首次 npm 安装时产生 peer 冲突；DSH 包仍统一为 `0.3.0-rc.2`，Timer 保持 `1.3.0`、Schemastery 保持 `3.20.0`、`pi-ai` 保持 `1.9.1`。

2026-12-18 升级至 [`0.3.0-rc.4`](https://github.com/deepseek-ai/deepseek-harness/releases/tag/dsh-v0.3.0-rc.4)，锁文件中 216 个 DSH 包统一对齐该版本，Timer 与 Schemastery 同步到 `1.3.1` / `3.20.1`，`@earendil-works/pi-ai` / `@earendil-works/pi-coding-agent` 解析到 `1.10.0`，Cordis `4.2.1` 与 Loader / Group / Include `1.2.1` 保持不变。上游 `0.3.0-rc.3` 将 Computer Use 默认改为开启，并新增首次使用说明、`approvalTimeoutMs` 默认 30 秒与 `offerSkill: true`；omdsh 在 `cordis.yml` 中显式保留 `ui-cua.enabled: false`，TUI 的 Harness User Questions 适配新增 `timeoutMs` / `watchTimeout` / `holdTimeout` 支持，审批与首次使用提示显示 `Times out in Ns · Ctrl+T take time` 并可在用户操作时暂停倒计时。`0.3.0-rc.4` 让 Bash 工具执行层可省略 `description`（模型 schema 仍要求该字段），现有 Bash 调用卡按空描述回退；`working-directory-context` 新增可选 `required` 配置（默认 `true`）及 `tool-registry-native` 新增 `allow` 过滤不改变当前组合行为。本地 `refs/deepseek-harness` 保持原有只读快照，不随 npm 依赖升级。

2026-12-25 升级至 [`0.4.0-alpha.1`](https://github.com/deepseek-ai/deepseek-harness/releases/tag/dsh-v0.4.0-alpha.1)，锁文件中 215 个 DSH 包统一对齐该版本，同步升级 Cordis 预发布线（`4.2.2-alpha.3` / Loader·Group·Include `1.2.2-alpha.3` / Timer `1.3.2-alpha.3` / Schemastery `3.20.2-alpha.3` / Cosmokit `1.10.2-alpha.3`）与 `@earendil-works/pi-ai` / `@earendil-works/pi-coding-agent` `1.11.0`，并将只读参考子模块 `refs/deepseek-harness`（`e018ed8b99`）与 `refs/pi`（`f925ebc1f8`）推进至上游最新提交。产品组合随之移除上游已删除的 `@deepseek-ai/dsh-workflow`、`@deepseek-ai/dsh-workflow-ptc`、`@deepseek-ai/dsh-tool-workflow` 与 `@deepseek-ai/dsh-tool-ralph`（同时依托 `@deepseek-ai/dsh-session` 内置的退役事件声明保留历史日志 `tool-workflow/*` 回放）；将实验性 SSH 执行环境包 `@deepseek-ai/dsh-tool-exec-host` 迁移到 `@deepseek-ai/dsh-exec-host-policy`（服务 `ctx.execHostPolicy`、行 id `exec-host-policy`、单主机 `setAllowedHosts` + `setCurrentHost` 切换并在失败时回滚，移除已退役的 `allowHostSwitch`）；新增挂载 `@deepseek-ai/dsh-auxiliary-model` 及其四个任务槽位（标题、Timeline、翻译、Auto review）、`@deepseek-ai/dsh-session-environment`（配合 v3 多目录工作区环境）以及 Standard / PTC / Creator 预设中的 `@deepseek-ai/dsh-progress-updates`；将全部 `ctx.on(..., true)` 监听器迁移为 `{ prepend: true }`；将 `/btw` 与 Session Tree 编辑分支的 seeded 创建迁移至 `ctx.sessionData.create()` + `ctx.agents.createFromData()`；并在后台任务完成通知中忽略 `attached: true` 的前台 shell 任务，避免同步命令误报后台完成通知。随后补齐 `0.4.0-alpha.1` 的核心终端体验适配：修正 CUA `blockSystemInput` 默认值反转（改为默认允许）并支持 `mouseMove` 相对移动标签；在 `/queue`（`Alt+Enter`）与 `/queue resume` 中接入 `agent.wake()` 恢复停止后暂停的排队消息；在 `/settings → Models → Auxiliary models` 提供共用与分任务辅助模型配置（含 `previewAutomatic` 预览与推理强度）；在 `/jobs` 列表、输出阅读器与完成通知中优先展示 `job.description`；接入 `@deepseek-ai/dsh-credentials-local/document-recovery` 在 `omdsh doctor`、交互启动与 `omdsh exec` 中输出分类 `.credentials.yaml` 故障路径与修复指引；在模型目录编辑器中开放 `off` 推理 wire 值编辑、为新增 DeepSeek 模型默认设置 `['text', 'image']` 并支持一键清理 `pi-ai 1.11.0` 已移除模型的过期 `modelOverrides`；在 `/context` 详情与 `/env status` 中展示 Workspace v3 多目录列表。

2026-12-27 升级至 [`0.4.0-rc.1`](https://github.com/deepseek-ai/deepseek-harness/releases/tag/dsh-v0.4.0-rc.1)，锁文件中 218 个 DSH 包统一对齐该版本，Cordis 套件升至稳定线 `4.3.0`（Loader / Group / Include `1.3.0`、Timer `1.4.0`、Schemastery `3.21.0`、Cosmokit `1.11.0`），只读参考子模块同步至 `refs/deepseek-harness`（`a27af8b272`、`dsh-v0.4.0-rc.1`）和 `refs/pi`（`295ba95efc`、含 `v1.12.0`）。组合随之对齐上游独立会话搜索服务：将 `session-query`（`@deepseek-ai/dsh-session-query-sqlite`）保持在 `path: ':memory:'` 与 `openAt: never`（继续提供精确读取、标题与谱系追踪而不开启多余 SQLite 句柄），新增挂载 `session-search`（`@deepseek-ai/dsh-session-search-sqlite`，`warmup: false`、缓存位于 home 下的 `cache/session-search.sqlite`），同时支撑 `/resume` 内容搜索（支持中文与任意子串匹配及 `Alt+N` 分页加载）和模型 `session_search` / `session_event_search` 工具；`/pr` 与 `/mr` 迁移至上游拆分后的 Forge 六域子服务（`forge:status`、`forge:actions`、`forge:code`、`forge:review`、`forge:viewer`）；全仓 `MessageSourceMap` 模块扩展统一迁至 `@deepseek-ai/dsh-llm/types`；`compaction-basic` 沿用上游新默认压缩线（90% 或剩余 32,768 token、不扣输出上限、到达压缩线直接生成摘要，不再先做工具结果裁剪）。

2026-12-29 升级至 [`0.4.0-rc.2`](https://github.com/deepseek-ai/deepseek-harness/releases/tag/dsh-v0.4.0-rc.2)，锁文件中 218 个 DSH 包统一对齐该版本，Cordis 套件（`4.3.0` / `1.3.0` / `1.4.0` / `3.21.0` / `1.11.0`）与 `pi-ai`（`1.11.0`）保持不变，只读参考子模块同步至 `refs/deepseek-harness`（`29eacede0b`、`dsh-v0.4.0-rc.2`）和 `refs/pi`（`d5c6ac060b`）。上游在 POSIX 上将 `write`、`apply_patch` 及 `ctx.fs.writeText` 新建文本文件的默认权限从 `0600` 调整为 `0644`（受宿主 `umask` 约束，覆盖已有文件仍保留原有权限位）；其余变更位于 Web 客户端与上游 CI，无需调整 omdsh 组合或终端代码。

## 工作目录

上游自 `0.2.3-alpha.2` 移除独立的 `working_directory` 工具（`dsh-tool-working-directory`），实时会话工作目录统一由 `dsh-working-directory` 的 anchored workspace root 能力（例如 `enter_worktree` / `exit_worktree`）维护，原始 `session.header.cwd` 保持不变。TUI 从 `workingDirectory` 服务读取当前值，文件浏览、diff、附件、补全、Skill 查询、新终端和底部路径跟随切换。恢复或 fork 时实时目录与写边界仅重放 `workspace-root/change`（旧版写入 `working-directory/change` 的 worktree 会话会回到原项目目录，含 `workspace-root/change` 的新日志会被旧版读取器拒绝）；历史工具卡的相对文件定位同时识别两种事件，保证点击旧会话工具卡仍指向当初执行时的目录。查看本地子代理时显示该子代理自己的当前目录。

## 问答兼容

产品设置 `tool-ask-user.config.mode: timed`、默认等待 120 秒。[interaction-adapter](../../packages/tui/omdsh-tui/src/session/interaction-adapter.ts)通过 `user-questions/request` 和 `attachWait` 接入问答与剩余时间；终端负责倒计时，编辑和 `Ctrl+T` 会持有当前 wait。`Ctrl+S` 跳过单题，有限时问题按 `Esc` 返回 pending，`Ctrl+C` 与调用方取消返回中断。整批问题共享一个 deadline；排队中的问题仍按 Host 原截止时间结束，不先持有 wait。

待答计数与 `/questions` 从公开 `userQuestions` 投影读取，补答调用 `answer()`，沿 Harness 的 `user-question-reply` 排队与入日志，转录重放显示同一问答文本。收起不提交答案；已排队补答不能重复发送；命令卸载与会话释放会取消输入。Profile 可显式恢复 legacy，模型也可在 timed 下设置 `timeout: -1`；这些阻塞调用没有有限倒计时，收起作为取消处理。`0.3.0-rc.4` 起上游可为阻塞式问题设置 Host `timeoutMs`（Computer Use 审批默认 30 秒）；TUI 通过 `watchTimeout` / `holdTimeout` 显示超时倒计时并允许 `Ctrl+T` 或编辑暂停，`Esc` 仍按取消（`ASK_CANCELLED`）处理。

PTC 默认执行预算为 180 秒，留出默认问答等待和 sub-call 记录时间。问答的 Take time 不暂停外层程序预算；PTC 进程若在记录 dispatch 结果前结束，上游无法恢复该问题用于补答，这仍是上游契约限制。Standard 和 PTC 的真实 CLI 调用验证见 [timed-question.spec.ts](../../apps/omdsh/src/timed-question.spec.ts)。

## 插件管理、配置与创作

运行态入口为 `/plugins`，消费已发布 `pluginManager` 的清单和事务。HMR 使用公开 `appReady` 启动成功信号，默认 `root: []`，只监视 Profile/主目录配置。CLI 与运行态共享 Profile manifest 写锁；新 bundle 可即时应用，已安装包代码替换仍要求重启。取消等待进程停止和文件恢复，待执行脚本另需明确授权，终端自身的 consumer 在管理列表中保持只读。

原 Codex/Claude Code 随包 Bundle 已退役，后续实验性外部子代理集成也已移除，当前组合不再随包提供外部子代理集成。旧 Profile manifest 中的退役 bundle 选择会在启动时自动清理；旧 Profile 中指向已移除外部子代理行的 patch 会在组合时忽略，并在下次写入功能开关块时清理。

`/settings` 按用户任务收编自带设置，不再设顶层 Advanced 标签；未收编字段通过 `/plugins → Configure plugins` 的高级条目或 YAML 配置，并按字段去重；现有 terminal provider 消费公开 settings descriptor 生成表单，只编辑 live 字段，带 revision 按路径写入。API-key/ref 配对使用 credentials；包含密钥的复合字段不通过 JSON 重写。子代理模型选择由已发布 `model-selection-settings` 服务拥有，默认关闭；omdsh 的 preset consumer 沿用全局委派行的配置，在 Standard/PTC/Cordis 的会话 scope 内接入上游取样与清理。Minimal 保持双工具，fork 继续继承父路由。

Cordis 加载 `dsh-agent-preset` 发布产物中的 Skills 和权限门控管理工具，不读运行时 `refs/`。rc.3 起上游把 Creator 的四个 skill 合并为 `dsh-doc`，产品只展示上游目录，不复制 skill 内容。`/agent inspect` 对照当前声明和当前 Agent 保留的实际模块；公开接口没有 revision 编号，不另造计数。配置、安装及隔离诊断复用上游，不复制 Web 页面模型。真实安装、启停、移除、监视与配置冲突验证见 [plugin-management.spec.ts](../../apps/omdsh/src/plugin-management.spec.ts)，模型侧工具/Skills 见 [presentation-mode.spec.ts](../../apps/omdsh/src/presentation-mode.spec.ts)。

## 产品组合决策

- **DeepSeek 路由**：API-key provider 是 `dsh-llm-deepseek-api-key`；Profile 行 id 保持 `llm-deepseek`，以延续已有用户 patch。`dsh-llm-deepseek` 是 transport library，不能把历史 provider 包名直接恢复到挂载行。
- **Preset**：产品自己的 preset 声明拥有 persona 和工具呈现配置。PTC 是运行时 preset 的真实配置，不由 TUI 根据名字伪装；TUI 只展示 Harness 投影。
- **会话检索**：人类与模型侧检索均已提供。`session-query`（`@deepseek-ai/dsh-session-query-sqlite`）以 `openAt: never` 保持挂载，专责精确读取、标题与谱系追踪；全文检索由独立服务 `session-search`（`@deepseek-ai/dsh-session-search-sqlite`，`warmup: false`）承担，派生三元组索引持久化在 home 下的 `cache/session-search.sqlite`（支持中文与任意子串匹配，JSONL 日志仍是事实来源），同时支撑 `/resume` 与模型侧 cwd 隔离的 `session_search` / `session_event_search` 工具。
- **LSP/MCP**：`apps/omdsh` 拥有配置到组合的适配。LSP 仅在配置服务器时挂载，不内置服务器或自动探测；MCP 同时支持 `dsh-mcp-manager` 实时 Profile 托管服务器（`/mcp` 与 `/settings → Plugins → Integrations → MCP servers`）和基于 `mcp.json` 的静态条目，提供工具与资源能力。配置方式见[语言服务器](../../apps/site/content/zh/language-servers.md)和 [Skills 与 MCP](../../apps/site/content/zh/skills-and-mcp.md)。
- **Web Search 与反馈**：均已提供，实际开关及配置见[工具](../../apps/site/content/zh/tools.md)和[设置](../../apps/site/content/zh/settings.md)，不再重复维护为待挂载计划。逐条 Assistant 回复的评分曾由 `dsh-message-feedback` 与 TUI `/rate` 提供，因缺少读取或外发消费方而移除。上游 session 级 `/feedback` 因只有写入、没有读取或外发路径而未挂载。网页搜索与抓取默认走官方 DeepSeek Search/Fetch API（`deepseek-search-api`/`deepseek-fetch-api`），使用上游 `DEEPSEEK_API_KEY`；在 `deepseek-account` 会话中改由共享账户 token 鉴权。Messages 搜索与本地 HTTP 抓取保留为可切换 fallback。DeepSeek 账户路由（`deepseek-account` + `llm-deepseek-account`）既复用 DSH Web/Desktop 已建立的授权，也能从 `/login` 发起浏览器登录：主机挂载 `dsh-host-webserver`，仅监听 `127.0.0.1` 的随机端口并在尝试期间注册 `/oauth/callback`。
- **Spill 与压缩**：单次工具 spill 会改变写入日志的结果，当前显式 `maxInlineTokens: 50000`；`compaction-basic` 自 `0.4.0-rc.1` 起按 90% 或剩余 32,768 token（不扣输出上限）触发并直接生成摘要，`tool-result-pruner` 仅在上下文溢出恢复或摘要请求本身超限时裁剪模型可见上下文（完整结果仍在日志）。组合顺序固定为 token meter → tool-result pruner → compaction。
- **Workflow 与 Ralph**：上游 `0.4.0-alpha.1` 已移除 workflow 引擎、`workflow_run` 与 `ralph` 工具；omdsh 组合与可选开关同步移除这些行，仅保留历史会话日志中 `tool-workflow/*` 事件的只读回放与呈现；Plan 状态通过上游 `/plan` 命令管理，历史已提交计划可通过 `/plans` 随时重读。
- **提醒**：`dsh-schedule` 挂在 storage-domain 之后，`dsh-tool-schedule` 作为全局工具行，minimal 的 allow 列表自然隐藏，子代理由工具自身拒绝。TUI 提供 `sessionController.resolveAgent`：活会话直接返回，冷会话按记录的 preset 与当前默认模型恢复并常驻，交付只追加 `followup` 并 flush，不激活或替换当前界面。`/schedule` 支持新建提醒、修改触发规则（`after` / `every` / `daily` / `weekly` / `cron` / `at`）、列表、分页交付记录、暂停、恢复、立即运行、改名/改指令与删除。真实定时器回归覆盖活会话投递与重启后的冷会话恢复投递。

## 隔离子任务

默认 `subagent` 与 `subagent_fork` 使用进程内 continuable provider，保留后续消息、控制和父级 composition。可选 `subagent_isolated` 使用 ACP 的独立进程，提供的是 one-shot 委派，不能在派发后 steering 或追问。

新的外部 catalog 模式为 `external`，没有本地 Session 转录。子代理条消费公开 `subagent/start` 与 `subagent/end` 显示生命周期，`Enter` 在外部行上打印状态与近期活动；结果由 Harness 回传父会话。EOF 等待仍在推进的后代并重新检查父级是否空闲，释放会话前先 drain 后代。历史 `one-shot` 模式仍按原有日志呈现。

ACP 工具必须使用 `maxDepth: provider-managed`，不设置 `agentOptions`、`persona` 或 `toolFilter`。子进程运行独立 home/Profile；默认启动方式要求 PATH 上的 `dsh` 提供 `acp` Profile，`OMDSH_ACP_COMMAND` 和 `OMDSH_ACP_ARGS` 可覆盖命令。不能将这一可选 transport 描述为全部子 Agent 已进程化。

## 后续接入条件

完整覆盖清单见[上游功能支持盘点](upstream-feature-support.md)，区分核心交互与平台缺口、可选扩展、替代 Provider 和独立宿主；按用户能力统计，不按缺少的包数统计。

Codex 与 Claude Code hooks 已提供 Settings 中的显式启用入口；time-context 与 deliverable-file-references 已在 Standard/PTC/Cordis 默认挂载、Minimal 不挂，`tmux-context` 已默认开启（仅在真实 POSIX `$TMUX_PANE` 窗格挂载，可在 Settings → Plugins → Tools 关闭），skill-badge 当前未由产品默认挂载。它们不是依赖版本遗漏：接入前需有明确用户场景，核对已发布 API、权限与生命周期，再决定产品默认值和最小交互面；上游 base 挂载不等于 omdsh 必须挂载。

`/plugins` 查看实际激活状态与安装事务；`omdsh --dump-config` 查看组合声明，两者不互相替代。冷会话投影缓存或 turn 大纲也应由实际加载瓶颈触发，先确认产品消费路径能使用该缓存，不能为了包名齐全而挂载。

## 升级证据与验证

Git Worktrees bundle（`@deepseek-ai/dsh-experimental-tool-worktree`）在 alpha.2 初次随产品安装时默认关闭，自 `0.2.2-rc.3` 起改为默认启用（与默认启用的 `@deepseek-ai/dsh-experimental-auto-review` 一并随新建／升级 Profile 预置）。启用时 omdsh 会向 Profile 补丁单次写入 `worktree.retainOnArchive: true`（在 `/settings → Plugins → Tools` 公开为 **Keep worktrees when archiving**），使 `/resume` 归档会话时默认保留已创建的 worktree；自 `0.2.3-alpha.2` 起模型工具为 `enter_worktree` / `exit_worktree`，结合 `dsh-working-directory` 的 `workspace-root/change` 切换或返回，`/resume` 归档与恢复同步通知 `workspaceRegistry`。Session Library 按 `formatStatus` 读取历史 header，恢复时确认迁移，取代启动时的批量写入迁移。

思考沿用 Turn 中的原有展示和过程展开。产品不挂载独立思考阅读命令、translator 或翻译设置；已有 Session plugin records 保留在日志中。

升级时比较选定版本走廊的发布产物、exports、peer closure 和组合，不用聚合 release notes 代替 API 核对。工作区成功不证明 npm 消费者拥有同一依赖图；预发布 peer 区间可能吸收较新 cohort，产生同名服务的重复副本。

升级技能的[历史案例](../README.md#历史证据)保留了公开 API 迁移与 npm 混装证据。当前升级仍需按 [AGENTS.md](../../AGENTS.md)完成全套依赖和边界验证，并检查两个候选包的 packed manifest 与隔离消费者安装。将本机 macOS 验证、Windows CI 和真实模型请求分别报告，不能相互替代。

2026-10-09 的 alpha.2 适配在 macOS 上通过安装、清除编译缓存后的类型检查、1,973 条测试、构建、Markdown、边界检查、对话及 PTY 冒烟和 `git diff --check`。真实 CLI 回归覆盖工作目录切换后的模型上下文、托管子代理的父级结果回传、Standard/PTC timed 问答、旧会话恢复与 fork，以及 Git Worktree 创建、源改动保留和只读权限拒绝；终端测试覆盖目录补全与 footer、Worktree 创建取消与切换、历史列表只读和迁移确认、外部执行状态和 EOF 等待的卸载取消。该次验证曾包含 translator 回环 HTTP 与 JSONL 缓存测试；产品随后撤销翻译和独立思考阅读入口。外部配置回归验证版本检查、字段筛选与未安装包诊断。lockfile 的 161 个 DSH 包全部为 alpha.2，参考子模块保持干净。两个候选 tarball 共同安装到隔离 npm 消费者，61 个 export/bin 目标均存在，160 个 DSH 运行时包版本一致且 DeepSeek 包没有重复副本；实际安装入口通过版本、组合、Standard/PTC mock 对话、可选 Worktree 创建验证；该次产物还包含随后移除的独立思考原文阅读入口。尚未验证 Windows 实机、付费模型或 Codex/Claude Code 原生运行时与认证。

2026-10-04 在 macOS 上完成安装、清除编译缓存后的类型检查、1,401 条测试、构建、Markdown、边界检查、对话与 PTY 冒烟，以及 `git diff --check`。新增回归逐一验证产品和四个 preset 挂载的 DeepSeek 插件入口确实存在于安装产物。工作区解析到 151 个 DSH 包，包含开发用 mock server，全部为 `0.2.1-alpha.1`；三个参考子模块内部均保持干净。

上述 alpha.1 验证中，CLI 与 TUI 经各自的 prepack 构建并共同安装到独立 npm 消费者，检查了 exports、bin、组合文件和改写后的 workspace 依赖。消费者的 150 个 DSH 运行时包全部为目标版本，DeepSeek 包无重复副本，两个产品包均来自本次 tarball。实际安装的 `omdsh` 编译入口通过 `--version`、`--dump-config` 和 Standard、PTC 两种 preset 的 mock 对话验证；mock 允许复用成功响应以同时覆盖会话标题请求。终端脚本使用工作区源码入口；直接在 pnpm 工作区用 Node 运行 `lib/bin.js` 时，上游 bundle 查找不会解析安装锚点自身，因此不能用该启动方式代替隔离消费者验证。本次未进行 Windows 本机或真实 Provider 请求验证。
