# Nico Subagent Async Display Repair Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Make Nico `pi-subagents` management calls, foreground children, and background/workflow children display with correct identity, live transcript, terminal errors, and no duplicate Task cards.

**Architecture:** Keep Nico's durable artifact protocol authoritative: the launch tool result supplies `runId/asyncDir`, `status.json` supplies run and step lifecycle, and `sessionFile/transcriptPath` supplies the complete child transcript. PiUI will classify management calls separately from child execution calls, merge management updates into the original run without rendering a second child card, and keep a stable UI child identity while Nico's own child `runId` appears later.

**Tech Stack:** TypeScript, React 19, Vitest, PiUI host artifact reader, Nico `pi-subagents@0.51.0` JSON/JSONL artifacts.

---

## Confirmed Protocol Matrix

| Call | Nico immediate result | Durable follow-up | PiUI behavior after repair |
|---|---|---|---|
| `subagent({ action: "list" })` | `mode:"management"`, `results:[]`, text `Executable agents:` | none | ordinary management result, never a child Task |
| `subagent({ action: "status", id })` | `results:[]`, formatted status text | reads target run internally | display status text and update the existing run only; never render the target child twice |
| `subagent({ agent, task, async:false })` | `details.results[0]` with messages/artifacts | none required | render foreground child directly |
| `subagent({ agent, task, async:true })` | `runId`, `asyncId`, `asyncDir`, `results:[]` | `asyncDir/status.json`, then session/transcript files | create one background root and progressively attach one child |
| async structured single converted to workflow | immediate `mode:"workflow"`, `results:[]` | `status.steps[]`; step `runId` may appear after start | keep one stable card even when the child run id appears later |
| workflow fails before steps exist | root `state:"failed"`, root `error`, `steps:[]` | no child transcript may exist | show the root error instead of an empty Task |
| runner dies during a child tool call | step/root becomes failed through stale reconciliation | partial `sessionFile` may still contain thinking/tools | show partial transcript, last activity, and the real runner failure |

## Confirmed Root Causes

1. `ToolPartView` labels every recognized subagent tool as `Task` using the tool name alone. It cannot distinguish `action:"list"` or `action:"status"` from an execution call.
2. A status call uses the target run id. `subagentStore.upsertRun()` preserves the existing run, and `useSubagentRun()` then returns that stored run to the status call's renderer. The status tool invocation therefore renders the original child a second time.
3. `childFromRecord()` treats the async launch acknowledgement text as child output even though the run is not terminal. Text such as `Async workflow [...]` can remain as a false result.
4. `SubagentRun` has no root-level `error`. A failed workflow with `steps:[]` loses `status.error` and produces an empty body.
5. A workflow step may start without `step.runId` and receive it later. The current child id changes from `<rootRunId>:0` to `<childRunId>:0`, remounting the card and orphaning the transcript snapshot keyed by the old id.
6. Terminal polling stops once any transcript snapshot exists. If the file exists but contains only an early/header snapshot when the run becomes terminal, final messages can be missed.
7. The observed stale-run error is real runtime failure, not a PiUI rendering error. The child persisted 14 successful tools, then emitted five `bash` calls with no corresponding tool results; the runner PID died and no `runner.stderr.log` or `process-terminal.json` remained.

---

### Task 1: Add Nico Protocol Regression Fixtures

**Files:**
- Create: `packages/app/src/pi/subagents/nicoFixtures.ts`
- Modify: `packages/app/src/pi/subagents/normalize.test.ts`
- Modify: `packages/app/src/pi/subagents/store.test.ts`
- Modify: `packages/app/src/pi/subagents/useSubagentRun.test.ts`
- Modify: `packages/app/src/features/message/tools/renderers/TaskRenderer.test.tsx`
- Modify: `packages/app/src/features/message/parts/ToolPartView.test.tsx`

- [ ] **Step 1: Add sanitized fixtures matching the observed payloads**

Define fixtures for:

```ts
export const nicoAgentListResult = {
  content: [{ type: 'text', text: 'Executable agents:\n- scout (builtin): Fast codebase recon' }],
  details: { mode: 'management', results: [] },
}

export const nicoAsyncWorkflowLaunchResult = {
  content: [{ type: 'text', text: 'Async workflow [root-run]' }],
  details: {
    mode: 'workflow',
    runId: 'root-run',
    asyncId: 'root-run',
    asyncDir: 'C:\\Temp\\pi-subagents\\root-run',
    results: [],
  },
}

export const nicoRunningStatus = {
  runId: 'root-run',
  mode: 'workflow',
  state: 'running',
  steps: [{ agent: 'scout', workflowKey: 'main', status: 'running', sessionFile: 'C:\\sessions\\child.jsonl' }],
}

export const nicoCompletedStatus = {
  runId: 'root-run',
  mode: 'workflow',
  state: 'complete',
  steps: [{ agent: 'scout', workflowKey: 'main', runId: 'child-run', status: 'completed', sessionFile: 'C:\\sessions\\child.jsonl' }],
}

export const nicoRootFailureStatus = {
  runId: 'root-run',
  mode: 'workflow',
  state: 'failed',
  error: 'ReferenceError: require is not defined',
  steps: [],
}
```

- [ ] **Step 2: Add failing assertions before implementation**

Required assertions:

- `action:list` is classified as management and has no child.
- `action:status` never renders the target run's child in its own tool body.
- launch acknowledgement text is not stored as `child.output` for a running async child.
- root `status.error` survives normalization and renders when `steps` is empty.
- child UI id stays `root-run:0` while `child.runId` changes to `child-run`.
- a management completion merges into the original run without replacing `toolName`, `title`, `asyncDir`, or `background`.
- terminal artifact polling reads again when an existing snapshot grows after terminal state.

- [ ] **Step 3: Run tests and confirm the new cases fail for the expected reasons**

Run:

```powershell
npm run test:run -w @piui/app -- src/pi/subagents src/features/message/tools/renderers/TaskRenderer.test.tsx src/features/message/parts/ToolPartView.test.tsx
```

Expected before implementation: failures for management display, duplicate status rendering, root error, stable child identity, and terminal transcript settling. Existing foreground and transcript parser tests must remain green.

---

### Task 2: Separate Management Calls From Child Executions

**Files:**
- Modify: `packages/app/src/pi/subagents/normalize.ts`
- Modify: `packages/app/src/pi/subagents/types.ts`
- Modify: `packages/app/src/features/message/parts/ToolPartView.tsx`
- Modify: `packages/app/src/features/message/tools/renderers/TaskRenderer.tsx`
- Modify: `packages/app/src/features/message/tools/renderers/TaskRenderer.test.tsx`
- Modify: `packages/app/src/features/message/parts/ToolPartView.test.tsx`
- Modify: `packages/app/src/locales/en/message.json`
- Modify: `packages/app/src/locales/zh-CN/message.json`

- [ ] **Step 1: Export one shared classifier**

Replace the private action check with a shared helper:

```ts
export function isSubagentManagementExecution(toolName: string, argumentsValue: unknown): boolean {
  const name = normalizeSubagentToolName(toolName)
  const args = record(argumentsValue)
  if (MANAGEMENT_TOOL_NAMES.has(name)) return true
  return (name === 'subagent' || name === 'agent')
    && typeof args.action === 'string'
    && args.action.trim().length > 0
}
```

Both normalization and rendering must use this helper so they cannot disagree.

- [ ] **Step 2: Give management calls truthful outer labels**

In `ToolPartView`, use the action when present:

```ts
function subagentDisplayName(toolName: string, args: unknown): string {
  if (!isSubagentManagementExecution(toolName, args)) return 'Task'
  const action = firstString(record(args).action)
  return action ? `Subagent ${action}` : formatToolName(toolName)
}
```

Examples after repair:

- `action:list` -> `Subagent list`
- `action:status` -> `Subagent status`
- `action:steer` -> `Subagent steer`
- real child execution -> `Task`

- [ ] **Step 3: Add a management-only renderer branch**

`TaskRenderer` must detect management before rendering children. The management branch may call `useSubagentRun()` so structured completions still update the store, but it must ignore `run.children` and render only the current invocation's input/result/error using the ordinary tool-result surface.

The status call in the screenshot must therefore show its formatted status text once, while the original Task remains the only child transcript card.

- [ ] **Step 4: Keep management updates mounted without duplicating UI**

Retain the existing always-mounted behavior for recognized subagent tools so collapsed `status`, `wait`, `steer`, and completion messages can update the original run. The renderer distinction, not unmounting, prevents duplication.

- [ ] **Step 5: Run the focused rendering suites**

Run:

```powershell
npm run test:run -w @piui/app -- src/features/message/parts/ToolPartView.test.tsx src/features/message/tools/renderers/TaskRenderer.test.tsx src/pi/subagents/normalize.test.ts
```

Expected: management rows have action-specific labels, `Executable agents:` is visible as one ordinary result, and a status query does not render a second scout card.

---

### Task 3: Merge Management Updates Into the Original Run

**Files:**
- Modify: `packages/app/src/pi/subagents/store.ts`
- Modify: `packages/app/src/pi/subagents/store.test.ts`
- Modify: `packages/app/src/pi/subagents/useSubagentRun.ts`
- Modify: `packages/app/src/pi/subagents/useSubagentRun.test.ts`

- [ ] **Step 1: Replace management replacement with an explicit merge**

When a management call targets an existing run, preserve execution ownership fields from the original run:

```ts
{
  id: previous.id,
  toolCallId: previous.toolCallId,
  parentSessionId: previous.parentSessionId,
  toolName: previous.toolName,
  title: previous.title,
  mode: previous.mode,
  background: previous.background,
  asyncDir: previous.asyncDir,
}
```

Merge only lifecycle information supplied by the management call: child terminal status, transcript/artifact paths, output, and errors. A `subagent_wait` completion must update the original task rather than turn it into a `subagent_wait` run.

- [ ] **Step 2: Prevent management hooks from returning a stored execution as their visual run**

For a management invocation, `useSubagentRun()` should return the normalized management call to its renderer while separately applying its update to the store. This removes the current cross-call alias where the status tool receives the original execution run as its own render model.

- [ ] **Step 3: Test both empty and structured management results**

Cover:

- `action:status` with `results:[]` preserves the original run and does not return its child for the status renderer.
- `subagent_wait` with `details.completions` updates the original child's terminal state and artifact paths.
- management updates arriving before the original run are queued and replayed when it mounts.

- [ ] **Step 4: Run store and hook tests**

Run:

```powershell
npm run test:run -w @piui/app -- src/pi/subagents/store.test.ts src/pi/subagents/useSubagentRun.test.ts
```

Expected: one store run per Nico root run id and no loss of `asyncDir` or original tool-call ownership.

---

### Task 4: Stabilize Async Child Identity and Output Semantics

**Files:**
- Modify: `packages/app/src/pi/subagents/types.ts`
- Modify: `packages/app/src/pi/subagents/normalize.ts`
- Modify: `packages/app/src/pi/subagents/normalize.test.ts`
- Modify: `packages/app/src/pi/subagents/store.test.ts`

- [ ] **Step 1: Separate UI identity from Nico child run identity**

Use the root run plus stable step index for `SubagentChild.id`:

```ts
id: `${rootRunId}:${index}`
runId: firstString(value.runId, value.id, rootRunId) ?? rootRunId
```

The `id` remains stable for React keys, transcript cache, sidebar selection, and disclosure state. `runId` remains Nico's control identity for steer/resume/status operations.

- [ ] **Step 2: Merge children by stable id/index, not agent label**

The agent name is display data and may change from a workflow placeholder to a resolved child. Child merge keys must be stable identity, with index as the compatibility fallback for older payloads.

- [ ] **Step 3: Stop treating async acknowledgement text as final child output**

Change child output selection to:

```ts
const explicitOutput = firstString(value.finalOutput, value.output, value.summary, value.result)
const output = explicitOutput ?? (options.terminalResult ? options.resultText : undefined)
```

`Async workflow [id]`, fan-out guidance, and background control instructions stay in the parent tool result; they do not appear as the child's result.

- [ ] **Step 4: Verify identity through running-to-complete transition**

Run:

```powershell
npm run test:run -w @piui/app -- src/pi/subagents/normalize.test.ts src/pi/subagents/store.test.ts
```

Expected: the child id remains `root-run:0`, the later Nico child run id is stored separately, and existing transcript snapshots remain attached.

---

### Task 5: Preserve Root Errors and Partial Failure Context

**Files:**
- Modify: `packages/app/src/pi/subagents/types.ts`
- Modify: `packages/app/src/pi/subagents/normalize.ts`
- Modify: `packages/app/src/features/message/tools/renderers/TaskRenderer.tsx`
- Modify: `packages/app/src/pi/subagents/normalize.test.ts`
- Modify: `packages/app/src/features/message/tools/renderers/TaskRenderer.test.tsx`

- [ ] **Step 1: Add run-level error state**

Extend `SubagentRun` with:

```ts
error?: string
```

Populate it from immediate `details.error/errorMessage` and from `status.json` root `error`. Preserve the previous error only until a newer successful state explicitly clears it.

- [ ] **Step 2: Render root state when no child exists**

For a workflow root with zero children:

- running/pending: show a compact initializing/waiting state, not an empty body;
- failed: show `run.error` as an error block;
- completed with a textual result: show the result once;
- management: handled by the management renderer from Task 2.

- [ ] **Step 3: Preserve partial transcript on stale-run failure**

When `status.steps[]` contains `sessionFile` plus an error, continue loading the session file and render its thinking/tool history above the failure. Do not replace the partial transcript with the stale-run message.

- [ ] **Step 4: Test both observed failures**

Use fixtures for:

- root failure with `steps:[]` and `ReferenceError: require is not defined`;
- step failure with a session path and `Async runner process ... exited or disappeared ...`.

Expected: both errors are visible, and the second case still shows the persisted tool history.

---

### Task 6: Let Terminal Transcripts Settle

**Files:**
- Modify: `packages/app/src/pi/subagents/useSubagentRun.ts`
- Modify: `packages/app/src/pi/subagents/useSubagentRun.test.ts`
- Modify: `packages/app/src/pi/subagents/store.ts`

- [ ] **Step 1: Replace the missing-snapshot check with a terminal settling policy**

After a run becomes terminal, poll known `sessionFile/transcriptPath` artifacts for up to five additional one-second cycles even if a snapshot already exists. Stop early only when consecutive reads have identical path, size, and mtime and the transcript has records, or when the retry budget expires.

- [ ] **Step 2: Keep startup `NOT_FOUND` transient while the run is active**

A missing `status.json` or child artifact during active startup should keep polling without presenting it as the child execution failure. Terminal/root/step errors from Nico remain visible and authoritative.

- [ ] **Step 3: Add a growth race test**

The fake reader must return:

1. a session header-only file;
2. terminal `status.json`;
3. the same session file grown with assistant thinking, tool call, tool result, and final text.

Expected: the final snapshot replaces the header-only snapshot after terminal state.

- [ ] **Step 4: Run artifact loading tests**

Run:

```powershell
npm run test:run -w @piui/app -- src/pi/subagents/useSubagentRun.test.ts src/pi/subagents/transcript.test.ts
```

---

### Task 7: Diagnose Nico Runner Exit Without Guessing

**Files:**
- No PiUI source changes in this task.
- Read only: the installed Nico package under `C:\Users\HEI\.pi\agent\npm\node_modules\pi-subagents`.
- Runtime artifacts: the target run directory under `%LOCALAPPDATA%\Temp\pi-subagents-user-HEI\async-subagent-runs` and the parent/child session JSONL files.

- [ ] **Step 1: Reproduce with a bounded async scout task**

Use one child and a task that intentionally emits several parallel read-only tools. Record the root run id, tool call id, async directory, runner PID, worker PID, and child session file.

- [ ] **Step 2: Capture all lifecycle evidence before querying status**

Collect at launch, during execution, and after terminal state:

```text
status.json
events.jsonl
process-terminal.json
runner.stdout.log
runner.stderr.log
child session.jsonl tail
Pi worker/server logs for the same timestamps
```

The current failed run cannot identify the crash because the runner logs and process-terminal sidecar are absent.

- [ ] **Step 3: Test one variable at a time**

Run separate reproductions for:

- one `bash` tool call;
- five parallel `bash` tool calls;
- the same work using `read/ls` rather than shell;
- a command containing an unquoted Windows path with parentheses;
- no immediate `action:status` query;
- one immediate `action:status` query.

The purpose is to determine whether the failure follows shell syntax, parallel tool execution, worker restart/process ownership, or status reconciliation timing.

- [ ] **Step 4: Decide ownership after evidence**

- If the child tool returns an ordinary error and the runner stays alive: no Nico fix; PiUI only displays it.
- If the Pi worker exits: investigate `packages/pi-worker`/server process lifecycle.
- If only Nico's detached runner exits and logs identify a Nico stack: prepare a separate plugin patch or upstream issue.
- If stale reconciliation marks a live/shared PID dead: isolate and test Nico PID ownership/reconciliation before changing it.

No plugin code is modified until one of these hypotheses is reproduced.

---

### Task 8: Full Verification and Visual QA

**Files:**
- No new production files beyond the tasks above.

- [ ] **Step 1: Run focused suites**

```powershell
npm run test:run -w @piui/app -- src/pi/subagents src/features/message/tools/renderers/TaskRenderer.test.tsx src/features/message/parts/ToolPartView.test.tsx
```

- [ ] **Step 2: Run full app validation**

```powershell
npm run typecheck -w @piui/app
npm run lint -w @piui/app
npm run test:run -w @piui/app
npm run build -w @piui/app
```

- [ ] **Step 3: Rebuild the page actually served at port 8787**

Confirm `packages/app/dist/index.html` references the newly generated asset hash before testing `http://127.0.0.1:8787`.

- [ ] **Step 4: Verify the exact user workflow**

1. Call `subagent({ action:"list" })`: one management row, no Task child.
2. Start `subagent({ agent:"scout", task:"...", async:true })`: one Task card.
3. Immediately call `subagent({ action:"status", id:"..." })`: one status row plus the original single Task card, never two scout cards.
4. While running: thinking, tool starts, and tool results appear from the child session/transcript.
5. On completion: the same card remains mounted and shows final transcript/output.
6. On runner failure: the same card retains partial transcript and shows the root/step error once.

- [ ] **Step 5: Protect unrelated working-tree content**

Do not stage or alter `.superpowers/`, `temp/`, or the unrelated `context.md` created by the test scout. Review `git diff --check` and stage only the files named in this plan.

---

## Modification Boundary

The first implementation pass changes PiUI only. It does not modify Nico `pi-subagents`, Pi core, or the persisted parent/child JSONL format. Nico's `asyncDir/status.json/sessionFile/transcriptPath` contract remains the source of truth. A plugin or worker patch is considered only after Task 7 produces a reproducible runtime root cause.
