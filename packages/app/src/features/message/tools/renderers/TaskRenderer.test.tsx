import { fireEvent, render, screen } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { SessionNavigationContext } from '../../../../contexts/SessionNavigationContext'
import { FullscreenProvider } from '../../../../contexts'
import { subagentStore } from '../../../../pi/subagents/store'
import type { PiToolExecution } from '../../../../pi/domain/index.js'
import { SubagentTranscriptView, TaskHeader, TaskRenderer } from './TaskRenderer'
import type { SubagentTranscript } from '../../../../pi/subagents/transcript'

const subagentHooks = vi.hoisted(() => ({
  useSubagentRun: vi.fn(),
  useSelectedSubagentChildId: vi.fn(() => null),
  useSubagentTranscript: vi.fn(),
}))

vi.mock('../../../../pi/subagents/useSubagentRun', () => subagentHooks)

vi.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (key: string) => key }),
}))

beforeEach(() => {
  subagentStore.clearAll()
  subagentHooks.useSubagentRun.mockReset()
  subagentHooks.useSelectedSubagentChildId.mockReturnValue(null)
  subagentHooks.useSubagentTranscript.mockReset()
})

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

describe('SubagentTranscriptView', () => {
  it('uses the OpenCodeUI message bubbles and compact tool badges', () => {
    const transcript: SubagentTranscript = {
      source: 'artifact',
      warnings: [],
      records: [
        { kind: 'message', message: { role: 'user', content: [{ type: 'text', text: 'Inspect this' }] } },
        { kind: 'message', message: { role: 'assistant', content: [{ type: 'text', text: 'I will inspect it' }] } },
        { kind: 'tool_start', toolName: 'read', argsPayload: '{"path":"README.md"}' },
      ],
    }

    render(<SubagentTranscriptView transcript={transcript} stateKey="child-opencode" />)

    expect(screen.getByText('Inspect this')).toHaveClass('bg-bg-300')
    expect(screen.getByText('I will inspect it')).toHaveClass('text-text-200')
    expect(screen.getByText('Read')).toHaveClass('rounded-xs')
  })

  it('shows child messages, thinking, tool arguments, results, errors and truncation', () => {
    const transcript: SubagentTranscript = {
      source: 'artifact',
      warnings: [],
      records: [
        {
          kind: 'message',
          message: {
            role: 'assistant',
            content: [
              { type: 'thinking', thinking: 'Inspect first' },
              { type: 'text', text: 'Working now' },
            ],
          },
        },
        { kind: 'tool_start', toolCallId: 'tool-1', toolName: 'read', argsPayload: '{"path":"src/app.ts"}' },
        {
          kind: 'message',
          message: {
            role: 'toolResult',
            toolCallId: 'tool-1',
            toolName: 'read',
            isError: true,
            content: [{ type: 'text', text: 'file body' }],
          },
        },
        { kind: 'stderr', text: 'warning text' },
        { kind: 'truncated', message: 'Transcript truncated' },
      ],
    }

    render(<SubagentTranscriptView transcript={transcript} stateKey="child-1" full />)

    expect(screen.getByText('Inspect first')).toBeInTheDocument()
    expect(screen.getByText('Working now')).toBeInTheDocument()
    expect(screen.getByText('{"path":"src/app.ts"}')).toBeInTheDocument()
    expect(screen.getByText('file body')).toBeInTheDocument()
    expect(screen.getByText('warning text')).toBeInTheDocument()
    expect(screen.getByText('Transcript truncated')).toBeInTheDocument()
  })
})

describe('TaskRenderer pi-subagents layout', () => {
  it('shows a root waiting state while a workflow has no child records yet', () => {
    subagentHooks.useSubagentRun.mockReturnValue({
      error: null,
      run: {
        id: 'workflow-1',
        toolCallId: 'call-workflow',
        parentSessionId: 'parent-session',
        toolName: 'subagent',
        title: 'reviewer',
        mode: 'workflow',
        status: 'running',
        management: false,
        background: true,
        children: [],
      },
    })
    subagentHooks.useSubagentTranscript.mockReturnValue(undefined)

    const execution: PiToolExecution = {
      call: {
        type: 'toolCall',
        id: 'call-workflow',
        name: 'subagent',
        arguments: { agent: 'reviewer', task: '[prompt redacted]' },
      },
    }

    render(
      <FullscreenProvider>
        <SessionNavigationContext.Provider
          value={{ navigateToSession: vi.fn(), currentSessionId: 'parent-session', currentDirectory: 'C:\\repo' }}
        >
          <TaskRenderer execution={execution} partKey="workflow-pending" data={{}} />
        </SessionNavigationContext.Provider>
      </FullscreenProvider>,
    )

    expect(screen.getByText('task.waitingForResponse')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'task.openSession' })).not.toBeInTheDocument()
  })

  it('opens the virtual child from the task jump button', () => {
    subagentHooks.useSubagentRun.mockReturnValue({
      error: null,
      run: {
        id: 'agent-open',
        toolCallId: 'call-open',
        parentSessionId: 'parent-session',
        toolName: 'agent',
        title: 'Inspect the renderer',
        mode: 'single',
        status: 'completed',
        management: false,
        background: false,
        children: [
          {
            id: 'agent-open:0',
            runId: 'agent-open',
            toolCallId: 'call-open',
            parentSessionId: 'parent-session',
            agent: 'explore',
            title: 'Inspect the renderer',
            status: 'completed',
            index: 0,
          },
        ],
      },
    })
    subagentHooks.useSubagentTranscript.mockReturnValue(undefined)
    const execution: PiToolExecution = {
      call: {
        type: 'toolCall',
        id: 'call-open',
        name: 'Agent',
        arguments: {
          description: 'Inspect the renderer',
          prompt: 'Read the implementation.',
          subagent_type: 'explore',
        },
      },
      result: {
        role: 'toolResult',
        toolCallId: 'call-open',
        toolName: 'Agent',
        content: [{ type: 'text', text: 'Done' }],
        isError: false,
        timestamp: 1,
      },
    }

    render(
      <FullscreenProvider>
        <SessionNavigationContext.Provider
          value={{ navigateToSession: vi.fn(), currentSessionId: 'parent-session', currentDirectory: 'C:\\repo' }}
        >
          <TaskRenderer execution={execution} partKey="agent-call-open" data={{}} />
        </SessionNavigationContext.Provider>
      </FullscreenProvider>,
    )

    fireEvent.click(screen.getByRole('button', { name: 'task.openSession' }))

    expect(subagentStore.getOpenedChildId()).toBe('agent-open:0')
  })

  it('routes a real child by catalog session id from the task jump button', () => {
    const navigateToSession = vi.fn()
    subagentHooks.useSubagentRun.mockReturnValue({
      error: null,
      run: {
        id: 'agent-real',
        toolCallId: 'call-real',
        parentSessionId: 'parent-session',
        toolName: 'agent',
        title: 'Inspect',
        mode: 'single',
        status: 'completed',
        management: false,
        background: false,
        children: [
          {
            id: 'agent-real:0',
            runId: 'child-control',
            toolCallId: 'call-real',
            parentSessionId: 'parent-session',
            agent: 'explore',
            title: 'Inspect',
            status: 'completed',
            index: 0,
            sessionFile: '/sessions/child.jsonl',
          },
        ],
      },
    })
    subagentHooks.useSubagentTranscript.mockReturnValue(undefined)
    const execution: PiToolExecution = {
      call: {
        type: 'toolCall',
        id: 'call-real',
        name: 'Agent',
        arguments: { prompt: 'Inspect', subagent_type: 'explore' },
      },
      result: {
        role: 'toolResult',
        toolCallId: 'call-real',
        toolName: 'Agent',
        content: [{ type: 'text', text: 'Done' }],
        isError: false,
        timestamp: 1,
      },
    }
    render(
      <FullscreenProvider>
        <SessionNavigationContext.Provider
          value={{
            navigateToSession,
            currentSessionId: 'parent-session',
            currentDirectory: '/repo',
            sessions: [
              {
                id: 'catalog-child',
                directory: '/repo',
                title: 'Child',
                createdAt: 1,
                updatedAt: 1,
                path: '/sessions/child.jsonl',
              },
            ],
          }}
        >
          <TaskRenderer execution={execution} partKey="agent-real" data={{}} />
        </SessionNavigationContext.Provider>
      </FullscreenProvider>,
    )
    fireEvent.click(screen.getByRole('button', { name: 'task.openSession' }))
    expect(navigateToSession).toHaveBeenCalledWith('catalog-child', '/repo')
    expect(subagentStore.getOpenedChildId()).toBeNull()
  })

  it('matches the OpenCodeUI task structure without a duplicate agent header', () => {
    const transcript: SubagentTranscript = {
      source: 'artifact',
      warnings: [],
      records: [
        {
          kind: 'message',
          message: {
            role: 'assistant',
            content: [
              { type: 'thinking', thinking: 'Inspect the source first' },
              { type: 'text', text: 'Inspecting now' },
            ],
          },
        },
        { kind: 'tool_start', toolCallId: 'tool-1', toolName: 'read', argsPayload: '{"path":"src/app.ts"}' },
        {
          kind: 'message',
          message: {
            role: 'toolResult',
            toolCallId: 'tool-1',
            toolName: 'read',
            content: [{ type: 'text', text: 'file body' }],
          },
        },
      ],
    }
    subagentHooks.useSubagentRun.mockReturnValue({
      error: null,
      run: {
        id: 'agent-1',
        toolCallId: 'call-1',
        parentSessionId: 'parent-session',
        toolName: 'agent',
        title: 'Inspect the renderer',
        mode: 'single',
        status: 'running',
        management: false,
        background: true,
        children: [
          {
            id: 'agent-1:0',
            runId: 'agent-1',
            toolCallId: 'call-1',
            parentSessionId: 'parent-session',
            agent: 'explore',
            title: 'Inspect the renderer',
            status: 'running',
            index: 0,
            transcriptPath: 'C:\\runs\\agent-1.output',
            output: 'Final output',
          },
        ],
      },
    })
    subagentHooks.useSubagentTranscript.mockReturnValue({
      path: 'C:\\runs\\agent-1.output',
      size: 100,
      mtimeMs: 1,
      transcript,
    })
    const execution: PiToolExecution = {
      call: {
        type: 'toolCall',
        id: 'call-1',
        name: 'Agent',
        arguments: {
          description: 'Inspect the renderer',
          prompt: 'Read the implementation and report the workflow.',
          subagent_type: 'explore',
          run_in_background: true,
        },
      },
    }

    const { container } = render(
      <FullscreenProvider>
        <SessionNavigationContext.Provider
          value={{ navigateToSession: vi.fn(), currentSessionId: 'parent-session', currentDirectory: 'C:\\repo' }}
        >
          <TaskRenderer execution={execution} partKey="agent-call-1" data={{}} />
        </SessionNavigationContext.Provider>
      </FullscreenProvider>,
    )

    expect(screen.getAllByText('explore')).toHaveLength(1)
    expect(screen.queryByText('single')).not.toBeInTheDocument()
    expect(screen.getByText('Read the implementation and report the workflow.')).toBeInTheDocument()
    expect(screen.getByText('Inspecting now')).toBeInTheDocument()
    expect(screen.getByText('Read')).toHaveClass('rounded-xs')
    expect(screen.queryByText('Inspect the source first')).not.toBeInTheDocument()
    expect(screen.queryByText('{"path":"src/app.ts"}')).not.toBeInTheDocument()
    expect(screen.queryByText('file body')).not.toBeInTheDocument()
    expect(container.querySelector('[data-transcript-key="agent-call-1:agent-1:0"]')).toBeInTheDocument()
    expect(screen.getByText('task.result')).toBeInTheDocument()
    expect(screen.queryByText('Final output')).not.toBeInTheDocument()
  })
})

describe('TaskRenderer nico management calls', () => {
  function renderManagement(args: Record<string, unknown>, text: string) {
    const execution: PiToolExecution = {
      call: { type: 'toolCall', id: 'call-management', name: 'subagent', arguments: args },
      result: {
        role: 'toolResult',
        toolCallId: 'call-management',
        toolName: 'subagent',
        content: [{ type: 'text', text }],
        isError: false,
        timestamp: 1,
      },
    }

    return render(
      <FullscreenProvider>
        <SessionNavigationContext.Provider
          value={{ navigateToSession: vi.fn(), currentSessionId: 'parent-session', currentDirectory: 'C:\\repo' }}
        >
          <TaskRenderer execution={execution} partKey="subagent-management" data={{}} />
        </SessionNavigationContext.Provider>
      </FullscreenProvider>,
    )
  }

  it('renders action=list as one management result without any Task child', () => {
    subagentHooks.useSubagentRun.mockReturnValue({
      error: null,
      run: {
        id: 'call-management',
        toolCallId: 'call-management',
        parentSessionId: 'parent-session',
        toolName: 'subagent',
        title: 'Subagent',
        mode: 'management',
        status: 'completed',
        management: true,
        background: false,
        children: [],
      },
    })
    subagentHooks.useSubagentTranscript.mockReturnValue(undefined)

    renderManagement({ action: 'list' }, 'Executable agents:\n- scout (builtin): Fast codebase recon')

    expect(screen.getByText(/Executable agents:/)).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'task.openSession' })).not.toBeInTheDocument()
    expect(screen.queryByText('scout')).not.toBeInTheDocument()
  })

  it('never renders the targeted child again for action=status', () => {
    subagentHooks.useSubagentRun.mockReturnValue({
      error: null,
      run: {
        id: 'root-run',
        toolCallId: 'call-1',
        parentSessionId: 'parent-session',
        toolName: 'subagent',
        title: 'Recon the repo',
        mode: 'workflow',
        status: 'running',
        management: false,
        background: true,
        asyncDir: 'C:\\Temp\\pi-subagents\\root-run',
        children: [
          {
            id: 'root-run:0',
            runId: 'root-run',
            toolCallId: 'call-1',
            parentSessionId: 'parent-session',
            agent: 'scout',
            title: 'Recon the repo',
            status: 'running',
            index: 0,
            sessionFile: 'C:\\sessions\\child.jsonl',
          },
        ],
      },
    })
    subagentHooks.useSubagentTranscript.mockReturnValue(undefined)

    renderManagement({ action: 'status', id: 'root-run' }, 'Run root-run\nstate: running')

    expect(screen.getByText(/state: running/)).toBeInTheDocument()
    expect(screen.queryByText('scout')).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'task.openSession' })).not.toBeInTheDocument()
  })

  it('shows the workflow root error when a failed run has no children', () => {
    subagentHooks.useSubagentRun.mockReturnValue({
      error: null,
      run: {
        id: 'root-run',
        toolCallId: 'call-1',
        parentSessionId: 'parent-session',
        toolName: 'subagent',
        title: 'Recon the repo',
        mode: 'workflow',
        status: 'failed',
        management: false,
        background: true,
        asyncDir: 'C:\\Temp\\pi-subagents\\root-run',
        error: 'ReferenceError: require is not defined',
        children: [],
      },
    })
    subagentHooks.useSubagentTranscript.mockReturnValue(undefined)

    const execution: PiToolExecution = {
      call: {
        type: 'toolCall',
        id: 'call-1',
        name: 'subagent',
        arguments: { agent: 'scout', task: 'Recon the repo', async: true },
      },
      result: {
        role: 'toolResult',
        toolCallId: 'call-1',
        toolName: 'subagent',
        content: [{ type: 'text', text: 'Async workflow [root-run]' }],
        isError: false,
        timestamp: 1,
      },
    }

    render(
      <FullscreenProvider>
        <SessionNavigationContext.Provider
          value={{ navigateToSession: vi.fn(), currentSessionId: 'parent-session', currentDirectory: 'C:\\repo' }}
        >
          <TaskRenderer execution={execution} partKey="subagent-root-error" data={{}} />
        </SessionNavigationContext.Provider>
      </FullscreenProvider>,
    )

    expect(screen.getByText('ReferenceError: require is not defined')).toBeInTheDocument()
  })

  it('keeps the partial transcript above a stale runner failure', () => {
    subagentHooks.useSubagentRun.mockReturnValue({
      error: null,
      run: {
        id: 'root-run',
        toolCallId: 'call-1',
        parentSessionId: 'parent-session',
        toolName: 'subagent',
        title: 'Recon the repo',
        mode: 'workflow',
        status: 'failed',
        management: false,
        background: true,
        asyncDir: 'C:\\Temp\\pi-subagents\\root-run',
        children: [
          {
            id: 'root-run:0',
            runId: 'child-run',
            toolCallId: 'call-1',
            parentSessionId: 'parent-session',
            agent: 'scout',
            title: 'Recon the repo',
            status: 'failed',
            index: 0,
            sessionFile: 'C:\\sessions\\child.jsonl',
            error: 'Async runner process 123052 exited or disappeared before finishing.',
          },
        ],
      },
    })
    subagentHooks.useSubagentTranscript.mockReturnValue({
      path: 'C:\\sessions\\child.jsonl',
      size: 200,
      mtimeMs: 1,
      transcript: {
        source: 'session',
        warnings: [],
        records: [
          { kind: 'message', message: { role: 'assistant', content: [{ type: 'text', text: 'Reading files now' }] } },
          { kind: 'tool_start', toolCallId: 'tool-1', toolName: 'bash', argsPayload: '{"command":"ls"}' },
        ],
      },
    })

    const execution: PiToolExecution = {
      call: {
        type: 'toolCall',
        id: 'call-1',
        name: 'subagent',
        arguments: { agent: 'scout', task: 'Recon the repo', async: true },
      },
    }

    render(
      <FullscreenProvider>
        <SessionNavigationContext.Provider
          value={{ navigateToSession: vi.fn(), currentSessionId: 'parent-session', currentDirectory: 'C:\\repo' }}
        >
          <TaskRenderer execution={execution} partKey="subagent-stale" data={{}} />
        </SessionNavigationContext.Provider>
      </FullscreenProvider>,
    )

    expect(screen.getByText('Reading files now')).toBeInTheDocument()
    expect(screen.getByText('Bash')).toBeInTheDocument()
    expect(screen.getByText('Async runner process 123052 exited or disappeared before finishing.')).toBeInTheDocument()
  })
})
