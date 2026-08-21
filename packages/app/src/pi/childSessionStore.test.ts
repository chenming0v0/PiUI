import { beforeEach, describe, expect, it, vi } from 'vitest'
import { childSessionStore } from './childSessionStore'
import type { PiChildSessionRecord } from './transport'

const record = (sessionId: string, parentSessionId = 'parent'): PiChildSessionRecord => ({
  version: 1, agentId: `agent-${sessionId}`, sessionId, sessionFile: `/tmp/${sessionId}.jsonl`,
  parentSessionId, rootSessionId: 'parent', cwd: '/tmp', createdAt: '2026-08-20T00:00:00.000Z',
})

describe('childSessionStore', () => {
  beforeEach(() => childSessionStore.replace([]))
  it('projects create, update, and close without duplicating records', () => {
    const listener = vi.fn(); const unsubscribe = childSessionStore.subscribe(listener)
    childSessionStore.apply(record('child-a'))
    childSessionStore.apply({ ...record('child-a'), title: 'Renamed' })
    childSessionStore.apply({ ...record('child-a'), closedAt: '2026-08-20T01:00:00.000Z' })
    expect(childSessionStore.getSnapshot()).toEqual([])
    expect(listener).toHaveBeenCalledTimes(3)
    unsubscribe()
  })
  it('restores active relations after reconnect', () => {
    childSessionStore.replace([record('child-a'), record('child-b', 'child-a')])
    expect(childSessionStore.getSnapshot().map(item => item.sessionId)).toEqual(['child-a', 'child-b'])
  })
})
