import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { UiSession } from '../../types/session'
import { subagentStore } from './store'
import { findChildSession, openSubagentChild } from './navigation'
import type { SubagentChild } from './types'

const parent: UiSession = {
  id: 'parent-session',
  directory: 'C:\\repo',
  title: 'Parent',
  createdAt: 1,
  updatedAt: 1,
}
const real: UiSession = {
  id: 'catalog-child',
  directory: 'C:\\repo',
  title: 'Child',
  createdAt: 1,
  updatedAt: 1,
  path: 'c:/sessions/child.jsonl',
}
const child = (extra: Partial<SubagentChild> = {}): SubagentChild => ({
  id: 'root-run:0',
  runId: 'child-run',
  toolCallId: 'call',
  parentSessionId: parent.id,
  agent: 'scout',
  title: 'Inspect',
  status: 'completed',
  index: 0,
  ...extra,
})

describe('subagent child navigation', () => {
  beforeEach(() => subagentStore.clearAll())

  it('resolves a real child by normalized sessionFile and routes using catalog id', () => {
    expect(findChildSession(child({ sessionFile: 'C:\\Sessions\\Child.jsonl' }), [real])).toBe(real)
    const navigate = vi.fn()
    openSubagentChild({
      child: child({ sessionFile: 'C:\\Sessions\\Child.jsonl' }),
      parentSession: parent,
      sessions: [real],
      navigateToSession: navigate,
    })
    expect(navigate).toHaveBeenCalledWith('catalog-child', 'C:\\repo')
    expect(subagentStore.getOpenedChildId()).toBeNull()
  })

  it('keeps artifact-only children on the parent route and selects the read-only child view', () => {
    const navigate = vi.fn()
    const navigateSubagent = vi.fn()
    openSubagentChild({
      child: child({ transcriptPath: 'artifacts/child.jsonl' }),
      parentSession: parent,
      sessions: [real],
      navigateToSession: navigate,
      navigateToSubagent: navigateSubagent,
      paneId: 'pane-1',
    })
    expect(navigateSubagent).toHaveBeenCalledWith('parent-session', 'root-run:0', 'C:\\repo')
    expect(navigate).not.toHaveBeenCalled()
    expect(subagentStore.getOpenedChildId('pane-1')).toBe('root-run:0')
    expect(subagentStore.getSelectedChildId('parent-session', 'pane-1')).toBe('root-run:0')
  })
})
