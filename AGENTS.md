# PiUI Repository Instructions

## Mandatory task notice

- Before starting any task, check the repository-root `须知.md` for applicable constraints.
- Any task involving subagents, child sessions, session projection, task rendering, tool rendering, sidebar child sessions, OpenCodeUI migration, or `pi-subagents` compatibility must read `须知.md` completely before analysis, planning, implementation, testing, or review.
- Such tasks must begin their working notes with: `已阅读并遵守仓库根目录须知.md；本任务以 OpenCodeUI Task 源码和 pi-subagents 插件真实语义为唯一基准。`
- Any delegated agent working on these areas must be explicitly instructed to read the absolute path `C:\Users\HEI\Desktop\辰林编译\PiUI\须知.md` first.
- The execution order is `C:\Users\HEI\Desktop\辰林编译\PiUI\docs\PIUI_SUBAGENTS_EXECUTION_PLAN.md`.
- The visual source of truth is `temp/OpenCodeUI/src/features/message/tools/renderers/TaskRenderer.tsx`.
- The plugin compatibility source of truth is `temp/pi-extensions/packages/pi-subagents` and its scoped `AGENTS.md`.
- If an existing plan or implementation conflicts with `须知.md`, stop and update the plan before changing code.
