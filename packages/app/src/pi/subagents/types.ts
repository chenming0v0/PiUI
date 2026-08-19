export type SubagentStatus = 'pending' | 'running' | 'completed' | 'failed' | 'paused' | 'stopped'

import type { SubagentTranscript } from './transcript'

export type SubagentToolResultLike = {
  content?: unknown
  details?: unknown
  isError?: boolean
}

export type SubagentChild = {
  id: string
  runId: string
  toolCallId: string
  parentSessionId: string
  agent: string
  title: string
  status: SubagentStatus
  index: number
  sessionFile?: string
  transcriptPath?: string
  asyncDir?: string
  currentTool?: string
  currentPath?: string
  lastActivityAt?: number
  error?: string
  output?: string
  inlineTranscript?: SubagentTranscript
}

export type SubagentRun = {
  id: string
  toolCallId: string
  parentSessionId: string
  toolName: string
  title: string
  mode: string
  status: SubagentStatus
  management: boolean
  background: boolean
  asyncDir?: string
  /** Root-level failure from `details.error` or `status.json` root `error`. */
  error?: string
  children: SubagentChild[]
}

export type SubagentNotificationDetails = {
  id: string
  description: string
  status: string
  outputFile?: string
  error?: string
  resultPreview?: string
  others?: SubagentNotificationDetails[]
}

export type NormalizeSubagentExecutionInput = {
  toolName: string
  toolCallId: string
  parentSessionId: string
  arguments: unknown
  result?: SubagentToolResultLike
  liveResult?: SubagentToolResultLike
}
