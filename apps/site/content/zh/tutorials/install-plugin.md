---
description: 在 /plugins 中浏览和安装第三方插件包，管理脚本审批、更新、回滚、重启原因、连接器账号，以及内置 Git Worktrees、自动审查与终端多路复用集成。
---

# 安装插件与内置集成

除了 Skills 和 MCP，omdsh 还可以通过可安装插件包（npm 包）增加斜杠命令、模型工具、模型服务商、集成或其他 Cordis 插件。你可以在 `/plugins` 中查看、检查、安装、更新、启停与卸载它们——改动会影响使用同一配置档案的所有会话——也可以使用命令行 `omdsh plugin` 管理。

## 一、先认识 `/plugins` 插件中心

在 omdsh 中输入 `/plugins` 打开插件管理界面。当前回合正在运行时它会拒绝修改。共有 6 个入口：

| 入口（中文 / 英文） | 用途 |
|---|---|
| `配置插件` / `Configure plugins` | 打开分组设置，覆盖 Shell、子代理、网页服务、MCP、已安装插件 Config 表单与高级字段 |
| `让 Agent 创建插件` / `Let the agent create a plugin` | 启动内置 Creator 预设（等同 `/agent creator`），不改默认预设；Creator 不可用或损坏时禁用 |
| `插件条目` / `Plugin entries` | 查看单个插件行（模块、id、启用/加载状态、诊断）、复制详情、打开当前生效的设置并开关可写行；终端必需、插件管理自身与 `@agi-fans/*` 行为只读 |
| `插件包` / `Bundles` | 管理已安装外部插件包与内置集成：`详情`、含逐组件启停与 `打开设置` 的 `组件`、插件包 `设置`、`更新`、启停、重新安装缺失包、卸载配置档案包或移除配置档案选择 |
| `连接器` / `Connectors` | 按当前运行 DSH 版本安装官方第三方连接器，并管理插件包状态、账号、授权链接与操作 |
| `安装插件包` / `Install bundle` | 通过 npm 包名、包名加版本、Git URL、压缩包 URL 或本地绝对路径安装 |

> 提示：`/plugins` 的改动会影响同一 `$OMDSH_HOME`（回退 `DSH_HOME`，再回退 `~/.dsh`）配置档案下的所有会话。omdsh 挂载了 HMR，普通启停与成功的包操作会报告 `application: applied` 并热生效；无法立即应用时会报告 `restart-required` 及原因。命令行包操作运行在进程之外，操作后需要重启 `omdsh`。

## 二、随包内置的集成与扩展包

默认配置档案以三个层启动：产品组合 `@agi-fans/oh-my-dsh`、自动审查插件包 `@deepseek-ai/dsh-experimental-auto-review` 与 Worktrees 插件包 `@deepseek-ai/dsh-experimental-tool-worktree`。内置插件包随 omdsh 一起发布和更新，不能单独卸载；禁用选择在升级后会保留。

### 1. Git Worktrees 与自动审查（默认开启）

- **Git Worktrees**（插件包 `@deepseek-ai/dsh-experimental-tool-worktree`）：该插件包 insert 两行，`worktree` 行使用 `@deepseek-ai/dsh-experimental-worktree`，`tool-worktree` 行使用 `@deepseek-ai/dsh-experimental-tool-worktree`。它添加 `enter_worktree`/`exit_worktree` 工具，以及 `/worktree` 背后的 worktree 服务，让助手在独立 Git 工作树中做实验性改动而不影响当前分支。可在 `/settings` → **`功能` → `工具` → `归档时保留 worktree`** 配置归档时是否保留（默认 `retainOnArchive: true`，会写入配置档案补丁），不需要时可在 `/plugins` → `插件包` 禁用该插件包。
- **自动审查**（`@deepseek-ai/dsh-experimental-auto-review`）：在 `/permission` 中注册会话级 `自动审查`（`Auto review`）模式，在敏感工具调用前由辅助模型审查；需按会话显式选择，从不作为默认权限级别。不需要时可在 `/plugins` → `插件包` 禁用。

### 2. 终端窗格上下文（在 tmux / Herdr / Zellij 中默认开启）

**终端窗格上下文**内置于产品组合，不是独立插件包：产品行 `tmux-context`（`@agi-fans/dsh-tui/multiplexer-settings`）在 `插件包` 中没有独立条目。它仅在真实受支持的 tmux、Herdr 或 Zellij 窗格内生效，在回合第一步位置变化时注入会话、标签与窗格布局上下文；不在这些环境中时零开销。开关位于 `/settings` → **`功能` → `工具` → `终端窗格上下文`**，支持内联直接切换；最短刷新间隔（`refreshIntervalMs`，默认 `0`）保留在 `/plugins` → `配置插件`（`tmux-context`）或 YAML 覆盖中。

## 三、安装、更新与卸载第三方插件

### 方式 1：在 TUI 里用 `/plugins`（推荐）

1. **指定包安装**：打开 `/plugins` → **`安装插件包`**，支持以下任意形式：
- npm 包名或指定版本：`@scope/my-plugin` 或 `@scope/my-plugin@1.2.0`
- Git 仓库：`github:owner/repo`
- 本地目录或压缩包：`/abs/path/to/my-plugin` 或 `/abs/path/to/my-plugin.tgz`

安装前会先检查 spec，显示名称、版本、描述，或拒绝原因（`invalid-spec`、`already-installed`、`not-found`、`not-a-package`、`not-a-bundle`、`network`、`unknown`）。确认时会提示已安装的宿主代码会以你的用户权限运行并影响该配置档案的所有会话。安装会显示进度与日志路径；安装阶段按 `Esc` 或 `Ctrl+C` 可取消并恢复 `package.json` 与 `pnpm-lock.yaml`（`cancelled`），但已完成的包进入 applying 阶段后不能取消。pnpm 失败或被取消会恢复 manifest 与锁文件；已下载内容可能留在 `node_modules` 或 pnpm 存储中。若 pnpm 阻止依赖脚本，`/plugins` 会显示 **依赖脚本** 与 **允许这些脚本并重试？**；审批按包名持久化在 `$OMDSH_HOME/profiles/omdsh/pnpm-workspace.yaml` 的 `allowBuilds` 中，脚本会以你的用户权限运行。结果中 `application: applied` 表示已生效；`restart-required` 会附带 `restartReason`；`overridden` 表示被更高优先级层覆盖；失败会带诊断与完整日志路径。在结果上按 `Alt+D` 查看详情。
2. **查看详情、管理组件、更新与卸载**：在 `/plugins` → **`插件包`** 中选中已安装的包，可以使用 `详情`（读取插件包的 `meta.detail` 文档或 README）、`组件`（列出贡献的行及本地化名称、描述、id、状态、诊断、逐行启用/停用与 `打开设置`）、`设置`（该插件包当前可用的原始插件设置）、`更新`、`启用`/`停用`、文件缺失时的 `重新安装`、`卸载`（卸载并移除配置档案软件包）或 `从配置档案移除`（只取消选择不卸载）。**停用**保留依赖并只取消层选择；**启用**会把插件包追加到顺序末尾，可能改变配置优先级。更新只对支持自动更新的插件包显示：以 registry spec 保存的第三方包会列出更新的已发布版本（不相容或非插件包的版本禁用），锁定到完整 commit 的 Git 包会询问目标 Git URL 与包版本。启用 HMR 时，更新会先移除旧版本再安装目标；失败或取消会重新安装旧版本并报告恢复结果与日志；未启用 HMR 时会覆盖运行中的版本并报告 `restart-required`。本地路径与压缩包不支持自动更新，请重新安装。所有已激活插件的原始配置位于 `/plugins` → **`配置插件`**，面向用户的精选功能位于 `/settings` → **`功能`**。

### 方式 2：在终端用 `omdsh plugin` 命令行

如果你习惯在脚本里或启动前管理插件，命令行提供等价操作（需要 `PATH` 上有 `pnpm`）：

```sh
omdsh plugin add @scope/my-plugin     # 安装 npm 包、包名@版本、Git 地址或 ./本地路径
omdsh plugin list                     # 查看已安装的插件包
omdsh plugin update @scope/my-plugin  # 通过配置档案中的 pnpm 更新
omdsh plugin remove @scope/my-plugin  # 卸载插件包
```

`omdsh plugin` 会把其他参数转发给 `$OMDSH_HOME/profiles/omdsh/` 下的 `pnpm`。相对文件系统 spec 基于调用目录解析；缺失的 `./path` 会沿父目录查找同一相对路径，`..` 保持基于当前目录。只读子命令不会初始化配置档案；会修改状态的命令会初始化配置档案、获取配置档案 manifest 写锁（默认最多等待 120 秒）、拒绝 DSH 版本冲突与嵌套在 `dependencies` 中的核心包、回滚不兼容安装或升级，对未声明 `dsh.bundle` 的包发出警告（只作为普通依赖库安装，之后更新获得该字段会自动激活），并核对 `dsh.profile.bundles`，保证产品包在最前并保留被禁用插件包。即使其他依赖不兼容，也允许移除插件包。命令行包操作后需重启 `omdsh`。

## 四、连接器与账号

`连接器` 按需管理官方第三方连接器。随包目录包括飞书、企业微信、钉钉、腾讯会议、Notion、腾讯文档与 Linear。安装条目时使用当前运行 DSH 版本（`<软件包>@<当前 DSH 版本>`）并检查平台声明；安装可能下载厂商原生 CLI 并要求批准构建脚本。安装后页面提供启用/停用、`详情`、卸载/从配置档案移除、状态与错误诊断，以及包含连接器提供的状态、详情、提示、失败文本与操作按钮的账号区。操作提供授权 URL 时，页面会尽力用默认浏览器打开（仅 HTTP/HTTPS），显示 URL，并提供**打开授权页面**与**复制授权链接**；账号按钮可开始登录或取消进行中的操作（需要时确认），**刷新**会重新读取状态与账号信息。凭据由厂商 CLI 或操作系统钥匙串保存在工作区之外，并与你的终端共享；沙箱内刷新令牌时可能请求审批。卸载会为此配置档案所有会话移除连接器软件包，但保留原生登录和用户设置。

DeepSeek 账号登录单独位于 `/settings` → **`模型` → `DeepSeek 账号`** 或 `/login`。其浏览器流程使用宿主的仅回环 OAuth 回调监听器（`127.0.0.1`、操作系统分配端口，登录尝试运行期间只注册精确的 `/oauth/callback` 路由），支持本地回环或 SSH 转发的回环地址，而不是公网服务器。

## 五、兼容性、重启原因与诊断

- **兼容性：** 存在 `engines.dsh` 时单独由该 SemVer 范围决定；否则每个 `@deepseek-ai/dsh` 与 `@deepseek-ai/dsh-*` peer 范围都必须接受当前 DSH 版本。预发布版本参与匹配；`engines.dsh` 为空、无效或使用 `workspace:` 都不兼容。拒绝会报告 `incompatible-version`，包含包名/版本、运行版本与未满足的 `requirements`。CLI 还会拒绝 `dependencies` 中嵌套的核心包，以及不匹配的非可选 `@agi-fans/dsh-tui` peer。精确版本风险豁免保存在配置档案的 `compatibility.json`，只能通过 Creator 的 `plugin_manager` 工具在用户明确接受风险后管理；`omdsh doctor` 从不授予豁免。
- **重启原因：** `no-hmr`（配置档案只在启动时应用改动）、`package-moved`（包现在解析到其他目录或替换了安装自带的包）、`host-module`（改动触及 DSH 自身加载的模块）、`unmanaged-plugin`（插件运行在 Loader 树之外）或 `module-comparison`（无法比较已加载模块与磁盘文件）。已有会话保留已挂载的 Agent 预设修订版本。
- **脚本审批：** 待决定键出现在 `pendingBuilds`；可在 `/plugins` 的**依赖脚本**中批准，或把准确键加入 `$OMDSH_HOME/profiles/omdsh/pnpm-workspace.yaml` 的 `allowBuilds`。插件管理器会自己记录报告的名称；只能批准当前尚未决定的键，已有拒绝/通配规则不能覆盖，YAML 锚点/别名会被拒绝；审批按记录键持久化（会把 Git 包固定到该 commit）。插件移动到新 commit 后旧审批仍会保留。
- **配置档案锁：** `/plugins` 与 `omdsh plugin` 共用配置档案 manifest 写锁，并发包改动会串行执行；默认最多等待 120 秒，超时会以 `FILE_LOCK_TIMEOUT` 报告锁路径。插件管理器把每个运行中的包操作记录在 `.plugin-manager/run.json`，并默认终止连续 10 分钟无输出的服务运行。
- **日志与 doctor：** 完整安装日志位于 `$OMDSH_HOME/profiles/omdsh/.plugin-manager/logs`，结果会显示准确路径；在 `/plugins` 结果上按 `Alt+D` 查看完整改动详情。`omdsh doctor [--json]` 是只读检查：验证启动环境、Node、工作区、Shell 查找、配置档案 manifest、`compatibility.json`、每个选中插件包的解析/兼容性/补丁解析、配置档案/home 补丁语法、`mcp.json`/`lsp.json`、组合行、运行时包解析与入口文件及 DSH 兼容性、凭据文档权限/格式与终端能力——不启动插件、服务器或模型请求。`omdsh --dump-config` 打印组合树供人工检查。

## 常见问题

- **为什么某些随包自带的插件不能卸载？** Git Worktrees 插件包（`@deepseek-ai/dsh-experimental-tool-worktree`）与自动审查（`@deepseek-ai/dsh-experimental-auto-review`）随 `omdsh` 本体一起发布更新，可在 `/plugins` → `插件包` 中禁用。**终端窗格上下文**内置于产品组合，根本不是独立插件包；请在 `/settings` → `功能` → `工具` 中关闭。
- **安装了插件但没出现新命令？** 先查看结果与 `/plugins` → `插件条目` 中是否有 `failed`、`restart-required` 及其 `restartReason`；如果是从命令行安装的，重启一次 `omdsh`。运行 `omdsh doctor` 或 `omdsh --dump-config` 检查兼容性与本地配置，包安装失败时查看日志路径。已有会话会保留已挂载的 Agent 预设修订版本。
- **为什么依赖脚本被阻止了？** 查看 `pendingBuilds`，通过**依赖脚本**批准，或把准确键加入 `$OMDSH_HOME/profiles/omdsh/pnpm-workspace.yaml` 的 `allowBuilds`，然后重试安装。

## 下一步

- 查阅完整的插件兼容性规则与配置细节：[插件与内置集成参考](../plugins.md)。
- 想自己写一个新命令、新工具或团队内部插件：进入[开发者进阶：编写与发布插件](write-a-plugin.md)。
- 查看诊断与故障恢复：[故障排查](../troubleshooting.md)。
