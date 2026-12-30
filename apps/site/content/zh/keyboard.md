---
description: omdsh 快捷键与鼠标操作参考：日常高频键、输入框编辑、对话浏览、同名按键优先级矩阵、各面板操作、!command 快捷 Shell 与全部 38 个 keybindings.json action。
---

# 快捷键与鼠标

在 omdsh 中打开 **`/help`** 可查看核心快捷键列表，运行 **`/help full`**（或在 Help 中选择快捷键条目）可查看当前终端实际生效的全部快捷键。**`Alt+K` 不是全局快捷键：** 它只在 `/help` 选择器获得焦点时打开快捷键目录。在 `/settings` → **`终端` → `输入` → `快捷键`** 中可以交互式重绑，或用 **`测试按键`** 确认终端发出的实际键码。

## 先记住这 10 个最高频快捷键

不需要背完整张表，日常大部分操作靠这 10 个键就够了：

| 快捷键 | 做什么 |
|---|---|
| `Enter` / `Shift+Enter`（或 `Ctrl+J`） | 发送消息 / 换行（`Ctrl+J` 兼容几乎所有终端） |
| `Esc` | 精确收回一层：关闭当前覆盖层或弹窗、中止运行中的 shell、中断回合；空闲且输入框为空时连按两次打开会话树 |
| `Ctrl+C` | 有草稿时先清空草稿——即使正在运行；清空后再按才中断。空闲无草稿时连按两次退出 |
| `Ctrl+O` | 展开或收起已完成/运行中回合的思考与工具详情 |
| `Ctrl+L` | 打开模型与推理强度选择器 |
| `Shift+Tab` | 快速循环切换当前模型的推理强度 |
| `Alt+S` / `Alt+Enter`（Win/WSL：`Ctrl+Q`） | 运行中插话纠偏（下一步）/ 排队（下一回合） |
| `Ctrl+R` | 搜索历史输入 |
| `Ctrl+Shift+F` | 搜索当前对话记录（输入框为空时 `Ctrl+F` 等效） |
| 连按两次 `Esc` | 空闲且输入框为空时打开会话树（Session Tree），浏览分支或按 `Alt+R` 恢复回合文件 |

> **平台差异提示**：macOS 上 `Ctrl` 是 Control 键，`Alt` 对应 Option 键（需在终端里开启“Use Option as Meta key”，否则会打出 `å`/`¥` 等字符）。Windows 与本地 WSL 默认用 `Ctrl+Q` 排队、`Alt+P` 切换上一个收藏模型、`Ctrl+Alt+V` 粘贴剪贴板图片（`Alt+V` 保留给文件预览），且不支持 `Ctrl+Z` 后台挂起。其他平台上 `Ctrl+Shift+P` 为主键、`Alt+P` 为别名；Windows/WSL 与其他平台之间，`Alt+Enter` 与 `Ctrl+Q` 的主键/别名角色互换。

## 输入框编辑与光标导航

| 快捷键 | 作用 |
|---|---|
| 方向键 | 移动光标；输入框为空时上下翻阅历史输入 |
| `Ctrl+A` / `Home` / `Cmd+←` | 移到行首 |
| `Ctrl+E` / `End` / `Cmd+→` | 移到行尾 |
| `Alt+B` / `Alt+←`、`Alt+F` / `Alt+→` | 按词左移 / 右移 |
| `Ctrl+W` / `Alt+Backspace`、`Alt+D` | 删除前一个词 / 后一个词 |
| `Ctrl+U` / `Cmd+Backspace`、`Ctrl+K` | 删除到行首 / 删除到行尾 |
| `Ctrl+Y` / `Alt+Y` | 粘贴刚删掉的文本 / 在删除环中循环（**注意：界面有文本选区时，`Alt+Y` 优先将选区引用到输入框**） |
| `Ctrl+-` / `Cmd+Z` | 撤销编辑，或恢复刚被清空的草稿 |
| `Ctrl+D` | 向后删除字符；输入框为空时退出 omdsh |
| `Ctrl+V` / `Cmd+V`（macOS）/ `Ctrl+Alt+V`（Win/WSL） | 粘贴剪贴板文本或图片 |
| `Alt+M` | 预览草稿中的图片；无草稿图片时打开会话里最新的一张图 |
| `Alt+I` | 展开光标所在的折叠粘贴块（超过 10 行或 1000 字符的粘贴会折叠为 `[Pasted …]`） |
| `Ctrl+S` | 暂存当前草稿；再次按 `Ctrl+S`（或发完一条消息后）自动取回 |
| `Ctrl+X` / `Ctrl+G` | 在外部编辑器中编写长提示，保存关闭后自动带回 |
| `Alt+C` / `Ctrl+Alt+C` | 复制选中文本（无选区时复制整条提示）/ 复制当前行 |
| `Cmd+Enter`（macOS）/ `Ctrl+Enter` | 繁忙时使用与 `Enter` 相反的发送方式（排队 ↔ 插话）；空闲时正常发送 |
| `Alt+↑` | 有排队消息时撤回最近一条到输入框修改；无排队项且输入框为空时进入最近的条（Agents 优先于 Timeline） |
| `Alt+Q` / `Alt+G` / `Alt+T` | 打开消息队列面板 / 长期目标面板 / Timeline 任务树面板（保留当前草稿） |

> 粘贴保护（`Paste protection`）默认开启，会在终端未标记括号粘贴时防止多行粘贴被误提前发送；如影响正常打字，可在 `/settings` → **`终端` → `输入`** 中关闭。

## Escape 与 Ctrl+C 的分层行为

Escape 一次只收回一层，顺序从最短暂到最外层：

1. 关闭打开的命令补全或清空筛选，然后关闭当前弹窗/覆盖层（文件浏览器、执行轨迹、对话搜索、设置、历史搜索、侧栏）；文档阅读器每次返回一页或一层。
2. 中止待处理的文件审阅，或在输入框为空时中止运行中的 `!` shell 命令。
3. 在查看子智能体转录时，先清空可写子会话的草稿，否则返回父会话（Escape 隔离窗防止连续按 Esc 连带关闭父会话）。
4. 回合运行中则中断当前回合。
5. 空闲且输入框为空时，第一次 `Esc` 进入待触发状态，500 ms 内第二次打开会话树；输入框有文字时 `Esc` 留给编辑器，不打开会话树。

`Ctrl+C` 会先关闭覆盖层或弹窗，再中止审阅或空输入框下运行中的 `!` shell，然后检查输入框：**繁忙时若存在非空草稿（或正在编辑的排队消息），先清空草稿**，可通过 `Ctrl+-` 撤销；只有无草稿时再按一次才中断当前回合。空闲无草稿时按 `Ctrl+C` 进入退出确认，1.5 s 内再按一次退出（可恢复会话时打印 `--resume` 提示）。输入框为空时，`Esc` 或 `Ctrl+C` 都可中止正在运行的快捷 shell 命令。

## 对话记录浏览与鼠标操作

### 键盘导航

| 快捷键 | 作用 |
|---|---|
| `PgUp` / `PgDn`、`Shift+↑` / `Shift+↓` | 向上/向下翻页或快速滚动对话 |
| `Ctrl+Shift+↑` / `Ctrl+Shift+↓` | 在各条历史提问之间快速跳转 |
| `End` | 回到最新底部并退出详情浏览（在底部时移到输入行尾） |
| `Ctrl+O` | 浏览当前视口所在回合的思考与工具详情（`↑`/`↓` 选择、`Enter` 或 `←`/`→` 展开收起、`Home` 回到标题、`Esc` 退出） |
| `Alt+O` | 一次性展开/收起当前回合全部工具的完整输入和结果 |
| `Alt+A` | 打开当前工具的操作菜单（复制命令、复制结果、打开声明的文件） |
| `Alt+V` | 预览当前工具关联的文件（当前位置无工具时引导打开 `/diff`） |
| `Alt+Y` | 将当前选中的文字以 Markdown 引用形式追加到输入框 |
| `Ctrl+T` | 全局显示或折叠对话中的思考过程 |
| `Ctrl+Shift+F`（空输入框可用 `Ctrl+F`） | 搜索当前对话记录（`n`/`N` 跳转下一条/上一条命中） |

### 鼠标操作

- **滚动与展开**：滚轮可直接滚动对话记录、设置面板、历史搜索、`/diff` 与 `/trajectory`；点击思考或工具行左侧的箭头即可展开/收起；点击回合 `Changed` 文件摘要直接打开 `/diff`。
- **选中与复制**：开启内置鼠标模式（`auto` 或 `tui`）时，拖选文字默认松手即复制（双击选词、三击选行、`Shift` 点击扩选）；选中后输入框下方会提示 `[复制]` 与 `[引用]`。可在设置中关闭 `选中即复制`，改用 `Alt+C`、`Enter` 或右键复制。
- **点击与右键快速预览**：在开启彩色输出（OSC 8 超链接）与内置鼠标模式（`auto` 或 `tui`）时，左键点击 Markdown 回复中的本地文件链接（支持 `#L…` 与 `:line` 行号定位），即可在内置阅读器或图片预览中直接打开对应位置；预览中可继续点击 Markdown 相对路径链接跳转，按 `M` 切换 Markdown/源码、`R` 刷新、`B` 返回上一份预览文件、`Esc` 返回或关闭。无选区时，右键点击工具卡片或 `Changed` 文件行同样可直接预览文件。
- **原生鼠标模式**：按住 `Shift` 拖选，或在 `/settings` → **`终端` → `输入` → `鼠标交互`** 中设为 **`native`**。界面中的值是 `auto`、`tui`、`native`，不是“关闭”。

## 会话与模型快捷操作

| 快捷键 | 作用 |
|---|---|
| `/`、`@` / `./` / `~`、`Tab` | 打开命令补全 / 路径、会话与插件补全 / 接受补全 |
| `/help` 选择器内 `Alt+K` | 打开快捷键目录（仅在 `/help` 内有效，不是全局绑定） |
| `Ctrl+L` | 选择模型与推理强度（选择器内 `Alt+F` 收藏，`Alt+A` 切全部/收藏，`Alt+R` 刷新） |
| `Ctrl+P` / `Ctrl+Shift+P`（或 `Alt+P`） | 在收藏模型间顺向/逆向快速切换 |
| `Shift+Tab`（别名 `Ctrl+Shift+T`） | 循环切换当前模型的推理强度 |
| `Alt+R` | 输入框为空时，续跑可恢复的模型失败 |
| `↓`（空输入框） | 进入输入框上方的子智能体/Agents 条（`Enter` 切入查看，`Esc` 返回）；在首行继续按 `↑` 会转到可用时的 Timeline 条，否则转回提示历史 |
| `Alt+L` | 重绘终端显示（调整窗口或重连 tmux 后画面错位时使用） |
| `Ctrl+Z` | 挂起到后台（仅 macOS / Linux / WSL） |

## 条带导航、队列恢复、会话树与文件恢复

### Timeline 与 Agents 条

- **`Alt+T`** 或无参 `/timeline` 打开 Timeline 任务树面板。面板支持列表导航，任务多于 6 个时可筛选，`Enter` 阅读选中任务，多任务树时切换任务树，浏览只读报告，导入/导出检查点；`Esc` 关闭。
- Timeline 或 Agents 条可见且输入框为空时，按 `↑` 先高亮最近的条（Agents 条优先于 Timeline 条）。进入条内后，`↑`/`↓` 在行间移动或切换到相邻条；`Enter` 打开选中项；`Esc` 取消高亮。在 Timeline 条上继续按 `↑` 会接着召回提示历史；开始打字或编辑排队消息会释放条选择。

### 队列操作与已恢复输入

- 无排队项且输入框为空时，`Alt+↑` 进入 Agents/Timeline 条；有排队项时把最近一条排队消息拉回输入框修改（若输入框已有草稿，会暂存并在取消时恢复）。
- **`Alt+Q`** 或 `/queue` 打开消息队列面板，按 `插话 · 下一步`、`排队 · 下一回合` 和 `发送中 · 尚未接收` 分组；上一进程留存的条目标为 **`已恢复 · 发送前请检查`（`Recovered · review before sending`）**。
- `Enter` 编辑选中项（保留附件）；`Alt+S` 在回合运行中将已接收的排队消息升级为插话；`Alt+D` 撤回；`Alt+↑` / `Alt+↓` 在同组内调序；停止后可用时 `Alt+Enter` 恢复队列；**`Alt+R` 发送选中的已恢复输入**；`Esc` 退出并保留草稿。已恢复输入不会自动发送。
- 队列预览在 8,192 字符处截断，列表标签截短到 120 个显示单元格。

### 会话树（连按两次 `Esc`）

| 快捷键 | 作用 |
|---|---|
| 直接输入 | 筛选树；`Esc` 先清空筛选，再按关闭 |
| `←` / `→` | 折叠或展开分支 |
| `Ctrl+↑` / `Ctrl+↓` | 滚动预览面板 |
| `Enter` | 在回合上：从该回合之前编辑/分叉（恢复该回合的提示与附件）；在分支上：续跑该分支 |
| `Alt+Enter` | 续跑选中的分支 |
| `Alt+L` / `Alt+U` | 添加或清除本地标记（最多 120 字符） |
| `Alt+B` | 在已标记节点视图与完整树之间切换 |
| `Alt+R` | 恢复选中回合的文件（该回合必须已启用文件恢复快照） |

### 文件恢复审阅

- 在会话树中选中回合并按 `Alt+R`。审阅卡片列出可恢复文件（删除新建文件、重建被删文件，或恢复内容与权限位），冲突项保留并跳过；可直接输入筛选、按 `Space` 勾选文件、按 `Enter` 进入审阅。
- 单文件预览显示 `Before Turn` / `After Turn`；可用 `Previous` / `Next`、`Review restoration` 或 `Cancel`。确认页默认选中 `Cancel`，选择 `Restore selected files` 才会执行。
- 如存在历史报告，按 `Alt+H` 打开。`只读` 权限下阻止恢复；中断的恢复仍会输出报告，标明完成状态与备份。

## 面板与阅读器常用按键

| 界面 | 常用操作 |
|---|---|
| **设置面板（`/settings`）** | `Tab`/`Shift+Tab` 切标签、`↑`/`↓` 选行、`←`/`→`/`Space` 改值、`Enter` 打开子表单/配置、`Home`/`End` 在分组内跳转、`/` 搜索、`Backspace`/`Ctrl+U` 编辑或清空搜索、`Ctrl+R` 恢复选中项默认、鼠标滚轮滚动、`Esc` 清空/返回/关闭、`Ctrl+C` 关闭 |
| **历史搜索（`Ctrl+R`）** | 输入多词筛选、`↑`/`↓`/`PgUp`/`PgDn`/鼠标滚轮选择、`Enter` 填入输入框、`Esc` 取消 |
| **对话搜索（`Ctrl+Shift+F`）** | 输入关键词、`Ctrl+N`/`Ctrl+P` 实时跳转、`Enter` 确认后用 `n`/`N` 跳转、`/` 修改搜索词、`Esc` 关闭 |
| **Diff 与文件阅读器（`/diff`）** | 宽屏 `Tab` 切左右栏、`V` 切对比/当前文件、`W` 切折行、`Alt+←`/`Alt+→` 横向平移、`/` 搜索、`G` 跳行号、`[`/`]` 切变更块、`C` 切换对比范围、`S`/`U`/`X` 暂存/取消暂存/恢复（或删除未跟踪）文件并确认、`Shift+S`/`Shift+U` 全部暂存/取消暂存、`Q` 或选区按 `Alt+Y` 引用回输入框、`O` 系统打开、`E` 外部编辑器打开、`?` 查帮助 |
| **执行轨迹（`/trajectory`）** | `Enter` 打开详情、`Tab` 切列表/详情、`←`/`→` 切标签页、`Space` 展开上下文/子调用、`t`/`c` 折叠回合或调用、`e` 切换问题筛选（错误、警告、被中断的回合/调用与重试记录）、`s` 按耗时排序、`f` 全屏详情、`y` 复制、`/` 搜索 |
| **会话库（`/resume`）** | `Alt+S` 全文搜索、`Alt+L` 回目录/全部会话列表、`Alt+N` 加载更多搜索结果、`Alt+P` 置顶、`Alt+R` 重命名、`Alt+A` 归档/恢复、`Alt+X` 确认后批量归档工作区、`Alt+V` 切归档/活动视图 |
| **消息队列（`/queue`）** | `Enter` 编辑、`Alt+S` 将已接收排队消息升级为插话、`Alt+D` 撤回、`Alt+↑`/`Alt+↓` 同组调序、`Alt+Enter` 恢复队列、`Alt+R` 发送选中的已恢复输入、`Esc` 关闭 |
| **通用文档阅读器（`/help`、`/context` 详情等）** | `↑`/`↓`/`PgUp`/`PgDn`/滚轮滚动、`/` 页内查找、`Ctrl+N`/`Ctrl+P` 跳匹配、`S` 选章节、`Y` 复制当前页或字段、`Esc` 返回 |

## 快捷 Shell（`!command` 与 `!!command`）

在空输入框中以 **`!`** 开头（边框会变绿）即可在当前会话的持久 Shell 里运行命令：

- **`!command`**：输出就地展示给你看，**不进入模型上下文**；
- **`!!command`**：命令结束后自动把输出分享给模型继续分析；
- 遵循当前权限模式；运行中按 **`Ctrl+C`**（或空输入框按 **`Esc`**）可随时中断；粘贴带 `!` 的文本不会误触发执行。

## 同名按键优先级矩阵

不同界面会复用相同按键。解析顺序为：打开的弹窗/覆盖层先处理自己的动作，然后是全局 action 分发，最后是输入框导航或条带选择。别名仅在未被用户覆盖或解绑时生效。

| 按键 | 优先级（从高到低） |
|---|---|
| `Alt+R` | 弹窗动作：`/queue` 发送已恢复输入 → 会话树恢复回合文件 → `/resume` 重命名 → `/model` 刷新 → 空输入框时的全局 `retry` |
| `Alt+S` | 弹窗动作：`/queue` 升级为下一步插话 → `/resume` 内容搜索 → 回合运行中的全局 `steer-turn` |
| `Alt+P` | 弹窗动作：`/resume` 置顶/取消置顶 → 全局 `cycle-model-backward`（非 Windows 为别名，Windows 为主键） |
| `Alt+L` | 弹窗动作：会话树添加标记 → `/resume` 全部会话 → 全局 `reset-display` 重绘 |
| `Alt+V` | 弹窗动作：`/resume` 归档/活动视图 → 全局 `review-changes` 预览工具文件 |
| `Alt+A` | 弹窗动作：`/model` 全部/收藏切换 → `/resume` 归档/恢复 → 全局 `tool-actions` |
| `Alt+↑` | 弹窗动作：`/queue` 上移或模型列表上移 → 存在排队项时的全局 `dequeue` 撤回 → 空输入框时的 Agents/Timeline 条导航 → 提示历史 |
| `Alt+↓` | 弹窗动作：`/queue` 下移或模型列表下移 → Agents/Timeline 条导航 |
| `Alt+Enter` | 弹窗动作：`/queue` 恢复队列或会话树续跑分支 → 全局 `follow-up` 排队草稿（Windows/WSL 与 `Ctrl+Q` 互换主/别名） |
| `Alt+K` | 仅 `/help` 选择器内有效，没有全局绑定 |

## 自定义快捷键（`keybindings.json`）

可以在 `/settings` → **`终端` → `输入` → `快捷键`** 中交互式重绑（立即生效），也可以直接编辑 `$OMDSH_HOME/omdsh/keybindings.json`（格式为 `"键名": "action id"`，设为 `null` 可解除默认绑定）：

```json
{
  "ctrl+j": "search-transcript",
  "ctrl+r": "retry",
  "ctrl+s": null
}
```

修饰键用 `+` 连接（支持 `ctrl`/`control`、`alt`/`option`、`shift`、`super`/`cmd`/`command`），支持功能键 `f1`–`f12` 与小写具名键（`escape`、`pageup`、`pagedown`、`left`、`right`、`up`、`down`）。用户条目会覆盖同一按键的出厂绑定，在快捷键页面保存后立即生效；外部直接编辑则在下次启动生效。若已有的 `keybindings.json` 无法读取、JSON 语法无效或顶层不是 JSON 对象，omdsh 会在启动后弹出非阻塞提示并回退到默认快捷键；未知 action id 或无效行会各自忽略。下表列出全部 **38** 个合法 `action id`：

| Action ID | 默认键 | 接受别名 | 作用 |
|---|---|---|---|
| `interrupt` | `escape` | — | 中断回合或关闭当前界面 |
| `clear-composer` | `ctrl+c` | — | 清空草稿或中断；空闲连按两次退出 |
| `quit` | `ctrl+d` | — | 输入框为空时退出 |
| `suspend` | `ctrl+z`（仅 POSIX） | — | 挂起到后台；Windows 上不绑定 |
| `reset-display` | `alt+l` | — | 重绘终端画面 |
| `external-editor` | `ctrl+x` / `ctrl+g` | — | 用外部编辑器编辑提示 |
| `stash-draft` | `ctrl+s` | — | 暂存或取回草稿 |
| `paste-clipboard` | `ctrl+v` / `cmd+v`（macOS）/ `ctrl+alt+v`（Win/WSL） | — | 粘贴剪贴板文本或图片 |
| `expand-paste` | `alt+i` | — | 展开折叠的粘贴块 |
| `preview-images` | `alt+m` | — | 预览草稿或会话最新图片 |
| `copy-prompt` | `alt+c` | — | 复制选区或当前提示 |
| `copy-line` | `ctrl+alt+c` | — | 复制当前行 |
| `alternate-send` | `cmd+enter` / `ctrl+enter`（macOS）或 `ctrl+enter` | `super+enter`（非 macOS） | 繁忙时使用相反的发送方式 |
| `follow-up` | `alt+enter`（Win/WSL 为 `ctrl+q`） | Win/WSL 上接受 `alt+enter` | 排队到下一回合 |
| `dequeue` | `alt+up` | — | 撤回最近一条排队消息到输入框 |
| `steer-turn` | `alt+s` | — | 插话到当前回合下一步 |
| `manage-goal` | `alt+g` | — | 打开目标管理面板 |
| `manage-timeline` | `alt+t` | — | 打开 Timeline 任务树 |
| `manage-queue` | `alt+q` | — | 打开待处理消息队列 |
| `retry` | `alt+r` | — | 输入框为空时续跑失败生成 |
| `select-model` | `ctrl+l` | — | 选择模型与推理强度 |
| `cycle-model-forward` | `ctrl+p` | — | 切换到下一个收藏模型 |
| `cycle-model-backward` | `ctrl+shift+p`（Win/WSL 为 `alt+p`） | `alt+p`（Win/WSL 为 `ctrl+shift+p`） | 切换到上一个收藏模型 |
| `cycle-thinking` | `shift+tab` | `ctrl+shift+t` | 循环切换推理强度 |
| `toggle-thinking` | `ctrl+t` | — | 全局显示或折叠思考过程 |
| `tool-actions` | `alt+a` | — | 打开当前工具操作菜单 |
| `quote-selection` | `alt+y` | — | 将选区引用到输入框 |
| `toggle-tools` | `ctrl+o` | — | 浏览思考与工具详情 |
| `toggle-tool-details` | `alt+o` | — | 切换当前回合全部工具的完整输入/输出 |
| `review-changes` | `alt+v` | — | 预览当前工具关联的文件 |
| `search-history` | `ctrl+r` | — | 搜索输入历史 |
| `search-transcript` | `ctrl+shift+f` | `ctrl+f`（输入框有内容时忽略） | 搜索当前对话记录 |
| `scroll-page-up` | `pageup` | — | 向上翻一页 |
| `scroll-page-down` | `pagedown` | — | 向下翻一页 |
| `scroll-fast-up` | `shift+up` | — | 快速向上滚动 |
| `scroll-fast-down` | `shift+down` | — | 快速向下滚动 |
| `previous-turn` | `ctrl+shift+up` | — | 跳到上一条提问 |
| `next-turn` | `ctrl+shift+down` | — | 跳到下一条提问 |

## 相关

- [命令参考](commands.md) —— 全部斜杠命令与阅读器详解
- [设置](settings.md) —— 鼠标、主题、通知、状态栏与保存位置
- [故障排查](troubleshooting.md) —— macOS Option 键、旧终端换行与 tmux 适配
