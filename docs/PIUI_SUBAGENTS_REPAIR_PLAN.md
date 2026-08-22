> **相关任务强制入口：** 开始阅读、分析、计划、实现、测试、审查或验收前，必须先完整阅读 `C:\Users\HEI\Desktop\辰林编译\PiUI\须知.md`，并在第一条工作记录中明确提及该文件；OpenCodeUI Task 源码和 `temp\pi-extensions\packages\pi-subagents` 真实插件语义是唯一基准。
> **强制前置阅读：** 开始本文件涉及的任何分析、计划、实现、测试或验收前，必须先完整阅读仓库根目录 `须知.md`。其中的 OpenCodeUI Task 原样迁移规则和 `temp/pi-extensions/packages/pi-subagents` 插件兼容语义是本任务不可覆盖的硬性约束。未阅读 `须知.md` 不得开始工作。
>
> 须知路径：`C:\Users\HEI\Desktop\辰林编译\PiUI\须知.md`；随后必须执行 `C:\Users\HEI\Desktop\辰林编译\PiUI\docs\PIUI_SUBAGENTS_EXECUTION_PLAN.md`
# PiUI `pi-subagents` OpenCodeUI Task 原样迁移修复计划

> 状态：重新规划，尚未执行
>
> 日期：2026-08-22
>
> 唯一视觉基准：`temp/OpenCodeUI/src/features/message/tools/renderers/TaskRenderer.tsx`
>
> 目标：停止自绘 `pi-subagents` UI，直接把 OpenCodeUI 的 Task 组件结构、样式、展开行为、子会话消息区、tool badge、result/error 区和交互迁移到 PiUI；PiUI 只负责把 Pi 原生数据适配成该组件需要的模型。

---

## 1. 本次纠偏结论

当前方向错误的根因不是数据层，而是 UI 层偏离了明确参考实现：

- 错误地新增了自定义 `SubagentItem` 视觉结构。
- 错误地用左侧竖线、自由组合的 activity 文本、手写 result/error 框替代 OpenCodeUI Task body。
- 错误地在内部再次添加 `Subagent Spawn/Send/Consult` 标题，形成双层标题和重复状态。
- 错误地把 child transcript 压平成字符串，而不是复用 OpenCodeUI 的 `SubSessionMessages → MessageItem → ToolBadge` 结构。
- 错误地自行决定 spinner、状态点、颜色和 spacing，而不是照搬参考源码的 className。
- 截图中 `Subagent / single / explorer · temporary / text / ls / find / Result` 的自绘形态不是目标结果，应全部淘汰。

本次修复不再“参考” OpenCodeUI Task，而是直接迁移它。

---

## 2. 不可违反的实施规则

1. **禁止重新设计 Task UI。**
2. **禁止新增自定义颜色、spacing、border、timeline、badge 规则。**
3. **禁止把 child 消息压成 `string[]` 再显示。**
4. **禁止为了 Pi 数据格式不同而改变 OpenCodeUI JSX 层级。**
5. **禁止把 `subagent_send` 重命名成 `Task` 或 `Subagent Spawn`。**
6. **外层工具行继续由 PiUI `ToolPartView` 如实显示工具名和 duration。**
7. **内层 Task body 使用 OpenCodeUI TaskRenderer 的结构和 className。**
8. **Pi 差异只能放进 adapter/selector/hook；不能污染视觉组件。**
9. **精确 child session ID 只能来自 presentation/relation，不允许猜“最新 child”。**
10. **真实截图未达到 OpenCodeUI 参考前，不得声称完成。**

---

## 3. 唯一参考源码与直接迁移范围

### 3.1 Task 主组件

来源：

`temp/OpenCodeUI/src/features/message/tools/renderers/TaskRenderer.tsx`

必须直接迁移以下结构：

- `TaskRenderer`
- `TaskHeader`
- `SubSessionMessages`
- `MessageItem`
- `ToolBadge`
- `MessageSkeleton`

必须保留以下 JSX/className 行为：

- Task header 的 badge、description、chevron、stop、external link 布局。
- running 自动展开但尊重用户手动折叠。
- prompt 单行 ellipsis。
- result/error 使用 `ContentBlock`。
- child 消息容器：
  - `rounded-md bg-bg-100/50 border border-border-200/30 overflow-hidden`
  - `overflow-y-auto custom-scrollbar px-3 py-2 space-y-2`
- user message 右对齐气泡。
- assistant text 的字号、颜色、截断规则。
- tool calls 的 compact badge。
- running tool badge 的 pulse dot。
- loading skeleton 和 waiting text。
- child 消息更新时仅在用户位于底部时自动滚动。

### 3.2 外层工具容器

来源：

`temp/OpenCodeUI/src/features/message/parts/ToolPartView.tsx`

直接保留 PiUI 现有外层工具机制，不在 `PiSubagentsRenderer` 内重复渲染：

- 工具 icon。
- `formatToolName(toolName)`。
- running/completed/error 状态。
- duration。
- 外层展开箭头。
- timeline connector。

对应真实名称必须是：

- `subagent_spawn` → `Subagent Spawn`
- `subagent_send` → `Subagent Send`
- `subagent_consult` → `Subagent Consult`
- `subagent` → `Subagent`

`PiSubagentsRenderer` 只能渲染外层 ToolPartView 展开后的 body，不能再次渲染工具标题。

### 3.3 侧栏 child session

来源：

- `temp/OpenCodeUI/src/features/chat/sidebar/SessionChildrenSlot.tsx`
- `temp/OpenCodeUI/src/store/childSessionStore.ts`

直接迁移的视觉/行为：

- child 容器使用 OpenCodeUI 的缩进规则。
- child 使用现有 `SessionListItem density="minimal"`。
- running 状态通过 session active state 显示，不自行添加 `temporary` 彩色 badge。
- selected/rename/delete/check 行为遵循普通 child session。
- relation 数据可先于普通 session list materialize，但最终组件仍显示标准 session row。

---

## 4. 当前错误实现的撤销清单

### 4.1 删除自绘 Task body

文件：

`packages/app/src/features/message/tools/renderers/SubagentItem.tsx`

删除或替换以下自定义实现：

- `BranchActivity` 自定义结构。
- `blockText` 拼接显示逻辑。
- `branchActivities()` 返回自绘 activity 列表的逻辑。
- `border-l border-border-weak pl-3` 自定义 timeline。
- 手写 `Assistant · live`、`Result`、`Error` 卡片。
- body 底部重复的 `Stop` 和 `Open child session` 文本按钮。
- agent badge 中拼接 `· temporary` / `· read-only` 的自定义显示。

该文件最终有两种允许形态：

1. 完全删除，`PiSubagentsRenderer` 直接调用迁移后的共享 Task 组件；或
2. 仅保留薄 adapter，返回 OpenCodeUI Task 组件所需 props，不含 JSX 样式。

### 4.2 撤销重复工具标题

文件：

`packages/app/src/features/message/tools/renderers/PiSubagentsRenderer.tsx`

删除：

- 内部 `formatToolName(execution.call.name)`。
- 内部 spinner/status dot。
- 内部 mode 标题行。

保留：

- presentation 解析。
- 多 item 映射。
- 每个 item 到共享 Task body 的数据适配。

### 4.3 撤销 TaskHeader 自行增加的状态点

文件：

`packages/app/src/features/message/tools/renderers/TaskRenderer.tsx`

撤销非 OpenCodeUI 源码中的额外 spinner/status dot，恢复参考实现的 header 结构。运行状态由：

- 外层 ToolPartView；
- agent badge 颜色；
- stop button；
- tool badge pulse；

共同表达，不再插入自定义圆点。

### 4.4 侧栏只保留数据修复

文件：

`packages/app/src/features/sessions/SessionList.tsx`

撤销或重新评估自定义 `Child session · agent · temporary` tooltip/显示语义。侧栏视觉保持 OpenCodeUI 标准 `SessionListItem`，只允许保留：

- relation-only child materialization；
- parent/child 层级；
- active status；
- selected/navigation。

---

## 5. Pi → OpenCodeUI Task 数据适配设计

视觉组件不能理解 Pi 原生 branch/presentation。新增纯数据 adapter：

建议文件：

`packages/app/src/features/message/tools/piSubagentTaskAdapter.ts`

### 5.1 目标类型

定义 `OpenCodeTaskModel`，字段只覆盖参考 TaskRenderer 所需语义：

```ts
type OpenCodeTaskStatus = 'pending' | 'running' | 'completed' | 'error'

type OpenCodeTaskModel = {
  key: string
  status: OpenCodeTaskStatus
  input: {
    description: string
    prompt: string
    subagent_type: string
  }
  metadata: {
    sessionId?: string
  }
  output?: string
  error?: string
  temporary?: boolean
  readOnly?: boolean
}
```

### 5.2 字段映射

| Pi presentation | OpenCodeUI Task |
|---|---|
| `item.id` | stable task key |
| `item.title` | `input.description` |
| `item.agent` | `input.subagent_type` |
| `item.prompt` | `input.prompt` |
| `item.sessionId` | `metadata.sessionId` |
| `pending/running` | running Task |
| `completed` | completed Task |
| `error/interrupted` | error Task |
| `item.output` | result content |
| `item.error` | error content |

### 5.3 实时状态优先级

最终状态按以下顺序计算：

1. child session active state（最高优先级）
2. child branch live message
3. parent tool execution pending/running
4. presentation item final status
5. fallback unknown → completed/error 由 tool result 决定

禁止让父工具“已返回”覆盖仍在运行的 retained child。

### 5.4 前端会话可见性适配器（阻断“会话不可用”）

仅有 `sessionId` 字符串并不等于前端可以打开会话。截图中的“会话不可用”说明跳转链缺少可读取、可解析、可恢复的会话投影。因此本次必须实现完整的会话适配器，不能用 UI 层 fallback 或“最新 child”猜测修复。

新增/整理以下纯数据层职责：

- `piChildSessionAdapter`：把 server relation、session metadata、message snapshot 合并为前端可消费的 `PiChildSessionView`。
- `piChildMessageAdapter`：把 child JSONL/event snapshot 中的 user、assistant、thinking、tool-call、tool-result、partial/live 事件转换成 OpenCodeUI Task 所需的消息/part 模型。
- `piChildSessionStore`：以精确 `sessionId` 为 key 保存 metadata、历史消息、live 状态、last event cursor 和能力标记；禁止以 agent name、tool call id 或数组下标代替 key。
- `piChildSessionLoader`：进入 child 路由时先通过 relation/session API hydrate，再加载消息；缺少 snapshot 时必须请求服务端，而不是直接把页面置为 deleted。
- `SessionNavigationContext` 对应的 PiUI 导航适配：所有 badge/external-link/sidebar click 使用同一个 exact child session route builder，打开后必须能解析同一个 ID。

适配器的最小契约：

```ts
type PiChildSessionView = {
  sessionId: string
  parentSessionId: string
  kind: 'retained' | 'projection'
  status: 'pending' | 'running' | 'completed' | 'error' | 'interrupted'
  canNavigate: boolean
  canContinue: boolean
  messages: OpenCodeMessage[]
  lastEventCursor?: string
}
```

必须验证的链路：

1. `subagent_spawn` 返回的 exact `sessionId` 被写入 relation store、presentation item、前端 child store。
2. sidebar、Task badge、external-link 三个入口均生成同一个 URL/route 参数。
3. 进入 route 后，loader 能读取该 ID 对应的 metadata 和历史消息；服务重启后仍能恢复。
4. SSE/live 事件按该 ID 合并到相同 transcript，不创建第二个临时会话。
5. `subagent_send` 只追加同一 retained session 的新 turn；不得新建 session 或覆盖旧 transcript。
6. projection 具有可读取的历史消息和明确 `canContinue: false`；不得导航到不存在的临时 ID。
7. session 读取失败必须显示真实可诊断错误，并保留重试；不得伪装成“已删除/会话不存在”，不得静默渲染空白 Task。
8. route、loader、store、adapter 任一层缺少 exact ID 时，入口必须禁用，而不是构造猜测链接。

禁止的错误实现：

- `children.at(-1)`、`latestChildSession`、按 agent 名称查找 child。
- 只把 `sessionId` 放进 URL，却没有对应 server read/history endpoint。
- 只订阅事件流，却不先 hydrate 历史消息。
- 只保存 presentation DTO，不保存/读取 child transcript。
- loader 失败时无条件显示“会话不可用”。
- 把 child 消息转换成 `string[]`、activity 文本或单个 result 字符串。

### 5.5 child 消息模型

不能再输出 `string[]`。必须把 Pi branch 转换成 OpenCodeUI `Message[]` 等价结构：

- Pi user message → OpenCodeUI user `Message` + text part。
- Pi assistant text → assistant `Message` + text part。
- Pi thinking → reasoning part。
- Pi tool call + matching tool result → tool part，包含：
  - tool name
  - input
  - status
  - title
  - output/error
- Pi live message → streaming assistant message。

建议新增：

`packages/app/src/features/message/tools/piChildMessageAdapter.ts`

该 adapter 必须有独立单元测试，视觉组件不得直接遍历 Pi SDK raw content。

---

## 6. OpenCodeUI Task 组件迁移方案

### 6.1 提取共享组件

将 PiUI 当前 `TaskRenderer.tsx` 重构为两层：

1. `OpenCodeTaskView`
   - 直接复制 OpenCodeUI Task JSX、className 和交互。
   - 接收标准化 model/messages/actions。
2. `TaskRenderer`
   - 现有 Pi `task` 工具 adapter。
3. `PiSubagentsRenderer`
   - `pi-subagents` adapter。

建议文件结构：

```text
renderers/
  TaskRenderer.tsx
  OpenCodeTaskView.tsx
  PiSubagentsRenderer.tsx
```

如果为了最大限度原样迁移，也可保留在单文件中，但不得复制两套 JSX。

### 6.2 允许替换的依赖

OpenCodeUI 依赖与 PiUI 的替换必须一一对应：

| OpenCodeUI | PiUI adapter |
|---|---|
| `part.state` | `OpenCodeTaskModel` |
| `getSessionMessages` | `loadPiSessionData` |
| `messageStore` | `piBranchStore` + adapter |
| `useSessionState` | `usePiBranchData` / task-specific hook |
| `abortSession` | `abortPiOperation` |
| compound session key | PiUI exact native session ID |
| `childSessionStore` metadata | PiUI relation store |

其他视觉依赖必须原样复用：

- `ContentBlock`
- `MessageExpandPanel`
- `useMessageExpandRender`
- `useDisclosureScrollLock`
- `useResponsiveMaxHeight`
- `ChevronRightIcon`
- `ExternalLinkIcon`
- `StopIcon`
- `formatToolName`

### 6.3 多 item 工具

`subagent` blocking/workflow/panel 可能包含多个 item：

- 外层只出现一个真实工具行。
- body 中每个 item 渲染一个完整 `OpenCodeTaskView`。
- 每个 item 有独立 expand key。
- 每个 item 绑定自己的 exact session/projection ID。
- 不增加自定义“single/parallel”层级标题；mode 仅在 OpenCodeUI 已有位置显示，若参考实现没有则不显示。

---

## 7. 子会话实时消息链

### 7.1 订阅范围

父会话打开时，仅订阅当前父会话直接/递归关联的 child，不订阅全局所有 child：

- `childrenByParent.get(currentParentId)`
- retained child
- projection child
- 多层 child 按关系递归

当前 `PiChatPane` 中“订阅 allSessions 中所有 child”的实现需要收窄，避免无关会话流量和重复连接。

### 7.2 数据流

```text
worker child event
  → server exact child session stream
  → piEventStream(childSessionId)
  → piBranchStore(childSessionId)
  → piChildMessageAdapter
  → OpenCodeTaskView/SubSessionMessages
```

### 7.3 重连恢复

- relation API 先恢复 child ID。
- `loadPiSessionData(childId)` hydrate branch。
- SSE cursor 继续增量。
- running child 从 session activity/state 恢复。
- projection 完成后仍能从 JSONL/custom entries恢复历史消息。

---

## 8. 外层工具语义验收

### 8.1 `subagent_spawn`

必须显示：

```text
Subagent Spawn                         duration
  [OpenCodeUI Task body]
```

- 创建一个 retained child。
- sidebar 立即出现一个 child。
- agent badge 和外链进入 exact child。
- running 期间 child messages 实时出现。

### 8.2 `subagent_send`

必须显示：

```text
Subagent Send                          duration
  [OpenCodeUI Task body, same child]
```

- 不创建新 child。
- 使用原 retained session ID。
- 新 turn messages 出现在同一 child transcript。
- 工具 duration 与 child turn 状态分离。

### 8.3 `subagent_consult`

必须显示：

```text
Subagent Consult                       duration
  [OpenCodeUI Task body]
```

- projection session 可精确导航。
- 输入能力由 server 强制只读。
- UI 不自绘 `temporary` 红色 badge；只在 OpenCodeUI 允许的 metadata/辅助文案位置表达。

### 8.4 blocking `subagent`

- 外层只显示 `Subagent`。
- 每个 worker/aggregator item 使用相同 Task view。
- parallel/workflow/panel 不写新视觉组件。

---

### 8.5 工具显示与行为矩阵（必须逐项验收）

| 原始工具 | 外层工具行 | 内层视觉 | 会话行为 | 禁止结果 |
|---|---|---|---|---|
| `subagent_spawn` | `Subagent Spawn` + 原始 duration/status | OpenCodeUI Task 原样结构 | 创建一个 retained child；badge、external-link、sidebar 进入同一 exact session | 不能显示为 `Task`；不能只显示自绘 activity；不能跳到不可读页面 |
| `subagent_send` | `Subagent Send` + 该次调用 duration/status | 同一个 OpenCodeUI Task item 结构 | 复用 spawn 的 retained child；新 turn 进入同一 transcript | 不能新增 sidebar child；不能创建新 session；不能把父工具完成当作 child 完成 |
| `subagent_consult` | `Subagent Consult` + 原始 duration/status | OpenCodeUI Task 原样结构 | 打开 exact projection 的历史；`canContinue=false` | 不能使用虚假 temporary 红 badge；不能导航到不存在 session |
| blocking `subagent` | `Subagent` + 原始 duration/status | 每个 worker/aggregator 都是同一 Task view | 每项绑定自己的 exact child/projection | 不能隐藏 aggregator/reviewer；不能新增 parallel/panel 自绘层 |
| `manage/mailbox/inspect` | 保留各自真实名称 | 仅在 Task body 内使用共享 Task view（如适用） | 依其原生会话语义 | 不能统一改名成 `Task` 或 `Subagent` |

每一行都必须同时通过 DOM、交互、数据和截图验收；只满足“文字看起来对”不算通过。

### 8.6 OpenCodeUI Task 原样门槛（不可降级）

实现完成前必须从 `temp/OpenCodeUI/src/features/message/tools/renderers/TaskRenderer.tsx` 建立对照清单，并逐项确认：

- JSX 层级、组件边界、className、图标、折叠/展开逻辑与参考源码一致。
- header、badge、prompt ellipsis、stop、external-link、result/error `ContentBlock` 均来自迁移组件，不得由 PiUI 自绘替代。
- `SubSessionMessages → MessageItem → ToolBadge → MessageSkeleton` 链路完整存在。
- user bubble、assistant text、reasoning、tool call/result、running pulse、loading skeleton 均由适配后的消息 part 驱动。
- 外层 `ToolPartView` 只负责真实工具名、工具状态和 duration；共享 Task view 不重复标题。
- 对同一 fixture 输出 OpenCodeUI 与 PiUI 的 DOM/className 对照结果；出现新增视觉 class、自由组合文案或重复标题即失败。
- 视觉验收必须覆盖 pending、running、completed、error、interrupted、长 prompt、多工具、空消息和深层 child；任何一个状态偏离参考实现都不能标记完成。

## 9. 测试计划

### 9.1 Adapter 单元测试

`piSubagentTaskAdapter.test.ts`

- spawn exact session 映射。
- send 复用 session。
- consult projection/read-only。
- parent result 已返回但 child active → running。
- interrupted → error view。
- missing session ID 隐藏 stop/open。

`piChildMessageAdapter.test.ts`

- user text。
- assistant text。
- thinking/reasoning。
- tool call pending/running/completed/error。
- tool result pairing。
- live message replacement。
- stable message/tool keys。

### 9.2 组件测试

`OpenCodeTaskView.test.tsx`

- JSX 层级与 OpenCodeUI reference snapshot/role contract 一致。
- running 自动展开。
- 用户手动折叠后不被普通 update 强制展开。
- result/error 使用 `ContentBlock`。
- user/assistant/tool badge 正确显示。
- stop 精确 child ID。
- agent badge/external link 精确导航。
- scroll-at-bottom 行为。

### 9.3 侧栏测试

- relation-only child 立即 materialize。
- child standard minimal row。
- running dot 来自 active session store。
- close 后消失。
- refresh/restart relation 恢复。
- send 不增加 child 数量。

### 9.4 禁止回归断言

新增测试明确禁止：

- `SubagentItem` 自定义 activity timeline class。
- `PiSubagentsRenderer` 重复工具标题。
- `temporary` 拼入 agent badge。
- child transcript 被压成字符串列表。

---

## 10. 视觉验收方式

必须同时保存：

1. OpenCodeUI 参考截图。
2. PiUI 修改后截图。
3. 相同 viewport 下的并排对比。

逐项检查：

- 外层 icon、标题、duration、状态、chevron。
- 内层 agent badge 的高度、字号、圆角、颜色。
- description 截断。
- stop/external link 位置。
- prompt spacing。
- child message container border/background/radius。
- user bubble。
- assistant text。
- tool badge。
- result/error `ContentBlock`。
- scrollbar/max-height。
- 展开/收起动画。
- 多 Task 垂直间距。

验收标准不是“类似”，而是：除 PiUI 数据字段差异外，DOM 结构和 className 与 OpenCodeUI Task 保持一致。

---

## 11. 执行阶段

### P0：冻结与撤销错误 UI

- 不再继续当前自绘实现。
- 删除重复标题、状态点、自定义 activity/result/error JSX。
- 保留已验证的数据链：relation、exact session、worker/server forwarding。
- 运行 typecheck，确保回退后基线稳定。

### P1：复制 OpenCodeUI Task 视觉组件

- 从参考文件复制完整 Task view 子组件。
- className 原样保留。
- 仅替换 props/type/import 接口。
- 不接真实数据前先用最小 adapter fixture 验证 DOM。

### P2：实现 Pi Task model adapter

- presentation → Task model。
- runtime priority。
- exact session actions。
- 单元测试。

### P3：实现 Pi child message adapter

- branch → Message/parts。
- live tool/text updates。
- stable identity。
- 单元测试。

### P4：接入 spawn/send/consult/blocking

- 外层真实工具名保留。
- 内层统一 OpenCode Task view。
- send 复用 child。
- projection read-only。

### P5：收窄 child event subscription

- 只订阅当前父树。
- 重连 hydrate。
- 多 child 并发隔离。

### P6：侧栏原样对齐

- 标准 `SessionChildrenSlot` + minimal row。
- active state、选中、导航、关闭。
- 不增加自定义 child badge。

### P7：真实模型验收

发送明确测试提示：

```text
我正在测试子代理功能。请调用 subagent_spawn 创建一个测试代理，读取当前项目 package.json 并返回项目名称，不修改文件。
```

随后验证：

- spawn running screenshot。
- child sidebar screenshot。
- child tool activity screenshot。
- completion screenshot。
- send same-child screenshot。
- consult projection screenshot。

### P8：门禁

- 定向 adapter/renderer/sidebar tests。
- `npm run validate`。
- `git diff --check`。
- 搜索确认不存在错误自绘 class/文案。
- 更新本计划执行记录和截图路径。

---

## 12. 完成定义

只有同时满足以下条件才完成：

- 当前自绘 `SubagentItem` 视觉已删除。
- `PiSubagentsRenderer` 不重复显示工具标题。
- Task JSX/className 来自 OpenCodeUI 参考源码。
- child transcript 使用完整 message/tool part，而不是字符串列表。
- spawn child 立即出现在侧栏。
- parent 页面实时显示 child 工作。
- send 复用同一 child。
- consult projection 只读且可导航。
- OpenCodeUI/PiUI 截图逐项验收通过。
- 全量 validation 通过。

在上述任一项缺失时，不得把计划标记为完成。
