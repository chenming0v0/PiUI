import { render } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import type { PiToolExecution } from '../../../pi/domain/index.js'
import { ToolGroup } from './ToolGroup'

const { toolPartViewMock } = vi.hoisted(() => ({
  toolPartViewMock: vi.fn(() => <div data-testid="tool-part" />),
}))

vi.mock('./ToolPartView', () => ({ ToolPartView: toolPartViewMock }))

vi.mock('../../../hooks', () => ({
  useCompositorExpand: (open: boolean) => ({
    contentRef: { current: null },
    layoutOpen: open,
    keepMounted: open,
    panelClassName: '',
  }),
  useDisclosureScrollLock: () => ({
    rootRef: () => undefined,
    headerRef: () => undefined,
    withScrollLock: (action: () => void) => action(),
  }),
}))

vi.mock('../../../hooks/useTheme', () => ({
  useTheme: () => ({
    descriptiveToolSteps: true,
    immersiveMode: false,
    processCollapseEnabled: true,
  }),
}))

vi.mock('../../../utils/uiDisclosureState', () => ({
  useUiDisclosureState: () => [false, vi.fn()],
}))

vi.mock('../messageExpand', () => ({
  MessageExpandPanel: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
  useMessageExpandRender: (open: boolean) => open,
}))

vi.mock('../tools', () => ({
  extractToolData: () => ({}),
}))

vi.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (key: string) => key }),
}))

function execution(name: string): PiToolExecution {
  return {
    call: {
      type: 'toolCall',
      id: `call-${name}`,
      name,
      arguments: { agent: 'explorer', task: 'Inspect the workspace' },
    },
    result: {
      role: 'toolResult',
      toolCallId: `call-${name}`,
      toolName: name,
      content: [{ type: 'text', text: 'Done' }],
      isError: false,
      timestamp: 1,
    },
  }
}

describe('ToolGroup subagent registration', () => {
  it('keeps subagent tool parts mounted while descriptive steps are collapsed', () => {
    render(<ToolGroup groupId="group-1" executions={[execution('subagent')]} />)

    expect(toolPartViewMock).toHaveBeenCalledOnce()
  })
})
