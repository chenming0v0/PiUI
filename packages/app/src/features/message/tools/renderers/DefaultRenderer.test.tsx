// @vitest-environment jsdom
import { act, render, screen } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { DefaultRenderer } from './DefaultRenderer'
import { liveToolOutputStore } from '../../../../pi/liveToolOutput'
import type { ExtractedToolData } from '../types'
import type { PiToolExecution } from '../../../../pi/domain/index.js'

vi.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (key: string) => key }),
}))

vi.mock('../../../../contexts', () => ({
  useFullscreen: () => ({
    activeId: null,
    openFullscreen: vi.fn(),
    updateFullscreen: vi.fn(),
    closeFullscreen: vi.fn(),
  }),
  useFullscreenLayer: () => ({ isOpen: false, open: vi.fn(), close: vi.fn() }),
}))



function runningEditExecution(toolCallId = 'call-edit'): PiToolExecution {
  return {
    call: {
      type: 'toolCall',
      id: toolCallId,
      name: 'edit',
      arguments: { filePath: 'src/app.ts', oldString: 'a', newString: 'b' },
    },
    result: undefined,
  }
}

function renderDefault(execution: PiToolExecution, data: ExtractedToolData, showCompleteToolDetails = false) {
  return render(
    <DefaultRenderer
      execution={execution}
      partKey="p1"
      data={data}
      showCompleteToolDetails={showCompleteToolDetails}
      onFullscreenChange={vi.fn()}
    />,
  )
}

describe('DefaultRenderer', () => {
  beforeEach(() => liveToolOutputStore.clearAll())

  it('streams live tool output for non-bash tools while running', async () => {
    renderDefault(runningEditExecution(), { input: '{"filePath":"src/app.ts"}' })

    act(() => {
      liveToolOutputStore.set('call-edit', 'session-1', 'editing src/app.ts...')
    })

    expect(await screen.findByText('editing src/app.ts...')).toBeInTheDocument()
    expect(screen.queryByText('defaultRenderer.input')).not.toBeInTheDocument()
  })

  it('prefers the persisted result output once the tool completes', async () => {
    renderDefault(runningEditExecution(), { output: 'final result', filePath: 'src/app.ts' })
    act(() => {
      liveToolOutputStore.set('call-edit', 'session-1', 'stale live text')
    })
    expect(await screen.findByText('final result')).toBeInTheDocument()
    expect(screen.queryByText('stale live text')).not.toBeInTheDocument()
  })

  it('shows complete input and output when a virtual child requests detailed tools', () => {
    const execution: PiToolExecution = {
      call: {
        type: 'toolCall',
        id: 'call-read',
        name: 'read',
        arguments: { path: 'src/app.ts', limit: 10 },
      },
      result: {
        role: 'toolResult',
        toolCallId: 'call-read',
        toolName: 'read',
        content: [{ type: 'text', text: 'file body' }],
        isError: false,
        timestamp: 2,
      },
    }

    renderDefault(execution, { input: '{\n  "path": "src/app.ts",\n  "limit": 10\n}', output: 'file body' }, true)

    expect(screen.getByText('defaultRenderer.input')).toBeInTheDocument()
    expect(screen.getByText(/"limit": 10/)).toBeInTheDocument()
    expect(screen.getByText('file body')).toBeInTheDocument()
  })
})
