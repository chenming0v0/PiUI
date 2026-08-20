import { describe, expect, it } from 'vitest'
import type { PiTimelineItem } from '../../pi/domain'
import type { SubagentTranscriptSnapshot } from '../../pi/subagents/store'
import type { SubagentChild } from '../../pi/subagents/types'
import {
  findSubagentExecution,
  findSubagentExecutions,
  resolveSubagentChatView,
  resolveSubagentRun,
  shouldCloseUnresolvedSubagentTarget,
  subagentRunIdFromChildId,
} from './subagentChatView'

const child: SubagentChild = {
  id: 'run-1:0',
  runId: 'run-1',
  toolCallId: 'call-1',
  parentSessionId: 'parent-1',
  agent: 'explore',
  title: 'Inspect the renderer',
  status: 'completed',
  index: 0,
}

const snapshot: SubagentTranscriptSnapshot = {
  path: 'inline:run-1:0',
  size: 2,
  mtimeMs: 1,
  transcript: {
    source: 'artifact',
    warnings: [],
    records: [
      { kind: 'message', message: { role: 'user', content: 'Inspect the renderer' } },
      { kind: 'message', message: { role: 'assistant', content: 'The renderer is here.' } },
    ],
  },
}

describe('resolveSubagentChatView', () => {
  it('projects a virtual child transcript into the parent ChatArea contract', () => {
    const view = resolveSubagentChatView({
      parentSessionId: 'parent-1',
      parentMountKey: 'parent-1',
      parentItems: [],
      parentIsStreaming: false,
      parentHasMoreHistory: true,
      child,
      snapshot,
    })

    expect(view).toMatchObject({
      mode: 'subagent',
      sessionId: 'virtual-subagent:run-1:0',
      composerSessionId: 'parent-1',
      mountKey: 'virtual-subagent:run-1:0',
      isStreaming: false,
      hasMoreHistory: false,
      readOnly: true,
    })
    expect(view.items.map(item => item.kind)).toEqual(['user_message', 'assistant_message'])
  })

  it('keeps a URL-selected child in a read-only virtual view while its run hydrates', () => {
    const view = resolveSubagentChatView({
      parentSessionId: 'parent-1',
      parentMountKey: 'parent-1',
      parentItems: [],
      parentIsStreaming: false,
      parentHasMoreHistory: false,
      childId: 'run-2:0',
    })

    expect(view).toMatchObject({
      mode: 'subagent',
      sessionId: 'virtual-subagent:run-2:0',
      composerSessionId: 'parent-1',
      isStreaming: true,
      readOnly: true,
    })
    expect(view.items).toEqual([])
  })
  it('keeps the normal parent conversation contract when no child is open', () => {
    const parentItems = [{ kind: 'unknown', entryId: 'parent-item' }] as PiTimelineItem[]
    const view = resolveSubagentChatView({
      parentSessionId: 'parent-1',
      parentMountKey: 'parent-1',
      parentItems,
      parentIsStreaming: true,
      parentHasMoreHistory: true,
    })

    expect(view).toEqual({
      mode: 'parent',
      sessionId: 'parent-1',
      composerSessionId: 'parent-1',
      mountKey: 'parent-1',
      items: parentItems,
      isStreaming: true,
      hasMoreHistory: true,
      readOnly: false,
    })
  })

  it('closes a stale URL target only after its run terminates without that child', () => {
    expect(subagentRunIdFromChildId('cf92f17a-f35d-4ce1-ab16-0f8865cfa7ce:0')).toBe(
      'cf92f17a-f35d-4ce1-ab16-0f8865cfa7ce',
    )
    expect(subagentRunIdFromChildId('child-without-index')).toBe('child-without-index')

    expect(
      shouldCloseUnresolvedSubagentTarget('run-1:0', {
        status: 'running',
        children: [],
      }),
    ).toBe(false)
    expect(
      shouldCloseUnresolvedSubagentTarget('run-1:0', {
        status: 'failed',
        children: [],
      }),
    ).toBe(true)
    expect(
      shouldCloseUnresolvedSubagentTarget('run-1:0', {
        status: 'failed',
        children: [child],
      }),
    ).toBe(false)
    const failedItems = [
      {
        kind: 'assistant_message',
        entryId: 'assistant-failed',
        timestamp: 1,
        blocks: [
          {
            type: 'toolCall',
            id: 'cf92f17a-f35d-4ce1-ab16-0f8865cfa7ce',
            name: 'subagent',
            arguments: { workflowScript: 'run main' },
          },
        ],
        toolResults: {
          'cf92f17a-f35d-4ce1-ab16-0f8865cfa7ce': {
            toolCallId: 'cf92f17a-f35d-4ce1-ab16-0f8865cfa7ce',
            details: {
              runId: 'cf92f17a-f35d-4ce1-ab16-0f8865cfa7ce',
              mode: 'workflow',
              status: 'failed',
              error: 'Unknown agent: explore',
              steps: [],
            },
          },
        },
      },
    ] as unknown as PiTimelineItem[]
    expect(
      resolveSubagentRun(
        failedItems,
        'parent-1',
        'cf92f17a-f35d-4ce1-ab16-0f8865cfa7ce:0',
      ),
    ).toMatchObject({ status: 'failed', children: [] })
  })

  it('finds the parent tool execution that owns an opened virtual child', () => {
    const toolResult = {
      role: 'toolResult' as const,
      toolCallId: 'call-1',
      toolName: 'subagent_consult',
      content: [{ type: 'text' as const, text: 'done' }],
      isError: false,
      timestamp: 2,
    }
    const parentItems = [
      {
        kind: 'assistant_message',
        entryId: 'assistant-1',
        timestamp: 1,
        blocks: [
          {
            type: 'toolCall',
            id: 'call-1',
            name: 'subagent_consult',
            arguments: { agent: 'explorer', task: 'Explore the codebase structure' },
          },
        ],
        toolResults: { 'call-1': toolResult },
      },
    ] as unknown as PiTimelineItem[]

    expect(findSubagentExecution(parentItems, 'call-1')).toEqual({
      call: expect.objectContaining({ id: 'call-1', name: 'subagent_consult' }),
      result: toolResult,
    })
  })

  it('collects subagent executions so a URL target can hydrate after refresh', () => {
    const parentItems = [
      {
        kind: 'assistant_message',
        entryId: 'assistant-1',
        timestamp: 1,
        blocks: [
          { type: 'toolCall', id: 'call-read', name: 'read', arguments: { path: 'README.md' } },
          { type: 'toolCall', id: 'call-child', name: 'subagent', arguments: { agent: 'explorer' } },
          { type: 'toolCall', id: 'call-status', name: 'subagent_wait', arguments: { id: 'run-1' } },
        ],
        toolResults: {
          'call-child': { toolCallId: 'call-child' },
          'call-status': { toolCallId: 'call-status' },
        },
      },
    ] as unknown as PiTimelineItem[]

    expect(findSubagentExecutions(parentItems)).toEqual([
      {
        call: expect.objectContaining({ id: 'call-child', name: 'subagent' }),
        result: { toolCallId: 'call-child' },
      },
      {
        call: expect.objectContaining({ id: 'call-status', name: 'subagent_wait' }),
        result: { toolCallId: 'call-status' },
      },
    ])
  })
})
