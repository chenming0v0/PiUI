import { memo, useCallback } from 'react'
import { useTranslation } from 'react-i18next'
import { useSessionNavigation } from '../../../../contexts/SessionNavigationContext'
import type { ToolRendererProps } from '../types'
import { OpenCodeTaskView, TaskHeader as OpenCodeTaskHeader, type TaskHeaderProps } from './OpenCodeTaskView'

export const TaskRenderer = memo(function TaskRenderer({ execution, partKey, onFullscreenChange }: ToolRendererProps) {
  const { t } = useTranslation('message')
  const input = object(execution.call.arguments)
  const details = object(execution.result?.details)
  const output = execution.result?.content.filter(block => block.type === 'text').map(block => block.text).join('\n')
  return <OpenCodeTaskView
    partKey={partKey}
    sessionId={text(details?.sessionId)}
    agentType={text(input?.subagent_type) ?? 'general'}
    description={text(input?.description) ?? t('task.subtask')}
    prompt={text(input?.prompt)}
    status={!execution.result ? 'running' : execution.result.isError ? 'error' : 'completed'}
    output={output}
    error={execution.result?.isError ? output : undefined}
    onFullscreenChange={onFullscreenChange}
  />
})

export const TaskHeader = memo(function TaskHeader(props: Omit<TaskHeaderProps, 'onOpenSession'>) {
  const { navigateToSession, currentDirectory } = useSessionNavigation()
  const handleOpenSession = useCallback((event: React.MouseEvent) => {
    event.stopPropagation()
    if (props.sessionId) navigateToSession(props.sessionId, currentDirectory || undefined)
  }, [currentDirectory, navigateToSession, props.sessionId])
  return <OpenCodeTaskHeader {...props} onOpenSession={props.sessionId ? handleOpenSession : undefined} />
})

function object(value: unknown): Record<string, unknown> | undefined {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : undefined
}
function text(value: unknown): string | undefined {
  return typeof value === 'string' && value.trim() ? value : undefined
}
