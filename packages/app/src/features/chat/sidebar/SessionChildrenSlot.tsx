import { useMemo, useContext } from 'react'
import { useTranslation } from 'react-i18next'
import type { UiSession } from '../../../types/session'
import { useInputCapabilities } from '../../../hooks/useInputCapabilities'
import { SessionListItem } from '../../sessions'
import { flattenSessionHierarchy } from '../../../pi/sessionHierarchy'
import { subagentStore } from '../../../pi/subagents/store'
import { openSubagentChild } from '../../../pi/subagents/navigation'
import { subagentChildLabel } from '../../../pi/subagents/normalize'
import { SessionContext } from '../../../contexts/SessionContext.shared'
import { useSessionNavigation } from '../../../contexts/SessionNavigationContext'
import { useSubagentStoreVersion } from '../../../pi/subagents/useSubagentRun'
import type { SubagentChild } from '../../../pi/subagents/types'

interface SessionChildrenSlotProps {
  parentSession: UiSession
  selectedSessionId: string | null
  fetchAll?: boolean
  children?: UiSession[]
  childrenByParent?: Map<string, UiSession[]>
  onSelect: (session: UiSession) => void
  onDeleteSelected?: () => void
  isEditMode?: boolean
  selectedSessionIds?: Set<string>
  onToggleSessionSelection?: (sessionId: string, options?: { shiftKey?: boolean }) => void
}

export function SessionChildrenSlot({
  parentSession,
  children = [],
  childrenByParent,
  selectedSessionId,
  onSelect,
  isEditMode = false,
  selectedSessionIds,
  onToggleSessionSelection,
}: SessionChildrenSlotProps) {
  const { preferTouchUi } = useInputCapabilities()
  const { t } = useTranslation('message')
  const subagentStoreVersion = useSubagentStoreVersion()
  const { openSubagentChild: openChildFromNavigation, closeSubagentChild, paneId } = useSessionNavigation()
  const sessionContext = useContext(SessionContext)
  const sessions = sessionContext?.sessions ?? []
  const rows = useMemo(
    () => flattenSessionHierarchy(parentSession.id, children, childrenByParent),
    [parentSession.id, children, childrenByParent],
  )
  const virtualChildren = useMemo(() => {
    void subagentStoreVersion
    return subagentStore.getVirtualChildren(
      parentSession.id,
      rows.flatMap(row => (row.session.path ? [row.session.path] : [])),
    )
  }, [parentSession.id, rows, subagentStoreVersion])
  if (rows.length === 0 && virtualChildren.length === 0) return null

  return (
    <div className="ml-3">
      {rows.map((row, index) => {
        const isChecked = selectedSessionIds?.has(row.session.id) ?? false
        const previous = rows[index - 1]
        const next = rows[index + 1]
        const prevChecked =
          isEditMode &&
          previous?.visualDepth === row.visualDepth &&
          (selectedSessionIds?.has(previous.session.id) ?? false)
        const nextChecked =
          isEditMode && next?.visualDepth === row.visualDepth && (selectedSessionIds?.has(next.session.id) ?? false)
        const hierarchyTitle = row.truncated
          ? `Fork depth ${row.depth}; deeper descendants hidden`
          : row.depth > row.visualDepth
            ? `Fork depth ${row.depth}`
            : undefined

        return (
          <div
            key={row.session.id}
            data-fork-depth={row.depth}
            title={hierarchyTitle}
            style={{ marginInlineStart: `${row.visualDepth * 12}px` }}
          >
            <SessionListItem
              session={row.session}
              isSelected={row.session.id === selectedSessionId}
              onSelect={() => {
                closeSubagentChild?.()
                onSelect(row.session)
              }}
              onRename={() => undefined}
              onDelete={() => undefined}
              preferTouchUi={preferTouchUi}
              density="minimal"
              showDirectory={false}
              isEditMode={isEditMode}
              isChecked={isChecked}
              checkedPrev={prevChecked}
              checkedNext={nextChecked}
              onToggleCheck={
                onToggleSessionSelection ? options => onToggleSessionSelection(row.session.id, options) : undefined
              }
            />
          </div>
        )
      })}
      {!isEditMode &&
        virtualChildren.map(child => {
          const session = virtualSession(parentSession, child)
          return (
            <div key={child.id} data-virtual-subagent="true">
              <SessionListItem
                session={session}
                isSelected={subagentStore.getSelectedChildId(parentSession.id, paneId) === child.id}
                onSelect={() => {
                  if (openChildFromNavigation) {
                    // Let the sidebar's normal selection path close an overlay on mobile;
                    // the shared opener immediately restores the child route afterward.
                    onSelect(parentSession)
                    openChildFromNavigation(child)
                    return
                  }
                  openSubagentChild({
                    child,
                    parentSession,
                    sessions,
                    paneId,
                    navigateToSession: (sessionId, directory) => {
                      const target = sessions.find(session => session.id === sessionId)
                      onSelect(target ?? parentSession)
                      void directory
                    },
                  })
                }}
                onRename={() => undefined}
                onDelete={() => undefined}
                preferTouchUi={preferTouchUi}
                density="minimal"
                showDirectory={false}
                readOnly
                statusOverride={statusOverride(child, t)}
              />
            </div>
          )
        })}
    </div>
  )
}

function virtualSession(parent: UiSession, child: SubagentChild): UiSession {
  const updatedAt = child.lastActivityAt ?? parent.updatedAt
  return {
    id: child.id,
    directory: parent.directory,
    title: subagentChildLabel(child),
    firstMessage: subagentChildLabel(child),
    createdAt: updatedAt,
    updatedAt,
    path: child.sessionFile,
    parentSessionPath: parent.path,
  }
}

function statusOverride(child: SubagentChild, t: (key: string) => string) {
  if (child.status === 'failed') return { dot: 'bg-danger-100', label: t('task.status.failed'), pulse: false }
  if (child.status === 'paused') return { dot: 'bg-warning-100', label: t('task.status.paused'), pulse: false }
  if (child.status === 'completed')
    return { dot: 'bg-accent-secondary-100', label: t('task.status.completed'), pulse: false }
  if (child.status === 'stopped') return { dot: 'bg-text-500', label: t('task.status.stopped'), pulse: false }
  return { dot: 'bg-success-100', label: t(`task.status.${child.status}`), pulse: true }
}
