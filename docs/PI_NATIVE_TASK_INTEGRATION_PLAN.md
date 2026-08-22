# Pi Native Task 接入 PiUI 实施计划

> 本计划建立在根目录 `须知.md` 和 `temp/pi-native-task/PLAN.md` 之上；实现不得恢复旧的 `pi-subagents` 虚拟会话架构。

## 目标

把 `temp/pi-native-task` 作为 PiUI 默认可用的 Pi 扩展加载进真实 worker，使模型只看到一个新增工具 `task`。每次调用创建一个真实、持久化的 Pi JSONL child session；PiUI 使用插件返回的精确 `sessionId` 读取和导航同一个原生会话。

## 现状与缺口

- 插件独立 Git 仓库已经存在，`task(prompt, systemPrompt?)` 和真实 JSONL 恢复 smoke test 已通过。
- PiUI worker 已经支持 Pi 原生扩展、工具 registry、tool update 和 session catalog。
- PiUI 的 `TaskRenderer` 已经只信任 `details.sessionId`；旧的 child transcript 占位内容已移除。
- PiUI worker 已通过 SDK 原生 `additionalExtensionPaths` 加载 `temp/pi-native-task`。
- 插件现在在真实 JSONL header materialize 后立即通过 `onUpdate` 返回 exact sessionId。

## 设计

### 1. 插件边界

插件仍是 `temp/pi-native-task` 内的独立嵌套仓库，不复制到 PiUI 源码，也不依赖 PiUI 模块。只注册一个模型工具：`task`。

工具执行时：

```text
Pi parent session
  -> task tool
  -> SessionManager.create(child, parentSession)
  -> onUpdate({ sessionId, sessionFile, status: running })
  -> real Pi CLI --session <exact sessionFile>
  -> standard child JSONL grows
  -> final result with same identity
```

`onUpdate` 只传递真实身份和状态，不生成 transcript、不创建 projection、不维护 registry。

### 2. PiUI 默认加载

在 worker 创建真实 Pi runtime 前，通过 Pi SDK 原生 `additionalExtensionPaths` 注入 native task extension 的真实入口。路径解析顺序：

1. `PIUI_NATIVE_TASK_EXTENSION`（显式文件或目录）；
2. `PIUI_NATIVE_TASK_ROOT` 下的插件入口；
3. 开发仓库根目录的 `temp/pi-native-task/src/index.ts`。

如果显式配置不存在，worker 响亮失败；默认路径会从当前 workspace、worker 模块位置和 `PIUI_PROJECT_ROOT` 依次解析，避免任意 cwd 启动时丢失插件。生产打包仍可通过显式环境变量提供独立插件路径。

同一扩展路径不得重复加入用户已有设置。child Pi CLI 使用插件自己的 `--no-extensions`，避免递归加载 `task`。

### 3. 运行中状态与精确身份

插件扩展的 `execute` 使用 `onUpdate` 回调：child session header materialize 后立即发送一次 `running` details；最终返回同一 `sessionId/sessionFile` 和完成状态。错误、中断也保留同一身份。

PiUI 不猜测子会话、不按最近文件匹配、不建立 `toolCallId -> child` 存储。现有 tool update 链路负责把 details 写入当前 Pi tool execution；`TaskRenderer` 继续从 exact details 读取身份。

### 4. 原生 child 历史展示

第一阶段不创建新的 transcript DTO。Task renderer 的 child 内容只通过现有标准 session loader/navigation 读取：

- 点击工具头部：使用 exact `sessionId` 导航到标准 Pi session；
- 侧边栏：依赖原生 JSONL header 的 `parentSession` 关系；
- 运行期间：如需刷新，按 exact `sessionId` 重新读取标准 session page，而不是复制消息到父会话。

任何无法从标准 session catalog 读取的情况都报错，不退回虚拟占位历史作为“持久化”证明。

### 5. 测试策略

插件仓库：

- `onUpdate` 在真实 child 身份 materialize 后立即回调；
- 最终结果与 running update 的身份完全相同；
- 自定义 system prompt 仍只使用临时文件；
- 真实 provider smoke test 验证创建、关闭后恢复和同一 JSONL 继续增长。

PiUI worker：

- 默认扩展路径解析和去重；
- runtime registry 包含 `task`，且不加载旧 `pi-subagents` 工具；
- tool update 保留 `sessionId/sessionFile`；
- extension path 缺失时错误信息明确。

PiUI app/server：

- TaskRenderer 只使用 exact metadata identity；
- 点击导航传递精确 `sessionId`；
- session catalog 从真实 child header 形成 parent-child 列表；
- 不产生 PiUI sidecar transcript 或 relation store。

## 实施顺序

1. 完善插件 `onUpdate` running identity 契约并补测试。
2. 实现 worker 的 native task extension path resolver，并在 Pi runtime 初始化前注入。
3. 验证 registry 只有新增 `task` 工具且默认路径有效。
4. 接通 app/server 的 running details 与 exact session 导航，并移除虚拟 child transcript 占位。
5. 运行插件单测、worker/server/app 定向测试、typecheck/build 和真实 provider smoke。
6. 检查主仓库与嵌套仓库状态，分别提交必要变更；不提交 `temp` 内容到 PiUI 主仓库。

## 验收门槛

- `task` 是唯一新增模型工具。
- 一次调用恰好一个真实 Pi session。
- running、completed、error、aborted 的身份完全一致。
- sessionId 与 JSONL header 一致，文件可重启恢复。
- PiUI 点击后打开同一个原生 session，而非虚拟视图。
- 没有 sidecar、外部 transcript、latest-child 猜测或旧 `pi-subagents` 适配器。
