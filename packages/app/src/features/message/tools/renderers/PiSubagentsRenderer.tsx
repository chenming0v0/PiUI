import { memo } from 'react'
import type { ToolRendererProps } from '../types'
import { parsePiSubagentsPresentation } from '../piSubagentsPresentation'
import { SubagentItem } from './SubagentItem'
import { useLiveToolPresentation, mergeLiveToolPresentation } from '../../../../pi/liveToolPresentation'

export const PiSubagentsRenderer = memo(function PiSubagentsRenderer({ execution, partKey }: ToolRendererProps) {
  const livePresentation = useLiveToolPresentation(execution.call.id)
  const effectiveExecution = mergeLiveToolPresentation(execution, livePresentation)
  const presentation = parsePiSubagentsPresentation(effectiveExecution)
  if (!presentation) return null
  return <div className="min-w-0 space-y-1 py-1">{presentation.items.map(item => <SubagentItem key={item.id} item={item} stateKey={`message:${partKey}:pi-subagent:${item.id}`} />)}</div>
})
