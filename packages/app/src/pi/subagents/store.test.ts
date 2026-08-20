import { beforeEach, describe, expect, it, vi } from 'vitest'
import { subagentStore, isDiscoverableSubagentChild } from './store'
import type { SubagentRun } from './types'

function run(status: SubagentRun['status'] = 'running'): SubagentRun {
  return {
    id: 'run-1',
    toolCallId: 'call-1',
    parentSessionId: 'parent-1',
    toolName: 'subagent',
    title: 'Inspect',
    mode: 'single',
    status,
    management: false,
    background: true,
    children: [
      {
        id: 'run-1:0',
        runId: 'run-1',
        toolCallId: 'call-1',
        parentSessionId: 'parent-1',
        agent: 'scout',
        title: 'Inspect',
        status,
        index: 0,
        currentTool: status === 'running' ? 'read' : undefined,
      },
    ],
  }
}

describe('subagentStore', () => {
  beforeEach(() => subagentStore.clearAll())

  it('upserts children per parent and replaces live state with terminal state', () => {
    subagentStore.upsertRun(run())
    subagentStore.upsertRun({
      ...run('completed'),
      children: [{ ...run('completed').children[0], output: 'done' }],
    })

    expect(subagentStore.getChildren('parent-1')).toEqual([
      expect.objectContaining({ id: 'run-1:0', status: 'completed', output: 'done' }),
    ])
    expect(subagentStore.getChildren('other')).toEqual([])
  })

  it('preserves live consult thinking and tools when the final result replaces partial output', () => {
    const live = run()
    live.toolName = 'subagent_consult'
    live.children[0] = {
      ...live.children[0],
      output: 'Partial answer',
      inlineTranscript: {
        source: 'session',
        warnings: [],
        records: [
          { kind: 'message', message: { role: 'user', content: [{ type: 'text', text: 'Task: Inspect' }] } },
          {
            kind: 'message',
            message: { role: 'assistant', content: [{ type: 'thinking', thinking: 'I will list files first.' }] },
          },
          {
            kind: 'tool_start',
            toolCallId: 'call-1:consult:0',
            toolName: 'ls',
            argsPayload: '{"path":"C:/repo"}',
          },
          { kind: 'message', message: { role: 'assistant', content: [{ type: 'text', text: 'Partial answer' }] } },
        ],
      },
    }
    subagentStore.upsertRun(live)

    const completed = run('completed')
    completed.toolName = 'subagent_consult'
    completed.children[0] = {
      ...completed.children[0],
      output: 'Final answer',
      inlineTranscript: {
        source: 'session',
        warnings: [],
        records: [
          { kind: 'message', message: { role: 'user', content: [{ type: 'text', text: 'Task: Inspect' }] } },
          { kind: 'message', message: { role: 'assistant', content: [{ type: 'text', text: 'Final answer' }] } },
        ],
      },
    }
    subagentStore.upsertRun(completed)

    expect(subagentStore.getChild('run-1:0')).toMatchObject({
      status: 'completed',
      output: 'Final answer',
      inlineTranscript: {
        records: [
          expect.objectContaining({ kind: 'message', message: expect.objectContaining({ role: 'user' }) }),
          expect.objectContaining({
            kind: 'message',
            message: expect.objectContaining({
              role: 'assistant',
              content: [{ type: 'thinking', thinking: 'I will list files first.' }],
            }),
          }),
          expect.objectContaining({ kind: 'tool_start', toolName: 'ls' }),
          expect.objectContaining({
            kind: 'message',
            message: expect.objectContaining({
              role: 'assistant',
              content: [{ type: 'text', text: 'Final answer' }],
            }),
          }),
        ],
      },
    })
  })

  it('tracks transcript selection and notifies subscribers', () => {
    const listener = vi.fn()
    const unsubscribe = subagentStore.subscribe(listener)
    subagentStore.selectChild('run-1:0')

    expect(subagentStore.getSelectedChildId()).toBe('run-1:0')
    expect(listener).toHaveBeenCalledOnce()
    unsubscribe()
  })

  it('tracks the child that is opened as a standalone transcript view', () => {
    subagentStore.upsertRun(run())

    subagentStore.openChild('run-1:0')

    expect(subagentStore.getSelectedChildId()).toBe('run-1:0')
    expect(subagentStore.getOpenedChildId()).toBe('run-1:0')

    subagentStore.closeChild()

    expect(subagentStore.getOpenedChildId()).toBeNull()
  })

  it('keeps opened child targets isolated between panes', () => {
    subagentStore.upsertRun(run())
    subagentStore.upsertRun({
      ...run(),
      id: 'run-2',
      toolCallId: 'call-2',
      parentSessionId: 'parent-2',
      children: [{ ...run().children[0], id: 'run-2:0', toolCallId: 'call-2', parentSessionId: 'parent-2' }],
    })

    subagentStore.openChild('run-1:0', 'parent-1', 'pane-a')
    subagentStore.openChild('run-2:0', 'parent-2', 'pane-b')

    expect(subagentStore.getOpenedChildId('pane-a')).toBe('run-1:0')
    expect(subagentStore.getOpenedChildId('pane-b')).toBe('run-2:0')
    expect(subagentStore.getSelectedChildId('parent-1', 'pane-a')).toBe('run-1:0')
    expect(subagentStore.getSelectedChildId('parent-1', 'pane-b')).toBeNull()

    subagentStore.closeChild('pane-a')
    expect(subagentStore.getOpenedChildId('pane-a')).toBeNull()
    expect(subagentStore.getOpenedChildId('pane-b')).toBe('run-2:0')
  })
  it('clears child targets for every pane when a parent session is replaced', () => {
    subagentStore.upsertRun(run())
    subagentStore.upsertRun({
      ...run(),
      id: 'run-2',
      toolCallId: 'call-2',
      parentSessionId: 'parent-2',
      children: [{ ...run().children[0], id: 'run-2:0', toolCallId: 'call-2', parentSessionId: 'parent-2' }],
    })

    subagentStore.openChild('run-1:0', 'parent-1', 'pane-a')
    subagentStore.openChild('run-1:0', 'parent-1', 'pane-b')
    subagentStore.openChild('run-2:0', 'parent-2', 'pane-c')

    subagentStore.closeChildrenForParent('parent-1')

    expect(subagentStore.getOpenedChildId('pane-a')).toBeNull()
    expect(subagentStore.getOpenedChildId('pane-b')).toBeNull()
    expect(subagentStore.getOpenedChildId('pane-c')).toBe('run-2:0')
  })

  it('only exposes children with content evidence as virtual sessions', () => {
    const placeholder = run().children[0]
    expect(isDiscoverableSubagentChild(placeholder)).toBe(false)

    subagentStore.upsertRun(run())
    expect(subagentStore.getVirtualChildren('parent-1')).toEqual([])

    for (const evidence of [
      { sessionFile: 'C:\\sessions\\child.jsonl' },
      { transcriptPath: 'C:\\artifacts\\child.jsonl' },
      { output: 'Done' },
      {
        inlineTranscript: {
          source: 'session' as const,
          warnings: [],
          records: [{ kind: 'message' as const, message: { role: 'assistant' as const, content: 'Done' } }],
        },
      },
    ]) {
      subagentStore.clearAll()
      subagentStore.upsertRun({
        ...run('completed'),
        children: [{ ...run('completed').children[0], ...evidence }],
      })
      expect(subagentStore.getVirtualChildren('parent-1')).toHaveLength(1)
    }
  })

  it('does not expose an error-only placeholder as a virtual session', () => {
    subagentStore.upsertRun({
      ...run('failed'),
      mode: 'workflow',
      children: [{ ...run('failed').children[0], agent: 'main', title: 'main', error: 'Unknown agent: explore' }],
    })

    expect(subagentStore.getVirtualChildren('parent-1')).toEqual([])
    expect(subagentStore.getChild('run-1:0')).toMatchObject({ error: 'Unknown agent: explore' })
  })

  it('never exposes a standalone management run as a virtual session', () => {
    subagentStore.upsertRun({
      ...run('completed'),
      id: 'wait-call',
      toolCallId: 'call-wait',
      toolName: 'subagent_wait',
      management: true,
      children: [
        {
          ...run('completed').children[0],
          id: 'wait-call:0',
          toolCallId: 'call-wait',
          transcriptPath: 'C:\\artifacts\\child.jsonl',
          output: 'Done',
        },
      ],
    })

    expect(subagentStore.getChildren('parent-1')).toHaveLength(1)
    expect(subagentStore.getVirtualChildren('parent-1')).toEqual([])
  })
  it('deduplicates a virtual child when a real session uses the same canonical path', () => {
    subagentStore.upsertRun({
      ...run(),
      children: [{ ...run().children[0], sessionFile: 'C:\\Sessions\\Child.jsonl' }],
    })

    expect(subagentStore.getVirtualChildren('parent-1', ['c:/sessions/child.jsonl'])).toEqual([])
  })

  it('does not erase an existing run when a management action has no child payload', () => {
    subagentStore.upsertRun(run())
    subagentStore.upsertRun({
      ...run('completed'),
      toolName: 'subagent_send',
      management: true,
      children: [],
    })

    expect(subagentStore.getChildren('parent-1')).toEqual([
      expect.objectContaining({ id: 'run-1:0', status: 'running' }),
    ])
  })

  it('merges a background completion notification into an existing child', () => {
    subagentStore.upsertRun(run())

    subagentStore.applyNotification('parent-1', {
      id: 'run-1',
      description: 'Inspect',
      status: 'steered',
      outputFile: 'C:\\runs\\run-1.output',
      error: undefined,
      resultPreview: 'Finished inspection',
    })

    expect(subagentStore.getChildren('parent-1')).toEqual([
      expect.objectContaining({
        id: 'run-1:0',
        status: 'completed',
        transcriptPath: 'C:\\runs\\run-1.output',
        output: 'Finished inspection',
      }),
    ])
  })

  it('replays pending grouped notifications when the matching runs mount later', () => {
    subagentStore.applyNotification('parent-1', {
      id: 'run-1',
      description: 'Inspect',
      status: 'completed',
      outputFile: 'C:\\runs\\run-1.output',
      resultPreview: 'First result',
      others: [
        {
          id: 'run-2',
          description: 'Review',
          status: 'error',
          outputFile: 'C:\\runs\\run-2.output',
          error: 'Review failed',
          resultPreview: 'Second result',
        },
      ],
    })

    subagentStore.upsertRun(run())
    subagentStore.upsertRun({
      ...run(),
      id: 'run-2',
      toolCallId: 'call-2',
      title: 'Review',
      children: [
        {
          ...run().children[0],
          id: 'run-2:0',
          runId: 'run-2',
          toolCallId: 'call-2',
          title: 'Review',
        },
      ],
    })

    expect(subagentStore.getChildren('parent-1')).toEqual([
      expect.objectContaining({ id: 'run-1:0', status: 'completed', output: 'First result' }),
      expect.objectContaining({
        id: 'run-2:0',
        status: 'failed',
        transcriptPath: 'C:\\runs\\run-2.output',
        output: 'Second result',
        error: 'Review failed',
      }),
    ])
  })
})

describe('subagentStore nico management merges', () => {
  beforeEach(() => subagentStore.clearAll())

  it('keeps execution ownership when a status action targets the same run', () => {
    const execution = run()
    execution.asyncDir = 'C:\\Temp\\pi-subagents\\run-1'
    execution.mode = 'workflow'
    subagentStore.upsertRun(execution)

    subagentStore.upsertRun({
      id: 'run-1',
      toolCallId: 'call-status',
      parentSessionId: 'parent-1',
      toolName: 'subagent',
      title: 'status',
      mode: 'management',
      status: 'completed',
      management: true,
      background: false,
      children: [],
    })

    expect(subagentStore.getRun('parent-1', 'run-1')).toMatchObject({
      toolCallId: 'call-1',
      toolName: 'subagent',
      title: 'Inspect',
      mode: 'workflow',
      background: true,
      asyncDir: 'C:\\Temp\\pi-subagents\\run-1',
      status: 'running',
    })
    expect(subagentStore.getChildren('parent-1')).toEqual([
      expect.objectContaining({ id: 'run-1:0', status: 'running' }),
    ])
  })

  it('merges a subagent_wait completion into the original run instead of replacing it', () => {
    const execution = run()
    execution.asyncDir = 'C:\\Temp\\pi-subagents\\run-1'
    subagentStore.upsertRun(execution)

    subagentStore.upsertRun({
      id: 'run-1',
      toolCallId: 'call-wait',
      parentSessionId: 'parent-1',
      toolName: 'subagent_wait',
      title: 'wait',
      mode: 'management',
      status: 'completed',
      management: true,
      background: false,
      children: [
        {
          id: 'run-1:0',
          runId: 'child-run',
          toolCallId: 'call-wait',
          parentSessionId: 'parent-1',
          agent: 'scout',
          title: 'Inspect',
          status: 'completed',
          index: 0,
          transcriptPath: 'C:\\artifacts\\scout_transcript.jsonl',
          output: 'Recon complete',
        },
      ],
    })

    const merged = subagentStore.getRun('parent-1', 'run-1')!
    expect(merged).toMatchObject({
      toolCallId: 'call-1',
      toolName: 'subagent',
      title: 'Inspect',
      background: true,
      asyncDir: 'C:\\Temp\\pi-subagents\\run-1',
      status: 'completed',
    })
    expect(merged.children).toEqual([
      expect.objectContaining({
        id: 'run-1:0',
        runId: 'child-run',
        status: 'completed',
        transcriptPath: 'C:\\artifacts\\scout_transcript.jsonl',
        output: 'Recon complete',
      }),
    ])
  })

  it('keeps the run-level error supplied by a failed status merge', () => {
    subagentStore.upsertRun({
      ...run(),
      children: [],
      error: 'ReferenceError: require is not defined',
      status: 'failed',
    })

    expect(subagentStore.getRun('parent-1', 'run-1')).toMatchObject({
      status: 'failed',
      error: 'ReferenceError: require is not defined',
    })
  })
})
