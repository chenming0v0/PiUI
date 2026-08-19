import { beforeEach, describe, expect, it, vi } from 'vitest'
import { subagentStore } from './store'
import type { SubagentRun } from './types'
import {
  readSubagentArtifactPages,
  refreshSubagentChildTranscript,
  refreshSubagentRun,
} from './useSubagentRun'

function backgroundRun(): SubagentRun {
  return {
    id: 'async-1',
    toolCallId: 'call-1',
    parentSessionId: 'parent-1',
    toolName: 'subagent',
    title: 'Inspect',
    mode: 'single',
    status: 'running',
    management: false,
    background: true,
    asyncDir: 'C:\\runs\\async-1',
    children: [{
      id: 'async-1:0',
      runId: 'async-1',
      toolCallId: 'call-1',
      parentSessionId: 'parent-1',
      agent: 'worker',
      title: 'Inspect',
      status: 'running',
      index: 0,
      asyncDir: 'C:\\runs\\async-1',
    }],
  }
}

describe('subagent artifact loading', () => {
  beforeEach(() => subagentStore.clearAll())

  it('reads all UTF-8 pages in order', async () => {
    const read = vi.fn()
      .mockResolvedValueOnce({ path: 'C:\\a.jsonl', content: 'one\n', offset: 0, nextOffset: 4, size: 8, complete: false, mtimeMs: 1 })
      .mockResolvedValueOnce({ path: 'C:\\a.jsonl', content: 'two\n', offset: 4, nextOffset: 8, size: 8, complete: true, mtimeMs: 1 })

    const artifact = await readSubagentArtifactPages('C:\\a.jsonl', 'C:\\repo', undefined, read)

    expect(artifact.content).toBe('one\ntwo\n')
    expect(read).toHaveBeenNthCalledWith(2, 'C:\\a.jsonl', { workspacePath: 'C:\\repo', offset: 4 })
  })

  it('merges async status and caches the complete child transcript', async () => {
    const status = JSON.stringify({
      runId: 'async-1',
      state: 'complete',
      steps: [{
        agent: 'worker',
        status: 'complete',
        transcriptPath: 'artifacts\\worker_transcript.jsonl',
      }],
    })
    const transcript = `${JSON.stringify({
      version: 1,
      recordType: 'message',
      ts: 1,
      message: { role: 'assistant', content: [{ type: 'text', text: 'Finished' }] },
    })}\n`
    const read = vi.fn(async (path: string) => ({
      path,
      content: path.endsWith('status.json') ? status : transcript,
      offset: 0,
      nextOffset: path.endsWith('status.json') ? status.length : transcript.length,
      size: path.endsWith('status.json') ? status.length : transcript.length,
      complete: true,
      mtimeMs: 1,
    }))

    const refreshed = await refreshSubagentRun(backgroundRun(), 'C:\\repo', undefined, read)

    expect(refreshed.status).toBe('completed')
    expect(refreshed.children[0].transcriptPath).toBe('C:\\runs\\async-1\\artifacts\\worker_transcript.jsonl')
    expect(subagentStore.getTranscript('async-1:0')?.transcript.records).toEqual([
      expect.objectContaining({ kind: 'message', message: expect.objectContaining({ role: 'assistant' }) }),
    ])
  })

  it('loads a native child session when no transcript artifact exists', async () => {
    const run = backgroundRun()
    run.asyncDir = undefined
    run.background = false
    run.status = 'completed'
    run.children[0] = {
      ...run.children[0],
      status: 'completed',
      sessionFile: 'C:\\sessions\\child.jsonl',
    }
    const session = [
      JSON.stringify({ type: 'session', version: 3, id: 'child' }),
      JSON.stringify({ type: 'message', id: 'entry-1', message: { role: 'assistant', content: [{ type: 'text', text: 'Done' }] } }),
    ].join('\n')
    const read = vi.fn(async (path: string) => ({
      path,
      content: session,
      offset: 0,
      nextOffset: session.length,
      size: session.length,
      complete: true,
      mtimeMs: 1,
    }))

    await refreshSubagentRun(run, 'C:\\repo', undefined, read)

    expect(subagentStore.getTranscript('async-1:0')?.transcript.source).toBe('session')
  })

  it('falls back to the transcript artifact when the native session path is unavailable', async () => {
    const run = backgroundRun()
    run.asyncDir = undefined
    run.background = false
    run.status = 'completed'
    run.children[0] = {
      ...run.children[0],
      sessionFile: 'C:\\sessions\\child.jsonl',
      transcriptPath: 'artifacts\\child_transcript.jsonl',
    }
    const transcript = `${JSON.stringify({
      version: 1,
      recordType: 'message',
      message: { role: 'assistant', content: [{ type: 'text', text: 'Artifact fallback' }] },
    })}\n`
    const read = vi.fn(async (path: string) => {
      if (path.endsWith('child.jsonl')) throw new Error('session unavailable')
      return { path, content: transcript, offset: 0, nextOffset: transcript.length, size: transcript.length, complete: true, mtimeMs: 1 }
    })

    await refreshSubagentRun(run, 'C:\\repo', undefined, read)

    expect(read.mock.calls.find(call => call[0] === 'C:\\sessions\\child.jsonl')).toBeDefined()
    expect(subagentStore.getTranscript('async-1:0')?.path).toBe('C:\\runs\\async-1\\artifacts\\child_transcript.jsonl')
    expect(subagentStore.getTranscript('async-1:0')?.transcript.records[0]).toMatchObject({ kind: 'message' })
  })

  it('keeps a terminal status update when its transcript file is not available yet', async () => {
    const status = JSON.stringify({
      runId: 'async-1',
      state: 'complete',
      steps: [{ agent: 'worker', status: 'complete', transcriptPath: 'late.jsonl' }],
    })
    const read = vi.fn(async (path: string) => {
      if (path.endsWith('status.json')) {
        return { path, content: status, offset: 0, nextOffset: status.length, size: status.length, complete: true, mtimeMs: 1 }
      }
      throw new Error('not found yet')
    })

    const refreshed = await refreshSubagentRun(backgroundRun(), 'C:\\repo', undefined, read)

    expect(refreshed.status).toBe('completed')
    expect(refreshed.children[0].transcriptPath).toBe('C:\\runs\\async-1\\late.jsonl')
  })

  it('loads the workflow from a transcript path supplied by a completion notification', async () => {
    subagentStore.upsertRun(backgroundRun())
    subagentStore.applyNotification('parent-1', {
      id: 'async-1',
      description: 'Inspect',
      status: 'completed',
      outputFile: 'C:\\runs\\async-1.output',
      resultPreview: 'Done',
    })
    const child = subagentStore.getChild('async-1:0')!
    const output = [
      JSON.stringify({
        isSidechain: true,
        agentId: 'async-1',
        type: 'user',
        message: { role: 'user', content: 'Inspect' },
        timestamp: '2026-08-18T00:00:00.000Z',
        cwd: 'C:\\repo',
      }),
      JSON.stringify({
        isSidechain: true,
        agentId: 'async-1',
        type: 'assistant',
        message: { role: 'assistant', content: [{ type: 'toolCall', id: 'tool-1', name: 'read', arguments: { path: 'src/app.ts' } }] },
        timestamp: '2026-08-18T00:00:01.000Z',
        cwd: 'C:\\repo',
      }),
      JSON.stringify({
        isSidechain: true,
        agentId: 'async-1',
        type: 'toolResult',
        message: { role: 'toolResult', toolCallId: 'tool-1', toolName: 'read', content: [{ type: 'text', text: 'file body' }] },
        timestamp: '2026-08-18T00:00:02.000Z',
        cwd: 'C:\\repo',
      }),
    ].join('\n')
    const read = vi.fn(async (path: string) => ({
      path,
      content: output,
      offset: 0,
      nextOffset: output.length,
      size: output.length,
      complete: true,
      mtimeMs: 2,
    }))

    await refreshSubagentChildTranscript(child, 'C:\\repo', undefined, read)

    expect(read).toHaveBeenCalledWith('C:\\runs\\async-1.output', { workspacePath: 'C:\\repo', offset: 0 })
    expect(subagentStore.getTranscript('async-1:0')?.transcript.records).toHaveLength(3)
  })
})
