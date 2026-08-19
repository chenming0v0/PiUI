import { memo, useMemo, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { formatToolName } from '../../utils/formatUtils'
import type { SubagentTranscript } from '../../pi/subagents/transcript'

export type TranscriptToolStatus = 'running' | 'completed' | 'error'

export interface TranscriptToolBadge {
  id: string
  title: string
  status: TranscriptToolStatus
  args?: string
  result?: string
}

export interface TranscriptDisplayMessage {
  id: string
  role: 'user' | 'assistant'
  text: string
  tools: TranscriptToolBadge[]
  details?: string[]
  trailingDetails?: string[]
}

export function buildSubagentDisplayMessages(transcript: SubagentTranscript): TranscriptDisplayMessage[] {
  const messages: TranscriptDisplayMessage[] = []
  const toolIndexes = new Map<string, { messageIndex: number; toolIndex: number }>()

  const pushMessage = (
    role: TranscriptDisplayMessage['role'],
    text: string,
    tools: TranscriptToolBadge[] = [],
    details: string[] = [],
  ) => {
    if (!text.trim() && tools.length === 0 && details.length === 0) return
    messages.push({ id: `message-${messages.length}`, role, text: text.trim(), tools, details })
  }

  const appendTool = (tool: TranscriptToolBadge) => {
    const last = messages[messages.length - 1]
    if (last?.role === 'assistant' && !last.text.trim()) {
      last.tools.push(tool)
      return { messageIndex: messages.length - 1, toolIndex: last.tools.length - 1 }
    }
    pushMessage('assistant', '', [tool])
    return { messageIndex: messages.length - 1, toolIndex: 0 }
  }

  const appendDetail = (text: string) => {
    const last = messages[messages.length - 1]
    if (last?.role === 'assistant') {
      last.trailingDetails = [...(last.trailingDetails ?? []), text]
    } else {
      messages.push({
        id: `message-${messages.length}`,
        role: 'assistant',
        text: '',
        tools: [],
        trailingDetails: [text],
      })
    }
  }

  transcript.records.forEach((record, recordIndex) => {
    if (record.kind === 'message') {
      const role = typeof record.message.role === 'string' ? record.message.role.toLowerCase() : 'assistant'
      const blocks = Array.isArray(record.message.content) ? record.message.content : [record.message.content]
      const textParts: string[] = []
      const details: string[] = []
      const tools: TranscriptToolBadge[] = []

      blocks.forEach((block, blockIndex) => {
        const value = asRecord(block)
        if (!value) {
          if (typeof block === 'string') textParts.push(block)
          return
        }
        if (value.type === 'text' && typeof value.text === 'string') textParts.push(value.text)
        else if (value.type === 'thinking' && typeof value.thinking === 'string') details.push(value.thinking)
        else if (value.type === 'toolCall') {
          const name = typeof value.name === 'string' ? value.name : 'tool'
          const id = typeof value.id === 'string' ? value.id : `${recordIndex}:${blockIndex}`
          tools.push({
            id,
            title: formatToolName(name),
            status: 'running',
            args: value.arguments === undefined ? undefined : displayUnknown(value.arguments),
          })
        } else if (value.type) {
          details.push(displayUnknown(value))
        }
      })

      const toolName = typeof record.message.toolName === 'string' ? record.message.toolName : undefined
      const toolCallId = typeof record.message.toolCallId === 'string' ? record.message.toolCallId : undefined
      if (role === 'toolresult') {
        const result = textParts.join('\n').trim() || undefined
        const existing = toolCallId ? toolIndexes.get(toolCallId) : undefined
        if (existing) {
          const tool = messages[existing.messageIndex]?.tools[existing.toolIndex]
          if (tool) {
            tool.status = record.message.isError === true ? 'error' : 'completed'
            tool.result = result
          }
        } else {
          const entry = appendTool({
            id: toolCallId ?? `${recordIndex}:tool`,
            title: formatToolName(toolName || 'tool'),
            status: record.message.isError === true ? 'error' : 'completed',
            result,
          })
          if (toolCallId) toolIndexes.set(toolCallId, entry)
        }
        details.forEach(appendDetail)
        return
      }
      if (toolName) {
        tools.push({
          id: toolCallId ?? `${recordIndex}:tool`,
          title: formatToolName(toolName),
          status: record.message.isError === true ? 'error' : 'completed',
        })
      }

      if (role === 'user') pushMessage('user', textParts.join('\n'), tools, details)
      else pushMessage('assistant', textParts.join('\n'), tools, details)

      const messageIndex = messages.length - 1
      tools.forEach((tool, toolIndex) => toolIndexes.set(tool.id, { messageIndex, toolIndex }))
      return
    }

    if (record.kind === 'tool_start') {
      const entry = appendTool({
        id: record.toolCallId ?? `${recordIndex}:tool`,
        title: formatToolName(record.toolName || 'tool'),
        status: 'running',
        args: record.argsPayload,
      })
      if (record.toolCallId) toolIndexes.set(record.toolCallId, entry)
      return
    }

    if (record.kind === 'tool_end') {
      const toolId = record.toolCallId
      const existing = toolId ? toolIndexes.get(toolId) : undefined
      const result = record.result === undefined ? undefined : displayUnknown(record.result)
      if (existing) {
        const tool = messages[existing.messageIndex]?.tools[existing.toolIndex]
        if (tool) {
          tool.status = record.isError ? 'error' : 'completed'
          tool.result = result
        }
      } else {
        const entry = appendTool({
          id: toolId ?? `${recordIndex}:tool`,
          title: formatToolName(record.toolName || 'tool'),
          status: record.isError ? 'error' : 'completed',
          result,
        })
        if (toolId) toolIndexes.set(toolId, entry)
      }
      return
    }

    if (record.kind === 'stdout') {
      appendDetail(record.text)
      return
    }
    if (record.kind === 'stderr') {
      appendDetail(record.text)
      return
    }
    appendDetail(record.message)
  })

  transcript.warnings.forEach(warning => appendDetail(warning))
  return messages
}

export const SubagentTranscriptView = memo(function SubagentTranscriptView({
  transcript,
  stateKey,
  full = false,
  showDetails = false,
  maxHeight,
  footer,
}: {
  transcript: SubagentTranscript
  stateKey: string
  full?: boolean
  showDetails?: boolean
  maxHeight?: number
  footer?: ReactNode
}) {
  const messages = useMemo(() => buildSubagentDisplayMessages(transcript), [transcript])

  if (messages.length === 0 && !footer) {
    return <div className="text-[length:var(--fs-sm)] text-text-500 italic py-2">No transcript records</div>
  }

  return (
    <div className={full
      ? 'h-full min-h-0 overflow-hidden'
      : 'rounded-md bg-bg-100/50 border border-border-200/30 overflow-hidden'}>
      <div
        data-transcript-key={stateKey}
        className={`overflow-y-auto custom-scrollbar space-y-2 ${full ? 'h-full min-h-0 py-5' : 'px-3 py-2'}`}
        style={maxHeight === undefined ? undefined : { maxHeight }}
      >
        {messages.map((message, index) => (
          <TranscriptMessageItem
            key={message.id}
            message={message}
            isLast={index === messages.length - 1}
            full={full}
            showDetails={showDetails}
          />
        ))}
        {footer}
      </div>
    </div>
  )
})

const TranscriptMessageItem = memo(function TranscriptMessageItem({
  message,
  isLast,
  full,
  showDetails,
}: {
  message: TranscriptDisplayMessage
  isLast: boolean
  full: boolean
  showDetails: boolean
}) {
  if (message.role === 'user') {
    return (
      <div className="flex justify-end">
        <div className={`max-w-[85%] bg-bg-300 text-text-100 whitespace-pre-wrap break-words ${
          full
            ? 'px-4 py-2.5 rounded-2xl text-[length:var(--fs-base)] leading-relaxed'
            : 'px-2.5 py-1.5 rounded-md text-[length:var(--fs-xs)]'
        }`}>
          {message.text}
        </div>
      </div>
    )
  }

  const visibleText = message.text.length > 500 && !isLast && !full ? `${message.text.slice(0, 500)}...` : message.text
  return (
    <div className="space-y-1.5">
      {visibleText && (
        <div className={`${full ? 'text-[length:var(--fs-base)]' : 'text-[length:var(--fs-xs)]'} text-text-200 leading-relaxed whitespace-pre-wrap break-words`}>
          {visibleText}
        </div>
      )}
      {(full || showDetails) && message.details?.map((detail, index) => (
        <pre key={`${message.id}:detail:${index}`} className="whitespace-pre-wrap break-words text-[length:var(--fs-xs)] text-text-400">
          {detail}
        </pre>
      ))}
      {message.tools.length > 0 && (
        <div className="flex flex-wrap gap-1">
          {message.tools.map(tool => <ToolBadge key={tool.id} tool={tool} full={full || showDetails} />)}
        </div>
      )}
      {(full || showDetails) && message.trailingDetails?.map((detail, index) => (
        <pre key={`${message.id}:trailing-detail:${index}`} className="whitespace-pre-wrap break-words text-[length:var(--fs-xs)] text-text-400">
          {detail}
        </pre>
      ))}
    </div>
  )
})

const ToolBadge = memo(function ToolBadge({ tool, full }: { tool: TranscriptToolBadge; full: boolean }) {
  const { t } = useTranslation('message')
  const displayTitle = tool.title.length > 30 ? `${tool.title.slice(0, 30)}...` : tool.title
  if (full) {
    return (
      <div className="group min-w-0 w-full py-1">
        <div className="flex w-full min-h-9 items-center gap-3 rounded-md px-0 py-1.5 text-left">
          <span className={`shrink-0 font-medium text-[length:var(--fs-md)] leading-tight ${
            tool.status === 'running'
              ? 'reasoning-shimmer-text'
              : tool.status === 'error'
                ? 'text-danger-100'
                : 'text-text-200'
          }`}>
            {displayTitle}
          </span>
          <span className={`ml-auto shrink-0 text-[length:var(--fs-xxs)] font-medium ${
            tool.status === 'running'
              ? 'text-text-400'
              : tool.status === 'error'
                ? 'text-danger-100'
                : 'text-text-500'
          }`}>
            {tool.status === 'running'
              ? t('toolPart.running')
              : tool.status === 'error'
                ? t('toolPart.failed')
                : t('task.completed')}
          </span>
        </div>
        {(tool.args || tool.result) && (
          <div className="ml-2 border-l border-border-200/40 pl-3 pb-1 space-y-2 min-w-0">
            {tool.args && (
              <div className="min-w-0">
                <div className="mb-1 text-[length:var(--fs-xxs)] text-text-500">{t('defaultRenderer.input')}</div>
                <pre className="max-h-48 overflow-auto custom-scrollbar whitespace-pre-wrap break-words font-mono text-[length:var(--fs-xs)] text-text-300">
                  {tool.args}
                </pre>
              </div>
            )}
            {tool.result && (
              <div className="min-w-0">
                <div className={`mb-1 text-[length:var(--fs-xxs)] ${tool.status === 'error' ? 'text-danger-100' : 'text-text-500'}`}>
                  {tool.status === 'error' ? t('defaultRenderer.error') : t('defaultRenderer.output')}
                </div>
                <pre className={`max-h-64 overflow-auto custom-scrollbar whitespace-pre-wrap break-words font-mono text-[length:var(--fs-xs)] ${
                  tool.status === 'error' ? 'text-danger-100' : 'text-text-300'
                }`}>
                  {tool.result}
                </pre>
              </div>
            )}
          </div>
        )}
      </div>
    )
  }

  return (
    <span
      className={`inline-flex items-center gap-1 px-1.5 py-0.5 rounded-xs text-[length:var(--fs-xxs)] font-mono ${
        tool.status === 'running'
          ? 'bg-accent-main-100/10 text-accent-main-100'
          : tool.status === 'error'
            ? 'bg-danger-100/10 text-danger-100'
          : 'bg-bg-200 text-text-400'
      }`}
    >
      {tool.status === 'running' && <span className="w-1 h-1 rounded-full bg-current animate-pulse" />}
      {displayTitle}
    </span>
  )
})

export function SubagentMessageSkeleton() {
  return (
    <div className="rounded-md bg-bg-100/50 border border-border-200/30 p-3 space-y-2">
      <div className="h-3 bg-bg-300/50 rounded animate-pulse w-3/4" />
      <div className="h-3 bg-bg-300/50 rounded animate-pulse w-1/2" />
      <div className="h-3 bg-bg-300/50 rounded animate-pulse w-2/3" />
    </div>
  )
}

function asRecord(value: unknown): Record<string, unknown> | null {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : null
}

function displayUnknown(value: unknown): string {
  if (typeof value === 'string') return value
  try {
    return JSON.stringify(value, null, 2) ?? String(value)
  } catch {
    return String(value)
  }
}
