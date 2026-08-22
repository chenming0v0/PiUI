import assert from 'node:assert/strict'
import test from 'node:test'
import { isPiSubagentsPresentation } from './pi-subagents-presentation.ts'

test('pi-subagents presentation guard accepts v1 and unknown activity raw fields', () => {
  assert.equal(isPiSubagentsPresentation({ version: 1, tool: 'consult', items: [{ key: 'one', task: 'Inspect', status: 'running', reusable: false, readOnly: true, temporary: true, activity: [{ kind: 'tool', title: 'read', raw: { future: true } }] }] }), true)
})
test('pi-subagents presentation guard rejects unsupported versions and unsafe session ids', () => {
  assert.equal(isPiSubagentsPresentation({ version: 2, tool: 'spawn', items: [] }), false)
  assert.equal(isPiSubagentsPresentation({ version: 1, tool: 'spawn', items: [{ key: 'one', task: 'x', status: 'completed', reusable: true, readOnly: false, temporary: false, sessionId: 42 }] }), false)
})
