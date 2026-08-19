import { render, waitFor } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { SessionNavigationContext } from '../../../contexts/SessionNavigationContext'
import type { PiCustomMessageItem } from '../../../pi/domain/index.js'
import { subagentStore } from '../../../pi/subagents/store'
import type { SubagentRun } from '../../../pi/subagents/types'
import { PiSystemItemView } from './PiSystemItemViews'

vi.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (key: string) => key }),
}))

function run(): SubagentRun {
  return {
    id: 'agent-1',
    toolCallId: 'call-1',
    parentSessionId: 'parent-1',
    toolName: 'Agent',
    title: 'Inspect',
    mode: 'single',
    status: 'running',
    management: false,
    background: true,
    children: [{
      id: 'agent-1:0',
      runId: 'agent-1',
      toolCallId: 'call-1',
      parentSessionId: 'parent-1',
      agent: 'explore',
      title: 'Inspect',
      status: 'running',
      index: 0,
    }],
  }
}

describe('PiSystemItemView subagent notifications', () => {
  beforeEach(() => subagentStore.clearAll())

  it('merges a pi-subagents completion notification into the virtual child instead of rendering duplicate markdown', async () => {
    subagentStore.upsertRun(run())
    const item: PiCustomMessageItem = {
      kind: 'custom_message',
      entryId: 'notification-1',
      timestamp: 1,
      rawEntry: {} as PiCustomMessageItem['rawEntry'],
      customType: 'subagent-notification',
      content: 'Background agent completed',
      display: true,
      details: {
        id: 'agent-1',
        description: 'Inspect',
        status: 'completed',
        outputFile: 'C:\\runs\\agent-1.output',
        resultPreview: 'Inspection complete',
      },
    }

    const { container } = render(
      <SessionNavigationContext.Provider
        value={{ navigateToSession: vi.fn(), currentSessionId: 'parent-1', currentDirectory: 'C:\\repo' }}
      >
        <PiSystemItemView item={item} />
      </SessionNavigationContext.Provider>,
    )

    await waitFor(() => {
      expect(subagentStore.getChild('agent-1:0')).toMatchObject({
        status: 'completed',
        transcriptPath: 'C:\\runs\\agent-1.output',
        output: 'Inspection complete',
      })
    })
    expect(container).toBeEmptyDOMElement()
  })
})
