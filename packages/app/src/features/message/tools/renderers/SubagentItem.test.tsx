import { render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { SubagentItem } from './SubagentItem'

let activeEntry: Record<string, unknown> | undefined
vi.mock('../../../../store/activeSessionStore', () => ({ useSessionActiveEntry: () => activeEntry }))
vi.mock('../../../../pi/hooks/index.js', () => ({
  usePiBranchData: () => null,
  usePiSessionRuntimeState: () => null,
}))
vi.mock('./OpenCodeTaskView', () => ({
  OpenCodeTaskView: (props: { sessionId?: string; agentType: string; description: string; prompt?: string; status: string }) => (
    <div data-testid="open-code-task" data-session-id={props.sessionId} data-status={props.status}>
      <span>{props.agentType}</span><span>{props.description}</span><span>{props.prompt}</span>
    </div>
  ),
}))

describe('SubagentItem', () => {
  it('passes the retained child identity and task data to OpenCodeUI Task', () => {
    render(<SubagentItem item={{ id: 'agent-1', agent: 'fixer', title: 'Fix issue 657', prompt: 'Inspect the issue', status: 'completed', sessionId: 'child-1', reusable: true }} stateKey="subagent-item" />)
    const task = screen.getByTestId('open-code-task')
    expect(task).toHaveAttribute('data-session-id', 'child-1')
    expect(task).toHaveAttribute('data-status', 'completed')
    expect(screen.getByText('fixer')).toBeInTheDocument()
    expect(screen.getByText('Fix issue 657')).toBeInTheDocument()
    expect(screen.getByText('Inspect the issue')).toBeInTheDocument()
  })

  it('uses the exact child session as running when native runtime is active', () => {
    activeEntry = { status: { type: 'busy' } }
    render(<SubagentItem item={{ id: 'agent-1', agent: 'fixer', title: 'Fix issue 657', status: 'completed', sessionId: 'child-1', reusable: true }} stateKey="subagent-item" />)
    const task = screen.getByTestId('open-code-task')
    expect(task).toHaveAttribute('data-session-id', 'child-1')
    expect(task).toHaveAttribute('data-status', 'running')
    activeEntry = undefined
  })
})