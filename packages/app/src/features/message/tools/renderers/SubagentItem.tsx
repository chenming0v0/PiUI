import { memo } from 'react'
import { useSessionActiveEntry } from '../../../../store/activeSessionStore'
import { usePiBranchData, usePiSessionRuntimeState } from '../../../../pi/hooks/index.js'
import { OpenCodeTaskView, type OpenCodeTaskStatus } from './OpenCodeTaskView'
import type { PiSubagentItem } from '../piSubagentsPresentation'

export const SubagentItem = memo(function SubagentItem({ item, stateKey }: { item: PiSubagentItem; stateKey: string }) {
  const branch = usePiBranchData(item.sessionId ?? null)
  const runtime = usePiSessionRuntimeState(item.sessionId ?? null)
  const active = useSessionActiveEntry(item.sessionId ?? '')
  const childRunning = Boolean(branch?.checkpoint?.liveMessage || active || runtime?.isStreaming === true || runtime?.status === 'running' || runtime?.phase === 'running' || runtime?.phase === 'streaming')
  const status: OpenCodeTaskStatus = childRunning
    ? 'running'
    : item.status === 'pending' || item.status === 'running' || item.status === 'completed' || item.status === 'error' || item.status === 'interrupted'
      ? item.status
      : 'completed'
  return <OpenCodeTaskView
    partKey={stateKey}
    sessionId={item.sessionId}
    agentType={item.agent ?? 'general'}
    description={item.title}
    prompt={item.prompt}
    transcript={item.transcript}
    status={status}
    output={item.output}
    error={item.error}
  />
})
