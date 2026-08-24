import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { SessionNavigationContext } from '../../../../contexts/SessionNavigationContext'
import { SubSessionView, TaskHeader } from './TaskRenderer'


const { loadPiSessionDataMock, branchDataMock, timelineItemsMock } = vi.hoisted(() => ({
  loadPiSessionDataMock: vi.fn(),
  branchDataMock: vi.fn(),
  timelineItemsMock: vi.fn(),
}))

vi.mock('../../../../pi/controllers/index.js', () => ({
  abortPiOperation: vi.fn(),
  loadPiSessionData: (...args: unknown[]) => loadPiSessionDataMock(...args),
}))

vi.mock('../../../../pi/hooks/index.js', () => ({
  usePiBranchData: (...args: unknown[]) => branchDataMock(...args),
  usePiBranchLoading: () => false,
  usePiBranchError: () => null,
}))

vi.mock('../../../../pi/selectors/timelineCache.js', () => ({
  selectPiTimelineItemsCached: (...args: unknown[]) => timelineItemsMock(...args),
}))

vi.mock('../../../../pi/eventStream.js', () => ({
  piEventStream: { connect: vi.fn(), disconnect: vi.fn() },
}))

vi.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (key: string) => key }),
}))

function renderHeader(options: { sessionId?: string } = { sessionId: 'child-session' }) {
  const sessionId = options.sessionId
  const navigateToSession = vi.fn()
  const onToggle = vi.fn()

  render(
    <SessionNavigationContext.Provider
      value={{ navigateToSession, currentSessionId: 'parent-session', currentDirectory: 'E:\\workspace' }}
    >
      <TaskHeader
        agentType="explore"
        description="Inspect the renderer"
        status="completed"
        expanded={false}
        onToggle={onToggle}
        sessionId={sessionId}
      />
    </SessionNavigationContext.Provider>,
  )

  return { navigateToSession, onToggle }
}

describe('SubSessionView', () => {
  beforeEach(() => {
    loadPiSessionDataMock.mockReset().mockResolvedValue(undefined)
    branchDataMock.mockReset().mockReturnValue(null)
    timelineItemsMock.mockReset().mockReturnValue([
      { kind: 'user_message', entryId: 'user-entry', blocks: [{ type: 'text', text: 'child prompt' }] },
      {
        kind: 'assistant_message',
        entryId: 'assistant-entry',
        blocks: [
          { type: 'thinking', thinking: 'checking files' },
          { type: 'toolCall', id: 'call-1', name: 'read', arguments: { path: 'README.md' } },
          { type: 'toolCall', id: 'call-2', name: 'bash', arguments: { command: 'pwd' } },
          { type: 'text', text: 'child response' },
        ],
        toolResults: {},
      },
    ])
  })

  it('loads the exact native child session and renders compact child items', async () => {
    render(<SubSessionView sessionId="child-session" isParentRunning={false} />)

    expect(await screen.findByText('child prompt')).toBeInTheDocument()
    expect(screen.getByText('child response')).toBeInTheDocument()
    expect(screen.queryByText('checking files')).not.toBeInTheDocument()
    expect(screen.getByText('read')).toBeInTheDocument()
    expect(screen.getByText('bash')).toBeInTheDocument()
    expect(screen.getByText('read').parentElement).toHaveClass('flex', 'gap-1')
    expect(screen.getAllByTestId('compact-sub-session').length).toBeGreaterThan(0)
    expect(branchDataMock).toHaveBeenCalledWith('child-session')
    expect(timelineItemsMock).toHaveBeenCalledWith('child-session', null)
    await waitFor(() => expect(loadPiSessionDataMock).toHaveBeenCalledWith('child-session'))
  })
})

describe('TaskHeader', () => {
  it('opens the child session from the jump button', () => {
    const { navigateToSession, onToggle } = renderHeader()

    fireEvent.click(screen.getByRole('button', { name: 'task.openSession' }))

    expect(navigateToSession).toHaveBeenCalledWith('child-session', 'E:\\workspace')
    expect(onToggle).not.toHaveBeenCalled()
  })

  it('also opens the child session from the agent badge', () => {
    const { navigateToSession, onToggle } = renderHeader()

    fireEvent.click(screen.getByRole('button', { name: 'explore' }))

    expect(navigateToSession).toHaveBeenCalledWith('child-session', 'E:\\workspace')
    expect(onToggle).not.toHaveBeenCalled()
  })

  it('uses the title and its remaining row space to toggle details', () => {
    const { navigateToSession, onToggle } = renderHeader()
    const titleButton = screen.getByRole('button', { name: /Inspect the renderer/ })

    expect(titleButton).toHaveClass('flex-1')
    fireEvent.click(titleButton)

    expect(onToggle).toHaveBeenCalledOnce()
    expect(navigateToSession).not.toHaveBeenCalled()
  })

  it('hides the jump button until a child session exists', () => {
    const { onToggle } = renderHeader({ sessionId: undefined })

    expect(screen.queryByRole('button', { name: 'task.openSession' })).not.toBeInTheDocument()
    expect(screen.getByText('explore').tagName).toBe('SPAN')
    expect(onToggle).not.toHaveBeenCalled()
  })
})
