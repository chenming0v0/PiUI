# 结论摘要

严重度：P1（两个入口都不能切换到真实 child pane；一个入口还会把 parent session 当作 child 的承载 pane）。PiUI 的 child 身份链路本身已明确区分稳定 UI `child.id` 与插件控制 `child.runId`，但打开动作只写入全局 subagent store；`PiChatPane` 仍以当前真实 `sessionId` 为 pane 数据源，并没有把 child 的 `sessionFile` 作为真实 Pi session 打开。因此“跳转”回主会话是当前实现的确定行为，不是路由随机故障。

# 证据链（路径:行号）

1. `packages/app/src/pi/subagents/normalize.ts:38-126, 142-190`：识别工具名；`runId` 优先级为 details.runId/asyncId/agentId/id，再到 args，再到 toolCallId；结果 `details.results[]`、progress、completion 被转为 child。`SubagentRun.id=runId`。
2. `packages/app/src/pi/subagents/types.ts:6-39`：`SubagentChild` 同时具有 `id`, `runId`, `toolCallId`, `parentSessionId`, `sessionFile`, `transcriptPath`, `asyncDir`；这些是不同语义字段。
3. `packages/app/src/pi/subagents/normalize.ts:225-330`（含 `mergeSubagentStatus`）：status.steps/children/results 合并时保留原 `run.id` 作为 UI identity base；后来的 child run id 通过 control identity 更新，而不应替换 UI key。
4. `packages/app/src/pi/subagents/store.ts:10-40, 43-77`：runs 按 parentSessionId/run.id 存储；virtual children 仅按 canonical sessionFile 与真实 session paths 去重。
5. `packages/app/src/pi/subagents/store.ts:91-125`：`selectChild` 只写 selectedChildId；`openChild` 同时写 selectedChildId/openedChildId；这两个状态都不是 Pi session 路由。
6. `packages/app/src/features/message/tools/renderers/TaskRenderer.tsx:217-245`：TaskRenderer 从 `useSessionNavigation()` 取得 currentSessionId，调用 `useSubagentRun({execution,parentSessionId})`，按 `child.id` 渲染并用 selectedChildId 控制展开。
7. `packages/app/src/features/message/tools/renderers/TaskRenderer.tsx:282-321`：Task 行右侧 `TaskHeader.onOpen` 的实际 handler 是 `stopPropagation(); subagentStore.openChild(child.id); setExpanded(true)`；它只改 store，不导航 session。
8. `packages/app/src/features/chat/sidebar/SessionChildrenSlot.tsx:70-83, 105-129, 161-181`：左侧虚拟条目使用 `SessionListItem.onSelect`，实际执行 `subagentStore.openChild(child.id); onSelect(parentSession)`；明确把 parentSession 传给 sidebar 的真实 session selection。
9. `packages/app/src/features/chat/sidebar/SessionChildrenSlot.tsx:194-209`：virtualSession 的 `id=child.id`、`path=child.sessionFile`，但这是伪造的 `UiSession` 供列表显示，不会进入 Pi session persistence；同时点击仍选择 parent。
10. `packages/app/src/features/pi-chat/PiChatPane.tsx:281-294`：pane 读取 `openedSubagentChildId`，再 `subagentStore.getChild()`，仅当 child.parentSessionId===当前 sessionId 时显示；`useSubagentTranscript(visibleChild.id, inputRootPath)`加载 transcript。pane 的 branch/runtime/event stream 仍按当前真实 `sessionId`。
11. `packages/app/src/features/message/tools/renderers/TaskRenderer.tsx:282-291`：child 的“展开/收起”点击是 `selectChild(child.id)`；“打开”才是 `openChild`，但两者都没有 session navigation。
12. `temp/pi-subagents/src/runs/foreground/execution.ts:1916-1920`：执行结果中的 `sessionFile` 是 child Pi JSONL 的持久化文件；它不是 runId，也不是可直接当成浏览器路由 id 的字符串。
13. `temp/pi-subagents/src/runs/background/async-status.ts:48,108,281-355`：background root/status 与每个 step 都可能有 sessionFile；步骤 sessionFile 是 transcript/resume artifact，不等于 root runId。
14. `temp/pi-subagents/src/tui/fleet.ts:1330-1335`：Fleet 的 inspect action 使用 `{runId, asyncDir, index}` 调用 `inspector.open`，说明 inspector.open 是对 Fleet/run artifact 的操作契约，不是打开 PiUI child chat pane。
15. `temp/pi-subagents/src/inspectors/herdr/actions.ts:17` 及 `temp/pi-subagents/src/api/project-panes.ts:1-15, 28-74, 80-105`：`inspector.open/status/close` 与 `project.open/status/close` 是 Herdr/Fleet/Project pane 生命周期 API；project pane 需要 cwd/message/focus，绑定的是 projectRoot/paneId，不是 sessionFile。
16. `temp/pi-subagents/src/tui/fleet-status.ts:29-65, 95-120`：Fleet nested rows 是 run summary 展示树，键/标签来自 NestedRunSummary id/agent；它不声称这些 row 是 Pi session。

# 根因

确定事实：两个入口均调用 `openChild(child.id)` 后，分别调用 `setExpanded(true)` 或 `onSelect(parentSession)`；不存在将 `child.sessionFile` 交给 `loadPiSessionData`、session route、或真实 session selection 的代码。于是右侧按钮留在当前 parent，左侧按钮显式回到 parent。`PiChatPane` 只在当前 parent pane 内覆盖显示 child transcript，且需 parentSessionId 匹配；它不是 child session route。

确定事实：virtualSession 的 `id=child.id` 是 UI 伪 session id，`path=child.sessionFile` 只是展示/去重和 transcript 输入，不可当真实 Pi session id。把它送给普通 session router 会造成不存在 session 或错误恢复。

推测：用户所说“点击 Task 行右侧跳回主会话”可能来自按钮的 stopPropagation 后当前 parent pane 正常重绘；或者此前某层通用 SessionListItem 将伪 session id 选入 URL，随后找不到真实 session 而 fallback home。现有代码已足以确定设计契约不支持直接 child pane 路由，不能仅凭源码断言具体 fallback 组件。

# 修复方案

最小安全方案（不改插件）：把两个入口统一为“选择 parent 真实 session + openChild(child.id)”；保留 child transcript 在 PiChatPane 的共享 parent surface 中显示。右侧入口必须额外确保 parent session 已选中（若点击发生在 parent pane 外），左侧当前实现已如此。不要把 `child.id`/`runId`/`sessionFile` 直接当真实 session id；不要调用 project.open 或 inspector.open 代替聊天导航。

若产品真正要求“独立子代理界面/真实 Pi session”：新增显式 child-session navigation，先以 canonical `sessionFile` 调 server 的受信 session catalog/preview/open，解析返回真实 session id，再更新 route；同时维持 `child.id` 为 UI key、`runId` 为插件控制目标。需要处理不存在/未落盘/后台 root 无单一 child sessionFile 的情况。该方案范围大于修复点击 bug。

# 测试方案

- `packages/app/src/features/message/tools/renderers/TaskRenderer.test.tsx`：点击 TaskHeader open，断言 `subagentStore.openChild(child.id)`、expanded=true；断言不把 child.id/runId/sessionFile 传给 session navigation；验证当前 parentSessionId 下 pane 显示 transcript。
- `packages/app/src/features/chat/sidebar/SessionChildrenSlot.test.tsx:64+`：点击 virtual row，断言 `openChild(child.id)` 且 `onSelect(parentSession)`；断言生成的 pseudo UiSession 不会作为 selected real session id。
- `packages/app/src/features/pi-chat/subagentChatView.test.ts` 或 `PiChatPane` 测试：opened child parent 匹配时显示 transcript；不匹配时不泄漏到另一真实 session。
- `packages/app/src/pi/subagents/normalize.test.ts`：断言 child.id 稳定（rootRun:index）、child.runId 可后续变化，sessionFile 独立保存。

建议命令：`npm run test:run -w @piui/app -- src/features/message/tools/renderers/TaskRenderer.test.tsx src/features/chat/sidebar/SessionChildrenSlot.test.tsx src/features/pi-chat/subagentChatView.test.ts src/pi/subagents/normalize.test.ts`；再运行 `npm run typecheck -w @piui/app`（若仓库脚本名称不同，以 package.json 为准）。手工验证 localhost：展开 Task，点右侧按钮和左侧虚拟 row，确认 URL/真实 sessionId 仍为 parent，而 child transcript 在共享 pane 打开；若要求独立 pane，则验证真实 session catalog 返回的 session id，而非 child.id。

# 未决问题

1. 产品语义是“共享 parent chat surface 中查看 child transcript”，还是必须切到 child 的真实 Pi session？现有设计文档支持前者。
2. `PiChatPane` 外层 route/navigation 代码未在本次目标文件中发现 child 专属路由；需确认是否存在通用 fallback 把 pseudo UiSession.id 当真实 session。
3. 对 background workflow，可能只有多个 steps/sessionFiles，不能定义单一 child pane，需产品决定按 step 打开还是继续共享 surface。

# 结构化验收报告

```acceptance-report
{
  "criteriaSatisfied": [{"id":"criterion-1","status":"satisfied","evidence":"已审阅 normalize/store/TaskRenderer/SessionChildrenSlot/PiChatPane 及 temp/pi-subagents run/session/inspector/Fleet/project-pane 契约，并给出路径行号与严重度。"}],
  "changedFiles": [],
  "testsAddedOrUpdated": [],
  "commandsRun": [{"command":"rg/find/grep/read targeted source inspection","result":"passed","summary":"完成 PiUI 与 temp/pi-subagents 契约只读检索"},{"command":"focused tests","result":"not-run","summary":"本任务明确只读诊断"}],
  "validationOutput": ["未修改项目文件；未发现 git 变更或 staged files。"],
  "residualRisks": ["未确认通用 session route 的 fallback 实现；独立 child session 需求仍未实现。"],
  "noStagedFiles": true,
  "diffSummary": "只读诊断，无 diff。",
  "reviewFindings": ["P1: TaskRenderer 与 SessionChildrenSlot 的两个入口都只打开全局 child 状态，不导航真实 child session；左侧显式选择 parent。"],
  "manualNotes": "推荐先确认产品采用共享 parent surface 还是独立真实 child session，再选择最小修复。"
}
```