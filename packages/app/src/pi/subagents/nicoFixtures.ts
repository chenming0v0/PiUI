// Sanitized fixtures for the installed Nico `pi-subagents@0.51.0` protocol.
// They mirror the observed payloads: management calls carry `mode:"management"`
// with `results:[]`, an async launch only acknowledges `runId/asyncId/asyncDir`,
// and every later lifecycle fact arrives through `asyncDir/status.json`.

export const nicoAgentListResult = {
  content: [{ type: 'text', text: 'Executable agents:\n- scout (builtin): Fast codebase recon' }],
  details: { mode: 'management', results: [] },
} as const

export const nicoStatusResult = {
  content: [
    {
      type: 'text',
      text: [
        'Run root-run',
        'state: running',
        'children: 1',
        '  [0] scout running',
      ].join('\n'),
    },
  ],
  details: { mode: 'management', results: [] },
} as const

export const nicoAsyncWorkflowLaunchResult = {
  content: [
    {
      type: 'text',
      text: 'Async workflow [root-run] started. Use action="status" with id="root-run" to inspect it.',
    },
  ],
  details: {
    mode: 'workflow',
    runId: 'root-run',
    asyncId: 'root-run',
    asyncDir: 'C:\\Temp\\pi-subagents\\root-run',
    results: [],
  },
} as const

export const nicoRunningStatus = {
  runId: 'root-run',
  mode: 'workflow',
  state: 'running',
  asyncDir: 'C:\\Temp\\pi-subagents\\root-run',
  steps: [
    {
      agent: 'scout',
      workflowKey: 'main',
      status: 'running',
      sessionFile: 'C:\\sessions\\child.jsonl',
    },
  ],
} as const

export const nicoCompletedStatus = {
  runId: 'root-run',
  mode: 'workflow',
  state: 'complete',
  asyncDir: 'C:\\Temp\\pi-subagents\\root-run',
  steps: [
    {
      agent: 'scout',
      workflowKey: 'main',
      runId: 'child-run',
      status: 'completed',
      sessionFile: 'C:\\sessions\\child.jsonl',
      transcriptPath: 'artifacts\\scout_transcript.jsonl',
    },
  ],
} as const

export const nicoRootFailureStatus = {
  runId: 'root-run',
  mode: 'workflow',
  state: 'failed',
  error: 'ReferenceError: require is not defined',
  steps: [],
} as const

export const nicoStaleRunnerStatus = {
  runId: 'root-run',
  mode: 'workflow',
  state: 'failed',
  asyncDir: 'C:\\Temp\\pi-subagents\\root-run',
  steps: [
    {
      agent: 'scout',
      workflowKey: 'main',
      runId: 'child-run',
      status: 'failed',
      sessionFile: 'C:\\sessions\\child.jsonl',
      error: 'Async runner process 123052 exited or disappeared before finishing.',
    },
  ],
} as const
