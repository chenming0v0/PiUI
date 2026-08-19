export type SubagentMessage = {
  role?: string
  content?: unknown
  [key: string]: unknown
}

export type SubagentTranscriptRecord =
  | { kind: 'message'; timestamp?: number; entryId?: string; message: SubagentMessage }
  | { kind: 'tool_start'; timestamp?: number; toolCallId?: string; toolName?: string; argsPayload?: string }
  | { kind: 'tool_end'; timestamp?: number; toolCallId?: string; toolName?: string; result?: unknown; isError?: boolean }
  | { kind: 'stdout'; timestamp?: number; text: string }
  | { kind: 'stderr'; timestamp?: number; text: string }
  | { kind: 'truncated'; timestamp?: number; message: string }

export type SubagentTranscript = {
  source: 'artifact' | 'session'
  records: SubagentTranscriptRecord[]
  warnings: string[]
}

const MAX_WARNINGS = 20
const ARTIFACT_RECORD_TYPES = new Set(['message', 'tool_start', 'tool_end', 'stdout', 'stderr', 'truncated'])

export function parseSubagentTranscript(content: string): SubagentTranscript {
  const records: SubagentTranscriptRecord[] = []
  const warnings: string[] = []
  let source: SubagentTranscript['source'] = 'artifact'
  let sawArtifactRecord = false
  let sawSessionRecord = false

  const warn = (message: string) => {
    if (warnings.length < MAX_WARNINGS) warnings.push(message)
  }

  for (const [index, rawLine] of content.split(/\r?\n/).entries()) {
    const line = rawLine.trim()
    if (!line) continue

    let value: unknown
    try {
      value = JSON.parse(line)
    } catch {
      warn(`Malformed JSONL record at line ${index + 1}`)
      continue
    }

    const entry = asRecord(value)
    if (!entry) {
      warn(`Malformed transcript record at line ${index + 1}`)
      continue
    }

    if (typeof entry.recordType === 'string' || typeof entry.version === 'number' && entry.type !== 'session') {
      sawArtifactRecord = true
      if (entry.version !== 1) {
        warn(`Unsupported transcript version ${String(entry.version)} at line ${index + 1}`)
        continue
      }

      const parsed = parseArtifactRecord(entry)
      if (parsed) records.push(parsed)
      else warn(`Malformed or unknown artifact record at line ${index + 1}`)
      continue
    }

    if (isPiSubagentsOutputEntry(entry)) {
      sawArtifactRecord = true
      const message = asRecord(entry.message)
      if (!message) {
        warn(`Malformed pi-subagents output message at line ${index + 1}`)
        continue
      }
      records.push({
        kind: 'message',
        timestamp: timestampValue(entry.timestamp) ?? timestampValue(message.timestamp),
        message: message as SubagentMessage,
      })
      continue
    }

    if (entry.type === 'session') {
      sawSessionRecord = true
      continue
    }

    if (entry.type === 'message') {
      sawSessionRecord = true
      const message = asRecord(entry.message)
      if (!message) {
        warn(`Malformed session message at line ${index + 1}`)
        continue
      }
      records.push({
        kind: 'message',
        entryId: stringValue(entry.id),
        timestamp: timestampValue(entry.timestamp) ?? timestampValue(message.timestamp),
        message: message as SubagentMessage,
      })
    }
  }

  if (!sawArtifactRecord && sawSessionRecord) source = 'session'
  if (warnings.length === MAX_WARNINGS) warnings.push('Additional transcript warnings omitted')

  return { source, records, warnings }
}

/** Parse the inline `details.results[].messages` format returned by pi-subagents. */
export function parseSubagentMessages(messages: unknown): SubagentTranscript {
  if (!Array.isArray(messages)) return { source: 'session', records: [], warnings: [] }

  const content = messages
    .map((rawMessage, index) => {
      const value = asRecord(rawMessage)
      if (!value) return ''
      if (value.type === 'message' && asRecord(value.message)) {
        return JSON.stringify({
          ...value,
          id: value.id ?? `inline-${index}`,
          message: normalizeInlineMessage(asRecord(value.message)!),
        })
      }
      return JSON.stringify({
        type: 'message',
        id: `inline-${index}`,
        timestamp: value.timestamp,
        message: normalizeInlineMessage(value),
      })
    })
    .filter(Boolean)
    .join('\n')

  return parseSubagentTranscript(content)
}

/**
 * The OpenAI-compatible gateway exposes assistant reasoning and tool calls as
 * `reasoning_content` / `tool_calls`. Pi's internal message model uses
 * `content` blocks instead, so normalize both shapes before timeline parsing.
 */
function normalizeInlineMessage(message: Record<string, unknown>): Record<string, unknown> {
  const role = typeof message.role === 'string' ? message.role.toLowerCase() : undefined
  if (role === 'tool') {
    return {
      ...message,
      role: 'toolResult',
      toolCallId: message.toolCallId ?? message.tool_call_id,
      toolName: message.toolName ?? message.name,
    }
  }

  if (role !== 'assistant') return message

  const blocks = normalizeContentBlocks(message.content)
  const reasoning = firstString(message.reasoning_content, message.reasoning, message.reasoning_text)
  if (reasoning && !blocks.some(block => block.type === 'thinking' && block.thinking === reasoning)) {
    blocks.unshift({
      type: 'thinking',
      thinking: reasoning,
      ...(firstString(message.thinkingSignature, message.reasoning_signature)
        ? { thinkingSignature: firstString(message.thinkingSignature, message.reasoning_signature) }
        : {}),
    })
  }

  const calls = Array.isArray(message.tool_calls) ? message.tool_calls : []
  for (const rawCall of calls) {
    const call = asRecord(rawCall)
    const fn = asRecord(call?.function)
    const id = firstString(call?.id, call?.toolCallId)
    const name = firstString(fn?.name, call?.name)
    if (!id || !name) continue
    if (blocks.some(block => block.type === 'toolCall' && block.id === id)) continue
    blocks.push({
      type: 'toolCall',
      id,
      name,
      arguments: parseInlineArguments(fn?.arguments ?? call?.arguments),
    })
  }

  return blocks.length > 0 ? { ...message, content: blocks } : message
}

type InlineContentBlock =
  | { type: 'text'; text: string }
  | { type: 'thinking'; thinking: string; thinkingSignature?: string }
  | { type: 'toolCall'; id: string; name: string; arguments: Record<string, unknown> }

function normalizeContentBlocks(value: unknown): InlineContentBlock[] {
  const values = Array.isArray(value) ? value : value === undefined || value === null ? [] : [value]
  return values.flatMap(raw => {
    const result: InlineContentBlock[] = []
    if (typeof raw === 'string') {
      result.push({ type: 'text', text: raw })
      return result
    }
    const block = asRecord(raw)
    if (!block) return result
    if (block.type === 'text' && typeof block.text === 'string') {
      result.push({ type: 'text', text: block.text })
      return result
    }
    if (block.type === 'thinking' && typeof block.thinking === 'string') {
      result.push({
        type: 'thinking',
        thinking: block.thinking,
        ...(typeof block.thinkingSignature === 'string' ? { thinkingSignature: block.thinkingSignature } : {}),
      })
      return result
    }
    if (block.type === 'toolCall') {
      const id = firstString(block.id)
      const name = firstString(block.name)
      if (id && name) {
        result.push({ type: 'toolCall', id, name, arguments: parseInlineArguments(block.arguments) })
      }
    }
    return result
  })
}

function parseInlineArguments(value: unknown): Record<string, unknown> {
  if (value && typeof value === 'object' && !Array.isArray(value)) return value as Record<string, unknown>
  if (typeof value !== 'string' || !value.trim()) return {}
  try {
    const parsed = JSON.parse(value) as unknown
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed)
      ? parsed as Record<string, unknown>
      : { input: parsed }
  } catch {
    return { input: value }
  }
}

function firstString(...values: unknown[]): string | undefined {
  return values.find((value): value is string => typeof value === 'string' && value.trim().length > 0)?.trim()
}

export function resolveSubagentArtifactPath(runDirectory: string, artifactPath: string): string {
  if (isAbsolutePath(artifactPath) || !runDirectory) return artifactPath

  const separator = isWindowsPath(runDirectory) ? '\\' : '/'
  const base = runDirectory.replace(/[\\/]+$/, '')
  const relative = artifactPath.replace(/^[\\/]+/, '').replace(/[\\/]/g, separator)
  return `${base}${separator}${relative}`
}

function parseArtifactRecord(entry: Record<string, unknown>): SubagentTranscriptRecord | null {
  const kind = stringValue(entry.recordType)
  if (!kind || !ARTIFACT_RECORD_TYPES.has(kind)) return null
  const timestamp = timestampValue(entry.ts)

  if (kind === 'message') {
    const message = asRecord(entry.message)
    if (!message) return null
    return {
      kind,
      timestamp,
      message: sanitizeArtifactMessage(message),
    }
  }

  if (kind === 'tool_start') {
    return {
      kind,
      timestamp,
      toolCallId: stringValue(entry.toolCallId),
      toolName: stringValue(entry.toolName),
      argsPayload: stringValue(entry.argsPayload),
    }
  }

  if (kind === 'tool_end') {
    return {
      kind,
      timestamp,
      toolCallId: stringValue(entry.toolCallId),
      toolName: stringValue(entry.toolName),
      result: entry.result ?? entry.resultPayload ?? entry.output,
      isError: entry.isError === true || entry.error === true,
    }
  }

  if (kind === 'stdout' || kind === 'stderr') {
    return { kind, timestamp, text: stringValue(entry.text) ?? '' }
  }

  return { kind: 'truncated', timestamp, message: stringValue(entry.message) ?? 'Transcript truncated' }
}

function sanitizeArtifactMessage(message: Record<string, unknown>): SubagentMessage {
  if (!Array.isArray(message.content)) return message as SubagentMessage
  return {
    ...message,
    content: message.content.filter(block => asRecord(block)?.type !== 'toolCall'),
  }
}

function isAbsolutePath(value: string): boolean {
  return value.startsWith('/') || /^[a-zA-Z]:[\\/]/.test(value) || /^\\\\/.test(value)
}

function isPiSubagentsOutputEntry(entry: Record<string, unknown>): boolean {
  return entry.isSidechain === true
    && typeof entry.agentId === 'string'
    && (entry.type === 'user' || entry.type === 'assistant' || entry.type === 'toolResult')
}

function isWindowsPath(value: string): boolean {
  return /^[a-zA-Z]:/.test(value) || value.includes('\\')
}

function asRecord(value: unknown): Record<string, unknown> | null {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : null
}

function stringValue(value: unknown): string | undefined {
  return typeof value === 'string' ? value : undefined
}

function timestampValue(value: unknown): number | undefined {
  if (typeof value === 'number' && Number.isFinite(value)) return value
  if (typeof value === 'string') {
    const parsed = Date.parse(value)
    if (Number.isFinite(parsed)) return parsed
  }
  return undefined
}
