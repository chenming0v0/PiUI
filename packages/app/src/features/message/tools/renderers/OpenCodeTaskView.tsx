import { memo, useCallback, useEffect, useRef, useState, type RefCallback } from 'react'
import { useTranslation } from 'react-i18next'
import { ContentBlock } from '../../../../components'
import { ChevronRightIcon, ExternalLinkIcon, StopIcon } from '../../../../components/Icons'
import { useDisclosureScrollLock, useResponsiveMaxHeight } from '../../../../hooks'
import { useSessionNavigation } from '../../../../contexts/SessionNavigationContext'
import { abortPiOperation, loadPiSessionData } from '../../../../pi/controllers/index.js'
import { usePiBranchData, usePiBranchError, usePiBranchLoading } from '../../../../pi/hooks/index.js'
import { adaptPiChildMessages, adaptPiChildTranscript } from '../piChildMessageAdapter'
import { formatToolName } from '../../../../utils/formatUtils'
import { useUiDisclosureState } from '../../../../utils/uiDisclosureState'
import { MessageExpandPanel, useMessageExpandRender } from '../../messageExpand'
import type { Message, TextPart, ToolPart } from '../../../../types/message'
import { isVisibleTextPart } from '../../../../types/message'

export type OpenCodeTaskStatus = 'pending' | 'running' | 'completed' | 'error' | 'interrupted'

export type OpenCodeTaskViewProps = {
  partKey: string
  sessionId?: string
  agentType: string
  description: string
  prompt?: string
  transcript?: unknown[]
  status: OpenCodeTaskStatus
  output?: string
  error?: string
  onFullscreenChange?: (isFullscreen: boolean) => void
}

export const OpenCodeTaskView = memo(function OpenCodeTaskView(props: OpenCodeTaskViewProps) {
  const { t } = useTranslation('message')
  const { onFullscreenChange } = props
  const { currentDirectory, navigateToSession } = useSessionNavigation()
  const [expanded, setExpanded] = useUiDisclosureState(`message:${props.partKey}:task-body`, props.status === 'running' || props.status === 'pending')
  const [isContentFullscreen, setIsContentFullscreen] = useState(false)
  const { rootRef, headerRef, withScrollLock } = useDisclosureScrollLock()
  const effectiveExpanded = expanded || isContentFullscreen
  const shouldRenderBody = useMessageExpandRender(effectiveExpanded)
  const isRunning = props.status === 'running' || props.status === 'pending'
  const childBranch = usePiBranchData(props.sessionId ?? null)
  const childLoading = usePiBranchLoading(props.sessionId ?? null)
  const childError = usePiBranchError(props.sessionId ?? null)
  const branchMessages = childBranch ? adaptPiChildMessages(props.sessionId ?? '', childBranch) : []
  const transcriptMessages = adaptPiChildTranscript(props.sessionId ?? '', props.transcript)
  const messages = branchMessages.length > 0 ? branchMessages : transcriptMessages

  useEffect(() => {
    if (!shouldRenderBody || !props.sessionId || childBranch || childLoading) return
    void loadPiSessionData(props.sessionId).catch(() => undefined)
  }, [childBranch, childLoading, props.sessionId, shouldRenderBody])

  const handleOpenSession = useCallback((event: React.MouseEvent) => {
    event.stopPropagation()
    if (props.sessionId) navigateToSession(props.sessionId, currentDirectory || undefined)
  }, [currentDirectory, navigateToSession, props.sessionId])

  const handleStop = useCallback((event: React.MouseEvent) => {
    event.stopPropagation()
    if (props.sessionId) void abortPiOperation(props.sessionId).catch(() => undefined)
  }, [props.sessionId])

  const handleFullscreenChange = useCallback((fullscreen: boolean) => {
    setIsContentFullscreen(fullscreen)
    onFullscreenChange?.(fullscreen)
  }, [onFullscreenChange])

  useEffect(() => {
    if (!isRunning) return
    const frame = requestAnimationFrame(() => setExpanded(true, { touched: false, respectUser: true }))
    return () => cancelAnimationFrame(frame)
  }, [isRunning, setExpanded])

  return (
    <div ref={rootRef} className="min-w-0">
      <div>
        <TaskHeader
          agentType={props.agentType}
          description={props.description}
          status={props.status}
          expanded={expanded}
          headerRef={headerRef}
          onToggle={() => withScrollLock(() => setExpanded(!expanded))}
          sessionId={props.sessionId}
          onStop={isRunning && props.sessionId ? handleStop : undefined}
          onOpenSession={props.sessionId ? handleOpenSession : undefined}
        />
        <MessageExpandPanel open={effectiveExpanded} innerClassName="overflow-hidden">
          {shouldRenderBody && (
            <div className="pt-2 space-y-3">
              {props.prompt && <div className="text-[length:var(--fs-xs)] text-text-500 leading-relaxed whitespace-nowrap overflow-hidden text-ellipsis">{props.prompt}</div>}
              {(props.sessionId || props.transcript) && <>{props.prompt && <hr className="border-border-200/30" />}<SubSessionMessages messages={messages} isLoading={Boolean(props.sessionId) && childLoading || (!childBranch && !props.transcript && !childError)} /></>}
              {props.status === 'completed' && props.output !== undefined && props.output !== null && <ContentBlock label={t('task.result')} stateKey={`message:${props.partKey}:task-result`} content={props.output} defaultCollapsed={true} onFullscreenChange={handleFullscreenChange} fullscreenId={`task:${props.sessionId ?? 'none'}:${props.partKey}:result`} />}
              {(props.status === 'error' || props.status === 'interrupted') && props.error !== undefined && <ContentBlock label={t('task.error')} stateKey={`message:${props.partKey}:task-error`} content={props.error} variant="error" onFullscreenChange={handleFullscreenChange} fullscreenId={`task:${props.sessionId ?? 'none'}:${props.partKey}:error`} />}
            </div>
          )}
        </MessageExpandPanel>
      </div>
    </div>
  )
})

export type TaskHeaderProps = {
  agentType: string
  description: string
  status: string
  expanded: boolean
  onToggle: () => void
  headerRef?: RefCallback<HTMLElement>
  sessionId?: string
  onStop?: (event: React.MouseEvent) => void
  onOpenSession?: (event: React.MouseEvent) => void
}

export const TaskHeader = memo(function TaskHeader({ agentType, description, status, expanded, onToggle, headerRef, sessionId, onStop, onOpenSession }: TaskHeaderProps) {
  const { t } = useTranslation('message')
  const isRunning = status === 'running' || status === 'pending'
  const isError = status === 'error' || status === 'interrupted'
  const isCompleted = status === 'completed'
  const agentBadgeClass = `shrink-0 px-1.5 py-0.5 text-[length:var(--fs-xxs)] font-medium rounded-xs ${isRunning ? 'bg-accent-main-100/20 text-accent-main-100' : isError ? 'bg-danger-100/20 text-danger-100' : isCompleted ? 'bg-accent-secondary-100/20 text-accent-secondary-100' : 'bg-bg-300 text-text-300'}`
  return (
    <div ref={headerRef} className="flex items-center gap-2 py-1 group">
      <button type="button" onClick={onToggle} aria-expanded={expanded} aria-label={expanded ? t('showLess') : t('showMore')} title={expanded ? t('showLess') : t('showMore')} className="flex h-5 w-5 flex-shrink-0 items-center justify-center rounded-sm text-text-400 transition-colors hover:bg-bg-200/70 hover:text-text-100 bg-transparent border-none p-0"><span className={`text-text-400 transition-transform ${expanded ? 'rotate-90' : ''}`}><ChevronRightIcon size={12} /></span></button>
      {sessionId ? <button type="button" onClick={onOpenSession} className={`${agentBadgeClass} border-none transition-opacity hover:opacity-80`} title={t('task.openSession')}>{agentType}</button> : <span className={agentBadgeClass}>{agentType}</span>}
      <button type="button" onClick={onToggle} aria-expanded={expanded} className="group/title flex min-w-0 flex-1 self-stretch items-center text-left bg-transparent border-none p-0" title={expanded ? t('showLess') : t('showMore')}><span className="min-w-0 truncate text-[length:var(--fs-sm)] text-text-300 group-hover/title:text-text-100">{description}</span></button>
      {onStop && <button type="button" onClick={onStop} aria-label={t('task.stop')} className="flex-shrink-0 w-[18px] h-[18px] p-0 flex items-center justify-center text-text-400 hover:text-danger-100 hover:bg-danger-100/10 rounded-sm transition-colors active:scale-90 bg-transparent border-none" title={t('task.stop')}><StopIcon size={10} /></button>}
      {sessionId && <button type="button" onClick={onOpenSession} aria-label={t('task.openSession')} className="flex-shrink-0 p-1 text-text-500 hover:text-accent-main-100 transition-all bg-transparent border-none" title={t('task.openSession')}><ExternalLinkIcon size={12} /></button>}
    </div>
  )
})

const SubSessionMessages = memo(function SubSessionMessages({ messages, isLoading }: { messages: Message[]; isLoading: boolean }) {
  const { t } = useTranslation('message')
  const scrollRef = useRef<HTMLDivElement>(null)
  const isAtBottomRef = useRef(true)
  const maxHeight = useResponsiveMaxHeight(0.25, 120, 240)
  useEffect(() => {
    const element = scrollRef.current
    if (element && isAtBottomRef.current) element.scrollTop = element.scrollHeight
  }, [messages])
  const visible = messages.filter(message => message.parts.some(part => { if (part.type === 'text') return isVisibleTextPart(part); if (part.type === 'tool') return true; if (part.type === 'reasoning') return true; return false }))
  if (isLoading && messages.length === 0) return <MessageSkeleton />
  if (visible.length === 0) return <div className="text-[length:var(--fs-sm)] text-text-500 italic py-2">{t('task.waitingForResponse')}</div>
  return <div className="rounded-md bg-bg-100/50 border border-border-200/30 overflow-hidden"><div ref={scrollRef} onScroll={event => { const element = event.currentTarget; isAtBottomRef.current = element.scrollHeight - element.scrollTop - element.clientHeight < 60 }} className="overflow-y-auto custom-scrollbar px-3 py-2 space-y-2" style={{ maxHeight }}>{visible.map((message, index) => <MessageItem key={message.info.id} message={message} isLast={index === visible.length - 1} />)}</div></div>
})

const MessageItem = memo(function MessageItem({ message, isLast }: { message: Message; isLast: boolean }) {
  const text = message.parts.filter((part): part is TextPart => part.type === 'text' && !!part.text.trim()).map(part => part.text).join('\n').trim()
  const tools = message.parts.filter((part): part is ToolPart => part.type === 'tool')
  if (message.info.role === 'user') return <div className="flex justify-end"><div className="max-w-[85%] px-2.5 py-1.5 rounded-md bg-bg-300 text-text-100 text-[length:var(--fs-xs)] whitespace-pre-wrap break-words">{text}</div></div>
  return <div className="space-y-1.5">{text && <div className="text-[length:var(--fs-xs)] text-text-200 leading-relaxed whitespace-pre-wrap">{text.length > 500 && !isLast ? `${text.slice(0, 500)}...` : text}</div>}{tools.length > 0 && <div className="flex flex-wrap gap-1">{tools.map((tool, index) => <ToolBadge key={index} tool={tool} />)}</div>}</div>
})

const ToolBadge = memo(function ToolBadge({ tool }: { tool: ToolPart }) {
  const running = tool.state.status === 'running' || tool.state.status === 'pending'
  const error = tool.state.status === 'error'
  const title = tool.state.title || formatToolName(tool.tool)
  return <span className={`inline-flex items-center gap-1 px-1.5 py-0.5 rounded-xs text-[length:var(--fs-xxs)] font-mono ${running ? 'bg-accent-main-100/10 text-accent-main-100' : error ? 'bg-danger-100/10 text-danger-100' : 'bg-bg-200 text-text-400'}`}>{running && <span className="w-1 h-1 rounded-full bg-current animate-pulse" />}{title.length > 30 ? `${title.slice(0, 30)}...` : title}</span>
})

function MessageSkeleton() {
  return <div className="rounded-md bg-bg-100/50 border border-border-200/30 p-3 space-y-2"><div className="h-3 bg-bg-300/50 rounded animate-pulse w-3/4" /><div className="h-3 bg-bg-300/50 rounded animate-pulse w-1/2" /><div className="h-3 bg-bg-300/50 rounded animate-pulse w-2/3" /></div>
}




