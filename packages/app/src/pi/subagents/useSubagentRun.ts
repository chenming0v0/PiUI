import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react'
import type { PiToolExecution } from '../domain/index.js'
import { useLiveToolResult } from '../liveToolOutput'
import { readSubagentArtifact, type SubagentArtifactReadResult } from '../transport/index.js'
import { mergeSubagentStatus, normalizeSubagentExecution } from './normalize'
import { subagentStore, type SubagentTranscriptSnapshot } from './store'
import { parseSubagentTranscript, resolveSubagentArtifactPath } from './transcript'
import type { SubagentChild, SubagentRun, SubagentToolResultLike } from './types'

export type SubagentSettleState = { retries: number; transcriptSizes: Record<string, number> }

export function nextSubagentSettleState(
  run: SubagentRun,
  previous?: SubagentSettleState,
): {
  keepPolling: boolean
  state: SubagentSettleState
} {
  const state = previous ?? { retries: 0, transcriptSizes: {} }
  if (run.status === 'running' || run.status === 'pending') return { keepPolling: true, state }
  const currentSizes: Record<string, number> = {}
  let waiting = false
  let changed = false
  let hasSnapshot = false
  for (const child of run.children) {
    if (!child.sessionFile && !child.transcriptPath) continue
    const snapshot = subagentStore.getTranscript(child.id)
    if (!snapshot) {
      waiting = true
      continue
    }
    const size = snapshot.size
    hasSnapshot = true
    const key = child.id
    currentSizes[key] = size
    if (state.transcriptSizes[key] !== undefined && state.transcriptSizes[key] !== size) changed = true
  }
  const retries = state.retries + 1
  const nextState = { retries, transcriptSizes: currentSizes }
  return { keepPolling: changed || (hasSnapshot ? retries < 3 : waiting && retries < 5), state: nextState }
}
type ArtifactReader = (
  path: string,
  options?: { workspacePath?: string; offset?: number; maxBytes?: number },
  signal?: AbortSignal,
) => Promise<SubagentArtifactReadResult>

export type LoadedSubagentArtifact = SubagentArtifactReadResult & { content: string }

export async function readSubagentArtifactPages(
  path: string,
  workspacePath?: string,
  signal?: AbortSignal,
  read: ArtifactReader = readSubagentArtifact,
): Promise<LoadedSubagentArtifact> {
  let offset = 0
  let content = ''
  let latest: SubagentArtifactReadResult | undefined

  do {
    const options: { workspacePath?: string; offset?: number } = { offset }
    if (workspacePath) options.workspacePath = workspacePath
    latest = signal ? await read(path, options, signal) : await read(path, options)
    content += latest.content
    if (latest.complete) break
    if (latest.nextOffset <= offset) throw new Error(`Artifact reader did not advance for ${path}`)
    offset = latest.nextOffset
  } while (!signal?.aborted)

  if (!latest) throw new Error(`Artifact reader returned no data for ${path}`)
  return { ...latest, content, offset: 0 }
}

export async function refreshSubagentRun(
  run: SubagentRun,
  workspacePath?: string,
  signal?: AbortSignal,
  read: ArtifactReader = readSubagentArtifact,
): Promise<SubagentRun> {
  let refreshed = run

  if (run.asyncDir) {
    const statusPath = resolveSubagentArtifactPath(run.asyncDir, 'status.json')
    const statusArtifact = await readSubagentArtifactPages(statusPath, workspacePath, signal, read)
    const status = JSON.parse(statusArtifact.content) as unknown
    refreshed = mergeSubagentStatus(run, status)
  }

  const children = await Promise.all(
    refreshed.children.map(child =>
      refreshSubagentChildTranscript(
        { ...child, asyncDir: child.asyncDir ?? refreshed.asyncDir },
        workspacePath,
        signal,
        read,
      ),
    ),
  )

  return { ...refreshed, children }
}

export async function refreshSubagentChildTranscript(
  child: SubagentChild,
  workspacePath?: string,
  signal?: AbortSignal,
  read: ArtifactReader = readSubagentArtifact,
): Promise<SubagentChild> {
  const sourcePaths = [child.sessionFile, child.transcriptPath].filter(
    (value, index, values): value is string => Boolean(value) && values.indexOf(value) === index,
  )
  if (sourcePaths.length === 0) return child

  const basePath = child.asyncDir ?? workspacePath ?? ''
  const resolvedSessionFile = child.sessionFile ? resolveSubagentArtifactPath(basePath, child.sessionFile) : undefined
  const resolvedTranscriptPath = child.transcriptPath
    ? resolveSubagentArtifactPath(basePath, child.transcriptPath)
    : undefined
  for (const sourcePath of sourcePaths) {
    const path = sourcePath === child.sessionFile ? resolvedSessionFile! : resolvedTranscriptPath!
    let artifact: LoadedSubagentArtifact
    try {
      artifact = await readSubagentArtifactPages(path, workspacePath, signal, read)
    } catch {
      continue
    }
    const existing = subagentStore.getTranscript(child.id)
    const snapshot: SubagentTranscriptSnapshot =
      existing?.path === path && existing.size === artifact.size && existing.mtimeMs === artifact.mtimeMs
        ? existing
        : {
            path,
            size: artifact.size,
            mtimeMs: artifact.mtimeMs,
            transcript: parseSubagentTranscript(artifact.content),
          }
    subagentStore.setTranscript(child.id, snapshot)

    return sourcePath === child.sessionFile ? { ...child, sessionFile: path } : { ...child, transcriptPath: path }
  }
  return {
    ...child,
    ...(resolvedSessionFile ? { sessionFile: resolvedSessionFile } : {}),
    ...(resolvedTranscriptPath ? { transcriptPath: resolvedTranscriptPath } : {}),
  }
}

export function useSubagentRun(options: {
  execution: PiToolExecution
  parentSessionId: string
  workspacePath?: string
  pollIntervalMs?: number
}): { run: SubagentRun | null; error: string | null } {
  const storeVersion = useSubagentStoreVersion()
  const liveResult = useLiveToolResult(options.execution.call.id)
  const normalized = useMemo(
    () =>
      normalizeSubagentExecution({
        toolName: options.execution.call.name,
        toolCallId: options.execution.call.id,
        parentSessionId: options.parentSessionId,
        arguments: options.execution.call.arguments,
        result: options.execution.result as SubagentToolResultLike | undefined,
        liveResult: liveResult as SubagentToolResultLike | undefined,
      }),
    [liveResult, options.execution, options.parentSessionId],
  )
  const [refreshState, setRefreshState] = useState<{
    source: SubagentRun
    run: SubagentRun
    error: string | null
  } | null>(null)

  useEffect(() => {
    if (!normalized) return

    let cancelled = false
    let timer: ReturnType<typeof setTimeout> | undefined
    const controller = new AbortController()
    let current = normalized
    let terminalTranscriptRetries = 0
    subagentStore.upsertRun(current)

    const refresh = async () => {
      try {
        current = subagentStore.getRun(current.parentSessionId, current.id) ?? current
        current = await refreshSubagentRun(current, options.workspacePath, controller.signal)
        if (cancelled) return
        setRefreshState({ source: normalized, run: current, error: null })
        subagentStore.upsertRun(current)
      } catch (refreshError) {
        if (cancelled || controller.signal.aborted) return
        setRefreshState({
          source: normalized,
          run: current,
          error: refreshError instanceof Error ? refreshError.message : String(refreshError),
        })
      }

      const waitingForTerminalTranscript = current.children.some(
        child => (child.transcriptPath || child.sessionFile) && !subagentStore.getTranscript(child.id),
      )
      if (current.status === 'running' || current.status === 'pending') {
        terminalTranscriptRetries = 0
      } else if (waitingForTerminalTranscript) {
        terminalTranscriptRetries += 1
      }
      if (
        !cancelled &&
        (current.status === 'running' ||
          current.status === 'pending' ||
          (terminalTranscriptRetries < 5 && waitingForTerminalTranscript))
      ) {
        timer = setTimeout(refresh, options.pollIntervalMs ?? 1000)
      }
    }

    void refresh()
    return () => {
      cancelled = true
      controller.abort()
      if (timer) clearTimeout(timer)
    }
  }, [normalized, options.pollIntervalMs, options.workspacePath])

  const activeRefresh = normalized && refreshState?.source === normalized ? refreshState : undefined
  void storeVersion
  const storedRun = normalized ? subagentStore.getRun(normalized.parentSessionId, normalized.id) : undefined
  return {
    run: normalized ? (storedRun ?? activeRefresh?.run ?? normalized) : null,
    error: activeRefresh?.error ?? null,
  }
}

export function useSubagentStoreVersion(): number {
  return useSyncExternalStore(subagentStore.subscribe.bind(subagentStore), () => subagentStore.getVersion())
}

export function useSubagentTranscript(
  childId: string | undefined,
  workspacePath?: string,
  parentSessionId?: string,
): SubagentTranscriptSnapshot | undefined {
  useSubagentStoreVersion()
  const child = childId ? subagentStore.getChild(childId, parentSessionId) : undefined
  const childRef = useRef(child)
  useEffect(() => {
    childRef.current = child
  }, [child])
  const snapshot = childId ? subagentStore.getTranscript(childId) : undefined
  const inlineTranscript = child?.inlineTranscript

  useEffect(() => {
    const currentChild = childRef.current
    if (!currentChild || (!currentChild.sessionFile && !currentChild.transcriptPath)) return

    let cancelled = false
    let timer: ReturnType<typeof setTimeout> | undefined
    const controller = new AbortController()
    let attempts = 0
    const refresh = async () => {
      await refreshSubagentChildTranscript(currentChild, workspacePath, controller.signal)
      if (cancelled || controller.signal.aborted || subagentStore.getTranscript(currentChild.id)) return
      attempts += 1
      const keepPolling = currentChild.status === 'running' || currentChild.status === 'pending' || attempts < 5
      if (keepPolling) timer = setTimeout(refresh, 1000)
    }
    void refresh()
    return () => {
      cancelled = true
      controller.abort()
      if (timer) clearTimeout(timer)
    }
  }, [
    child?.asyncDir,
    child?.id,
    child?.parentSessionId,
    child?.sessionFile,
    child?.status,
    child?.transcriptPath,
    workspacePath,
    parentSessionId,
  ])

  if (snapshot) return snapshot
  if (childId && inlineTranscript && (inlineTranscript.records.length > 0 || inlineTranscript.warnings.length > 0)) {
    return {
      path: `inline:${childId}`,
      size: inlineTranscript.records.length,
      mtimeMs: 0,
      transcript: inlineTranscript,
    }
  }
  return undefined
}

export function useSelectedSubagentChildId(paneId?: string, parentSessionId?: string): string | null {
  useSubagentStoreVersion()
  return subagentStore.getSelectedChildId(parentSessionId, paneId)
}

export function useOpenedSubagentChildId(paneId?: string): string | null {
  useSubagentStoreVersion()
  return subagentStore.getOpenedChildId(paneId)
}
