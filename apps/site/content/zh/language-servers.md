---
description: 配置本地语言服务器（LSP）以实现定义跳转、引用查找、实现查看与悬浮文档，涵盖 lsp.json 字段、服务器名称约束、环境过滤、错误码与清理边界。
---

# 语言服务器（LSP）

配置本地语言服务器后，omdsh 会向模型提供一个只读的 **`lsp`** 工具，支持四项精准代码导航操作：`goToDefinition`（跳转定义）、`findReferences`（查找全部引用）、`goToImplementation`（查看实现）和 `hover`（类型与文档悬浮信息）。

在至少配置一个已启用服务器之前，相关能力不会挂载——没有配语言服务器的项目不会出现一个只会报错的 `lsp` 工具。

## 一、前置条件

先在本地安装目标语言的服务器，并确保可执行文件在 `PATH` 上（omdsh 不自动下载或附带语言服务器）：

| 语言 | 常用服务器 | 启动命令 |
|---|---|---|
| TypeScript / JavaScript | `typescript-language-server` | `typescript-language-server --stdio` |
| Python | `pyright` | `pyright-langserver --stdio` |
| Go | `gopls` | `gopls` |
| Rust | `rust-analyzer` | `rust-analyzer` |
| C / C++ | `clangd` | `clangd` |

## 二、编写 `lsp.json`

配置文件位置与 `mcp.json` 一致：

- **个人级（所有项目生效）**：`$OMDSH_HOME/lsp.json`（未设置时回退 `$DSH_HOME/lsp.json`、`~/.dsh/lsp.json`）
- **项目级（仅当前项目生效，同名覆盖个人级）**：`<项目根>/.dsh/lsp.json`（最近的 `.git` 祖先目录，否则为当前目录）

```json
{
  "servers": {
    "typescript": {
      "command": "typescript-language-server",
      "args": ["--stdio"],
      "extensionToLanguage": {
        ".ts": "typescript",
        ".tsx": "typescriptreact"
      }
    },
    "python": {
      "command": "pyright-langserver",
      "args": ["--stdio"],
      "extensionToLanguage": { ".py": "python" }
    }
  }
}
```

### 字段说明

| 字段 | 必填 | 含义 |
|---|---|---|
| 服务器名称（键） | 是 | 稳定的提供方 ID，必须匹配 `[A-Za-z0-9_-]{1,32}`；名称非法会导致配置加载失败。 |
| `command` | 是 | `PATH` 上的可执行文件名，或绝对路径；为空会导致配置加载失败。 |
| `extensionToLanguage` | 是 | 小写、带点号的文件扩展名（如 `.ts`）到非空 LSP 语言 ID 的映射（至少一项）。 |
| `args` | 否 | 传给服务器的启动参数数组。 |
| `env` | 否 | 在环境变量清理**之后**合并的额外环境变量。环境变量中的 `KEY`、`PASSWORD`、`SECRET`、`TOKEN` 类名称以及所有 `DSH_*` 名称不会从环境继承；显式配置的 `env` 条目会按要求原样传给子进程。 |
| `initializationOptions` | 否 | 传给服务器 `initialize` 请求的静态选项。 |
| `configuration` | 否 | 对每个 `workspace/configuration` 请求的静态应答。 |
| `enabled` | 否 | 设为 `false` 可保留配置但暂不启用该服务器；项目级同名条目的 `enabled: false` 可以覆盖并禁用个人级条目。 |

支持 `${NAME}` 与 `${NAME:-fallback}` 在服务器配置项中从 omdsh 启动环境展开，避免把本机绝对路径写死在团队配置里：

```json
{
  "servers": {
    "typescript": {
      "command": "${LSP_BIN:-typescript-language-server}",
      "args": ["--stdio"],
      "extensionToLanguage": { ".ts": "typescript" }
    }
  }
}
```

## 三、验证是否生效

修改 `lsp.json` 后重启 omdsh（该文件在启动时读取），再用两步快速验收：

1. 在终端运行 `omdsh --dump-config`，确认配置中出现了 `lsp`、`lsp-stdio` 与 `tool-lsp`；
2. 进入 omdsh 后运行 `/tools`，搜索 `lsp`，确认 `lsp` 工具已经可用。

## 四、工作原理、边界与错误码

- **什么时候最有价值**：面对重名符号、重载方法或需要查清全部调用点再重构时，模型用 `lsp` 比全文 `grep` 准得多；`findReferences` 总是包含声明处，避免遗漏定义。模型工具的游标位置为一基行号和列号（UTF-16）。
- **按需启动与实时读盘**：每个规范化工作区在首次查询时才拉起对应的语言服务器进程，并按工作区串行执行打开、查询和关闭；不同工作区可并行。每次查询都通过 `didOpen` → 请求 → `didClose` 读取磁盘上的最新文件内容，不会残留脏缓冲。只读查询过程中若进程失败或被取消，清理后会在新进程上重试一次。
- **只读协议边界**：客户端只实现上述四种导航操作，**不暴露**重命名、格式化、代码操作、诊断、符号列表、调用层级或通用 JSON-RPC 逃逸口。它按静态配置回答 `workspace/configuration`，接受生命周期记账请求，并**拒绝 `workspace/applyEdit`，从不应用编辑或执行服务器提供的命令**。服务器不支持所请求操作或缺少瞬态 open/close 同步时返回 `LSP_UNSUPPORTED_OPERATION`；非 UTF-16 位置编码返回 `LSP_UNSUPPORTED_ENCODING`。
- **权限提醒**：语言服务器与 omdsh 拥有相同的文件系统和进程权限，不额外提供进程沙箱。宿主会通过已挂载的文件系统读取源文件，在启动进程前拒绝缺失、非目录/非普通文件、非 UTF-8、超大（默认 4 MiB）或规范化后位于工作区之外的查询目标；但返回位置可能指向工作区外，而外部路径永远不能成为查询源。只配置你信任的本地二进制。此能力不提供网络或进程隔离。
- **重启与清理边界**：切换会话工作目录只影响后续查询，不会改变已启动服务器的根目录。取消查询或卸载服务/配置时，omdsh 会在受限超时内尝试正常发送 LSP `shutdown`/`exit`，超时后升级为终止进程并等待整个进程树退出；服务器忽略取消超过宽限时间时只会终止该实例。**omdsh 被强杀时，语言服务器会继续运行直到自行退出**——只有服务正常清理或成功关闭时才会完成受管清理。

### 错误码表

| 错误码 | 含义与处理方式 |
|---|---|
| `LSP_UNAVAILABLE` | 没有提供方处理该文件的最终扩展名；在 `extensionToLanguage` 中补上映射并重启 omdsh。 |
| `LSP_WORKSPACE_REQUIRED` | 工具未在带工作区的 Agent 会话中调用；请在具备工作目录的会话中使用。 |
| `LSP_INVALID_PROVIDER`、`LSP_CONFLICT` | 提供方注册无效或冲突（例如两个服务器声明同一扩展名）；修正 `lsp.json` 后重启。 |
| `LSP_DISPOSED` | 查询进行中提供方/实例已被释放；等服务恢复后重试。 |
| `LSP_UNSUPPORTED_OPERATION` | 服务器缺少所请求的操作，或缺少本宿主必需的瞬态 open/close 文本同步；换用兼容的服务器或操作。 |
| `LSP_UNSUPPORTED_ENCODING` | 服务器协商的位置编码不是 UTF-16；使用支持 UTF-16 的服务器。 |
| `LSP_MALFORMED_RESPONSE` | 服务器返回了无效的位置/悬浮载荷；检查服务器兼容性与日志。 |
| `LSP_SERVER_ERROR` | 服务器返回 JSON-RPC 错误响应；查看服务器自身诊断。 |
| `LSP_SPAWN_FAILED`、`LSP_SERVER_EXITED` | 进程无法启动或退出/输入输出流失败；确认可执行文件并手动运行验证。 |
| `LSP_PROTOCOL_ERROR`、`LSP_MESSAGE_TOO_LARGE` | 服务器破坏了 LSP 帧格式或超过消息字节上限；检查服务器，仅在信任服务器时调高上限。 |
| `LSP_FILE_OUTSIDE_WORKSPACE` | 查询源位于规范化工作区之外；只查询工作区内的文件。 |
| `FsError`（如 `FS_TOO_LARGE`） | 源文件/工作区解析失败（缺失、非普通文件、非 UTF-8 或超大）；修正目标或调整上限。 |

### 常见排查

- **启动即报错**：omdsh 加载 `lsp.json` 时会校验配置并解析所有已启用服务器的可执行文件，配置格式错误或命令不可用会直接明确报错，而不是静默忽略该服务器；用 `which <command>` 检查 `PATH`，或暂时把该服务器设为 `"enabled": false`。
- **模型收到 `LSP_UNAVAILABLE`**：说明目标文件扩展名没有在 `extensionToLanguage` 中映射对应服务器（例如 `.mts` / `.jsx` 漏配了），补上扩展名映射后重启即可。
- **配置修改不生效**：`lsp.json` 在启动时读取，修改后请重启 omdsh。
