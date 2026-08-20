import type {
  NormalizeSubagentExecutionInput,
  SubagentChild,
  SubagentRun,
  SubagentStatus,
  SubagentToolResultLike,
} from './types'
import { parseSubagentMessages, type SubagentTranscript } from './transcript'

const SUBAGENT_TOOL_NAMES = new Set([
  'agent',
  'get_subagent_result',
  'steer_subagent',
  'task',
  'subagent',
  'subagent_wait',
  'subagent_spawn',
  'subagent_send',
  'subagent_manage',
  'subagent_mailbox',
  'subagent_consult',
])

export function isSubagentRedactedText(value: unknown): boolean {
  if (typeof value !== 'string') return false
  return /^(?:\[|<)(?:prompt|task|goal)?\s*redacted(?:\]|>)$/i.test(value.trim())
}

export function firstSubagentDisplayString(...values: unknown[]): string | undefined {
  for (const value of values) {
    if (typeof value !== 'string') continue
    const text = value.trim()
    if (text && !isSubagentRedactedText(text)) return text
  }
  return undefined
}

export function subagentChildLabel(child: Pick<SubagentChild, 'title' | 'agent'>): string {
  return firstSubagentDisplayString(child.title, child.agent) ?? 'Subagent'
}

const MANAGEMENT_TOOL_NAMES = new Set([
  'get_subagent_result',
  'steer_subagent',
  'subagent_wait',
  'subagent_send',
  'subagent_manage',
  'subagent_mailbox',
])

export function isSubagentToolName(name: string): boolean {
  return SUBAGENT_TOOL_NAMES.has(normalizeSubagentToolName(name))
}

/**
 * Nico `pi-subagents` reuses one `subagent` tool for child execution and for
 * management/control actions (`list`, `status`, `stop`, `interrupt`, `steer`,
 * `resume`, `watchdog.*`, `mission.*`, `schedule.*`, ...). A management call
 * never starts a child and never owns a child transcript, so normalization and
 * rendering must agree on this single classifier.
 */
export function isSubagentManagementExecution(toolName: string, argumentsValue: unknown): boolean {
  return isManagementExecution(normalizeSubagentToolName(toolName), record(argumentsValue))
}

export function normalizeSubagentExecution(input: NormalizeSubagentExecutionInput): SubagentRun | null {
  const toolName = normalizeSubagentToolName(input.toolName)
  if (!isSubagentToolName(toolName)) return null

  const args = record(input.arguments)
  const result = input.result ?? input.liveResult
  const details = record(result?.details)
  const management = isManagementExecution(toolName, args)
  const runId =
    firstString(
      details.runId,
      details.asyncId,
      details.agentId,
      details.id,
      args.runId,
      args.id,
      args.agentId,
      args.agent_id,
      input.toolCallId,
    ) ?? input.toolCallId
  const asyncDir = firstString(details.asyncDir)
  const background =
    toolName === 'subagent_spawn' ||
    (toolName === 'agent' && args.run_in_background === true) ||
    details.background === true ||
    details.status === 'background' ||
    Boolean(asyncDir) ||
    args.async === true
  const title = executionTitle(args)
  const mode = firstString(details.mode) ?? (management ? 'management' : 'single')
  const workflowRoot =
    mode.toLowerCase().includes('workflow') || details.workflowScript !== undefined || details.workflow !== undefined
  const resultText = toolResultText(result)
  const explicitStatus = normalizedStatus(firstString(details.state, details.status))
  const runError = firstString(details.error, details.errorMessage)

  const resultChildren = management
    ? []
    : array(details.results).map((value, index) =>
        childFromRecord({
          value,
          index,
          runId,
          input,
          args,
          asyncDir,
          resultText,
          terminalResult: Boolean(input.result),
        }),
      )
  const progressChildren = management
    ? []
    : array(details.progress).map((value, index) =>
        childFromRecord({
          value,
          index,
          runId,
          input,
          args,
          asyncDir,
          resultText: undefined,
          terminalResult: false,
        }),
      )
  const completionChildren = completionRecords(details, input, args)
  let children = mergeChildren([...resultChildren, ...progressChildren, ...completionChildren])

  if (children.length === 0 && !management && !workflowRoot) {
    children = [
      toolName === 'subagent_consult'
        ? consultChildFromDetails({
            details,
            runId,
            input,
            args,
            asyncDir,
            resultText,
            terminalResult: Boolean(input.result),
          })
        : childFromRecord({
            value: details,
            index: 0,
            runId,
            input,
            args,
            asyncDir,
            resultText,
            terminalResult: Boolean(input.result) && !background,
            forcedStatus: background && !result?.isError ? 'running' : undefined,
          }),
    ]
  }

  return {
    id: runId,
    toolCallId: input.toolCallId,
    parentSessionId: input.parentSessionId,
    toolName,
    title,
    mode,
    status:
      explicitStatus ??
      (children.length === 0 && background && !result?.isError ? 'running' : runStatus(children, result, management)),
    management,
    background,
    asyncDir,
    ...(runError ? { error: runError } : {}),
    children,
  }
}

function normalizeSubagentToolName(name: string): string {
  return name
    .trim()
    .toLowerCase()
    .replace(/[\s-]+/g, '_')
}

export function mergeSubagentStatus(run: SubagentRun, rawStatus: unknown): SubagentRun {
  const status = record(rawStatus)
  const asyncDir = firstString(status.asyncDir, run.asyncDir)
  const childRecords = [...array(status.steps), ...array(status.children), ...array(status.results)]
  // The run id already stored in the UI stays the identity base so a child card
  // keeps its React key, transcript cache and disclosure state even when Nico
  // publishes the child's own run id later.
  const controlRunId = firstString(status.runId, status.asyncId)
  const statusChildren = childRecords.map((value, index) =>
    childFromRecord({
      value,
      index,
      runId: run.id,
      controlRunId,
      input: {
        toolName: run.toolName,
        toolCallId: run.toolCallId,
        parentSessionId: run.parentSessionId,
        arguments: {},
      },
      args: {},
      asyncDir,
      terminalResult: isTerminalStatus(status.state) || isTerminalStatus(status.status),
    }),
  )
  const children = mergeChildren([...run.children, ...statusChildren])
  const explicitStatus = normalizedStatus(firstString(status.state, status.status))
  const statusError = firstString(status.error)
  // A workflow can fail before any step exists; that root error is the only
  // failure evidence Nico publishes, so it must survive every later poll until
  // the run explicitly reports success again.
  const error = statusError ?? (explicitStatus === 'completed' ? undefined : run.error)

  return {
    ...run,
    asyncDir,
    background: true,
    status: explicitStatus ?? runStatus(children, undefined, run.management),
    ...(error ? { error } : {}),
    children,
  }
}

type ChildInput = {
  value: unknown
  index: number
  /** Stable UI identity base — the run id the card was first created with. */
  runId: string
  /** Nico control identity for this run when it differs from the UI base. */
  controlRunId?: string
  input: NormalizeSubagentExecutionInput
  args: Record<string, unknown>
  asyncDir?: string
  resultText?: string
  terminalResult: boolean
  forcedStatus?: SubagentStatus
}

function consultChildFromDetails(
  options: Omit<ChildInput, 'value' | 'index' | 'forcedStatus'> & {
    details: Record<string, unknown>
  },
): SubagentChild {
  const progress = record(options.details.progress)
  const child = record(options.details.child)
  const activities = array(progress.recentActivity).map(record)
  const activityTotal = integer(progress.recentActivityTotal) ?? activities.length
  const activityOffset = Math.max(0, activityTotal - activities.length)
  const latestTool = [...activities].reverse().find(activity => activity.type === 'toolCall')
  const output = firstVisibleConsultText(child.partialOutput, options.resultText)
  const inlineTranscript = consultInlineTranscript(
    options.input.toolCallId,
    options.args,
    activities,
    activityOffset,
    output,
  )
  const value = {
    ...options.details,
    ...child,
    agent: firstSubagentDisplayString(options.details.agent, options.args.agent),
    task: firstSubagentDisplayString(options.args.task),
    status: firstString(progress.phase),
    currentTool: firstString(latestTool?.name),
    currentPath: consultActivityPath(record(latestTool?.args)),
    ...(output ? { output } : {}),
  }
  const normalized = childFromRecord({
    value,
    index: 0,
    runId: options.runId,
    input: options.input,
    args: options.args,
    asyncDir: options.asyncDir,
    resultText: undefined,
    terminalResult: options.terminalResult,
  })

  const messageTranscript = normalized.inlineTranscript
  const mergedTranscript = mergeInlineTranscripts(inlineTranscript, messageTranscript)
  return mergedTranscript.records.length > 0 ? { ...normalized, inlineTranscript: mergedTranscript } : normalized
}

function mergeInlineTranscripts(first: SubagentTranscript, second: SubagentTranscript | undefined): SubagentTranscript {
  if (!second || second.records.length === 0) return first
  const records = [...first.records]
  const keys = new Set(records.map(inlineTranscriptRecordKey))
  for (const record of second.records) {
    const key = inlineTranscriptRecordKey(record)
    if (keys.has(key)) continue
    keys.add(key)
    records.push(record)
  }
  return {
    source: second.source,
    records,
    warnings: [...new Set([...first.warnings, ...second.warnings])],
  }
}

function inlineTranscriptRecordKey(record: SubagentTranscript['records'][number]): string {
  if (record.kind === 'tool_start' || record.kind === 'tool_end') {
    return `${record.kind}:${record.toolCallId ?? ''}:${record.toolName ?? ''}`
  }
  return JSON.stringify(record)
}

function consultInlineTranscript(
  toolCallId: string,
  args: Record<string, unknown>,
  activities: Record<string, unknown>[],
  activityOffset: number,
  output: string | undefined,
): SubagentTranscript {
  const records: SubagentTranscript['records'] = []
  const task = firstSubagentDisplayString(args.task)
  if (task) {
    records.push({
      kind: 'message',
      message: { role: 'user', content: [{ type: 'text', text: `Task: ${task}` }] },
    })
  }

  const activityTexts = new Set<string>()
  activities.forEach((activity, index) => {
    if (activity.type === 'text') {
      const text = firstVisibleConsultText(activity.text)
      if (!text) return
      activityTexts.add(text)
      records.push({
        kind: 'message',
        message: { role: 'assistant', content: [{ type: 'thinking', thinking: text }] },
      })
      return
    }
    if (activity.type !== 'toolCall') return
    const toolName = firstString(activity.name)
    if (!toolName) return
    records.push({
      kind: 'tool_start',
      toolCallId: `${toolCallId}:consult:${activityOffset + index}`,
      toolName,
      argsPayload: JSON.stringify(record(activity.args)),
    })
  })

  if (output && !activityTexts.has(output)) {
    records.push({
      kind: 'message',
      message: { role: 'assistant', content: [{ type: 'text', text: output }] },
    })
  }

  return { source: 'session', records, warnings: [] }
}

function consultActivityPath(args: Record<string, unknown>): string | undefined {
  return firstString(args.path, args.file_path, args.cwd, args.glob, args.pattern)
}

function firstVisibleConsultText(...values: unknown[]): string | undefined {
  for (const value of values) {
    if (typeof value !== 'string') continue
    const text = value.trim()
    if (!text || text === '(running...)' || text === 'Read-only subagent consultation starting.') continue
    return text
  }
  return undefined
}

function childFromRecord(options: ChildInput): SubagentChild {
  const value = record(options.value)
  const progress = record(value.progress)
  const artifactPaths = record(value.artifactPaths)
  const index = integer(value.index) ?? options.index
  const childRunId = firstString(value.runId, value.id, options.controlRunId, options.runId) ?? options.runId
  const agent =
    firstSubagentDisplayString(
      value.agent,
      value.name,
      value.displayName,
      options.args.agent,
      options.args.subagent_type,
    ) ?? 'subagent'
  const title =
    firstSubagentDisplayString(
      value.task,
      value.description,
      value.label,
      value.title,
      value.agent,
      value.name,
      value.displayName,
      options.args.task,
      options.args.description,
      options.args.prompt,
      options.args.agent,
      options.args.subagent_type,
    ) ?? 'Subagent'
  const explicitOutput = firstString(value.finalOutput, value.output, value.summary, value.result)
  // The parent tool result of an async launch is an acknowledgement
  // (`Async workflow [id] ...`), not the child's answer. Only a terminal
  // execution result may be adopted as the child's output.
  const output = explicitOutput ?? (options.terminalResult ? options.resultText : undefined)
  const error = firstString(value.error, value.errorMessage)
  const inlineTranscript = Array.isArray(value.messages) ? parseSubagentMessages(value.messages) : undefined

  return {
    // `id` is UI identity (React key, transcript cache, sidebar selection);
    // `runId` is Nico's control identity for status/steer/stop/resume.
    id: `${options.runId}:${index}`,
    runId: childRunId,
    toolCallId: options.input.toolCallId,
    parentSessionId: options.input.parentSessionId,
    agent,
    title,
    status: options.forcedStatus ?? childStatus(value, progress, options.input.result, options.terminalResult),
    index,
    sessionFile: firstString(value.sessionFile, value.sessionPath),
    transcriptPath: firstString(
      value.transcriptPath,
      artifactPaths.transcriptPath,
      artifactPaths.transcript,
      value.outputFile,
      options.resultText ? labeledPath(options.resultText, 'Output file') : undefined,
    ),
    asyncDir: firstString(value.asyncDir, options.asyncDir),
    currentTool: firstString(value.currentTool, progress.currentTool),
    currentPath: firstString(value.currentPath, progress.currentPath),
    lastActivityAt: finiteNumber(value.lastActivityAt) ?? finiteNumber(progress.lastActivityAt),
    error,
    output,
    ...(inlineTranscript && (inlineTranscript.records.length > 0 || inlineTranscript.warnings.length > 0)
      ? { inlineTranscript }
      : {}),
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
      const childStatus =
        child.success === false
          ? 'failed'
          : child.success === true
            ? 'completed'
            : firstString(child.status, child.state, completion.success === false ? 'failed' : completion.state)
      const value = {
        ...child,
        runId: childRunId,
        index: integer(child.index) ?? childIndex,
        ...(childStatus ? { status: childStatus } : {}),
      }
      children.push(
        childFromRecord({
          value,
          index: completionIndex + childIndex,
          runId: childRunId,
          input,
          args,
          resultText: undefined,
          terminalResult: true,
        }),
      )
    }
  }
  return children
}

function mergeChildren(children: SubagentChild[]): SubagentChild[] {
  const byKey = new Map<string, SubagentChild>()
  for (const child of children) {
    // Stable identity, never the agent label: a workflow step can start as a
    // placeholder agent and resolve to the real child later.
    const key = child.id || `${child.index}`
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
    inlineTranscript: next.inlineTranscript ?? previous.inlineTranscript,
  }
}

function childStatus(
  value: Record<string, unknown>,
  progress: Record<string, unknown>,
  result: SubagentToolResultLike | undefined,
  terminalResult: boolean,
): SubagentStatus {
  if (value.stopped === true || value.interrupted === true) return 'stopped'
  if (value.timedOut === true || result?.isError === true || firstString(value.error, value.errorMessage))
    return 'failed'
  const status = firstString(value.status, value.state, progress.status)?.toLowerCase()
  if (status === 'pending' || status === 'queued') return 'pending'
  if (status === 'running' || status === 'active' || status === 'detached') return 'running'
  if (status === 'complete' || status === 'completed' || status === 'success' || status === 'succeeded')
    return 'completed'
  if (status === 'failed' || status === 'error' || status === 'timed_out' || status === 'rejected') return 'failed'
  if (status === 'paused') return 'paused'
  if (status === 'stopped' || status === 'cancelled' || status === 'interrupted') return 'stopped'
  const exitCode = finiteNumber(value.exitCode)
  if (exitCode !== undefined) return exitCode === 0 ? 'completed' : 'failed'
  return terminalResult ? 'completed' : 'running'
}

function runStatus(
  children: SubagentChild[],
  result: SubagentToolResultLike | undefined,
  management: boolean,
): SubagentStatus {
  if (result?.isError) return 'failed'
  if (children.some(child => child.status === 'running' || child.status === 'pending')) return 'running'
  if (children.some(child => child.status === 'failed')) return 'failed'
  if (children.some(child => child.status === 'paused')) return 'paused'
  if (children.some(child => child.status === 'stopped')) return 'stopped'
  if (children.length > 0) return 'completed'
  return result || management ? 'completed' : 'running'
}

function normalizedStatus(value: string | undefined): SubagentStatus | undefined {
  if (!value) return undefined
  const status = value.toLowerCase()
  if (status === 'pending' || status === 'queued') return 'pending'
  if (status === 'running' || status === 'active' || status === 'detached') return 'running'
  if (status === 'complete' || status === 'completed' || status === 'success' || status === 'succeeded')
    return 'completed'
  if (
    status === 'failed' ||
    status === 'error' ||
    status === 'timed_out' ||
    status === 'timeout' ||
    status === 'rejected'
  )
    return 'failed'
  if (status === 'paused') return 'paused'
  if (status === 'stopped' || status === 'cancelled' || status === 'interrupted') return 'stopped'
  return undefined
}

function isTerminalStatus(value: unknown): boolean {
  const status = typeof value === 'string' ? normalizedStatus(value) : undefined
  return status === 'completed' || status === 'failed' || status === 'stopped'
}

function isManagementExecution(toolName: string, args: Record<string, unknown>): boolean {
  if (MANAGEMENT_TOOL_NAMES.has(toolName)) return true
  if (toolName !== 'subagent' && toolName !== 'agent') return false
  return typeof args.action === 'string' && args.action.trim().length > 0
}

function executionTitle(args: Record<string, unknown>): string {
  return (
    firstSubagentDisplayString(args.task, args.description, args.prompt, args.goal, args.label, args.agent) ??
    'Subagent'
  )
}

function toolResultText(result: SubagentToolResultLike | undefined): string | undefined {
  if (!Array.isArray(result?.content)) return undefined
  const text = result.content
    .flatMap(block =>
      record(block).type === 'text' && typeof record(block).text === 'string' ? [record(block).text as string] : [],
    )
    .join('\n')
    .trim()
  return text || undefined
}

function record(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : {}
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

function labeledPath(text: string, label: string): string | undefined {
  const match = text.match(new RegExp(`^${label}:\\s*(.+)$`, 'im'))
  return match?.[1]?.trim() || undefined
}
