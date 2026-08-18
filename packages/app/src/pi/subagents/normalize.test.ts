import { describe, expect, it } from 'vitest'
import { isSubagentToolName, normalizeSubagentExecution } from './normalize'

const base = {
  toolCallId: 'call-1',
  parentSessionId: 'parent-1',
}

describe('isSubagentToolName', () => {
  it('recognizes nicobailon and compatible tool families', () => {
    for (const name of ['subagent', 'subagent_wait', 'subagent_spawn', 'subagent_send', 'subagent_manage', 'subagent_mailbox', 'task']) {
      expect(isSubagentToolName(name)).toBe(true)
    }
    expect(isSubagentToolName('bash')).toBe(false)
  })
})

describe('normalizeSubagentExecution', () => {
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
          results: [{
            index: 0,
            agent: 'reviewer',
            task: 'Review the patch',
            exitCode: 0,
            sessionFile: 'C:\\sessions\\child.jsonl',
            transcriptPath: 'C:\\artifacts\\child_transcript.jsonl',
            finalOutput: 'Looks good',
          }],
        },
      },
    })

    expect(run).toMatchObject({
      id: 'run-foreground',
      mode: 'single',
      status: 'completed',
      title: 'Review the patch',
    })
    expect(run?.children).toEqual([expect.objectContaining({
      id: 'run-foreground:0',
      agent: 'reviewer',
      status: 'completed',
      sessionFile: 'C:\\sessions\\child.jsonl',
      transcriptPath: 'C:\\artifacts\\child_transcript.jsonl',
      output: 'Looks good',
    })])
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
          progress: [{
            index: 0,
            agent: 'scout',
            status: 'running',
            task: 'Inspect the codebase',
            currentTool: 'read',
            currentPath: 'src/app.ts',
          }],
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
          completions: [{
            runId: 'async-123',
            state: 'complete',
            success: true,
            results: [{
              runId: 'child-1',
              agent: 'worker',
              success: true,
              artifactPaths: { transcriptPath: 'C:\\artifacts\\worker_transcript.jsonl' },
            }],
          }],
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
})
