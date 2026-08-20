# PiUI App 探索报告

## 1) 目录概览

- `src/`：React + TypeScript 前端主体。主要目录为 `components/`（消息、Markdown、代码/Diff、文件浏览、终端等 UI）、`features/`（chat、pi-chat、settings、slash-command 等业务功能）、`contexts/`、`store/`、`hooks/`、`pi/`、`api/`、`lib/`、`locales/`、`workers/`。
- `src/pi/`：Pi 后端协议适配和本地状态层，包含 `controllers/`、`transport/`、`state/`、`selectors/`、`subagents/`、`eventStream.ts`、`httpClient.ts`、`workspaces.ts` 等（文件清单见 `src/pi/`）。
- `src-tauri/`：Tauri 2 原生桌面/移动壳，含 Rust 入口、命令、服务生命周期、权限能力和打包配置。
- `src-router/`：独立 Rust 路由/预览服务。
- `public/`、`assets/`：PWA 静态资源、manifest、通知 Service Worker、图标；`dist/` 是已有构建产物，不应作为源码入口。
- `scripts/`：版本发布、图标/Material Icons 复制、Android 开发辅助脚本。

## 2) 运行/构建入口

- `index.html:1-39` 是 Vite HTML 入口，挂载 `#root` 并加载 `/src/main.tsx`；同时声明 PWA manifest、viewport 和 Tauri 装饰标题栏宿主。
- `src/main.tsx:1-151` 初始化 KaTeX/CSS/i18n、主题、滚动条、URL token、Tauri shell 和全局错误处理；`bootstrap()` 以 `DirectoryProvider`、`SessionProvider`、`FullscreenProvider` 包裹 `App`，`startApp()` 再启动 Pi 后端初始化和原生服务。
- `src/App.tsx:1-220` 是主应用组合入口，连接路由、目录/会话上下文、pane 布局、全局 SSE 工作区流、Pi 能力、子代理导航、设置/命令面板等。
- `package.json:6-35`：`npm run dev` 启动 Vite，`npm run build` 执行 `tsc -b && vite build`，`npm run preview` 预览产物；`tauri:dev`/`tauri:build` 进入原生流程。
- `src-tauri/tauri.conf.json:4-15`：原生前端产物为 `../dist`，开发地址 `http://localhost:5174`，Tauri 开发/构建前分别执行 `npm run dev`/`npm run build`。
- `vite.config.ts:59-125`：读取 `package.json` 版本和 Shiki 语言列表，Vite 服务默认端口 `5174`，`/api` 代理到 `http://127.0.0.1:8787`，并从 `PIUI_AUTH_TOKEN` 或 `~/.piui/auth-token` 注入 Bearer token；配置了 Tauri mobile host、WebSocket 和手工 vendor chunk。
- 关键约束：`package.json:63-65` 要求 Node `>=22.19.0`；`tsconfig.app.json:2-28` 开启 strict、noUnusedLocals/noUnusedParameters、noEmit 和 bundler module resolution。

## 3) 核心模块及职责

- `src/main.tsx:1-151`：浏览器/原生统一启动编排，负责全局初始化、Provider 树和异步 Pi backend bootstrap。
- `src/App.tsx:26-220`（组件全文约 1179 行）：顶层 UI/路由协调器，管理多 pane 会话、侧栏/聊天/右侧面板、子代理 URL 同步和事件流订阅。
- `src/contexts/SessionContext.tsx:1-160`：会话列表 Provider；调用 `loadPiSessions()`，做 UI 映射、fork 链接、搜索过滤、重试（500/1500/3000ms）、事件防抖和未落盘会话暂存。
- `src/pi/bootstrapMockChat.ts:1-119`：后端启动状态机；通过 `refreshPiNativeStatus` 检查在线状态、服务名和 `@piui/protocol` 版本，维护 mock/pi driver、指数退避重试，并在 server 切换时清理各类缓存和事件流。
- `src/api/client.ts:1-48`：API barrel/project adapter，重新导出类型和事件 API，并通过 `resolveWorkspacePath`、`getHostGitInfo` 形成当前工作区信息。
- `src/components/`：用户可见的消息渲染、Markdown/Shiki/KaTeX、CodeMirror、Diff、文件预览、终端、命令面板等；多数关键组件有同名 `.test.tsx`。
- `src-tauri/src/lib.rs`、`src-tauri/src/main.rs`、`src-tauri/src/commands/`、`src-tauri/src/service/`：原生命令注册、窗口/目录状态、PiUI 服务进程启动与管理。

## 4) 测试与验证方式

- `package.json:9-20`：`npm run typecheck`/`type-check` 做 TS 检查，`npm run lint` 做 ESLint，`npm run test:run` 做 Vitest 单次运行，`npm run build` 做生产构建；`validate` 串联 typecheck、lint、test、build，`check` 串联 lint、test、build。
- `vitest.config.ts:1-21`：Vitest 使用 `jsdom`、globals、CSS 支持和 `src/test/setup.ts`；覆盖率 reporter 为 text/html。
- `src/test/setup.ts:1-65`：安装 jest-dom，并补齐 localStorage、ResizeObserver、scrollIntoView、Range geometry、matchMedia 等 jsdom mock。
- 测试覆盖集中在 `src/pi/**/*.test.ts`、`src/components/**/*.test.tsx`、`src/contexts/*test.tsx` 和 `src/api/*test.ts`；`npm run test:pi` 专门运行 `src/pi`。

## 5) 后续深入点 / 技术风险

- 中：开发 API 代理固定目标 `127.0.0.1:8787`（`vite.config.ts:85-125`），而前端 bootstrap 依赖服务健康检查和协议版本；需确认该端口、token 文件路径、生产部署 API 地址与 Tauri 启动服务是否一致。
- 中：`src/main.tsx:91-151` 会在原生桌面自动启动 managed service，同时异步初始化 Pi backend；需进一步检查启动竞态、失败重试和 server 切换时的资源清理。
- 中：Tauri 配置 `src-tauri/tauri.conf.json:31-39` 将 CSP 设为 `null`，且 `withGlobalTauri: true`；发布前应审计安全边界和 capabilities（`src-tauri/capabilities/`）。
- 低：README 仍描述 OpenCodeUI/OpenCode 与旧技术栈（`README.md:1-18`, `README.md:32-47`），而当前 package 已是 PiUI、Vite 8、React 19；文档和实际运行方式存在明显漂移。
- 低：`dist/`、日志文件和 `node_modules/` 位于目录中；探索和验证应排除这些生成物，提交状态需另行确认。

## Acceptance Report

```acceptance-report
{
  "criteriaSatisfied": [
    {
      "id": "criterion-1",
      "status": "satisfied",
      "evidence": "本报告基于 package.json、index.html、vite.config.ts、vitest.config.ts、src/main.tsx、src/App.tsx、SessionContext、Pi bootstrap 与 Tauri 配置的定向读取，给出相对路径、关键行号及风险严重度。"
    }
  ],
  "changedFiles": [
    "context.md"
  ],
  "testsAddedOrUpdated": [],
  "commandsRun": [
    {
      "command": "定向目录/文件检索与读取（find/ls/read）",
      "result": "passed",
      "summary": "完成源码、配置、入口和测试结构检查；未启动开发服务或测试命令。"
    }
  ],
  "validationOutput": [
    "只读探索完成；按用户要求仅写入指定探索报告文件。"
  ],
  "residualRisks": [
    "尚未执行 typecheck、lint、Vitest 或 build，因此当前报告不证明工程可构建。",
    "尚未深入审计 Tauri Rust 命令权限、服务进程生命周期和生产 API 配置。",
    "README 与当前 PiUI 实现存在文档漂移。"
  ],
  "noStagedFiles": true,
  "diffSummary": "仅生成指定的 context.md 探索报告；未修改源码、配置或测试。",
  "reviewFindings": [
    "medium: vite.config.ts:85-125 - 开发代理固定 127.0.0.1:8787，需确认后端端口与生产/Tauri 服务契约。",
    "medium: src-tauri/tauri.conf.json:31-39 - CSP 为 null 且启用 global Tauri API，发布前需完成安全审计。",
    "low: README.md:1-47 - 项目名称、后端和部分技术栈描述与当前 package.json 不一致。"
  ],
  "manualNotes": "报告文件路径为 C:/Users/HEI/Desktop/辰林编译/PiUI/packages/app/context.md。"
}
```
