import type {
  AssistantMessage,
  TextContent,
  ThinkingContent,
  ToolCall,
  ToolResultMessage,
  UserMessage,
} from '../../../pi/domain/index.js'
import type { PiBranchPage } from '../../../pi/domain/index.js'
import type { Message, Part, ToolPart, ToolState } from '../../../types/message'

const EMPTY_USAGE = { input: 0, output: 0, reasoning: 0, cache: { read: 0, write: 0 } }

export function adaptPiChildMessages(sessionId: string, branch: PiBranchPage | null): Message[] {
  if (!branch) return []
  const results = new Map<string, ToolResultMessage>()
  const items = selectLatestProjectionSnapshots(branch.items)
  for (const entry of items) {
    if (entry.type === 'message' && entry.message.role === 'toolResult') results.set(entry.message.toolCallId, entry.message)
  }

  const messages: Message[] = []
  for (const entry of items) {
    if (entry.type === 'message') {
      if (entry.message.role === 'user') messages.push(adaptUserMessage(sessionId, entry.id, entry.message))
      else if (entry.message.role === 'assistant') messages.push(adaptAssistantMessage(sessionId, entry.id, entry.message, results, false))
      else if (entry.message.role === 'custom') messages.push(...adaptCustomMessage(sessionId, entry.id, entry.message))
    } else if (entry.type === 'custom') {
      messages.push(...adaptProjectionEntry(sessionId, entry.id, entry.customType, entry.data))
    }
  }

  const live = branch.checkpoint?.liveMessage
  if (live?.message.role === 'assistant' && live.message.content.length > 0) {
    const index = messages.findIndex(message => message.info.id === live.id)
    const adapted = adaptAssistantMessage(sessionId, live.id, live.message, results, true)
    if (index >= 0) messages[index] = adapted
    else messages.push(adapted)
  }
  return messages
}

export function adaptPiChildTranscript(sessionId: string, transcript: unknown[] | undefined): Message[] {
  if (!transcript || transcript.length === 0) return []
  return adaptProjectionValue(sessionId, 'transcript', { transcript })
}

function adaptCustomMessage(sessionId: string, id: string, message: unknown): Message[] {
  const value = record(message)
  if (!value || value.customType === 'pi-subagent-completion') return []
  return adaptProjectionValue(sessionId, id, value.details ?? value.content)
}

function adaptProjectionEntry(sessionId: string, id: string, customType: string, data: unknown): Message[] {
  if (customType === 'pi-subagent-completion') return []
  return adaptProjectionValue(sessionId, id, data)
}

function adaptProjectionValue(sessionId: string, entryId: string, value: unknown): Message[] {
  const data = record(value)
  if (!data) return []

  const rawMessages = projectionMessages(data)
  const results = new Map<string, ToolResultMessage>()
  for (const raw of rawMessages) {
    const item = record(raw)
    if (item?.role === 'toolResult' && typeof item.toolCallId === 'string') results.set(item.toolCallId, item as unknown as ToolResultMessage)
  }

  const messages = rawMessages.flatMap((raw, index) => {
    const item = record(raw)
    if (!item || (item.role !== 'user' && item.role !== 'assistant')) return []
    const id = typeof item.id === 'string' ? item.id : `${entryId}:message:${index}`
    if (item.role === 'user') return [adaptUserMessage(sessionId, id, item as unknown as UserMessage)]
    return [adaptAssistantMessage(sessionId, id, item as unknown as AssistantMessage, results, data.status === 'running')]
  })
  if (messages.length > 0) return messages

  const result = typeof data.result === 'string' ? data.result : typeof data.error === 'string' ? data.error : undefined
  if (!result) return []
  return [{
    info: {
      id: `${entryId}:result`, sessionID: sessionId, role: 'assistant', time: { created: Date.now(), completed: Date.now() },
      parentID: '', modelID: '', providerID: '', mode: '', agent: 'assistant', path: { cwd: '', root: '' }, cost: 0, tokens: EMPTY_USAGE,
      ...(typeof data.error === 'string' ? { error: { name: 'UnknownError' as const, data: { message: data.error } } } : {}),
    },
    parts: [textPart(sessionId, `${entryId}:result`, `${entryId}:result:text`, { type: 'text', text: result })],
  }]
}

function adaptUserMessage(sessionId: string, id: string, message: UserMessage): Message {
  const content = Array.isArray(message.content) ? message.content : [{ type: 'text' as const, text: message.content }]
  return {
    info: {
      id,
      sessionID: sessionId,
      role: 'user',
      time: { created: message.timestamp },
      agent: 'user',
      model: { providerID: '', modelID: '' },
    },
    parts: content.flatMap((block, index) => block.type === 'text' ? [textPart(sessionId, id, `${id}:text:${index}`, block)] : []),
  }
}

function adaptAssistantMessage(
  sessionId: string,
  id: string,
  message: AssistantMessage,
  results: ReadonlyMap<string, ToolResultMessage>,
  isStreaming: boolean,
): Message {
  const parts: Part[] = message.content.flatMap((block, index) => {
    const partId = `${id}:${block.type}:${'id' in block ? block.id : index}`
    if (block.type === 'text') return [textPart(sessionId, id, partId, block)]
    if (block.type === 'thinking') return [reasoningPart(sessionId, id, partId, block)]
    if (block.type === 'toolCall') return [toolPart(sessionId, id, partId, block, results.get(block.id), isStreaming)]
    return []
  })
  return {
    info: {
      id,
      sessionID: sessionId,
      role: 'assistant',
      time: { created: message.timestamp, ...(!isStreaming ? { completed: message.timestamp } : {}) },
      parentID: '',
      modelID: message.model,
      providerID: message.provider,
      mode: '',
      agent: 'assistant',
      path: { cwd: '', root: '' },
      cost: 0,
      tokens: EMPTY_USAGE,
      finish: message.stopReason,
      ...(message.errorMessage ? { error: { name: 'UnknownError' as const, data: { message: message.errorMessage } } } : {}),
    },
    parts,
    isStreaming,
  }
}

function textPart(sessionId: string, messageId: string, id: string, block: TextContent): Part {
  return { id, sessionID: sessionId, messageID: messageId, type: 'text', text: block.text }
}

function reasoningPart(sessionId: string, messageId: string, id: string, block: ThinkingContent): Part {
  return { id, sessionID: sessionId, messageID: messageId, type: 'reasoning', text: block.thinking, time: { start: 0 } }
}

function toolPart(
  sessionId: string,
  messageId: string,
  id: string,
  call: ToolCall,
  result: ToolResultMessage | undefined,
  isStreaming: boolean,
): ToolPart {
  return { id, sessionID: sessionId, messageID: messageId, type: 'tool', callID: call.id, tool: call.name, state: toolState(call, result, isStreaming) }
}

function toolState(call: ToolCall, result: ToolResultMessage | undefined, isStreaming: boolean): ToolState {
  if (!result) return { status: isStreaming ? 'running' : 'pending', input: call.arguments, title: call.name, ...(isStreaming ? { time: { start: 0 } } : {}) }
  const output = result.content.filter((block): block is TextContent => block.type === 'text').map(block => block.text).join('\n')
  if (result.isError) {
    return { status: 'error', input: call.arguments, error: output || `${call.name} failed`, metadata: object(result.details), time: { start: 0, end: result.timestamp } }
  }
  return { status: 'completed', input: call.arguments, output, title: call.name, metadata: object(result.details), time: { start: 0, end: result.timestamp } }
}

function object(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {}
}

function record(value: unknown): Record<string, unknown> | undefined {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : undefined
}

function array(value: unknown): unknown[] {
  return Array.isArray(value) ? value : []
}

function projectionMessages(data: Record<string, unknown>): unknown[] {
  for (const key of ['messages', 'childMessages', 'transcript']) {
    const messages = array(data[key])
    if (messages.length > 0) return messages
  }
  return array(data.activity).flatMap(item => {
    const raw = record(item)?.raw
    return raw === undefined ? [] : [raw]
  })
}

function selectLatestProjectionSnapshots(items: PiBranchPage['items']): PiBranchPage['items'] {
  const latest = new Map<string, PiBranchPage['items'][number]>()
  const projectionData = (entry: PiBranchPage['items'][number]): Record<string, unknown> | undefined => {
    if (entry.type === 'custom' && entry.customType === 'piui-subagent-projection') return record(entry.data)
    if (entry.type === 'message' && entry.message.role === 'custom') {
      const value = record(entry.message)
      return value?.customType === 'piui-subagent-projection' ? record(value.data ?? value.details ?? value.content) : undefined
    }
    return undefined
  }
  const keyFor = (entry: PiBranchPage['items'][number]): string | undefined => {
    const data = projectionData(entry)
    if (!data) return undefined
    return typeof data.parentSessionId === 'string' && typeof data.sourceToolCallId === 'string' && typeof data.sourceItemKey === 'string'
      ? data.parentSessionId + ':' + data.sourceToolCallId + ':' + data.sourceItemKey
      : undefined
  }
  const orderFor = (entry: PiBranchPage['items'][number]): string => {
    const data = projectionData(entry)
    const version = data?.projectionVersion ?? data?.version ?? data?.sequence ?? data?.revision
    return typeof version === 'number' ? '0:' + String(version).padStart(20, '0') : '1:' + entry.timestamp + ':' + entry.id
  }
  for (const entry of items) {
    const key = keyFor(entry)
    if (!key) continue
    const previous = latest.get(key)
    if (!previous || orderFor(entry) >= orderFor(previous)) latest.set(key, entry)
  }
  return items.filter(entry => {
    const key = keyFor(entry)
    return !key || latest.get(key) === entry
  })
}
