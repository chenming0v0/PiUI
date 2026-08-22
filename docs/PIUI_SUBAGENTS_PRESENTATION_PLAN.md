> **相关任务强制入口：** 开始阅读、分析、计划、实现、测试、审查或验收前，必须先完整阅读 `C:\Users\HEI\Desktop\辰林编译\PiUI\须知.md`，并在第一条工作记录中明确提及该文件；OpenCodeUI Task 源码和 `temp\pi-extensions\packages\pi-subagents` 真实插件语义是唯一基准。
> **强制前置阅读：** 开始本文件涉及的任何分析、计划、实现、测试或验收前，必须先完整阅读仓库根目录 `须知.md`。其中的 OpenCodeUI Task 原样迁移规则和 `temp/pi-extensions/packages/pi-subagents` 插件兼容语义是本任务不可覆盖的硬性约束。未阅读 `须知.md` 不得开始工作。
>
> 须知路径：`C:\Users\HEI\Desktop\辰林编译\PiUI\须知.md`；随后必须执行 `C:\Users\HEI\Desktop\辰林编译\PiUI\docs\PIUI_SUBAGENTS_EXECUTION_PLAN.md`
# PiUI `pi-subagents` 全工具展示与临时会话实施计划

> 目标：在第一阶段原生 Child Session 基础上，完整适配 `@narumitw/pi-subagents` 的所有子代理相关工具；保留每个工具的真实名称和生命周期，同时提供接近 OpenCodeUI 的 Task 视觉、逐代理展开、精确跳转和可恢复历史。
>
> 前置计划：`docs/PIUI_CHILD_SESSION_PLAN.md`
>
> 参考实现：`temp/OpenCodeUI`
>
> 研究对象：`temp/pi-extensions/packages/pi-subagents`
>
> 适用仓库：`PiUI`
>
> 计划状态：代码实施完成；真实 provider 六场景验收完成
>
> 设计原则：工具名称如实显示，代理执行单元独立投影；retained agent 绑定真实 native child session，ephemeral agent 使用只读投影 session；禁止通过把工具改名为 `task` 获得特殊 UI。

---

## 1. 背景与问题定义

第一阶段已经完成 `subagent_spawn` 到 PiUI 原生 child session 的 server/worker 基础，包括 session relation、独立 runtime、事件流、侧边栏投影和恢复。但当前工具展示仍存在以下缺口：

1. 前端专用 `TaskRenderer` 只在工具名严格等于 `task` 时启用。
2. `pi-subagents` 实际创建 retained agent 的工具名是 `subagent_spawn`，因此成功创建后仍落入普通 Input/Output 卡片。
3. `subagent_send` 会在已有 retained agent 上开始新一轮，但其工具卡片没有显示 agent badge 和原 session 跳转。
4. `subagent_consult` 会真实运行一个临时只读子代理，但因为 Pi 自身禁用 session persistence，PiUI 无法像 Task 一样展示完整工作过程。
5. 阻塞式 `subagent` 一次调用可能运行 single、parallel、chain、workflow、panel 和 aggregator，当前通用卡片无法逐个展示执行单元。
6. 如果只按工具名称硬编码 UI，未来 `pi-subagents` details 结构变化会直接破坏前端。

本计划解决的是“工具调用如何投影为一个或多个子代理展示项”，不重新设计第一阶段已经完成的 retained child runtime。

---

## 2. 最终产品行为

### 2.1 `subagent_spawn`

```text
Subagent Spawn                                     331ms
  └─ [explorer] Explore app directory                  ↗
       ├─ Prompt / context
       ├─ 实时 reasoning、工具调用和输出
       └─ Result
```

必须满足：

- 外层工具名称仍显示 `Subagent Spawn`。
- 内层使用 Task 视觉语言：展开箭头、agent badge、任务标题、状态、跳转按钮。
- 点击 agent badge 或右侧跳转按钮打开新建的 native child session。
- 点击任务标题或箭头只展开当前工具卡片。
- 运行中停止操作只 abort 对应 child session。
- 页面刷新和 server 重启后仍能通过精确 `sessionId` 打开同一 child session。

### 2.2 `subagent_send`

```text
Subagent Send                                      10ms
  └─ [fixer] Fix issue 657                            ↗
```

必须满足：

- 外层工具名称如实显示 `Subagent Send`，不能显示成 `Task` 或 `Subagent Spawn`。
- 内层显示被复用的 agent 名、当前 follow-up 任务和状态。
- 点击 agent badge 或右侧按钮打开该 agent 原有的 native child session。
- 不创建新的 child session，不增加 sidebar child 数量。
- 多次 `subagent_send` 必须全部指向最初 `subagent_spawn` 建立的同一 session。
- send 工具结果完成只表示 follow-up 已启动，不等价于子代理整轮已经完成；UI 状态需区分 tool-call settled 与 child turn running。

### 2.3 `subagent_consult`

```text
Subagent Consult                                  13.4s
  └─ [explorer · temporary] Explore directory
       ├─ read packages/app/...
       ├─ grep TaskRenderer ...
       ├─ assistant 分析
       └─ Result
```

必须满足：

- 外层名称如实显示 `Subagent Consult`。
- 使用 Task 样式展示 agent、任务、实时只读活动、模型、usage 和最终答案。
- 明确标记 `temporary` / `read-only`，不能让用户误认为是 retained agent。
- 第一阶段可只展示父工具结果中捕获的数据，不提供虚假跳转。
- 完整阶段由 PiUI 创建只读 ephemeral projection session；可以打开历史，但不能 prompt、steer 或被 `subagent_send` 复用。
- 默认持久保存一份投影历史，使 PiUI 重启后仍能查看；不复制 `pi-subagents` retained registry。

### 2.4 阻塞式 `subagent`

并行模式示例：

```text
Subagent · Parallel                               14.5s
  ├─ [explorer] Inspect API routes                   ↗
  ├─ [worker] Patch server lifecycle                 ↗
  ├─ [reviewer] Review regression risk               ↗
  └─ [aggregator] Synthesize results                  ↗
  Result
```

必须满足：

- 一次调用中的每个 `details.results[]` 独立显示。
- `details.aggregator` 作为独立执行单元显示。
- chain step、workflow node、panel reviewer、panel synthesis、verification agent 独立显示。
- 每个执行单元拥有稳定 key、独立状态、独立展开内容和独立可选 sessionId。
- 单个 worker 失败不能把其他成功 worker 折叠为一个总错误。
- 组级结果、调度决策和总 usage 放在独立 Result/Details 区域。

### 2.5 管理与查询工具

- `subagent_manage`、`subagent_mailbox`、`subagent_inspect` 保持普通工具卡片。
- 可以显示已有 agent badge 或关联信息，但不能表现为新建 Task。
- 只有存在准确 relation 时才提供“打开 agent”按钮。
- manage close 后 relation 的关闭状态要及时反映到 sidebar 和卡片。

---

## 3. 工具语义矩阵

| 工具 | 是否运行模型 | 是否新建 retained agent | 是否复用 agent | 执行单元数量 | 推荐 UI | 导航 |
|---|---:|---:|---:|---:|---|---|
| `subagent_spawn` | 是 | 是 | 否 | 1 | 工具头 + Task item | 新 child session |
| `subagent_send` | 是 | 否 | 是 | 1 | 工具头 + Task item | 原 child session |
| `subagent_consult` | 是 | 否 | 否 | 1 | 工具头 + temporary Task item | ephemeral projection，可选 |
| `subagent` single | 是 | 否 | 否 | 1 | 工具头 + Task item | ephemeral projection，可选 |
| `subagent` parallel | 是 | 否 | 否 | N + aggregator | 多 Task item | 每项独立 projection |
| `subagent` chain | 是 | 否 | 否 | N | 顺序 Task item | 每项独立 projection |
| `subagent` workflow | 是 | 否 | 否 | N + verifier | 依赖 Task item | 每项独立 projection |
| `subagent` panel | 是 | 否 | 否 | reviewers + synthesis | 分组 Task item | 每项独立 projection |
| `subagent_manage` | 否 | 否 | 管理 | 0 | 普通工具 | 已有 relation，可选 |
| `subagent_mailbox` | 否 | 否 | 消息队列 | 0 | 普通工具 | 已有 relation，可选 |
| `subagent_inspect` | 否 | 否 | 查询 | 0 | 普通工具 | 已有 relation，可选 |

---

## 4. OpenCodeUI 参考基线与差异

### 4.1 可复用行为

| OpenCodeUI 行为 | PiUI 等价目标 |
|---|---|
| Task 工具内显示 agent badge、任务名和跳转按钮 | 提取为可复用 `SubagentItem` |
| 每个并行 Task 独立展开 | `details.results[]` 每项独立渲染 |
| `metadata.sessionId` 精确导航 | presentation item 使用精确 `sessionId` |
| 子 session 使用普通聊天页面 | retained 和 projection 都复用现有 `PiChatPane` |
| sidebar 展示 child relation | retained relation 正常展示；projection 根据产品策略展示或仅从卡片进入 |

### 4.2 不能直接照搬的部分

- OpenCode 的 Task 工具语义与 `pi-subagents` 的七个工具并不一一对应。
- `subagent_send` 是工具调用加已有 agent 关联，不是新 Task 创建。
- `subagent_consult` 明确禁用 session persistence，必须由 PiUI 自己做只读投影。
- 阻塞式 `subagent` 一次调用可能包含多个子代理，不能只保存单个 `metadata.sessionId`。
- `pi-subagents` 原始 `details` 是第三方扩展协议，前端不应直接长期依赖其所有字段。

---

## 5. 目标领域模型

### 5.1 代理展示项

```ts
type PiSubagentPresentationV1 = {
  version: 1
  tool:
    | "subagent_spawn"
    | "subagent_send"
    | "subagent_consult"
    | "subagent"
    | "subagent_manage"
    | "subagent_mailbox"
    | "subagent_inspect"
  mode?: "single" | "parallel" | "chain" | "workflow" | "panel"
  items: PiSubagentPresentationItemV1[]
  summary?: PiSubagentPresentationSummaryV1
}

type PiSubagentPresentationItemV1 = {
  key: string
  role?: "worker" | "aggregator" | "reviewer" | "synthesis" | "verifier"
  agentId?: string
  taskPath?: string
  agent: string
  task?: string
  sessionId?: string
  sessionKind?: "retained" | "ephemeral-projection"
  reusable: boolean
  readOnly: boolean
  status: "pending" | "running" | "completed" | "error" | "cancelled"
  resultIndex?: number
  step?: number
  error?: string
}
```

设计约束：

- presentation 是 PiUI 私有的稳定投影，不替换原始 `details`。
- 原始 `details` 完整保留，以便升级、诊断和 fallback。
- 前端只从经过 schema guard 的 presentation 读取 session 关联。
- 未知版本不能猜测跳转，只回退到普通 Input/Output。

### 5.2 Child relation 扩展

第一计划中的 `ChildSessionRecord` 增加兼容字段：

```ts
type ChildSessionKind = "retained" | "ephemeral-projection"

type ChildSessionCapabilities = {
  prompt: boolean
  steer: boolean
  followUp: boolean
  abort: boolean
  history: boolean
}
```

新增字段：

- `kind`：默认 `retained`，旧记录缺失时按 retained 处理。
- `reusable`：retained 为 true，projection 为 false。
- `readOnly`：consult projection 为 true。
- `sourceToolCallId`：投影 session 与父工具调用的稳定关联。
- `sourceItemKey`：多代理执行单元的稳定关联。
- `capabilities`：server 权威控制可执行命令。
- `settledAt`：ephemeral 运行结束时间。
- `expiresAt`：仅可选缓存策略使用；默认持久投影不设置。

### 5.3 会话类型边界

**Retained child session**

- 由 `subagent_spawn` 建立。
- 与 `ManagedAgent.id` 一一映射。
- `subagent_send` 在同一 session 上产生新 turn。
- 允许 prompt/steer/follow-up，受 agent registry 状态约束。

**Ephemeral projection session**

- 由 consult 或阻塞式执行单元建立。
- 只保存 PiUI 展示所需的消息、工具活动和结果。
- 不注册为 retained agent。
- 完成后只读，不允许继续模型调用。
- 可由父工具卡片进入；是否出现在 sidebar 由配置决定。

---

## 6. 数据来源与提取规则

### 6.1 `subagent_spawn`

权威来源：

- 参数：`agent`、`taskName`、`task`、`cwd`。
- 结果：`details.agent.id`、`details.agent.taskPath`、agent 状态。
- PiUI adapter：`ensureSubagentSession()` 返回的 `sessionId`。

投影规则：

- `key = agent.id`。
- `sessionKind = retained`。
- `reusable = true`。
- `sessionId` 必须由 native child bridge 注入，不能由前端查“最新 child”。

### 6.2 `subagent_send`

权威来源：

- 参数：`agentId`、`task`。
- 结果：`details.agent.id`、`taskPath` 和状态。
- server relation store：`agentId -> retained sessionId`。

投影规则：

- 首选结果中的规范 agent id，参数 id/taskPath 仅用于查询。
- 查询失败时仍显示工具卡片和 agent 文本，但不显示跳转按钮。
- 不调用 `session.child.create`。
- 不修改 retained relation 的 `createdAt`。
- follow-up turn 的实际运行状态来自 child event stream，不仅依赖 send 工具结果。

### 6.3 `subagent_consult`

权威来源：

- 参数：`agent`、`task`、`cwd`、`thinkingLevel`。
- partial details：`progress.phase`、`recentActivity`、usage、actual model。
- final details：`child`、policy、cancelled、isError、truncated。
- `child.messages`：assistant text、tool call、tool result 的展示来源。

投影规则：

- `key = toolCallId + ":consult"`。
- `reusable = false`、`readOnly = true`。
- projection session 创建前不提供跳转。
- final result 中保留 policy 摘要，明确 extensions/session persistence 已禁用。

### 6.4 阻塞式 `subagent`

权威来源：

- `details.mode`。
- `details.results[]`。
- `details.aggregator`。
- workflow ledger、panel details、scheduler decisions 和 metrics。

稳定 key 规则：

1. workflow item 有稳定 id 时使用其 id。
2. chain 使用 `step + agent + resultIndex`。
3. panel reviewer 使用 reviewer id。
4. aggregator 使用固定后缀 `:aggregator`。
5. 其他情况使用 `toolCallId + resultIndex`，不得使用数组对象地址或随机 UUID。

---

## 7. 实施阶段总览

| 阶段 | 目标 | 主要产物 |
|---|---|---|
| P0 | 固化第三方工具契约 | fixtures、schema、版本化 presentation DTO |
| P1 | 重构前端 Task 视觉组件 | `SubagentItem`、兼容现有 `TaskRenderer` |
| P2 | 接入 spawn 专用展示 | `subagent_spawn` renderer、精确 session 导航 |
| P3 | 接入 send 复用关联 | agentId relation 查询、原 session 跳转 |
| P4 | consult 结果与实时活动展示 | progress/child renderer、无跳转 fallback |
| P5 | 阻塞式多代理拆分 | single/parallel/chain/workflow/panel item 列表 |
| P6 | ephemeral projection session | protocol、server store、worker ingestion、只读导航 |
| P7 | 恢复、权限与生命周期 | reconnect、restart、abort、settle、cleanup |
| P8 | 门禁与视觉验收 | 测试矩阵、截图场景、文档和发布检查 |

---

## 8. P0：契约、Fixtures 与 Schema

### 8.1 目标

在修改 UI 之前，固定当前 `pi-subagents` 各工具的真实参数、partial result 和 final result 形状，避免凭印象编码。

### 8.2 工作项

1. 为七个工具采集 sanitized fixtures。
2. 阻塞式 `subagent` 至少覆盖：single、parallel、chain、workflow、panel、aggregator。
3. consult 覆盖 starting、running、completed、cancelled、launch failure、truncated。
4. spawn/send 覆盖 agent id、taskPath、状态和兼容旧记录。
5. 在 protocol 或 worker adapter 层定义 presentation DTO 和 runtime guard。
6. 未识别字段保留 raw，不因第三方新增字段报错。
7. presentation 版本不支持时回退通用 renderer。

### 8.3 主要文件

- `packages/protocol/src/`
- `packages/pi-worker/src/extensions/pi-subagents-adapter.ts`
- `packages/pi-worker/src/extensions/pi-subagents-adapter.test.ts`
- 新增 fixture 目录，例如 `packages/pi-worker/src/extensions/fixtures/pi-subagents/`

### 8.4 验收

- 每种工具形状均有 fixture 测试。
- malformed details 不导致 worker 或 app 崩溃。
- `sessionId` 只接受字符串且来自受信 bridge 字段。
- 原始第三方 details 不被 presentation 转换破坏。

---

## 9. P1：前端可复用代理展示组件

### 9.1 目标

将现有 `TaskRenderer` 中的 Task header/body 拆成可复用组件，同时保持旧 `task` 工具完全兼容。

### 9.2 组件设计

```text
PiSubagentsRenderer
  ├─ Tool-specific summary
  ├─ SubagentItem[]
  │    ├─ SubagentItemHeader
  │    └─ SubagentItemBody
  └─ Group Result / Diagnostics
```

`SubagentItem` props 至少包括：

- `agent`
- `task`
- `status`
- `sessionId?`
- `sessionKind?`
- `reusable`
- `readOnly`
- `prompt?`
- `result?`
- `activity?`
- `usage?`
- `error?`

### 9.3 交互规则

- badge 和右侧图标负责导航。
- 标题和左侧箭头负责展开。
- 没有 `sessionId` 时 badge 为普通文本，不呈现可点击样式。
- temporary/read-only 使用次级标签，不与 agent 名混在一起。
- 运行中默认展开；用户手动折叠后尊重用户状态。
- 多 item 的展开状态必须使用 `partKey + item.key` 独立持久。

### 9.4 主要文件

- `packages/app/src/features/message/tools/renderers/TaskRenderer.tsx`
- 新增 `packages/app/src/features/message/tools/renderers/SubagentItem.tsx`
- 新增 `packages/app/src/features/message/tools/renderers/PiSubagentsRenderer.tsx`
- `packages/app/src/features/message/tools/renderers/index.ts`
- `packages/app/src/features/message/parts/ToolPartView.tsx`
- `packages/app/src/features/message/tools/registry.tsx`

### 9.5 验收

- 旧 `task` UI 无视觉和行为回归。
- `subagent_*` 不再依靠 `lowerTool === "task"`。
- 外层工具头仍由 `ToolPartView` 显示真实名称和耗时。
- 多 item 展开互不影响。

---

## 10. P2：`subagent_spawn` 展示接入

### 10.1 Worker

- 继续拦截 `subagent_spawn`。
- `ensureSubagentSession()` 成功后构建 presentation item。
- 同时保留兼容字段 `details.sessionId`，避免旧 Task 导航立即失效。
- adapter 必须幂等：同一 agent id 重试不能建立第二 child session。

### 10.2 App

- registry 精确匹配 `subagent_spawn` 并选择 `PiSubagentsRenderer`。
- 任务标题优先顺序：`taskName`、task 首行摘要、agent fallback。
- agent badge 使用实际 agent 名，不使用固定 `general`。
- stop 按钮调用精确 child session abort。

### 10.3 验收

- 截图中的 `Subagent Spawn` 普通 Output 卡片被 Task 式 item 替代。
- badge 和右侧按钮都能打开 child session。
- sidebar 同时出现同一个 child relation，且 sessionId 一致。
- refresh 后仍可从旧 tool result 跳转。

---

## 11. P3：`subagent_send` 复用会话关联

### 11.1 核心约束

`subagent_send` 不是新建 Task；它是一个真实工具调用，内部关联已有 retained agent。外层必须显示 `Subagent Send`。

### 11.2 Relation 查询

新增 server/host 能力之一：

```ts
resolveSubagentSession(parentSessionId, agentIdOrTaskPath): ChildSessionRecord | null
```

解析顺序：

1. 规范 agent id 精确匹配。
2. taskPath 精确匹配。
3. 不允许 fuzzy、后缀或“最新 child”匹配。
4. closed relation 默认不提供运行跳转；只读历史策略需单独定义。

### 11.3 Worker adapter

- 拦截 `subagent_send` 的 final result。
- 从 `details.agent.id` 获取规范 id。
- 向 server 查询已存在 relation。
- 将相同 `sessionId` 写入 presentation item。
- 查询失败不改变工具成功/失败结果，只省略跳转并记录诊断字段。

### 11.4 App 状态

- 工具调用 pending：显示“发送 follow-up”。
- 工具结果 settled：显示“follow-up 已启动”。
- child session 仍运行：agent item 保持 running 指示，可从 child relation/runtime state 订阅。
- child turn 完成：item 显示 completed，但外层工具耗时仍是 send 调用自身耗时。

### 11.5 验收

- send 前后 sidebar child 数量不变。
- spawn 和所有 send 卡片跳向同一 sessionId。
- send 外层名称始终为 `Subagent Send`。
- agent badge 和右侧跳转按钮均可点击。
- agentId 无法解析时不出现错误跳转。

---

## 12. P4：`subagent_consult` Task 式展示

### 12.1 第一阶段：父工具结果投影

不创建 session，直接用 consult details 展示：

- header：agent、task、temporary、read-only、状态。
- activity：`progress.recentActivity` 中的 read/grep/find/ls。
- model：actual provider/model 和 thinking level。
- usage：input/output/cache/context/turns/cost。
- body：`child.messages` 中 assistant text、tool calls 和 tool results。
- result：父工具 content 的最终答案。
- policy：effective tools、cwd boundary、resources、extensions disabled、session persistence disabled。

### 12.2 Partial update

- starting update 立即出现代理 item。
- running update 合并 activity，按稳定 activity id 或内容签名去重。
- recentActivity 是有界窗口，不能把窗口缩短误判为历史删除。
- UI 自己维护本次 tool call 的已见活动摘要，设定条目和字节上限。
- final result 到达后以 `child.messages` 作为完整权威数据，progress 只作补充。

### 12.3 无 session fallback

- 不显示跳转按钮。
- badge 不可点击。
- 显示 `temporary` 标签和说明。
- 历史随父 session tool result 恢复。

### 12.4 验收

- consult 不再只是 Input/Output 文本块。
- 运行中可看到只读工具活动。
- 重开父 session 后可展开查看最终 captured child work。
- 未建立 projection 前不会产生无效 sidebar 条目或跳转。

---

## 13. P5：阻塞式 `subagent` 多代理展示

### 13.1 Mode 映射

**single**

- 一个 `SubagentItem`。
- 组级 result 可省略重复内容。

**parallel**

- 每个 `results[]` 一个 item。
- aggregator 单独一个 item，role 为 `aggregator`。
- 显示成功数/总数和总 usage。

**chain**

- 按 step 顺序显示。
- 标注步骤编号。
- 前一步失败导致后续跳过时，显示 cancelled/skipped，不隐藏。

**workflow**

- 根据 ledger item id 建立稳定 item。
- 显示 dependency、waiting、running、verification、stale 状态。
- verifier 作为独立 item。

**panel**

- reviewer 独立 item。
- synthesis 独立 item。
- dissent、blocking objection 和 insufficient panel 不被聚合摘要吞掉。

### 13.2 消息展示

从每个 `SingleResult.messages` 提取：

- assistant text
- tool call 名和参数摘要
- tool result 输出摘要
- final output
- stderr/errorMessage
- stopReason/timeout/abort

不得在前端重新执行 Markdown/工具协议推断 session；这里只是展示第三方已返回的数据。

### 13.3 大数据限制

- 每 item 默认只渲染最后若干 activity，完整内容通过展开/全屏查看。
- 保留第三方 truncated 标记。
- 对 messages、stderr、artifact 和 raw diagnostics 设置独立字节预算。
- 多 item virtualization 仅在真实性能测试需要时加入，不预先复杂化。

### 13.4 验收

- 并行 8 worker + aggregator 可以逐项展开。
- 一个失败、其余成功时状态各自准确。
- chain 顺序稳定，partial update 不重排。
- workflow/panel 特有信息可访问，不降级为一段不可解释文本。

---

## 14. P6：Ephemeral Projection Session

### 14.1 选择结论

默认采用“持久化只读投影”，而不是纯内存缓存：

- 用户可在运行中进入查看。
- PiUI/server 重启后仍可读取历史。
- 只保存一份 PiUI session 文件和 relation，不复制 retained registry。
- projection 不可继续运行，因此不改变 consult/阻塞 agent 的 ephemeral 语义。

纯运行期缓存只作为配置或降级模式，不作为默认产品行为。

### 14.2 创建时机

- consult：收到 first starting partial 时创建。
- 阻塞式 subagent：某个 result 首次进入 running 且拥有稳定 item key 时创建。
- 创建操作以 `(parentSessionId, toolCallId, itemKey)` 幂等。
- final-only 结果也允许补建 projection，以便历史导航。

### 14.3 Session 写入

projection session 的 branch entries 来自 worker adapter 的投影事件：

- synthetic user entry：delegated task。
- assistant text entry：child assistant message。
- tool call/result entry：child activity。
- metadata entry：agent、policy、model、usage、source tool call。
- final state entry：completed/error/cancelled。

所有 synthetic entry 必须显式标注 source/projection，不能冒充由 native Pi session 直接产生的事件。

### 14.4 能力限制

server 对 projection session command 做权威拒绝：

| Command | Retained | Projection |
|---|---:|---:|
| open/history | 是 | 是 |
| prompt | 是 | 否 |
| steer/follow-up | 是 | 否 |
| abort while running | 是 | 是，转发到父工具调用 |
| abort after settled | 否/无操作 | 否/无操作 |
| fork | 按现有规则 | 默认否 |
| compact | 是 | 否 |
| delete/close | 是 | 是 |

### 14.5 Sidebar 策略

默认：

- retained child 正常显示在 sidebar。
- projection child 默认显示，但带 temporary/read-only 标记，并可由设置隐藏。
- settled projection 不显示活跃状态。
- closed/deleted projection 从关系投影移除，但父工具卡片仍能显示 captured result。

### 14.6 恢复

- relation store 持久化 kind/capabilities/source ids。
- server 重启后 projection 只恢复只读历史，不启动 runtime/model。
- 父工具仍运行但 worker 丢失时，projection 标记 interrupted/unavailable。
- 不尝试自动重跑 consult 或阻塞 agent。

---

## 15. P7：事件、生命周期与安全

### 15.1 事件

新增或扩展 child relation/runtime event：

- projection created
- projection updated
- projection settled
- projection interrupted
- relation closed/deleted

事件必须支持 reconnect 后 snapshot recovery，不能只依赖瞬时 delta。

### 15.2 Abort

- spawn/retained：abort child runtime。
- send：若该 follow-up turn 正运行，abort 同一 retained child 当前 turn。
- consult/projection：abort 父 session 中对应 tool call 的 AbortController。
- 多代理阻塞调用：单 item abort 只有第三方执行层支持定向 abort 时才暴露；否则只提供 abort 整组并清楚标注。

### 15.3 安全

- projection session 不得绕过 consult read-only policy。
- 前端 capability 仅用于禁用 UI，server 仍必须拒绝不允许的命令。
- 不允许浏览器直接读取 `pi-subagents` 状态文件。
- raw details 展示前进行文本和路径安全处理。
- 不把 secrets、环境变量或未授权资源写入 projection metadata。

### 15.4 清理

- retained close 继续沿用第一计划语义。
- projection close 只释放 PiUI relation/history，不调用 retained registry release。
- root session 删除时递归处理 retained 和 projection children。
- 失败的 projection 创建不能影响原工具调用结果。

---

## 16. P8：测试与验证矩阵

### 16.1 Protocol/DTO

- presentation v1 正常解析。
- 未知版本回退。
- malformed item、错误 sessionId、重复 key。
- retained/projection capability schema。
- 旧 ChildSessionRecord 缺少 kind 字段兼容。

### 16.2 Worker adapter

- spawn 注入精确 sessionId。
- spawn 幂等重试复用 relation。
- send 解析 agent id 和 taskPath，复用同一 sessionId。
- send relation 缺失时无错误跳转。
- consult partial/final presentation。
- blocking all modes 的 item 拆分和稳定 key。
- presentation 失败不破坏原工具结果。

### 16.3 Server

- agentId/taskPath relation 精确查询。
- projection create 幂等。
- projection entry 增量写入和去重。
- projection command capability 拒绝。
- restart 后只读恢复。
- root close/delete 递归处理。
- abort active consult 定向到正确父工具调用。

### 16.4 App

- `subagent_spawn` Task 式展示和双入口跳转。
- `subagent_send` 保留真实工具名并打开原 session。
- consult 无 session fallback。
- consult projection temporary/read-only UI。
- parallel/chain/workflow/panel 多 item。
- partial update 不重排、不丢展开状态。
- 单项错误与组级结果。
- sidebar retained/projection 标记和过滤。

### 16.5 恢复与并发

- WebSocket 断线重连。
- browser refresh。
- server restart。
- worker crash。
- 同一 retained agent 连续 send。
- 多个 spawn 并发。
- blocking parallel 最大任务数。
- consult abort 与 final result 竞态。

### 16.6 门禁命令

按仓库实际脚本执行：

- protocol 定向测试。
- pi-worker adapter/real loading 测试。
- server child-session/session-host 测试。
- app renderer/store/context 测试。
- `npm test`。
- `npm run typecheck`。
- `npm run build`。
- app lint。
- SDK conformance。
- `pi-subagents` Vitest lifecycle focused suite。

真实 provider 凭据场景保留为人工验收，不作为无凭据 CI 的必要条件。

---

## 17. 推荐提交边界

1. `test: capture pi-subagents tool result fixtures`
2. `feat(protocol): add subagent presentation contracts`
3. `refactor(app): extract reusable subagent item renderer`
4. `feat(app): render subagent spawn as navigable task item`
5. `feat(worker): link subagent send to retained child session`
6. `feat(app): render subagent send with retained agent navigation`
7. `feat(app): render consult progress and captured child work`
8. `feat(app): render blocking subagent execution items`
9. `feat(server): add ephemeral projection child sessions`
10. `feat(worker): stream ephemeral child projection entries`
11. `feat(app): navigate read-only projection sessions`
12. `test: cover subagent recovery and lifecycle matrix`
13. `docs: document full pi-subagents presentation support`

每个提交必须保持可构建；protocol 变更、server 支持和 app 消费不得长时间处于不兼容状态。

---

## 18. 实施顺序与依赖

```text
P0 契约与 fixtures
  ↓
P1 可复用 SubagentItem
  ↓
P2 spawn UI ──────────────┐
  ↓                       │
P3 send relation + UI     │
  ↓                       │
P4 consult captured UI    │
  ↓                       │
P5 blocking multi-agent UI│
  ↓                       │
P6 projection session ◀───┘
  ↓
P7 lifecycle/security
  ↓
P8 full verification
```

关键路径：

- P0/P1 是所有 UI 的基础。
- P2/P3 可先完成 retained agent 的正确产品行为。
- P4/P5 先使用 captured result，即使 P6 尚未完成也能显著改善展示。
- P6 在已有 UI 数据模型稳定后接入，避免先创建复杂临时 session 却没有可靠渲染。

---

## 19. 明确不做

- 不把所有 `subagent_*` 工具改名成 `task`。
- 不为每次 `subagent_send` 创建新 child session。
- 不把 consult projection 当成 retained agent。
- 不允许 projection session 继续 prompt 或 follow-up。
- 不按“最新 child”猜测 sessionId。
- 不把一组 parallel/workflow/panel 执行压成单个 sessionId。
- 不让前端直接依赖未验证的第三方 raw details。
- 不新增第二套完整聊天页面；仍复用现有 `PiChatPane`。
- 不为 projection 自动重跑已结束的 ephemeral 工作。

---

## 20. 完成定义

只有同时满足以下条件，第二阶段才算完成：

### 工具展示

- `subagent_spawn` 不再落入普通 Input/Output renderer。
- `subagent_send` 外层如实显示工具名，内层有 agent badge 和原 session 跳转。
- `subagent_consult` 使用 Task 视觉展示实时活动和最终工作记录。
- 阻塞式 `subagent` 的所有执行单元逐个展示。
- manage/mailbox/inspect 不被错误表现为新 Task。

### Session 语义

- retained agent 与 native child session 一一对应。
- send 永远复用原 retained session。
- consult/阻塞 agent 的 projection 明确只读、不可复用。
- 每个可导航 item 都持有精确 sessionId。
- refresh、断线和 server restart 后关系与历史可恢复。

### UI 与交互

- agent badge 和右侧按钮导航正确。
- 展开与导航点击区域互不冲突。
- 多 item 展开状态独立稳定。
- temporary/read-only/reusable 状态清晰可辨。
- 没有 sessionId 时绝不显示虚假跳转。

### 生命周期与安全

- abort 指向正确 retained child 或父工具调用。
- projection 禁止 prompt/steer/follow-up。
- root close/delete 正确处理所有 child kind。
- extension details 异常不会破坏主会话。

### 验证

- 定向测试、全量测试、typecheck、build、lint 和 SDK conformance 通过。
- `pi-subagents` focused lifecycle suite 通过。
- 使用 OpenCodeUI 参考截图完成 spawn、send、consult、parallel、workflow、panel 的人工视觉验收。

---

## 21. 计划执行记录

实施时在本节按阶段记录：

- 开始日期与提交号。
- 已完成工作项。
- 与原计划的偏差及原因。
- 测试命令与结果。
- 尚未完成的人工验收。

当前状态：第二阶段代码实施、自动化门禁、确定性六场景浏览器验收和真实 provider 六场景验收均已完成。

### 2026-08-21 执行记录

- P0：新增 version 1 presentation DTO、runtime guard 与协议测试，并保持第三方 raw details 原样保留。
- P1–P5：新增 `PiSubagentsRenderer` / `SubagentItem`，保留四个真实工具名，支持 retained/temporary item、逐项展开、活动、错误与精确 session 导航。
- P6：新增 durable projection relation、幂等 create/update host calls、只读 capability enforcement、历史 custom entries 与重启恢复。
- P7：projection `abort` 转发父工具 runtime；partial `onUpdate` 实时写入投影；worker crash 将运行中 projection 标记为 interrupted；根 session 递归关闭沿用 child relation store。
- P8：`npm run validate` 通过；protocol 17、worker 65、server 128、app 672 项测试通过；typecheck、lint、build 均通过。Vite 仅报告既有 large-chunk warning。
- 偏差：未增加独立 `session.projection.close`，复用已有 `session.child.close` / `session.close`，因为 projection 与 retained 已由 relation kind 和 capability 区分。
- 浏览器验收：应用内 Browser 使用真实 `ToolPartView`、真实 renderer 和 protocol v1 DTO 覆盖 spawn、send、consult、parallel、workflow、panel；三个专用外层标题均只出现一次，7 个场景区块渲染成功，temporary/read-only 标签存在，projection composer 为 disabled。临时验收入口已移除。
- 真实 provider 复核：单一 PiUI server + worker 下实际 prompt 成功调用 `subagent_consult`；registry 仅保留 PiUI inline adapter，工具结果包含 v1 `piuiPresentation`，并创建 completed projection。父会话 JSONL 与 `.piui-child-sessions.json` 均持久化，projection prompt 返回 `FORBIDDEN`。应用内 Browser 打开真实父会话后确认工具调用记录与 composer；由于实时 provider 返回内容和模型路由可能波动，spawn/send/blocking 六场景仍建议发布前人工复核。

- 真实 provider spawn/send：`subagent_spawn` 创建 retained child `01a0242e-2fd8-7bc8-9859-e45528632cab`，后续 `subagent_send` 复用同一精确 child session，relation 数保持 1，返回版本 `0.6.9`。
- 真实 provider blocking：parallel 返回 `2/2 succeeded`；workflow 完成 2 个 projection；panel 完成 2 个 reviewer projection 与 1 个 synthesis projection。所有 projection 的 `sourceItemKey` 去重检查结果为 `0`。
- 并发修复：真实 blocking partial update 与 final result 暴露了相同 `(parentSessionId, toolCallId, itemKey)` 的 create 竞态；`SessionHost` 增加 single-flight，重复并发 create 现在共享同一结果，定向测试覆盖 `Promise.all`。
- 浏览器验收：应用内 Browser 打开真实 retained 父会话，展开工具卡后确认 `Subagent Spawn`（`208ms`）和 `Subagent Send`（`77ms`）真实标题、explorer agent 内容及同一 agent UUID；真实 consult 会话此前已确认 `Subagent Consult` 与只读 projection。blocking 的 projection 数据与 relation store 已由 provider bridge 核验。
- retained 精确导航补验：点击 Spawn item 的 `Open root_package_name` 后，路由从父 session `01a0242d-b43c-73f7-8048-dac6bdeebe60` 精确切换到 child session `01a0242e-2fd8-7bc8-9859-e45528632cab`；child 页面历史与 composer 正常。截图：`C:\Users\HEI\AppData\Local\Temp\piui-retained-acceptance.png`。
- 最终门禁：single-flight 修复后重新执行 `npm run validate` 与 `git diff --check`，全部通过；typecheck、lint、全量测试和 build 均成功，仅有既有 Vite large-chunk warning。



- Send 导航补验：展开真实 `Subagent Send` 后出现 `explorer` badge 和 `Open root_package_name`，点击后同样精确进入 `01a0242e-2fd8-7bc8-9859-e45528632cab`，未创建新 child。真实 consult projection `01a02419-5da4-70ac-8828-970e9a7e8ce6` 页面发送按钮为 disabled，确认 projection UI 只读。
