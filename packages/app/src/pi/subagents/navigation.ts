import type { UiSession } from '../../types/session'
import { subagentStore } from './store'
import type { SubagentChild } from './types'

/** Normalize persisted paths for catalog matching; never use a path as a session id. */
export function canonicalSessionFile(value: string | undefined): string {
  if (!value) return ''
  return value.replace(/\\/g, '/').replace(/\/+$/, '').toLowerCase()
}

/** Find the catalog-owned session whose persisted file is the child's sessionFile. */
export function findChildSession(child: SubagentChild, sessions: readonly UiSession[]): UiSession | undefined {
  const childPath = canonicalSessionFile(child.sessionFile)
  if (!childPath) return undefined
  return sessions.find(session => canonicalSessionFile(session.path) === childPath)
}

export type OpenSubagentChildOptions = {
  child: SubagentChild
  parentSession: UiSession
  sessions: readonly UiSession[]
  /** Route a persisted catalog session when one actually exists. */
  navigateToSession: (sessionId: string, directory?: string) => void
  /** Route a virtual transcript while keeping the parent Pi session in the URL. */
  navigateToSubagent?: (parentSessionId: string, childId: string, directory?: string) => void
  /** Pane owning the virtual view; omitted only for legacy single-view callers. */
  paneId?: string
  onSelectSession?: (session: UiSession) => void
}

/**
 * Shared opener for TaskRenderer and sidebar entries. Only a catalog match may
 * become a persisted-session route. Artifact-only children stay on the parent
 * route and select the read-only virtual view.
 */
export function openSubagentChild({
  child,
  parentSession,
  sessions,
  navigateToSession,
  navigateToSubagent,
  paneId,
  onSelectSession,
}: OpenSubagentChildOptions): void {
  const realSession = findChildSession(child, sessions)
  if (realSession) {
    subagentStore.closeChild(paneId)
    onSelectSession?.(realSession)
    navigateToSession(realSession.id, realSession.directory)
    return
  }

  subagentStore.openChild(child.id, parentSession.id, paneId)
  onSelectSession?.(parentSession)
  if (navigateToSubagent) {
    navigateToSubagent(parentSession.id, child.id, parentSession.directory)
  } else {
    navigateToSession(parentSession.id, parentSession.directory)
  }
}
