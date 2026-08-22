> **相关任务强制入口：** 开始阅读、分析、计划、实现、测试、审查或验收前，必须先完整阅读 `C:\Users\HEI\Desktop\辰林编译\PiUI\须知.md`，并在第一条工作记录中明确提及该文件；OpenCodeUI Task 源码和 `temp\pi-extensions\packages\pi-subagents` 真实插件语义是唯一基准。
>

# PiUI 子代理执行研究记录

> 已阅读并遵守仓库根目录 `须知.md`；本任务以 OpenCodeUI Task 源码和 `pi-subagents` 插件真实语义为唯一基准。

## 权威源码

- OpenCodeUI Task：`C:\Users\HEI\Desktop\辰林编译\PiUI\temp\OpenCodeUI\src\features\message\tools\renderers\TaskRenderer.tsx`
- OpenCodeUI 外层工具：`C:\Users\HEI\Desktop\辰林编译\PiUI\temp\OpenCodeUI\src\features\message\parts\ToolPartView.tsx`
- OpenCodeUI child sidebar/store：`C:\Users\HEI\Desktop\辰林编译\PiUI\temp\OpenCodeUI\src\features\chat\sidebar\SessionChildrenSlot.tsx`、`C:\Users\HEI\Desktop\辰林编译\PiUI\temp\OpenCodeUI\src\store\childSessionStore.ts`
- pi-subagents：`C:\Users\HEI\Desktop\辰林编译\PiUI\temp\pi-extensions\packages\pi-subagents`
- 插件约束：`C:\Users\HEI\Desktop\辰林编译\PiUI\temp\pi-extensions\packages\pi-subagents\AGENTS.md`

## 插件身份与生命周期

`subagent_spawn` 创建 `ManagedAgent`。插件以 `ManagedAgent.id` 为 retained transport key，并保留 `taskPath`、`parentId`、`rootId`、history 和 turn generation。`InProcessTransport` 的 session map 以 agent ID 为 key；第一次 turn 创建 child session，后续 `subagent_send` 对相同 child session 执行新 prompt。

PiUI 的唯一合法映射是：

```text
ManagedAgent.id/taskPath
  ↔ native child sessionId
  ↔ persisted relation/sessionFile
  ↔ frontend child store/branch/event stream
```

禁止通过最新 child、agent 名称、tool call ID 或 presentation 下标寻址。

`subagent_consult` 是同步只读执行；blocking `subagent` 可产生 single、parallel、chain、workflow、panel、aggregator/synthesis 项。这些执行单元使用 projection session 提供可读历史，但禁止继续 prompt。

## OpenCodeUI Task 对照

必须原样迁移并保留：

```text
TaskRenderer
  → TaskHeader
  → SubSessionMessages
  → MessageItem
  → ToolBadge
  → MessageSkeleton
```

PiUI 只替换 state/session/messages/navigation/abort 依赖，不改变 JSX 层级、className、图标、ARIA、折叠、滚动和状态视觉。

## 当前缺口

1. `SubagentItem.tsx` 把 branch 压平成 `BranchActivity[]` 并自绘 timeline/result/error，违反 OpenCodeUI parity。
2. `PiSubagentsRenderer.tsx` 重复渲染真实工具标题与状态，和外层 `ToolPartView` 冲突。
3. `TaskRenderer.tsx` 的 `TaskHeader` 增加了 OpenCodeUI 源码不存在的 spinner/status dot。
4. child branch 已可通过 `loadPiSessionData` 与 `piEventStream` 获取，但缺少纯消息适配器。
5. `PiChatPane` 当前订阅所有已知 child，需收窄到当前 parent 的递归 child tree。

## 实施映射

- `PiChildMessageAdapter`：`PiBranchPage → Message[]`，保留 user/assistant/reasoning/tool state/live identity。
- `OpenCodeTaskView`：直接迁移 OpenCodeUI Task JSX/className，接受标准化 task model/messages/actions。
- `TaskRenderer`：普通 task 的薄 adapter。
- `PiSubagentsRenderer`：presentation item + exact child branch 的薄 adapter；不含视觉标题。
