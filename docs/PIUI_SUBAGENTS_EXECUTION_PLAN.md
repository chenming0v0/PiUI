> **相关任务强制入口：** 开始阅读、分析、计划、实现、测试、审查或验收前，必须先完整阅读 `C:\Users\HEI\Desktop\辰林编译\PiUI\须知.md`，并在第一条工作记录中明确提及该文件；OpenCodeUI Task 源码和 `temp\pi-extensions\packages\pi-subagents` 真实插件语义是唯一基准。
>

# PiUI `pi-subagents` 与 OpenCodeUI Task 原样同步执行计划

> **强制前置阅读：** 开始本计划涉及的任何分析、实现、测试或验收前，必须先完整阅读根目录 `须知.md`。
>
> 须知路径：`C:\Users\HEI\Desktop\辰林编译\PiUI\须知.md`
>
> 本计划不是 UI 设计稿；它是严格执行 OpenCodeUI Task 原样迁移和 `pi-subagents` 真实语义兼容的工程步骤。任何阶段违反须知中的原子级同步规则，立即停止并回退该阶段，不得用自定义 UI 继续推进。

## 0. 目标与不可改变的终态

最终必须同时满足：

1. PiUI 的 Task 视觉组件直接来自 OpenCodeUI Task 源码，DOM/JSX 层级、`className`、图标、状态、交互和滚动行为原子级同步；不允许自行设计或“参考风格”重写。
2. PiUI 完整兼容 `C:\Users\HEI\Desktop\辰林编译\PiUI\temp\pi-extensions\packages\pi-subagents` 的工具和生命周期。
3. `ManagedAgent.id/taskPath` 与 PiUI native child `sessionId` 建立持久、可验证的一对一映射。
4. `subagent_send` 复用 `subagent_spawn` 的同一个 retained child，不新增 session 或 sidebar child。
5. child 历史和实时事件通过适配器转换成 OpenCodeUI 可见的 message/part，不能压成字符串 activity。
6. sidebar、Task agent badge、external-link、路由和 loader 使用同一个 exact `sessionId`，点击后可读取历史且不会出现错误的“会话不可用”。
7. `consult` projection 可读但不可继续对话；blocking 的 worker、reviewer、aggregator、synthesis 不被隐藏。

任何一项没有证据，都不能标记完成。

## 1. 权威输入与路径核验

开始时必须实际打开并核对以下路径：

- 必读约束：`C:\Users\HEI\Desktop\辰林编译\PiUI\须知.md`
- 仓库规则：`C:\Users\HEI\Desktop\辰林编译\PiUI\AGENTS.md`
- OpenCodeUI 项目：`C:\Users\HEI\Desktop\辰林编译\PiUI\temp\OpenCodeUI`
- OpenCodeUI Task：`C:\Users\HEI\Desktop\辰林编译\PiUI\temp\OpenCodeUI\src\features\message\tools\renderers\TaskRenderer.tsx`
- OpenCodeUI 外层工具：`C:\Users\HEI\Desktop\辰林编译\PiUI\temp\OpenCodeUI\src\features\message\parts\ToolPartView.tsx`
- OpenCodeUI 子会话导航/store：`C:\Users\HEI\Desktop\辰林编译\PiUI\temp\OpenCodeUI\src\features\chat\sidebar\SessionChildrenSlot.tsx`、`C:\Users\HEI\Desktop\辰林编译\PiUI\temp\OpenCodeUI\src\store\childSessionStore.ts`
- 兼容插件：`C:\Users\HEI\Desktop\辰林编译\PiUI\temp\pi-extensions\packages\pi-subagents`
- 插件规则：`C:\Users\HEI\Desktop\辰林编译\PiUI\temp\pi-extensions\packages\pi-subagents\AGENTS.md`
- 既有设计/架构：`docs/PIUI_SUBAGENTS_PRESENTATION_PLAN.md`、`docs/PIUI_CHILD_SESSION_PLAN.md`、`docs/PI_CHILD_SESSION_API_MATRIX.md`、`docs/PIUI_SUBAGENTS_REPAIR_PLAN.md`

若任何路径不清楚、缺失、版本不一致或实现含义无法确认，必须先阅读目录和相关测试；不得猜测，不得另写替代实现。

**阶段产物：** `docs/PIUI_SUBAGENTS_RESEARCH_RECORD.md`，记录源码版本、工具注册点、数据结构、session 关系、OpenCodeUI JSX/className 清单和当前缺口。

**门禁：** 没有研究记录，不得修改 worker/server/app 代码。

## 2. 插件语义建模（P1）

研究并画出以下真实链路：

```text
subagent_spawn
  → ManagedAgent registry entry
  → agentId/taskPath
  → InProcessTransport child session
  → asynchronous completion

subagent_send
  → existing agentId/taskPath
  → same InProcessTransport child session
  → new turn

subagent_consult
  → synchronous read-only child
  → projection history

subagent
  → single/parallel/chain/workflow/panel
  → worker/reviewer/aggregator/synthesis items
```

必须直接核对插件中的：

- `src/stateful-registration.ts`
- `src/registry.ts`
- `src/in-process-transport.ts`
- `src/runner.ts`
- `src/consult-registration.ts`
- `src/consult.ts`
- `src/consult-tool.ts`
- `src/panel-execution.ts`
- `src/workflow-planning.ts`
- `src/work-item-ledger.ts`
- `src/stateful-render.ts`
- `src/render.ts`
- 对应 `test/` 生命周期、transport、rendering、consult、workflow 测试

**必须输出的模型：**

```text
plugin agentId/taskPath
  ↔ PiUI native sessionId
  ↔ relation record
  ↔ session file/history
  ↔ frontend store/event stream
```

**门禁：** 必须证明 `subagent_send` 不创建第二个 child；不能以 latest child、agent name、tool call id 或数组下标寻址。

## 3. OpenCodeUI Task 原子对照（P2）

从 OpenCodeUI Task 源码建立逐节点对照表，至少覆盖：

- Task header、badge、description、chevron。
- stop、external-link、prompt ellipsis。
- `SubSessionMessages` 容器、滚动和 max-height。
- user bubble、assistant text、reasoning。
- tool call/result badge 和 running pulse。
- `MessageSkeleton`、waiting、result/error `ContentBlock`。
- pending/running/completed/error/interrupted 状态。
- responsive、展开/收起和 auto-scroll。

实现时只允许替换：

```text
OpenCodeUI data hook → PiUI adapter/hook
OpenCodeUI session API → PiUI exact child-session API
OpenCodeUI navigation → PiUI exact session route
OpenCodeUI abort → PiUI capability-aware abort
```

不得替换 JSX 层级、className、颜色、spacing、边框、文案结构或图标。

**阶段产物：** `docs/PIUI_OPENCODEUI_TASK_PARITY.md` 和相同 fixture 的 DOM/className 对照结果。

**门禁：** 任意新增视觉 class、重复工具标题、自定义 timeline/activity/result/error UI 或缺失 Task 子组件均失败。

## 4. 修复 exact child session 数据链（P3）

先修数据契约，再碰最终视觉组件：

1. Worker 从插件完整保留 `agentId`、`taskPath`、`parentId`、`rootId`、cwd、workspace、agent scope、turn generation。
2. Server relation 持久化 `agentId ↔ native sessionId`，支持 retained/projection、capabilities、session file、parent/root。
3. `subagent_spawn` 创建/绑定 retained child，并在工具返回前后都能提供 exact session relation。
4. `subagent_send` 通过 agentId/taskPath 查找原 relation，严格复用 native session，不调用 create。
5. consult/blocking 为每个 projection item 创建可读取的 projection record，并写入历史来源。
6. session loader 能按 exact ID attach/reopen、读取 metadata、branch/entries/history；服务重启后可恢复。
7. 所有入口统一使用同一个 route builder；没有 exact ID 就禁用，不生成猜测 URL。
8. loader 先 hydrate 历史再订阅 live event；错误可诊断并可重试。

**门禁测试：** spawn、send same-child、restart/reopen、projection read-only、missing-ID navigation、history-before-live、错误重试。

## 5. 实现 `PiChildSessionAdapter`（P4）

输入：

```text
ChildSessionRecord + metadata + branch/entries + runtime state + live event + cursor
```

输出：

```ts
type PiChildSessionView = {
  sessionId: string
  parentSessionId: string
  kind: 'retained' | 'projection'
  status: 'pending' | 'running' | 'completed' | 'error' | 'interrupted'
  canNavigate: boolean
  canContinue: boolean
  agentId?: string
  taskPath?: string
  messages: OpenCodeMessage[]
  cursor?: EventCursor
  error?: string
}
```

要求：

- 以 exact `sessionId` 为唯一 key。
- history、live、runtime 状态合并可重复且不丢消息。
- parent tool completed 不能覆盖 child running。
- projection 永远 `canContinue=false`。
- malformed/missing data 返回可诊断状态，不崩溃、不伪造链接。

## 6. 实现 `PiChildMessageAdapter`（P5）

把 child native history/branch/event 转成 OpenCodeUI-equivalent message parts：

```text
user text
assistant text
reasoning/thinking
tool call pending/running/completed/error
tool result pairing
partial/live assistant
stable message/tool keys
```

必须保留原始 tool name、input、output/error、状态、时间和关联 key；不得只保留 `title/detail`。

**门禁测试：** 文本、reasoning、tool call/result 配对、partial replacement、live merge、错误、空消息、重复事件、稳定 key。

## 7. 迁移共享 OpenCodeUI Task（P6）

建议新增共享组件：

```text
packages/app/src/features/message/tools/renderers/OpenCodeTaskView.tsx
```

实施规则：

1. 以 OpenCodeUI `TaskRenderer.tsx` 为源复制/迁移，不重新设计。
2. 保持 `TaskHeader`、`SubSessionMessages`、`MessageItem`、`ToolBadge`、`MessageSkeleton` 的完整结构。
3. `TaskRenderer` 只适配普通 Pi task。
4. `PiSubagentsRenderer` 只把插件 presentation/child view 映射到共享 Task model。
5. 删除/替换当前 `SubagentItem` 的自绘 JSX；最多保留无视觉的薄 adapter。
6. 外层 `ToolPartView` 继续显示真实工具名和 duration；内层不得重复标题。

**门禁：** OpenCodeUI/PiUI 同 fixture DOM/className parity；禁止截图“类似”作为唯一证据。

## 8. 接入全部插件工具（P7）

逐工具实现并验证：

- `subagent_spawn`：retained、异步、可导航、实时更新。
- `subagent_send`：同一 retained child、新 turn、不同 tool duration。
- `subagent_consult`：projection、只读、同步、可读历史。
- `subagent`：single/parallel/chain/workflow/panel，全量 item 可见。
- `subagent_manage`：真实名称、interrupt/close 能力。
- `subagent_mailbox`：队列消息，不新增 child。
- `subagent_inspect`：只读状态/元数据。
- `subagent_peer_send/list`：保留通信/查询语义，不误建会话。

外层名称必须真实：`Subagent Spawn`、`Subagent Send`、`Subagent Consult`、`Subagent` 等，不能统一改名为 `Task`。

## 9. Sidebar、导航和实时更新（P8）

- relation-only child 立即 materialize 为标准 OpenCodeUI 风格 child row。
- 不增加自定义 temporary/agent badge 视觉。
- parent pane 只订阅当前 parent 的递归 child tree。
- badge、external-link、sidebar 使用同一个 route/session ID。
- running 状态来自 child runtime/session active state。
- reconnect/reload/restart 恢复 child history 和关系。

## 10. 测试与视觉验收（P9）

### 定向测试

按阶段运行对应最小测试：

```text
protocol presentation/schema tests
worker pi-subagents adapter tests
server child-session/relation/session-host tests
app adapter/Task/sidebar tests
```

### 工程门禁

```text
npm run validate
git diff --check
```

### 真实模型验收

使用用户批准的测试提示：

```text
我正在测试子代理功能。请调用 subagent_spawn 创建一个测试代理，读取当前项目 package.json 并返回项目名称，不修改文件。
```

至少保存并检查：

1. spawn running 截图。
2. sidebar child 截图。
3. parent 内实时 Task 截图。
4. child session 可打开且有历史截图。
5. completed/error/interrupted 截图。
6. `subagent_send` 复用同一 child 截图。
7. consult projection 只读截图。

每张截图必须与同 viewport 的 OpenCodeUI fixture 对照；没有对照证据不得通过。

## 11. 阶段记录与失败处理

每阶段必须记录：

- 阅读过的源码路径。
- 修改文件及职责。
- 数据契约变化。
- 定向测试命令和结果。
- OpenCodeUI parity 对照结果。
- 未解决风险。

出现以下任一情况必须停止当前阶段、回到数据/研究阶段：

- 不知道插件字段真实来源。
- sessionId 需要猜测。
- send 创建了新 child。
- loader 只有 URL 没有 history endpoint。
- child 消息被压平为字符串/activity。
- UI 需要新增 CSS/className 才能显示 Pi 字段。
- Task DOM/className 与 OpenCodeUI 不一致。
- 只有“看起来像”的截图，没有逐项对照。

## 12. 完成定义

仅当以下证据全部存在，才能把计划标记完成：

- `须知.md` 已阅读并在任务记录中声明。
- 插件研究记录和工具生命周期映射完成。
- exact agent/session relation 经过 spawn/send/restart 测试。
- child history/live message adapter 测试通过。
- OpenCodeUI Task DOM/className parity 通过。
- 所有工具真实名称、状态和能力正确。
- sidebar、badge、external-link 打开同一个可读取 session。
- OpenCodeUI/PiUI 同 viewport 截图逐项通过。
- `npm run validate` 和 `git diff --check` 通过。
- 没有遗留自绘 Task UI 或字符串 activity transcript。

**当前状态：数据链、Task 迁移和自动化门禁已执行；真实浏览器截图/DOM 对照仍是最终视觉门禁。**

## 13. 本轮故障专项修复计划：消息缺失、状态缺失与协议泄漏

> 本节是当前问题的唯一执行顺序。开始每一个子任务、测试、审查或视觉验收前，仍必须先阅读根目录 `须知.md`；不得跳过研究直接修改 UI。

### 13.1 已确认的故障链

1. **父会话没有子代理 AI 正文**：`subagent_spawn` 的 native child 消息可以经过现有 `piChildMessageAdapter`，但 `subagent_consult`/projection 主要通过 `appendCustomEntry(customType: "piui-subagent-projection")` 写入；现有 adapter 只读取 `branch.items` 的普通 user/assistant/tool 记录和 `liveMessage`，没有把 `CustomEntry`、projection entry、`pi-subagent-message` 转成标准 message/part，因此 projection 页面会出现 relation 但没有可渲染正文。
2. **运行中状态缺失**：worker 的 consult partial/update 当前只更新 presentation/custom entry；server 虽发布 `sessions.updated({ projection })`，app event stream 只消费 `payload.child`，没有把 projection 状态、实时文本、工具调用和完成状态写入同一个 message/part store。结果是侧栏/Task 看不到 running，或只看到静态工具壳。
3. **内部 completion 协议泄漏**：插件 `completion-delivery.ts` 有意发送 `customType: "pi-subagent-completion"`，content 是 `Message Type: SUBAGENT_COMPLETION ...`，TUI 通过插件 renderer 隐藏协议细节；PiUI 没有同等 custom message renderer/adapter，通用 renderer 遂把原始 content 当聊天正文显示。这不是随机插入，不能通过删除消息或字符串过滤来掩盖。
4. **测试代理可能创建失败**：server `createChildSessionOnce()` 强制要求 child cwd 与 parent session cwd 相同，而插件 delegation target 的 `params.cwd` 可能只是插件工作区路径或路径表示不同；adapter 直接透传后触发 `child cwd must match its parent session cwd`。不能无条件移除安全校验。

### 13.2 阶段 A：建立可追踪的数据契约（先于实现）

- 逐项核对 `piChildMessageAdapter.ts`、Pi domain types、branch loader、selectors、event stream 和 custom entry 类型，列出每种 entry 的来源、唯一键、生命周期、落点和 UI 消费者。
- 直接核对插件 `consult.ts`、`completion-delivery.ts`、`completion-render.ts`、`subagents-extension.ts` 的真实字段；不得根据协议文本猜字段。
- 明确四类适配结果：普通 child history、实时 child event、consult projection、completion control message。每类都必须输出 OpenCodeUI 需要的标准 message/part，而不是 `activity[]`、`title/detail` 或拼接字符串。
- 为 converter 增加不可变输入/输出 fixture：assistant text、thinking、tool call/result、partial replacement、custom projection、completion metadata、error/interrupted、重复事件和空内容。
- 产出研究记录，标明“已有转换”“未覆盖转换”“后端已写入但前端未消费”的边界；在该记录完成前禁止继续改视觉组件。

### 13.3 阶段 B：扩展转换器，恢复可见 AI 消息

- 将现有原生转换器拆成稳定的 entry dispatcher：普通 user/assistant/tool 走原有路径；`CustomMessageEntry`、`CustomEntry`、`piui-subagent-projection`、`pi-subagent-message`、`pi-subagent-completion` 分别走显式 converter。
- projection converter 必须把插件 partial 中的 assistant 文本、thinking、真实 tool name、tool input/output/error、状态和时间映射为 OpenCodeUI message/part；同一个 source item/tool call 必须保持稳定 key，并支持增量合并和最终替换。
- projection 不得再变成自定义时间线、activity 卡片或“结果摘要卡”；无法得到内容时保留 OpenCodeUI 原生 empty/loading/error 状态。
- completion converter 消费 `details`/metadata 和 child result，更新对应 child relation、Task result/error 和完成状态；原始 protocol content 只作为内部传输字段保存，绝不进入普通 markdown/text part。
- completion 消费必须幂等：按 completion id/run id/generation 去重，保留插件所需 acknowledgement/steer 语义，不能因 UI 隐藏而丢失模型上下文，也不能重复触发一轮模型调用。
- 增加 converter 单测，断言协议文本不会出现在任何用户可见 text part，同时断言真实结果、错误和状态仍可见。

### 13.4 阶段 C：接通实时事件和状态 store

- 扩展 server/app 事件契约，使 `sessions.updated` 的 projection/update 与 child relation 一样可被前端消费；事件必须携带 exact `sessionId`、agentId/taskPath、source tool call/item key 和版本/时间信息。
- 在 event stream 中把 partial/update 投递给 branch/message store，而不是只更新 presentation；实时事件与重新加载的 history 必须经过同一 converter，避免运行态和刷新后结构不同。
- running/queued/completed/error/interrupted 状态必须来自 child runtime/session active state；Task 的 stop、完成、错误和 skeleton 行为继续由迁移的 OpenCodeUI Task 源码决定，禁止新增状态视觉。
- 处理事件乱序、重复、断线重连和最终 completion：版本较旧的事件不得覆盖新内容，最终 history 必须能收敛到与实时 UI 相同的 message/part。
- sidebar、parent Task、child transcript 使用同一 exact session id；relation-only child 先显示标准 child row，首个消息到达后不改变导航身份。

### 13.5 阶段 D：修复 child cwd 映射（保留安全边界）

- 先记录 native parent session 的 canonical cwd、插件 target cwd 和路径规范化结果，确认失败是路径来源错误、大小写/分隔符差异还是确实跨工作区。
- 默认创建 child 时使用已验证的 parent session cwd；插件 target cwd 作为 delegation metadata/workspace policy 保存，不直接覆盖 native child cwd。
- 若产品确实允许跨工作区，必须先实现显式 allowlist/权限校验、canonical path 比较和 relation 记录，再单独扩大 server 契约；禁止删除 `child cwd` 安全校验或无条件接受任意插件路径。
- 为 spawn、send、consult 和 restart 增加同 cwd、规范化等价 cwd、越界 cwd、失败重试测试；失败必须转为结构化 error part/Task error，不得泄漏内部堆栈或协议文本。

### 13.6 阶段 E：以 OpenCodeUI 源码为唯一视觉验收

- 先运行真实测试提示调用 `subagent_spawn`，确认父会话出现 AI 正文、running 状态、工具调用和 completion；再验证 `subagent_send` 复用同一 child。
- 对 consult 验证 projection 页面有可读 child transcript，partial 时实时更新，完成后显示标准 result/error，且不可继续对话。
- 在相同 viewport、相同 fixture 下保存 OpenCodeUI 与 PiUI 截图，并逐项比对 DOM 层级、className、图标、ARIA、折叠状态、skeleton、工具状态、结果/错误和导航行为；不得以“看起来像”通过。
- 增加浏览器验收：侧栏 child、Task 内嵌 transcript、external-link、刷新恢复、断线重连、running→completed/error/interrupted 全流程。
- 最终运行定向 converter/worker/server/app 测试、`npm run validate`、`git diff --check`；只有研究记录、测试结果和截图/DOM 对照全部落盘，才可将本计划标记完成。

### 13.7 本轮明确禁止事项

- 不得自行重写或设计 Task UI，不得新增替代性的 CSS/className。
- 不得把 child transcript 压平为 activity/title/detail 字符串。
- 不得把 `Message Type: SUBAGENT_COMPLETION` 当普通聊天文本显示，也不得简单丢弃 completion 消息。
- 不得用 latest child、agent 名称、数组下标或 tool call id 替代稳定 `agentId/taskPath` 关系寻址。
- 在真实浏览器 DOM/className 对照完成前，不得声称 OpenCodeUI Task 已最终完成。

## 14. `subagent_consult` 专项探索结论与修复计划

> 本节是在用户最新截图基础上的专项计划。开始实施、测试或验收前仍必须先阅读根目录 `须知.md`；本节只允许使用 OpenCodeUI Task 源码、PiUI 当前代码和 `temp/pi-extensions/packages/pi-subagents` 真实语义作为依据。

### 14.1 现象对照

- `subagent_spawn` 可以显示 running Task，是因为 retained adapter 在每次 partial 中先调用 `ensureSubagentSession()`，再用返回的 native `sessionId` 构造 presentation，并通过 `originalUpdate(withPresentation(...))` 回传给父工具；前端因此立即拿到 session id，能订阅 child branch/runtime，也能显示实时正文和打开会话入口。
- `subagent_consult` 当前截图只显示 `explorer`、任务描述和运行计时，没有可打开的 projection transcript。这是因为 consult wrapper 只把原始 `partial` 先传给 `originalUpdate`，随后在后台执行 `projectPresentationUpdate()`；该函数创建/复用 projection 并写 custom entry，但返回的带 `sessionId` presentation 被丢弃，没有回传父工具。
- `consult` 插件的真实契约明确写着 `sessionPersistence: "disabled"`、`retainedAgent: false`。因此不能期待插件本身提供可打开的持久 child；PiUI 必须把自己的 projection session、关系记录和 transcript custom entry 作为持久化层。
- projection 后端关系实际上已经创建并持久化到 `.piui-child-sessions.json`，且更新写入 `piui-subagent-projection` custom entry；问题发生在“关系存在”与“父 Task 获得 exact sessionId 并订阅它”之间，而不是简单缺少数据库文件。
- `sessions.updated({ projection })` 只会送到已经订阅 projection session 的前端。当前 consult partial 没有 sessionId，Task 不会挂载 projection branch hook，也就不会及时订阅该 session 的实时事件，形成“后端在更新、前端看不到”的断链。

### 14.2 必须保持的持久化模型

```text
consult tool call id + item key
  ↔ PiUI projection relation
  ↔ exact projection sessionId/sessionFile
  ↔ piui-subagent-projection custom entries
  ↔ parent Task presentation.sessionId
  ↔ frontend branch/runtime subscription
```

- projection key 必须继续使用 `parentSessionId + sourceToolCallId + sourceItemKey` 幂等复用；不得用最新 child、agent 名称或数组下标替代。
- projection session 必须保持只读：可以打开、读取 history、查看 running/completed/error/interrupted 状态，但不能向其发送 prompt/steer/follow-up。
- PiUI 自己持久化的是 projection relation 和标准化 transcript，不是把 consult 当成插件 retained agent；插件的 `sessionPersistence: disabled` 语义必须保留。
- 每个 partial 和最终结果都必须经过同一个结构化 converter；不能只保存 `activity/title/detail`，也不能为 consult 另造一套 UI。

### 14.3 阶段 A：修复 consult 实时身份回传

1. 在 worker adapter 中把 consult 的 `args[3]` wrapper 改为“先标准化并确保 projection，再回调原始 update”：
   - 从真实 partial 的 `details.progress.recentActivity` 提取 text/toolCall；
   - 使用稳定的 tool call id 和 item key 调用 projection create/ensure；
   - 将返回的 exact `sessionId`、`sessionKind: "projection"`、running status 和 transcript 放入 presentation；
   - 调用 `originalUpdate(withPresentation(partial, runningPresentation))`，让父 Task 在第一次 partial 就获得打开入口。
2. 不允许把异步 projection 更新 fire-and-forget 后再丢弃结果；每个 item 的创建/更新必须有可等待的 promise，并按 source key 串行化，避免并发 partial 乱序覆盖 transcript。
3. 保留第三方插件返回值和 `originalUpdate` 的异常隔离：PiUI projection 失败不能破坏 consult 工具本身，但必须把失败转换为标准 Task error/无 session 的 OpenCodeUI 状态，不能静默制造一个永远 running 的壳。
4. 最终 consult result 也必须经过同一 `attachProjectionSessions`/presentation 路径，保证运行态 sessionId 与完成态 sessionId 完全一致。

### 14.4 阶段 B：修复 projection transcript 和状态收敛

- 真实插件 partial 的字段入口固定为 `result.details.progress.recentActivity`；text 映射为 assistant text block，toolCall 映射为真实工具名、参数和稳定 call id。
- 后端 custom entry 必须保存标准化 transcript、projection status、result/error 和 source identity；不得只保存 presentation 的展示摘要。
- 前端 branch adapter 继续把 custom entry 转换为标准 OpenCodeUI `Message[]/Part[]`；同一 custom entry 更新不能产生重复消息，最终 history 必须覆盖实时 partial 而不是追加重复文本。
- running 状态同时由父工具 presentation 和 projection runtime/branch live state 驱动：父 Task 不能因 consult partial 仍没有原生 child message 而退回空白 waiting 状态。
- completed/error/interrupted 必须写入 relation projection status，并发布带 exact sessionId 的 update；刷新页面后仍能从 relation、branch 和 custom entry 恢复最终状态。

### 14.5 阶段 C：打开会话和页面恢复

- Task 的 agent badge 与 external-link 只有在 presentation.sessionId 存在时显示导航行为；consult 第一个 partial 后必须出现该 exact id，不得等待整个工具完成。
- 导航必须走现有 OpenCodeUI 风格 session route/loader，使用 projection sessionId 读取 branch；不得创建第二个 session，也不得把 projection URL 指向父会话。
- projection route 打开后必须显示标准 child transcript；没有消息时只能显示 OpenCodeUI 原生 skeleton/waiting 状态，不能显示自绘错误卡片。
- 重新加载、断线重连、父 Task 折叠再展开必须从持久 relation 和 custom entry 恢复同一个 projection session；consult 完成后 projection 仍可读但不可对话。
- sidebar child row、Task external-link 和 projection 页面必须使用同一 exact sessionId，并验证侧栏不会只显示 relation 而页面为空。

### 14.6 阶段 D：测试与截图验收

**单元/集成测试：**

- consult 第一次 partial 即回传 `sessionKind: projection` 和 exact `sessionId`；后续 partial 与最终 result 复用同一 id。
- `details.progress.recentActivity` 的 text/toolCall 转为标准 transcript；工具名、参数、稳定 call id 和状态不丢失。
- 并发 partial 不会重复创建 projection、不倒序覆盖、不重复渲染文本。
- projection relation、custom entry、branch loader 和 event stream 在刷新/重连后仍可恢复。
- projection prompt/steer/follow-up 始终被拒绝；spawn/send retained child 行为不受影响。
- completion protocol 仍被内部消费且不出现在任何用户可见文本中。

**真实浏览器验收：**

1. 调用 `subagent_consult` 后，第一次 running partial 截图必须同时出现 Task running、explorer、可打开的 projection 身份和真实 text/tool 状态。
2. 点击 agent badge 或 external-link，必须进入 `[projection] ...` 页面并立即看到历史/实时 transcript，不得空白。
3. consult 完成后验证 result/error/interrupted、刷新恢复、折叠展开和只读限制。
4. 对同一 fixture 对照 OpenCodeUI Task 的 DOM 层级、className、状态、折叠行为、工具节点和导航行为；不能以“spawn 正常”推断 consult 正常。
5. 保存 parent running、projection running、projection completed/error 和刷新恢复截图；没有这些证据不得关闭本专项。

### 14.7 当前专项结论

当前不是“需要重新设计 Consult UI”，也不是“插件一定要提供持久化”。正确方向是：**PiUI 自己持久化 projection，并在 consult 的实时 partial 中把 projection exact sessionId 回传给父 Task；之后沿用已经验证的 OpenCodeUI Task、branch adapter、event stream 和只读 session loader。**
