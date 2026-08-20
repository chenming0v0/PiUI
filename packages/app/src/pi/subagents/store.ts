import type { SubagentChild, SubagentNotificationDetails, SubagentRun, SubagentStatus } from './types'
import type { SubagentTranscript } from './transcript'
import { firstSubagentDisplayString } from './normalize'

type Listener = () => void
const DEFAULT_PANE_KEY = '__default__'

export type SubagentChildViewTarget = {
  childId: string
  parentSessionId: string | null
}

function paneKey(paneId?: string): string {
  return paneId ?? DEFAULT_PANE_KEY
}

function sameChildTarget(left: SubagentChildViewTarget | undefined, right: SubagentChildViewTarget): boolean {
  return left?.childId === right.childId && left?.parentSessionId === right.parentSessionId
}

export type SubagentTranscriptSnapshot = {
  path: string
  size: number
  mtimeMs: number
  transcript: SubagentTranscript
}

export function isDiscoverableSubagentChild(child: SubagentChild): boolean {
  if (child.sessionFile?.trim() || child.transcriptPath?.trim() || child.output?.trim()) return true
  const transcript = child.inlineTranscript
  return Boolean(transcript && (transcript.records.length > 0 || transcript.warnings.length > 0))
}

class SubagentStore {
  private runsByParent = new Map<string, Map<string, SubagentRun>>()
  private listeners = new Set<Listener>()
  private selectedChildrenByPane = new Map<string, SubagentChildViewTarget>()
  private openedChildrenByPane = new Map<string, SubagentChildViewTarget>()
  private transcriptsByChild = new Map<string, SubagentTranscriptSnapshot>()
  private notificationsByParent = new Map<string, Map<string, SubagentNotificationDetails>>()
  private version = 0

  upsertRun(run: SubagentRun): void {
    const parentRuns = this.runsByParent.get(run.parentSessionId) ?? new Map<string, SubagentRun>()
    const previous = parentRuns.get(run.id)
    const sourceRun =
      previous && run.management
        ? mergeManagementRun(previous, run)
        : previous && run.toolName === 'subagent_consult'
          ? mergeConsultRun(previous, run)
          : run
    const effectiveRun = this.applyPendingNotifications(sourceRun)
    parentRuns.set(run.id, effectiveRun)
    this.runsByParent.set(run.parentSessionId, parentRuns)
    this.emit()
  }

  getRuns(parentSessionId: string): SubagentRun[] {
    return [...(this.runsByParent.get(parentSessionId)?.values() ?? [])]
  }

  getRun(parentSessionId: string, runId: string): SubagentRun | undefined {
    return this.runsByParent.get(parentSessionId)?.get(runId)
  }

  getChildren(parentSessionId: string): SubagentChild[] {
    return this.getRuns(parentSessionId).flatMap(run => run.children)
  }

  getVirtualChildren(parentSessionId: string, realSessionFiles: string[] = []): SubagentChild[] {
    const realPaths = new Set(realSessionFiles.map(canonicalPath).filter(Boolean))
    return this.getRuns(parentSessionId)
      .filter(run => !run.management)
      .flatMap(run => run.children)
      .filter(child => {
        if (!isDiscoverableSubagentChild(child)) return false
        const sessionPath = canonicalPath(child.sessionFile)
        return !sessionPath || !realPaths.has(sessionPath)
      })
  }

  getChild(childId: string, parentSessionId?: string): SubagentChild | undefined {
    for (const [candidateParentSessionId, parentRuns] of this.runsByParent) {
      if (parentSessionId !== undefined && candidateParentSessionId !== parentSessionId) continue
      for (const run of parentRuns.values()) {
        const child = run.children.find(candidate => candidate.id === childId)
        if (child) return child
      }
    }
    return undefined
  }

  applyNotification(parentSessionId: string, details: SubagentNotificationDetails): void {
    const notifications = flattenNotifications(details)
    const parentNotifications =
      this.notificationsByParent.get(parentSessionId) ?? new Map<string, SubagentNotificationDetails>()
    for (const notification of notifications) parentNotifications.set(notification.id, notification)
    this.notificationsByParent.set(parentSessionId, parentNotifications)

    const parentRuns = this.runsByParent.get(parentSessionId)
    if (!parentRuns) return

    let changed = false
    for (const [runId, run] of parentRuns) {
      const next = applyNotificationsToRun(run, notifications)
      if (next !== run) {
        parentRuns.set(runId, next)
        changed = true
      }
    }
    if (changed) this.emit()
  }

  setTranscript(childId: string, snapshot: SubagentTranscriptSnapshot): void {
    const previous = this.transcriptsByChild.get(childId)
    if (previous?.path === snapshot.path && previous.size === snapshot.size && previous.mtimeMs === snapshot.mtimeMs)
      return
    this.transcriptsByChild.set(childId, snapshot)
    this.emit()
  }

  getTranscript(childId: string): SubagentTranscriptSnapshot | undefined {
    return this.transcriptsByChild.get(childId)
  }

  selectChild(childId: string | null, paneId?: string, parentSessionId?: string): void {
    const key = paneKey(paneId)
    const previous = this.selectedChildrenByPane.get(key)
    if (childId === null) {
      if (!previous) return
      this.selectedChildrenByPane.delete(key)
      this.emit()
      return
    }
    const target = {
      childId,
      parentSessionId: parentSessionId ?? this.getChild(childId)?.parentSessionId ?? null,
    }
    if (sameChildTarget(previous, target)) return
    this.selectedChildrenByPane.set(key, target)
    this.emit()
  }

  /** Select and open a virtual child in the shared conversation surface. */
  openChild(childId: string, parentSessionId?: string, paneId?: string): void {
    const key = paneKey(paneId)
    const target = {
      childId,
      parentSessionId: parentSessionId ?? this.getChild(childId)?.parentSessionId ?? null,
    }
    const selected = this.selectedChildrenByPane.get(key)
    const opened = this.openedChildrenByPane.get(key)
    this.selectedChildrenByPane.set(key, target)
    this.openedChildrenByPane.set(key, target)
    if (!sameChildTarget(selected, target) || !sameChildTarget(opened, target)) this.emit()
  }

  closeChild(paneId?: string): void {
    const key = paneKey(paneId)
    if (!this.openedChildrenByPane.has(key) && !this.selectedChildrenByPane.has(key)) return
    this.openedChildrenByPane.delete(key)
    this.selectedChildrenByPane.delete(key)
    this.emit()
  }

  closeChildrenForParent(parentSessionId: string): void {
    let changed = false
    for (const [key, target] of this.openedChildrenByPane) {
      if (target.parentSessionId !== parentSessionId) continue
      this.openedChildrenByPane.delete(key)
      changed = true
    }
    for (const [key, target] of this.selectedChildrenByPane) {
      if (target.parentSessionId !== parentSessionId) continue
      this.selectedChildrenByPane.delete(key)
      changed = true
    }
    if (changed) this.emit()
  }

  getSelectedChildId(parentSessionId?: string, paneId?: string): string | null {
    const target = this.selectedChildrenByPane.get(paneKey(paneId))
    if (!target) return null
    if (parentSessionId !== undefined && target.parentSessionId !== parentSessionId) return null
    return target.childId
  }

  getOpenedChildId(paneId?: string): string | null {
    return this.openedChildrenByPane.get(paneKey(paneId))?.childId ?? null
  }

  getOpenedTarget(paneId?: string): SubagentChildViewTarget | undefined {
    return this.openedChildrenByPane.get(paneKey(paneId))
  }

  getVersion(): number {
    return this.version
  }

  subscribe(listener: Listener): () => void {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }

  clearAll(): void {
    this.runsByParent.clear()
    this.transcriptsByChild.clear()
    this.notificationsByParent.clear()
    this.selectedChildrenByPane.clear()
    this.openedChildrenByPane.clear()
    this.emit()
  }

  private emit(): void {
    this.version += 1
    for (const listener of this.listeners) listener()
  }

  private applyPendingNotifications(run: SubagentRun): SubagentRun {
    const notifications = this.notificationsByParent.get(run.parentSessionId)
    return notifications ? applyNotificationsToRun(run, [...notifications.values()]) : run
  }
}

function mergeManagementRun(previous: SubagentRun, next: SubagentRun): SubagentRun {
  const nextChildren = next.children.length > 0 ? next.children : previous.children
  const previousByKey = new Map(previous.children.map(child => [child.runId || child.id, child]))
  return {
    ...previous,
    status: next.children.length > 0 ? next.status : previous.status,
    asyncDir: next.asyncDir ?? previous.asyncDir,
    error: next.error ?? previous.error,
    children: nextChildren.map(child => {
      const prior = previousByKey.get(child.runId || child.id)
      return prior ? { ...prior, ...child, id: prior.id } : child
    }),
  }
}
function mergeConsultRun(previous: SubagentRun, next: SubagentRun): SubagentRun {
  const previousById = new Map(previous.children.map(child => [child.id, child]))
  return {
    ...next,
    children: next.children.map(child => {
      const previousChild = previousById.get(child.id)
      if (!previousChild) return child
      return {
        ...previousChild,
        ...child,
        currentTool: child.currentTool ?? previousChild.currentTool,
        currentPath: child.currentPath ?? previousChild.currentPath,
        inlineTranscript: mergeConsultTranscript(
          previousChild.inlineTranscript,
          child.inlineTranscript,
          previousChild.output,
        ),
      }
    }),
  }
}

function mergeConsultTranscript(
  previous: SubagentTranscript | undefined,
  next: SubagentTranscript | undefined,
  previousOutput: string | undefined,
): SubagentTranscript | undefined {
  if (!previous) return next
  if (!next) return previous

  const records = previous.records.filter(record => !isAssistantText(record, previousOutput))
  const keys = new Set(records.map(transcriptRecordKey))
  for (const record of next.records) {
    const key = transcriptRecordKey(record)
    if (keys.has(key)) continue
    keys.add(key)
    records.push(record)
  }

  return {
    source: next.source,
    records,
    warnings: [...new Set([...previous.warnings, ...next.warnings])],
  }
}

function isAssistantText(record: SubagentTranscript['records'][number], text: string | undefined): boolean {
  if (!text || record.kind !== 'message' || record.message.role !== 'assistant') return false
  if (!Array.isArray(record.message.content)) return record.message.content === text
  return record.message.content.some(block => {
    if (!block || typeof block !== 'object' || Array.isArray(block)) return false
    const value = block as Record<string, unknown>
    return value.type === 'text' && value.text === text
  })
}

function transcriptRecordKey(record: SubagentTranscript['records'][number]): string {
  if (record.kind === 'tool_start' || record.kind === 'tool_end') {
    return `${record.kind}:${record.toolCallId ?? ''}:${record.toolName ?? ''}`
  }
  return JSON.stringify(record)
}

function flattenNotifications(details: SubagentNotificationDetails): SubagentNotificationDetails[] {
  return [details, ...(details.others ?? []).flatMap(flattenNotifications)]
}

function applyNotificationsToRun(run: SubagentRun, notifications: SubagentNotificationDetails[]): SubagentRun {
  let changed = false
  const children = run.children.map(child => {
    const notification = notifications.find(candidate => matchesNotification(child, candidate.id))
    if (!notification) return child
    changed = true
    return {
      ...child,
      title: firstSubagentDisplayString(notification.description, child.title, child.agent) ?? 'Subagent',
      status: notificationStatus(notification.status),
      transcriptPath: notification.outputFile ?? child.transcriptPath,
      output: notification.resultPreview ?? child.output,
      error: notification.error ?? child.error,
    }
  })
  if (!changed) return run

  const direct = notifications.find(notification => notification.id === run.id)
  return {
    ...run,
    title: firstSubagentDisplayString(direct?.description, run.title, run.toolName) ?? 'Subagent',
    status: direct ? notificationStatus(direct.status) : statusFromChildren(children),
    children,
  }
}

function matchesNotification(child: SubagentChild, notificationId: string): boolean {
  return child.runId === notificationId || child.id === notificationId || child.id.startsWith(`${notificationId}:`)
}

function notificationStatus(status: string): SubagentStatus {
  const normalized = status.trim().toLowerCase()
  if (normalized === 'error' || normalized === 'failed') return 'failed'
  if (normalized === 'aborted' || normalized === 'stopped' || normalized === 'cancelled') return 'stopped'
  if (normalized === 'pending' || normalized === 'queued') return 'pending'
  if (normalized === 'running' || normalized === 'active') return 'running'
  if (normalized === 'paused') return 'paused'
  return 'completed'
}

function statusFromChildren(children: SubagentChild[]): SubagentStatus {
  if (children.some(child => child.status === 'running' || child.status === 'pending')) return 'running'
  if (children.some(child => child.status === 'failed')) return 'failed'
  if (children.some(child => child.status === 'paused')) return 'paused'
  if (children.some(child => child.status === 'stopped')) return 'stopped'
  return 'completed'
}

function canonicalPath(value: string | undefined): string {
  if (!value) return ''
  return value.replace(/\\/g, '/').replace(/\/+$/, '').toLowerCase()
}

export const subagentStore = new SubagentStore()
