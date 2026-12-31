---
description: 全面掌握 Skills（SKILL.md 发现根目录、优先级、frontmatter 字段与热刷新）和 MCP 服务器（/mcp 免重启管理、凭据、OAuth、全部 8 种状态、连接器、资源与静态 mcp.json）。
---

# Skills 与 MCP

通过 **Skills** 把团队规范沉淀成可复用指令，通过 **MCP（Model Context Protocol）** 把外部工具与数据源接入模型——两者都不需要写插件代码。如果你是第一次配，可以先跟着[用 Skills 与 MCP 扩展能力](tutorials/skills-and-mcp.md)动手跑通一遍。

## 一、Skills（`SKILL.md`）

### 发现位置

omdsh 会在每个扫描根目录下一层发现目录包 `<技能名>/SKILL.md` 或扁平文件 `<技能名>.md`。项目根目录是最近的含 `.git` 的祖先目录，没有则使用当前目录。同名技能按排名数字小者优先：

| 排名 | 作用域 | 目录路径 | 用途 |
|---|---|---|---|
| 100 | **项目级（DSH）** | `<项目根>/.dsh/skills/` | 随 Git 仓库共享给团队成员 |
| 200 | **项目级（agents）** | `<项目根>/.agents/skills/` | 共享的 agent 格式技能 |
| 300 | **自定义** | 配置的 `customSkillDirs`（默认无） | 额外的本地技能根目录 |
| 400 | **个人级（DSH）** | `$OMDSH_HOME/skills/`（未设置时回退 `$DSH_HOME/skills/`、`~/.dsh/skills/`；跳过其中的 `.system` 子目录） | 跨所有项目复用的个人工作流 |
| 500 | **个人级（agents）** | `$DSH_AGENTS_HOME/skills/`（默认 `~/.agents/skills/`） | 共享的个人 agent 格式技能 |
| 600 | **内置捆绑** | 配置的 `bundledSkillDir` 或 `$DSH_BUNDLED_SKILL_DIR` | 随安装包或插件附带的技能 |

不会递归发现更深层的 `**/SKILL.md`。frontmatter 无效、名称非法或调用布尔值非法的技能会被跳过并给出警告。

### `SKILL.md` 格式与 Frontmatter 字段

```markdown
---
name: release-check
description: 发版前检查 CHANGELOG、版本号同步和构建验证清单
whenToUse: 打标签或发布版本之前
metadata:
  owner: release-team
disable-model-invocation: false
user-invocable: true
---

执行发版检查时，依次核对以下项目并输出逐项结果：

1. 检查根 manifest 与各子包版本号是否一致。
2. 核对 CHANGELOG.md 的 Unreleased 小节是否已完整记录用户可见变更。
3. 运行完整 typecheck、test 与 build，汇报任何失败项。
```

| Frontmatter 字段 | 必填 | 作用 |
|---|---|---|
| `name` | 是 | 短横线命名标识；允许用户调用时对应斜杠命令 `/<name>`。 |
| `description` | 是 | 非空说明，显示在 `/` 补全列表并供模型目录判断是否加载该技能。 |
| `whenToUse` | 否 | 可选的额外路由提示，保存在技能摘要中；当前面向模型的目录按名称和截断后的 `description` 路由，不会渲染该字段。 |
| `metadata` | 否 | 可选的 YAML 映射，会保留在技能摘要和加载结果中供提供方/工具使用；没有内置路由作用。 |
| `disable-model-invocation` | 否 | 设为 `true` 会把技能从面向模型的目录和 `skill` 加载器中移除，模型不能自动加载；省略或 `false` 允许模型调用。 |
| `user-invocable` | 否 | 设为 `false` 会让技能从用户斜杠补全和 `/<name>` 调用中隐藏；省略或 `true` 允许用户调用。 |

两个调用字段接受 YAML 布尔值以及大小写不敏感的 `true`/`false`、`yes`/`no`、`on`/`off`、`1`/`0`。两者都省略时两个入口都允许；同时设置 `disable-model-invocation: true` 和 `user-invocable: false` 会从两个入口都隐藏技能。值非法时整个技能会被丢弃并给出警告，而不会静默放开入口。

### 调用方式、优先级与热刷新

- 在提问中输入 `/<name>` 可调用允许用户调用的技能（支持附带图片和文件）。与内置斜杠命令重名时内置命令优先；仍可在普通提问中直接提及（例如“请按 `release-check` 技能检查”），或在技能允许模型调用时通过模型的 `skill` 工具加载。
- 除非设置 `disable-model-invocation: true`，模型可以在相关时通过 `skill` 工具自动加载匹配的技能；目录只向模型公开允许模型调用的条目。
- **优先级**：同一层内排名数字小者胜出（项目 DSH > 项目 agents > 自定义 > 个人 DSH > 个人 agents > 内置捆绑）；更近的 preset/作用域层会覆盖全局同名条目。
- **Watcher 热刷新（无需重启）**：已存在的根目录以深度 1 被监听。新增、重命名或删除技能，新增扁平的 `.md`，或修改直接 `SKILL.md`/frontmatter，都会使目录失效并在下一次模型步骤生效；`references/`、`scripts/`、`assets/` 等资源子树的修改不会被监听。第一方 `write`/`edit` 工具会立即让被监听的根目录失效，每次加载技能也都会重新读取当前文件正文。

---

## 二、MCP 服务器

omdsh 同时支持**实时托管管理（`/mcp`）**和**静态配置文件（`mcp.json`）**两种方式，按需选择：

| 维度 | `/mcp` 实时管理（推荐） | 静态 `mcp.json` 文件 |
|---|---|---|
| **是否需要重启** | **免重启**，添加、启停、重启、移除立即生效 | 修改文件后需重启 omdsh |
| **安全密钥** | 托管条目在运行时展开 `${credential:NAME}` 引用，并在诊断中脱敏解析出的值；OAuth 授权保存在凭据库中 | 启动时按环境变量展开 `${NAME}` / `${NAME:-fallback}`，或使用环境变量；避免提交明文 Token。静态条目未启用凭据模板与 OAuth |
| **交互操作** | 支持不中断连接的 **`探测`（Probe）**、**`重启`**、随时 **`禁用`**，以及 OAuth 浏览器授权操作 | 仅查看注册状态与诊断 |
| **适用场景** | 个人高频工具、远程 HTTP 服务、含私有 Token 或 OAuth 的服务 | 需要随 Git 仓库共享且不含密钥的标准配置 |

### 1. 在 `/mcp` 中实时管理服务器

运行 `/mcp`（或 `/settings` → **`功能` → `外部集成` → `MCP 服务器`**）：

- **添加服务器（`添加服务器…`）**：
- 服务器名称必须匹配 `[A-Za-z0-9_-]{1,32}` 且不能重复；工具按 `mcp__<名称>__<工具>` 注册。
- `stdio`：本地命令行服务器（填写可执行命令、以空格分隔或 JSON 数组形式的参数，以及可选环境变量）；
- `streamable-http`：远程 HTTP 服务器（填写 URL 和可选请求头）。
- **用 `${credential:NAME}` 安全引用密钥**：托管条目会在运行时展开 `command`、`args`、`env` 值、`cwd`、`url` 和 `headers` 值中的模板，配置文件中只保留引用。`/mcp` 向导保存的是引用而不是密钥本身；需要在凭据库中保存对应名称的值（`$OMDSH_HOME/.credentials.yaml` 的 `refs:`，仅当前用户可读的明文 YAML；模型服务商密钥也可通过 `/login` 保存）。已保存值优先于启动环境和 `.env` 回退层，且凭据文件支持热重载。缺少引用的值会让服务器停在 `waiting-credentials`。
- **日常操作**：在列表选中任意托管服务器后可执行 **`探测`**（不重启即可检测连通性与最新工具）、**`重启`**（重置重试预算）、**`启用/禁用`**、**`移除`** 或恢复继承定义。高级字段（例如 `oauth`、`startupTimeoutMs`、`toolLoading: on-demand` 或自定义 `reconnect` 策略）可通过配置档案设置或补丁定义托管服务器。

### 2. OAuth 授权

OAuth 适用于配置了 `oauth` 对象和稳定 `oauth.credentialKey`（例如 `mcp-client/<id>`）的托管 Streamable HTTP 条目；不能与 `Authorization` 请求头同时使用。授权服务器和 MCP 请求要求 HTTPS（回环地址除外）并拒绝重定向（`url` 必须是最终端点）；浏览器必须能访问运行 omdsh 的机器上的本地回调（通过 SSH 使用时请转发端口）。在 `/mcp` 中选中服务器后：处于 `waiting-authorization` 时使用 **`在浏览器中授权`**，需要新授权时使用 **`在浏览器中重新授权`**，可用 **`取消授权`** 撤回进行中的尝试，或 **`退出登录`** 删除本地授权而不在远端撤销 Token。授权成功会替换运行中的连接；修改解析后的 `url`、client id 或 scope 会使已保存授权失效（binding 不匹配）并需要重新授权。探测可能刷新并保存已过期的授权。`waiting-authorization` 的原因包括缺少授权、过期、binding 不匹配、Token 被拒绝或 scope 不足。

### 3. 静态 `mcp.json` 配置（团队共享）

放在 `<项目根>/.dsh/mcp.json`（项目级）或 `$OMDSH_HOME/mcp.json`（个人级，同名项目级覆盖个人级）。该适配器支持 stdio（`command`、`args`、`env`、`cwd`）和 Streamable HTTP（`url`、`headers`），以及 `enabled: false`、`toolCallTimeoutMs`、`failOnStartupError` 和 `reconnect`；启动时从启动环境展开 `${NAME}` / `${NAME:-fallback}`，不启用凭据模板或 OAuth。修改后需要重启 omdsh。

```json
{
  "mcpServers": {
    "memory": {
      "command": "npx",
      "args": ["-y", "@modelcontextprotocol/server-memory"]
    },
    "docs": {
      "url": "https://mcp.example.com/mcp",
      "headers": { "Authorization": "Bearer ${DOCS_MCP_TOKEN}" }
    }
  }
}
```

### 4. 八种实时连接状态与处理方式

| 状态（英文 / 中文） | 含义与处理方式 |
|---|---|
| `connected` / 已连接 | 正常就绪，同时显示已发现的工具数 |
| `connecting` / 连接中 | 正在建立初始化连接（可能显示尝试次数） |
| `waiting-credentials` / 等待凭据 | 缺少引用的 `${credential:...}` 密钥；补录后凭据热更新会重试，必要时点 **`重启`** |
| `waiting-authorization` / 等待授权 | OAuth 授权缺失、过期、被拒绝、scope 不足或与配置不匹配；在 `/mcp` 中使用 **`在浏览器中授权`** 或 **`在浏览器中重新授权`**，或取消进行中的尝试 |
| `reconnecting` / 重连中 | 连接中断后按退避策略尝试恢复（默认最多 10 次，500 ms–30 s）；**`重启`** 会重置重试预算 |
| `disabled` / 已禁用 | 已手动停用，其工具不进入模型上下文 |
| `closed` / 已关闭 | 连接已关闭，需要时点 **`重启`** 恢复（如有清理错误会一并显示） |
| `failed` / 失败 | 启动、连接或清理失败；查看诊断后点 **`探测`** 或 **`重启`**。清理失败会保留该条目并阻止替换/探测，直到重启 omdsh |

### 5. 模型看到 MCP 工具、资源、连接器与最近调用

- 已连接服务器暴露的工具统一以 `mcp__<服务器名>__<工具名>` 出现在 `/tools` 和 `/mcp` → **`可用工具`** 中。只要调用方作用域配置了 MCP 服务器，共享的 `mcp-resources` 服务就会提供三个工具：`list_mcp_resources`、`list_mcp_resource_templates` 和 `read_mcp_resource`；每次调用都必须显式指定服务器名称。文本资源内容进入对话历史；二进制载荷仅供 `PTC` `run_code` 等程序化调用方处理，对模型呈现为描述。资源订阅与 MCP prompt 模板不受支持；服务器指令作为字面文本加入系统提示。
- **连接器（Connectors）** 在 `/plugins` → `连接器` 中单独安装：官方连接器包按需安装，可能下载原生 CLI，并可能要求你批准构建/安装脚本。其凭据可能保存在工作区之外的厂商 CLI 或操作系统钥匙串中，并与你的终端共享；沙箱内刷新 Token 时可能需要审批。暴露 OAuth MCP 服务器的连接器会在 `/plugins` 中显示账号状态和操作按钮（连接/重新授权/取消/退出登录/重试）。
- 在 `/mcp` → **`本次会话的最近调用`** 中可以回看最近 10 次 MCP 调用的结果与报错详情。调用列表不显示耗时；记录的结果只是历史事实，不能证明当前连接健康（报错可能来自外部工具逻辑本身，而非连接故障）。

### 6. 凭据存储与安全边界

`${credential:NAME}` 引用、模型服务商密钥和 OAuth 授权都从托管凭据库 `$OMDSH_HOME/.credentials.yaml`（未设置时回退 `$DSH_HOME`、`~/.dsh`）解析。它是版本化的**明文 YAML** 文件——`refs:` 保存命名密钥，`records:` 保存按插件划分的授权——并未加密。POSIX 下必须仅当前用户可读（`0600`）；其他用户可读的文件会被拒绝加载并提示实际修复路径。同一操作系统用户下的进程（包括助手的工具进程）都能读取它，因此文件权限并不是针对助手的隔离边界。不要把明文密钥粘贴进 `mcp.json` 或配置补丁，应放在凭据库或环境回退层中。

## 相关

- [用 Skills 与 MCP 扩展能力（教程）](tutorials/skills-and-mcp.md) —— 选型对比与一步步实战
- [状态与诊断](observability.md) —— 检查工具 schema 对上下文容量的占用
- [语言服务器（LSP）](language-servers.md) —— 配置只读代码跳转工具
- [权限与安全](permissions.md) —— 权限模式、审批与凭据安全
