import { render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { PiSubagentsRenderer } from './PiSubagentsRenderer'

vi.mock('./SubagentItem', () => ({ SubagentItem: ({ item }: { item: { title: string } }) => <div>{item.title}</div> }))

const execution = {
  call: { type: 'toolCall' as const, id: 'call-1', name: 'subagent_send', arguments: { task: 'Continue fixing' } },
  result: {
    role: 'toolResult' as const,
    toolCallId: 'call-1',
    toolName: 'subagent_send',
    content: [{ type: 'text' as const, text: 'sent' }],
    isError: false,
    timestamp: 1,
    details: { sessionId: 'child-1', agent: 'fixer' },
  },
}

describe('PiSubagentsRenderer', () => {
  it('does not duplicate the outer tool title and renders the inner task item', () => {
    render(<PiSubagentsRenderer execution={execution} partKey="call-1" data={{}} />)

    expect(screen.queryByText('Subagent Send')).not.toBeInTheDocument()
    expect(screen.getByText('Continue fixing')).toBeInTheDocument()
  })
})


