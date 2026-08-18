# Pi Subagents Visibility Implementation Plan

**Goal:** Display `nicobailon/pi-subagents` foreground and background children in PiUI with live status, complete transcript artifacts, and sidebar navigation without modifying Pi core or the extension.

**Architecture:** Add a range-based, read-only PiUI host command for trusted subagent artifacts. Normalize extension tool results in the app, parse versioned child transcript JSONL, render children through `TaskRenderer`, and project virtual child rows into the existing sidebar. The current Pi event stream remains authoritative for the parent tool execution; background child files are polled only while visible or running.

**Tech Stack:** TypeScript, React 19, Vitest, Node test runner, PiUI host command protocol, existing PiUI stores and tool renderer components.

---

## Task 1: Secure Subagent Artifact Read Command

**Files:**
- Create: `packages/server/src/host/subagent-artifacts.ts`
- Create: `packages/server/src/host/subagent-artifacts.test.ts`
- Modify: `packages/server/src/host/command-table.ts`
- Modify: `packages/protocol/src/host-command-specs.ts`
- Modify: `packages/protocol/src/registry.ts`
- Modify: `packages/app/src/pi/transport/index.ts`

### Step 1: Write failing server tests

Cover a valid ranged text read under the OS temp directory, a valid read under `~/.pi/agent`, rejection outside approved roots, rejection of symlinks, rejection of unsupported file extensions, and pagination metadata.

Desired API:

```ts
export type SubagentArtifactReadResponse = {
  path: string
  content: string
  offset: number
  nextOffset: number
  size: number
  complete: boolean
  mtimeMs: number
}

readSubagentArtifact(path, { offset, maxBytes })
```

Run:

```powershell
npm test -w @piui/server -- src/host/subagent-artifacts.test.ts
```

Expected: FAIL because the module and host command do not exist.

### Step 2: Implement the minimal secure reader

Allow regular `.json`, `.jsonl`, `.log`, and `.md` files under canonical `os.tmpdir()`, canonical `~/.pi/agent`, or an explicitly registered workspace root. Reject symbolic links and canonical path escapes. Read at most 2 MiB per request and at most 64 MiB per artifact.

Add `subagents.readArtifact` to the host command registry with parameters:

```ts
{
  path: string
  workspacePath?: string
  offset?: number
  maxBytes?: number
}
```

Expose `readSubagentArtifact(...)` in the app transport.

### Step 3: Verify green

Run the focused server test again, then `npm run typecheck -w @piui/server`.

## Task 2: Normalize Tool Results and Live Partial Results

**Files:**
- Create: `packages/app/src/pi/subagents/types.ts`
- Create: `packages/app/src/pi/subagents/normalize.ts`
- Create: `packages/app/src/pi/subagents/normalize.test.ts`
- Modify: `packages/app/src/pi/liveToolOutput.ts`
- Modify: `packages/app/src/pi/liveToolOutput.test.ts`
- Modify: `packages/app/src/pi/eventStream.ts`

### Step 1: Write failing normalization tests

Cover:

- foreground `details.results[]` with messages/session/transcript metadata
- async root with `asyncId` and `asyncDir`
- workflow children and progress states
- `subagent_wait` completions and artifact paths
- management actions that update a run but create no child
- compatible `subagent_spawn`, `subagent_send`, `subagent_manage`, and `subagent_mailbox` names
- malformed payloads

Normalized types:

```ts
type SubagentStatus = 'pending' | 'running' | 'completed' | 'failed' | 'paused' | 'stopped'

type SubagentChild = {
  id: string
  runId: string
  toolCallId: string
  parentSessionId: string
  agent: string
  title: string
  status: SubagentStatus
  index: number
  sessionFile?: string
  transcriptPath?: string
  asyncDir?: string
  currentTool?: string
  error?: string
  output?: string
}
```

### Step 2: Preserve structured live partial results

Extend the existing live tool output entry to retain the raw `partialResult` alongside text. Add `useLiveToolResult(toolCallId)`. In `eventStream.ts`, store both text and the structured partial result on `tool_execution_update`.

### Step 3: Verify green

Run:

```powershell
npm run test:run -w @piui/app -- src/pi/subagents/normalize.test.ts src/pi/liveToolOutput.test.ts
```

## Task 3: Parse and Load Complete Transcripts

**Files:**
- Create: `packages/app/src/pi/subagents/transcript.ts`
- Create: `packages/app/src/pi/subagents/transcript.test.ts`
- Create: `packages/app/src/pi/subagents/useSubagentRun.ts`
- Create: `packages/app/src/pi/subagents/store.ts`

### Step 1: Write failing parser tests

Parse artifact version 1 records for `message`, `tool_start`, `tool_end`, `stdout`, `stderr`, and `truncated`. Preserve message content, thinking blocks, tool arguments, tool results, errors, timestamps, and order. Skip malformed lines with a bounded warning and reject unsupported versions.

Also parse native Pi session JSONL entries when a child has `sessionFile` but no transcript artifact.

### Step 2: Implement the loader and store

The hook reads `asyncDir/status.json` to discover child paths, then reads transcript/session files in 2 MiB pages. Poll status and the active transcript while a child is running; stop polling after a terminal state. Cache by path, mtime, and size.

The external store is keyed by parent session id and exposes:

```ts
upsertRun(parentSessionId, toolCallId, run)
setSelectedChild(childId)
getChildren(parentSessionId)
getSelectedChildId()
subscribe(listener)
```

### Step 3: Verify green

Run the parser/store suites and confirm malformed input never throws from a React render path.

## Task 4: Render Subagents in Tool Cards

**Files:**
- Modify: `packages/app/src/features/message/tools/registry.tsx`
- Modify: `packages/app/src/features/message/parts/ToolPartView.tsx`
- Modify: `packages/app/src/features/message/tools/renderers/TaskRenderer.tsx`
- Modify: `packages/app/src/features/message/tools/renderers/TaskRenderer.test.tsx`
- Modify: `packages/app/src/locales/en/message.json`
- Modify: `packages/app/src/locales/zh-CN/message.json`

### Step 1: Write failing component tests

Assert that all supported subagent tool names select `TaskRenderer`, foreground children render live progress, background children discovered from status render separately, transcript records expose messages/tool inputs/tool outputs/errors, and fallback final output is shown only when no complete transcript exists.

### Step 2: Implement child transcript UI

Use compact child headers with status indicators and disclosure controls. Render message records as chat content and tool records with existing `ContentBlock` patterns. A sidebar selection expands and scrolls the matching task card into view.

Keep the current task header behavior for the legacy `task` tool.

### Step 3: Verify green

Run the focused TaskRenderer and ToolPartView tests.

## Task 5: Show Virtual Children in the Sidebar

**Files:**
- Modify: `packages/app/src/features/chat/sidebar/SessionChildrenSlot.tsx`
- Create: `packages/app/src/features/chat/sidebar/SubagentChildRow.tsx`
- Create: `packages/app/src/features/chat/sidebar/SubagentChildRow.test.tsx`
- Modify: `packages/app/src/types/session.ts` only if a read-only display type is needed

### Step 1: Write failing sidebar tests

Verify running/completed/failed status, parent navigation, selection of the child transcript, and deduplication when a real child session with the same canonical `sessionFile` already exists.

### Step 2: Implement virtual rows

Append virtual rows below real child sessions in `SessionChildrenSlot`. Clicking a row first selects the child in the subagent store, then selects the parent session so the matching `TaskRenderer` opens in the main area. Virtual rows have no rename/delete controls and never enter Pi session persistence.

### Step 3: Verify green

Run sidebar component tests and the existing session hierarchy tests.

## Task 6: Full Verification and Visual QA

Run:

```powershell
npm run test:run -w @piui/app
npm test -w @piui/server
npm run typecheck
npm run build
```

Start the development server, exercise a fixture transcript in the app, and take desktop and narrow viewport screenshots. Confirm no overlaps, no duplicate child rows, readable long tool payloads, and stable layout while polling.

Review `git diff --check` and ensure the unrelated existing `package-lock.json`, `.superpowers/`, and `temp/` changes are not committed.
