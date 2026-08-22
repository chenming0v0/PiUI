> **相关任务强制入口：** 开始阅读、分析、计划、实现、测试、审查或验收前，必须先完整阅读 `C:\Users\HEI\Desktop\辰林编译\PiUI\须知.md`，并在第一条工作记录中明确提及该文件；OpenCodeUI Task 源码和 `temp\pi-extensions\packages\pi-subagents` 真实插件语义是唯一基准。
> **强制前置阅读：** 开始本文件涉及的任何分析、计划、实现、测试或验收前，必须先完整阅读仓库根目录 `须知.md`。其中的 OpenCodeUI Task 原样迁移规则和 `temp/pi-extensions/packages/pi-subagents` 插件兼容语义是本任务不可覆盖的硬性约束。未阅读 `须知.md` 不得开始工作。
>
> 须知路径：`C:\Users\HEI\Desktop\辰林编译\PiUI\须知.md`；随后必须执行 `C:\Users\HEI\Desktop\辰林编译\PiUI\docs\PIUI_SUBAGENTS_EXECUTION_PLAN.md`
# pi-subagents 接入 PiUI 研究报告

- 研究对象：`temp/pi-extensions/packages/pi-subagents`
- 包版本：`@narumitw/pi-subagents` `2.0.2`
- 研究日期：2026-08-20
- 目标：为 PiUI 接入隔离子代理、持久化 retained agents、工作流和子代理可视化提供技术依据。

## 1. 结论摘要

这不是一个单纯的“调用另一个 Pi 进程”的 runner，而是一套完整的 Pi Extension 运行时：

1. **阻塞委派**：一次工具调用内执行 single、parallel、chain、workflow、panel 五种模式。
2. **有状态委派**：通过 `subagent_spawn` 创建可复用的 retained agent，后续用 `subagent_send`、`subagent_manage`、`subagent_mailbox` 操作。
3. **多种传输**：兼容 subprocess；可选 in-process SDK；可选持久 RPC；`auto` 根据 agent 能力选择传输。
4. **状态与通信**：`AgentRegistry` 管理生命周期、树关系、turn 历史、邮箱和 completion；`AgentPersistence` 将状态持久化到用户 agent 目录。
5. **执行治理**：能力声明、工具权限、cwd 信任策略、turn/tool-call/timeout 预算、重试、hedging、工作区 worktree、工作流依赖和验证收据共同组成执行合同。
6. **UI 不是附加层**：扩展本身提供工具行、completion custom message、设置菜单和 inspection 输出；PiUI 需要将这些语义转换为浏览器端的领域状态，而不是只显示工具 JSON。

**建议**：先接入“阻塞 `subagent` + 结果详情渲染”，再接入“stateful registry 查询和操作”，最后再做 RPC 实时事件、workflow/panel 专用 UI。不要第一阶段直接复制全部 100+ 个源码文件。

## 2. 源码结构与入口

入口链路：

```text
src/index.ts
  -> src/subagents-extension.ts
      -> blocking: src/execution.ts -> src/runner.ts
      -> stateful: src/stateful-registration.ts -> src/registry.ts
      -> inspection: src/inspect-registration.ts -> src/inspect.ts
      -> consultation: src/consult-registration.ts -> src/consult.ts
      -> settings/config: src/settings-reader.ts, src/config-registration.ts
```

关键文件：

| 文件 | 责任 |
|---|---|
| `src/subagents-extension.ts` | Pi 扩展入口；注册 renderer、session 生命周期、阻塞工具、stateful 工具和设置菜单。 |
| `src/params.ts` | `subagent` 工具的 TypeBox 参数合同，包含五种模式及预算/验证字段。 |
| `src/execution.ts` | 编排器；并行调度、chain fan-in、workflow ledger、panel barrier、重试、超时和验证。 |
| `src/runner.ts` | 单个子代理执行与结果收集；定义 `SingleResult`、`SubagentDetails`。 |
| `src/registry.ts` | retained agent 的内存注册表、树关系、生命周期、turn、邮箱、完成队列。 |
| `src/registry-types.ts` | `ManagedAgent`、`AgentTurn`、`AgentMailboxMessage`、inspection 领域类型。 |
| `src/persistence.ts` | 每个 owner 的 JSON 状态存储、版本校验、过期清理、大小限制和安全写入。 |
| `src/transport.ts` | `SubagentTransport` 抽象。 |
| `src/subprocess-transport.ts` | 兼容路径：启动独立 Pi 子进程。 |
| `src/in-process-transport.ts` | 使用 Pi public SDK 的可复用子会话。 |
| `src/rpc-transport.ts` | 每个 active retained agent 一个隔离 Pi RPC 进程。 |
| `src/transport-types.ts` | `pi-subagents:v1`、传输进度、usage、timing、telemetry 类型。 |
| `src/completion-delivery.ts` | detached completion 的 next-turn/auto-resume 投递和去重。 |
| `src/completion-render.ts` | `pi-subagent-completion` custom message renderer。 |
| `src/workspace.ts` | worktree 工作区创建、归属和清理。 |
| `src/agents/catalog.ts` | built-in/custom agent 发现与能力目录。 |
| `src/verified-execution-*`、`src/workflow-*`、`src/panel-*` | 验证收据、依赖工作流和多审阅 panel。 |

## 3. 能力模型

### 3.1 阻塞工具 `subagent`

`subagents-extension.ts` 注册名为 `subagent` 的工具。参数核心字段：

- `agent`、`task`：single 模式。
- `tasks: [{ agent, task, cwd, timeoutMs, thinkingLevel, ... }]`：parallel 模式。
- `tasks` 加 `previous`/chain 语义：chain 模式。
- `workflow` 任务项：`id`、`dependsOn`、`readPaths`、`writePaths`、`ownershipKeys`、`acceptanceCriteria`、`verifierFor`、能力/工具要求和 artifact 版本。
- `panel`/preset：多 reviewer、证据收集、synthesis 和 cleanup。
- 通用合同：`timeoutMs`、`idleTimeoutMs`、`maxTurns`、`maxToolCalls`、`thinkingLevel`、`retryPolicy`、`hedgeAfterMs`、`resultFormat`、`contract`。

结果为 `SubagentDetails`：`mode`、`results[]`，可选 `aggregator`、`workflow`、`schedulerDecisions`、`metrics`、`panel`。每个 `SingleResult` 同时包含最终文本、消息数组、stderr、usage、模型实际解析结果、活动摘要、超时/终止、策略审计、结构化结果、执行计划和 capability grant。

### 3.2 Stateful 工具

| 工具 | 语义 |
|---|---|
| `subagent_spawn` | 创建 retained agent，并立即执行首个 turn；支持 parent、root、depth、taskPath、context、cwd、workspace、transport、预算和幂等 key。 |
| `subagent_send` | 向既有 agent 发送后续任务；可覆盖本次 turn 的预算，支持 steer/follow-up 等投递。 |
| `subagent_manage` | `list`、`inspect`、`interrupt`、`close`，可操作单个 agent 或整个 subtree。 |
| `subagent_mailbox` | 不启动 turn 地发送/读取有界邮箱；读取默认确认消息。 |
| `subagent_inspect` | 只读 inspection，不启动 child、不读取邮箱正文、不改变状态。 |
| `subagent_consult` | 同步、临时、只读子代理；默认只允许 `read`、`grep`、`find`、`ls`。 |

`ManagedAgent` 是 PiUI 最值得直接建模的对象：它拥有不透明 durable `id`、session-scoped `taskPath`、`agent`、`parentId`、`rootId`、`depth`、`children`、生命周期状态、当前任务/run/generation、turn 历史、pending completions、mailbox、context 摘要、workspace、execution plan、capability grant、semantic snapshot、termination 和 telemetry。

生命周期状态：

```text
starting -> running -> idle -> running
                         -> completed / blocked / needs-input / abstained
任何活动态 -> interrupted / failed / stale / closed
```

`closed` 是终态；interrupt 不等于 close，agent 仍可复用。PiUI 必须区分这两者。

## 4. 传输与运行流程

### 4.1 Subprocess

`runner.ts` 通过 Pi invocation 启动 `pi --mode json -p --no-session`，用 bounded JSONL decoder 解析 stdout；stderr 独立收集。超时/abort 后先停止进程组，持续等待 stdout/stderr 关闭，再 snapshot detached 状态，避免子进程或后代持有管道。

### 4.2 In-process

`in-process-transport.ts` 使用 Pi public SDK 创建 child `AgentSession`，每个 retained agent 保留一个可复用 session。优点是低启动成本和事件直接可观测；缺点是强耦合 Pi SDK、资源隔离和崩溃边界较弱。

### 4.3 RPC

`rpc-transport.ts` 为 active agent 保持独立 Pi RPC 子进程，通过 `pi-subagents:v1` 生命周期元数据传递 agent identity、run/generation 和 transport telemetry。事件被捕获为 progress：`running`、`retrying`、`compacting`、`finalizing`、`settled`、`failed`，同时记录 provider/model、usage、timing 和终止信息。

### 4.4 Auto 路由

`stateful-config.ts`/`create-stateful-transport.ts` 的默认策略是：

- 只读 built-in agent：in-process。
- 写能力 built-in agent：RPC。
- custom agent：兼容 subprocess 路径。

接入 PiUI 时必须把“请求的 transport”和“实际 transport”都展示出来，否则调试时无法解释行为差异。

## 5. 持久化、完成投递与通信

### 5.1 持久化

`AgentPersistence` 默认写入 Pi agent 目录下的 `pi-subagents-state/<sha256(owner).slice(0,24)>.json`：

- state version 当前为 3。
- 默认 retention 30 天，最大 agent 数由 stateful limits 控制。
- 文件上限 5 MiB；超限优先淘汰无 pending completion 的 root，再裁剪历史/context。
- 保存使用临时文件 + rename，并串行化 mutation queue。
- 读取失败会 quarantine 文件并返回空状态。
- 文本会经过 `redactPrivateText`；文件权限为 `0600`。

PiUI 不应把该 JSON 当作前端唯一数据库。推荐后端 worker 启动时恢复并通过 `registry.snapshot`/自定义 API 投影；前端只缓存可丢失的查询结果。

### 5.2 Completion

completion 有 `completionId`、`recipientId`/`recipientPath`、`runId`、`generation`、task、output、error、createdAt。投递策略：

- `next-turn`：保持队列，下一次 root turn 读取。
- `auto-resume`：root 空闲时唤醒新 turn。
- 非唤醒 detached completion 使用 `deliverAs: "steer"` 且不设置 `triggerTurn`。
- 只有确实需要唤醒 idle root 时才 `triggerTurn: true`。
- 通过 protocol/generation/completionId 去重，防止重复恢复。

PiUI 应把“完成已产生”“已排队”“已送达 root”“已触发恢复”作为不同状态，而不是简单显示 completed。

### 5.3 Peer/mailbox

保留子代理之间可通过 `subagent_peer_send`/`subagent_peer_list` 通信；根侧也有 `subagent_mailbox`。消息带 id、sender、recipient、正文、createdAt、readAt、deduplicationKey、completionId。正文有界且私密文本会脱敏。

## 6. 工作流与验证

workflow 不是简单 Promise.all：

1. 先建立 task graph 并校验 cycle、重复 id 和 declared scope conflict。
2. 依赖满足后由 scheduler admission；同时考虑并发、成本、延迟、能力、工具和 verification role。
3. 每个 WorkItem 持久化状态、attempt、artifact provenance 和版本。
4. 上游 artifact 版本变化会使旧结果 stale，避免下游消费过期产物。
5. `verifierFor` 指向直接依赖任务；验证通过需要当前 exact-tree verification receipt。
6. 有 integration owner 的任务承担最终合并/验收职责。
7. 全局 deadline 到期时不再启动排队任务，子任务获得剩余预算。

panel 则要求至少两个独立 reviewer，保留 evidence、failure、blocker、dissent，并在 minimum-valid-review barrier 后执行一次有预算的 synthesis。

PiUI 第一版应至少显示：依赖状态、等待原因、attempt、artifact 版本、验证结果、阻塞意见；否则 workflow 看起来会像普通并行任务，用户无法理解为什么没有继续执行。

## 7. PiUI 当前接入基线

当前 PiUI 已经具备几个有利条件：

- `packages/app/src/pi/transport/index.ts` 已有 session command 封装、`sendPiCustomMessage`、`appendPiCustomEntry`。
- `packages/app/src/pi/eventStream.ts` 已消费 Pi session event，并处理 `tool_execution_start/update/end`。
- `packages/app/src/pi/domain/index.ts` 已有 `PiToolExecution`、`PiCustomMessageItem` 和 forward-compatible `details?: unknown`。
- `packages/protocol/src/pi-command-specs.ts` 已支持扩展命令、custom message/entry 和 registry 查询。
- `features/message/tools/registry.tsx` 已有工具 renderer 注册机制。
- `TaskRenderer.tsx` 已能显示 agent、description、status、stop、打开 session，但 `SubSessionView` 明确是 placeholder，且注释表明 task 工具目前不会出现在 Pi timeline。

因此当前 UI 只能可靠地显示“工具调用外壳”，还不能表达 retained agent 树、实时 telemetry、mailbox、completion queue、workflow/panel 领域状态。

## 8. 推荐接入架构

### 阶段 A：兼容显示层

目标是无需改变子代理核心执行逻辑即可看见结果：

1. 在 PiUI protocol 增加稳定的 `SubagentDetails` 领域 DTO，禁止前端依赖任意深层 `unknown`。
2. 扩展 `PiToolExecution`/tool result 归一化，识别工具名 `subagent`、`subagent_consult` 和四个 stateful 工具。
3. 新增 `SubagentToolRenderer`：摘要卡片、模式、任务数量、状态、usage、错误、超时和展开的 child results。
4. 对 `pi-subagent-completion`、`pi-subagent-message`、`pi-subagent-peer-message` 增加 custom message/entry renderer。
5. 先做文本与 JSON 结果，不在第一阶段渲染全部原始 child messages。

### 阶段 B：后端领域 API

建议在 server 的 `SessionHost`/worker command registry 增加：

- `subagents.snapshot`：当前 session 的 retained agent 树和 counts。
- `subagents.inspect`：单 agent 详细 inspection。
- `subagents.send`、`subagents.interrupt`、`subagents.close`、`subagents.mailbox`。
- `subagents.settings.get/set`。
- 所有 mutation 使用 command id 幂等，沿用现有 `SessionExecutor`。

不要让浏览器直接读 `~/.pi/agent/pi-subagents-state`，也不要让浏览器直接启动 Pi 子进程。

### 阶段 C：实时状态流

在已有 WebSocket event envelope 上新增 `subagent` stream 或 `pi_subagent` event：

```ts
{
  type: "subagent.update",
  sessionId,
  agentId,
  rootId,
  taskPath,
  generation,
  state: "starting" | "running" | "idle" | "completed" | "blocked" | "needs-input" | "failed" | "closed",
  phase?: "running" | "retrying" | "compacting" | "finalizing" | "settled" | "failed",
  progress?: { provider?, model?, usage?, timing? },
  updatedAt
}
```

必须支持 cursor/replay 或 snapshot + delta；前端断线重连不能只等待下一条事件。

### 阶段 D：树形交互与工作流 UI

- 左侧/消息内嵌 retained agent tree。
- agent detail drawer：身份、父子关系、cwd/worktree、能力授权、transport、预算、turn history、mailbox。
- 操作按钮：send、interrupt、close、read mailbox、open worktree。
- workflow graph：依赖、等待、artifact、verification receipt、stale。
- panel board：reviewer、证据、失败、dissent、synthesis。

## 9. 关键风险与控制措施

| 风险 | 影响 | 控制措施 |
|---|---|---|
| 直接复用 `details: unknown` | UI 随版本变化崩溃 | 后端做版本化 DTO + schema guard，未知字段保留 raw。 |
| 把 interrupt 当 close | 丢失可复用 agent | UI 分开两个动作和状态。 |
| completion 重复投递 | root 重复执行或重复消息 | 以 protocol + completionId + generation 去重。 |
| auto-resume 造成意外模型调用 | 成本和行为不可控 | UI 明确显示 delivery policy，并要求后端策略校验。 |
| RPC/子进程未收干净 | 僵尸进程、stdout 卡死 | 沿用进程组终止和 stream close 等待规则。 |
| 前端读取本地状态文件 | 权限、路径和多会话错乱 | 仅后端读取，按 session/owner 投影。 |
| 工作区越权 | 修改错误目录 | 后端执行 cwd preflight、trust policy 和 worktree ownership。 |
| 大结果拖垮 WebSocket | UI 卡顿/内存增长 | 服务端和客户端分别限制 message/output/artifact bytes。 |
| 旧 Pi 版本能力不一致 | in-process/RPC 行为不同 | registry 能力探测，暴露 effective transport 和 unsupported policy。 |
| workflow 伪并行 | 文件冲突、过期结果 | 后端保留 ledger、scope conflict、artifact version 和 verifier barrier。 |

## 10. 最小可行接入顺序

1. **契约**：复制并精简 `registry-types`、`runner` result、transport telemetry 的公共 DTO；加 zod/TypeBox 验证和版本号。
2. **结果渲染**：完善现有 `TaskRenderer`，覆盖 single/parallel/chain 的成功、部分失败、超时和取消。
3. **消息渲染**：识别 `pi-subagent-completion` 并支持展开详情、打开关联 task path。
4. **snapshot API**：先轮询 `subagents.snapshot`，验证树与持久化恢复，再接实时流。
5. **stateful mutation**：send/interrupt/close/mailbox，全部经过 session command queue。
6. **实时流**：snapshot + delta + reconnect cursor。
7. **workflow/panel**：最后做专门可视化和验证收据。

## 11. 测试清单

### 协议与数据

- 单结果、并行结果、chain aggregator、workflow、panel DTO schema。
- 缺失字段、未知字段、旧版本 DTO、超长文本和 malformed JSONL。
- usage、timeout、abort、launch failure、truncated、structured result invalid。

### 生命周期

- spawn 幂等重试；父子树；interrupt 后复用；close 单节点/子树。
- session shutdown、runtime crash、stale agent、恢复后 pending completion。
- completion next-turn、auto-resume、重复事件和 generation 乱序。

### UI

- 大量 agent 树、深层 taskPath、长任务/错误文本、断线重连。
- workflow cycle/error、artifact stale、verification failed、panel dissent。
- 权限/信任提示和 transport/预算的可解释性。

### 安全与资源

- cwd 越权、project agent 未确认、custom agent 工具升级为 write-capable。
- RPC 子进程及 descendants 清理；并发上限；5 MiB 状态上限；邮箱大小上限。

## 12. 最终建议

把 `pi-subagents` 当成后端编排域接入，把 PiUI 当成其投影与控制平面：

- **后端拥有真实状态和执行权**；
- **协议层拥有稳定版本化 DTO**；
- **前端只负责可解释的树、时间线、状态和控制操作**；
- **先兼容现有 Pi extension 工具结果，再逐步暴露 retained/workflow/panel 的原生能力**。

最先值得实现的两个文件区域是 `packages/protocol/src`（DTO/command/event）和 `packages/app/src/features/message/tools/renderers`（结果卡片）。随后再改 `packages/server/src/pi`，把 `AgentRegistry` 的查询与 mutation 通过现有 SessionExecutor 暴露出来。
