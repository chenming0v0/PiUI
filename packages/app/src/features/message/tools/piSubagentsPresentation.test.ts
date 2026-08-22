import { describe, expect, it } from 'vitest'
import type { PiToolExecution } from '../../../pi/domain/index.js'
import { parsePiSubagentsPresentation } from './piSubagentsPresentation'

function execution(name: string, args: Record<string, unknown>, details?: unknown): PiToolExecution {
  return { call: { type: 'toolCall', id: 'call-1', name, arguments: args, timestamp: 1 }, result: details === undefined ? undefined : { toolCallId: 'call-1', toolName: name, content: [{ type: 'text', text: 'done' }], details, isError: false, timestamp: 2 } } as unknown as PiToolExecution
}
describe('parsePiSubagentsPresentation', () => {
  it('preserves spawn name and exact retained session', () => { expect(parsePiSubagentsPresentation(execution('subagent_spawn', { task: 'Fix issue' }, { sessionId: 'child-1', agent: { id: 'a', agent: 'fixer' } }))).toMatchObject({ tool: 'spawn', items: [{ agent: 'fixer', sessionId: 'child-1', title: 'Fix issue' }] }) })
  it('maps send to the existing retained session without creating another item', () => { const value = parsePiSubagentsPresentation(execution('subagent_send', { task: 'Follow up' }, { sessionId: 'child-1', agentId: 'a', agent: 'fixer' })); expect(value?.tool).toBe('send'); expect(value?.items).toHaveLength(1); expect(value?.items[0].sessionId).toBe('child-1') })
  it('marks consult temporary and read-only without inventing navigation', () => { expect(parsePiSubagentsPresentation(execution('subagent_consult', { agent: 'explorer', task: 'Inspect' }, { agent: 'explorer' }))).toMatchObject({ tool: 'consult', items: [{ temporary: true, readOnly: true, sessionId: undefined }] }) })
  it('shows every blocking result and aggregator', () => { const value = parsePiSubagentsPresentation(execution('subagent', {}, { mode: 'parallel', results: [{ agent: 'worker', task: 'Patch', status: 'completed' }, { agent: 'reviewer', task: 'Review', status: 'completed' }], aggregator: { agent: 'aggregator', task: 'Synthesize', status: 'completed' } })); expect(value?.items.map(item => item.agent)).toEqual(['worker', 'reviewer', 'aggregator']) })
  it('prefers a trusted protocol presentation with an exact projection session', () => {
    const value = parsePiSubagentsPresentation(execution('subagent_consult', { task: 'legacy' }, { piuiPresentation: { version: 1, tool: 'consult', items: [{ key: 'consult', agent: 'explorer', task: 'Trusted', status: 'completed', sessionId: 'projection-1', sessionKind: 'projection', reusable: false, readOnly: true, temporary: true }] } }))
    expect(value?.items[0]).toMatchObject({ title: 'Trusted', sessionId: 'projection-1', temporary: true, readOnly: true })
  })
  it('falls back safely for an unsupported presentation version', () => {
    const value = parsePiSubagentsPresentation(execution('subagent_consult', { task: 'Fallback' }, { piuiPresentation: { version: 99, tool: 'consult', items: [] } }))
    expect(value?.items[0].title).toBe('Fallback')
  })
  it('guards malformed third-party details', () => { expect(() => parsePiSubagentsPresentation(execution('subagent', { task: 'Fallback' }, 'bad'))).not.toThrow(); expect(parsePiSubagentsPresentation(execution('subagent', { task: 'Fallback' }, 'bad'))?.items[0].title).toBe('Fallback') })
})


