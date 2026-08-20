import { memo } from 'react'
import { useTranslation } from 'react-i18next'
import type { SubagentChild, SubagentStatus } from '../../../pi/subagents/types'
import { subagentChildLabel } from '../../../pi/subagents/normalize'

export const SubagentChildRow = memo(function SubagentChildRow({
  child,
  selected,
  onSelect,
}: {
  child: SubagentChild
  selected: boolean
  onSelect: () => void
}) {
  const { t } = useTranslation('message')

  return (
    <button
      type="button"
      aria-label={`${child.agent}: ${subagentChildLabel(child)}`}
      aria-current={selected ? 'page' : undefined}
      onClick={onSelect}
      className={`group flex h-8 w-full min-w-0 items-center gap-2 px-3 text-left transition-colors border-none ${
        selected ? 'bg-accent-main-100/10 text-text-100' : 'bg-transparent text-text-300 hover:bg-bg-200/50'
      }`}
    >
      <span className={`h-1.5 w-1.5 shrink-0 rounded-full ${statusDotClass(child.status)}`} />
      <span className="shrink-0 text-[length:var(--fs-xxs)] font-medium text-text-400">{child.agent}</span>
      <span className="min-w-0 flex-1 truncate text-[length:var(--fs-xs)]">{subagentChildLabel(child)}</span>
      <span className="shrink-0 text-[length:var(--fs-xxs)] text-text-500">{t(`task.status.${child.status}`)}</span>
    </button>
  )
})

function statusDotClass(status: SubagentStatus): string {
  if (status === 'running' || status === 'pending') return 'bg-success-100 animate-pulse'
  if (status === 'failed') return 'bg-danger-100'
  if (status === 'paused') return 'bg-warning-100'
  if (status === 'completed') return 'bg-accent-secondary-100'
  return 'bg-text-500'
}
