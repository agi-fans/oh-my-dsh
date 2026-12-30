---
description: 看懂 Skills、MCP、LSP 与插件包该怎么选，写一个免重启刷新的项目 Skill，并在 /mcp 中免重启接入 MCP 服务器、OAuth、凭据与全部八种状态。
---

# 用 Skills 与 MCP 扩展能力

写代码时经常会遇到两类重复需求：一是希望助手始终记住团队的固定流程（比如代码评审清单、发版检查步骤），二是希望助手能直接查数据库、看文档系统或调用外部 API。

在动手配置之前，先用下面这张表选对最轻、最合适的方式——**大多数场景其实不需要写插件**。

## 一、怎么选：Skills vs MCP vs LSP vs 插件包

| 扩展方式 | 一句话定位 | 上手成本 | 最适合什么场景 |
|---|---|---|---|
| **Skill（`SKILL.md`）** | 给模型和/或用户看的“可复用作业指导书” | **最低**（写一个 Markdown 文件） | 代码评审清单、提交规范、团队内部排查手册、固定输出模板。 |
| **MCP 服务器** | 给模型接入**外部工具和数据源**的标准接口 | **低**（在 `/mcp` 里填命令或 URL） | 查文档库、读数据库、查 Issue/工单系统、调用内部 HTTP 工具。 |
| **语言服务器（LSP）** | 提供**精准代码导航**：跳转定义、查引用、查实现、查看 hover | **低**（装好语言服务器并写一份 `lsp.json`） | 大型 TypeScript / Go / Rust / Python 仓库，想减少全文 grep 误判。内置 `lsp` 工具不提供诊断（diagnostics）。 |
| **插件包（Plugin）** | 给 omdsh 增加新斜杠命令、新内置工具或新模型服务商 | **中等**（安装现成插件，或写 npm 包） | 需要自定义 `/命令`、接入新模型协议、或集成复杂本地能力。 |

这篇教程带你实际跑通前两项：**写一个项目 Skill**，再**在 `/mcp` 里免重启接入一个 MCP 服务器**。安装插件见下一篇[安装插件与内置集成](install-plugin.md)，配置 LSP 见[语言服务器（LSP）](../language-servers.md)。

## 二、动手写一个项目 Skill

Skill 可以是放在扫描根目录下一层的目录包 `<名称>/SKILL.md`，也可以是扁平的 `<名称>.md` 文件。项目根目录是最近的包含 `.git` 的祖先目录（没有时使用当前目录）；同名 Skill 按优先级数字较小者胜出：

| 优先级 | 范围 | 路径 |
|---|---|---|
| 100 | 项目（DSH） | `<projectRoot>/.dsh/skills/` |
| 200 | 项目（agents） | `<projectRoot>/.agents/skills/` |
| 300 | 自定义 | 配置的 `customSkillDirs`（默认无） |
| 400 | 用户（DSH） | `$OMDSH_HOME/skills/`（回退 `$DSH_HOME/skills/`、`~/.dsh/skills/`） |
| 500 | 用户（agents） | `$DSH_AGENTS_HOME/skills/`（默认 `~/.agents/skills/`） |
| 600 | 内置 | 配置的 `bundledSkillDir` 或 `$DSH_BUNDLED_SKILL_DIR` |

只发现根目录下一层的 `<根>/<名称>/SKILL.md` 与 `<根>/<名称>.md`；嵌套的 `**/SKILL.md` 不会被发现。格式错误或调用开关非法的 Skill 会被跳过并给出警告。

### 1. 创建你的第一个 Skill

在项目根目录创建 `.dsh/skills/code-review/SKILL.md`：

```markdown
---
name: code-review
description: 按团队标准检查变更的正确性、边界条件与回归测试覆盖
whenToUse: 在审查变更或准备拉取请求时使用
metadata:
  owner: platform-team
disable-model-invocation: false
user-invocable: true
---

检查当前改动时按以下顺序输出结论：

1. 先列出高风险逻辑问题、并发/边界漏洞与错误处理缺失，并标注具体文件和行号。
2. 检查是否有与之匹配的单元测试或回归测试；若缺失，给出具体的测试用例建议。
3. 最后给出 3 行以内的整体评价，不重复粘贴未修改的代码。
```

| 字段 | 必填 | 作用 |
|---|---|---|
| `name` | 是 | kebab-case 标识符；在允许用户调用时暴露为 `/<name>`。 |
| `description` | 是 | 非空描述，显示在 `/` 补全中，并供模型目录判断何时加载该 Skill。 |
| `whenToUse` | 否 | 可选的额外路由提示，保存在 Skill 摘要里；当前模型目录只按名称和截断后的描述路由，不渲染该字段。 |
| `metadata` | 否 | 可选的 YAML 映射，原样保留在 Skill 摘要与加载结果中供插件/工具使用；没有内置路由作用。 |
| `disable-model-invocation` | 否 | 设为 `true` 会把 Skill 从面向模型的目录和 `skill` 加载器中移除，模型无法自动加载。省略或 `false` 允许模型调用。 |
| `user-invocable` | 否 | 设为 `false` 会把 Skill 从人类斜杠补全和 `/<name>` 调用中隐藏。省略或 `true` 允许用户调用。 |

两个调用开关接受 YAML 布尔值以及大小写不敏感的 `true`/`false`、`yes`/`no`、`on`/`off`、`1`/`0`。两者都省略时两个入口都允许；同时设置 `disable-model-invocation: true` 与 `user-invocable: false` 会把它从两边都隐藏。非法值会丢弃整个 Skill 并给出警告。

### 2. 怎么触发它

保存后**不需要重启 omdsh**：

- **手动调用**：在输入框输入 `/` 可以看到 `/code-review` 补全，发送 `/code-review 检查 src/auth 的最近改动` 即可按清单执行。允许用户调用的 Skill 支持图片和文件附件。名称冲突时内置斜杠命令优先；仍可在普通文本里写“使用 `code-review` skill”。
- **模型自动触发**：除非 `disable-model-invocation: true`，当你的请求匹配描述时，模型可以通过 `skill` 工具自动加载对应 Skill。
- **热刷新**：已存在的根目录按深度 1 监听。新增、重命名、删除 Skill，新增扁平 `.md`，或编辑直接的 `SKILL.md` / frontmatter，都会使目录失效，下一个模型步骤即可看到变化——无需重启。每次加载都会重新读取当前文件正文；`references/`、`scripts/`、`assets/` 等资源子目录内的修改不会被监听。第一方 `write` 与 `edit` 工具会立即让被监听的根目录失效。

## 三、免重启接入 MCP 服务器（推荐用 `/mcp`）

MCP（Model Context Protocol）让助手能够调用外部服务提供的工具和资源。omdsh 内置实时 MCP 管理器，**直接在 `/mcp` 里就能添加、测试、重启、授权、停用或移除服务器，不需要手改文件，也不用重启 omdsh**。

### 1. 交互式添加服务器

在 omdsh 中运行 `/mcp`，选择 **`添加服务器…`（`Add server…`）**，按提示填写：

1. **名称**：1–32 个 `[A-Za-z0-9_-]` 字符，且在已配置服务器中唯一；工具注册为 `mcp__<服务器>__<工具>`。
2. **连接方式**：
- **`stdio`（本地命令行程序）**：填可执行命令与参数，例如 `npx -y @modelcontextprotocol/server-memory`，以及可选的 `KEY=VALUE` 环境变量；
- **`streamable-http`（远程 HTTP 服务）**：填服务端 URL，例如 `https://mcp.example.com/mcp`，以及可选的 `Header=Value` 请求头。
3. **密钥与凭据引用**：
- 不要把真实密钥明文写死在配置里！在 `command`、`args`、`env` 值、`cwd`、`url` 或 `headers` 中使用 **`${credential:SECRET_NAME}`**（例如 `Authorization: Bearer ${credential:DOCS_MCP_TOKEN}`）。向导只在配置里保存引用名。
- 真实值保存在托管凭据库 **`$OMDSH_HOME/.credentials.yaml`**（回退 `$DSH_HOME`、`~/.dsh`）的 `refs:` 下。它是**仅当前用户可读的明文 YAML**，**不是加密存储**：POSIX 上创建权限为 `0600`（目录 `0700`），同组或其他用户可读时 omdsh 会拒绝加载并用 `chmod 600` 修复；以你的系统用户身份运行的进程（包括助手工具进程）都能读取。服务商 API Key 可通过 `/login` 或 `设置 → 模型` 保存；其他引用也可以直接编辑 `refs:`（凭据库会自动热加载）。已保存的值优先于启动环境、项目 `.env` 和 `$OMDSH_HOME/.env` 回退；引用缺失时服务器停在 `waiting-credentials`。

### 2. OAuth 服务器与连接器（Connectors）

- **OAuth 授权**：通过配置档案/设置补丁为受管的 Streamable HTTP 条目配置 `oauth` 对象和稳定的 `oauth.credentialKey`（例如 `mcp-client/<id>`）后，可使用浏览器 OAuth；不能与 `Authorization` 请求头同时使用。授权请求和 MCP 请求除回环地址外都要求 HTTPS，并拒绝重定向（因此 `url` 必须是最终端点）；浏览器必须能访问运行 omdsh 机器上的本地回调（SSH 场景请转发端口）。在 `/mcp` 里选中服务器：处于 `waiting-authorization` 时用 **`在浏览器中授权`**，重新授权用 **`在浏览器中重新授权`**，中止进行中的尝试用 **`取消授权`**，用 **`退出登录`** 删除本地授权（不会远程吊销）。更改解析后的 `url`、client id 或 scope 会使已保存授权失效并要求重新授权；探测可能会刷新并保存过期授权。
- **连接器（Connectors）**：官方连接器扩展包在 `/plugins` → `Connectors` 中按需安装；它们可能下载原生 CLI，并请求你批准构建/安装脚本。其凭据可能保存在工作区之外的厂商 CLI 或系统钥匙串中，并与你的终端共享；暴露 OAuth MCP 服务器的连接器会在 `/plugins` 中显示账户状态以及连接/重新授权/取消/退出/重试等操作。

### 3. 探测并查看全部八种实时状态

添加完成后，就在 `/mcp` 界面里选中刚加好的服务器：

| 状态 | 含义与下一步 |
|---|---|
| `connected` | 连接正常可用，显示暴露的工具数量。 |
| `connecting` | 正在建立初次连接（可能显示尝试次数）。 |
| `waiting-credentials` | 引用的 `${credential:...}` 密钥缺失；补录后凭据库热重载会重试，必要时点 `重启`。 |
| `waiting-authorization` | OAuth 授权缺失、过期、被拒绝、scope 不足或与当前配置不再匹配；使用 `在浏览器中授权` / `在浏览器中重新授权`。 |
| `reconnecting` | 连接断开后按退避策略重连（默认最多 10 次，500 ms–30 s）；`重启` 会重置重试预算。 |
| `disabled` | 已手动关闭，工具不会进入模型上下文。 |
| `closed` | 连接已关闭；需要时点 `重启`（会显示清理错误）。 |
| `failed` | 启动、连接或清理失败；查看诊断后点 `探测` 或 `重启`。清理失败会保留该行并阻止在重启 omdsh 前替换或探测。 |

- **`探测`（`Probe`）**：在不拆除当前活动连接的前提下测试连通性与工具发现，并报告各阶段与耗时；
- **`重启` / `启用` / `禁用` / `移除`**：重启会替换实例并重置重连预算；禁用服务器的工具不会进入模型上下文；移除当前档案的覆盖项时会恢复继承配置；
- **自动重连**：连接断开后客户端按指数退避自动重连（默认 500 ms–30 s，最多 10 次）并刷新工具列表；重试预算耗尽后会撤下该服务器的工具，直到重启或重新加载；
- **环境变量清理（env scrub）**：`stdio` 子进程从清理过的环境启动——名称匹配 `KEY`、`PASSWORD`、`SECRET`、`TOKEN`（不区分大小写）的环境变量以及环境中的 `DSH_*` 会被丢弃——然后在其上合并你显式配置的 `env`，显式覆盖会保留；
- **工具与最近调用**：已连接工具会出现在 `/tools` 和 `/mcp` 的 `可用工具` 中。打开 **`本次会话的最近调用`** 可以查看最近 10 次调用的结果与错误详情——列表**不显示耗时**；记录结果是历史信息，错误可能来自远端工具本身而不是连接故障。

### 4. 什么时候改用团队共享的 `.dsh/mcp.json`？

| 方式 | 适用场景 | 是否需重启 |
|---|---|---|
| **`/mcp` 实时管理（推荐）** | 个人日常开发、快速试接新服务、含私有凭据或 OAuth 的远程 MCP | **免重启，立即生效** |
| **项目 `.dsh/mcp.json`** | 需要提交进 Git 仓库、让团队所有成员拉代码后自动拥有同一套标准 MCP 服务 | 改动文件后需重启 omdsh |

静态配置放在 `<projectRoot>/.dsh/mcp.json`（项目）或 `$OMDSH_HOME/mcp.json`（用户；同名时项目覆盖用户）。支持 `stdio`（`command`、`args`、`env`、`cwd`）与 Streamable HTTP（`url`、`headers`），以及 `enabled: false`、`toolCallTimeoutMs`、`failOnStartupError`、`reconnect`；启动时从启动环境展开 `${NAME}` / `${NAME:-fallback}`，不启用凭据模板或 OAuth。改动文件后需要重启 omdsh。

```json
{
  "mcpServers": {
    "memory": {
      "command": "npx",
      "args": ["-y", "@modelcontextprotocol/server-memory"]
    }
  }
}
```

## 常见踩坑提示

- **工具太多反而拖慢模型**：每个已连接的 MCP 服务器都会把工具定义放进上下文（可在 `/context` 的 `Tool schemas` 一项看到占用）。不常用的服务器在 `/mcp` 里点 `禁用` 即可，用时再开。
- **`stdio` 服务连不上**：先在输入框用 `!which npx` 或 `!命令 --help` 确认可执行文件在 `PATH` 里且能正常启动。
- **凭据安全**：凭据文件是明文且同用户进程可读，请把本地文件系统访问视为密钥访问；不要把真实密钥粘贴进共享的 `mcp.json` 或配置档案补丁。详见[权限与安全](../permissions.md)。

## 下一步

- 想一键安装现成插件或配置 Git Worktree 集成：继续读[安装插件与内置集成](install-plugin.md)。
- 查阅完整的 `SKILL.md` 字段、发现优先级、MCP 全部八种状态、OAuth 细节与高级选项：[Skills 与 MCP 参考](../skills-and-mcp.md)；LSP 配置见[语言服务器（LSP）](../language-servers.md)。
