---
description: 面向插件开发者：已发布的扩展接口、当前工具输出与 presenter 示例、命令注册、Config 投影设置、凭据、Persona 与终端所有权边界。
---

# 插件开发内部机制

omdsh 插件通过已发布的 DeepSeek Harness（DSH）服务与公开 TUI 服务扩展运行中的 Cordis 插件树。安装与兼容性规则见[插件与内置集成](plugins.md)，从零起步的教程见[编写与发布插件](tutorials/write-a-plugin.md)。

## 一、可用扩展接口一览

| 你想扩展什么 | 注入的服务 / 接口 | 在终端中的表现 |
|---|---|---|
| 斜杠命令 | `commands`（`@deepseek-ai/dsh-commands`） | 小写名称自动进入 `/` 补全、`/help` 与扩展分组；handler 返回 `success` 或 `error` 文本，不创建模型消息。 |
| 模型工具 | `tools`（`@deepseek-ai/dsh-tools`），使用 `defineTool`、必填的 `output` schema/render 与可选的 `presentCall`/`presentResult` | 按带 `card` 标签的 `ToolCallView`/`ToolResultView` 渲染卡片、留白与换行，缺失时通用回退；PTC 会自动暴露为带类型的 SDK 绑定。 |
| 模型与登录授权 | `llm`、`authorization` | 自动进入 `/model` 选择器与 `/login` 引导流程。 |
| 设置与凭据 | 插件 `Config`（Schemastery，live `.volatile()` 字段）、`credentials` | volatile Config 字段投影到 `/plugins → 配置插件` 的生成表单；密钥值保存在凭据存储中，不写入 Config。 |
| 向用户提问或通知 | `tui`（`prompt`、`notice`、`commandOutput`、`copyText`，可选 `interactive`/`prefs`） | 本地终端负责焦点、取消、键盘鼠标交互及返回输入框；提问支持卡片、树、计划审核、文档/进度阅读、密钥输入与倒计时等待。 |
| 会话生命周期 | `agent` / `session` 服务与持久事件 | 在插件自身 Cordis 作用域内监听或扩展行为；持久事件必须遵守已发布会话 schema。 |
| Persona 与技能 | Agent 预设行、`@deepseek-ai/dsh-persona`、Skill 注册表 | 在已记录回合锁定会话前用 `/agent` 选择预设，或直接用 `/<skill-name>` 调用技能；模型通过 `skill` 工具加载技能。 |

在插件的 `inject` 中声明依赖服务，并在 `apply(ctx)` 中通过 `ctx.effect(...)`（或 `ctx.on(...)`）注册资源，确保卸载时自动清理。已发布的 TUI 入口见 [TUI manifest](https://github.com/agi-fans/oh-my-dsh/blob/main/packages/tui/omdsh-tui/package.json)。

## 二、常见扩展代码模式

### 注册斜杠命令

`ctx.commands.register()` 返回 disposer；用 `ctx.effect` 包住它即可把注册绑定到插件 fiber。命令名使用小写且不带前导 `/`，`invocation.rawInput` 是命令名后的原样文本：

```js
export const name = 'greet-plugin'
export const inject = ['commands']

export function apply(ctx) {
  ctx.effect(function* () {
    yield ctx.commands.register({
      name: 'greet',
      description: 'Print a greeting from this plugin',
      input: { hint: '[name]' },
      handler(invocation) {
        const who = invocation.rawInput.trim() || 'omdsh'
        return { kind: 'success', text: `Hello, ${who}.` }
      },
    })
  }, 'greet-plugin')
}
```

handler 收到 `{ commandId, agent, rawInput, attachments, signal }`，返回 `{ kind: 'success', text?, sourceEventSeq? }` 或 `{ kind: 'error', text }`。抛出异常或被取消的 handler 会结算为错误并记录 `command/done`；外部异步工作必须尊重 `invocation.signal`。只有权威领域事件已经记录输入时才设置 `recordInput: false`。声明 `input.attachments: true` 可接收输入框中的图片/文件，并从 `invocation.attachments` 读取。

### 注册带规范输出与卡片 presenter 的工具

使用 `@deepseek-ai/dsh-tools` 的 `defineTool`。工具必须声明带 JSON schema 与纯 `render` 函数的规范 `output`；`execute` 只返回通过校验的规范值。可选的 `presentCall` 与 `presentResult` 返回带 `card` 标签的 `ToolCallView`/`ToolResultView`，不要自己拼边框或 ANSI 颜色：

```js
import { defineTool, ToolArgsError } from '@deepseek-ai/dsh-tools'

export const name = 'metrics-tool'
export const inject = ['tools']

export function apply(ctx) {
  ctx.effect(function* () {
    yield ctx.tools.register(defineTool({
      name: 'query_metrics',
      description: 'Read the p95 latency for a service over a short window.',
      parameters: {
        service: { type: 'string', required: true, description: 'Service name.' },
      },
      output: {
        schema: {
          type: 'object',
          additionalProperties: false,
          properties: {
            service: { type: 'string', required: true },
            p95: { type: 'number', required: true },
          },
        },
        render: (_args, value) => [{ type: 'text', text: `${value.service}: p95 ${value.p95} ms` }],
        presentationMeta: (_args, value) => ({ p95: value.p95 }),
      },
      async execute(args, exec) {
        if (args.service.trim() === '') throw new ToolArgsError(['service must not be empty'])
        exec.signal.throwIfAborted()
        return { service: args.service.trim(), p95: 42 }
      },
      presentCall: (args) => ({ card: 'generic', title: `Metrics · ${args.service}`, kind: 'read' }),
      presentResult: (args, result) => ({
        card: 'generic',
        title: `Metrics · ${args.service}`,
        content: result.isError
          ? result.content
          : [{ type: 'text', text: `p95 ${typeof result.meta?.p95 === 'number' ? result.meta.p95 : 'unknown'} ms` }],
      }),
    }))
  }, 'metrics-tool')
}
```

卡片规则：

- `presentCall(args)` 返回 `ToolCallView`：`{ card: 'generic', title, kind?, rawInput?, content?, locations? }`、`{ card: 'terminal', title, description?, cwd? }` 或 `{ card: 'diff', title, diffs, locations? }`。
- `presentResult(args, result)` 接收 `{ content, isError, meta? }` 并返回 `ToolResultView`：`generic`、`terminal`、`diff`、`read`、`search` 或 `web`。`output.presentationMeta(args, value)` 会把可重放卡片数据投影到 `result.meta`；写文件工具通常返回 `diff` 结果，避免完成后的视图回退为原始文本。省略任一 presenter 会回退到通用卡片，且 `defineTool` 会软校验参数，使历史参数异常时回退而不是抛错。
- presenter 必须是参数与结果的纯函数：不进行 I/O、不读取会话、不依赖时钟或随机数，因为它们会在实时流式展示与会话重放中运行。面向模型的说明属于 `output.render`；纯 UI 格式化属于卡片 presenter 与元数据。
- `execute` 必须返回规范 JSON；不要返回内容块，也不要让 PTC 调用者解析文本。PTC 模式下每个可见工具都会自动生成为带准确参数与返回类型的 `tools.name(args)` 绑定；失败调用以 `ToolCallError` 拒绝。

### 通过 `ctx.tui.prompt` 安全地向用户提问

不要直接读写 `process.stdin`、原始终端字节或接管 TTY。始终通过 `ctx.tui.prompt` 发起交互，并传递取消信号，让终端能恢复焦点与输入框：

```js
const choice = await ctx.tui.prompt({
  title: 'Deploy target',
  question: 'Choose an environment',
  options: [
    { label: 'Staging', value: 'staging' },
    { label: 'Production', value: 'prod' },
  ],
  allowCustom: false,
  signal: invocation.signal,
})
if (choice === null) return { kind: 'error', text: 'Deployment cancelled.' }
return { kind: 'success', text: `Selected ${choice}.` }
```

工具内使用 `exec.signal`，命令内使用 `invocation.signal`。`prompt()` 返回选中值、自定义输入，或关闭/取消时的 `null`。它支持 `presentation: 'card' | 'tree' | 'plan-review' | 'document' | 'progress'`、`options`、`detail`、`multiSelect`、`secret`、`initialValue`、`allowCustom`、`filterable` 与 `signal`。非交互输出可用 `ctx.tui.notice(text, options)`、`ctx.tui.commandOutput(command, text)` 或 `ctx.tui.copyText(text, label)`。

### 通过 `Config` 声明 live 设置（不是 `ctx.settings.register`）

插件表单字段来自导出的 Cordis `Config` schema。不存在 `ctx.settings.register` API：`ctx.settings` 是把活跃配置档案条目的 volatile 字段投影成表单并执行 revision 校验写入的服务。把希望热编辑的字段声明为 `.volatile()`，并在每次操作开始时用 `.get()` 读取：

```js
import z from '@deepseek-ai/schemastery'

export const name = 'metrics-tool'
export const inject = ['tools']

export const Config = z.object({
  endpoint: z.string().default('http://127.0.0.1:9090/metrics').description('Metrics endpoint URL.').volatile(),
  timeoutMs: z.number().min(100).default(5000).description('Request timeout in milliseconds.').volatile(),
})

export function apply(ctx, config) {
  ctx.on('loader/volatile-update', () => {
    ctx.logger.info('Metrics endpoint: %s', config.endpoint.get())
  })
  // Read config.endpoint.get() and config.timeoutMs.get() when starting an operation.
}
```

Cordis 会在激活时用 `Config` 校验该行的 `config`。表单以插件的配置档案条目 id 标识（例如 `greet` 行的命名空间为 `greet`），显示继承/覆盖状态，并通过 Config Editor 把编辑持久化到当前配置档案的 `cordis.patch.yml`；若 `$OMDSH_HOME/cordis.patch.yml` 覆盖了该条目，则写入 home 补丁。编辑 `.volatile()` 字段会就地更新且插件保持挂载；编辑普通（非 volatile）字段会重启插件并重建其状态。未导出 `Config` 或没有任何 volatile 字段时不会生成表单，普通字段需在 YAML 中编辑。不要手写改写用户的配置档案补丁；插件若需要在 `apply` 之后保存自己的配置，应使用 `ctx.fiber.entry` 与 `ctx.get('configEditor').edit(entry, current => ...)`，并在编辑器缺失或被拒绝时如实报告，而不是声称已保存。

### 通过 `credentials` 保存密钥

密钥必须通过 `ctx.credentials` 保存，绝不能放进 `Config` 值或手写密钥文件。密钥引用使用环境变量形态的名称；插件记录使用 `<scope>/<id>` 寻址：

```js
import { credentialKey, credentialRef } from '@deepseek-ai/dsh-credentials'

const ref = credentialRef('METRICS_API_TOKEN')
await ctx.credentials.set(ref, 'token-value')
const info = await ctx.credentials.describe(ref) // configured/writable/source, never the value

const key = credentialKey('metrics-tool', 'service-a')
await ctx.credentials.modifyRecord(key, () => ({
  kind: 'grant',
  payload: { access: 'token-value' },
}))
```

`set`、`unset`、`resolve`、`describe` 管理引用；`readRecord`、`describeRecord`、`listRecords`、`modifyRecord`、`deleteRecord` 管理记录。配置只保存引用（例如 `apiKeyEnv: DEEPSEEK_API_KEY`），每次操作按需解析当前值，因此轮换密钥无需重启。

**安全模型：** 本地 provider 把凭据保存在 `$OMDSH_HOME/.credentials.yaml`（或其配置路径）中，是仅所有者可读的**明文 YAML** 文档——带版本号的 `refs` 与记录 `records`，并未加密。POSIX 上若其他用户可读则拒绝加载（应 `chmod 600`）；Windows 不检查权限位。工具进程以你的操作系统用户运行，知道路径就能读取该文件；产品不会把路径交给代理，也不会把值加载进环境变量，但文件权限无法把密钥与同一用户下的代理隔离。已保存的文件值优先于启动环境、项目 `.env` 与 home `.env`；空值不能保存。

### 在 `complete: true` 的完整 Persona 中接入回复语言

omdsh 通过 system-prompt section 注入用户的**回复语言（Response language）**设置。自定义 persona 声明 `complete: true` 时会抑制普通 section，因此要在 `prefix` 中保留 `{{omdsh_agent_behavior}}` 占位符，使用户的回复语言偏好继续生效：

```yaml
- id: persona
  name: '@deepseek-ai/dsh-persona'
  config:
    complete: true
    prefix: |
      You are a focused review assistant.
      {{omdsh_agent_behavior}}
```

`@deepseek-ai/dsh-persona` 接受 `prefix`（必填字符串）、`suffix`（默认空）、`complete`（默认 false）与 `includeRuntimeContext`（默认 true；设为 false 可抑制运行时上下文 section）。不存在 `template` 字段。更多细节见 [Agent 行为设计](https://github.com/agi-fans/oh-my-dsh/blob/main/docs/design/agent-behavior.md)。

## 三、生命周期、取消与错误处理

- **通过 effect 注册：** 通过 `ctx.effect(function* () { yield disposer }, 'label')`、`ctx.effect(() => cleanup)` 或 `ctx.on(...)` 注册工具、命令、事件监听、定时器与服务。释放会等待清理完成；不要留下在释放后继续写状态的工作。
- **工具：** `defineTool` 会在 `execute` 前校验模型参数。预期失败抛出 `HarnessError` 子类（如 `ToolArgsError`），以保留结构化错误码；成功的领域结果返回规范值。异步工作尊重 `exec.signal`，让取消原因或依赖的 `AbortError` 继续传播，并在 `finally` 中清理。非法输出或渲染失败会变成工具错误，不会弄崩模型循环。
- **命令：** 尊重 `invocation.signal`；预期失败返回 `{ kind: 'error', text }` 或抛出，后者会结算并记录 `command/done` 错误。忽略信号的 handler 可能继续产生外部副作用，因此要在每个 await 前后检查取消状态。
- **提问：** 始终传递 `signal`，把 `null` 当作取消处理，不要持有终端或驱动原始输入。
- **通知与错误：** 需要让用户看到的命令失败用 `ctx.tui.notice` 报告；不要用会破坏终端视口的方式直接写 stdout/stderr。

## 四、清单、导出与 `engines.dsh`

插件包声明运行时入口、发布文件、补丁层、DSH 兼容性与 peer：

```json
{
  "name": "metrics-tool",
  "version": "1.0.0",
  "type": "module",
  "exports": {
    ".": "./index.js",
    "./package.json": "./package.json"
  },
  "files": ["index.js", "cordis.patch.yml", "README.md"],
  "dsh": {
    "bundle": {
      "patch": "./cordis.patch.yml"
    }
  },
  "engines": {
    "dsh": "^0.4.0-rc.2"
  },
  "peerDependencies": {
    "@deepseek-ai/cordis": "~4.3.0",
    "@deepseek-ai/dsh-tools": "0.4.0-rc.2",
    "@deepseek-ai/schemastery": "3.21.0"
  }
}
```

- `exports` 必须指向真实存在的文件；只声明代码实际导入的 peer 包（使用上面的凭据服务时加入 `@deepseek-ai/dsh-credentials`）。使用 TUI 服务时，在 `peerDependencies` 中加入与随包版本匹配的 `"@agi-fans/dsh-tui"`。绝不使用 `workspace:` 依赖，也不要把 `@deepseek-ai/*` 运行时包放进 `dependencies`（omdsh CLI 会拒绝嵌套核心包副本）。
- `engines.dsh` 是可选的 SemVer 范围。存在时单独决定 DSH 兼容性并忽略 DSH peer；不存在时每个 `@deepseek-ai/dsh` 与 `@deepseek-ai/dsh-*` peer 范围都必须接受运行版本。预发布版本参与匹配；为空、无效或使用 `workspace:` 的范围会拒绝所有版本，非字符串值是格式错误。两种声明都不存在时不施加约束。
- `dsh.bundle.patch` 可以指向一个补丁文件或有序文件列表。缺少该字段时，包只会作为普通依赖安装，不挂载插件层。
- 可选显示元数据放在导出的 locale JSON（`./locale/en.json` 中的 `meta.title` 与 `meta.description` 及其他语言）和图标（`./icon` 或 manifest `icon`，不超过 256 KiB）中；同时导出 `./package.json` 以支持 manifest 回退。把这些文件加入 `files`。可选的本地化 `meta.detail` Markdown 文档会替代插件包详情页中的 README 回退。

## 五、测试、安装与 TUI 边界

用真实 Cordis `Context` 与已发布服务测试插件：挂载 `@deepseek-ai/dsh-commands` 或工具注册表，用 `ctx.plugin(plugin, config)` 加载插件，断言发现结果与 handler，然后释放 fiber 并断言清理完成。工具可使用 `@deepseek-ai/dsh-tool-testkit` 提供的定义与执行夹具。可运行的命令插件测试见[编写与发布插件](tutorials/write-a-plugin.md)。可通过 `/agent creator`、`/plugins → 安装插件包` 或 `omdsh plugin add` 安装；检查 `application`、`restartReason`、`pendingBuilds` 与完整日志路径，并运行 `omdsh doctor` 做只读兼容性与配置检查。

终端所有权与宿主边界：

- **单一终端所有者：** 本地 TUI Provider 独占 raw mode、按键解码、光标、视口与鼠标事件。审批、提问和计划审核优先于普通浏览，结束后恢复原界面。
- **可用 TUI 能力：** `ctx.tui.prompt`（card/tree/plan-review/document/progress、选项、自定义输入、密钥、多选、限时审批倒计时等待、取消）、`notice`、`commandOutput`、`copyText`、`interactive` 与 `prefs()`；服务上还有 `openContext`、`insertText`、`stageFileAttachment`、`reviewFiles`、`shellCommand`、`asideQuestion` 等可选能力。`setTools`、`setCommands` 与 `featureStates` 等是产品自有控制，不是第三方自定义注册表。
- **尚未开放的 UI 注册表：** 自定义组件工厂、主题包注册与自定义状态栏 segment 尚无公开 API；只有在出现真实且拥有独立所有权的第二个贡献者时才开放对应边界。omdsh 插件没有可注册的自定义 TUI 页面或浏览器 slot。
- **不假定公网 Web 或 HTTP 宿主：** 宿主不提供 Web UI、浏览器应用或通用 HTTP API。唯一 HTTP 监听器是 DeepSeek 账号浏览器登录尝试期间的仅回环 OAuth 回调宿主（`@deepseek-ai/dsh-host-webserver`，绑定 `127.0.0.1` 与操作系统分配端口），只注册 `/oauth/callback`。不要假定公网 HTTP 端点、Typert remote 或浏览器页面存在。
- **持久事件与安全：** 写入会话日志的事件必须符合已发布 schema（未知事件仅在显式标为 ignorable 时才可被读取器跳过）；权限决定必须经过 Harness 审批服务，不可绕过沙箱或审批通道。
- **运行时重载边界：** 通过 CLI 安装插件包后需要重启 `omdsh`。运行中 `/plugins` 操作会报告 `applied`、`overridden`、`cancelled` 或带 `restartReason` 的 `restart-required`，且已有会话保留其已挂载的 Agent 预设修订版本。

## 相关

- [插件与内置集成](plugins.md) —— 安装与兼容性契约
- [开发者进阶：编写与发布插件](tutorials/write-a-plugin.md) —— 完整开发与发布教程
- [架构概览](architecture.md) —— 软件包边界与数据流
