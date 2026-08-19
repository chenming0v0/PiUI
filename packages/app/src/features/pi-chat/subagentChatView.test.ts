import { describe, expect, it } from 'vitest'
import type { PiTimelineItem } from '../../pi/domain'
import type { SubagentTranscriptSnapshot } from '../../pi/subagents/store'
import type { SubagentChild } from '../../pi/subagents/types'
import { findSubagentExecution, resolveSubagentChatView } from './subagentChatView'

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
})
