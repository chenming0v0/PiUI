import type { PiTimelineItem, PiToolExecution } from '../../pi/domain'
import type { SubagentTranscriptSnapshot } from '../../pi/subagents/store'
import { buildSubagentTimeline } from '../../pi/subagents/timeline'
import type { SubagentTranscript } from '../../pi/subagents/transcript'
import type { SubagentChild } from '../../pi/subagents/types'
import { isSubagentToolName } from '../../pi/subagents/normalize'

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
  childId?: string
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

export function findSubagentExecutions(items: PiTimelineItem[]): PiToolExecution[] {
  const executions: PiToolExecution[] = []
  for (const item of items) {
    if (item.kind !== 'assistant_message') continue
    for (const block of item.blocks) {
      if (block.type !== 'toolCall' || !isSubagentToolName(block.name)) continue
      executions.push({ call: block, result: item.toolResults[block.id] })
    }
  }
  return executions
}

export function resolveSubagentChatView({
  parentSessionId,
  parentMountKey,
  parentItems,
  parentIsStreaming,
  parentHasMoreHistory,
  childId,
  child,
  snapshot,
}: ResolveSubagentChatViewOptions): PiChatDisplayView {
  const virtualChildId = child?.id ?? childId
  if (!virtualChildId) {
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

  const virtualSessionId = `virtual-subagent:${virtualChildId}`
  return {
    mode: 'subagent',
    sessionId: virtualSessionId,
    composerSessionId: parentSessionId,
    mountKey: child ? virtualSessionId : null,
    items: child ? buildSubagentTimeline(displayTranscript(child, snapshot?.transcript), virtualChildId) : [],
    isStreaming: child ? child.status === 'pending' || child.status === 'running' : true,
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
