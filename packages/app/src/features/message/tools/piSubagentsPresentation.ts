import { isPiSubagentsPresentation, type PiSubagentsPresentation as ProtocolPresentation } from '@piui/protocol'
import type { PiToolExecution } from '../../../pi/domain/index.js'
export const PI_SUBAGENTS_PRESENTATION_VERSION = 1 as const
export type PiSubagentItem = { id: string; agent?: string; taskPath?: string; title: string; status: 'pending' | 'running' | 'completed' | 'error' | 'interrupted' | 'unknown'; sessionId?: string; prompt?: string; temporary?: boolean; readOnly?: boolean; reusable?: boolean; output?: string; error?: string; transcript?: unknown[]; activity?: Array<{ kind: string; title: string; detail?: string }> }
export type PiSubagentsPresentation = { version: 1; tool: 'spawn' | 'send' | 'consult' | 'blocking'; mode?: string; items: PiSubagentItem[]; output?: string }
const TOOLS = new Set(['subagent_spawn', 'subagent_send', 'subagent_consult', 'subagent'])
export function isPiSubagentsTool(name: string): boolean { return TOOLS.has(name.toLowerCase()) }
export function parsePiSubagentsPresentation(execution: PiToolExecution): PiSubagentsPresentation | undefined {
  const name = execution.call.name.toLowerCase(); if (!isPiSubagentsTool(name)) return undefined
  const details = object(execution.result?.details); const trusted = details?.piuiPresentation
  if (isPiSubagentsPresentation(trusted)) return fromProtocol(trusted)
  return legacy(execution, name, details)
}
function fromProtocol(value: ProtocolPresentation): PiSubagentsPresentation { return { version: 1, tool: value.tool, mode: value.mode, output: value.result, items: value.items.map(item => ({ id: item.key, agent: item.agent, taskPath: item.taskPath, title: item.task, status: item.status, sessionId: item.sessionId, prompt: item.prompt, temporary: item.temporary, readOnly: item.readOnly, reusable: item.reusable, output: item.result, error: item.error, transcript: item.transcript, activity: item.activity?.map(activity => ({ kind: activity.kind, title: activity.title, detail: activity.detail })) })) } }
function legacy(execution: PiToolExecution, name: string, details?: Record<string, unknown>): PiSubagentsPresentation {
  const input = object(execution.call.arguments); const tool = name === 'subagent_spawn' ? 'spawn' : name === 'subagent_send' ? 'send' : name === 'subagent_consult' ? 'consult' : 'blocking'; const fallback = text(input?.task) ?? text(input?.prompt) ?? 'Subagent task'; const items: PiSubagentItem[] = []
  if (tool !== 'blocking') { const agent = object(details?.agent); items.push({ id: text(agent?.id) ?? `${name}-${execution.call.id}`, agent: text(agent?.agent) ?? text(details?.agent) ?? text(input?.agent), taskPath: text(agent?.taskPath) ?? text(details?.taskPath), title: text(details?.taskName) ?? text(details?.task) ?? fallback, status: execution.result ? execution.result.isError ? 'error' : 'completed' : 'running', sessionId: text(details?.sessionId), prompt: text(input?.prompt) ?? text(input?.task), temporary: tool === 'consult', readOnly: tool === 'consult', reusable: tool !== 'consult', output: resultText(execution) }) }
  else { for (const [index, raw] of list(details?.results).entries()) { const item = object(raw); if (item) items.push({ id: text(item.id) ?? `result-${index}`, agent: text(item.agent), title: text(item.task) ?? fallback, status: status(item.status), output: text(item.output) }) }; const aggregator = object(details?.aggregator); if (aggregator) items.push({ id: 'aggregator', agent: text(aggregator.agent), title: text(aggregator.task) ?? 'Synthesize results', status: status(aggregator.status), output: text(aggregator.output) }); if (!items.length) items.push({ id: 'blocking', title: fallback, status: execution.result ? 'completed' : 'running', output: resultText(execution) }) }
  return { version: 1, tool, mode: text(details?.mode), items, output: resultText(execution) }
}
function status(value: unknown): PiSubagentItem['status'] { if (typeof value !== 'string') return 'unknown'; const normalized = value.toLowerCase(); return normalized.includes('run') ? 'running' : normalized.includes('fail') || normalized.includes('error') ? 'error' : normalized.includes('abort') || normalized.includes('cancel') ? 'interrupted' : normalized.includes('complete') || normalized === 'idle' ? 'completed' : 'unknown' }
function resultText(execution: PiToolExecution): string | undefined { const value = execution.result?.content.filter(block => block.type === 'text').map(block => block.text).join('\n').trim(); return value || undefined }
function object(value: unknown): Record<string, unknown> | undefined { return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : undefined }
function list(value: unknown): unknown[] { return Array.isArray(value) ? value : [] }
function text(value: unknown): string | undefined { return typeof value === 'string' && value.trim() ? value : undefined }

