import type {
  AssistantMessage,
  ImageContent,
  PiAssistantMessageItem,
  PiTimelineItem,
  PiUserMessageItem,
  TextContent,
  ThinkingContent,
  ToolCall,
  ToolResultMessage,
  Usage,
  UserMessage,
} from '../domain/index.js'
import type { SessionMessageEntry } from '@earendil-works/pi-coding-agent'
import type { SubagentMessage, SubagentTranscript } from './transcript'

export function buildSubagentTimeline(transcript: SubagentTranscript, childId: string): PiTimelineItem[] {
  const items: PiTimelineItem[] = []
  const assistantByCallId = new Map<string, PiAssistantMessageItem>()
  const syntheticByCallId = new Map<string, PiAssistantMessageItem>()

  const addAssistant = (message: SubagentMessage, timestamp: number, entryId: string) => {
    const blocks = assistantBlocks(message.content)
    if (blocks.length === 0) return undefined
    const assistant = assistantMessage(message, blocks, timestamp)
    const item: PiAssistantMessageItem = {
      kind: 'assistant_message',
      entryId,
      timestamp,
      rawEntry: messageEntry(entryId, timestamp, assistant),
      message: assistant,
      blocks,
      toolResults: {},
    }
    items.push(item)
    for (const block of blocks) {
      if (block.type === 'toolCall') assistantByCallId.set(block.id, item)
    }
    return item
  }

  const ensureToolOwner = (
    toolCallId: string,
    toolName: string | undefined,
    args: unknown,
    timestamp: number,
  ): PiAssistantMessageItem => {
    const existing = assistantByCallId.get(toolCallId) ?? syntheticByCallId.get(toolCallId)
    if (existing) return existing

    const toolCall: ToolCall = {
      type: 'toolCall',
      id: toolCallId,
      name: toolName || 'tool',
      arguments: objectValue(args),
    }
    const entryId = `${childId}:tool:${toolCallId}`
    const assistant = assistantMessage({}, [toolCall], timestamp)
    const item: PiAssistantMessageItem = {
      kind: 'assistant_message',
      entryId,
      timestamp,
      rawEntry: messageEntry(entryId, timestamp, assistant),
      message: assistant,
      blocks: [toolCall],
      toolResults: {},
    }
    items.push(item)
    assistantByCallId.set(toolCallId, item)
    syntheticByCallId.set(toolCallId, item)
    return item
  }

  transcript.records.forEach((record, index) => {
    const timestamp = record.timestamp ?? index
    const sourceEntryId = record.kind === 'message' ? record.entryId : undefined
    const entryId = `${childId}:${record.kind}:${sourceEntryId ?? index}`

    if (record.kind === 'message') {
      const role = typeof record.message.role === 'string' ? record.message.role.toLowerCase() : 'assistant'
      if (role === 'user') {
        const message = userMessage(record.message, timestamp)
        const item: PiUserMessageItem = {
          kind: 'user_message',
          entryId,
          timestamp,
          rawEntry: messageEntry(entryId, timestamp, message),
          message,
          blocks: Array.isArray(message.content) ? message.content : [{ type: 'text', text: message.content }],
        }
        items.push(item)
        return
      }

      if (role === 'toolresult') {
        const toolCallId = stringValue(record.message.toolCallId) ?? `${childId}:tool-result:${index}`
        const owner = ensureToolOwner(
          toolCallId,
          stringValue(record.message.toolName),
          undefined,
          timestamp,
        )
        owner.toolResults[toolCallId] = toolResultMessage(record.message, toolCallId, timestamp)
        return
      }

      addAssistant(record.message, timestamp, entryId)
      return
    }

    if (record.kind === 'tool_start') {
      const toolCallId = record.toolCallId ?? `${childId}:tool-start:${index}`
      ensureToolOwner(toolCallId, record.toolName, parseArgs(record.argsPayload), timestamp)
      return
    }

    if (record.kind === 'tool_end') {
      const toolCallId = record.toolCallId ?? `${childId}:tool-end:${index}`
      const owner = ensureToolOwner(toolCallId, record.toolName, undefined, timestamp)
      owner.toolResults[toolCallId] = {
        role: 'toolResult',
        toolCallId,
        toolName: record.toolName || owner.blocks.find(block => block.type === 'toolCall')?.name || 'tool',
        content: textResultContent(record.result),
        isError: record.isError === true,
        timestamp,
      }
      return
    }

    const text = record.kind === 'stdout' || record.kind === 'stderr' ? record.text : record.message
    addAssistant({ role: 'assistant', content: [{ type: 'text', text }] }, timestamp, entryId)
  })

  transcript.warnings.forEach((warning, index) => {
    addAssistant(
      { role: 'assistant', content: [{ type: 'text', text: warning }] },
      items.length + index,
      `${childId}:warning:${index}`,
    )
  })

  return items
}

function userMessage(message: SubagentMessage, timestamp: number): UserMessage {
  const blocks = userBlocks(message.content)
  const content = blocks.length === 1 && blocks[0].type === 'text' ? blocks[0].text : blocks
  return { role: 'user', content, timestamp: finiteNumber(message.timestamp) ?? timestamp }
}

function assistantMessage(
  message: SubagentMessage,
  blocks: (TextContent | ThinkingContent | ToolCall)[],
  timestamp: number,
): AssistantMessage {
  const provider = stringValue(message.provider) ?? 'openai'
  return {
    role: 'assistant',
    content: blocks,
    api: (stringValue(message.api) ?? 'openai-completions') as AssistantMessage['api'],
    provider: provider as AssistantMessage['provider'],
    model: stringValue(message.model) ?? stringValue(message.responseModel) ?? 'subagent',
    responseModel: stringValue(message.responseModel),
    responseId: stringValue(message.responseId),
    usage: usageValue(message.usage),
    stopReason: (stringValue(message.stopReason) ?? (blocks.some(block => block.type === 'toolCall') ? 'toolUse' : 'stop')) as AssistantMessage['stopReason'],
    errorMessage: stringValue(message.errorMessage),
    rawStopReason: stringValue(message.rawStopReason),
    timestamp: finiteNumber(message.timestamp) ?? timestamp,
  }
}

function toolResultMessage(message: SubagentMessage, toolCallId: string, timestamp: number): ToolResultMessage {
  return {
    role: 'toolResult',
    toolCallId,
    toolName: stringValue(message.toolName) ?? 'tool',
    content: resultBlocks(message.content),
    details: message.details,
    isError: message.isError === true,
    timestamp: finiteNumber(message.timestamp) ?? timestamp,
  }
}

function messageEntry(
  id: string,
  timestamp: number,
  message: UserMessage | AssistantMessage | ToolResultMessage,
): SessionMessageEntry {
  return {
    type: 'message',
    id,
    parentId: null,
    timestamp: new Date(timestamp || 0).toISOString(),
    message,
  }
}

function assistantBlocks(value: unknown): (TextContent | ThinkingContent | ToolCall)[] {
  const values = Array.isArray(value) ? value : [value]
  const blocks: (TextContent | ThinkingContent | ToolCall)[] = []
  for (const block of values) {
    if (typeof block === 'string') {
      blocks.push({ type: 'text', text: block })
      continue
    }
    const item = recordValue(block)
    if (item.type === 'text' && typeof item.text === 'string') {
      blocks.push({ type: 'text', text: item.text })
      continue
    }
    if (item.type === 'thinking' && typeof item.thinking === 'string') {
      blocks.push({
        type: 'thinking',
        thinking: item.thinking,
        ...(typeof item.thinkingSignature === 'string' ? { thinkingSignature: item.thinkingSignature } : {}),
      })
      continue
    }
    if (item.type === 'toolCall') {
      blocks.push({
        type: 'toolCall',
        id: stringValue(item.id) ?? 'tool',
        name: stringValue(item.name) ?? 'tool',
        arguments: objectValue(item.arguments),
      })
    }
  }
  return blocks
}

function userBlocks(value: unknown): (TextContent | ImageContent)[] {
  const values = Array.isArray(value) ? value : [value]
  const blocks: (TextContent | ImageContent)[] = []
  for (const block of values) {
    if (typeof block === 'string') {
      blocks.push({ type: 'text', text: block })
      continue
    }
    const item = recordValue(block)
    if (item.type === 'text' && typeof item.text === 'string') {
      blocks.push({ type: 'text', text: item.text })
      continue
    }
    if (item.type === 'image' && typeof item.data === 'string' && typeof item.mimeType === 'string') {
      blocks.push({ type: 'image', data: item.data, mimeType: item.mimeType })
    }
  }
  return blocks
}

function resultBlocks(value: unknown): (TextContent | ImageContent)[] {
  const blocks = userBlocks(value)
  return blocks.length > 0 ? blocks : textResultContent(value)
}

function textResultContent(value: unknown): TextContent[] {
  if (value === undefined) return []
  return [{ type: 'text', text: displayUnknown(value) }]
}

function parseArgs(value: string | undefined): unknown {
  if (!value) return {}
  try {
    return JSON.parse(value)
  } catch {
    return { input: value }
  }
}

function usageValue(value: unknown): Usage {
  const usage = recordValue(value)
  const cost = recordValue(usage.cost)
  return {
    input: finiteNumber(usage.input) ?? 0,
    output: finiteNumber(usage.output) ?? 0,
    cacheRead: finiteNumber(usage.cacheRead) ?? 0,
    cacheWrite: finiteNumber(usage.cacheWrite) ?? 0,
    reasoning: finiteNumber(usage.reasoning),
    totalTokens: finiteNumber(usage.totalTokens) ?? 0,
    cost: {
      input: finiteNumber(cost.input) ?? 0,
      output: finiteNumber(cost.output) ?? 0,
      cacheRead: finiteNumber(cost.cacheRead) ?? 0,
      cacheWrite: finiteNumber(cost.cacheWrite) ?? 0,
      total: finiteNumber(cost.total) ?? 0,
    },
  }
}

function recordValue(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {}
}

function objectValue(value: unknown): Record<string, unknown> {
  return recordValue(value)
}

function stringValue(value: unknown): string | undefined {
  return typeof value === 'string' && value.length > 0 ? value : undefined
}

function finiteNumber(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isFinite(value) ? value : undefined
}

function displayUnknown(value: unknown): string {
  if (typeof value === 'string') return value
  try {
    return JSON.stringify(value, null, 2) ?? String(value)
  } catch {
    return String(value)
  }
}
