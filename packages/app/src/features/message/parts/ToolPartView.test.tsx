import { act, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ToolPartView } from './ToolPartView'
import type { PiToolExecution } from '../../../pi/domain/index.js'

const { getActiveCalibratedNowMock } = vi.hoisted(() => ({
  getActiveCalibratedNowMock: vi.fn<() => number | undefined>(() => undefined),
}))
const { taskRendererMock } = vi.hoisted(() => ({
  taskRendererMock: vi.fn(() => null),
}))

vi.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (key: string) => {
      if (key === 'toolPart.running') return 'Running'
      if (key === 'toolPart.failed') return 'Failed'
      return key
    },
  }),
}))

vi.mock('../../../hooks', () => ({
  useDelayedRender: (show: boolean) => show,
  useDisclosureScrollLock: () => ({
    rootRef: () => undefined,
    headerRef: () => undefined,
    withScrollLock: (action: () => void) => action(),
  }),
  useCompositorExpand: (open: boolean) => ({
    contentRef: { current: null },
    layoutOpen: open,
    keepMounted: open,
    panelClassName: 'transition-[grid-template-rows] duration-300 ease-in-out',
  }),
}))

vi.mock('../../../hooks/useTheme', () => ({
  useTheme: () => ({
    immersiveMode: false,
  }),
}))

vi.mock('../../../components/ContentBlock', () => ({
  ContentBlock: ({ label, content }: { label: string; content?: string }) => (
    <div>
      <span>{label}</span>
      <span>{content}</span>
    </div>
  ),
}))

vi.mock('../../../store/serverStore', () => ({
  serverStore: {
    getActiveCalibratedNow: getActiveCalibratedNowMock,
  },
}))

vi.mock('../tools', () => ({
  getToolIcon: () => <span data-testid="tool-icon">icon</span>,
  extractToolData: () => ({}),
  getToolConfig: (name: string) => (name === 'subagent' ? { renderer: taskRendererMock } : undefined),
  DefaultRenderer: () => null,
  TodoRenderer: () => null,
  TaskRenderer: taskRendererMock,
  hasTodos: () => false,
}))

function createRunningExecution(): PiToolExecution {
  return {
    call: {
      type: 'toolCall',
      id: 'call-1',
      name: 'bash',
      arguments: { command: 'npm run build' },
    },
  }
}

function createCompletedSubagentExecution(task = 'Inspect the codebase'): PiToolExecution {
  return {
    call: {
      type: 'toolCall',
      id: 'subagent-call-1',
      name: 'subagent',
      arguments: { agent: 'scout', task },
    },
    result: {
      role: 'toolResult',
      toolCallId: 'subagent-call-1',
      toolName: 'subagent',
      timestamp: 1,
      content: [{ type: 'text', text: 'done' }],
      isError: false,
    },
  }
}

describe('ToolPartView running duration', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    vi.setSystemTime(10_000)
    getActiveCalibratedNowMock.mockReset()
    getActiveCalibratedNowMock.mockReturnValue(undefined)
  })

  afterEach(() => {
    vi.useRealTimers()
    vi.restoreAllMocks()
  })

  it('falls back to local wall clock when calibration is unavailable', () => {
    render(<ToolPartView execution={createRunningExecution()} partKey="tool-1" startedAt={7_500} />)

    expect(screen.getByText('Running')).toBeInTheDocument()
    expect(screen.getByText('2.5s')).toBeInTheDocument()

    act(() => {
      vi.advanceTimersByTime(500)
    })

    expect(screen.getByText('3.0s')).toBeInTheDocument()
  })

  it('uses calibrated server time for running tools when available', () => {
    getActiveCalibratedNowMock.mockReturnValue(11_000)

    render(<ToolPartView execution={createRunningExecution()} partKey="tool-1" startedAt={7_500} />)

    expect(screen.getByText('3.5s')).toBeInTheDocument()
  })

  it('clamps running duration to zero when calibrated time is earlier than start', () => {
    getActiveCalibratedNowMock.mockReturnValue(7_000)

    render(<ToolPartView execution={createRunningExecution()} partKey="tool-1" startedAt={7_500} />)

    expect(screen.getByText('0ms')).toBeInTheDocument()
  })

  it('rounds calibrated sub-second durations before rendering', () => {
    getActiveCalibratedNowMock.mockReturnValue(7_623.456)

    render(<ToolPartView execution={createRunningExecution()} partKey="tool-1" startedAt={7_500} />)

    expect(screen.getByText('123ms')).toBeInTheDocument()
  })

  it('uses shared item spacing on compact and descriptive roots', () => {
    const execution = createRunningExecution()
    const { container, rerender } = render(<ToolPartView execution={execution} partKey="tool-1" compact />)
    expect(container.firstElementChild?.className).toContain('pt-1')

    rerender(<ToolPartView execution={execution} partKey="tool-1" descriptive />)
    expect(container.firstElementChild?.className).toContain('pt-1')
  })

  it('keeps completed subagent renderers mounted while the outer card is collapsed', () => {
    render(<ToolPartView execution={createCompletedSubagentExecution()} partKey="subagent-1" />)

    expect(taskRendererMock).toHaveBeenCalledOnce()
  })

  it('uses the OpenCodeUI Task label and task description for compatible subagent tools', () => {
    render(<ToolPartView execution={createCompletedSubagentExecution()} partKey="subagent-task" compact />)

    expect(screen.getByText('Task')).toBeInTheDocument()
    expect(screen.getByText('Inspect the codebase')).toBeInTheDocument()
    expect(screen.queryByText('Subagent')).not.toBeInTheDocument()
  })
})

describe('ToolPartView subagent labels', () => {
  it('labels a real child execution Task and management actions by their action', () => {
    const execution = (args: Record<string, unknown>, id: string): PiToolExecution => ({
      call: { type: 'toolCall', id, name: 'subagent', arguments: args },
      result: {
        role: 'toolResult',
        toolCallId: id,
        toolName: 'subagent',
        timestamp: 1,
        content: [{ type: 'text', text: 'ok' }],
        isError: false,
      },
    })

    const { rerender } = render(
      <ToolPartView execution={execution({ agent: 'scout', task: 'Recon' }, 'call-exec')} partKey="tool-exec" />,
    )
    expect(screen.getByText('Task')).toBeInTheDocument()

    rerender(<ToolPartView execution={execution({ action: 'list' }, 'call-list')} partKey="tool-list" />)
    expect(screen.getByText('Subagent list')).toBeInTheDocument()
    expect(screen.queryByText('Task')).not.toBeInTheDocument()

    rerender(
      <ToolPartView execution={execution({ action: 'status', id: 'root-run' }, 'call-status')} partKey="tool-status" />,
    )
    expect(screen.getByText('Subagent status')).toBeInTheDocument()
    expect(screen.queryByText('Task')).not.toBeInTheDocument()
  })

  it('hides Nico prompt redaction sentinels from the outer Task title', () => {
    render(
      <ToolPartView
        execution={createCompletedSubagentExecution('[prompt redacted]')}
        partKey="tool-redacted"
        compact
      />,
    )

    expect(screen.getByText('scout')).toBeInTheDocument()
    expect(screen.queryByText('[prompt redacted]')).not.toBeInTheDocument()
  })
})
