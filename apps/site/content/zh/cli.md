---
description: omdsh 命令行完整参考：启动参数、配置与凭据优先级、omdsh doctor 检查项、omdsh exec --json 事件与错误码、插件 CLI、Shell 补全、管道模式限制与全部环境变量。
---

# 命令行与脚本模式

直接运行 `omdsh` 会启动交互式终端界面；此外还提供只读自检（`doctor`）、机器可读脚本执行（`exec --json`）、插件管理（`plugin`）和 Shell 补全（`completions`）四个子命令。

## 命令总览

```text
omdsh [options] [prompt...]
omdsh doctor [--json]
omdsh exec --json [--model <route>] [--provider <route>] [--resume <id>] [--] [prompt...]
omdsh plugin add|update|remove|list [args...]
omdsh completions bash|zsh|fish
```

在默认 TUI 入口中，传入位置参数会启动 omdsh 并直接把拼接文本作为第一条消息发送。`exec` 中可以省略 prompt 或传 `-`，从 `stdin` 读到 EOF 作为一条 UTF-8 提示（上限 8 MiB）；`--` 结束选项解析，便于传递以 `-` 开头的提示。交互入口中 `--resume` 不能与位置提示混用，`--dump-config` 不能与提示或 `--resume` 混用。需要格式迁移的旧会话必须先在交互模式用 `/resume` 打开一次，之后 `exec` 或 `--resume` 才能使用。

## 启动选项

| 选项 | 作用 |
|---|---|
| `--model <route>` | 指定本次进程的模型：启动前把 `OMDSH_MODEL` 写入进程环境，覆盖环境层；`agent-default-model` 行默认值为 `deepseek-flash`。 |
| `--provider <route>` | 指定本次进程的服务商：启动前写入 `OMDSH_PROVIDER`，覆盖环境层；`agent-default-model` 行默认值为 `deepseek-official`。 |
| `-r, --resume <session-id>` | 恢复指定历史会话。 |
| `--dump-config` | 打印最终组装的插件与配置树并退出。 |
| `-h, --help` | 显示命令行帮助。 |
| `--version` | 打印当前已安装版本号。 |

### 配置优先级

配置分为两个独立层次，且 Profile 补丁可能覆盖环境变量驱动的 bundle 行结果：

1. **环境快照：** 启动进程环境变量 > 项目 `.env`（调用目录）> `$OMDSH_HOME/.env`。`--model` / `--provider` 在组合前写入进程环境，因此优先于两层 `.env`。只有进程继承的 `OMDSH_HOME` 才会决定受信任的 `$OMDSH_HOME/.env` 层级；在项目 `.env` 中设置 `OMDSH_HOME` 仅影响后续 Profile 与配置路径解析，不会把该目录提升为受信任的用户主目录 `.env` 来源。
2. **组合层次（后层覆盖前层中的同 id 行）：** 产品 bundle `@agi-fans/oh-my-dsh` → 其他 Profile bundle（如 Auto review、Worktrees 以及用户安装的 bundle）→ `$OMDSH_HOME/profiles/omdsh/cordis.patch.yml` → `$OMDSH_HOME/cordis.patch.yml` → `mcp.json` 插入 → `lsp.json` 插入。

bundle 行在挂载时读取环境表达式（例如 `agent-default-model` 读取 `OMDSH_PROVIDER` / `OMDSH_MODEL`），但 Profile 补丁在 bundle **之后**叠加，可以用显式值替换这些行，从而覆盖环境变量驱动的配置。用 `omdsh --dump-config` 查看最终组合树。凭据解析独立排序为 **托管 `.credentials.yaml` 文件 > 启动环境变量 > 项目 `.env` > `$OMDSH_HOME/.env`**；`/login` 写入托管文件，`/logout` 只移除托管条目，两者都不改动环境变量。环境持有的凭据不会被 `/login`/`/logout` 替换或移除：当凭据由启动环境或 `.env` 文件持有时，`/login` 会拒绝替换，并说明需先修改或取消该来源再重启。

## 一、内置诊断（`omdsh doctor`）

`omdsh doctor` 是**完全只读**的快速体检命令——不启动插件、不启动或连接 MCP/LSP 服务器、不发模型请求：

```sh
omdsh doctor         # 人类可读报告
omdsh doctor --json  # 机器可读 JSON（schemaVersion: 1）
```

JSON 报告包含 `schemaVersion: 1`、`version` 与 `checks`，每项检查含 `id`、`status`、`summary` 以及可选 `remedy`。状态有 4 种：`ok`（正常）、`failed`（异常并附修复建议）、`not-configured`（未配置）或 `not-checked`（跳过）。

检查项覆盖启动环境层（`environment`）、Node.js 版本（`node`）、工作目录可读性（`workspace`）、平台 shell 可执行文件查找（`shell`：POSIX 为 `bash`，Windows 为 `pwsh`）、Profile 清单（`profile`）、兼容性记录（`compatibility`）、各 bundle 的补丁与 DSH 兼容性（`bundle:<n>`）、Profile 与 home 补丁（`profile-patch`、`home-patch`）、原生 MCP/LSP 配置（`mcp-config`、`lsp-config`）、组合后的行（`composition`、`composition-coverage`）、可选的 DeepSeek 图片上限发现项（`deepseek-image-limit`）、插件入口文件与 DSH peer 兼容性（`plugin:<n>`）、MCP/LSP 服务器可执行文件查找（连接与协议初始化保持 `not-checked`）、凭据文件语法与 POSIX 仅属主权限（`credentials` 或 `default-credentials`）、`DEEPSEEK_API_KEY` 是否存在但不做认证（`deepseek-env`）、模型认证（始终 `not-checked`）、终端挂载（`terminal`）、终端能力（`terminal-capabilities`，仅交互检查）以及内联图片协议探测（`terminal-images`）。

| 退出码 | 含义 |
|---|---|
| `0` | 无 `failed` 检查项 |
| `1` | 存在至少一项 `failed` 检查项 |
| `2` | 命令行参数无效 |

凭据文档无效会阻止启动并输出分类后的修复指引（绝不回显密钥）；`exec` 将其报告为 `CREDENTIALS_DOCUMENT_INVALID`。Doctor 只校验文档与 POSIX 权限，不启动凭据提供方。

## 二、脚本与 CI 模式（`omdsh exec --json`）

`omdsh exec --json` 在**不打开 TUI、不改变终端模式**的前提下执行单次提示，把逐行 JSON（NDJSON）协议事件写到 `stdout`，把诊断信息（含插件控制台输出）写到 `stderr`。插件挂载前已保留 `stdout`；待写出协议数据上限为 32 MiB。

必须提供 `--json`。提示可用位置参数传入，也可省略（或传 `-`）从 `stdin` 读到 EOF 作为一条 UTF-8 提示，上限 8 MiB；空提示，或 `stdin` 是 TTY 且未提供位置提示时，按无效输入退出。`--` 结束选项解析。`exec` 提示中的斜杠命令和 `!command` 按普通提示文本处理。

> `exec` 与 TUI 共用本地凭据库和已登录的 DeepSeek 账户授权，但不会打开浏览器登录页；如需在 `exec` 中使用 `deepseek-account` 模型，先在交互式 `omdsh` 中跑一次 `/login`。凭据文档无效时报告 `CREDENTIALS_DOCUMENT_INVALID`。

### 常用调用与 `jq` 实用示例

```sh
# 1. 直接传提示，保存完整事件流
omdsh exec --json "概括当前仓库的目录结构与测试命令" > run.ndjson

# 2. 用 jq 只提取最终回复文本（失败时查看错误码）
omdsh exec --json "检查 src/auth 是否有未处理的异常" \
  | jq -r 'select(.type == "run.finished") | if .data.error then "ERROR(\(.data.error.code)): \(.data.error.message)" else .data.text end'

# 3. 从标准输入读取长提示（上限 8 MiB）；可省略 prompt 或传 "-"
cat spec.md | omdsh exec --json - > run.ndjson
cat spec.md | omdsh exec --json > run.ndjson

# 4. 续跑已有会话
omdsh exec --json --resume <session-id> "继续完成剩余单元测试" > run.ndjson
```

### NDJSON 输出示例

每条 JSON 均含 `schemaVersion: 1`、递增的 `sequence`、`type` 与 `data`（消费端应忽略未识别的事件类型），最终以唯一的 `run.finished` 结尾：

```json
{"schemaVersion":1,"sequence":1,"type":"run.started","data":{"app":"omdsh","version":"0.36.0"}}
{"schemaVersion":1,"sequence":2,"type":"session.created","data":{"sessionId":"session-abc123","model":"deepseek-flash","cwd":"/path/to/repo"}}
{"schemaVersion":1,"sequence":3,"type":"assistant.message","data":{"sessionId":"session-abc123","root":true,"eventSequence":7,"time":1767000000000,"turn":1,"step":1,"message":{"role":"assistant","content":[{"type":"text","text":"仓库包含两个包..."}]}}}
{"schemaVersion":1,"sequence":4,"type":"run.finished","data":{"outcome":"completed","exitCode":0,"sessionId":"session-abc123","text":"仓库包含两个包..."}}
```

- `session.created` 携带 `{sessionId, model, cwd}`；恢复会话时改为发出同样身份字段的 `session.resumed`，而不是 `session.created`。
- 完整事件类型：`run.started`、`session.created`、`session.resumed`、`assistant.stream`（`sessionId`、`root`、`frame`）、`assistant.message`（身份字段加 `root`、`eventSequence`、`time`、`turn`、`step`、`message`，可选 `usage`/`interrupted`）、`turn.started`/`turn.finished`、`step.started`/`step.finished`、`tool.started`/`tool.finished`、`tool.ptc_result`、`approval.asked`/`approval.decided`、`delegation.catalog`/`delegation.descriptor`、`input.required`（`kind: "approval" | "question"` 加 `data`），以及末尾的 `run.finished`。子智能体事件带有自己的 `sessionId` 且 `root: false`。
- `run.finished.data.text` 是本次执行根助手提交的最新一条回复；`data.sessionTotals` 汇总整个根会话的累计用量（恢复会话时含历史回合，不含子会话账单）。失败时 `run.finished.data.error` 为 `{code, message}`。
- 若无人值守执行遇到需要审批或提问的步骤，会输出 `input.required` 并以退出码 `3` 安全中止（**绝不自动放行或编造回答**），你可以随后用 `omdsh --resume <session-id>` 在交互终端里继续。

### `exec` 退出码与错误码

| 退出码 | 含义 |
|---|---|
| `0` | 执行完成 |
| `1` | 启动、执行、输出或关闭失败（含达到 Token 上限或 stdout 管道断开） |
| `2` | 参数或输入无效（例如超 8 MiB、空提示或漏写 `--json`） |
| `3` | 需要人工审批或回答问题（`REQUIRES_INPUT`） |
| `129` / `130` / `143` | 被 `SIGHUP` / `SIGINT`（Windows 为 `SIGBREAK`）/ `SIGTERM` 中断 |

`run.finished` 中常见的 `data.error.code`：

- `CONTENT_REFUSED`：模型服务端因内容安全策略拒绝本次请求；
- `REQUIRES_INPUT`：需要人工审批或提问（对应退出码 `3`）；
- `MAX_TOKENS`：输出触及上限未完整结束；
- `RUN_INCOMPLETE`：执行结束时没有完成回合（例如 `turn/end` 为其他原因且没有服务商错误）；
- `CANCELLED`：执行被信号取消；
- `CREDENTIALS_DOCUMENT_INVALID`：托管 `.credentials.yaml` 文件无效并阻止启动；指引会给出文件与问题分类，不回显密钥；
- `INVALID_INPUT`、`BOOT_FAILED`、`RUN_FAILED`、`RUNTIME_FAILED`：输入无效、启动失败、执行失败或运行时/清理失败；
- `SHUTDOWN_TIMEOUT`：退出清理超过 5 秒宽限强制结束。

若回合以错误记录结束，服务商或 agent 自己的错误码也会原样出现在 `data.error.code` 中。

## 三、插件 CLI、Shell 补全与管道模式

- **插件管理**：`omdsh plugin <args...>` 是运行在 `$OMDSH_HOME/profiles/omdsh` 内的轻量 `pnpm` 转发器（首次使用会初始化 Profile）。`add` 安装包名/版本、本地路径、tarball 或 Git URL（`git+…`、`github:…`）；`remove` 移除；`update` 与 `list` 按通常语义工作；其他 `pnpm` 动词同样转发。文件系统规格（`./path`、`../path`、`file:…`、`link:…`）会按调用目录改写为绝对路径——缺失的 `./path` 会逐级向上查找父目录并提示，缺失的 `..` 路径以退出码 `2` 失败；`pnpm` 必须在 `PATH` 上（缺失退出码 `127`）。`list`、`why`、`outdated`、`audit`（不带 `--fix`）、`licenses`、`view`/`info`、`root` 等只读动词不会初始化或改写 Profile。
- **兼容性检查与回滚：** 变更类命令结束后，`omdsh plugin` 会根据声明 `dsh.bundle` 的已安装包重建 `dsh.profile.bundles`（产品 bundle 始终排第一且不会被移除）。它会拒绝 `engines.dsh` 或 DSH peer 与当前运行时不一致、`@agi-fans/dsh-tui` peer 不兼容，或会嵌套冲突 DSH 核心依赖的包。新添加的不兼容包会用 `pnpm remove` 回滚；不兼容的升级或其他 Profile 变更会恢复之前的清单与 lockfile 并重新安装。未声明 `dsh.bundle` 的依赖会作为普通依赖保留并给出警告。
- **构建脚本与 Git 插件：** Git 托管插件通常通过 `prepare` 脚本构建，`pnpm` 默认阻止运行直到获准。失败提示会说明需把 `pnpm` 打印的精确键加入 Profile 内 `pnpm-workspace.yaml` 的 `allowBuilds` 后重跑。**命令行包操作后请重启 omdsh**；`/plugins` 可以在运行中的 Profile 内应用变更并支持取消与明确结果。
- **Shell 补全**（纯本地生成，不启动 TUI 也不联网）：

```sh
eval "$(omdsh completions zsh)"   # 也支持 bash 和 fish
```

- **普通管道模式（非 TTY 限制）：** 直接运行 `omdsh` 且 `stdin` 或 `stdout` 不是 TTY 时，会切换为按行读取与纯追加文本输出。每行输入作为一次提交；弹窗回答接受选项序号、标签或值（多选以逗号分隔），空行在非可跳过弹窗中等同取消。此模式没有 raw 按键处理、鼠标上报、全屏覆盖层、自动补全、外部编辑器、图片粘贴、草稿/待发输入持久化，也不发送终端标题/进度协议输出。已结算区块只打印一次，工具正文完整展开。命令与会话语义保持不变，但审批/提问仍需以文本行回答。自动化与结构化结果请优先使用 `omdsh exec --json`。

## 四、环境变量一览

| 环境变量 | 作用 |
|---|---|
| `DEEPSEEK_API_KEY` | DeepSeek API Key。托管凭据库没有保存值时才作为回退；`/login` 与 `/logout` 从不修改环境变量，且 `/login` 拒绝替换不可写的环境持有凭据。 |
| `DEEPSEEK_BASE_URL` | 自定义 DeepSeek 兼容端点地址。 |
| `OMDSH_MODEL`、`OMDSH_PROVIDER` | 默认模型与服务商在 bundle 中的默认值（优先级低于 `--model` / `--provider`；Profile 补丁仍可覆盖环境变量驱动的 `agent-default-model` 行）。 |
| `OMDSH_HOME`（回退 `DSH_HOME` → `~/.dsh`） | 会话、设置、凭据、Skills、MCP/LSP 配置、草稿、恢复快照与插件的根目录。 |
| `DSH_AGENTS_HOME`（回退 `~/.agents`） | 指令与 Skill 发现读取的共享 agents 配置根目录（例如 `AGENTS.md` 与共享 Skills）；空白值视为未设置。 |
| `OMDSH_PERMISSION_MODE` | 初始权限模式：`read-only`、`workspace-write`（默认）或 `danger-full-access`。 |
| `OMDSH_IMAGE_PROTOCOL` | 覆盖终端内联图片协议探测：`kitty`、`iterm2` 或 `none`。 |
| `VISUAL`、`EDITOR` | 外部编辑器自动探测时的默认候选（`Ctrl+X` 与文件预览 `E`）。 |
| `NO_COLOR`、`FORCE_COLOR=0`、`COLORTERM` | 关闭终端颜色或强制开启真彩色（`COLORTERM=truecolor`）。 |
| `DSH_TELEMETRY_DISABLED` | 禁用底层遥测上报。 |
| `OMDSH_ACP_COMMAND`、`OMDSH_ACP_ARGS` | 自定义 `subagent_isolated` ACP 子进程命令与参数。命令默认 `dsh`；参数默认 `--profile acp`，按字面空格切分（不做 shell 引号解析，每个参数应保持单 token）。ACP 子进程在 `$OMDSH_HOME/acp-child` 下启动隔离 home。 |

## 相关

- [故障排查](troubleshooting.md) —— `omdsh doctor` 与常见报错处理
- [会话与恢复](sessions.md) —— `--resume` 与本地数据路径
- [权限与安全](permissions.md) —— `OMDSH_PERMISSION_MODE` 对应的权限模式
- [插件与内置集成](plugins.md) —— `/plugins` 与 Profile 插件管理
