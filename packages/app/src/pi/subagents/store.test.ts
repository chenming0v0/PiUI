import { beforeEach, describe, expect, it, vi } from 'vitest'
import { subagentStore } from './store'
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
