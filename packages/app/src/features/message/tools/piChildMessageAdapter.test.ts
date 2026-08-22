import { describe, expect, it } from 'vitest'
import type { PiBranchPage } from '../../../pi/domain/index.js'
import { adaptPiChildMessages, adaptPiChildTranscript } from './piChildMessageAdapter'

function branch(items: PiBranchPage['items'], liveMessage?: NonNullable<PiBranchPage['checkpoint']>['liveMessage']): PiBranchPage {
  return {
    head: { sdkVersion: 'test', revision: 1, header: null, leafId: null, entryCount: items.length, epoch: 'test' },
    items,
    hasMore: false,
    ...(liveMessage ? { checkpoint: { position: { epoch: 'test', sequence: 1 }, liveMessage } } : {}),
  }
}

describe('adaptPiChildMessages', () => {
  it('maps text, thinking, tool calls and paired results with stable ids', () => {
    const page = branch([
      { type: 'message', id: 'user-1', parentId: null, timestamp: '2026-01-01T00:00:00.000Z', message: { role: 'user', content: 'Inspect files', timestamp: 1 } },
      { type: 'message', id: 'assistant-1', parentId: 'user-1', timestamp: '2026-01-01T00:00:01.000Z', message: { role: 'assistant', content: [
        { type: 'thinking', thinking: 'Need to inspect' },
        { type: 'text', text: 'Reading now' },
        { type: 'toolCall', id: 'call-1', name: 'read', arguments: { path: 'package.json' } },
      ], api: 'test', provider: 'test', model: 'test', usage: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, totalTokens: 0, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } }, stopReason: 'toolUse', timestamp: 2 } },
      { type: 'message', id: 'result-1', parentId: 'assistant-1', timestamp: '2026-01-01T00:00:02.000Z', message: { role: 'toolResult', toolCallId: 'call-1', toolName: 'read', content: [{ type: 'text', text: '{"name":"piui"}' }], isError: false, timestamp: 3 } },
    ] as PiBranchPage['items'])

    const messages = adaptPiChildMessages('child-1', page)
    expect(messages).toHaveLength(2)
    expect(messages[0]?.parts[0]?.id).toBe('user-1:text:0')
    expect(messages[1]?.parts.map(part => part.type)).toEqual(['reasoning', 'text', 'tool'])
    const tool = messages[1]?.parts.find(part => part.type === 'tool')
    expect(tool?.callID).toBe('call-1')
    expect(tool?.state.status).toBe('completed')
    if (tool?.state.status === 'completed') expect(tool.state.output).toBe('{"name":"piui"}')
  })

  it('replaces a persisted assistant message with its live revision', () => {
    const persisted = { role: 'assistant', content: [{ type: 'text', text: 'old' }], api: 'test', provider: 'test', model: 'test', usage: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, totalTokens: 0, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } }, stopReason: 'stop', timestamp: 2 } as const
    const page = branch([
      { type: 'message', id: 'assistant-1', parentId: null, timestamp: '2026-01-01T00:00:00.000Z', message: persisted },
    ] as unknown as PiBranchPage['items'], { id: 'assistant-1', revision: 2, phase: 'streaming', message: { ...persisted, content: [{ type: 'text', text: 'new partial' }] } })

    const messages = adaptPiChildMessages('child-1', page)
    expect(messages).toHaveLength(1)
    expect(messages[0]?.isStreaming).toBe(true)
    expect(messages[0]?.parts[0]).toMatchObject({ type: 'text', text: 'new partial' })
  })


  it('renders only the latest cumulative snapshot for the same projection source', () => {
    const page = branch([
      { type: 'custom', id: 'snapshot-1', parentId: null, timestamp: '2026-01-01T00:00:01.000Z', customType: 'piui-subagent-projection', data: { parentSessionId: 'parent-1', sourceToolCallId: 'call-1', sourceItemKey: 'consult', projectionVersion: 1, status: 'running', transcript: [{ role: 'assistant', content: [{ type: 'text', text: 'Reading' }], timestamp: 1 }] } },
      { type: 'custom', id: 'snapshot-2', parentId: 'snapshot-1', timestamp: '2026-01-01T00:00:02.000Z', customType: 'piui-subagent-projection', data: { parentSessionId: 'parent-1', sourceToolCallId: 'call-1', sourceItemKey: 'consult', projectionVersion: 2, status: 'completed', transcript: [{ role: 'assistant', content: [{ type: 'text', text: 'Reading' }, { type: 'text', text: 'Done' }], timestamp: 2 }] } },
    ] as unknown as PiBranchPage['items'])
    const messages = adaptPiChildMessages('projection-1', page)
    expect(messages).toHaveLength(1)
    expect(messages[0]?.parts.filter(part => part.type === 'text').map(part => part.text)).toEqual(['Reading', 'Done'])
  })

  it('keeps failed tool output as an error state', () => {
    const page = branch([
      { type: 'message', id: 'assistant-1', parentId: null, timestamp: '2026-01-01T00:00:00.000Z', message: { role: 'assistant', content: [{ type: 'toolCall', id: 'call-1', name: 'read', arguments: {} }], api: 'test', provider: 'test', model: 'test', usage: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, totalTokens: 0, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } }, stopReason: 'toolUse', timestamp: 1 } },
      { type: 'message', id: 'result-1', parentId: 'assistant-1', timestamp: '2026-01-01T00:00:01.000Z', message: { role: 'toolResult', toolCallId: 'call-1', toolName: 'read', content: [{ type: 'text', text: 'not found' }], isError: true, timestamp: 2 } },
    ] as PiBranchPage['items'])
    const tool = adaptPiChildMessages('child-1', page)[0]?.parts.find(part => part.type === 'tool')
    expect(tool?.state).toMatchObject({ status: 'error', error: 'not found' })
  })

  it('maps projection transcript when the native branch is not loaded yet', () => {
    const messages = adaptPiChildTranscript('projection-1', [
      { role: 'assistant', content: [{ type: 'text', text: 'Consult is working' }], timestamp: 1 },
    ])
    expect(messages).toHaveLength(1)
    expect(messages[0]?.info.sessionID).toBe('projection-1')
    expect(messages[0]?.parts[0]).toMatchObject({ type: 'text', text: 'Consult is working' })
  })
})

