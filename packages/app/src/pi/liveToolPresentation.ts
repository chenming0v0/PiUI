import { useSyncExternalStore } from 'react'
import type { PiToolExecution, ToolResultMessage } from './domain/index.js'

type LiveToolPresentationEntry = {
  sessionId: string
  partialResult: unknown
}

const presentations = new Map<string, LiveToolPresentationEntry>()
const listeners = new Set<() => void>()

function notify(): void {
  for (const listener of listeners) listener()
}

export function hasLiveToolPresentation(partialResult: unknown): boolean {
  const value = record(partialResult)
  const details = record(value?.details)
  const presentation = record(details?.piuiPresentation)
  return presentation?.version === 1 && typeof presentation.tool === 'string' && Array.isArray(presentation.items)
}

export function mergeLiveToolPresentation(execution: PiToolExecution, partialResult: unknown): PiToolExecution {
  if (execution.result || !hasLiveToolPresentation(partialResult)) return execution
  const partial = record(partialResult)
  if (!partial) return execution
  const result = {
    toolCallId: execution.call.id,
    toolName: execution.call.name,
    content: Array.isArray(partial.content) ? partial.content : [],
    details: partial.details,
    isError: partial.isError === true,
    timestamp: typeof partial.timestamp === 'number' ? partial.timestamp : Date.now(),
  } as unknown as ToolResultMessage
  return { ...execution, result }
}

export const liveToolPresentationStore = {
  set(toolCallId: string, sessionId: string, partialResult: unknown): void {
    if (!hasLiveToolPresentation(partialResult)) return
    const previous = presentations.get(toolCallId)
    if (previous?.partialResult === partialResult && previous?.sessionId === sessionId) return
    presentations.set(toolCallId, { sessionId, partialResult })
    notify()
  },
  delete(toolCallId: string): void {
    if (!presentations.delete(toolCallId)) return
    notify()
  },
  clearSession(sessionId: string): void {
    let changed = false
    for (const [toolCallId, entry] of presentations) {
      if (entry.sessionId === sessionId) {
        presentations.delete(toolCallId)
        changed = true
      }
    }
    if (changed) notify()
  },
  get(toolCallId: string): unknown {
    return presentations.get(toolCallId)?.partialResult
  },
  subscribe(listener: () => void): () => void {
    listeners.add(listener)
    return () => listeners.delete(listener)
  },
  clearAll(): void {
    if (presentations.size === 0) return
    presentations.clear()
    notify()
  },
}

export function useLiveToolPresentation(toolCallId: string | undefined): unknown {
  return useSyncExternalStore(
    liveToolPresentationStore.subscribe,
    () => (toolCallId ? liveToolPresentationStore.get(toolCallId) : undefined),
  )
}

function record(value: unknown): Record<string, unknown> | undefined {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : undefined
}
