> **相关任务强制入口：** 开始阅读、分析、计划、实现、测试、审查或验收前，必须先完整阅读 `C:\Users\HEI\Desktop\辰林编译\PiUI\须知.md`，并在第一条工作记录中明确提及该文件；OpenCodeUI Task 源码和 `temp\pi-extensions\packages\pi-subagents` 真实插件语义是唯一基准。
> **强制前置阅读：** 开始本文件涉及的任何分析、计划、实现、测试或验收前，必须先完整阅读仓库根目录 `须知.md`。其中的 OpenCodeUI Task 原样迁移规则和 `temp/pi-extensions/packages/pi-subagents` 插件兼容语义是本任务不可覆盖的硬性约束。未阅读 `须知.md` 不得开始工作。
>
> 须知路径：`C:\Users\HEI\Desktop\辰林编译\PiUI\须知.md`；随后必须执行 `C:\Users\HEI\Desktop\辰林编译\PiUI\docs\PIUI_SUBAGENTS_EXECUTION_PLAN.md`
# PiUI 原生 Child Session 实施计划

> 目标：按照 OpenCodeUI 的真实子会话模型，把 `pi-subagents` 接入 PiUI 原生 Session 管道；不制作独立的子代理聊天界面，直接复用 PiUI 当前主会话的 `PiChatPane`、消息时间线、工具渲染器、输入框、侧边栏和事件流。
>
> 参考实现：`temp/OpenCodeUI`
>
> 研究对象：`temp/pi-extensions/packages/pi-subagents`
>
> 适用仓库：`PiUI`
>
> 计划状态：C1-C8 已实施并通过仓库内自动门禁；真实凭据 provider 仅保留为人工验收
>
> 设计原则：先建立真实 native child session，再接 UI；禁止先做 `SubagentChatPane`、`SubagentMessageRenderer` 或只显示 completion 文本的伪接入。

---

## 1. 最终产品行为

用户在主会话中触发子代理后，PiUI 的表现必须接近 OpenCodeUI：

```text
主 Session
  ├─ 主消息与工具调用
  └─ Task 工具
       └─ metadata.sessionId = child Session ID

侧边栏
  └─ 主 Session
       └─ 子 Session

点击子 Session
  └─ 仍然进入现有 PiChatPane
       ├─ 现有消息历史
       ├─ 现有 assistant 流式消息
       ├─ 现有 reasoning
       ├─ 现有工具调用与实时输出
       ├─ 现有停止/steer/follow-up
       └─ 现有输入框
```

### 1.1 必须满足

- 子代理是真实的 Pi native session，不是前端虚拟详情对象。
- 每个子代理拥有独立的 `sessionId`。
- 子代理拥有 `parentId`，可建立父子树。
- 子代理消息可通过现有 session branch/history API 读取。
- 子代理事件使用现有 `pi.event` 通道和 `AgentSessionEvent` 语义。
- 主模型的每个 Task 必须绑定精确的 child `sessionId`，不能按“最新子 session”猜测。
- 用户打开子代理时使用现有 `PiChatPane`，不新增聊天页面。
- 用户在子代理页面发送消息时，沿用现有 session prompt command。
- 停止 Task 时只停止对应 child session，不误杀父会话或兄弟子会话。
- 子代理的权限请求、问题请求、工具输出和错误可以回到现有 UI。
- 页面刷新、WebSocket 断线和服务重启后，子会话关系和历史可恢复。

### 1.2 明确不做

- 不新增 `SubagentChatPane`。
- 不新增独立的子代理消息模型和第二套渲染管线。
- 不让浏览器直接调用 `AgentSession.prompt()`、`session.steer()` 或启动子进程。
- 不让浏览器直接读取 `pi-subagents-state/*.json`。
- 不把完整 retained-agent registry 当成前端聊天消息源。
- 不通过 parent session 的“最新子代理”推断 Task 对应关系。
- 不用 `pi-subagent-completion` custom message 替代真实 child session。

---

## 2. OpenCodeUI 参考基线

以下文件是本计划的行为基准，不要求逐行复制，但每个行为都必须在 PiUI 中有等价实现。

| OpenCodeUI 文件 | 参考行为 | PiUI 目标 |
|---|---|---|
| `temp/OpenCodeUI/src/api/session.ts` | `session.create({ parentID })`、`session.abort()`、`session.children()` | 在 PiUI session command 中增加 child session 原生操作。 |
| `temp/OpenCodeUI/src/api/message.ts` | `session.messages({ sessionID })`、`session.prompt()`、`session.promptAsync()` | 子会话复用现有 PiUI message/command 管道。 |
| `temp/OpenCodeUI/src/store/childSessionStore.ts` | `parentID -> child IDs`、状态、祖先/后代查询 | 在 app 增加轻量关系投影，不复制消息。 |
| `temp/OpenCodeUI/src/hooks/useGlobalEvents.ts` | `session.created/updated/idle/error` 登记子会话和状态 | 在 PiUI `eventStream.ts` 处理 child metadata 与关系更新。 |
| `temp/OpenCodeUI/src/features/message/tools/renderers/TaskRenderer.tsx` | 只信任 `metadata.sessionId`；点击导航；按 child ID abort | PiUI `TaskRenderer.tsx` 完成同样的精确绑定。 |
| `temp/OpenCodeUI/src/features/chat/sidebar/SessionChildrenSlot.tsx` | 使用普通 `SessionListItem` 显示 child sessions | PiUI 复用现有 `SessionChildrenSlot` 与普通会话导航。 |
| `temp/OpenCodeUI/src/contexts/SessionNavigationContext.tsx` | child 直接导航到普通 session route | PiUI 继续导航到现有 `PiChatPane`。 |

OpenCodeUI 的关键事实：

1. child session 的真实身份由后端创建并持久化。
2. `parentID` 是 session 元数据的一部分，而非前端推断。
3. Task 的 `metadata.sessionId` 是 tool-call 到 child session 的稳定关联。
4. 子会话的消息、工具调用、权限和状态仍然走普通 session API/event。
5. 前端 `childSessionStore` 只保存关系和摘要，不替代普通消息 store。

---

## 3. 当前 PiUI 相关目录基线

### 3.1 Protocol

目录：`packages/protocol/src`

重点文件：

- `packages/protocol/src/commands.ts`：核心 session command 参数和结果。
- `packages/protocol/src/pi-command-specs.ts`：session command catalog、scope、队列和参数 schema。
- `packages/protocol/src/envelope.ts`：WebSocket envelope、stream、cursor、event channel 和 replay/resync。
- `packages/protocol/src/registry.ts`：runtime/session capability 和 registry snapshot。
- `packages/protocol/src/index.ts`：公共导出。

### 3.2 Server

目录：`packages/server/src/pi`

重点文件：

- `packages/server/src/pi/session-host.ts`：SessionHost、session runtime、command 路由、Pi event 发布。
- `packages/server/src/pi/session-registry.ts`：session catalog、打开/恢复/列表和 session identity。
- `packages/server/src/pi/session-executor.ts`：每个 session 的串行 command executor、幂等和 crash epoch。
- `packages/server/src/pi/worker-client.ts`：Pi worker IPC、事件接收和命令转发。
- `packages/server/src/pi/supervisor.ts`：worker 生命周期和 runtime lease。
- `packages/server/src/event-hub.ts`：事件发布、订阅、cursor/replay。

### 3.3 Pi Worker

目录：`packages/pi-worker/src`

重点文件：

- `packages/pi-worker/src/sdk-host.ts`：worker SDK host 与 runtime 创建入口。`packages/pi-worker/src/runtime/real-session.ts`：真实 AgentSession、SessionManager、原生 event/branch/state 实现。
- `packages/pi-worker/src/worker-command-scheduler.ts`：worker 内命令队列与串行化。
- `packages/pi-worker/src/ipc.ts`：worker command/event/host-call envelope。`packages/pi-worker/src/runtime.ts`：SessionRuntime 与 PiEventMeta 抽象。
- `packages/pi-worker/src/index.ts`：worker 入口和导出。

实际实施前必须用 `rg --files packages/pi-worker/src` 确认上述协议文件的最终名称；如果协议集中在其他文件，不得复制第二份定义。

### 3.4 App

目录：`packages/app/src`

重点文件：

- `packages/app/src/pi/domain/index.ts`：session、branch、message、tool execution 类型。
- `packages/app/src/pi/transport/index.ts`：HTTP session command/client。
- `packages/app/src/pi/controllers/index.ts`：面向 UI 的命令封装。
- `packages/app/src/pi/eventStream.ts`：Pi event WebSocket 消费和状态更新。
- `packages/app/src/pi/piSessionIndex.ts`：session index/list projection。
- `packages/app/src/pi/state/piSessionStateStore.ts`：session runtime state。
- `packages/app/src/pi/state/piBranchStore.ts`：branch/history/live message。
- `packages/app/src/pi/sessionHierarchy.ts`：session tree/hierarchy projection。
- `packages/app/src/features/message/tools/renderers/TaskRenderer.tsx`：Task 工具卡片和 child 导航入口。
- `packages/app/src/features/chat/sidebar/SessionChildrenSlot.tsx`：父会话下的 child session 列表。
- `packages/app/src/features/chat/sidebar/FolderRecentList.tsx`：侧边栏会话列表集成。
- `packages/app/src/features/pi-chat/PiChatPane.tsx`：必须复用的主聊天页面。
- `packages/app/src/contexts/SessionNavigationContext.tsx`：统一 session 导航。

---

## 4. 目标领域模型

### 4.1 Native child session

Protocol 中增加可序列化且版本化的 child session 字段；字段应并入已有 session 类型或其明确扩展，不另造一套平行 session ID。

```ts
export type PiSessionParent = {
  parentSessionId: string
  rootSessionId: string
  depth: number
  taskPath?: string
}

export type PiChildSessionMetadata = {
  agentId?: string
  agentName?: string
  transport?: 'subprocess' | 'in-process' | 'rpc' | 'auto'
  state?: 'starting' | 'running' | 'idle' | 'completed' | 'blocked' | 'needs-input' | 'failed' | 'closed'
  parent?: PiSessionParent
}
```

注意：

- `native sessionId` 是 PiUI 路由和 branch API 的唯一前端身份。
- `agentId` 是 `pi-subagents` retained registry 身份，两者必须建立后端映射。
- `sdkSessionId` 如果与 native session ID 不同，只能作为后端 transport metadata，不能直接暴露为前端路由 ID。
- parent/root/depth/taskPath 是可选扩展，但 `parentSessionId` 对 child session 必须存在。

### 4.2 Child relation projection

新增文件建议：

```text
packages/app/src/pi/childSessionStore.ts
packages/app/src/pi/childSessionStore.test.ts
```

store 只保存：

```ts
export interface ChildSessionInfo {
  id: string
  parentId: string
  rootId: string
  title?: string
  agent?: string
  status: 'running' | 'idle' | 'error'
  createdAt: number
  updatedAt?: number
}
```

至少提供：

- `registerChildSession(session)`。
- `updateChildSession(id, updates)`。
- `removeChildSession(id)`。
- `getChildSessionIds(parentId)`。
- `getChildSessions(parentId)`。
- `getSessionInfo(id)`。
- `isChildOf(id, parentId, recursive)`。
- `getSessionAndDescendants(id)`。
- `markIdle(id)`、`markError(id)`。
- `clearSession(id)`、`clearAll()`。

不能把 `messages`、`entries`、`tool results` 放入此 store；这些继续由现有 Pi branch/state store 负责。

### 4.3 Tool metadata contract

主模型调用 `subagent`/`subagent_spawn` 后，对应 tool call/result 必须含有：

```ts
export type SubagentToolMetadata = {
  sessionId: string
  agentId?: string
  parentSessionId: string
  taskPath?: string
  transport?: string
}
```

`TaskRenderer` 只使用：

```ts
const targetSessionId = metadata?.sessionId
```

不得通过：

- 最近创建 session；
- agent 名称；
- 时间戳；
- 当前 parent 的最后一个 child；
- tool result 数组顺序；

推断对应关系。

---

## 5. 实施阶段总览

| 阶段 | 名称 | 主要目录 | 结果 |
|---|---|---|---|
| C0 | 契约和 SDK 核对 | `docs/`、`packages/protocol/src` | 锁定 child session 数据和 Pi SDK 映射，不写 UI。 |
| C1 | Pi worker 原生 child session | `packages/pi-worker/src` | worker 可以创建、打开、prompt、abort child native session。 |
| C2 | Server session tree 和命令 | `packages/server/src/pi`、`packages/protocol/src` | child session 可被列出、查询、发送消息、停止和恢复。 |
| C3 | Pi event/history 转发 | `packages/pi-worker/src`、`packages/server/src/pi` | child 使用普通 Pi event、branch、state、message 协议。 |
| C4 | `pi-subagents` 绑定 | `temp/pi-extensions/packages/pi-subagents` 或其正式集成位置 | AgentRegistry 的 agentId 与 native sessionId 稳定绑定。 |
| C5 | App 关系投影和 Task 关联 | `packages/app/src/pi`、`features/message` | Task 精确打开/停止 child，侧边栏显示 children。 |
| C6 | 复用主 Chat UI | `packages/app/src/features/pi-chat`、transport/controllers | child 直接使用 `PiChatPane` 和普通输入框。 |
| C7 | 权限、恢复、并发和安全 | 全链路 | child 在真实生命周期中可用且不会串线。 |
| C8 | Conformance 和发布门禁 | `test/`、各 package tests、`docs/` | 具备 OpenCodeUI 行为等价的自动验收。 |

---

## 6. C0：契约和 SDK 核对

### 目标

在任何代码修改前锁定：

- Pi SDK 创建 child session 的真实 API。
- child session 是否使用普通 `SessionManager`/session file。
- worker 是否能够为同一 root 创建多个 child runtime。
- event envelope 是否能携带 child session identity。
- PiUI session list、branch、state、prompt、abort 是否都能按 child sessionId 工作。
- `pi-subagents` 当前 transport 的实际接口和可注入点。

### 调查文件

```text
packages/pi-worker/src/sdk-host.ts
packages/server/src/pi/session-host.ts
packages/server/src/pi/session-registry.ts
packages/server/src/pi/worker-client.ts
temp/pi-extensions/packages/pi-subagents/src/in-process-transport.ts
temp/pi-extensions/packages/pi-subagents/src/rpc-transport.ts
temp/pi-extensions/packages/pi-subagents/src/registry.ts
temp/pi-extensions/packages/pi-subagents/src/stateful-registration.ts
```

### 输出文件

```text
docs/ADR-0003-native-child-session.md
docs/PI_CHILD_SESSION_API_MATRIX.md
```

### C0 验收

- 明确 native sessionId、agentId、sdkSessionId 的关系。
- 明确 child session 的 session file、恢复和 worker lease 方案。
- 明确采用“PiUI-owned child session factory”还是“server adapter 包装现有 transport”。
- 没有未验证的 `unknown` 协议字段进入实现。
- 明确哪些 OpenCodeUI 行为可直接复用，哪些是 Pi SDK 不存在的语义。

---

## 7. C1：Pi Worker 原生 Child Session

### 目标

让 worker 内部创建的 child session 具备普通 Pi session 的生命周期，而不是仅存在于 `SessionManager.inMemory()` 的不可导航对象。

### 具体改动范围

#### `packages/pi-worker/src/sdk-host.ts` 与 `packages/pi-worker/src/runtime/real-session.ts`

增加或扩展：

- `createChildSession`：接收 `parentSessionId`、cwd、title、agent/model/tools 配置。
- `openChildSession`：根据 native sessionId 恢复 child runtime。
- `disposeChildSession`：释放 child runtime 和 transport。
- `promptChildSession`：转发用户或 root agent 的 prompt。
- `steerChildSession`：转发运行中 steer。
- `abortChildSession`：只终止目标 child。
- `subscribeChildSession`：将 child SDK event 接入现有 worker event pipeline。
- `listChildSessions`：返回 child metadata。

#### `packages/pi-worker/src/worker-command-scheduler.ts`

- 增加 child session command 的串行化 key。
- 同一个 child session 禁止并发 prompt，除非命令明确是 steer。
- root session 与 child session 使用独立 queue，但共享 workspace/trust 校验。
- 每个 child 命令带 generation、commandId 和 parent session identity。

#### worker IPC 类型文件

增加判别联合命令：

```text
child_session_create
child_session_open
child_session_prompt
child_session_steer
child_session_abort
child_session_dispose
child_session_list
```

增加事件 metadata：

```ts
{
  sessionId: nativeChildSessionId,
  parentSessionId,
  rootSessionId,
  agentId?,
  taskPath?,
  sequence,
  generation
}
```

### C1 测试

```text
packages/pi-worker/src/sdk-host.test.ts
packages/pi-worker/src/worker-command-scheduler.test.ts
packages/pi-worker/src/child-session.test.ts
```

覆盖：

- 一个 root 创建两个 child，事件不串线。
- child prompt/abort 不影响 root。
- child session 可恢复并保留 history。
- 同一个 child 并发 prompt 被串行化。
- child 关闭后不能接受新 prompt。
- worker 崩溃时 child command 返回明确错误。

---

## 8. C2：Server Session Tree 和 Command API

### 目标

让 PiUI server 把 child session 当成普通 session 管理，并对浏览器提供与普通 session 一致的命令边界。

### `packages/protocol/src`

#### `packages/protocol/src/commands.ts`

增加：

- `session.children` 查询参数/结果。
- `session.child.create` 参数/结果。
- `session.child.prompt` 参数/结果，或复用普通 `session.prompt` 并允许 child ID。
- `session.child.abort`，或复用普通 `session.abort`。
- `session.child.close`。
- `session.child.inspect`。

优先复用普通 session command；只有 child 专属字段才增加 child command。

#### `packages/protocol/src/pi-command-specs.ts`

为每个命令声明：

- `scope: session`。
- queue 类型。
- 是否 idempotent。
- 参数 schema。
- 错误代码。
- 是否要求 parent/root session 存在。

#### `packages/protocol/src/registry.ts`

扩展 session descriptor：

```ts
parentSessionId?: string
rootSessionId?: string
childCount?: number
agentId?: string
```

#### `packages/protocol/src/envelope.ts`

为 `sessions.updated`、`pi.event` 或等价 event envelope 增加 child metadata，但不另建第二套聊天事件格式。

### `packages/server/src/pi/session-registry.ts`

- 保存 `parentSessionId -> children` 索引。
- 支持根/子 session 查询。
- child 删除时检查 descendants。
- session 重启后从 native session metadata 恢复关系。
- 防止跨 workspace 或跨 root 错误访问 child。

### `packages/server/src/pi/session-host.ts`

- 允许 child session attach/open。
- 将 child worker event 发布到 child session channel。
- 处理 child session close、abort、runtime crash。
- 为 Task metadata 提供稳定 native child sessionId。
- 关闭 root 时按策略终止或保留 descendants，策略必须显式记录。

### `packages/server/src/pi/session-executor.ts`

- 复用现有幂等 command record。
- child command 的 fingerprint 必须包含 `parentSessionId`、`agentId`、generation。
- 防止同一个 command ID 被重放到另一个 child。

### C2 API 测试

```text
packages/server/src/pi/session-registry.test.ts
packages/server/src/pi/session-host.test.ts
packages/server/src/pi/session-executor.test.ts
packages/protocol/src/*.test.ts
```

覆盖：

- 创建 child 返回稳定 ID 和 parent/root。
- children 查询只返回目标 parent 的 child。
- 深层 child 可查询完整 ancestry。
- child prompt/abort/close 路由正确。
- root 删除、child 删除、subtree 删除行为明确。
- 非法 parent、跨 cwd、跨 root 请求被拒绝。

---

## 9. C3：Pi Event、History 和 Runtime State 转发

### 目标

让 child session 使用 PiUI 当前主会话消费的同一套数据：

- native branch page。
- session state。
- live message。
- tool execution output。
- event cursor/replay。

### `packages/pi-worker/src/sdk-host.ts`

对 child SDK/RPC 事件做最小必要 envelope 处理：

- 保持原始 `AgentSessionEvent` 字段。
- 注入 native child `sessionId`。
- 注入 `parentSessionId`、`rootSessionId`、`agentId`、`taskPath`。
- 为 child tool call 生成全局唯一 `toolCallId`。
- 生成单调 `sequence`。

不得把所有 child message 重新序列化为普通文本；工具参数、partial result、tool result、image/details/patch 等原生 JSON 必须保留。

### `packages/server/src/pi/session-host.ts`

- child event 走现有 `routeSessionEvent`。
- 发布 channel 使用 child native session ID。
- child event 纳入现有 event hub cursor/replay。
- worker 重连后发送 child snapshot/head/state，保证前端可恢复。

### `packages/app/src/pi/eventStream.ts`

增加 child metadata 消费：

- `session.created`/`session.updated` 时登记关系。
- `agent_start` -> child running。
- `agent_settled`/`agent_end` -> child idle。
- error/termination -> child error。
- child event 仍然写入对应 `sessionId` 的 branch/live/tool store。

不新增第二个 child event stream。

### `packages/app/src/pi/domain/index.ts`

- 扩展 session metadata 类型。
- 保持 `PiToolExecution`、`PiLiveMessage`、`PiCustomMessageItem` 的普通语义。
- 只有确实用于前端关系和状态的 child metadata 才类型化；raw native event 仍保持兼容扩展。

### C3 测试

```text
packages/server/src/event-hub.test.ts
packages/server/src/pi/session-host.test.ts
packages/app/src/pi/eventStream.test.ts
packages/app/src/pi/branchMerge.test.ts
packages/app/src/pi/state/piBranchStore.test.ts
```

覆盖：

- child message streaming。
- child tool start/update/end。
- 多 child 并行事件隔离。
- reconnect/replay 后 branch 与 live message 不重复。
- toolCallId 不冲突。
- child event 完成后历史可读取。

---

## 10. C4：`pi-subagents` AgentRegistry 绑定 Native Session

### 目标

保留 `pi-subagents` 的 retained-agent、transport、预算、邮箱和工作流能力，但让它的执行对象绑定到 PiUI native child session。

### 研究/改动目录

```text
temp/pi-extensions/packages/pi-subagents/src/registry.ts
temp/pi-extensions/packages/pi-subagents/src/registry-types.ts
temp/pi-extensions/packages/pi-subagents/src/stateful-registration.ts
temp/pi-extensions/packages/pi-subagents/src/in-process-transport.ts
temp/pi-extensions/packages/pi-subagents/src/rpc-transport.ts
temp/pi-extensions/packages/pi-subagents/src/subprocess-transport.ts
temp/pi-extensions/packages/pi-subagents/src/create-stateful-transport.ts
temp/pi-extensions/packages/pi-subagents/src/transport.ts
```

正式接入时优先把 adapter/factory 放在 PiUI 的 server/worker 层；不要长期直接修改被 `.gitignore` 的临时副本而不建立正式依赖边界。

### 建议接口

```ts
export interface PiUiChildSessionFactory {
  create(input: {
    parentSessionId: string
    rootSessionId: string
    agentId: string
    agentName: string
    cwd: string
    title?: string
    model?: string
    thinkingLevel?: string
    tools?: string[]
  }): Promise<PiUiChildSessionHandle>
}

export interface PiUiChildSessionHandle {
  sessionId: string
  prompt(text: string): Promise<void>
  steer(text: string): Promise<void>
  abort(): Promise<void>
  dispose(): Promise<void>
}
```

### `ManagedAgent` 映射

```text
ManagedAgent.id             -> agentId
ManagedAgent.parentId       -> parent agent / native parent session mapping
ManagedAgent.rootId         -> root session mapping
ManagedAgent.taskPath       -> task metadata / session metadata
ManagedAgent.state           -> native session activity/status
ManagedAgent.cwd             -> child session cwd
ManagedAgent.agent           -> session agent label
ManagedAgent.telemetry       -> runtime inspection metadata
```

### Tool metadata

在 `subagent`、`subagent_spawn` 的工具结果中写入：

```json
{
  "sessionId": "native-child-session-id",
  "agentId": "managed-agent-id",
  "parentSessionId": "native-parent-session-id",
  "taskPath": "/root/explorer",
  "transport": "rpc"
}
```

### C4 测试

```text
temp/pi-extensions/packages/pi-subagents/test/stateful-session-lifecycle.test.ts
temp/pi-extensions/packages/pi-subagents/test/stateful-tool-registration.test.ts
temp/pi-extensions/packages/pi-subagents/test/subagent-workflow-execution.test.ts
packages/server/src/pi/subagent-session-bridge.test.ts
```

覆盖：

- spawn 返回 native session ID。
- follow-up 使用同一个 child session。
- 多次 spawn 的 metadata 精确对应各自 Task。
- interrupt 只影响目标 child。
- close 释放 registry 和 native runtime。
- persisted agent 恢复后重新绑定 child session。

---

## 11. C5：App Child Relation 和 TaskRenderer

### 目标

让 PiUI 前端具备 OpenCodeUI 同等的 child relation 投影，但不建立第二套聊天数据源。

### 新增文件

```text
packages/app/src/pi/childSessionStore.ts
packages/app/src/pi/childSessionStore.test.ts
```

### 修改文件

#### `packages/app/src/pi/domain/index.ts`

增加 child parent/root/agent metadata 类型。

#### `packages/app/src/pi/eventStream.ts`

处理：

- child session created/updated/deleted。
- child idle/error。
- parent/root relation。
- child metadata 更新。

#### `packages/app/src/pi/sessionHierarchy.ts`

- 将 `parentSessionId` 纳入树节点计算。
- 保持现有 root session 列表行为。
- child 可以作为 parent 的嵌套节点。
- 深层 descendant 能正确展开和导航。

#### `packages/app/src/pi/piSessionIndex.ts`

- 保存 child session descriptor。
- root 列表是否隐藏 child 必须通过明确字段/selector 决定，不要丢弃 child。
- child 直接打开时可以按 ID 获取完整 session info。

#### `packages/app/src/features/message/tools/renderers/TaskRenderer.tsx`

对齐 OpenCodeUI：

- 从 tool `metadata.sessionId` 读取 child ID。
- 点击标题/外链使用 `navigateToSession(childId, directory)`。
- Stop 使用 child ID 调用现有 abort command。
- 并行 Task 不使用 latest-child fallback。
- 内嵌预览从普通 Pi branch/message store 读取 child session。
- 运行中自动刷新/展开沿用现有 disclosure 逻辑。

#### `packages/app/src/features/chat/sidebar/SessionChildrenSlot.tsx`

- 使用 child relation store 或 session index 的 children selector。
- 继续复用普通 session list item。
- 不新增独立 child list item，除非仅添加 agent/status metadata。

#### `packages/app/src/features/chat/sidebar/FolderRecentList.tsx`

- root session 列表和 children 展开行为对齐 OpenCodeUI。
- child 不重复出现在 root recent list，除非用户直接搜索或固定。

#### `packages/app/src/features/pi-chat/PiChatPane.tsx`

原则上不新增子代理分支。

只验证：

- `sessionId=childId` 可以正常加载。
- 输入框发送到 child。
- stop/steer/follow-up 使用当前 child ID。
- header/title/cwd 从 child session metadata 正常读取。

### C5 测试

```text
packages/app/src/pi/childSessionStore.test.ts
packages/app/src/pi/sessionHierarchy.test.ts
packages/app/src/pi/piSessionIndex.test.ts
packages/app/src/features/message/tools/renderers/TaskRenderer.test.tsx
packages/app/src/features/chat/sidebar/SessionChildrenSlot.test.tsx
packages/app/src/features/pi-chat/PiChatPane.test.tsx
```

覆盖：

- parent-child 登记和清理。
- 深层 children。
- 两个并行 Task 精确绑定不同 child。
- 点击 Task 打开普通 PiChatPane。
- child 输入框发送消息。
- child stop 不影响 parent/sibling。
- child 内嵌预览加载普通消息历史。

---

## 12. C6：复用主会话 Prompt、Tool 和 Control Lane

### 目标

证明用户打开 child 后完全使用主会话的交互管道。

### `packages/app/src/pi/transport/index.ts`

确认以下函数支持任意 native child session ID，不添加 child 专用 HTTP client：

- `sendPiPrompt` 或当前 prompt 函数。
- `steerPi`。
- `followUpPi`。
- `abortPi`。
- `waitPiForIdle`。
- `fetchPiSessionState`。
- `fetchPiBranch`。
- `fetchPiSessionInfo`。

如果当前类型把 session ID 限定为 root session，改为通用 `PiSessionId`，不要新建 `sendSubagentMessage` 与主 prompt 分叉。

### `packages/app/src/pi/controllers/index.ts`

- 所有现有 controller 接受 child native ID。
- command response/error 使用同一 `CommandRecord`。
- generation/sequence 仍由 server/worker 校验。
- abort/steer/follow-up 不允许浏览器绕过 session executor。

### `packages/app/src/features/pi-chat/PiChatPane.tsx`

- 当前 session ID 直接作为 prompt target。
- 不根据是否 child 改变消息渲染器。
- child 的 user message、assistant message、tool result、reasoning 进入普通 timeline。

### C6 验收

- 用户从侧边栏打开 child。
- 输入普通文本，child 实际收到 prompt。
- child 调用 read/grep/bash/edit 时现有 renderer 正常显示。
- 用户可以 stop、steer、follow-up。
- 用户切回 parent 后 parent 状态不被 child 覆盖。

---

## 13. C7：权限、问题、恢复和安全

### 13.1 权限与问题

涉及文件：

```text
packages/pi-worker/src/sdk-host.ts
packages/server/src/pi/session-host.ts
packages/protocol/src/envelope.ts
packages/app/src/pi/eventStream.ts
packages/app/src/features/pi-chat/*permission*
packages/app/src/features/pi-chat/*question*
```

要求：

- child permission/question 事件携带 child native session ID。
- 当前正在打开 child 时，在 child 页面显示。
- 当前打开 parent 时，按现有 notification/pending 机制提示。
- 回复必须路由回原 child session。
- child 权限不能冒用 parent 权限上下文。
- trust/cwd/workspace 校验仍在 worker/server 执行。

### 13.2 生命周期

涉及文件：

```text
packages/server/src/pi/session-host.ts
packages/server/src/pi/session-registry.ts
packages/server/src/pi/supervisor.ts
packages/server/src/pi/worker-client.ts
temp/pi-extensions/packages/pi-subagents/src/persistence.ts
temp/pi-extensions/packages/pi-subagents/src/completion-delivery.ts
```

必须明确：

- root session shutdown 时 child 是 interrupt、close 还是 detached。
- child runtime crash 后状态是 failed/stale 还是自动恢复。
- persisted retained agent 如何重新绑定 native child session。
- completion 是写入 child history、parent custom entry，还是两者都写。
- generation 变化后旧 child event 不得覆盖新 turn。

### 13.3 安全

- 浏览器只能通过已认证 session command 操作 child。
- child ID 必须绑定 root/workspace/owner，不能跨 root 猜测。
- `agentId` 和 native `sessionId` 都要服务端校验。
- child cwd、project trust、工具 capability 不能由前端决定。
- child event payload、message、tool output 需要沿用现有大小限制。
- RPC/subprocess descendants 必须按 `pi-subagents/AGENTS.md` 的生命周期规则清理。

### C7 测试

```text
packages/server/src/pi/session-host.test.ts
packages/server/src/pi/worker-client.test.ts
packages/server/src/http.test.ts
packages/app/src/pi/eventStream.test.ts
temp/pi-extensions/packages/pi-subagents/test/stateful-trust.test.ts
temp/pi-extensions/packages/pi-subagents/test/runner-process-termination.test.ts
temp/pi-extensions/packages/pi-subagents/test/completion-delivery.test.ts
```

---

## 14. C8：Conformance、文档与发布门禁

### 必须新增/更新文档

```text
docs/ADR-0003-native-child-session.md
docs/PI_CHILD_SESSION_API_MATRIX.md
docs/PI_UI_INTEGRATION.md
docs/PIUI_MASTER_PLAN.md
docs/RUNTIME_LIFECYCLE.md
docs/pi-subagents-integration-research.md
```

更新内容：

- Session 能力矩阵增加 native child session、parent/root、children、child prompt/abort。
- 事件矩阵增加 child session metadata 和 replay。
- 运行时生命周期增加 root/child shutdown、crash、rebind。
- 主计划增加 C0-C8 状态，不把 child UI 标成新 UI 功能。

### 验收命令

以仓库实际 scripts 为准，至少执行：

```text
npm test
npm run build
npm run typecheck
npm run conformance:sdk
```

并执行针对性测试：

```text
packages/protocol child session tests
packages/server session host/registry/executor tests
packages/pi-worker child session/event tests
packages/app child store/event/task/sidebar/PiChatPane tests
pi-subagents lifecycle/transport/completion tests
```

### 发布门禁

只有同时满足以下条件才能标记完成：

- 两个并行 child Task 的事件、工具输出、metadata 不串线。
- child 可以从侧边栏进入普通 `PiChatPane`。
- child 可以使用普通输入框发送 prompt。
- child 可以显示完整 message/tool/reasoning/streaming。
- child 可以 stop/steer/follow-up。
- child history 在刷新和重连后恢复。
- child parent/root tree 在刷新后恢复。
- permission/question 可正确回复到 child。
- root shutdown、child crash、RPC close、subprocess termination 有明确结果。
- 没有独立的 SubagentChatPane 或第二套聊天渲染链。
- 真实 Pi SDK + faux provider 无网络集成测试通过。
- 现有 root session 功能不回归。

---

## 15. 推荐实现顺序和提交边界

### Commit 1：契约与 ADR

```text
docs/ADR-0003-native-child-session.md
docs/PI_CHILD_SESSION_API_MATRIX.md
packages/protocol/src/*（仅类型/测试）
```

### Commit 2：worker child runtime

```text
packages/pi-worker/src/*
packages/pi-worker/src/*test*
```

### Commit 3：server session tree/command

```text
packages/protocol/src/commands.ts
packages/protocol/src/pi-command-specs.ts
packages/protocol/src/registry.ts
packages/server/src/pi/session-registry.ts
packages/server/src/pi/session-host.ts
packages/server/src/pi/session-executor.ts
```

### Commit 4：event/history replay

```text
packages/pi-worker/src/sdk-host.ts
packages/server/src/pi/worker-client.ts
packages/server/src/event-hub.ts
packages/app/src/pi/eventStream.ts
packages/app/src/pi/domain/index.ts
```

### Commit 5：pi-subagents binding

```text
packages/server/src/pi/subagents/*
temp/pi-extensions/packages/pi-subagents/src/*（仅在正式集成边界明确后）
```

### Commit 6：app relationship projection

```text
packages/app/src/pi/childSessionStore.ts
packages/app/src/pi/childSessionStore.test.ts
packages/app/src/pi/sessionHierarchy.ts
packages/app/src/pi/piSessionIndex.ts
packages/app/src/features/chat/sidebar/SessionChildrenSlot.tsx
packages/app/src/features/chat/sidebar/FolderRecentList.tsx
```

### Commit 7：Task and normal Chat reuse

```text
packages/app/src/features/message/tools/renderers/TaskRenderer.tsx
packages/app/src/features/message/tools/renderers/TaskRenderer.test.tsx
packages/app/src/features/pi-chat/PiChatPane.tsx（只做 child compatibility）
packages/app/src/pi/transport/index.ts
packages/app/src/pi/controllers/index.ts
```

### Commit 8：security/recovery/conformance

```text
packages/server/src/pi/*test*
packages/pi-worker/src/*test*
packages/app/src/**/*test*
docs/*
```

每个 commit 必须保持可编译、可测试；不得把新 UI 和后端 child runtime 混在同一个不可回滚提交中。

---

## 16. 完成定义

本计划完成不是“Task 卡片显示了一个 agent 名称”，而是完成以下闭环：

```text
主模型 subagent_spawn
  -> pi-subagents AgentRegistry
  -> PiUI native child session
  -> child AgentSession / RPC runtime
  -> PiUI standard event stream
  -> standard branch/history/state
  -> existing TaskRenderer/sidebar/PiChatPane
  -> user prompt/steer/abort
  -> same child session
```

如果任何一环仍然依赖：

- latest-child 推断；
- custom completion 文本替代 child history；
- 前端自行维护消息副本；
- 独立子代理聊天页面；
- 未经 SessionExecutor 的直接 SDK 调用；

则只能标记为“部分接入”，不能声称已实现 OpenCodeUI 一致的 native child session。


## 2026-08-20 Implementation Status

- C1/C2 native child runtime、sidecar relation store、独立 lease、targeted close/abort 已完成。
- C4 pi-subagents adapter 已接入：spawn 返回精确 details.sessionId，stateful turn/delivery/release/abort 通过 server host-call bridge 路由。
- C5 app relation projection 已接入：refresh/reconnect recovery、实时 child event、现有 sidebar children slot 和普通 PiChatPane 导航。
- C6/C7 已补齐：真实 extension loading、普通 child control lane、root shutdown、closing race、retained child restart rebind；权限/question 沿用现有 child session event stream。
- 验证：server 127/127；pi-worker 62/62；app 665/665；app focused child store/context tests 通过；build、typecheck、SDK conformance 通过。
- C8 仓库内门禁已通过：API diff 已核对、fixture/faux-provider 测试矩阵、build/typecheck/lint/conformance 已通过；pi-subagents lifecycle focused suite 已通过 24 项、2 项按平台跳过；仅真实凭据 provider 人工验收不在自动门禁内。
