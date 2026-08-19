import { render, screen } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import type { SubagentTranscript } from '../../pi/subagents/transcript'
import { buildSubagentDisplayMessages, SubagentTranscriptView } from './SubagentTranscript'

function workflowTranscript(): SubagentTranscript {
  return {
    source: 'artifact',
    warnings: [],
    records: [
      {
        kind: 'message',
        message: { role: 'user', content: 'Inspect the renderer' },
      },
      {
        kind: 'message',
        message: {
          role: 'assistant',
          content: [
            { type: 'thinking', thinking: 'I need to inspect the source first.' },
            { type: 'toolCall', id: 'tool-1', name: 'read', arguments: { path: 'src/app.ts' } },
          ],
        },
      },
      {
        kind: 'message',
        message: {
          role: 'toolResult',
          toolCallId: 'tool-1',
          toolName: 'read',
          isError: false,
          content: [{ type: 'text', text: 'file body' }],
        },
      },
      {
        kind: 'message',
        message: { role: 'assistant', content: [{ type: 'text', text: 'The renderer is here.' }] },
      },
    ],
  }
}

describe('SubagentTranscript', () => {
  it('merges pi-subagents tool results back into the matching workflow step', () => {
    const messages = buildSubagentDisplayMessages(workflowTranscript())

    expect(messages).toHaveLength(3)
    expect(messages[1]).toMatchObject({
      role: 'assistant',
      details: ['I need to inspect the source first.'],
      tools: [{
        id: 'tool-1',
        title: 'Read',
        status: 'completed',
        args: '{\n  "path": "src/app.ts"\n}',
        result: 'file body',
      }],
    })
    expect(messages[2]).toMatchObject({ role: 'assistant', text: 'The renderer is here.' })
  })

  it('shows tool arguments and tool results in the full virtual session view', () => {
    render(<SubagentTranscriptView transcript={workflowTranscript()} stateKey="virtual-agent-1" full />)

    expect(screen.getByText('I need to inspect the source first.')).toBeInTheDocument()
    expect(screen.getByText(/src\/app\.ts/)).toBeInTheDocument()
    expect(screen.getByText('file body')).toBeInTheDocument()
    expect(screen.getByText('The renderer is here.')).toBeInTheDocument()
  })

  it('keeps an expanded task transcript compact like OpenCodeUI', () => {
    render(<SubagentTranscriptView transcript={workflowTranscript()} stateKey="task-agent-1" />)

    expect(screen.getByText('Read')).toHaveClass('rounded-xs')
    expect(screen.getByText('The renderer is here.')).toBeInTheDocument()
    expect(screen.queryByText('I need to inspect the source first.')).not.toBeInTheDocument()
    expect(screen.queryByText(/src\/app\.ts/)).not.toBeInTheDocument()
    expect(screen.queryByText('file body')).not.toBeInTheDocument()
  })
})
