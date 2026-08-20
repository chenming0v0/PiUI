import { memo, useState, useCallback, useEffect, type RefCallback } from 'react'
import { useTranslation } from 'react-i18next'
import { ContentBlock } from '../../../../components'
import { ChevronRightIcon, ExternalLinkIcon, StopIcon } from '../../../../components/Icons'
import { useDisclosureScrollLock, useResponsiveMaxHeight } from '../../../../hooks'
import { useSessionNavigation } from '../../../../contexts/SessionNavigationContext'
import { abortPiOperation } from '../../../../pi/controllers/index.js'
import { subagentStore } from '../../../../pi/subagents/store'
import {
  useSelectedSubagentChildId,
  useSubagentRun,
  useSubagentTranscript,
} from '../../../../pi/subagents/useSubagentRun'
import type { SubagentChild, SubagentStatus } from '../../../../pi/subagents/types'
import { useUiDisclosureState } from '../../../../utils/uiDisclosureState'
import type { ToolRendererProps } from '../types'
import { MessageExpandPanel, useMessageExpandRender } from '../../messageExpand'
import { SubagentTranscriptView as SharedSubagentTranscriptView } from '../../SubagentTranscript'
import {
  isSubagentManagementExecution,
  firstSubagentDisplayString,
  subagentChildLabel,
} from '../../../../pi/subagents/normalize'
import { openSubagentChild } from '../../../../pi/subagents/navigation'

// Keep the renderer export stable for existing consumers while sharing the
// OpenCodeUI-compatible transcript surface with the rest of the message UI.
export { SubagentTranscriptView } from '../../SubagentTranscript'

// ============================================
// Task Tool Renderer (会话子代理)
//
// 设计原则：
// 1. 渐进式展开 - 默认显示摘要，点击展开详情
// 2. 视觉层次 - 左侧缩进线区分嵌套层级
// 3. 状态优先 - 运行中/完成/错误状态一目了然
// 4. 按需交互 - 输入框只在需要时显示
// ============================================

export const TaskRenderer = memo(function TaskRenderer({ execution, partKey, onFullscreenChange }: ToolRendererProps) {
  if (execution.call.name.toLowerCase() === 'task') {
    return (
      <LegacyTaskRenderer execution={execution} partKey={partKey} data={{}} onFullscreenChange={onFullscreenChange} />
    )
  }

  if (isSubagentManagementExecution(execution.call.name, execution.call.arguments)) {
    return (
      <ManagementRenderer execution={execution} partKey={partKey} data={{}} onFullscreenChange={onFullscreenChange} />
    )
  }

  return (
    <SubagentTaskRenderer execution={execution} partKey={partKey} data={{}} onFullscreenChange={onFullscreenChange} />
  )
})

const ManagementRenderer = memo(function ManagementRenderer({
  execution,
  partKey,
  onFullscreenChange,
}: ToolRendererProps) {
  const { currentSessionId, currentDirectory } = useSessionNavigation()
  useSubagentRun({
    execution,
    parentSessionId: currentSessionId ?? `unknown:${partKey}`,
    workspacePath: currentDirectory,
  })
  const output = execution.result?.content
    .filter(
      (block): block is Extract<NonNullable<typeof execution.result>['content'][number], { type: 'text' }> =>
        block.type === 'text',
    )
    .map(block => block.text)
    .join('\n')
  const error = execution.result?.isError ? output || 'Subagent management action failed' : undefined
  return error ? (
    <ContentBlock
      stateKey={`message:${partKey}:management-error`}
      label="task.error"
      content={error}
      variant="error"
      onFullscreenChange={onFullscreenChange}
      fullscreenId={`subagent:${partKey}:management-error`}
      defaultCollapsed={false}
    />
  ) : output ? (
    <ContentBlock
      stateKey={`message:${partKey}:management-output`}
      label="task.result"
      content={output}
      onFullscreenChange={onFullscreenChange}
      fullscreenId={`subagent:${partKey}:management-output`}
      defaultCollapsed={false}
    />
  ) : null
})
const LegacyTaskRenderer = memo(function LegacyTaskRenderer({
  execution,
  partKey,
  onFullscreenChange,
}: ToolRendererProps) {
  const { t } = useTranslation('message')
  const isRunning = !execution.result
  const isCompleted = Boolean(execution.result && !execution.result.isError)
  const isError = Boolean(execution.result?.isError)
  const [expanded, setExpanded] = useUiDisclosureState(`message:${partKey}:task-body`, isRunning)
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
  const metadata =
    execution.result?.details &&
    typeof execution.result.details === 'object' &&
    !Array.isArray(execution.result.details)
      ? (execution.result.details as Record<string, unknown>)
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

              {/* 子会话内容 */}
              {targetSessionId && (
                <>
                  {prompt && <hr className="border-border-200/30" />}
                  <SubSessionView sessionId={targetSessionId} isParentRunning={isRunning} />
                </>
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

const SubagentTaskRenderer = memo(function SubagentTaskRenderer({
  execution,
  partKey,
  onFullscreenChange,
}: ToolRendererProps) {
  const { t } = useTranslation('message')
  const {
    navigateToSession,
    currentSessionId,
    currentDirectory,
    sessions,
    paneId,
    openSubagentChild: openChildFromNavigation,
  } = useSessionNavigation()
  const parentSessionId = currentSessionId ?? `unknown:${partKey}`
  const { run, error } = useSubagentRun({
    execution,
    parentSessionId,
    workspacePath: currentDirectory,
  })
  const selectedChildId = useSelectedSubagentChildId(paneId, parentSessionId)
  const openChild = useCallback(
    (child: SubagentChild) => {
      if (openChildFromNavigation) {
        openChildFromNavigation(child)
        return
      }
      if (!currentSessionId) return
      const parentSession = {
        id: currentSessionId,
        directory: currentDirectory ?? '',
        title: '',
        createdAt: 0,
        updatedAt: 0,
      }
      openSubagentChild({
        child,
        parentSession,
        sessions: sessions ?? [],
        paneId,
        navigateToSession,
      })
    },
    [openChildFromNavigation, navigateToSession, currentSessionId, currentDirectory, sessions, paneId],
  )
  const input = execution.call.arguments as Record<string, unknown> | undefined
  const prompt = firstSubagentDisplayString(input?.prompt, input?.task, input?.description) ?? ''
  const resultOutput = execution.result?.content
    .filter(
      (block): block is Extract<NonNullable<typeof execution.result>['content'][number], { type: 'text' }> =>
        block.type === 'text',
    )
    .map(block => block.text)
    .join('\n')

  return (
    <div className="min-w-0 space-y-2">
      {run?.children.map((child, index) => (
        <SubagentChildTask
          key={child.id}
          child={child}
          prompt={index === 0 ? prompt : ''}
          selected={selectedChildId === child.id}
          paneId={paneId}
          stateKey={`${partKey}:${child.id}`}
          onFullscreenChange={onFullscreenChange}
          onOpen={openChild}
        />
      ))}

      {run?.error && (
        <div className="text-[length:var(--fs-xs)] text-danger-100 whitespace-pre-wrap break-words">{run.error}</div>
      )}

      {run?.children.length === 0 && prompt && (
        <div className="text-[length:var(--fs-xs)] text-text-500 leading-relaxed whitespace-nowrap overflow-hidden text-ellipsis">
          {prompt}
        </div>
      )}

      {run?.children.length === 0 && (run.status === 'running' || run.status === 'pending') && (
        <div className="text-[length:var(--fs-xs)] text-text-500 italic py-1">{t('task.waitingForResponse')}</div>
      )}
      {run?.children.length === 0 && resultOutput && (
        <ContentBlock
          label={t('task.result')}
          stateKey={`message:${partKey}:subagent-result`}
          content={resultOutput}
          defaultCollapsed={true}
          onFullscreenChange={onFullscreenChange}
          fullscreenId={`subagent:${partKey}:result`}
        />
      )}

      {error && (
        <div className="text-[length:var(--fs-xs)] text-danger-100 whitespace-pre-wrap break-words">{error}</div>
      )}
    </div>
  )
})

const SubagentChildTask = memo(function SubagentChildTask({
  child,
  prompt,
  selected,
  paneId,
  stateKey,
  onFullscreenChange,
  onOpen,
}: {
  child: SubagentChild
  prompt: string
  selected: boolean
  paneId?: string
  stateKey: string
  onFullscreenChange?: (isFullscreen: boolean) => void
  onOpen: (child: SubagentChild) => void
}) {
  const { t } = useTranslation('message')
  const snapshot = useSubagentTranscript(child.id, undefined, child.parentSessionId)
  const isRunning = child.status === 'running' || child.status === 'pending'
  const [expanded, setExpanded] = useState(isRunning || selected || Boolean(child.error))
  const { rootRef, headerRef, withScrollLock } = useDisclosureScrollLock()
  const shouldRenderBody = useMessageExpandRender(expanded)
  const transcriptMaxHeight = useResponsiveMaxHeight(0.25, 120, 240)
  const transcript = snapshot?.transcript
  const hasTranscriptRecords = Boolean(transcript?.records.length)
  const hasTranscriptWarnings = Boolean(transcript?.warnings.length)
  const displayPrompt = firstSubagentDisplayString(prompt, child.title, child.agent)
  const hasTranscriptSource = Boolean(child.transcriptPath || child.sessionFile)
  useEffect(() => {
    if (selected || isRunning) setExpanded(true)
  }, [isRunning, selected])

  const handleToggle = () =>
    withScrollLock(() => {
      setExpanded(value => !value)
      subagentStore.selectChild(child.id, paneId, child.parentSessionId)
    })

  const handleOpen = useCallback(
    (event: React.MouseEvent) => {
      event.stopPropagation()
      onOpen(child)
      setExpanded(true)
    },
    [child, onOpen],
  )

  return (
    <div ref={rootRef} className="min-w-0">
      <TaskHeader
        agentType={child.agent}
        description={subagentChildLabel(child)}
        status={childStatusForHeader(child.status)}
        expanded={expanded}
        headerRef={headerRef}
        onToggle={handleToggle}
        onOpen={handleOpen}
      />

      <MessageExpandPanel open={expanded} innerClassName="overflow-hidden">
        {shouldRenderBody && (
          <div className="pt-2 space-y-3 min-w-0">
            {displayPrompt && (
              <div className="text-[length:var(--fs-xs)] text-text-500 leading-relaxed whitespace-nowrap overflow-hidden text-ellipsis">
                {displayPrompt}
              </div>
            )}

            {displayPrompt && (hasTranscriptRecords || hasTranscriptWarnings || hasTranscriptSource) && (
              <hr className="border-border-200/30" />
            )}

            {(child.currentTool || child.currentPath) && (
              <div className="font-mono text-[length:var(--fs-xxs)] text-text-500 truncate">
                {[child.currentTool, child.currentPath].filter(Boolean).join(' · ')}
              </div>
            )}

            {hasTranscriptRecords || hasTranscriptWarnings ? (
              <SharedSubagentTranscriptView
                transcript={transcript!}
                stateKey={stateKey}
                maxHeight={transcriptMaxHeight}
              />
            ) : hasTranscriptSource || isRunning ? (
              <div className="text-[length:var(--fs-xs)] text-text-500 italic py-1">{t('task.waitingForResponse')}</div>
            ) : null}

            {child.output && (
              <ContentBlock
                label={t('task.result')}
                stateKey={`${stateKey}:result`}
                content={child.output}
                defaultCollapsed={true}
                onFullscreenChange={onFullscreenChange}
                fullscreenId={`subagent:${child.id}:result`}
              />
            )}

            {child.error && (
              <div className="text-[length:var(--fs-xs)] text-danger-100 whitespace-pre-wrap break-words">
                {child.error}
              </div>
            )}
          </div>
        )}
      </MessageExpandPanel>
    </div>
  )
})

// ============================================
// Task Header
// ============================================

interface TaskHeaderProps {
  agentType: string
  description: string
  status: string
  expanded: boolean
  onToggle: () => void
  headerRef?: RefCallback<HTMLElement>
  sessionId?: string
  onOpen?: (e: React.MouseEvent) => void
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
  onOpen,
  onStop,
}: TaskHeaderProps) {
  const { t } = useTranslation('message')
  const { navigateToSession, currentDirectory } = useSessionNavigation()
  const handleOpenSession = useCallback(
    (e: React.MouseEvent) => {
      e.stopPropagation()
      if (onOpen) {
        onOpen(e)
        return
      }
      if (!sessionId) return
      navigateToSession(sessionId, currentDirectory || undefined)
    },
    [sessionId, onOpen, navigateToSession, currentDirectory],
  )
  const canOpen = Boolean(sessionId || onOpen)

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

      {canOpen ? (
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
      {canOpen && (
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
// Sub Session View
// ============================================

interface SubSessionViewProps {
  sessionId: string
  isParentRunning: boolean
}

const SubSessionView = memo(function SubSessionView(_props: SubSessionViewProps) {
  const { t } = useTranslation('message')
  // Sub-agent sessions have no Pi equivalent yet —
  // task tools never appear in Pi timelines, so this view stays a placeholder.
  return <div className="text-[length:var(--fs-sm)] text-text-500 italic py-2">{t('task.waitingForResponse')}</div>
})

// ============================================
// Icons & Helpers
// ============================================

function childStatusForHeader(status: SubagentStatus): string {
  if (status === 'failed') return 'error'
  return status
}
