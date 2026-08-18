# Pi Subagents Visibility Design

## Goal

PiUI will render `nicobailon/pi-subagents` runs as first-class child work without modifying the upstream Pi runtime. Users can see a run in the parent tool card, discover its children in the sidebar, and inspect the complete child transcript including messages, tool calls, tool inputs, tool results, stdout, stderr, errors, and final output.

The integration must also tolerate the currently installed `@narumitw/pi-subagents` result shapes when they expose equivalent session or transcript metadata.

## Constraints

- Do not change Pi's model loop, `AgentSession`, tool execution semantics, or the third-party extensions.
- Prefer the existing PiUI app transport, session list, event stream, and message renderers.
- Treat all extension metadata and transcript records as untrusted input.
- Preserve existing task rendering for unrelated tools.
- Support foreground, background, workflow, wait/completion, steering, and management results without inventing fake chat messages.

## Data Sources

The adapter reads structured tool execution data already present in PiUI timelines:

1. `details.results[]` for foreground children, including `sessionFile`, `transcriptPath`, progress, error, and output metadata.
2. `details.asyncId` and `details.asyncDir` for background and workflow roots.
3. `details.completions[]` and their child artifact paths for `subagent_wait` completions.
4. Live `details.progress[]` snapshots delivered through tool execution updates.
5. Existing Pi session list entries whose `parentSessionPath` links them to the parent session.

The preferred transcript source is the child session file because PiUI already knows how to preview and open Pi JSONL sessions. The extension transcript artifact is the fallback and is parsed as versioned JSONL records. Plain output text is the final fallback and is labeled as output, not as a complete transcript.

## Architecture

### Subagent Result Adapter

Create a small pure TypeScript adapter in the app layer. It recognizes the `subagent`, `subagent_wait`, and compatible legacy tool families and returns normalized run and child descriptors.

Each child descriptor contains:

- stable identity derived from run id, child index, and tool call id
- parent session id and parent session path when available
- agent name, task title, mode, and lifecycle state
- session file and transcript artifact paths
- current tool, activity timestamps, error, and final output

Unknown fields are ignored. Invalid paths and malformed arrays do not throw from rendering.

### Transcript Store

Create an external store keyed by normalized child id. It merges live tool snapshots with completed tool results and exposes immutable snapshots to React.

The first implementation uses data already received through the parent session event stream. It does not poll arbitrary directories from React. If a child has a real Pi session file, the existing session preview/open path remains authoritative. Transcript artifacts are read only through an existing trusted host file API or the desktop file bridge.

### Parent Tool Card

Extend `TaskRenderer` so recognized subagent tools show one row per normalized child. Running children display their current activity. Expanding a child renders its transcript with the existing message and tool renderers. Completed fallback output stays collapsible and is not duplicated when a full transcript is available.

Management-only actions such as status, steer, interrupt, resume, and wait are rendered as updates to the matching run rather than new virtual agents.

### Sidebar

Real child Pi sessions continue to use `parentSessionPath` and the existing hierarchy. For children that have transcript data but are not listed by Pi's `SessionManager`, PiUI adds virtual child rows attached to the parent session. Selecting a virtual child opens the transcript view; selecting a real child opens the existing session route.

Virtual rows are UI-only projections. They are not written into Pi session files and cannot collide with real session ids.

## Data Flow

1. Parent session receives a tool call or live tool update.
2. The adapter normalizes the execution into run and child descriptors.
3. The transcript store merges the snapshot and notifies the task card and sidebar.
4. A real `sessionFile` is matched against the session list and displayed as a real child session.
5. Otherwise, a virtual child row is created from transcript metadata.
6. Selecting the child loads the real Pi session or the versioned transcript artifact.
7. Completion, failure, interruption, wait, and steering results update the same descriptor.

## Error Handling

- Malformed metadata falls back to the existing generic tool renderer.
- Missing session files fall back to transcript artifacts, then final output.
- Unsupported transcript versions render a bounded raw-text notice instead of guessing the schema.
- Transcript records are size-bounded and rendered as text; terminal control sequences and HTML are never executed.
- A child that disappears from a live snapshot remains visible while its parent tool execution exists.

## Testing

- Unit-test normalization for foreground, background, workflow, wait completion, management, malformed, and compatible legacy payloads.
- Unit-test transcript JSONL parsing for messages, tool calls, tool results, stdout, stderr, truncation, malformed lines, and unsupported versions.
- Component-test the task card for running, completed, failed, and fallback states.
- Test sidebar merging so virtual children do not duplicate real `parentSessionPath` sessions.
- Run app typecheck, focused Vitest suites, full app tests, and production build.
- Verify the running UI in desktop and narrow browser viewports with screenshots.

## Scope Boundary

This feature modifies PiUI only. If later verification proves that a required artifact is not reachable through any existing PiUI transport, the smallest permitted follow-up is a PiUI-owned host/protocol read endpoint. Upstream Pi and the third-party subagent extensions remain unchanged.
