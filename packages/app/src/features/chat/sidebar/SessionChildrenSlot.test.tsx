import { fireEvent, render, screen } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { subagentStore } from '../../../pi/subagents/store'
import type { SubagentRun } from '../../../pi/subagents/types'
import type { UiSession } from '../../../types/session'
import { SessionChildrenSlot } from './SessionChildrenSlot'

vi.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (key: string) => key }),
}))

vi.mock('../../../hooks/useInputCapabilities', () => ({
  useInputCapabilities: () => ({ preferTouchUi: false }),
}))

const { sessionListItemMock } = vi.hoisted(() => ({
  sessionListItemMock: vi.fn(
    (props: {
      session: UiSession
      onSelect: () => void
      density?: string
      statusOverride?: { dot: string; label: string; pulse: boolean }
    }) => (
      <button type="button" data-testid={`session-${props.session.id}`} onClick={props.onSelect}>
        {props.session.title}
      </button>
    ),
  ),
}))

vi.mock('../../sessions', () => ({ SessionListItem: sessionListItemMock }))

const parent: UiSession = {
  id: 'parent-1',
  directory: 'C:\\repo',
  title: 'Parent',
  createdAt: 1,
  updatedAt: 1,
}

function run(status: SubagentRun['status'] = 'running'): SubagentRun {
  return {
    id: 'run-1',
    toolCallId: 'call-1',
    parentSessionId: parent.id,
    toolName: 'subagent',
    title: 'Inspect',
    mode: 'single',
    status,
    management: false,
    background: true,
    children: [
      {
        id: 'run-1:0',
        runId: 'run-1',
        toolCallId: 'call-1',
        parentSessionId: parent.id,
        agent: 'scout',
        title: 'Inspect',
        status,
        index: 0,
        sessionFile: 'C:\\Sessions\\Child.jsonl',
      },
    ],
  }
}

describe('SessionChildrenSlot virtual subagents', () => {
  beforeEach(() => {
    subagentStore.clearAll()
    sessionListItemMock.mockClear()
  })

  it('renders a virtual child with the same minimal SessionListItem used by OpenCodeUI', () => {
    subagentStore.upsertRun(run())
    const onSelect = vi.fn()
    render(<SessionChildrenSlot parentSession={parent} selectedSessionId={parent.id} onSelect={onSelect} />)

    const virtualProps = sessionListItemMock.mock.calls
      .map(call => call[0])
      .find(props => props.session.id === 'run-1:0')

    expect(virtualProps).toMatchObject({
      density: 'minimal',
      session: expect.objectContaining({
        id: 'run-1:0',
        title: 'Inspect',
        directory: parent.directory,
      }),
      statusOverride: {
        dot: 'bg-success-100',
        label: 'task.status.running',
        pulse: true,
      },
    })

    fireEvent.click(screen.getByTestId('session-run-1:0'))

    expect(subagentStore.getSelectedChildId()).toBe('run-1:0')
    expect(subagentStore.getOpenedChildId()).toBe('run-1:0')
    expect(onSelect).toHaveBeenCalledWith(parent)
  })

  it('does not render a virtual row for a child without transcript or result evidence', () => {
    subagentStore.upsertRun({
      ...run(),
      children: [{ ...run().children[0], sessionFile: undefined }],
    })

    const { container } = render(
      <SessionChildrenSlot parentSession={parent} selectedSessionId={parent.id} onSelect={() => undefined} />,
    )

    expect(container).toBeEmptyDOMElement()
    expect(screen.queryByTestId('session-run-1:0')).not.toBeInTheDocument()
  })

  it('deduplicates a virtual child when the real child session is listed', () => {
    subagentStore.upsertRun(run('completed'))
    const realChild: UiSession = {
      id: 'real-child',
      directory: 'C:\\repo',
      title: 'Real child',
      path: 'c:/sessions/child.jsonl',
      createdAt: 1,
      updatedAt: 1,
    }

    render(
      <SessionChildrenSlot
        parentSession={parent}
        selectedSessionId={null}
        children={[realChild]}
        onSelect={() => undefined}
      />,
    )

    expect(screen.getByTestId('session-real-child')).toBeInTheDocument()
    expect(screen.queryByTestId('session-run-1:0')).not.toBeInTheDocument()
  })
})
