import { describe, expect, it } from 'vitest'
import { buildSubagentTimeline } from './timeline'
import type { SubagentTranscript } from './transcript'

describe('buildSubagentTimeline', () => {
  it('adapts child messages to the normal Pi message model and pairs tool results', () => {
    const transcript: SubagentTranscript = {
      source: 'artifact',
      warnings: [],
      records: [
        { kind: 'message', timestamp: 10, message: { role: 'user', content: 'Inspect the renderer' } },
        {
          kind: 'message',
          timestamp: 20,
          message: {
            role: 'assistant',
            content: [
              { type: 'thinking', thinking: 'Read the source first.' },
              { type: 'toolCall', id: 'tool-1', name: 'read', arguments: { path: 'src/app.ts' } },
            ],
          },
        },
        {
          kind: 'message',
          timestamp: 30,
          message: {
            role: 'toolResult',
            toolCallId: 'tool-1',
            toolName: 'read',
            content: [{ type: 'text', text: 'file body' }],
            isError: false,
          },
        },
        { kind: 'message', timestamp: 40, message: { role: 'assistant', content: [{ type: 'text', text: 'Done.' }] } },
      ],
    }

    const items = buildSubagentTimeline(transcript, 'child-1')

    expect(items.map(item => item.kind)).toEqual(['user_message', 'assistant_message', 'assistant_message'])
    const assistant = items[1]
    expect(assistant.kind).toBe('assistant_message')
    if (assistant.kind !== 'assistant_message') return
    expect(assistant.blocks).toEqual([
      { type: 'thinking', thinking: 'Read the source first.' },
      { type: 'toolCall', id: 'tool-1', name: 'read', arguments: { path: 'src/app.ts' } },
    ])
    expect(assistant.toolResults['tool-1']).toMatchObject({
      role: 'toolResult',
      toolCallId: 'tool-1',
      toolName: 'read',
      content: [{ type: 'text', text: 'file body' }],
    })
  })

  it('keeps standalone tool records visible when the provider omitted the assistant toolCall message', () => {
    const transcript: SubagentTranscript = {
      source: 'artifact',
      warnings: [],
      records: [
        { kind: 'tool_start', timestamp: 10, toolCallId: 'tool-1', toolName: 'ls', argsPayload: '{"path":"C:/repo"}' },
        { kind: 'tool_end', timestamp: 20, toolCallId: 'tool-1', toolName: 'ls', result: 'README.md', isError: false },
      ],
    }

    const items = buildSubagentTimeline(transcript, 'child-2')
    expect(items).toHaveLength(1)
    expect(items[0].kind).toBe('assistant_message')
    if (items[0].kind !== 'assistant_message') return
    expect(items[0].blocks).toEqual([
      { type: 'toolCall', id: 'tool-1', name: 'ls', arguments: { path: 'C:/repo' } },
    ])
    expect(items[0].toolResults['tool-1']).toBeDefined()
  })

  it('keeps multiple tools, failed results and truncation notices in order', () => {
    const transcript: SubagentTranscript = {
      source: 'artifact',
      warnings: ['Malformed transcript record at line 9'],
      records: [
        {
          kind: 'message',
          timestamp: 1,
          message: {
            role: 'assistant',
            content: [
              { type: 'toolCall', id: 'read-1', name: 'read', arguments: { path: 'a.ts' } },
              { type: 'toolCall', id: 'grep-1', name: 'grep', arguments: { pattern: 'needle' } },
            ],
          },
        },
        {
          kind: 'message',
          timestamp: 2,
          message: {
            role: 'toolResult',
            toolCallId: 'read-1',
            toolName: 'read',
            content: [{ type: 'text', text: 'ok' }],
            isError: false,
          },
        },
        {
          kind: 'message',
          timestamp: 3,
          message: {
            role: 'toolResult',
            toolCallId: 'grep-1',
            toolName: 'grep',
            content: [{ type: 'text', text: 'failed' }],
            isError: true,
          },
        },
        { kind: 'truncated', timestamp: 4, message: 'Transcript truncated' },
      ],
    }

    const items = buildSubagentTimeline(transcript, 'child-3')
    expect(items).toHaveLength(3)
    expect(items[0].kind).toBe('assistant_message')
    if (items[0].kind !== 'assistant_message') return
    expect(items[0].blocks).toHaveLength(2)
    expect(items[0].toolResults['read-1'].isError).toBe(false)
    expect(items[0].toolResults['grep-1'].isError).toBe(true)
    expect(items[1].kind).toBe('assistant_message')
    expect(items[2].kind).toBe('assistant_message')
  })
})
