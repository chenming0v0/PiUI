# Pi Native Task OpenCodeUI 对齐实施计划

> 本计划基于 `temp/OpenCodeUI/src/features/message/tools/renderers/TaskRenderer.tsx` 的真实语义，且遵守仓库根目录 `须知.md`。

**目标：** 让唯一的 `task` 工具创建真实持久化 child session，并让 PiUI 的 Task 展开内容与 OpenCodeUI 的紧凑 `SubSessionView → MessageItem` 结构一致。

**架构：** 插件继续每次调用创建一个 Pi 原生 JSONL child，并返回精确 `sessionId/sessionFile`；只新增模型可填写的 `description` 与 `subagent_type` 字段，不新增工具或外置状态。PiUI 使用 exact `sessionId` 加载原生 timeline，Task 内部按 user/assistant/tool/reasoning 逐项紧凑渲染，不复用整页 `MessageRenderer`。

**验证：** 先执行插件和 UI 的失败测试，再实现最小代码；最后运行插件 check、PiUI typecheck/lint/定向测试/build。

## Task 1：修正插件输入契约

**文件：** `temp/pi-native-task/src/index.ts`、`temp/pi-native-task/src/task-tool.ts`、`temp/pi-native-task/test/task-tool.test.ts`、`temp/pi-native-task/README.md`、`须知.md`

- [x] `task` schema 要求 `description`、`prompt`、`subagent_type`，`systemPrompt` 仍可选。
- [x] 执行层校验三个必填字符串，保留已有真实 session 生命周期。
- [x] 结果和 running update 保留名称字段，供 UI 与日志使用。
- [x] 测试 schema/执行输入能传递名称，且仍只创建一个 child。

## Task 2：建立专用紧凑 child renderer

**文件：** `packages/app/src/features/message/tools/renderers/TaskRenderer.tsx`、`TaskRenderer.test.tsx`

- [x] 删除 `MessageRenderer` lazy import 和调用。
- [x] 依据 OpenCodeUI 的 `visibleMessages` 规则过滤 native timeline。
- [x] user item 右对齐气泡；assistant item 展示紧凑 text、reasoning、tool steps。
- [x] 保留 exact session 加载、streaming 自动贴底、加载/错误/空状态和响应式高度。
- [x] 标题从 tool call arguments 读取 `subagent_type`/`description`，不再依赖默认标题作为正常路径。

## Task 3：修正文档与回归验证

**文件：** `docs/PI_NATIVE_TASK_OPENCODEUI_RENDERING_PLAN.md`、相关测试

- [x] 更新根须知中的输入契约，避免实现与约束冲突。
- [x] 运行插件单测/typecheck。
- [x] 运行 PiUI Task 定向测试、typecheck、lint、build。
- [x] 检查 diff，确认没有 `MessageRenderer`、虚拟 transcript 或额外工具回归。
