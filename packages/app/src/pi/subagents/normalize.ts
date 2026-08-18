import type {
  NormalizeSubagentExecutionInput,
  SubagentChild,
  SubagentRun,
  SubagentStatus,
  SubagentToolResultLike,
} from './types'

const SUBAGENT_TOOL_NAMES = new Set([
  'task',
  'subagent',
  'subagent_wait',
  'subagent_spawn',
  'subagent_send',
  'subagent_manage',
  'subagent_mailbox',
])

const MANAGEMENT_TOOL_NAMES = new Set([
  'subagent_wait',
  'subagent_send',
  'subagent_manage',
  'subagent_mailbox',
])

export function isSubagentToolName(name: string): boolean {
  return SUBAGENT_TOOL_NAMES.has(name.trim().toLowerCase())
}

export function normalizeSubagentExecution(input: NormalizeSubagentExecutionInput): SubagentRun | null {
  const toolName = input.toolName.trim().toLowerCase()
  if (!isSubagentToolName(toolName)) return null

  const args = record(input.arguments)
  const result = input.result ?? input.liveResult
  const details = record(result?.details)
  const management = isManagementExecution(toolName, args)
  const runId = firstString(
    details.runId,
    details.asyncId,
    details.agentId,
    details.id,
    args.runId,
    args.id,
    args.agentId,
    input.toolCallId,
  ) ?? input.toolCallId
  const asyncDir = firstString(details.asyncDir)
  const background = details.background === true || Boolean(asyncDir) || args.async === true
  const title = executionTitle(args)
  const mode = firstString(details.mode) ?? (management ? 'management' : 'single')
  const resultText = toolResultText(result)

  const resultChildren = array(details.results).map((value, index) => childFromRecord({
    value,
    index,
    runId,
    input,
    args,
    asyncDir,
    resultText,
    terminalResult: Boolean(input.result),
  }))
  const progressChildren = array(details.progress).map((value, index) => childFromRecord({
    value,
    index,
    runId,
    input,
    args,
    asyncDir,
    resultText: undefined,
    terminalResult: false,
  }))
  const completionChildren = completionRecords(details, input, args)
  let children = mergeChildren([...resultChildren, ...progressChildren, ...completionChildren])

  if (children.length === 0 && !management) {
    children = [childFromRecord({
      value: details,
      index: 0,
      runId,
      input,
      args,
      asyncDir,
      resultText,
      terminalResult: Boolean(input.result) && !background,
      forcedStatus: background && !result?.isError ? 'running' : undefined,
    })]
  }

  return {
    id: runId,
    toolCallId: input.toolCallId,
    parentSessionId: input.parentSessionId,
    toolName,
    title,
    mode,
    status: runStatus(children, result, management),
    management,
    background,
    asyncDir,
    children,
  }
}

type ChildInput = {
  value: unknown
  index: number
  runId: string
  input: NormalizeSubagentExecutionInput
  args: Record<string, unknown>
  asyncDir?: string
  resultText?: string
  terminalResult: boolean
  forcedStatus?: SubagentStatus
}

function childFromRecord(options: ChildInput): SubagentChild {
  const value = record(options.value)
  const progress = record(value.progress)
  const artifactPaths = record(value.artifactPaths)
  const index = integer(value.index) ?? options.index
  const childRunId = firstString(value.runId, value.id, options.runId) ?? options.runId
  const agent = firstString(value.agent, value.name, options.args.agent, options.args.subagent_type) ?? 'subagent'
  const title = firstString(value.task, value.description, value.label, value.title) ?? executionTitle(options.args)
  const output = firstString(value.finalOutput, value.output, value.summary, value.result, options.resultText)
  const error = firstString(value.error, value.errorMessage)

  return {
    id: `${childRunId}:${index}`,
    runId: childRunId,
    toolCallId: options.input.toolCallId,
    parentSessionId: options.input.parentSessionId,
    agent,
    title,
    status: options.forcedStatus ?? childStatus(value, progress, options.input.result, options.terminalResult),
    index,
    sessionFile: firstString(value.sessionFile, value.sessionPath),
    transcriptPath: firstString(value.transcriptPath, artifactPaths.transcriptPath, artifactPaths.transcript),
    asyncDir: firstString(value.asyncDir, options.asyncDir),
    currentTool: firstString(value.currentTool, progress.currentTool),
    currentPath: firstString(value.currentPath, progress.currentPath),
    lastActivityAt: finiteNumber(value.lastActivityAt) ?? finiteNumber(progress.lastActivityAt),
    error,
    output,
  }
}

function completionRecords(
  details: Record<string, unknown>,
  input: NormalizeSubagentExecutionInput,
  args: Record<string, unknown>,
): SubagentChild[] {
  const children: SubagentChild[] = []
  for (const [completionIndex, rawCompletion] of array(details.completions).entries()) {
    const completion = record(rawCompletion)
    const completionRunId = firstString(completion.runId, args.id, input.toolCallId) ?? input.toolCallId
    const results = array(completion.results)
    if (results.length === 0) continue
    for (const [childIndex, rawChild] of results.entries()) {
      const child = record(rawChild)
      const childRunId = firstString(child.runId, completionRunId) ?? completionRunId
      const value = {
        ...child,
        runId: childRunId,
        index: integer(child.index) ?? childIndex,
        status: completion.success === false ? 'failed' : completion.state,
      }
      children.push(childFromRecord({
        value,
        index: completionIndex + childIndex,
        runId: childRunId,
        input,
        args,
        resultText: undefined,
        terminalResult: true,
      }))
    }
  }
  return children
}

function mergeChildren(children: SubagentChild[]): SubagentChild[] {
  const byKey = new Map<string, SubagentChild>()
  for (const child of children) {
    const key = `${child.index}:${child.agent}`
    const previous = byKey.get(key)
    byKey.set(key, previous ? mergeChild(previous, child) : child)
  }
  return [...byKey.values()].sort((left, right) => left.index - right.index)
}

function mergeChild(previous: SubagentChild, next: SubagentChild): SubagentChild {
  return {
    ...previous,
    ...next,
    sessionFile: next.sessionFile ?? previous.sessionFile,
    transcriptPath: next.transcriptPath ?? previous.transcriptPath,
    asyncDir: next.asyncDir ?? previous.asyncDir,
    currentTool: next.currentTool ?? previous.currentTool,
    currentPath: next.currentPath ?? previous.currentPath,
    lastActivityAt: next.lastActivityAt ?? previous.lastActivityAt,
    error: next.error ?? previous.error,
    output: next.output ?? previous.output,
  }
}

function childStatus(
  value: Record<string, unknown>,
  progress: Record<string, unknown>,
  result: SubagentToolResultLike | undefined,
  terminalResult: boolean,
): SubagentStatus {
  if (value.stopped === true || value.interrupted === true) return 'stopped'
  if (value.timedOut === true || result?.isError === true || firstString(value.error, value.errorMessage)) return 'failed'
  const status = firstString(value.status, value.state, progress.status)?.toLowerCase()
  if (status === 'pending' || status === 'queued') return 'pending'
  if (status === 'running' || status === 'active' || status === 'detached') return 'running'
  if (status === 'complete' || status === 'completed' || status === 'success' || status === 'succeeded') return 'completed'
  if (status === 'failed' || status === 'error' || status === 'timed_out') return 'failed'
  if (status === 'paused') return 'paused'
  if (status === 'stopped' || status === 'cancelled' || status === 'interrupted') return 'stopped'
  const exitCode = finiteNumber(value.exitCode)
  if (exitCode !== undefined) return exitCode === 0 ? 'completed' : 'failed'
  return terminalResult ? 'completed' : 'running'
}

function runStatus(children: SubagentChild[], result: SubagentToolResultLike | undefined, management: boolean): SubagentStatus {
  if (result?.isError) return 'failed'
  if (children.some(child => child.status === 'running' || child.status === 'pending')) return 'running'
  if (children.some(child => child.status === 'failed')) return 'failed'
  if (children.some(child => child.status === 'paused')) return 'paused'
  if (children.some(child => child.status === 'stopped')) return 'stopped'
  if (children.length > 0) return 'completed'
  return result || management ? 'completed' : 'running'
}

function isManagementExecution(toolName: string, args: Record<string, unknown>): boolean {
  if (MANAGEMENT_TOOL_NAMES.has(toolName)) return true
  if (toolName !== 'subagent') return false
  return typeof args.action === 'string' && args.action.trim().length > 0
}

function executionTitle(args: Record<string, unknown>): string {
  return firstString(args.task, args.description, args.prompt, args.goal, args.label, args.agent) ?? 'Subagent'
}

function toolResultText(result: SubagentToolResultLike | undefined): string | undefined {
  if (!Array.isArray(result?.content)) return undefined
  const text = result.content
    .flatMap(block => record(block).type === 'text' && typeof record(block).text === 'string' ? [record(block).text as string] : [])
    .join('\n')
    .trim()
  return text || undefined
}

function record(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {}
}

function array(value: unknown): unknown[] {
  return Array.isArray(value) ? value : []
}

function firstString(...values: unknown[]): string | undefined {
  return values.find((value): value is string => typeof value === 'string' && value.trim().length > 0)?.trim()
}

function finiteNumber(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isFinite(value) ? value : undefined
}

function integer(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isInteger(value) ? value : undefined
}
