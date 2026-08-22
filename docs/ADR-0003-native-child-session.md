> **相关任务强制入口：** 开始阅读、分析、计划、实现、测试、审查或验收前，必须先完整阅读 `C:\Users\HEI\Desktop\辰林编译\PiUI\须知.md`，并在第一条工作记录中明确提及该文件；OpenCodeUI Task 源码和 `temp\pi-extensions\packages\pi-subagents` 真实插件语义是唯一基准。
> **强制前置阅读：** 开始本文件涉及的任何分析、计划、实现、测试或验收前，必须先完整阅读仓库根目录 `须知.md`。其中的 OpenCodeUI Task 原样迁移规则和 `temp/pi-extensions/packages/pi-subagents` 插件兼容语义是本任务不可覆盖的硬性约束。未阅读 `须知.md` 不得开始工作。
>
> 须知路径：`C:\Users\HEI\Desktop\辰林编译\PiUI\须知.md`；随后必须执行 `C:\Users\HEI\Desktop\辰林编译\PiUI\docs\PIUI_SUBAGENTS_EXECUTION_PLAN.md`
# ADR-0003：PiUI 原生 Child Session

- 状态：Accepted for C0 contract; implementation pending
- 日期：2026-08-20
- 范围：PiUI 与 `pi-subagents` 的原生子会话契约
- 相关文档：`docs/PIUI_CHILD_SESSION_PLAN.md`、`docs/pi-subagents-integration-research.md`

## 1. 背景

PiUI 需要把 `pi-subagents` 的每个 retained agent 表达为可导航、可恢复、可继续发送消息的真实 Pi 会话，而不是只在父会话中渲染一段 completion 文本。`temp/OpenCodeUI` 提供了产品基线：子会话由后端创建，带有父子关系；Task 结果保存精确的 child session ID；消息、状态、停止和导航仍使用普通 session 管道。

当前 PiUI 已具备复用基础，但尚未实现 child session 本身：

- worker 的 `RealPiSession.open()` 可按 session file 创建或恢复 Pi runtime，并暴露 native `sessionId`、branch、entries、state、prompt、steer、follow-up 和 abort。
- server 的 `SessionRuntimeRegistry` 按 native session ID 和 session file 做 attach/open single-flight；`SessionHost` 已负责 session open、runtime lease、命令转发和事件发布。
- protocol 的 runtime command catalog 已有普通 prompt/steer/followUp/sendUserMessage/abort，以及 `state.get`、`entries.get`、`branch.get`、`tree.get`。
- app 的 event stream 已按 session stream 维护 cursor，并将 Pi event 刷新到 branch/live/tool/state store。
- `pi-subagents` 的 `ManagedAgent.id`、parent/root/taskPath、turn 状态、transport 和持久化属于 agent registry 领域；它们还没有自动获得 PiUI native session 身份。

因此 C0 只锁定身份、创建边界、复用规则和验证状态，不宣称 C1-C8 已完成。

## 2. 决策

### 2.1 身份模型

| 名称 | 所有者 | 含义 | 是否进入 PiUI 前端路由/branch API |
|---|---|---|---|
| `native sessionId` | PiUI session host/worker | Pi `SessionManager` 的真实会话 ID；对应持久化 session file 和一个 runtime attach key | 是，唯一会话身份 |
| `agentId` | `pi-subagents` `AgentRegistry` | retained agent 的 durable、不透明 registry ID；用于 send/manage/persistence | 否；只作为受校验的关联元数据 |
| `sdkSessionId` | Pi SDK/transport（若未来暴露） | SDK 或 transport 内部的会话句柄；可能等于 native ID，也可能不同 | 否；不能成为第二套路由 ID |

规则如下：

1. child 的 `native sessionId` 由 PiUI-owned factory 创建并持久化；所有导航、历史、事件、prompt 和 abort 都以它为目标。
2. factory 建立 `agentId ↔ native sessionId` 的服务端映射，并在每次 mutation 同时校验 parent、root、owner 和 cwd。
3. `sdkSessionId` 只允许留在 worker/transport 的内部 metadata；在 SDK 尚未证实其语义前，不加入公开 protocol DTO，也不让前端拼接或猜测它。
4. child 必须有 `parentSessionId`；`rootSessionId`、`depth`、`taskPath` 是关系投影和审计字段。父子关系来自服务端 metadata，不通过“最新 child”推断。

### 2.2 采用 PiUI-owned child session factory

采用 **PiUI-owned child session factory**，而不是让 server 只包装现有 `pi-subagents` transport。

factory 的职责是：校验 parent/root/cwd 和 agent 配置；生成或选择 child session file；通过 PiUI worker/session host 创建真实 Pi runtime；返回 `sessionId` 和受控的普通 session 操作句柄；建立并持久化 `agentId ↔ sessionId` 映射；将 child 的 Pi event、history、state 和 runtime lease 纳入现有 PiUI 管道；并在 close、crash、恢复和重复 spawn 时保持映射与资源一致。

建议边界（不是当前已存在的接口）：

```ts
interface PiUiChildSessionFactory {
  create(input: {
    parentSessionId: string
    rootSessionId: string
    agentId: string
    cwd: string
    title?: string
    model?: string
    thinkingLevel?: string
    tools?: string[]
  }): Promise<{ sessionId: string; parentSessionId: string; rootSessionId: string }>
}
```

factory 不复制 `PiChatPane`、消息 store 或 transport client。它也不允许浏览器直接创建 `AgentSession`、启动子进程或读取 `pi-subagents-state` 文件。

### 2.3 复用事件、历史和命令

child 是普通 Pi session 的一个受约束实例：

- **事件**：child event 使用现有 `pi.event`/event hub channel，并在 envelope 中带 native `sessionId` 及 child metadata；使用现有 cursor/replay。不得新增第二条 child-only event stream。
- **历史**：child history 使用现有 `entries.get`/`branch.get`/`tree.get` 和 session file。child relation store 只保存关系、摘要和状态，不复制 messages、entries 或 tool results。
- **命令**：复用现有 `session.prompt`、`steer`、`followUp`、`sendUserMessage`、`abort`、`state.get`、`entries.get`、`branch.get`。只有 child 专属关系或 registry mutation 才新增命令。
- **UI**：导航到 child 后复用普通 `PiChatPane`、输入框、工具 renderer、权限/问题处理和 sidebar session item；不创建 `SubagentChatPane`。
- **停止语义**：Task stop 必须按精确 child `sessionId` abort，只影响目标 child；`agentId` 的 interrupt/close 由后端映射到该 child 后执行。

## 3. 后果

正面结果：PiUI 不会维护第二套聊天数据模型；普通 session 的 replay、历史分页、命令幂等和 UI 能力可以直接覆盖 child。`pi-subagents` 仍保留 retained agent、transport、预算、邮箱、workflow 和 completion 语义，但这些是后端领域状态，不替代 Pi history。

代价和风险：需要实现跨 worker/runtime 的 child factory、session tree 元数据、映射持久化、恢复重绑、并发隔离和安全校验；Pi SDK 的 child creation、session file parent metadata 和多 runtime lease 仍需实测。没有这些证据前，不能声称已实现 OpenCodeUI 等价能力。

## 4. 已验证与待验证

### 已验证（静态代码/实现基线）

- PiUI worker 真实 session 以 `runtime.session.sessionId`/`SessionManager.getSessionId()` 作为 native ID，并可通过 session file reopen。
- `RealPiSession` 已提供 prompt、steer、followUp、sendUserMessage、abort，以及 branch/entries/state/tree 读取。
- PiUI 已有 per-session event epoch/sequence、server runtime registry、命令 executor 和 app event cursor/replay 基础。
- OpenCodeUI 的 `session.create({ parentID })`、`session.children()`、普通 message API、Task metadata 导航和 child sidebar 是可复用的行为模式。
- `pi-subagents` 已有 `ManagedAgent` retained registry、transport（in-process/RPC/subprocess）、生命周期、持久化和 completion；这些不等于 native Pi child session。

### 待验证（C1 之前必须有测试/SDK 实证）

- 当前绑定的 Pi SDK 是否公开支持“从 parent 创建持久化 child session”，以及真实的 `SessionManager`/runtime factory 参数和 session header 字段。
- 多个 child 是否能在同一 root/cwd 下并行运行且各自拥有独立 session file、worker lease、event sequence 和 tool call ID。
- child 的 parent/root metadata 是否由 SDK 持久化，还是必须由 PiUI registry 单独持久化；重启后如何原子恢复映射。
- `sdkSessionId` 是否存在、是否等同 native ID；在证据出现前保持内部未知值。
- child event 是否能完整保留 partial message、tool args/result、image/details/patch，并经断线 replay 不重复。
- persisted retained agent 如何重新绑定 child；spawn 幂等、follow-up、interrupt、close、crash cleanup 和 subtree close 的精确语义。
- parent/cwd/owner/agentId/sessionId 的服务端授权、跨 root 拒绝和 worker lease 释放。

## 5. 实施门禁

C0 文档完成不代表代码已实现。C1 开始前应至少补齐：child factory 的最小接口、session file 策略、映射持久化格式、event metadata schema、普通命令复用测试和 native SDK capability probe。若 SDK 不支持原生持久化 child，必须记录替代方案及其与本 ADR 的偏差，而不能把 transport session 伪装成 native session。

## 6. 2026-08-20 Implementation Note

The implemented C1/C2 foundation confirms that Pi SDK 0.84.2 creates independent durable sessions but does not persist parent-aware child metadata.
PiUI therefore owns an atomic `.piui-child-sessions.json` sidecar in the Pi session directory.
The server commands `session.child.create`, `session.children`, `session.child.get`, and `session.child.close` create, recover, query, and terminate child runtimes while ordinary session commands remain unchanged.
Each child keeps an independent worker runtime lease and session file; `native sessionId` is the public identity, `agentId` is durable association metadata, and no separate `sdkSessionId` is exposed.
Child `pi.event` envelopes retain the ordinary session stream and add `meta.child` with `agentId`, `parentSessionId`, and `rootSessionId` when the relation is known.
The `pi-subagents` package bridge that invokes this factory at `subagent_spawn` remains a separate C4 integration gate and is not claimed complete by this note.


### 2026-08-20 C6-C8 implementation evidence

- The real Pi SDK runtime loads the patched `@narumitw/pi-subagents@2.0.2` extension and registers `subagent_spawn` through the normal extension loader.
- Retained agent rebind is idempotent: after host restart, an existing active relation reopens its persisted child session file before returning the same native `sessionId`.
- Root close recursively aborts/disposes direct child runtimes and marks their sidecar relations closed. Reopen during close is rejected with `RUNTIME_CLOSING`.
- Child permission/question requests use the ordinary extension UI event path, keyed by the originating child session stream.
- The focused pi-subagents lifecycle suite passes 24 tests with 2 platform skips. Real-credential provider acceptance remains manual and is not part of the offline automated gate.
