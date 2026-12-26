# 架构术语表（Architecture Glossary）

`oh-my-dsh` 本质上是一个建立在 DeepSeek Harness 之上的 **Event-Sourced Inline-Viewport Terminal Frontend（基于事件溯源的内联视口终端前端）**。从仓库实现与[设计哲学](philosophy.md)来看，这一架构同时交汇在三个相邻的工程问题上，三者的区分信号如下：

- **Event-Sourced Projection Shell（事件溯源投影壳）**：判别信号在于“任何状态如果只存在于 TUI 内存中、在 `/resume` 或 `/fork` 回放后丢失，立刻构成架构缺陷”（见[设计哲学](philosophy.md)与 [`event-views.ts`](../../packages/tui/omdsh-tui/src/views/event-views.ts)）。
- **Inline-Viewport Terminal Renderer（保留原生回滚的内联视口渲染器）**：判别信号在于“仓库中状态机密度最高、生命周期最复杂的核心模块，是追踪终端原生 scrollback、resize 回流与原子帧写入的 [`main-screen-renderer.ts`](../../packages/tui/omdsh-tui/src/chrome/main-screen-renderer.ts)”。
- **Microkernel Plugin Host（微内核插件宿主）**：判别信号在于“模块边界围绕哪些能力不可委托给插件、哪些能力必须通过 Cordis `inject` 与 `ctx.effect` 隔离挂载并自动回收”。

下文以**事件溯源投影壳（含内联视口渲染约束）**为主线，汇总设计、审校和扩展 `oh-my-dsh` 时直接对应的工程词汇。

## 一、核心工程术语（按架构影响力排序）

### 1. Event Sourcing & Materialized Projection（事件溯源与物化投影，含提交前本地持久边界）

- **含义**：以不可变事件日志为唯一事实来源，界面状态与统计指标均由日志纯函数折叠出的只读物化投影衍生，可随时丢弃重建；跨入 Harness 提交入口之前，尚未提交的草稿与待发队列则由 TUI 本地持久化（Local-First Draft / Outbox Durability），直到确认落入会话日志后再清理。
- **代码对应**：[设计哲学](philosophy.md)中的“跨过入口后 `SessionEvent` 是唯一事实来源”与“TUI 拥有提交前的意图，以及它的持久化”、[`event-views.ts`](../../packages/tui/omdsh-tui/src/views/event-views.ts) 的 `applyEvent` / `replayEvents`、Harness `sessionProjections`，以及 [`composer-drafts.ts`](../../packages/tui/omdsh-tui/src/session/composer-drafts.ts)（`ComposerDraftStore`）与 [`pending-inputs.ts`](../../packages/tui/omdsh-tui/src/session/pending-inputs.ts)（`PendingInputs`）。
- **参考资料**：Martin Fowler [*Event Sourcing*](https://martinfowler.com/eaaDev/EventSourcing.html)、[*CQRS*](https://martinfowler.com/bliki/CQRS.html)。
- **设计约束**：禁止在 TUI 维护与日志平行的已提交事实镜像状态；新能力若需跨 `/resume` 或 `/fork` 存活，应写入 Harness `SessionEvent` 并由纯函数投影衍生显示状态；未跨入口前的本地恢复记录必须标明未提交状态，并在 `sessions.flush` 确认落盘后才可清除。

### 2. Inline Viewport（内联视口 / 主屏保留回滚模式）

- **含义**：不长期独占 alternate screen，而是将交互视口锚定在终端主屏底部，让已完成行自然滚入终端原生 scrollback 并成为不可改写的历史快照。
- **代码对应**：[`main-screen-renderer.ts`](../../packages/tui/omdsh-tui/src/chrome/main-screen-renderer.ts) 中的 `#physical` 冻结边界与 `/clear`、`/new`、`/resume` 显式文档替换边界，以及[设计哲学](philosophy.md)中的“原生历史是契约”。
- **参考资料**：Ratatui [`Viewport::Inline`](https://docs.rs/ratatui/latest/ratatui/enum.Viewport.html)。
- **设计约束**：常规刷新只能更新 live viewport；禁止通过清屏或重放改写已经进入原生 scrollback 的冻结行，只有内容无法在内联视口展示的全屏阅读/树状视图才借用 alternate screen。

### 3. Fencing Token / Monotonic Generation（单调代次围栏）

- **含义**：为每次异步请求、预览加载或视图切换分配严格递增的代数序号，结果返回时若代次落后于当前活跃请求则直接丢弃，杜绝晚到结果覆盖新状态。
- **代码对应**：[设计哲学](philosophy.md)中的“单一投影原则：异步结果必须带代次”、[`session-controller.ts`](../../packages/tui/omdsh-tui/src/session/session-controller.ts) 中的 `#argumentEpoch`、`#inspectEpoch`、`#skillsEpoch`、`#selectionEpoch`、`#activationEpoch`，以及 [`provider-local.ts`](../../packages/tui/omdsh-tui/src/runtime/provider-local.ts) 中的 `#autocompleteRequestId`、`#agentBehaviorEpoch`、`#prefsVersion`、`#catalogVersion`。
- **参考资料**：Martin Kleppmann [*How to do distributed locking*](https://martin.kleppmann.com/2016/02/08/how-to-do-distributed-locking.html)。
- **设计约束**：任何会被后续结果覆盖的异步显示状态（防抖补全、远端探针、子代理切换、配置列表同步、文档异步加载）必须在完成和失败分支校验代次后再写入界面状态。

### 4. Terminal Capability Probing & Reversible Mode Stack（终端能力探测与可逆模式栈）

- **含义**：启动时将键盘协议、调色板/明暗主题以及私有模式支持度合并为单次探测并在末尾附带 DA1 哨兵序列（`\x1b[c`）定界，不依赖超时盲等；所有开启的终端模式按插入顺序登记在可逆栈中，在外部编辑器接管、`Ctrl+Z` 挂起或进程退出时严格逆序归还。
- **代码对应**：[设计哲学](philosophy.md)中的“结构原则：终端所有权”、[`terminal-session.ts`](../../packages/tui/omdsh-tui/src/runtime/terminal-session.ts) 中的 `CAPABILITY_QUERY`（含 Kitty 协议、颜色/主题查询与 DECRQM `?2031$p`、`?2027$p`）及 DA1 哨兵定界、[`terminal-modes.ts`](../../packages/tui/omdsh-tui/src/runtime/terminal-modes.ts) 中的 `TerminalModes`（`enable` / `adopt` / `handOff` / `takeBack` / `release`），以及 [`terminal-probe.ts`](../../packages/tui/omdsh-tui/src/runtime/terminal-probe.ts) 中的 `negotiateKeyboard`。
- **参考资料**：Mitchell Hashimoto [*Grapheme Clusters and Terminal Emulators*](https://mitchellh.com/writing/grapheme-clusters-in-terminals)。
- **设计约束**：任何修改终端输入/显示模式的能力只能通过 `TerminalSession` / `TerminalModes` 登记并在 `handOff` 和 `release` 中对称归还；若 DECRQM 回报宿主或外层复用器已开启对应模式（`state === 1` 或 `3`），只记录能力而不强行接管或退出时关闭；alternate screen 与主屏各自的 Kitty 协议栈分离推入、退出时同步退栈。

### 5. Immediate-Mode Diffing + Retained Layout Cache（即时帧差分 + 保留态布局缓存）

- **含义**：逻辑视图每帧从当前状态重新计算目标画面，但输出后端通过前后帧逐行差分仅写变化行，并对已完成区块或行清洗结果保留只读缓存以维持帧预算。
- **代码对应**：[`main-screen-renderer.ts`](../../packages/tui/omdsh-tui/src/chrome/main-screen-renderer.ts) 中的 `#paintDiff`、`SanitizedLines` 与冻结行跳过逻辑，[`markdown.ts`](../../packages/tui/omdsh-tui/src/chrome/markdown.ts) 中的 `blockLayouts` / `tokenLayouts`，以及 [`transcript-render.ts`](../../packages/tui/omdsh-tui/src/views/transcript-render.ts) 的 `transcriptBodyCache`、尾前缀续绘检查点与吸顶标签缓存。
- **参考资料**：Ratatui [*Immediate Mode Rendering*](https://ratatui.rs/concepts/rendering/)、[`Buffer::diff`](https://docs.rs/ratatui/latest/ratatui/buffer/struct.Buffer.html)。
- **设计约束**：保持视图渲染函数的纯函数与即时模式语义，性能优化落在只读布局缓存、懒清洗与视口内差分上，不为省计算而在视图层引入可变 UI 状态。

### 6. Synchronized Output / DEC Mode 2026（同步输出 / 原子帧边界）

- **含义**：使用 `CSI ?2026h` 与 `CSI ?2026l` 通知终端模拟器在帧结束标记到达前暂存输出，再一次性刷上屏幕，消除清行、光标移动和滚动跨度造成的撕裂与闪烁。
- **代码对应**：[`main-screen-renderer.ts`](../../packages/tui/omdsh-tui/src/chrome/main-screen-renderer.ts) 中的 `SYNC_OUTPUT_BEGIN` / `SYNC_OUTPUT_END` 与 `#wrap`。
- **参考资料**：Christian Parpart [*Synchronized Output VT Extension*](https://gist.github.com/christianparpart/d8a62cc1ab659194337d73e399004036)。
- **设计约束**：单帧内的缓冲区切换（如退出 alt-screen）、补滚、差分绘制与光标恢复必须包装在同一个 DEC 2026 同步写块内输出。

### 7. Extended Grapheme Cluster（扩展字素簇，UAX #29）

- **含义**：终端按用户感知的字素簇（而非 UTF-16 码元长度或单个 Unicode 码点）占据 1 或 2 个显示列；组合音标、肤色修饰符与 ZWJ 序列在测量和裁剪时必须保持原子性，并与支持 DEC Mode 2027 的终端通过 `TerminalSession` 协商一致。
- **代码对应**：[`width.ts`](../../packages/tui/omdsh-tui/src/chrome/width.ts) 中的 `graphemeWidth`、`isStandaloneGraphemeUnit`、`sliceCells`、`truncateToWidth`、`hyperlinkAt`，以及 [`terminal-session.ts`](../../packages/tui/omdsh-tui/src/runtime/terminal-session.ts) 中的 DEC Mode 2027 协商。
- **参考资料**：Unicode [*UAX #29*](https://unicode.org/reports/tr29/)、Mitchell Hashimoto [*Grapheme Clusters and Terminal Emulators*](https://mitchellh.com/writing/grapheme-clusters-in-terminals)。
- **设计约束**：所有列对齐、截断、包裹与横向切片均以扩展字素簇为原子单位；快速路径只允许对确认不参与组合的独立码元集合启用，不得切裂组合音标、ZWJ 序列或 UTF-16 代理对。

### 8. Incremental Parsing & Memoized Query（增量解析与记忆化查询）

- **含义**：当流式文本只追加尾部时，保留全量结构划分以保证块边界严格等价于完整文档，仅对未变动的稳定块复用记忆化的内联解析树，避免 O(N^2) 重扫。
- **代码对应**：[`markdown.ts`](../../packages/tui/omdsh-tui/src/chrome/markdown.ts) 中的 `lexReusingInline`、全量 `blockTokens` 划分以及限在空行前的 `mathBlock.start`。
- **参考资料**：[*Salsa*](https://salsa-rs.github.io/salsa/)、[*Tree-sitter*](https://tree-sitter.github.io/tree-sitter/)。
- **设计约束**：禁止依赖脆性的尾部源码截断来猜块边界；任何缓存式流式渲染路径都必须配合随机前缀拆分等价测试（streaming 与 full 渲染逐字节一致）。

### 9. Smart-Constructor Intent Protocol / Make Illegal States Unrepresentable（窄构造器意图协议）

- **含义**：将膨胀的可选布尔与字段集合在调用入口收窄为互斥的意图构造器（Smart Constructor），把非法字段组合拦截在入口；目前底层 `TuiPrompt` 尚未改造成编译期可辨识联合（Discriminated Union），正通过窄构造器逐批收敛调用面。
- **代码对应**：[`prompt-intents.ts`](../../packages/tui/omdsh-tui/src/prompt-intents.ts) 为字段众多的 `TuiPrompt` 提供了 `askPrompt`、`choosePrompt`、`confirmPrompt`、`readPrompt` 四种窄构造器；非测试调用点中已有一批使用这些意图构造器，另有相当数量的调用仍直接构造裸 `TuiPrompt` 对象（涵盖多字段复合交互与尚未迁移的既有列表/确认弹窗），底层 `TuiService.prompt` 作为逃生口保留。
- **参考资料**：Alexis King [*Parse, don’t validate*](https://lexi-lambda.github.io/blog/2019/11/05/parse-don-t-validate/)。
- **设计约束**：新增交互入口优先使用 `prompt-intents.ts` 的既有窄构造器或拆为多步交互，旧文件修改时顺手将纯列表与二选一弹窗迁移过来；避免继续往共享 `TuiPrompt` 追加仅服务单一调用方的互斥开关。

### 10. Context-Scoped Keybinding Dispatch（上下文作用域键位分发）

- **含义**：物理按键先映射为稳定的动作 ID 目录，再由单一焦点仲裁者根据当前激活的 UI 作用域决定分发与拦截优先级，避免按键判断散落各处。
- **代码对应**：[`actions.ts`](../../packages/tui/omdsh-tui/src/input/actions.ts) 中的 `TUI_ACTION_CATALOG` 与 `TuiActionScope`（`composer`、`turn`、`transcript`、`session`），以及 [`keybindings-config.ts`](../../packages/tui/omdsh-tui/src/input/keybindings-config.ts)。
- **参考资料**：VS Code [*when clause contexts*](https://code.visualstudio.com/api/references/when-clause-contexts)。
- **设计约束**：新动作必须先在 `TUI_ACTION_CATALOG` 注册并声明所属 `scope`，使键位冲突检测、`/help` 目录展示与 `keybindings.json` 用户覆盖保持单一数据源。

### 11. Progressive Disclosure & Non-Color Redundancy（渐进披露与非颜色冗余编码）

- **含义**：默认界面的每一行仅展示当前决策所必需的信息，将详细诊断折入按需展开层级；所有状态传达不得只依赖颜色差异，必须同时提供字形或文字兜底。
- **代码对应**：[设计哲学](philosophy.md)中的“呈现让位于内容”（过程行默认折叠并由 `Ctrl+O` 展开、16 色浅色主题下底色会塌缩为同一 SGR 码，必须由活动字形与文字共同兜底状态、状态栏密度累计降级）。
- **参考资料**：Nielsen Norman Group [*Progressive Disclosure*](https://www.nngroup.com/articles/progressive-disclosure/)、W3C [*WCAG 2.1 SC 1.4.1 Use of Color*](https://www.w3.org/WAI/WCAG21/Understanding/use-of-color.html)。
- **设计约束**：所有语义状态与提示均须在 `--no-color` 与 ANSI-16 终端下仅靠文本、字形和边框边界即可清晰分辨。

---

## 二、仓库内高频易混词对照

| 易混词 | 在本仓中的精确含义 | 常见混淆点与区分依据 |
| --- | --- | --- |
| `startEpoch()` vs `*Epoch` 字段 | `MainScreenRenderer.startEpoch()` 标志着主屏文档替换分界；`SessionController` 与 `LocalTui` 的 `*Epoch`（如 `#inspectEpoch`、`#agentBehaviorEpoch`）则是异步请求的单调代次围栏 | 两者虽然都叫 `epoch`，前者负责清分前后两个逻辑文档与 `#physical` 行映射，后者负责丢弃过期异步回调 |
| `Turn` / `Step` / `Run` | `Turn` 是用户发起并等待模型交还控制权的完整轮次；`Step` 是一次 LLM 推理加其后工具调用周期；`Run` 在工具分组里指可折叠的一组连续过程行或一次后台执行批次 | `/undo` 恢复点与文件快照围绕 `Turn`；状态栏耗时与 TTFT 按 `Step` 与会话投影统计；`Ctrl+O` 折叠粒度是过程分组或卡片 |
| `Live Viewport` / `Frozen Scrollback` / `Card` / `Overlay` | `Live Viewport` 是主屏底部可覆写的活跃视口；`Frozen Scrollback` 是已越界进入终端原生历史的不可改写快照；`Card` 是锚定在 composer 上方的小选单/输入框；`Overlay` 是借用 alternate screen 的全屏预览或树状视图 | 只有装不进 `Card` 的全屏视图才升级成 `Overlay`；写入 `Frozen Scrollback` 后永不擦除重写 |
| `Host` / `Workspace Root` vs `environment` / `working-directory/change` | 当前 Harness `0.4.0-alpha.1` 协议使用 `workspace-root/change` 与 `data.host` 表达当前工作目录和执行环境；`working-directory/change` 与 `data.environment` 是早期历史日志中的旧字段 | 新逻辑一律读写 `workspace-root/change` 与 `data.host`，仅 [`tool-presentation.ts`](../../packages/tui/omdsh-tui/src/runtime/tool-presentation.ts) 保留历史回放识别 |

---

## 三、解决同形问题的相邻领域对照

| 相邻领域 | 可直接借鉴的设计 | 类比失效的边界 | 回归术语 |
| --- | --- | --- | --- |
| **日志结构存储与流处理（WAL / Materialized Views）** | `SessionEvent` 是不可变预写日志；`replayEvents` 与 `sessionProjections` 是物化视图；`/compact` 是带检查点的日志压缩；`ComposerDraftStore` 与 `PendingInputs` 承担提交前本地 outbox；已越界冻结行等价于已刷盘段 | 数据库可丢弃并全量重建任意物化视图；终端原生 scrollback 一旦滚出视口即无法改写，历史快照与实时投影的差异只能作为契约保留 | Event Sourcing & Materialized Projection、Fencing Token |
| **现代代码编辑器宿主（VS Code / rust-analyzer）** | 核心宿主只拥有渲染、终端模式、焦点与扩展沙箱隔离（参见 [VS Code Extension Host](https://code.visualstudio.com/api/advanced-topics/extension-host)），键位按作用域上下文分发，流式文档依靠增量记忆化解析 | IDE 独占 OS 像素窗口与完整事件循环，无需在缺少终端缓冲区回读 API 的约束下反推 xterm/tmux/ConPTY 在 resize 时移入了哪些行，也无需维护 CLI 式可逆模式归还栈 | Terminal Capability Probing & Reversible Mode Stack、Incremental Parsing & Memoized Query、Context-Scoped Keybinding Dispatch |
| **即时模式 GUI 与游戏渲染管线** | 逻辑层每帧纯函数输出帧描述，渲染后端借助帧间差分和静态对象缓存控制 CPU 与带宽开销，并通过原子提交防止撕裂 | 游戏每帧可整屏擦除重绘；终端主屏是“顶部只追加纸带 + 底部可覆写画布”的混合媒介，多写一个换行就会永久污染原生历史 | Immediate-Mode Diffing + Retained Layout Cache、Synchronized Output |

---

## 四、中长期需要持续关注的基础工程问题

1. **终端字素宽度协议协商（DEC Mode 2027）**：[`terminal-session.ts`](../../packages/tui/omdsh-tui/src/runtime/terminal-session.ts) 现已在启动探测中询问 `?2027$p`，并在终端回报支持且未启用（`state === 2`）时开启 `?2027h`（交出与退出时经由 [`terminal-modes.ts`](../../packages/tui/omdsh-tui/src/runtime/terminal-modes.ts) 自动归还 `?2027l`），对宿主或复用器已开启的状态仅登记而不强行接管；不支持的终端保留 [`width.ts`](../../packages/tui/omdsh-tui/src/chrome/width.ts) 的 UAX #29 与内置表回退估算。后续仍需在更多实体终端与复用器中持续验证具体 `VS16` / ZWJ 列宽一致性。
2. **慢链路的终端输出背压（Output Backpressure）**：非交互输出链路（[`composition.ts`](../../apps/omdsh/src/composition.ts)、[`exec-output.ts`](../../apps/omdsh/src/exec-output.ts)、[`process-shutdown.ts`](../../apps/omdsh/src/process-shutdown.ts)）已经处理写流返回 `false` 后的 `drain` 等待；交互渲染器（[`provider-local.ts`](../../packages/tui/omdsh-tui/src/runtime/provider-local.ts) 与 `MainScreenRenderer`）目前依靠 8 ms 流式节流、30 fps 渐进展示与行差分控制流量，但在高吞吐长输出叠加慢 SSH 或嵌套复用器链路时，显式输出背压配合仍值得继续观察。
3. **基于物理状态机 Oracle 的属性测试（Stateful Property-Based Testing）**：[`main-screen-renderer-terminal.spec.ts`](../../packages/tui/omdsh-tui/src/chrome/main-screen-renderer-terminal.spec.ts) 已接入多粒种子的随机操作序列测试，以 `@xterm/headless` 作为独立 oracle 连续验证流式追加、原位折叠 `reflow`、alt-screen 叠层、`startEpoch` 文档替换与连续 resize 下的缓冲区归属、视口一致与 scrollback 不可变；后续可继续把随机范围扩展到 CJK/宽字素软折行与历史滚动浏览（`scroll`）状态。
4. **持久事件日志的 Schema 演化与 Upcaster**：随 Harness 版本演进（如 `working-directory/change` 到 `workspace-root/change`、`data.environment` 到 `data.host`），目前旧事件兼容仍集中在 [`tool-presentation.ts`](../../packages/tui/omdsh-tui/src/runtime/tool-presentation.ts) 的 `historicalLocationChange` 一处，`session-controller.ts` 读取历史目录则仅读取新事件；按不过度预先抽象的原则，待出现第二个跨模块历史事件消费者时再抽离显式的集中式事件 upcaster 与降级策略。

---

## 五、整体架构表述

> `oh-my-dsh` 是一个建立在 DeepSeek Harness 之上的 **Event-Sourced Inline-Viewport Terminal Frontend**：Harness 插件通过 Cordis 微内核组合拥有唯一不可变已提交事实源（`SessionEvent`）与服务端计量投影，omdsh 核心仅保留终端所有权（**Capability Probing with DA1 Sentinel & Reversible Mode Stack**）、**Context-Scoped Keybinding Dispatch** 与 **Inline Viewport** 渲染调度，并在提交前以本地草稿/待发队列承担 outbox 耐久边界。所有会话视图均由事件日志经纯函数折叠为 **Materialized Projection**，异步展示更新通过 **Monotonic Generation Fencing** 拦截过期回写，交互入口通过 **Smart-Constructor** 窄意图收敛并在无法表达时退回 `TuiPrompt`。呈现层通过 **Immediate-Mode Diffing**、**Retained Layout Cache**、**Incremental Parsing** 与 **Extended Grapheme Cluster** 列宽计算产出帧数据，经 **DEC Mode 2026 Synchronized Output** 原子写出，恪守原生 scrollback 不可改写契约，并以 **Progressive Disclosure** 与非颜色冗余编码控制终端信息密度。
