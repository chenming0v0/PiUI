// ============================================
// SessionNavigationContext
// ============================================

import { createContext, useContext } from 'react'
import type { UiSession } from '../types/session'
import type { SubagentChild } from '../pi/subagents/types'

export interface SessionNavigationContextValue {
  /** Navigate to a catalog-owned persisted session. */
  navigateToSession: (sessionId: string, directory?: string) => void
  /** Current pane / view session. */
  currentSessionId?: string | null
  /** Current pane / view directory. */
  currentDirectory?: string
  /** Owning pane for pane-local virtual transcript state. */
  paneId?: string
  /** Session catalog used to resolve a child sessionFile to its real id. */
  sessions?: readonly UiSession[]
  /** Shared child opener used by task cards and sidebar entries. */
  openSubagentChild?: (child: SubagentChild) => void
  /** Close the current virtual child and return to its parent session. */
  closeSubagentChild?: () => void
}

function defaultNavigateToSession(sessionId: string, directory?: string) {
  const hash = directory ? `#/session/${sessionId}?dir=${encodeURIComponent(directory)}` : `#/session/${sessionId}`
  window.location.hash = hash
}

export const SessionNavigationContext = createContext<SessionNavigationContextValue>({
  navigateToSession: defaultNavigateToSession,
  currentSessionId: null,
  currentDirectory: undefined,
})

export function useSessionNavigation(): SessionNavigationContextValue {
  return useContext(SessionNavigationContext)
}
