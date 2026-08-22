import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import i18n from '../i18n'
import type { UiSession } from '../types/session'
import { createPiSession, loadPiSessions, deletePiSession } from '../pi/controllers/index.js'
import { listAllPiChildSessions } from '../pi/transport/index.js'
import { childSessionStore, useChildSessionRecords } from '../pi/childSessionStore.js'
import { filterPiSessionList, linkPiSessionForks, piSessionInfoToUiSession } from '../pi/nativeSessionListModel'
import { trackPiSession } from '../pi/piSessionIndex'
import { pinnedSessionsStore } from '../store/pinnedSessionsStore'
import { paneLayoutStore } from '../store/paneLayoutStore'
import { activeSessionStore } from '../store/activeSessionStore'
import { useDirectory } from './useDirectory'
import { resolveWorkspacePath } from '../pi/workspaces.js'
import { sessionErrorHandler } from '../utils'
import { clearSessionRuntimeState } from '../utils/sessionLifecycle'
import { SessionContext, type SessionContextValue } from './SessionContext.shared'

function mergeChildRelations(sessions: UiSession[], records: ReturnType<typeof childSessionStore.getSnapshot>): UiSession[] {
  const relationById = new Map(records.map(record => [record.sessionId, record]))
  const merged = sessions.map(session => {
    const relation = relationById.get(session.id)
    if (!relation) return session
    return {
      ...session,
      parentSessionId: relation.parentSessionId,
      childAgentId: relation.agentId,
      childKind: relation.kind ?? 'retained',
      childReadOnly: relation.capabilities?.prompt === false,
      title: relation.title?.trim() || session.title,
    }
  })
  const existingIds = new Set(merged.map(session => session.id))
  for (const relation of records) {
    if (existingIds.has(relation.sessionId)) continue
    const createdAt = Date.parse(relation.createdAt)
    const timestamp = Number.isFinite(createdAt) ? createdAt : Date.now()
    merged.push({
      id: relation.sessionId,
      directory: relation.cwd,
      title: relation.title?.trim() || relation.agentId,
      createdAt: timestamp,
      updatedAt: timestamp,
      path: relation.sessionFile,
      parentSessionId: relation.parentSessionId,
      childAgentId: relation.agentId,
      childKind: relation.kind ?? 'retained',
      childReadOnly: relation.capabilities?.prompt === false,
    })
  }
  return merged
}

export function SessionProvider({ children }: { children: ReactNode }) {
  const { currentDirectory } = useDirectory()
  const [sessions, setSessions] = useState<UiSession[]>([])
  const [isLoading, setIsLoading] = useState(true)
  const childRecords = useChildSessionRecords()
  const [search, setSearch] = useState('')
  const requestIdRef = useRef(0)
  const allSessionsRef = useRef<UiSession[]>([])
  const nativeSessionsRef = useRef<UiSession[]>([])
  const searchRef = useRef('')
  const retryTimerRef = useRef<number | null>(null)
  const fetchSessionsRef = useRef<(retryAttempt?: number) => Promise<void>>(() => Promise.resolve())
  // ── 事件刷新合并 ──
  // piui:sessions-changed 在会话生命周期/事件流重连时可能高频触发，每个订阅者
  // 各自全量拉取会形成请求风暴（侧边栏抽搐）。防抖窗口内合并为一次；
  // 请求进行中再来变更则在完成后补刷一次（尾合并，避免丢最后一次变化）。
  const fetchTimerRef = useRef<number | null>(null)
  const fetchInFlightRef = useRef(false)
  const fetchQueuedRef = useRef(false)
  // 本地创建但还没落盘的会话：pi 要等首个条目才写文件，磁盘扫描在这之前
  // 看不到它们。挂起期内刷新列表时保留，落盘或超时后交给磁盘数据。
  const pendingRef = useRef(new Map<string, number>())
  const PENDING_TTL_MS = 60_000

  // 始终拉全局列表：activeSessionStore（活跃 tab）需要跨工作区解析任意活跃
  // session 的 id/directory，标题/目录展示也要全局；“按当前工作区过滤显示”
  // 是显示层的事（SidePanel 自己做），这里不感知目录。
  const fetchSessions = useCallback(async (retryAttempt = 0) => {
    if (fetchInFlightRef.current) {
      // 上一次还没结束：合并到完成后补刷（尾合并）
      fetchQueuedRef.current = true
      return
    }
    fetchInFlightRef.current = true
    const requestId = ++requestIdRef.current
    setIsLoading(true)
    try {
      const nativeSessions = await loadPiSessions()
      const mapped = nativeSessions.map(piSessionInfoToUiSession).filter((session): session is UiSession => session !== null)
      const onDisk = new Set(mapped.map(session => session.id))
      const now = Date.now()
      for (const [id, since] of pendingRef.current) {
        if (onDisk.has(id) || now - since > PENDING_TTL_MS) pendingRef.current.delete(id)
      }
      const pending = nativeSessionsRef.current.filter(session => pendingRef.current.has(session.id))
      nativeSessionsRef.current = [...pending, ...mapped]
      const next = linkPiSessionForks(mergeChildRelations(nativeSessionsRef.current, childSessionStore.getSnapshot()))
      if (requestId !== requestIdRef.current) return
      allSessionsRef.current = next
      activeSessionStore.syncPiSummaries(next.map(session => ({
        id: session.id,
        title: session.title,
        directory: session.directory,
      })))
      setSessions(filterPiSessionList(next, searchRef.current))
      void listAllPiChildSessions().then(records => childSessionStore.replace(records)).catch(() => undefined)
    } catch (error) {
      if (requestId !== requestIdRef.current) return
      if (retryAttempt < 3) {
        if (retryTimerRef.current) clearTimeout(retryTimerRef.current)
        retryTimerRef.current = window.setTimeout(() => {
          if (requestId !== requestIdRef.current) return
          void fetchSessionsRef.current(retryAttempt + 1)
        }, [500, 1500, 3000][retryAttempt])
      } else {
        allSessionsRef.current = []
        setSessions([])
      }
      sessionErrorHandler('fetch sessions', error)
    } finally {
      fetchInFlightRef.current = false
      if (requestId === requestIdRef.current) {
        setIsLoading(false)
        if (fetchQueuedRef.current) {
          fetchQueuedRef.current = false
          void fetchSessionsRef.current()
        }
      }
    }
  }, [])

  // 事件驱动刷新：防抖合并（300ms 窗口内多事件只拉一次）
  const scheduleFetch = useCallback(() => {
    if (fetchTimerRef.current !== null) return
    fetchTimerRef.current = window.setTimeout(() => {
      fetchTimerRef.current = null
      void fetchSessionsRef.current()
    }, 300)
  }, [])

  useEffect(() => {
    fetchSessionsRef.current = fetchSessions
  }, [fetchSessions])

  // 初始加载会话
  useEffect(() => {
    void fetchSessions()
    return () => {
      if (retryTimerRef.current) clearTimeout(retryTimerRef.current)
    }
  }, [fetchSessions])
  useEffect(() => {
    searchRef.current = search
    setSessions(filterPiSessionList(allSessionsRef.current, search))
  }, [search])
  useEffect(() => {
    const rootsAndForks = allSessionsRef.current.filter(session => !session.childAgentId)
    const nativeSessions = nativeSessionsRef.current.length > 0 ? nativeSessionsRef.current : rootsAndForks
    const next = linkPiSessionForks(mergeChildRelations(nativeSessions, childRecords))
    allSessionsRef.current = next
    setSessions(filterPiSessionList(next, searchRef.current))
  }, [childRecords])

  useEffect(() => {
    window.addEventListener('piui:sessions-changed', scheduleFetch)
    return () => {
      window.removeEventListener('piui:sessions-changed', scheduleFetch)
      if (fetchTimerRef.current !== null) {
        clearTimeout(fetchTimerRef.current)
        fetchTimerRef.current = null
      }
    }
  }, [scheduleFetch])

  const refresh = useCallback(() => fetchSessions(), [fetchSessions])
  const loadMore = useCallback(async () => {}, [])

  const registerSession = useCallback((session: UiSession) => {
    pendingRef.current.set(session.id, Date.now())
    nativeSessionsRef.current = [session, ...nativeSessionsRef.current.filter(item => item.id !== session.id)]
    allSessionsRef.current = mergeChildRelations(nativeSessionsRef.current, childSessionStore.getSnapshot())
    setSessions(filterPiSessionList(allSessionsRef.current, searchRef.current))
    // 落盘广播丢失（消息发送失败、worker 崩了）时，靠延迟对账把幽灵
    // 条目清出列表
    window.setTimeout(() => {
      window.dispatchEvent(new CustomEvent('piui:sessions-changed'))
    }, 15_000)
  }, [])

  const createSession = useCallback(async (title?: string) => {
    // 全局（未选目录）时落到服务器默认工作区（桌面安装目录）
    const directory = currentDirectory?.trim() || (await resolveWorkspacePath()) || ''
    if (!directory) throw new Error('Choose a project directory before creating a session')
    const created = await createPiSession(directory)
    const now = Date.now()
    const session: UiSession = {
      id: created.sessionId,
      directory,
      title: title?.trim() || i18n.t('chat:sidebar.newChat'),
      createdAt: now,
      updatedAt: now,
    }
    trackPiSession(created.sessionId, directory)
    registerSession(session)
    return session
  }, [currentDirectory, registerSession])

  const deleteSession = useCallback(async (id: string) => {
    const session = allSessionsRef.current.find(item => item.id === id)
    if (!session?.path || !session.directory) throw new Error('Pi session file is unavailable')
    await deletePiSession(session.directory, session.path)
    pinnedSessionsStore.unpin(id)
    clearSessionRuntimeState(id)
    paneLayoutStore.clearSession(id)
    pendingRef.current.delete(id)
    nativeSessionsRef.current = nativeSessionsRef.current.filter(item => item.id !== id)
    allSessionsRef.current = mergeChildRelations(nativeSessionsRef.current, childSessionStore.getSnapshot())
    setSessions(filterPiSessionList(allSessionsRef.current, search))
    // 广播删除：其他列表消费者（useSessions 等独立实例）不共享本 context
    // 的状态，需要事件触发重拉，否则删除后它们的列表一直显示旧数据。
    window.dispatchEvent(new CustomEvent('piui:sessions-changed'))
  }, [search])

  const childrenByParent = useMemo(() => {
    const result = new Map<string, UiSession[]>()
    for (const session of sessions) if (session.parentSessionId) {
      const list = result.get(session.parentSessionId) ?? []
      list.push(session); result.set(session.parentSessionId, list)
    }
    return result
  }, [sessions])

  const value = useMemo<SessionContextValue>(() => ({
    sessions,
    isLoading,
    isLoadingMore: false,
    hasMore: false,
    search,
    setSearch,
    refresh,
    loadMore,
    createSession,
    registerSession,
    deleteSession,
    childrenByParent,
  }), [sessions, isLoading, search, refresh, loadMore, createSession, registerSession, deleteSession, childrenByParent])

  return <SessionContext.Provider value={value}>{children}</SessionContext.Provider>
}
