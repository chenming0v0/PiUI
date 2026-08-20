import { describe, expect, it } from 'vitest'
import {
  isSubagentManagementExecution,
  isSubagentRedactedText,
  isSubagentToolName,
  mergeSubagentStatus,
  normalizeSubagentExecution,
  subagentChildLabel,
} from './normalize'
import {
  nicoAgentListResult,
  nicoAsyncWorkflowLaunchResult,
  nicoCompletedStatus,
  nicoRootFailureStatus,
  nicoRunningStatus,
  nicoStaleRunnerStatus,
  nicoStatusResult,
} from './nicoFixtures'

const base = {
  toolCallId: 'call-1',
  parentSessionId: 'parent-1',
}

describe('isSubagentToolName', () => {
  it('recognizes nicobailon and compatible tool families', () => {
    for (const name of [
      'Agent',
      'get_subagent_result',
      'steer_subagent',
      'subagent',
      'subagent_wait',
      'subagent_spawn',
      'subagent_send',
      'subagent_manage',
      'subagent_mailbox',
      'subagent_consult',
      'subagent-consult',
      'Subagent Consult',
      'task',
    ]) {
      expect(isSubagentToolName(name)).toBe(true)
    }
    expect(isSubagentToolName('bash')).toBe(false)
  })

  it('normalizes a running consult call as a discoverable child task', () => {
    const run = normalizeSubagentExecution({
      ...base,
      toolName: 'subagent_consult',
      arguments: {
        agent: 'explorer',
        task: 'Inspect the PiUI project structure',
        cwd: 'C:\\repo',
        timeoutMs: 120_000,
        thinkingLevel: 'low',
      },
    })

    expect(run).toMatchObject({
      toolName: 'subagent_consult',
      title: 'Inspect the PiUI project structure',
      status: 'running',
      management: false,
      children: [
        expect.objectContaining({
          agent: 'explorer',
          title: 'Inspect the PiUI project structure',
          status: 'running',
        }),
      ],
    })
  })

  it('does not expose Nico prompt-redaction sentinels as child labels', () => {
    expect(isSubagentRedactedText('[prompt redacted]')).toBe(true)
    expect(isSubagentRedactedText('<task redacted>')).toBe(true)
    expect(isSubagentRedactedText('Review the renderer')).toBe(false)

    const run = normalizeSubagentExecution({
      ...base,
      toolName: 'subagent',
      arguments: { agent: 'reviewer', task: '[prompt redacted]' },
      result: { details: { task: '[prompt redacted]', agent: 'reviewer' } },
    })

    expect(run?.title).toBe('reviewer')
    expect(run?.children[0].title).toBe('reviewer')
    expect(subagentChildLabel({ title: '[prompt redacted]', agent: 'reviewer' })).toBe('reviewer')
  })

  it('projects consult task and live activity into an inline transcript', () => {
    const run = normalizeSubagentExecution({
      ...base,
      toolName: 'subagent_consult',
      arguments: {
        agent: 'explorer',
        task: 'Explore the codebase structure',
      },
      liveResult: {
        content: [{ type: 'text', text: '(running...)' }],
        details: {
          agent: 'explorer',
          child: { partialOutput: 'The project is a TypeScript monorepo.' },
          progress: {
            phase: 'running',
            recentActivity: [
              { type: 'text', text: 'I will inspect the root structure first.' },
              { type: 'toolCall', name: 'ls', args: { path: 'C:/repo', limit: 20 } },
              { type: 'toolCall', name: 'read', args: { path: 'C:/repo/package.json' } },
            ],
            recentActivityTotal: 3,
          },
        },
      },
    })

    expect(run?.children[0]).toMatchObject({
      currentTool: 'read',
      currentPath: 'C:/repo/package.json',
      output: 'The project is a TypeScript monorepo.',
    })
    expect(run?.children[0].output).not.toBe('(running...)')
    expect(run?.children[0].inlineTranscript?.records).toEqual([
      {
        kind: 'message',
        message: {
          role: 'user',
          content: [{ type: 'text', text: 'Task: Explore the codebase structure' }],
        },
      },
      {
        kind: 'message',
        message: {
          role: 'assistant',
          content: [{ type: 'thinking', thinking: 'I will inspect the root structure first.' }],
        },
      },
      {
        kind: 'tool_start',
        toolCallId: 'call-1:consult:1',
        toolName: 'ls',
        argsPayload: '{"path":"C:/repo","limit":20}',
      },
      {
        kind: 'tool_start',
        toolCallId: 'call-1:consult:2',
        toolName: 'read',
        argsPayload: '{"path":"C:/repo/package.json"}',
      },
      {
        kind: 'message',
        message: {
          role: 'assistant',
          content: [{ type: 'text', text: 'The project is a TypeScript monorepo.' }],
        },
      },
    ])
  })

  it('projects live consult child messages into the shared transcript', () => {
    const run = normalizeSubagentExecution({
      ...base,
      toolName: 'subagent_consult',
      arguments: {
        agent: 'explorer',
        task: 'Explore the codebase structure',
      },
      liveResult: {
        content: [{ type: 'text', text: '(running...)' }],
        details: {
          agent: 'explorer',
          child: {
            messages: [
              {
                role: 'assistant',
                reasoning_content: 'I will inspect the root structure first.',
                tool_calls: [
                  {
                    id: 'call-read-1',
                    type: 'function',
                    function: { name: 'read', arguments: '{"path":"C:/repo/package.json"}' },
                  },
                ],
              },
              {
                role: 'toolResult',
                toolCallId: 'call-read-1',
                toolName: 'read',
                content: [{ type: 'text', text: '{"name":"piui"}' }],
              },
            ],
          },
          progress: { phase: 'running', recentActivity: [], recentActivityTotal: 0 },
        },
      },
    })

    expect(run?.children[0].inlineTranscript?.records).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          kind: 'message',
          message: expect.objectContaining({
            role: 'assistant',
            content: [
              { type: 'thinking', thinking: 'I will inspect the root structure first.' },
              {
                type: 'toolCall',
                id: 'call-read-1',
                name: 'read',
                arguments: { path: 'C:/repo/package.json' },
              },
            ],
          }),
        }),
        expect.objectContaining({ kind: 'message', message: expect.objectContaining({ role: 'toolResult' }) }),
      ]),
    )
  })

  it('uses stable absolute activity ids when the consult progress window advances', () => {
    const run = normalizeSubagentExecution({
      ...base,
      toolName: 'subagent_consult',
      arguments: { agent: 'explorer', task: 'Inspect files' },
      liveResult: {
        details: {
          child: { partialOutput: 'Still working' },
          progress: {
            phase: 'running',
            recentActivity: [
              { type: 'toolCall', name: 'ls', args: { path: 'C:/repo/packages' } },
              { type: 'toolCall', name: 'read', args: { path: 'C:/repo/package.json' } },
            ],
            recentActivityTotal: 5,
          },
        },
      },
    })

    expect(run?.children[0].inlineTranscript?.records).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ kind: 'tool_start', toolCallId: 'call-1:consult:3', toolName: 'ls' }),
        expect.objectContaining({ kind: 'tool_start', toolCallId: 'call-1:consult:4', toolName: 'read' }),
      ]),
    )
  })
})

describe('normalizeSubagentExecution', () => {
  it('normalizes the current Agent background result and its output transcript', () => {
    const run = normalizeSubagentExecution({
      ...base,
      toolName: 'Agent',
      arguments: {
        subagent_type: 'Explore',
        description: 'Inspect session hierarchy',
        prompt: 'Trace the session hierarchy implementation.',
        run_in_background: true,
      },
      result: {
        content: [
          {
            type: 'text',
            text: [
              'Agent started in background.',
              'Agent ID: agent-current-1',
              'Type: Explore',
              'Description: Inspect session hierarchy',
              'Output file: C:\\Temp\\pi-subagents\\agent-current-1.output',
            ].join('\n'),
          },
        ],
        details: {
          status: 'background',
          agentId: 'agent-current-1',
          displayName: 'Explore',
          description: 'Inspect session hierarchy',
          subagentType: 'Explore',
        },
      },
    })

    expect(run).toMatchObject({
      id: 'agent-current-1',
      title: 'Inspect session hierarchy',
      background: true,
      status: 'running',
    })
    expect(run?.children).toEqual([
      expect.objectContaining({
        agent: 'Explore',
        title: 'Inspect session hierarchy',
        status: 'running',
        transcriptPath: 'C:\\Temp\\pi-subagents\\agent-current-1.output',
      }),
    ])
  })

  it('treats current result and steer tools as management updates', () => {
    for (const toolName of ['get_subagent_result', 'steer_subagent']) {
      const run = normalizeSubagentExecution({
        ...base,
        toolName,
        arguments: { agent_id: 'agent-current-1', message: 'Continue' },
        result: { content: [{ type: 'text', text: 'Accepted' }], details: {} },
      })

      expect(run).toMatchObject({ id: 'agent-current-1', management: true })
      expect(run?.children).toEqual([])
    }
  })

  it('normalizes a foreground child with complete transcript metadata', () => {
    const run = normalizeSubagentExecution({
      ...base,
      toolName: 'subagent',
      arguments: { agent: 'reviewer', task: 'Review the patch' },
      result: {
        content: [{ type: 'text', text: 'Review complete' }],
        details: {
          mode: 'single',
          runId: 'run-foreground',
          results: [
            {
              index: 0,
              agent: 'reviewer',
              task: 'Review the patch',
              exitCode: 0,
              sessionFile: 'C:\\sessions\\child.jsonl',
              transcriptPath: 'C:\\artifacts\\child_transcript.jsonl',
              finalOutput: 'Looks good',
            },
          ],
        },
      },
    })

    expect(run).toMatchObject({
      id: 'run-foreground',
      mode: 'single',
      status: 'completed',
      title: 'Review the patch',
    })
    expect(run?.children).toEqual([
      expect.objectContaining({
        id: 'run-foreground:0',
        agent: 'reviewer',
        status: 'completed',
        sessionFile: 'C:\\sessions\\child.jsonl',
        transcriptPath: 'C:\\artifacts\\child_transcript.jsonl',
        output: 'Looks good',
      }),
    ])
  })

  it('preserves inline child messages as a complete transcript', () => {
    const run = normalizeSubagentExecution({
      ...base,
      toolName: 'subagent',
      arguments: { agent: 'explorer', task: 'Inspect the workspace' },
      result: {
        content: [{ type: 'text', text: 'Finished' }],
        details: {
          mode: 'single',
          results: [
            {
              agent: 'explorer',
              task: 'Inspect the workspace',
              exitCode: 0,
              messages: [
                {
                  role: 'user',
                  content: [{ type: 'text', text: 'Task: Inspect the workspace' }],
                  timestamp: 10,
                },
                {
                  role: 'assistant',
                  content: [
                    { type: 'thinking', thinking: 'List the directory first.' },
                    { type: 'toolCall', id: 'tool-1', name: 'ls', arguments: { path: 'C:/repo', limit: 10 } },
                  ],
                  timestamp: 20,
                },
                {
                  role: 'toolResult',
                  toolCallId: 'tool-1',
                  toolName: 'ls',
                  content: [{ type: 'text', text: 'README.md' }],
                  isError: false,
                  timestamp: 30,
                },
              ],
            },
          ],
        },
      },
    })

    const inlineTranscript = (
      run?.children[0] as unknown as {
        inlineTranscript?: { records: Array<{ kind: string; message?: { role?: string } }> }
      }
    )?.inlineTranscript

    expect(inlineTranscript?.records).toEqual([
      expect.objectContaining({ kind: 'message', message: expect.objectContaining({ role: 'user' }) }),
      expect.objectContaining({ kind: 'message', message: expect.objectContaining({ role: 'assistant' }) }),
      expect.objectContaining({ kind: 'message', message: expect.objectContaining({ role: 'toolResult' }) }),
    ])
  })

  it('uses structured live progress before a blocking tool result exists', () => {
    const run = normalizeSubagentExecution({
      ...base,
      toolName: 'subagent',
      arguments: { agent: 'scout', task: 'Inspect the codebase' },
      liveResult: {
        content: [{ type: 'text', text: 'Reading files' }],
        details: {
          mode: 'single',
          runId: 'run-live',
          results: [],
          progress: [
            {
              index: 0,
              agent: 'scout',
              status: 'running',
              task: 'Inspect the codebase',
              currentTool: 'read',
              currentPath: 'src/app.ts',
            },
          ],
        },
      },
    })

    expect(run?.status).toBe('running')
    expect(run?.children[0]).toMatchObject({
      agent: 'scout',
      status: 'running',
      currentTool: 'read',
      currentPath: 'src/app.ts',
    })
  })

  it('creates a discoverable background root before status.json reveals its children', () => {
    const run = normalizeSubagentExecution({
      ...base,
      toolName: 'subagent',
      arguments: { agent: 'worker', task: 'Implement the feature', async: true },
      result: {
        content: [{ type: 'text', text: 'Started' }],
        details: {
          mode: 'single',
          asyncId: 'async-123',
          asyncDir: 'C:\\Temp\\pi-subagents\\async-123',
          background: true,
          results: [],
        },
      },
    })

    expect(run).toMatchObject({ id: 'async-123', status: 'running', background: true })
    expect(run?.children[0]).toMatchObject({
      id: 'async-123:0',
      agent: 'worker',
      status: 'running',
      asyncDir: 'C:\\Temp\\pi-subagents\\async-123',
    })
  })

  it('does not invent a placeholder child for a workflow root', () => {
    const run = normalizeSubagentExecution({
      ...base,
      toolName: 'subagent',
      arguments: { workflowScript: 'parallel scout and builder' },
      result: {
        content: [{ type: 'text', text: 'Workflow started' }],
        details: {
          mode: 'workflow',
          asyncId: 'workflow-1',
          asyncDir: 'C:\\Temp\\pi-subagents\\workflow-1',
          workflowScript: 'parallel scout and builder',
          results: [],
        },
      },
    })

    expect(run?.status).toBe('running')
    expect(run?.children).toEqual([])
  })

  it('normalizes subagent_wait completions and their transcript artifacts', () => {
    const run = normalizeSubagentExecution({
      ...base,
      toolName: 'subagent_wait',
      arguments: { id: 'async-123' },
      result: {
        content: [{ type: 'text', text: 'Completed' }],
        details: {
          mode: 'management',
          results: [],
          completions: [
            {
              runId: 'async-123',
              state: 'complete',
              success: true,
              results: [
                {
                  runId: 'child-1',
                  agent: 'worker',
                  success: true,
                  artifactPaths: { transcriptPath: 'C:\\artifacts\\worker_transcript.jsonl' },
                },
              ],
            },
          ],
        },
      },
    })

    expect(run?.id).toBe('async-123')
    expect(run?.children[0]).toMatchObject({
      id: 'child-1:0',
      agent: 'worker',
      status: 'completed',
      transcriptPath: 'C:\\artifacts\\worker_transcript.jsonl',
    })
  })

  it('preserves mixed child outcomes inside an aggregate completion', () => {
    const run = normalizeSubagentExecution({
      ...base,
      toolName: 'subagent_wait',
      arguments: { id: 'async-mixed' },
      result: {
        content: [{ type: 'text', text: 'Completed with one failure' }],
        details: {
          completions: [
            {
              runId: 'async-mixed',
              state: 'complete',
              success: false,
              results: [
                { runId: 'child-ok', agent: 'scout', success: true },
                { runId: 'child-failed', agent: 'builder', success: false, error: 'Build failed' },
              ],
            },
          ],
        },
      },
    })

    expect(run?.children.map(child => child.status)).toEqual(['completed', 'failed'])
  })

  it('recognizes legacy spawn metadata but does not invent children for send/manage/mailbox actions', () => {
    const spawn = normalizeSubagentExecution({
      ...base,
      toolName: 'subagent_spawn',
      arguments: { task: 'Run checks', agent: 'tester' },
      result: {
        content: [{ type: 'text', text: 'Spawned' }],
        details: { agentId: 'agent-9', sessionFile: 'C:\\sessions\\agent-9.jsonl' },
      },
    })
    expect(spawn?.children[0]).toMatchObject({
      id: 'agent-9:0',
      agent: 'tester',
      status: 'running',
      sessionFile: 'C:\\sessions\\agent-9.jsonl',
    })

    for (const toolName of ['subagent_send', 'subagent_manage', 'subagent_mailbox']) {
      const management = normalizeSubagentExecution({
        ...base,
        toolName,
        arguments: { id: 'agent-9', message: 'Continue' },
        result: { content: [{ type: 'text', text: 'Accepted' }], details: {} },
      })
      expect(management?.management).toBe(true)
      expect(management?.children).toEqual([])
    }
  })

  it('returns null for malformed or unrelated tool executions', () => {
    expect(normalizeSubagentExecution({ ...base, toolName: 'bash', arguments: {} })).toBeNull()
    expect(normalizeSubagentExecution({ ...base, toolName: 'subagent', arguments: 'bad' })).not.toBeNull()
  })

  it('merges async status.json children and resolves terminal state', () => {
    const initial = normalizeSubagentExecution({
      ...base,
      toolName: 'subagent',
      arguments: { agent: 'worker', task: 'Implement', async: true },
      result: {
        details: { mode: 'single', asyncId: 'async-1', asyncDir: 'C:\\runs\\async-1', results: [] },
      },
    })!

    const merged = mergeSubagentStatus(initial, {
      runId: 'async-1',
      state: 'complete',
      asyncDir: 'C:\\runs\\async-1',
      steps: [
        {
          agent: 'worker',
          status: 'complete',
          sessionFile: 'C:\\sessions\\worker.jsonl',
          transcriptPath: 'artifacts\\worker_transcript.jsonl',
        },
      ],
    })

    expect(merged.status).toBe('completed')
    expect(merged.children[0]).toMatchObject({
      status: 'completed',
      sessionFile: 'C:\\sessions\\worker.jsonl',
      transcriptPath: 'artifacts\\worker_transcript.jsonl',
    })
  })

  it('treats rejected async runs and children as failed', () => {
    const initial = normalizeSubagentExecution({
      ...base,
      toolName: 'subagent',
      arguments: { agent: 'worker', task: 'Implement', async: true },
      result: { details: { asyncId: 'async-rejected', asyncDir: 'C:\\runs\\async-rejected' } },
    })!

    const merged = mergeSubagentStatus(initial, {
      runId: 'async-rejected',
      state: 'rejected',
      steps: [{ agent: 'worker', status: 'rejected', error: 'Capacity limit' }],
    })

    expect(merged.status).toBe('failed')
    expect(merged.children[0].status).toBe('failed')
  })
})

describe('nico pi-subagents protocol', () => {
  it('classifies management actions without inventing a child task', () => {
    expect(isSubagentManagementExecution('subagent', { action: 'list' })).toBe(true)
    expect(isSubagentManagementExecution('subagent', { action: 'status', id: 'root-run' })).toBe(true)
    expect(isSubagentManagementExecution('Subagent', { action: 'watchdog.configure' })).toBe(true)
    expect(isSubagentManagementExecution('subagent_wait', { id: 'root-run' })).toBe(true)
    expect(isSubagentManagementExecution('subagent', { agent: 'scout', task: 'Recon' })).toBe(false)
    expect(isSubagentManagementExecution('bash', { command: 'ls' })).toBe(false)
  })

  it('does not turn management result or progress payloads into execution children', () => {
    const run = normalizeSubagentExecution({
      ...base,
      toolName: 'subagent_wait',
      arguments: { id: 'root-run' },
      result: {
        details: {
          mode: 'management',
          results: [{ agent: 'scout', status: 'completed', output: 'Finished' }],
          progress: [{ agent: 'scout', status: 'running' }],
        },
      },
    })

    expect(run).toMatchObject({ management: true })
    expect(run?.children).toEqual([])
  })
  it('keeps action=list a plain management result', () => {
    const run = normalizeSubagentExecution({
      ...base,
      toolName: 'subagent',
      arguments: { action: 'list' },
      result: nicoAgentListResult,
    })

    expect(run?.management).toBe(true)
    expect(run?.children).toEqual([])
    expect(run?.error).toBeUndefined()
  })

  it('keeps action=status a management update of the targeted run', () => {
    const run = normalizeSubagentExecution({
      ...base,
      toolCallId: 'call-status',
      toolName: 'subagent',
      arguments: { action: 'status', id: 'root-run' },
      result: nicoStatusResult,
    })

    expect(run).toMatchObject({ id: 'root-run', management: true })
    expect(run?.children).toEqual([])
  })

  it('does not turn the async launch acknowledgement into child output', () => {
    const run = normalizeSubagentExecution({
      ...base,
      toolName: 'subagent',
      arguments: { agent: 'scout', task: 'Recon the repo', async: true },
      result: {
        content: [{ type: 'text', text: 'Async run [async-ack] started. Use action="status" to inspect it.' }],
        details: { mode: 'single', asyncId: 'async-ack', asyncDir: 'C:\\Temp\\pi-subagents\\async-ack', results: [] },
      },
    })

    expect(run?.children[0]).toMatchObject({ id: 'async-ack:0', status: 'running' })
    expect(run?.children[0].output).toBeUndefined()
  })

  it('keeps one stable child identity while the Nico child run id appears later', () => {
    const launch = normalizeSubagentExecution({
      ...base,
      toolName: 'subagent',
      arguments: { agent: 'scout', task: 'Recon the repo', async: true },
      result: nicoAsyncWorkflowLaunchResult,
    })!

    expect(launch).toMatchObject({ id: 'root-run', status: 'running', background: true })
    expect(launch.children).toEqual([])

    const running = mergeSubagentStatus(launch, nicoRunningStatus)
    expect(running.children).toHaveLength(1)
    expect(running.children[0]).toMatchObject({
      id: 'root-run:0',
      runId: 'root-run',
      agent: 'scout',
      status: 'running',
      sessionFile: 'C:\\sessions\\child.jsonl',
    })

    const completed = mergeSubagentStatus(running, nicoCompletedStatus)
    expect(completed.children).toHaveLength(1)
    expect(completed.children[0]).toMatchObject({
      id: 'root-run:0',
      runId: 'child-run',
      status: 'completed',
      sessionFile: 'C:\\sessions\\child.jsonl',
      transcriptPath: 'artifacts\\scout_transcript.jsonl',
    })
    expect(completed.status).toBe('completed')
  })

  it('preserves a workflow root error when no step exists', () => {
    const launch = normalizeSubagentExecution({
      ...base,
      toolName: 'subagent',
      arguments: { agent: 'scout', task: 'Recon the repo', async: true },
      result: nicoAsyncWorkflowLaunchResult,
    })!

    const failed = mergeSubagentStatus(launch, nicoRootFailureStatus)

    expect(failed.status).toBe('failed')
    expect(failed.error).toBe('ReferenceError: require is not defined')
    expect(failed.children).toEqual([])
  })

  it('keeps the partial session path and the runner failure on a stale run', () => {
    const launch = normalizeSubagentExecution({
      ...base,
      toolName: 'subagent',
      arguments: { agent: 'scout', task: 'Recon the repo', async: true },
      result: nicoAsyncWorkflowLaunchResult,
    })!

    const stale = mergeSubagentStatus(mergeSubagentStatus(launch, nicoRunningStatus), nicoStaleRunnerStatus)

    expect(stale.status).toBe('failed')
    expect(stale.children).toHaveLength(1)
    expect(stale.children[0]).toMatchObject({
      id: 'root-run:0',
      status: 'failed',
      sessionFile: 'C:\\sessions\\child.jsonl',
      error: 'Async runner process 123052 exited or disappeared before finishing.',
    })
  })

  it('merges a workflow step whose agent label changes into the same child', () => {
    const launch = normalizeSubagentExecution({
      ...base,
      toolName: 'subagent',
      arguments: { agent: 'scout', task: 'Recon the repo', async: true },
      result: nicoAsyncWorkflowLaunchResult,
    })!

    const placeholder = mergeSubagentStatus(launch, {
      runId: 'root-run',
      mode: 'workflow',
      state: 'running',
      steps: [{ agent: 'subagent', status: 'pending' }],
    })
    const resolved = mergeSubagentStatus(placeholder, nicoRunningStatus)

    expect(resolved.children).toHaveLength(1)
    expect(resolved.children[0]).toMatchObject({ id: 'root-run:0', agent: 'scout', status: 'running' })
  })
})
