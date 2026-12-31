---
description: 使用 /plugins 与 omdsh plugin 安装、更新和管理第三方插件及随包内置集成（Git Worktrees、自动审查与终端窗格上下文）。
---

# 插件与内置集成

omdsh 构建在 DeepSeek Harness 插件体系之上：内置能力与你安装的第三方扩展共享同一棵 Cordis 插件树。如果你想跟着走一遍安装和启用流程，先看[安装插件与内置集成教程](tutorials/install-plugin.md)；想自己写插件请看[编写与发布插件](tutorials/write-a-plugin.md)。

## 一、日常管理：`/plugins` 与 `omdsh plugin`

### 在终端界面中管理（`/plugins`）

运行 `/plugins` 可以完成日常管理。当前回合正在运行时它会拒绝修改，请先等待回合结束。改动会影响使用同一配置档案（同一 `$OMDSH_HOME`，回退 `DSH_HOME`，再回退 `~/.dsh`）的所有会话。

| 入口 | 用途 |
|---|---|
| `配置插件`（`Configure plugins`） | 打开所有已激活可配置插件命名空间的原始配置（包括 `autoGenerate: false` 自定义设置页插件，以及未在 `/settings` 暴露的全部底层字段）。仅在设置服务已挂载时显示。 |
| `让 Agent 创建插件`（`Let the agent create a plugin`） | 启动内置 Creator 预设（等同 `/agent creator`），不改变默认预设。Creator 不可用或损坏时禁用。 |
| `插件条目`（`Plugin entries`） | 查看单个插件行：模块名、行/条目 id、启用状态、加载状态、显示元数据与诊断。可写条目经确认后开关，设置生效时可用 `打开设置`；终端必需的核心行、插件管理自身行与 `@agi-fans/*` 行为只读。 |
| `插件包`（`Bundles`） | 管理已安装外部插件包与随包内置集成：查看 `Details`（读取插件包的 `meta.detail` 文档或 README）、查看 `组件`（`Components`）、打开当前可用的插件设置（`Settings`）、更新、启停、重新安装缺失包、卸载配置档案包，或仅移除配置档案选择。随安装提供的包可以禁用，但不能单独卸载。 |
| `连接器`（`Connectors`） | 按当前 DSH 发行版本按需安装官方第三方连接器、启停对应插件包，并管理连接器账号状态、授权链接、操作按钮与刷新。 |
| `安装插件包`（`Install bundle`） | 直接输入 npm 包名、包名加版本、Git URL、压缩包 URL 或本地绝对目录安装。 |

`插件包` → `组件` 会列出该插件包贡献的所有行，显示本地化名称与描述、行/模块 id、启用与加载状态、诊断信息，并在插件包启用时为本包内可写行提供带确认的启用或停用操作。设置服务已挂载时，`打开设置` 会打开该组件当前生效的设置条目；部分插件关闭了自动生成设置页（`autoGenerate: false`），启用组件后仍可从组件设置编辑其配置字段。终端必需与其他只读行仍可查看详情，但不显示开关。

`/plugins` 是插件包、逐组件开关、诊断、原始插件配置、连接器与 Creator 的全量管控面。面向用户的精选功能开关与常用选项位于 `/settings` → `功能`，页底保留一个 **管理插件** 入口跳转到 `/plugins`。

### 安装、更新、取消与回滚

安装前，`/plugins` 会先检查 spec，显示名称、版本、描述，并提示已安装的宿主代码会以你的用户权限运行且影响该配置档案的所有会话。被拒绝的 spec 会说明原因（`invalid-spec`、`already-installed`、`not-found`、`not-a-package`、`not-a-bundle`、`network` 或 `unknown`）。确认后进入安装进度；在目标安装阶段按 `Esc` 或 `Ctrl+C` 会取消、恢复配置档案 manifest 与锁文件，并报告 `application: cancelled`。已完成的包进入 applying 阶段后不能取消（`too-late`）。pnpm 运行失败或被取消、或插件包校验失败时，会恢复 `package.json` 与 `pnpm-lock.yaml`；pnpm 已下载的文件可能留在 `node_modules` 或 pnpm 存储中。具名 registry 或本地路径 spec 会在 pnpm 运行前检查版本兼容性；Git 或压缩包 spec 只能下载后判断，因此被拒绝后会再恢复。包安装会在 pnpm 与插件包校验成功后完成；之后的激活失败会保留已保存的依赖与选择，并报告失败。

**更新**只对支持更新的插件包显示：以自身包名保存为 registry spec 的第三方配置档案依赖会列出更新的已发布版本（最新在前，标注预发布与弃用；未声明插件包或 DSH 要求不接受当前运行版本的版本会禁用）。选中版本后确认并安装该精确版本；旧版本会被拒绝。保存为锁定到完整 40 位 commit 的 Git spec 的插件包，会依次询问锁定到目标提交的 Git URL 和目标包版本；启用 HMR 时会先检查仓库主机。启用 HMR 时，更新会先移除已安装版本再安装目标，因此旧插件会先停止；若目标失败、被取消或无法启动，会重新安装旧版本，并报告 `Restored <from>` 或 `Could not restore <from>` 及恢复日志路径。未启用 HMR 时，目标会覆盖运行中的版本安装并报告 `restart-required`。本地路径与压缩包安装不支持自动更新，请重新安装。**停用**只取消选择并保留依赖；**启用**会把插件包追加到顺序末尾，可能改变配置优先级；**卸载**会卸载插件包并移除其软件包；**从配置档案移除**只移除没有已安装软件包的选择。

### 脚本审批与 `allowBuilds`

当 pnpm 阻止依赖生命周期脚本时，结果会在 `pendingBuilds` 中列出准确的待决定 `allowBuilds` 键。`/plugins` 随后显示 **依赖脚本（`Dependency scripts`）** 与 **允许这些脚本并重试？**，并说明权限按包名持久化在当前配置档案中且脚本以你的用户权限运行。插件管理器会自己把运行报告的名称写入 `$OMDSH_HOME/profiles/omdsh/pnpm-workspace.yaml` 的 `allowBuilds`；失败运行会恢复 `package.json` 与 `pnpm-lock.yaml`，但有意保留该文件中的审批。审批按记录的键持久化，会把 Git 托管的包固定到该 commit，并在另一次安装失败后保留。只能批准当前尚未决定的键；已有拒绝规则与通配规则不能借此覆盖，且 `allowBuilds` 不得包含 YAML 锚点或别名。命令行会打印 pnpm 报告的准确键，要求你把它加入配置档案 `pnpm-workspace.yaml` 的 `allowBuilds` 后重新执行。

### 重启原因、配置档案锁与诊断

omdsh 挂载了 HMR，因此常规开关与包操作会热生效并报告 `application: applied`。当改动无法立即应用时，结果会报告 `restart-required` 及 `restartReason`：`no-hmr`（配置档案只在启动时应用改动）、`package-moved`（已安装包现在解析到另一个目录，或改动替换了 DSH 安装自带的包）、`host-module`（改动触及 DSH 自身加载的模块）、`unmanaged-plugin`（插件运行在 Loader 树之外）或 `module-comparison`（无法比较已加载模块与磁盘文件）。`overridden` 表示保存的改动被更高优先级层（例如 Agent 预设）覆盖而不生效。已有会话保留其已挂载的 Agent 预设修订版本。命令行包操作运行在进程之外，操作后需要重启 `omdsh`。

插件管理器与 `omdsh plugin` 共用配置档案 manifest 写锁，因此多个会话或进程的并发包改动会串行执行而不会互相覆盖；获取锁最多等待 `lockWaitMs`（插件管理器与 CLI 默认 120 秒）。持有者已退出的陈旧锁会被接管；记录不可读或 PID 被存活进程复用的锁会以 `FILE_LOCK_TIMEOUT` 超时并报告锁路径。每个服务包运行期间还会记录在 `$OMDSH_HOME/profiles/omdsh/.plugin-manager/run.json`；连续 `idleTimeoutMs`（默认 10 分钟）无输出的运行会被终止。HMR 串行化配置写入与重载，而包操作在 HMR 队列之外、配置档案锁之内执行。

每次改动结果都会汇总在 `/plugins` 界面中；在结果上按 `Alt+D` 可查看完整详情：目标与应用状态、`error.code`/`diagnostic`、不兼容要求记录（`name@version`、当前 DSH 版本及按 `engines.dsh` 或 DSH peer 包名归类的未满足 `requirements`）、警告、包输出与**完整安装日志路径**。完整日志位于 `$OMDSH_HOME/profiles/omdsh/.plugin-manager/logs`。插件包行与 `插件条目` 会显示加载错误和诊断，不会启动插件。只读检查可运行 `omdsh doctor [--json]`：它检查启动环境、Node 版本、工作区、平台 Shell 查找、配置档案 manifest、`compatibility.json`、每个选中插件包的解析/兼容性/补丁解析（会标注生效豁免）、配置档案与 home 补丁语法、`mcp.json`/`lsp.json`、组合后的补丁行、运行时包解析与入口文件及 DSH 兼容性（不会启动插件）、受管凭据文档的权限与格式，以及终端/图片能力事实。doctor 从不启动插件或服务器、不发送模型请求、不测试 MCP/LSP 连通性，也不授予豁免；`omdsh --dump-config` 会打印组合树并原样输出 `!!js` 表达式而不求值。详见[故障排查](troubleshooting.md)。

### 连接器与账号

`连接器` 是官方第三方连接器的终端账号与按需安装入口。随包目录包括飞书、企业微信、钉钉、腾讯会议、Notion、腾讯文档与 Linear。条目会按当前运行 DSH 版本安装（`<软件包>@<当前 DSH 版本>`），并检查其平台声明；安装可能下载厂商原生 CLI 并要求批准构建脚本。安装后，连接器页面提供启用/停用、`详情`、卸载/从配置档案移除、状态与错误诊断，以及包含连接器提供的状态、详情、提示、失败文本与操作的账号区。操作提供授权 URL 时，页面会尽力用默认浏览器打开（仅允许 HTTP/HTTPS），显示 URL，并提供**打开授权页面**与**复制授权链接**；账号按钮可以开始登录、取消进行中的操作（需要时先确认）或打开链接，**刷新**会重新读取连接器与账号状态。凭据由厂商 CLI 或操作系统钥匙串保存在工作区之外，并与你的终端共享；沙箱内刷新令牌时可能请求审批。卸载连接器会为此配置档案的所有会话移除软件包，但保留原生登录和用户设置。

DeepSeek 账号登录与连接器分开管理：入口在 `/settings` → **`模型` → `DeepSeek 账号`** 或 `/login`。浏览器流程使用宿主的仅回环 OAuth 回调监听器（绑定 `127.0.0.1` 与操作系统分配的端口，仅在登录尝试运行期间提供精确的 `/oauth/callback` 路由）；支持本地回环或 SSH 转发的回环地址，而不是公网 Web 服务器。

### 在命令行中管理（`omdsh plugin`）

适合脚本化部署或在启动前安装（需要 `PATH` 上有 `pnpm`）：

```sh
omdsh plugin add <包名|包名@版本|Git地址|./本地路径>
omdsh plugin update <包名>
omdsh plugin remove <包名>
omdsh plugin list
```

`omdsh plugin` 会把 `add`、`remove`、`update`、`list` 以及其他参数转发给用户配置目录（`$OMDSH_HOME/profiles/omdsh/`）下的 `pnpm`。相对文件系统 spec 基于调用时目录解析；缺失的 `./path` 会沿父目录查找同一相对路径（因此从 `apps/omdsh` 执行 `omdsh plugin add ./examples/hello` 仍可工作），`..` 保持基于当前目录，缺失路径会在 pnpm 运行前失败。`list`、`why`、`view`、`info`、`outdated` 等只读子命令不会初始化配置档案；会修改状态的命令会初始化配置档案、在配置档案锁下运行、拒绝 DSH 版本或核心嵌套依赖冲突、回滚不兼容的安装/升级，对新依赖未声明 `dsh.bundle` 的情况发出警告（只作为普通依赖库安装，不作为插件层；之后更新获得该字段会自动激活），并核对 `dsh.profile.bundles`，保证产品包始终在最前并保留被禁用的插件包。对新增包的不兼容 `add`，CLI 会移除新增包；对不兼容升级或变更既有依赖，则恢复 `package.json` 与 `pnpm-lock.yaml` 并重新安装，并报告回滚是否成功。即使其他已安装依赖不兼容，也允许移除插件包。命令行包操作后需要重启 `omdsh`；运行中的配置档案请用 `/plugins` 获得取消能力与明确的应用结果。安装或移除后可运行 `omdsh doctor` 或 `omdsh --dump-config` 核对最终挂载树。

## 二、随包内置的集成与扩展包

omdsh 配置档案默认以三个层启动：产品组合 `@agi-fans/oh-my-dsh`、自动审查插件包 `@deepseek-ai/dsh-experimental-auto-review` 与 Worktrees 插件包 `@deepseek-ai/dsh-experimental-tool-worktree`。内置集成随 omdsh 一起发布和更新，不能单独卸载；禁用选择在升级后会保留。

| 内置集成 | 默认状态 | 配置入口 | 作用 |
|---|---|---|---|
| **Git Worktrees**（插件包 `@deepseek-ai/dsh-experimental-tool-worktree`） | 默认开启 | `/plugins` → `插件包`；`/settings` → `功能` → `工具` → **归档时保留 worktree** | 该插件包 insert 两行：`worktree` 使用 `@deepseek-ai/dsh-experimental-worktree`，`tool-worktree` 使用 `@deepseek-ai/dsh-experimental-tool-worktree`。添加 `enter_worktree`/`exit_worktree` 工具，以及 `/worktree` 背后的 worktree 服务；在独立 Git 工作树里做实验性改动，不影响当前分支。归档会话时默认保留 worktree（`retainOnArchive: true`，会作为配置档案补丁覆盖写入）。禁用该插件包会同时禁用两行。 |
| **自动审查**（`@deepseek-ai/dsh-experimental-auto-review`） | 默认开启 | `/permission`（当前会话切换）与 `/plugins` → `插件包` | 注册会话级 `自动审查`（`Auto review`）权限模式，在敏感工具调用前进行额外辅助模型审查；按会话显式选择，从不作为默认权限级别。 |
| **终端窗格上下文**（内置于产品组合，不是独立插件包） | 在受支持的多路复用窗格内默认开启 | `/settings` → **`功能` → `工具` → `终端窗格上下文`** | 支持 tmux、Herdr 与 Zellij。产品行 `tmux-context`（`@agi-fans/dsh-tui/multiplexer-settings`）仅在实际运行于受支持窗格时挂载上下文行为，并在回合第一步位置变化时报告会话/标签/窗格/布局元数据；不在这些环境中时零开销。它没有独立的 `插件包` 条目，因此应通过工具开关禁用。该行可直接内联切换；`refreshIntervalMs`（默认 `0`，每次变化都注入）保留在 `/plugins` → `配置插件`（`tmux-context`）或 YAML 中。 |

`/settings` → **`功能`** 按用途收拢精选能力：**工具**下包含 **记录文件变更**（开）与 macOS/Windows 上的 **桌面操控**（关）；**智能体**下包含 **智能体团队**（关）、**Timeline 任务树**（关；统一管理启停与定时报告、间隔、语言和 Todo 并存）、**会话历史工具**（开）与 **重复调用提醒**（开）；**外部集成**下包含 **Forge PR/MR**（关；统一管理启停与 GitHub/GitLab 主机）。底层对应行仍可在 `/plugins` → **`插件条目`** 与 **`插件包` → `组件`** 中逐行查看和开关。

## 三、插件包兼容性契约（给作者与高级用户）

1. **标准 npm 包 + `dsh.bundle.patch`**：在 `package.json` 中通过 `dsh.bundle.patch` 指向补丁文件（或有序补丁文件列表），如 `./cordis.patch.yml`。缺少该字段的包会收到警告并只作为普通依赖安装，不挂载插件层；之后更新获得该字段会自动激活。补丁通过 `id` 定位行；匹配的覆盖会整体替换该行的 `config` 对象而不是深度合并；指向未知 `id` 的补丁在启动时警告并跳过。
2. **共享单一运行时与 DSH 兼容性**：所有 `@deepseek-ai/*` 运行时包必须放在 `peerDependencies`，绝不放进 `dependencies`；omdsh CLI 安装器会拒绝在 `dependencies` 中嵌套第二份核心包，且非可选的 `@agi-fans/dsh-tui` peer 必须接受随包 TUI 版本。导入前，启动与插件管理器会检查 manifest 的 DSH 要求与唯一运行版本：存在 `engines.dsh` 时仅由该 SemVer 范围决定，并忽略 DSH peer；否则每个 `@deepseek-ai/dsh` 与 `@deepseek-ai/dsh-*` peer 范围都必须匹配。预发布版本参与范围匹配；`engines.dsh` 为空、无效或使用 `workspace:` 都视为不兼容，非字符串 `engines.dsh` 是格式错误 manifest。两种声明都不存在时不施加约束。拒绝会返回 `incompatible-version`，包含 `name`、`version`、`runtimeVersion` 与按 `engines.dsh` 或 peer 包名归类的未满足 `requirements`。精确版本风险豁免保存在配置档案的 `compatibility.json`，只能通过 Creator 的 `plugin_manager` 工具在用户明确接受风险后管理；`omdsh doctor` 从不授予豁免。
3. **现成可用的 TUI 能力**：只要通过标准接口注册斜杠命令（`commands`）、模型工具（`tools`，需有效规范输出与可选 `ToolCallView`/`ToolResultView` presenter）、模型服务商（`llm`）、授权（`authorization`）、凭据（`credentials`）、配置项（在 `Config` 中声明 live `.volatile()` 字段，表单自动投影到 `/plugins → 配置插件`），或用户提问与通知（`tui` → `prompt`、`notice`、`commandOutput`、`copyText`），omdsh 都会自动完成终端呈现，无需自定义 TUI 代码。不存在 `ctx.settings.register`，也没有自定义组件、主题或状态栏注册表；密钥由凭据服务保存为仅所有者可读的明文 YAML（`$OMDSH_HOME/.credentials.yaml`，POSIX 要求 600 权限，未加密），以同一操作系统用户运行的工具进程可以读取——因此它防范其他系统用户与意外暴露，不能隔离 agent 或同用户进程。
4. **宿主与 HTTP 边界**：TUI 宿主不挂载公网 Web UI、浏览器层或通用 HTTP API，插件不应假定它们存在。唯一的 HTTP 监听器是仅回环的 OAuth 回调宿主（`@deepseek-ai/dsh-host-webserver`，绑定 `127.0.0.1` 与操作系统分配的端口），只在一次 DeepSeek 账号浏览器登录尝试运行期间注册精确的 `/oauth/callback` 路由。连接器登录使用厂商 CLI/钥匙串与外部授权 URL。插件不得抢占 TTY、读取原始终端字节，也不应依赖托管浏览器页面。

关于启动分层、公开终端接口、设置投影、凭据与代码示例，请参阅[插件开发内部机制](plugin-internals.md)和[架构概览](architecture.md)。

## 相关

- [安装插件与内置集成（教程）](tutorials/install-plugin.md) —— 面向用户的快速上手
- [开发者进阶：编写与发布插件](tutorials/write-a-plugin.md) —— 从零写一个插件并发布
- [插件开发内部机制](plugin-internals.md) —— 公共接口与代码示例
- [子智能体与团队协作](subagents.md) —— 子智能体通道、Agent Teams 与深度/并发限制
- [故障排查](troubleshooting.md) —— 诊断与常见故障恢复
