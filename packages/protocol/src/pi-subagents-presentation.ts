import type { JsonObject, JsonValue } from './json.js'

export const PI_SUBAGENTS_PRESENTATION_VERSION = 1 as const
export type PiSubagentPresentationStatus = 'pending' | 'running' | 'completed' | 'error' | 'interrupted' | 'unknown'
export type PiSubagentSessionKind = 'retained' | 'projection'
export type PiSubagentActivity = { kind: string; title: string; detail?: string; status?: PiSubagentPresentationStatus; raw?: JsonValue }
export type PiSubagentPresentationItem = {
  key: string
  agent?: string
  taskPath?: string
  task: string
  status: PiSubagentPresentationStatus
  sessionId?: string
  sessionKind?: PiSubagentSessionKind
  reusable: boolean
  readOnly: boolean
  temporary: boolean
  prompt?: string
  result?: string
  error?: string
  activity?: PiSubagentActivity[]
  transcript?: JsonValue[]
  usage?: JsonObject
  model?: string
  truncated?: boolean
}
export type PiSubagentsPresentation = {
  version: typeof PI_SUBAGENTS_PRESENTATION_VERSION
  tool: 'spawn' | 'send' | 'consult' | 'blocking'
  mode?: string
  items: PiSubagentPresentationItem[]
  result?: string
}

export function isPiSubagentsPresentation(value: unknown): value is PiSubagentsPresentation {
  if (!isObject(value) || value.version !== PI_SUBAGENTS_PRESENTATION_VERSION || !isTool(value.tool) || !Array.isArray(value.items)) return false
  return value.items.every(isItem) && optionalString(value.mode) && optionalString(value.result)
}
function isItem(value: unknown): value is PiSubagentPresentationItem {
  if (!isObject(value) || typeof value.key !== 'string' || typeof value.task !== 'string' || !isStatus(value.status)) return false
  if (typeof value.reusable !== 'boolean' || typeof value.readOnly !== 'boolean' || typeof value.temporary !== 'boolean') return false
  if (!optionalString(value.agent) || !optionalString(value.taskPath) || !optionalString(value.sessionId) || !optionalString(value.prompt) || !optionalString(value.result) || !optionalString(value.error) || !optionalString(value.model)) return false
  if (value.sessionKind !== undefined && value.sessionKind !== 'retained' && value.sessionKind !== 'projection') return false
  if (value.truncated !== undefined && typeof value.truncated !== 'boolean') return false
  if (value.activity !== undefined && (!Array.isArray(value.activity) || !value.activity.every(isActivity))) return false
  if (value.transcript !== undefined && (!Array.isArray(value.transcript) || !value.transcript.every(isJsonValue))) return false
  return value.usage === undefined || isObject(value.usage)
}
function isActivity(value: unknown): boolean { return isObject(value) && typeof value.kind === 'string' && typeof value.title === 'string' && optionalString(value.detail) && (value.status === undefined || isStatus(value.status)) }
function isTool(value: unknown): value is PiSubagentsPresentation['tool'] { return value === 'spawn' || value === 'send' || value === 'consult' || value === 'blocking' }
function isStatus(value: unknown): value is PiSubagentPresentationStatus { return value === 'pending' || value === 'running' || value === 'completed' || value === 'error' || value === 'interrupted' || value === 'unknown' }
function optionalString(value: unknown): boolean { return value === undefined || typeof value === 'string' }
function isObject(value: unknown): value is Record<string, unknown> { return Boolean(value && typeof value === 'object' && !Array.isArray(value)) }
function isJsonValue(value: unknown): value is JsonValue { if (value === null || typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean') return true; if (Array.isArray(value)) return value.every(isJsonValue); return isObject(value) && Object.values(value).every(isJsonValue) }
