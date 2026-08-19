import type { PiTimelineItem, PiToolExecution } from '../../pi/domain'
import type { SubagentTranscriptSnapshot } from '../../pi/subagents/store'
import { buildSubagentTimeline } from '../../pi/subagents/timeline'
import type { SubagentTranscript } from '../../pi/subagents/transcript'
import type { SubagentChild } from '../../pi/subagents/types'

export type PiChatDisplayView = {
  mode: 'parent' | 'subagent'
  sessionId: string | null
  composerSessionId: string | null
  mountKey: string | null
  items: PiTimelineItem[]
  isStreaming: boolean
  hasMoreHistory: boolean
  readOnly: boolean
}

type ResolveSubagentChatViewOptions = {
  parentSessionId: string | null
  parentMountKey: string | null
  parentItems: PiTimelineItem[]
  parentIsStreaming: boolean
  parentHasMoreHistory: boolean
  child?: SubagentChild
  snapshot?: SubagentTranscriptSnapshot
}

export function findSubagentExecution(items: PiTimelineItem[], toolCallId: string): PiToolExecution | undefined {
  for (const item of items) {
    if (item.kind !== 'assistant_message') continue
    const call = item.blocks.find(block => block.type === 'toolCall' && block.id === toolCallId)
    if (!call || call.type !== 'toolCall') continue
    return { call, result: item.toolResults[toolCallId] }
  }
  return undefined
}

export function resolveSubagentChatView({
  parentSessionId,
  parentMountKey,
  parentItems,
  parentIsStreaming,
  parentHasMoreHistory,
  child,
  snapshot,
}: ResolveSubagentChatViewOptions): PiChatDisplayView {
  if (!child) {
    return {
      mode: 'parent',
      sessionId: parentSessionId,
      composerSessionId: parentSessionId,
      mountKey: parentMountKey,
      items: parentItems,
      isStreaming: parentIsStreaming,
      hasMoreHistory: parentHasMoreHistory,
      readOnly: false,
    }
  }

  const virtualSessionId = `virtual-subagent:${child.id}`
  return {
    mode: 'subagent',
    sessionId: virtualSessionId,
    composerSessionId: parentSessionId,
    mountKey: virtualSessionId,
    items: buildSubagentTimeline(displayTranscript(child, snapshot?.transcript), child.id),
    isStreaming: child.status === 'pending' || child.status === 'running',
    hasMoreHistory: false,
    readOnly: true,
  }
}

function displayTranscript(child: SubagentChild, transcript: SubagentTranscript | undefined): SubagentTranscript {
  const incomplete = Boolean(
    transcript && (transcript.warnings.length > 0 || transcript.records.some(record => record.kind === 'truncated')),
  )
  const records = transcript?.records.length ? [...transcript.records] : []

  if (child.output && (records.length === 0 || incomplete)) {
    records.push({ kind: 'message', message: { role: 'assistant', content: child.output } })
  }
  if (child.error) {
    records.push({ kind: 'message', message: { role: 'assistant', content: child.error, isError: true } })
  }

  return {
    source: transcript?.source ?? 'artifact',
    warnings: transcript?.warnings ?? [],
    records,
  }
}
