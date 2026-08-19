import { describe, expect, it } from 'vitest'
import { parseSubagentTranscript, resolveSubagentArtifactPath } from './transcript'

describe('parseSubagentTranscript', () => {
  it('preserves versioned child messages, thinking, tools, output, errors and truncation in order', () => {
    const lines = [
      {
        version: 1,
        recordType: 'message',
        runId: 'run-1',
        agent: 'worker',
        ts: 10,
        message: { role: 'user', content: [{ type: 'text', text: 'Build it' }] },
      },
      {
        version: 1,
        recordType: 'message',
        runId: 'run-1',
        agent: 'worker',
        ts: 20,
        message: {
          role: 'assistant',
          content: [
            { type: 'thinking', thinking: 'Inspect first' },
            { type: 'toolCall', id: 'tool-1', name: 'read', arguments: { path: 'src/app.ts' } },
          ],
        },
      },
      {
        version: 1,
        recordType: 'tool_start',
        runId: 'run-1',
        agent: 'worker',
        ts: 21,
        toolCallId: 'tool-1',
        toolName: 'read',
        argsPayload: '{"path":"src/app.ts"}',
      },
      {
        version: 1,
        recordType: 'message',
        runId: 'run-1',
        agent: 'worker',
        ts: 30,
        message: { role: 'toolResult', toolCallId: 'tool-1', toolName: 'read', isError: false, content: [{ type: 'text', text: 'file body' }] },
      },
      { version: 1, recordType: 'stderr', runId: 'run-1', agent: 'worker', ts: 40, text: 'warning text' },
      { version: 1, recordType: 'truncated', runId: 'run-1', agent: 'worker', ts: 50, message: 'Transcript truncated' },
    ]

    const transcript = parseSubagentTranscript(lines.map(line => JSON.stringify(line)).join('\n'))

    expect(transcript.source).toBe('artifact')
    expect(transcript.records.map(record => record.kind)).toEqual([
      'message',
      'message',
      'tool_start',
      'message',
      'stderr',
      'truncated',
    ])
    expect(transcript.records[1]).toMatchObject({
      kind: 'message',
      message: { role: 'assistant', content: [{ type: 'thinking', thinking: 'Inspect first' }] },
    })
    expect(transcript.records[2]).toMatchObject({
      kind: 'tool_start',
      toolName: 'read',
      argsPayload: '{"path":"src/app.ts"}',
    })
    expect(transcript.records[3]).toMatchObject({
      kind: 'message',
      message: { role: 'toolResult', isError: false },
    })
    expect(transcript.warnings).toEqual([])
  })

  it('parses native Pi session JSONL messages', () => {
    const lines = [
      { type: 'session', version: 3, id: 'session-1', timestamp: '2026-08-18T00:00:00.000Z', cwd: 'C:\\repo' },
      {
        type: 'message',
        id: 'entry-1',
        parentId: null,
        timestamp: '2026-08-18T00:00:01.000Z',
        message: { role: 'user', content: [{ type: 'text', text: 'Hello' }], timestamp: 1 },
      },
      {
        type: 'message',
        id: 'entry-2',
        parentId: 'entry-1',
        timestamp: '2026-08-18T00:00:02.000Z',
        message: { role: 'assistant', content: [{ type: 'text', text: 'Hi' }], timestamp: 2 },
      },
    ]

    const transcript = parseSubagentTranscript(lines.map(line => JSON.stringify(line)).join('\n'))

    expect(transcript.source).toBe('session')
    expect(transcript.records).toEqual([
      expect.objectContaining({ kind: 'message', entryId: 'entry-1', message: expect.objectContaining({ role: 'user' }) }),
      expect.objectContaining({ kind: 'message', entryId: 'entry-2', message: expect.objectContaining({ role: 'assistant' }) }),
    ])
  })

  it('parses the exact pi-subagents .output workflow format', () => {
    const lines = [
      {
        isSidechain: true,
        agentId: 'agent-1',
        type: 'user',
        message: { role: 'user', content: 'Inspect the renderer' },
        timestamp: '2026-08-18T00:00:00.000Z',
        cwd: 'C:\\repo',
      },
      {
        isSidechain: true,
        agentId: 'agent-1',
        type: 'assistant',
        message: {
          role: 'assistant',
          content: [
            { type: 'thinking', thinking: 'I need to inspect the source first.' },
            { type: 'toolCall', id: 'tool-1', name: 'read', arguments: { path: 'src/app.ts' } },
          ],
        },
        timestamp: '2026-08-18T00:00:01.000Z',
        cwd: 'C:\\repo',
      },
      {
        isSidechain: true,
        agentId: 'agent-1',
        type: 'toolResult',
        message: {
          role: 'toolResult',
          toolCallId: 'tool-1',
          toolName: 'read',
          isError: false,
          content: [{ type: 'text', text: 'file body' }],
        },
        timestamp: '2026-08-18T00:00:02.000Z',
        cwd: 'C:\\repo',
      },
    ]

    const transcript = parseSubagentTranscript(lines.map(line => JSON.stringify(line)).join('\n'))

    expect(transcript.source).toBe('artifact')
    expect(transcript.warnings).toEqual([])
    expect(transcript.records).toEqual([
      expect.objectContaining({
        kind: 'message',
        message: expect.objectContaining({ role: 'user', content: 'Inspect the renderer' }),
      }),
      expect.objectContaining({
        kind: 'message',
        message: expect.objectContaining({
          role: 'assistant',
          content: expect.arrayContaining([
            expect.objectContaining({ type: 'thinking' }),
            expect.objectContaining({ type: 'toolCall', id: 'tool-1', name: 'read' }),
          ]),
        }),
      }),
      expect.objectContaining({
        kind: 'message',
        message: expect.objectContaining({ role: 'toolResult', toolCallId: 'tool-1', toolName: 'read' }),
      }),
    ])
  })

  it('reports malformed lines and unsupported artifact versions without throwing', () => {
    const transcript = parseSubagentTranscript([
      '{bad json',
      JSON.stringify({ version: 2, recordType: 'message', message: { role: 'user', content: [] } }),
      JSON.stringify({ version: 1, recordType: 'stdout', text: 'still visible', ts: 3 }),
    ].join('\n'))

    expect(transcript.records).toEqual([expect.objectContaining({ kind: 'stdout', text: 'still visible' })])
    expect(transcript.warnings.join(' ')).toMatch(/malformed/i)
    expect(transcript.warnings.join(' ')).toMatch(/version 2/i)
  })
})

describe('resolveSubagentArtifactPath', () => {
  it('keeps absolute Windows and POSIX paths and resolves relative paths below the run directory', () => {
    expect(resolveSubagentArtifactPath('C:\\runs\\one', 'C:\\artifacts\\child.jsonl')).toBe('C:\\artifacts\\child.jsonl')
    expect(resolveSubagentArtifactPath('/tmp/run', '/tmp/artifact.jsonl')).toBe('/tmp/artifact.jsonl')
    expect(resolveSubagentArtifactPath('C:\\runs\\one', 'artifacts\\child.jsonl')).toBe('C:\\runs\\one\\artifacts\\child.jsonl')
    expect(resolveSubagentArtifactPath('/tmp/run', 'artifacts/child.jsonl')).toBe('/tmp/run/artifacts/child.jsonl')
  })
})
