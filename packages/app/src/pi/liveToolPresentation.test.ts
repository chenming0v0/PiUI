import { describe, expect, it } from 'vitest'
import type { PiToolExecution } from './domain/index.js'
import { liveToolPresentationStore, mergeLiveToolPresentation } from './liveToolPresentation'

const partial = {
  content: [{ type: 'text', text: 'working' }],
  details: {
    sessionId: 'projection-1',
    piuiPresentation: {
      version: 1,
      tool: 'consult',
      items: [{ key: 'consult', task: 'Inspect', status: 'running', sessionId: 'projection-1', sessionKind: 'projection', readOnly: true, temporary: true }],
    },
  },
}

const execution: PiToolExecution = {
  call: { type: 'toolCall', id: 'call-1', name: 'subagent_consult', arguments: { task: 'Inspect' } },
}

describe('liveToolPresentation', () => {
  it('merges a running projection partial into a pending execution', () => {
    const merged = mergeLiveToolPresentation(execution, partial)
    expect(merged.result?.details).toMatchObject({ sessionId: 'projection-1', piuiPresentation: { items: [{ status: 'running' }] } })
  })

  it('does not override a persisted final result', () => {
    const finalExecution = { ...execution, result: { toolCallId: 'call-1', toolName: 'subagent_consult', content: [{ type: 'text', text: 'done' }], isError: false, timestamp: 2, details: { sessionId: 'projection-final' } } } as PiToolExecution
    expect(mergeLiveToolPresentation(finalExecution, partial)).toBe(finalExecution)
  })

  it('stores and clears presentation by exact tool call and session', () => {
    liveToolPresentationStore.clearAll()
    liveToolPresentationStore.set('call-1', 'projection-1', partial)
    expect(liveToolPresentationStore.get('call-1')).toBe(partial)
    liveToolPresentationStore.clearSession('projection-1')
    expect(liveToolPresentationStore.get('call-1')).toBeUndefined()
  })
})