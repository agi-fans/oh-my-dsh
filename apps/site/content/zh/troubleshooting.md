---
description: 按真实故障现象快速排查 omdsh 启动、doctor 检查、登录、凭据、按键、鼠标、tmux、图片显示、队列恢复、MCP OAuth/LSP 与插件脚本审批或回滚问题。
---

# 故障排查

遇到问题时，先在终端运行内置自检命令，它能一口气定位大多数环境、登录、配置和插件故障：

```sh
omdsh doctor
```

`omdsh doctor` 是只读检查：不会加载插件、启动服务器或 Shell、发起模型请求，也不会修改配置档案。它会检查启动环境层、Node.js 版本（24.x 需 `24.22.3+`，26.x 需 `26.13.1+`）、当前目录可读性、平台 Shell 可执行文件查找、配置档案清单与兼容性记录、各插件包补丁、每个插件入口及 DSH peer 兼容性、用户/home 补丁语法、静态 MCP/LSP 配置与可执行文件查找（连接与协议初始化保持 `not-checked`）、组合结果、DeepSeek 图片上限配置、托管凭据文档内容和 POSIX 权限（不打印任何值）、`DEEPSEEK_API_KEY` 是否存在（不做认证）、终端交互性和图片协议检测。模型认证与实时连接始终不会被验证。

如果想把检查结果发给他人或在脚本里解析，运行 `omdsh doctor --json`：输出单个 JSON 对象，包含 `schemaVersion: 1`、`version` 以及 `checks` 数组；每项有 `id`、`status`（`ok`、`failed`、`not-checked` 或 `not-configured`）、`summary` 和可选的 `remedy`。输出不含 ANSI 转义序列；退出码 `0` 表示没有失败项，`1` 表示至少一项检查失败，`2` 表示参数无效。检查通过或 `not-checked` 都不能证明服务器或模型连接正常。下面是按常见症状整理的排查清单。

## 一、登录、认证与模型报错

### 1. DeepSeek 账户浏览器登录跳到了桌面端或一直没返回
- 正常走 `/login` → **`DeepSeek 账户`** 时，浏览器会通过本地回调地址完成授权，最终停在带 `login_source=web` 的完成页（看到“授权已完成”后手动关闭标签页即可，omdsh 会自动切回界面）。
- 如果页面拉起了 DeepSeek Harness Desktop（地址带 `login_source=desktop` 或缺少 `login_source`），说明打开了旧的桌面端授权链接。关掉该标签页，回到 omdsh 重新跑 `/login` 打开新地址。
- **远程 SSH 服务器上登录**：把终端提示的 `127.0.0.1:<端口>` 通过 SSH 端口转发（`ssh -L <端口>:127.0.0.1:<端口> ...`）映射回本机，浏览器回调才能送达远程终端。

### 2. API Key 保存了但不生效，或提示权限错误
- **优先级**：托管凭据文件的优先级高于启动环境、项目 `.env` 和 harness 主目录 `.env`（按此顺序）。如果旧的 `DEEPSEEK_API_KEY` 环境变量似乎没生效，通常是 `refs:` 里的保存值优先；可运行 `/logout` 或删除该条目。反过来，导出的环境变量只作为回退层，需要在启动 omdsh 之前导出（启动环境在启动时快照，启动后再 export 不会被看到）；`/login` 和 `/logout` 不会修改环境变量。
- **位置与权限**：文件位于 `$OMDSH_HOME/.credentials.yaml`，未设置时依次回退到 `$DSH_HOME/.credentials.yaml` 和 `~/.dsh/.credentials.yaml`。它是版本化的**明文 YAML**，并未加密。POSIX 下必须仅当前用户可读；如权限被改宽，请对实际路径执行 `chmod 600 "${OMDSH_HOME:-${DSH_HOME:-$HOME/.dsh}}/.credentials.yaml"`。Windows 不检查 POSIX 权限位。同一操作系统用户下的进程（包括助手的工具进程）都能读取它。
- **`CREDENTIALS_DOCUMENT_INVALID`**：当凭据文档无法信任时，启动会直接拒绝继续，报告文件路径和分类问题（带行列号的 YAML 语法错误、不支持的文档版本、`refs`/`records` 条目非法或无法识别的文档布局），且绝不回显密钥值。`omdsh exec --json` 会返回错误码 `CREDENTIALS_DOCUMENT_INVALID`；`omdsh doctor` 会报告同一问题及修复建议。已保存的凭据保持不变——修复文件或把它移到备份文件后以空凭据库启动，再用 `omdsh doctor` 验证。运行中热重载失败时会保留最后一份有效快照并记录警告，不会让进程退出。

### 3. 模型返回内容拒绝（`CONTENT_REFUSED`）
- 当 DeepSeek 服务端因安全策略拒绝当前请求时，交互终端会明确展示内容拒绝原因，脚本模式 `omdsh exec --json` 会返回错误码 `CONTENT_REFUSED`。调整提示词表述或移除敏感片段后重试即可。

## 二、按键、换行与剪贴板问题

### 1. macOS 上 `Alt+...` 快捷键打出了 `å`、`¥`、`∑` 等字符
- macOS 终端默认把 `Option` 当作输入特殊字符，而不是发送 `Alt/Meta` 修饰键。
- **解决办法**：在终端偏好设置中开启 “Use Option as Meta key”（iTerm2 / Ghostty / WezTerm / Apple Terminal 均有此项），然后进入 `/settings` → **`终端` → `输入` → `快捷键` → `测试按键`** 确认实际收到的键名。

### 2. `Shift+Enter` 没法换行，直接把消息发出去了
- 较旧的终端不会区分 `Shift+Enter` 和普通 `Enter`。请改用 **`Ctrl+J`**（全平台通用换行键），或在支持 Kitty 键盘协议的终端（Kitty / Ghostty / WezTerm / iTerm2 新版）中使用。

### 3. 粘贴多行内容时被提前发送，或正常打字感觉有延迟
- **Paste protection**（粘贴保护）会在不支持原生括号粘贴标记的终端里用启发式方式防止误发。如果它在你的终端上造成打字停顿，可在 `/settings` → **`终端` → `输入`** 中关闭；支持括号粘贴的现代终端关闭后依然不会误提交。

### 4. 程序异常退出后，Shell 里的 `Esc` 或 `Ctrl+C` 表现怪异
- 正常退出、`Ctrl+Z` 挂起和打开外部编辑器时，omdsh 都会自动恢复终端的原始键盘协议。如果进程被强杀导致协议未还原，在 Shell 里运行一次：

```sh
printf '\033[<u'
```

## 三、鼠标、选字复制、滚动与 tmux

### 1. 鼠标直接拖选复制不了文字
- 默认 `鼠标交互` 为 `自动`，开启了界面内滚轮滚动与按钮点击。需要用终端原生拖选时，按住 **`Shift`**（macOS 部分终端为 **`Option`**）再拖动；如果你平时几乎不用鼠标点界面、只想随时自由拖选复制，在 `/settings` → **`终端` → `鼠标交互`** 中改为 **`关闭`**（`native`）。
- 如果使用内置选区复制：拖选松手默认自动复制（可在设置中关闭 `选中即复制` 改为 `Alt+C` / `Enter` 复制）。

### 2. 在 tmux / screen 里窗口缩放后画面错乱，或向上滚动看到旧内容
- **画面错位**：按 **`Alt+L`** 立刻重绘当前实时视图（不会破坏上方滚动历史）。
- **为什么向上滚动会看到已经折叠的工具旧样子？** omdsh 刻意不改写已滚出视口进入终端原生滚动历史的行——它们是当时的忠实快照，**分界线之下的实时视图才是当前最新对话记录的为准状态**。

### 3. 颜色显示不正常或没有真彩色
- 环境变量 `NO_COLOR` 或 `FORCE_COLOR=0` 会关闭彩色输出；在 `/settings` 里显式开启颜色可覆盖环境变量并立即生效。
- Apple Terminal 默认回退到 256 色以避开其 24 位色渲染缺陷；如需强制 24 位色，启动前设置 `COLORTERM=truecolor`。

## 四、内联图片、会话、队列、MCP / LSP 与插件问题

### 1. 截图粘贴后不能在终端里直接预览（或 tmux 里看不到图）
- 内联图片预览需要终端支持 Kitty 或 iTerm2 图形协议（如 Kitty、Ghostty、WezTerm、Warp、iTerm2）；在不支持的终端或嵌套复用器中，可在预览页点 **`打开`** 调用系统看图软件。
- 如自动识别不准，可通过环境变量强制指定或关闭：`OMDSH_IMAGE_PROTOCOL=kitty|iterm2|none`。

### 2. `/resume` 里找不到昨天聊过的会话
- `/resume` 默认只列出**当前工作目录**关联的会话。切回原来的项目目录再启动，或直接运行 `omdsh --resume <会话ID>`。如果忘了 ID，先在原目录用 `/resume <聊过的关键词>` 全文检索。

### 3. 排队消息停住不动，或切换会话/退出后消失
- **中断后暂停**：已进入 Harness 收件箱的排队消息仍会保留，但可能保持暂停。打开 `/queue` 按 **`Alt+Enter`**，或运行 **`/queue resume`** 唤醒它们。
- **已恢复条目**：`/queue` 会把本地恢复条目标为 **`已恢复 · 发送前请检查`**。它们永远不会自动发送：选中后按 **`Alt+R`** 可在确认检查后发送，按 **`Enter`** 可先编辑（保留附件），或在空输入框按 **`Alt+Up`** 召回最近的排队输入。切换会话时，omdsh 会在释放旧句柄前把已接收用户收件箱消息保存到该本地恢复列表；**正常退出不会保存**——Harness 释放句柄时会取消已接收的收件箱消息，只留下未发送草稿，以及从未被接收或确认状态仍不明确的本地待发送输入。详见[会话与恢复](sessions.md#五运行中的待处理消息排队插话与队列恢复)。

### 4. MCP 服务器显示 `等待凭据`、`等待授权` 或 `失败`
- 运行 `/mcp` 选中该服务器：
- `等待凭据`：在 `$OMDSH_HOME/.credentials.yaml` 的 `refs:` 中补录缺少的 `${credential:...}` 密钥（或提供环境回退层）；如果凭据更新后没有自动重试，再点 **`重启`**。
- `等待授权`（`waiting-authorization`）：OAuth 授权缺失、过期、被拒绝、scope 不足，或与 `url`/client id/scope 不再匹配。使用 **`在浏览器中授权`**（或 **`在浏览器中重新授权`**），在运行 omdsh 的机器的浏览器里完成授权（SSH 场景需转发本地回调端口）；卡住时可用 **`取消授权`** 撤回。**`退出登录`** 只删除本地授权，不会在远端撤销 Token。OAuth 配置和稳定的 `oauth.credentialKey` 需要写在托管 Streamable HTTP 条目上。
- `失败`：点进服务器详情查看具体报错，并用 `!which <命令>` 确认本地命令在 `PATH` 上，确认后再点 **`探测`** 或 **`重启`**。清理失败会保留该条目并阻止替换/探测，直到重启 omdsh。
- 静态 `mcp.json` 条目不启用 `${credential:...}` 模板展开或 OAuth，只在启动时从启动环境展开 `${NAME}`；需要这些功能时请通过 `/mcp` 或配置档案定义托管服务器。

### 5. LSP 不可用或找不到语言服务器
- 确认对应语言的服务器二进制已在 `PATH` 上（例如 `typescript-language-server`、`gopls`、`rust-analyzer`），且项目或用户目录的 `lsp.json` 语法无误；修改后需重启 omdsh，因为文件在启动时读取。按报出的 `LSP_*` 错误码对照[语言服务器（LSP）](language-servers.md#错误码表)排查。

### 6. 插件安装后启动报错或命令未出现
- 运行 `omdsh doctor` 与 `omdsh --dump-config` 检查该插件包是否与当前 DeepSeek Harness 版本兼容、是否声明了 `dsh.bundle.patch`、是否存在重复依赖。
- 如某插件导致异常，直接执行 `omdsh plugin remove <包名>` 移除，或在 `/plugins` 中禁用该插件包。
- 交互模式下插件的 `console` 诊断输出全部重定向到 **`$OMDSH_HOME/omdsh/logs/omdsh.log`**，不会破坏终端画面，排查时可直接查看该日志（删除即可清空）。插件包管理操作的诊断日志位于 **`$OMDSH_HOME/profiles/omdsh/.plugin-manager/logs/`**。

### 7. 安装插件时要求批准依赖脚本，或需要回滚
- 当 pnpm 阻止依赖包的构建/安装脚本时，失败的安装会报告待批准的包键，`/plugins` 会提供 **`允许脚本并重试`**。批准会按记录的包键持久化到配置档案的 `pnpm-workspace.yaml`，脚本以你的用户权限运行，不能覆盖已有的拒绝规则或通配规则；只能批准当前处于待定状态的包名。
- 安装失败或被取消时，配置档案的 `package.json` 与 `pnpm-lock.yaml` 会被恢复；pnpm 已下载到 `node_modules` 或存储目录中的文件可能保留。更新失败时也会尽可能恢复之前安装的版本；若恢复也失败，包可能保持未安装状态。插件包安装成功但激活失败时会保留已保存的依赖与选择，之后可禁用或移除。重试前先查看 `omdsh doctor` 和插件管理日志。

### 8. 中断、退出与管道模式
- **中断 vs 退出**：模型运行时按 `Esc` 或空输入框按 `Ctrl+C` 只中断当前回合；空闲时**连按两次 `Ctrl+C`**（或空输入框按 `Ctrl+D`）退出，并打印 `omdsh --resume <会话ID>`。
- **卡在后台任务或提问**：用 `/jobs` 查看并停止失控的后台命令；如果曾错过超时提问，运行 `/questions` 检查。
- **在管道或 CI 中运行**：当 stdin/stdout 不是 TTY 时，omdsh 自动切到按行输入与纯追加输出模式；自动化集成更推荐使用 `omdsh exec --json`，详见[命令行与脚本模式](cli.md)。
- **`omdsh exec --json` 失败码**：运行未正常完成就结束时返回 `outcome: failed`、`error.code: RUN_INCOMPLETE` 和退出码 `1`（例如回合因非完成原因停止）；可查看会话或交互式恢复。`MAX_TOKENS` 也返回退出码 `1`；需要人工决定时返回 `REQUIRES_INPUT`（退出码 `3`）；被中断时返回 `CANCELLED`（退出码 `130`）；凭据文档无效时返回 `CREDENTIALS_DOCUMENT_INVALID`。

## 相关

- [命令行与脚本模式](cli.md) —— `omdsh doctor`、`omdsh exec` 与全部环境变量
- [会话与恢复](sessions.md) —— 本地数据路径、队列恢复与旧日志兼容
- [权限与安全](permissions.md) —— 权限模式、审批与凭据安全
- [设置](settings.md) —— 鼠标、主题、通知与快捷键配置
