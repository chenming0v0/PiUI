import { useCallback, useEffect, useRef, useSyncExternalStore } from 'react'
import { normalizeToForwardSlash, serverStorage } from '../utils'
import { STORAGE_KEY_LAST_DIRECTORY } from '../constants/storage'
import { useIsMobile } from './useIsMobile'

/**
 * Hash 路由，支持 directory 和虚拟 subagent 参数。
 * 格式: #/session/{sessionId}?dir={path}&subagent={childId} 或 #/?dir={path}
 *
 * 路由只保存父 Pi session 的真实 ID；subagent 是虚拟 transcript 的 UI ID，
 * 绝不作为 SessionManager 的 session ID 使用。
 */

export interface RouteState {
  sessionId: string | null
  directory: string | undefined
  subagentId: string | null
}

type Listener = () => void

const listeners = new Set<Listener>()
let routeSnapshot: RouteState | null = null
let isListening = false

function decodeParam(value: string): string {
  try {
    return decodeURIComponent(value)
  } catch {
    return value
  }
}

function parseHash(): RouteState {
  const hash = window.location.hash
  const [path, queryString] = hash.split('?')

  let directory: string | undefined
  let subagentId: string | null = null
  if (queryString) {
    const params = new URLSearchParams(queryString)
    const rawDirectory = params.get('dir')
    if (rawDirectory) directory = normalizeToForwardSlash(rawDirectory) || undefined
    const rawSubagent = params.get('subagent')
    if (rawSubagent) subagentId = rawSubagent || null
  }

  if (!directory) {
    const saved = serverStorage.get(STORAGE_KEY_LAST_DIRECTORY)
    if (saved) directory = saved
  }

  const sessionMatch = path.match(/^#\/session\/(.+)$/)
  if (sessionMatch) {
    return { sessionId: decodeParam(sessionMatch[1]), directory, subagentId }
  }

  return { sessionId: null, directory, subagentId: null }
}

function buildHash(sessionId: string | null, directory: string | undefined, subagentId: string | null = null): string {
  const path = sessionId ? `#/session/${encodeURIComponent(sessionId)}` : '#/'
  const params = new URLSearchParams()
  if (directory) params.set('dir', directory)
  if (sessionId && subagentId) params.set('subagent', subagentId)
  const query = params.toString()
  return query ? `${path}?${query}` : path
}

function isSameRoute(a: RouteState, b: RouteState): boolean {
  return a.sessionId === b.sessionId && a.directory === b.directory && a.subagentId === b.subagentId
}

function ensureSnapshot(): RouteState {
  if (typeof window === 'undefined') {
    return { sessionId: null, directory: undefined, subagentId: null }
  }
  if (routeSnapshot === null) routeSnapshot = parseHash()
  return routeSnapshot
}

function emitRoute(next: RouteState) {
  const prev = ensureSnapshot()
  if (isSameRoute(prev, next)) return
  routeSnapshot = next
  for (const listener of listeners) listener()
}

function syncRouteFromHash() {
  emitRoute(parseHash())
}

function ensureWindowListener() {
  if (typeof window === 'undefined' || isListening) return
  routeSnapshot = parseHash()
  window.addEventListener('hashchange', syncRouteFromHash)
  isListening = true
}

function subscribe(listener: Listener): () => void {
  ensureWindowListener()
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

function getSnapshot(): RouteState {
  ensureWindowListener()
  return ensureSnapshot()
}

export function useRouter() {
  const route = useSyncExternalStore(subscribe, getSnapshot, getSnapshot)

  // 移动端用 replaceState 导航，避免浏览器历史栈堆积会话路由。
  const isMobile = useIsMobile()
  const isMobileRef = useRef(isMobile)

  useEffect(() => {
    isMobileRef.current = isMobile
  }, [isMobile])

  const writeRoute = useCallback((next: RouteState, replace: boolean) => {
    const newHash = buildHash(next.sessionId, next.directory, next.subagentId)
    if (replace || isMobileRef.current) {
      window.history.replaceState(null, '', newHash)
    } else {
      window.location.hash = newHash
    }
    emitRoute(next)
  }, [])

  const navigateToSession = useCallback(
    (sessionId: string, directory?: string) => {
      const currentRoute = getSnapshot()
      const dir = directory !== undefined ? normalizeToForwardSlash(directory) || undefined : currentRoute.directory
      writeRoute({ sessionId, directory: dir, subagentId: null }, false)
    },
    [writeRoute],
  )

  const navigateToSubagent = useCallback(
    (parentSessionId: string, childId: string, directory?: string) => {
      const currentRoute = getSnapshot()
      const dir = directory !== undefined ? normalizeToForwardSlash(directory) || undefined : currentRoute.directory
      writeRoute({ sessionId: parentSessionId, directory: dir, subagentId: childId || null }, false)
    },
    [writeRoute],
  )

  const navigateHome = useCallback(() => {
    const currentRoute = getSnapshot()
    writeRoute({ sessionId: null, directory: currentRoute.directory, subagentId: null }, false)
  }, [writeRoute])

  const replaceSession = useCallback(
    (sessionId: string | null, directory?: string | null, subagentId: string | null = null) => {
      const currentRoute = getSnapshot()
      const dir =
        directory === null
          ? undefined
          : directory !== undefined
            ? normalizeToForwardSlash(directory) || undefined
            : currentRoute.directory
      writeRoute({ sessionId, directory: dir, subagentId: sessionId ? subagentId : null }, true)
    },
    [writeRoute],
  )

  const replaceSubagent = useCallback(
    (childId: string | null) => {
      const currentRoute = getSnapshot()
      writeRoute({ ...currentRoute, subagentId: childId || null }, true)
    },
    [writeRoute],
  )

  const setDirectory = useCallback(
    (directory: string | undefined) => {
      const normalized = directory ? normalizeToForwardSlash(directory) : undefined
      if (normalized) {
        serverStorage.set(STORAGE_KEY_LAST_DIRECTORY, normalized)
      } else {
        serverStorage.remove(STORAGE_KEY_LAST_DIRECTORY)
      }
      writeRoute({ sessionId: null, directory: normalized || undefined, subagentId: null }, false)
    },
    [writeRoute],
  )

  const replaceDirectory = useCallback(
    (directory: string | undefined) => {
      const currentRoute = getSnapshot()
      const normalized = directory ? normalizeToForwardSlash(directory) : undefined
      if (normalized) {
        serverStorage.set(STORAGE_KEY_LAST_DIRECTORY, normalized)
      } else {
        serverStorage.remove(STORAGE_KEY_LAST_DIRECTORY)
      }
      writeRoute(
        { sessionId: currentRoute.sessionId, directory: normalized || undefined, subagentId: currentRoute.subagentId },
        true,
      )
    },
    [writeRoute],
  )

  return {
    sessionId: route.sessionId,
    directory: route.directory,
    subagentId: route.subagentId,
    navigateToSession,
    navigateToSubagent,
    navigateHome,
    replaceSession,
    replaceSubagent,
    setDirectory,
    replaceDirectory,
  }
}
