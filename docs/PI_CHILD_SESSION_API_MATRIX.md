> **相关任务强制入口：** 开始阅读、分析、计划、实现、测试、审查或验收前，必须先完整阅读 `C:\Users\HEI\Desktop\辰林编译\PiUI\须知.md`，并在第一条工作记录中明确提及该文件；OpenCodeUI Task 源码和 `temp\pi-extensions\packages\pi-subagents` 真实插件语义是唯一基准。
> **强制前置阅读：** 开始本文件涉及的任何分析、计划、实现、测试或验收前，必须先完整阅读仓库根目录 `须知.md`。其中的 OpenCodeUI Task 原样迁移规则和 `temp/pi-extensions/packages/pi-subagents` 插件兼容语义是本任务不可覆盖的硬性约束。未阅读 `须知.md` 不得开始工作。
>
> 须知路径：`C:\Users\HEI\Desktop\辰林编译\PiUI\须知.md`；随后必须执行 `C:\Users\HEI\Desktop\辰林编译\PiUI\docs\PIUI_SUBAGENTS_EXECUTION_PLAN.md`
# PiUI Native Child Session API Matrix

> Historical C0 baseline retained below. The implementation status addendum at the end is authoritative for the current 2026-08-20 code.

## 1. 身份与边界

| 能力/字段 | 当前证据 | C0 决策 | 状态 | 下一步验证 |
|---|---|---|---|---|
| native `sessionId` | worker `RealPiSession` 从 `runtime.session.sessionId`/`SessionManager.getSessionId()` 读取；server registry 以它 attach | 作为唯一 PiUI 路由、history、event、command 身份 | 已验证基础 | 用真实 child factory 创建两个 child 并验证唯一性/恢复 |
| `agentId` | `pi-subagents` `ManagedAgent.id` 和 registry API 存在 | 作为 retained-agent 身份；服务端维护映射，不作为路由 ID | 已验证来源；映射待实现 | spawn/follow-up/restart 后核对映射不漂移 |
| `sdkSessionId` | 当前 PiUI 与研究对象没有公开统一字段或可依赖语义 | 仅保留为 transport 内部 metadata；不进入前端 DTO | 未验证 | 对实际 SDK/runtime API 做 capability probe；若不存在则不引入 |
| parent/root/depth/taskPath | OpenCodeUI 有 parent relation；PiUI 计划定义目标字段，当前源码尚无 child metadata | parent 必须服务端提供；root/depth/taskPath 版本化为可选投影 | 目标契约 | 验证 session file/header 与 registry 恢复一致性 |
| `agentId ↔ sessionId` 映射 | 当前没有 child factory 或 bridge | 由 PiUI-owned factory 创建、校验、持久化和恢复 | 未实现 | 增加映射 store、owner/root/cwd 校验和幂等测试 |

## 2. 创建、生命周期与资源

| API/能力 | 当前 PiUI 能力 | child 复用/新增规则 | 状态 | 验收重点 |
|---|---|---|---|---|
| child create | `RealPiSession.open()` 可从 session file create/open；没有 parent-aware create API | 新增 PiUI-owned `ChildSessionFactory.create`; 不让浏览器直连 SDK | 未实现 | 真实持久化 file、parent metadata、返回 native ID |
| open/restore | `SessionHost.openSession`、`SessionRuntimeRegistry.openFlight/attachFlight` 已存在 | child 使用同一 open/lease/reaper 路径 | 已验证普通 session；child 待验证 | 重启、并发 open、worker crash 后重新 attach |
| prompt | `RealPiSession.prompt` 已存在，protocol 有普通 prompt | `sessionId=childId` 调用同一 command | 已验证普通 session；child 路由待验证 | child prompt 事件和 history 可见 |
| steer/followUp | worker runtime 和 command catalog 已有 | 复用普通命令；保留 streaming conflict 语义 | 已验证普通 session；child 路由待验证 | 目标 child streaming 时 steer/followUp 不影响兄弟 |
| abort | `RealPiSession.abort` 已存在 | Task stop 只能按精确 child ID；agent interrupt 先由后端映射 | 已验证普通 session；child 隔离待验证 | 并行 child 定向 abort |
| close/dispose | runtime dispose/reaper 基础存在；registry close 是 `pi-subagents` 语义 | close 必须释放 Pi runtime、lease、映射和 transport；interrupt 不等于 close | 部分基础 | 单节点、子树、异常退出清理 |
| cwd/workspace policy | session open 校验 cwd 与 session file；计划要求 cwd preflight | factory 创建前校验 parent/root/owner/cwd，拒绝跨 workspace | 部分已验证 | 越权 cwd、跨 root、worktree ownership |

## 3. 历史、状态与事件

| API/数据面 | 当前证据 | child 规则 | 状态 | 验收重点 |
|---|---|---|---|---|
| `state.get` | protocol/runtime 已有 `getState`，app 有 session state store | 直接以 child native ID 读取；关系字段单独投影 | 已验证普通 session；child 待验证 | child running/idle/error 与 registry 状态一致 |
| `entries.get` | worker `getEntriesPage` 从 `SessionManager.getEntries()` 分页 | child 使用同一 history API，不复制到 child store | 已验证普通 session；child file 待验证 | 完成后可读完整历史、分页边界正确 |
| `branch.get` | worker/runtime 与 app transport 已有 branch page | child 使用同一 branch API 和 leaf/head 语义 | 已验证普通 session；child 待验证 | child branch 导航、replay 后无重复 |
| `tree.get`/head | runtime 暴露 tree/head；session replacement 有 head 更新 | child tree 仅表示自身 Pi history；parent-child 是 session relation，不混入 message tree | 已验证普通 session；child 待验证 | history tree 与 session hierarchy 不混淆 |
| Pi event | worker 订阅 `AgentSession` event，记录 epoch/sequence/meta；server/app 已有 event stream | child event 带 child ID、parent/root、agent metadata，走同一 channel/cursor | 已验证基础；child metadata 待实现 | partial/tool/image/details 保真，多 child 隔离 |
| cursor/replay | app 按 session stream 保存 cursor，断线时刷新 state/branch | child 不新增 event stream；恢复用 snapshot + delta/replay | 已验证基础；child replay 待验证 | 重连不重复、不漏事件 |
| live message/tool store | app event stream 已处理 tool execution start/update/end | child event 写入对应 session store；relation store 不保存消息 | 已验证基础；child 路由待验证 | toolCallId 全局唯一、结束后 history 可读 |

## 4. `pi-subagents` 绑定矩阵

| `ManagedAgent` 能力 | PiUI 映射 | 复用策略 | 状态 |
|---|---|---|---|
| `id` | `agentId` | 保持 registry 原值，映射到 factory 返回的 native `sessionId` | 来源已验证；绑定未实现 |
| `parentId`/`rootId` | parent/root native session mapping | 由后端关系表解析，不从 UI 推断 | registry 来源已验证；native 映射待验证 |
| `taskPath`/task name | session metadata、tool metadata | 用于显示和审计，不作为 session identity | 来源已验证；DTO 待实现 |
| state/run/generation | native activity + child metadata | Pi event 是运行真相；registry telemetry 是补充，不覆盖 Pi history | 部分已验证 |
| in-process transport | worker 内创建 AgentSession 的候选实现 | 改接 PiUI factory，不能另建不可导航 in-memory session | transport 存在；native 接缝待验证 |
| RPC/subprocess transport | 独立进程、progress/telemetry、生命周期规则 | 仍由 PiUI 后端托管；native session ID 必须与 transport handle 分离 | transport 存在；绑定待验证 |
| follow-up/send | `session.prompt`/`steer`/`followUp` | 使用同一 child ID；completion delivery 由 registry policy 控制 | registry 来源已验证；端到端待验证 |
| interrupt/close | child `abort` 与 runtime dispose | 明确 interrupt 不自动 close；close 清理 subtree/transport/mapping | 语义已决策；实现待验证 |
| persistence/completion/mailbox | 后端 agent domain state | 不写进 Pi message history，按 agentId/owner 持久化并经 command API 暴露 | registry 能力已验证；PiUI bridge 待实现 |

## 5. OpenCodeUI 行为对照

| OpenCodeUI 参考行为 | PiUI 采用方式 | 结论 |
|---|---|---|
| `session.create({ parentID })` | 由 PiUI-owned factory 包装真实 Pi SDK/session runtime | 行为目标可复用；当前 Pi SDK create API 尚未验证 |
| `session.children()` / parent-child sidebar | server session metadata + app 轻量 relation projection + 普通 session list item | 交互可复用；不能复制消息 store |
| `session.messages({ sessionID })` | `entries.get`/`branch.get` 按 child native ID | 复用原则成立；端到端 child file 待验证 |
| `session.prompt()` / `promptAsync()` | PiUI 普通 prompt/steer/followUp command | 当前已有 command 基础，不新增 subagent prompt client |
| Task metadata 精确导航/abort | `SubagentToolMetadata.sessionId` 作为唯一 target | 必须实现；禁止按最新 child 猜测 |
| 专用 child view 内联预览 | 复用 `PiChatPane` 和普通 history/tool renderer | 不复制 `SubagentChatPane`；当前 app 的 child renderer 仍需接线 |

## 6. C0 结论与门禁

**已验证能力**：普通 Pi runtime 的 session identity、session file open/restore 基础、prompt/steer/followUp/abort、history/state/tree API、worker/server/app 的事件和 cursor/replay 基础，以及 `pi-subagents` 的 retained registry/transport/persistence 能力。

**待验证能力**：原生 parent-aware child creation、child session file/header、多个 child 并行 runtime lease、agent/native 映射恢复、完整 child event metadata/replay、权限隔离和 close/crash cleanup。上述项目在测试或 SDK probe 前必须保持“待验证”标记。

**C1 入口条件**：实现 factory 最小接口和映射持久化；用真实 SDK 验证 child create/open；补齐两个 child 并行、follow-up、定向 abort、重启恢复、history/event replay 的 worker/server 测试。若 SDK 没有持久化 child 语义，应记录偏差并重新评审本 ADR，而不是把 transport handle 命名为 native `sessionId`。


## 2026-08-20 implementation status

| Area | Evidence | Status |
|---|---|---|
| Native child create/relation | `SessionHost` + atomic `.piui-child-sessions.json` | Implemented and tested |
| Child prompt/control | Ordinary session commands target native child ID | Implemented; typechecked |
| Real extension loading | Runtime integration test observes `subagent_spawn` in registry | Implemented and tested |
| Retained-agent rebind | Existing relation reopens child session file after host restart | Implemented and tested |
| Root shutdown | Direct children are aborted/disposed and sidecar records close | Implemented and tested |
| Permission/question routing | Existing `extension.ui` path preserves child session stream ID | Implemented by reuse; focused live UI test remains |
| Full release conformance | Provider-backed parallel fixture and external lifecycle suites | 24 passed, 2 platform-skipped; real credentials remain manual |
