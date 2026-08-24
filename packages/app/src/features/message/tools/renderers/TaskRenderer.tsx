import { memo, useState, useCallback, useEffect, useMemo, useRef, type RefCallback } from 'react'
import { useTranslation } from 'react-i18next'
import { ContentBlock } from '../../../../components'
import { ChevronRightIcon, ExternalLinkIcon, StopIcon } from '../../../../components/Icons'
import { useDisclosureScrollLock } from '../../../../hooks'
import { useSessionNavigation } from '../../../../contexts/SessionNavigationContext'
import { abortPiOperation, loadPiSessionData } from '../../../../pi/controllers/index.js'
import { usePiBranchData, usePiBranchError, usePiBranchLoading } from '../../../../pi/hooks/index.js'
import { selectPiTimelineItemsCached } from '../../../../pi/selectors/timelineCache.js'
import { piEventStream } from '../../../../pi/eventStream.js'
import { useUiDisclosureState } from '../../../../utils/uiDisclosureState'
import type { ToolRendererProps } from '../types'
import { MessageExpandPanel, useMessageExpandRender } from '../../messageExpand'
import type { PiAssistantMessageItem, PiTimelineItem } from '../../../../pi/domain/index.js'

// ============================================
// Task Tool Renderer (子 agent)
//
// 设计原则：
// 1. 渐进式展开 - 默认显示摘要，点击展开详情
// 2. 视觉层次 - 左侧缩进线区分嵌套层级
// 3. 状态优先 - 运行中/完成/错误状态一目了然
// 4. 按需交互 - 输入框只在需要时显示
// ============================================

export const TaskRenderer = memo(function TaskRenderer({ execution, partKey, onFullscreenChange }: ToolRendererProps) {
  const { t } = useTranslation('message')
  const isRunning = !execution.result
  const isCompleted = Boolean(execution.result && !execution.result.isError)
  const isError = Boolean(execution.result?.isError)
  const [expanded, setExpanded] = useUiDisclosureState(
    `message:${partKey}:task-body`,
    isRunning,
  )
  const [isContentFullscreen, setIsContentFullscreen] = useState(false)
  const { rootRef, headerRef, withScrollLock } = useDisclosureScrollLock()
  const effectiveExpanded = expanded || isContentFullscreen
  const shouldRenderBody = useMessageExpandRender(effectiveExpanded)

  // 从 input 中提取任务信息
  const input = execution.call.arguments as Record<string, unknown> | undefined
  const description = (input?.description as string) || t('task.subtask')
  const prompt = (input?.prompt as string) || ''
  const agentType = (input?.subagent_type as string) || 'general'

  // 获取子 session ID —— 只信任 metadata.sessionId，它是后端为这个 tool call 精确设置的
  const metadata = execution.result?.details && typeof execution.result.details === 'object' && !Array.isArray(execution.result.details)
    ? execution.result.details as Record<string, unknown>
    : undefined
  const targetSessionId = metadata?.sessionId as string | undefined

  const resultOutput = execution.result
    ? execution.result.content
        .filter((block): block is Extract<typeof block, { type: 'text' }> => block.type === 'text')
        .map(block => block.text)
        .join('\n')
    : undefined

  const handleContentFullscreenChange = useCallback(
    (isFullscreen: boolean) => {
      setIsContentFullscreen(isFullscreen)
      onFullscreenChange?.(isFullscreen)
    },
    [onFullscreenChange],
  )

  // Stop handler
  const handleStop = useCallback(
    (e: React.MouseEvent) => {
      e.stopPropagation()
      if (!targetSessionId) return
      void abortPiOperation(targetSessionId).catch(() => undefined)
    },
    [targetSessionId],
  )

  // 运行时自动展开
  useEffect(() => {
    let frameId: number | null = null

    if (isRunning) {
      frameId = requestAnimationFrame(() => {
        setExpanded(true, { touched: false, respectUser: true })
      })
    }

    return () => {
      if (frameId !== null) cancelAnimationFrame(frameId)
    }
  }, [isRunning, setExpanded])

  return (
    <div ref={rootRef} className="min-w-0">
      <div>
        {/* Header */}
        <TaskHeader
          agentType={agentType}
          description={description}
          status={isRunning ? 'running' : isError ? 'error' : 'completed'}
          expanded={expanded}
          headerRef={headerRef}
          onToggle={() => withScrollLock(() => setExpanded(!expanded))}
          sessionId={targetSessionId}
          onStop={isRunning ? handleStop : undefined}
        />

        {/* Body */}
        <MessageExpandPanel open={effectiveExpanded} innerClassName="overflow-hidden">
          {shouldRenderBody && (
            <div className="pt-2 space-y-3">
              {/* Prompt */}
              {prompt && (
                <div className="text-[length:var(--fs-xs)] text-text-500 leading-relaxed whitespace-nowrap overflow-hidden text-ellipsis">
                  {prompt}
                </div>
              )}

              {/* 真实子会话内容：按 task 返回的精确 sessionId 读取 Pi 原生 branch */}
              {targetSessionId && (
                <SubSessionView sessionId={targetSessionId} isParentRunning={isRunning} />
              )}

              {/* 完成时的输出 */}
              {isCompleted && resultOutput !== undefined && resultOutput !== '' && (
                <ContentBlock
                  label={t('task.result')}
                  stateKey={`message:${partKey}:task-result`}
                  content={resultOutput}
                  defaultCollapsed={true}
                  onFullscreenChange={handleContentFullscreenChange}
                  fullscreenId={`task:${partKey}:result`}
                />
              )}

              {/* 错误信息 */}
              {isError && (
                <ContentBlock
                  label={t('task.error')}
                  stateKey={`message:${partKey}:task-error`}
                  content={resultOutput || t('task.taskFailed')}
                  variant="error"
                  onFullscreenChange={handleContentFullscreenChange}
                  fullscreenId={`task:${partKey}:error`}
                />
              )}
            </div>
          )}
        </MessageExpandPanel>
      </div>
    </div>
  )
})

// ============================================
// Task Header
// ============================================

interface SubSessionViewProps {
  sessionId: string
  isParentRunning: boolean
}

export const SubSessionView = memo(function SubSessionView({ sessionId, isParentRunning }: SubSessionViewProps) {
  const branch = usePiBranchData(sessionId)
  const branchLoading = usePiBranchLoading(sessionId)
  const branchError = usePiBranchError(sessionId)
  const scrollRef = useRef<HTMLDivElement>(null)
  const wasAtBottomRef = useRef(true)
  const items = useMemo(() => selectPiTimelineItemsCached(sessionId, branch), [sessionId, branch])

  useEffect(() => {
    if (!branch && !branchLoading) void loadPiSessionData(sessionId).catch(() => undefined)
  }, [sessionId, branch, branchLoading])

  useEffect(() => {
    piEventStream.connect(sessionId)
    return () => piEventStream.disconnect(sessionId)
  }, [sessionId])

  useEffect(() => {
    const element = scrollRef.current
    if (!element || !isParentRunning || !wasAtBottomRef.current) return
    element.scrollTop = element.scrollHeight
  }, [items, isParentRunning])

  const handleScroll = useCallback(() => {
    const element = scrollRef.current
    if (!element) return
    wasAtBottomRef.current = element.scrollHeight - element.scrollTop - element.clientHeight < 48
  }, [])

  if (branchError && !branch) {
    return <div className="text-[length:var(--fs-xs)] text-danger-100/80 py-2">{branchError.message}</div>
  }
  if (branchLoading && items.length === 0) {
    return <div className="text-[length:var(--fs-xs)] text-text-500 italic py-2">Loading child session…</div>
  }
  if (items.length === 0) {
    return <div className="text-[length:var(--fs-xs)] text-text-500 italic py-2">Waiting for child session…</div>
  }

  return (
    <div className="rounded-md bg-bg-100/50 border border-border-200/30 overflow-hidden">
      <div ref={scrollRef} onScroll={handleScroll} className="max-h-[min(30vh,320px)] overflow-y-auto custom-scrollbar px-3 py-2 space-y-2">
        {items.map(item => <CompactSubSessionItem key={item.renderKey ?? item.entryId} item={item} />)}
      </div>
    </div>
  )
})

const CompactSubSessionItem = memo(function CompactSubSessionItem({ item }: { item: PiTimelineItem }) {
  if (item.kind === 'user_message') {
    const text = item.blocks
      .filter((block): block is Extract<typeof block, { type: 'text' }> => block.type === 'text')
      .map(block => block.text)
      .join('\n')
      .trim()
    return text ? <div data-testid="compact-sub-session" className="flex justify-end"><div className="max-w-[85%] rounded-md bg-bg-300 px-2.5 py-1.5 text-[length:var(--fs-xs)] text-text-100 whitespace-pre-wrap break-words">{text}</div></div> : null
  }

  if (item.kind === 'assistant_message') return <CompactAssistantItem item={item} />
  if (item.kind === 'bash_execution') return <CompactToolStep label={item.message.command} />
  if (item.kind === 'bash_execution_group') return <div data-testid="compact-sub-session" className="space-y-1">{item.items.map(bash => <CompactToolStep key={bash.entryId} label={bash.message.command} />)}</div>
  if (item.kind === 'compaction' || item.kind === 'branch_summary') return <div data-testid="compact-sub-session" className="text-[length:var(--fs-xxs)] text-text-500 italic">{item.summary}</div>
  return null
})

const CompactAssistantItem = memo(function CompactAssistantItem({ item }: { item: PiAssistantMessageItem }) {
  const text = item.blocks
    .filter((block): block is Extract<typeof block, { type: 'text' }> => block.type === 'text')
    .map(block => block.text)
    .join('\n')
    .trim()
  const toolCalls = item.blocks.filter((block): block is Extract<typeof block, { type: 'toolCall' }> => block.type === 'toolCall')
  return (
    <div data-testid="compact-sub-session" className="space-y-1.5">
      {toolCalls.length > 0 && <div className="flex flex-wrap gap-1">{toolCalls.map(call => <CompactToolStep key={call.id} label={call.name} />)}</div>}
      {text && <div className="text-[length:var(--fs-xs)] text-text-200 leading-relaxed whitespace-pre-wrap">{text}</div>}
    </div>
  )
})

function CompactToolStep({ label }: { label: string }) {
  return <span data-testid="compact-sub-session" className="inline-flex rounded-xs bg-bg-200 px-1.5 py-0.5 text-[length:var(--fs-xxs)] font-mono text-text-400">{label}</span>
}

interface TaskHeaderProps {
  agentType: string
  description: string
  status: string
  expanded: boolean
  onToggle: () => void
  headerRef?: RefCallback<HTMLElement>
  sessionId?: string
  onStop?: (e: React.MouseEvent) => void
}

export const TaskHeader = memo(function TaskHeader({
  agentType,
  description,
  status,
  expanded,
  onToggle,
  headerRef,
  sessionId,
  onStop,
}: TaskHeaderProps) {
  const { t } = useTranslation('message')
  const { navigateToSession, currentDirectory } = useSessionNavigation()
  const handleOpenSession = useCallback(
    (e: React.MouseEvent) => {
      e.stopPropagation()
      if (!sessionId) return
      navigateToSession(sessionId, currentDirectory || undefined)
    },
    [sessionId, navigateToSession, currentDirectory],
  )

  const isRunning = status === 'running' || status === 'pending'
  const isError = status === 'error'
  const isCompleted = status === 'completed'

  const agentBadgeClass = `shrink-0 px-1.5 py-0.5 text-[length:var(--fs-xxs)] font-medium rounded-xs ${
    isRunning
      ? 'bg-accent-main-100/20 text-accent-main-100'
      : isError
        ? 'bg-danger-100/20 text-danger-100'
        : isCompleted
          ? 'bg-accent-secondary-100/20 text-accent-secondary-100'
          : 'bg-bg-300 text-text-300'
  }`

  return (
    <div ref={headerRef} className="flex items-center gap-2 py-1 group">
      <button
        type="button"
        onClick={onToggle}
        aria-expanded={expanded}
        aria-label={expanded ? t('showLess') : t('showMore')}
        title={expanded ? t('showLess') : t('showMore')}
        className="flex h-5 w-5 flex-shrink-0 items-center justify-center rounded-sm text-text-400 transition-colors hover:bg-bg-200/70 hover:text-text-100 bg-transparent border-none p-0"
      >
        {/* Expand icon */}
        <span className={`text-text-400 transition-transform ${expanded ? 'rotate-90' : ''}`}>
          <ChevronRightIcon size={12} />
        </span>
      </button>

      {sessionId ? (
        <button
          type="button"
          onClick={handleOpenSession}
          className={`${agentBadgeClass} border-none transition-opacity hover:opacity-80`}
          title={t('task.openSession')}
        >
          {agentType}
        </button>
      ) : (
        <span className={agentBadgeClass}>{agentType}</span>
      )}

      <button
        type="button"
        onClick={onToggle}
        aria-expanded={expanded}
        className="group/title flex min-w-0 flex-1 self-stretch items-center text-left bg-transparent border-none p-0"
        title={expanded ? t('showLess') : t('showMore')}
      >
        <span className="min-w-0 truncate text-[length:var(--fs-sm)] text-text-300 group-hover/title:text-text-100">
          {description}
        </span>
      </button>

      {/* Stop button (running) */}
      {onStop && (
        <button
          type="button"
          onClick={onStop}
          aria-label={t('task.stop')}
          className="flex-shrink-0 w-[18px] h-[18px] p-0 flex items-center justify-center text-text-400 hover:text-danger-100 hover:bg-danger-100/10 rounded-sm transition-colors active:scale-90 bg-transparent border-none"
          title={t('task.stop')}
        >
          <StopIcon size={10} />
        </button>
      )}

      {/* Open session */}
      {sessionId && (
        <button
          type="button"
          onClick={handleOpenSession}
          aria-label={t('task.openSession')}
          className="flex-shrink-0 p-1 text-text-500 hover:text-accent-main-100 transition-all bg-transparent border-none"
          title={t('task.openSession')}
        >
          <ExternalLinkIcon size={12} />
        </button>
      )}
    </div>
  )
})

// ============================================
// Icons & Helpers
// ============================================
