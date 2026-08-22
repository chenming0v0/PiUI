import { memo } from 'react'
import type { ToolRendererProps } from '../types'
import { parsePiSubagentsPresentation } from '../piSubagentsPresentation'
import { SubagentItem } from './SubagentItem'

export const PiSubagentsRenderer = memo(function PiSubagentsRenderer({ execution, partKey }: ToolRendererProps) {
  const presentation = parsePiSubagentsPresentation(execution)
  if (!presentation) return null
  return <div className="min-w-0 space-y-1 py-1">{presentation.items.map(item => <SubagentItem key={item.id} item={item} stateKey={`message:${partKey}:pi-subagent:${item.id}`} />)}</div>
})
