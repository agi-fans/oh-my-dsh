---
description: 面向开发者：使用 /agent creator 或从零编写包含斜杠命令、live Config 设置与测试的 omdsh 插件包，安全安装、回滚并发布。
---

# 开发者进阶：编写与发布插件

当你需要的能力超出 `SKILL.md` 和 MCP 的范围——例如新增交互式斜杠命令、注册模型工具，或接入自定义运行时服务——就需要编写一个 omdsh 插件包：本质是一个带 `dsh.bundle.patch` 声明的 npm 包，基于 DeepSeek Harness 的 Cordis 插件架构。

开始前请确认 `PATH` 上已安装 `pnpm`。

## 捷径：直接用内置的 `/agent creator` 辅助编写

omdsh 内置了专门用于编写和调试插件的 **Creator** 预设，自带内置作者技能（`dsh-doc` 与 `dsh-upgrade-plugin`）、只读运行时检查（`cordis_inspect`）和配置档案管理（`plugin_manager`）：

1. 在新目录启动 `omdsh` 后运行 **`/agent creator`**（或在 `/plugins` 里选择 **`让 Agent 创建插件`**）。该操作不会修改全局默认预设。
2. 直接描述你想做的插件功能，Creator 会参考当前运行时的真实接口帮你生成插件包、补丁文件和测试。`plugin_manager` 操作需要完整宿主权限或明确审批，依赖脚本审批另行处理；配置档案改动会影响使用该配置档案的所有会话。

如果你想完全手工掌握每个文件的职责，按下面步骤从零写一个 `greet-plugin`（也可以参考仓库里的最小示例 [`examples/hello`](https://github.com/agi-fans/oh-my-dsh/tree/main/examples/hello)）。

## 第一步：查清当前运行时版本与兼容规则

当前 omdsh 发行版对应的插件版本为 **Cordis `~4.3.0`**（运行时 `4.3.0`）、**DSH `0.4.0-rc.2`** 与 **Schemastery `3.21.0`**。不要照抄旧教程里的占位范围，应确认本机 omdsh 实际搭载的版本。

已安装的 `@agi-fans/oh-my-dsh` 包导出了自己的 manifest（`@agi-fans/oh-my-dsh/package.json`）。在 Node 能解析该包的目录（或其安装路径）中读取准确版本：

```sh
node -e "const m = require(require.resolve('@agi-fans/oh-my-dsh/package.json')); console.log(m.dependencies['@deepseek-ai/cordis'], m.dependencies['@deepseek-ai/dsh-commands'], m.dependencies['@deepseek-ai/schemastery'])"
```

`omdsh --version` 显示的是 omdsh 包版本而不是 DSH 运行时版本，`omdsh --dump-config` 打印的是组合后的插件树而非依赖版本。Creator 的 `cordis_inspect` 也可以查询 `{ platform: 'host', provider: 'Runtime', method: 'getVersion' }` 获取正在运行的 DSH 版本。

启动、插件管理器与 omdsh CLI 都会执行以下兼容规则：

- 所有 `@deepseek-ai/*` 运行时包都放在 `peerDependencies`，绝不放进 `dependencies`；omdsh CLI 会拒绝在 `dependencies` 中嵌套第二份核心包。如果导入 TUI 服务，还要把 `@agi-fans/dsh-tui` 作为 peer 声明为与随包一致的版本。
- `engines.dsh` 是可选的 SemVer 范围。存在时单独决定 DSH 兼容性并忽略 DSH peer；不存在时每个 `@deepseek-ai/dsh` 与 `@deepseek-ai/dsh-*` peer 范围都必须匹配唯一的运行 DSH 版本。预发布版本参与范围匹配；`engines.dsh` 为空、无效或使用 `workspace:` 会拒绝所有版本，非字符串值是格式错误。两种声明都不存在时不施加约束。
- 已发布插件绝不使用 `workspace:` 依赖。拒绝会报告 `incompatible-version` 及包、运行版本与未满足的 `requirements`；精确版本豁免保存在配置档案的 `compatibility.json`，必须通过 Creator 的 `plugin_manager` 明确接受风险（普通安装不会授予）。

## 第二步：创建插件目录与 3 个核心文件

在任意独立目录创建插件（**不要**放进 omdsh 仓库的 workspace，也不要使用 `workspace:` 依赖）：

```sh
mkdir greet-plugin
cd greet-plugin
```

一个最小插件包包含 3 个文件：`package.json`、`cordis.patch.yml`、`index.js`。

### 1. `package.json`：声明插件包入口、补丁与兼容范围

```json
{
  "name": "greet-plugin",
  "version": "0.1.0",
  "description": "A minimal omdsh command and settings example",
  "type": "module",
  "exports": {
    ".": "./index.js",
    "./package.json": "./package.json"
  },
  "files": ["index.js", "cordis.patch.yml", "README.md"],
  "license": "MIT",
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
    "@deepseek-ai/dsh-commands": "0.4.0-rc.2",
    "@deepseek-ai/schemastery": "3.21.0"
  }
}
```

三条规则保证安装与运行时解析安全：

- 所有 `@deepseek-ai/*` 包放在 `peerDependencies`，绝不放进 `dependencies`，并且只声明代码实际导入的 peer。
- `dsh.bundle.patch` 必须指向补丁文件（可以是单个文件或有序文件列表）。漏写时插件只会被当作普通依赖库安装，不会挂载插件层；之后更新补上该字段会自动激活。
- `engines.dsh` 要与支持的 DSH 发行版一致；`files` 要包含所有运行时文件、补丁以及你声明的可选 README/locale/图标资源。

### 2. `cordis.patch.yml`：告诉运行时要挂载哪一行

```yaml
- insert:
    - id: greet
      name: greet-plugin
      config:
        greeting: Hello
        punctuation: '!'
```

- `name` 必须是 npm 包名，Node 据此解析模块；
- `id` 在整棵插件树里必须唯一。后续补丁针对同一个 `id` 写入 `config` 会整块替换原配置而不是深度合并；指向未知 `id` 的补丁在启动时警告并跳过；
- `config` 会在激活时用插件导出的 `Config` schema 校验。

### 3. `index.js`：注册斜杠命令并暴露 live 设置

下面的例子同时示范 **注册斜杠命令** 和 **提供两个 live 配置项**：

```js
import z from '@deepseek-ai/schemastery'

export const name = 'greet-plugin'
export const inject = ['commands']

export const Config = z.object({
  greeting: z.string().default('Hello').description('Word placed before the name.').volatile(),
  punctuation: z.string().default('!').description('Punctuation appended to the greeting.').volatile(),
})

export function apply(ctx, config) {
  ctx.effect(function* () {
    yield ctx.commands.register({
      name: 'greet',
      description: 'Print a greeting from this plugin',
      input: { hint: '[name]' },
      handler(invocation) {
        const who = invocation.rawInput.trim() || 'omdsh'
        return {
          kind: 'success',
          text: `${config.greeting.get()}, ${who}${config.punctuation.get()}`,
        }
      },
    })
  }, 'greet-plugin')
}
```

编写插件时牢记这些边界：

- **命令名**：全小写、不带前导 `/`。`invocation.rawInput` 是命令名后的原样文本（包含分隔空白），按需 trim。注册会返回 disposer，在 `ctx.effect` 中 yield 可在卸载时注销命令。handler 抛出异常或被取消会结算为错误并记录 `command/done`。
- **插件设置**：导出 Cordis `Config` schema，把需要热编辑的字段声明为 `.volatile()`，并在操作开始时用 `.get()` 读取。omdsh 会把这些字段投影为 `/plugins → 配置插件` 中的生成表单（`greet` 行的命名空间为 `greet`），并通过 Config Editor 把编辑持久化到配置档案补丁或优先级更高的 home 补丁。不存在 `ctx.settings.register`；不要手写用户的 `cordis.patch.yml`，也不要自行侵入 `/settings` 界面。普通非 volatile 字段保留在 YAML 中，编辑时会重启插件。
- **向用户提问**：需要选择框、输入框或文档阅读器时，注入 `'tui'` 并调用 `ctx.tui.prompt(...)`，传递 `invocation.signal`（工具中传 `exec.signal`）；**不要**直接接管 TTY 或调用 `process.stdin`。
- **密钥与错误**：敏感值通过 `ctx.credentials` 保存，并在配置中只保留引用；凭据是仅所有者可读的明文 YAML，并未加密。遵守取消信号，在 `finally`/`ctx.effect` 中清理，预期失败返回 `{ kind: 'error', text }` 或抛出。

## 第三步：本地安装、测试与迭代调试

回到 `greet-plugin` 的上一级目录执行安装与检查：

```sh
omdsh plugin add ./greet-plugin
omdsh --dump-config
```

按以下两步验收：

1. 在 `omdsh --dump-config` 输出中确认 `greet-plugin` 出现在 `@agi-fans/oh-my-dsh` 之后，且包含 `id: greet`。
2. 重启 `omdsh`，分别运行 `/greet`、`/greet Ada` 和 `/help`：
- 交互模式下，`/help` 的搜索列表里能直接搜到 `/greet`；
- 非交互纯文本模式下，插件注册的命令会归在 **`扩展`（`Extensions`）** 分类下；
- 打开 `/plugins` → `配置插件`，找到 `Greet` 高级插件条目中的 `greeting` 与 `punctuation` 字段，修改一项确认能持久化且插件保持挂载。

### 安装事务做了什么

- **命令行（`omdsh plugin add`）：** 在共享配置档案 manifest 写锁下（默认最多等待 120 秒）向 `$OMDSH_HOME/profiles/omdsh/` 执行 pnpm，按调用目录解析本地 `./path`，检查 DSH 要求与嵌套核心依赖，回滚不兼容安装/升级（失败的 `add` 会移除新增包；升级会恢复 `package.json` 与 `pnpm-lock.yaml` 后重新安装），对缺少 `dsh.bundle` 的包发出警告，并核对 `dsh.profile.bundles`。命令行包操作后需要重启 `omdsh`。
- **`/plugins → 安装插件包`：** 先检查 spec，确认时提示宿主代码会以你的用户权限运行并影响配置档案内所有会话，然后显示进度与日志路径。安装阶段按 `Esc` 或 `Ctrl+C` 会取消并恢复 manifest 与锁文件；进入 applying 后不能取消。失败、取消或无效的包运行会恢复 `package.json` 与 `pnpm-lock.yaml`。若 pnpm 阻止依赖脚本，`/plugins` 会显示 `pendingBuilds` 与 **依赖脚本** → **允许这些脚本并重试？**；审批由插件管理器写入 `$OMDSH_HOME/profiles/omdsh/pnpm-workspace.yaml` 的 `allowBuilds`，按包键持久化，并把 Git 托管的包固定到该 commit。启用 HMR 时成功操作会报告 `application: applied`，否则报告带 `restartReason`（`no-hmr`、`package-moved`、`host-module`、`unmanaged-plugin` 或 `module-comparison`）的 `restart-required`。完整安装日志位于 `$OMDSH_HOME/profiles/omdsh/.plugin-manager/logs`；在结果上按 `Alt+D` 查看详情。

### 添加可运行测试

创建 `test/greet.test.js`：

```js
import assert from 'node:assert/strict'
import test from 'node:test'
import { Context } from '@deepseek-ai/cordis'
import CommandRuntime from '@deepseek-ai/dsh-commands'
import * as plugin from '../index.js'

test('registers /greet and reads live config', async () => {
  const ctx = new Context()
  await ctx.plugin(CommandRuntime)
  const fiber = await ctx.plugin(plugin, { greeting: 'Hi' })
  const agent = { id: 'test', session: { id: 'test' } }
  assert.equal(ctx.commands.find(agent, 'greet')?.description, 'Print a greeting from this plugin')
  const command = ctx.commands.find(agent, 'greet')
  assert.deepEqual(
    command.handler({ rawInput: ' Ada ', signal: new AbortController().signal, agent }),
    { kind: 'success', text: 'Hi, Ada!' },
  )
  await fiber.dispose()
  assert.equal(ctx.commands.find(agent, 'greet'), undefined)
  await ctx.fiber.dispose()
})
```

安装匹配的仅测试依赖，并用 Node 内置测试运行器执行：

```sh
pnpm add -D @deepseek-ai/cordis@~4.3.0 @deepseek-ai/dsh-commands@0.4.0-rc.2 @deepseek-ai/schemastery@3.21.0
node --test test/greet.test.js
```

`devDependencies` 只用于本地测试，omdsh 不会加载它们。自定义工具还应断言 `output.schema` 与 presenter，并可借助 `@deepseek-ai/dsh-tool-testkit` 提供的定义/执行夹具。

### 修改代码如何生效

- 通过本地路径（`./greet-plugin`）安装时，配置档案会链接到该目录：修改 `index.js` 或 `cordis.patch.yml` 后**重启 `omdsh`** 加载改动（HMR 启用时，切换插件包或配置档案重新组合也能重载变更文件）。volatile `Config` 字段通过生成表单实时生效。
- 调试完毕想卸载时，运行 `omdsh plugin remove greet-plugin`（使用包名而不是路径）。

## 第四步：分发与发布

- **npm 仓库**：发布后用户可通过 `/plugins` 或 `omdsh plugin add greet-plugin` 安装；
- **本地压缩包（Tarball）**：运行 `pnpm pack` 生成 `.tgz`，用户执行 `omdsh plugin add ./greet-plugin-0.1.0.tgz`，或在 `/plugins → 安装插件包` 中填写其绝对路径；
- **Git 仓库**：用户执行 `omdsh plugin add github:<owner>/greet-plugin`。如果仓库在 `prepare` 阶段需要编译，用户需在 `/plugins` 中批准报告的依赖脚本，或把准确的 `allowBuilds` 键加入 `$OMDSH_HOME/profiles/omdsh/pnpm-workspace.yaml` 后重试。

发布前检查清单：

- `package.json` 的名称、版本、`files`、真实存在的 `exports` 目标、`dsh.bundle.patch`，以及与所支持 omdsh 发行版一致的 `engines.dsh` 或 DSH peer 均已就绪；没有 `workspace:` 依赖，也没有把 `@deepseek-ai/*` 运行时包放进 `dependencies`。
- 运行文件、补丁、README 以及声明的 locale/图标/详情资源都出现在 `npm pack --dry-run` 输出中；可选显示元数据位于 `locale/*.json` 与 `./icon`，并导出 `./package.json` 以支持回退。
- 测试通过；通过 `/plugins` 或 CLI 安装打包后的压缩包会报告 `application: applied`（或已说明的重启原因），`/greet` 与 `/help` 正常工作，设置表单能渲染并持久化，`/plugins → 插件条目` 没有诊断。
- 插件只导入已发布包的公开导出，不假定公网 HTTP/Web 宿主（唯一 HTTP 监听器是 DeepSeek 账号登录使用的仅回环 OAuth 回调宿主），不触碰 TTY，密钥通过凭据服务保存，并通过 `ctx.effect`/`signal` 处理取消与清理。

## 下一步

- 查阅自定义工具与 presenter、命令、提问、Config 设置与凭据的代码示例：[插件开发内部机制](../plugin-internals.md)。
- 查阅插件兼容性契约与宿主边界：[插件与内置集成](../plugins.md) 和 [架构概览](../architecture.md)。
- 查阅安装与诊断细节：[安装插件与内置集成](install-plugin.md)。
