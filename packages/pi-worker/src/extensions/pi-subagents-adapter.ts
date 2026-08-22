import type { ExtensionAPI } from "@earendil-works/pi-coding-agent"
import subagentsExtension from "@narumitw/pi-subagents"
import { PI_SUBAGENTS_PRESENTATION_VERSION, type JsonObject, type JsonValue, type PiSubagentPresentationItem, type PiSubagentsPresentation } from "@piui/protocol"
import type { ExtensionHostActions } from "../runtime/real-session.js"

type ManagedAgent = { id: string; agent: string; cwd: string; taskName?: string; taskPath?: string; [key: string]: unknown }
type MailboxMessage = { id: string; content: string; [key: string]: unknown }
type ProgressCallback = (event: unknown) => void
type TurnOutcome = { output: string; exitCode: number; aborted?: boolean; error?: string; [key: string]: unknown }
const PRESENTATION_TOOLS = new Set(["subagent_spawn", "subagent_send", "subagent_consult", "subagent"])

export function createPiSubagentsAdapter(getParentSessionId: () => string, host: ExtensionHostActions, registerExtension: typeof subagentsExtension = subagentsExtension): (pi: ExtensionAPI) => void {
  return pi => {
    const projectionSessions = new Map<string, string>()
    const wrappedPi = new Proxy(pi, { get(target, property, receiver) {
      if (property !== "registerTool") return Reflect.get(target, property, receiver)
      return (tool: { name: string; execute: (...args: unknown[]) => Promise<unknown> }) => {
        if (!PRESENTATION_TOOLS.has(tool.name)) { target.registerTool(tool as never); return }
        target.registerTool({ ...tool, async execute(...args: unknown[]) {
          const parentSessionId = getParentSessionId()
          const toolCallId = String(args[0] ?? "unknown-tool-call")
          const originalUpdate = typeof args[3] === "function" ? args[3] as (result: unknown) => void : undefined
          let consultUpdateChain = Promise.resolve()
          if (tool.name === "subagent_consult" || tool.name === "subagent") {
            args[3] = (partial: unknown) => {
              consultUpdateChain = consultUpdateChain.then(() => projectConsultPresentationUpdate(parentSessionId, toolCallId, tool.name, args[1], partial, host, projectionSessions, originalUpdate))
            }
          } else if (tool.name === "subagent_spawn" || tool.name === "subagent_send") {
            args[3] = (partial: unknown) => {
              void projectRetainedPresentationUpdate(parentSessionId, toolCallId, tool.name, args[1], partial, host, projectionSessions, originalUpdate)
            }
          }
          const result = await tool.execute(...args)
          await consultUpdateChain
          let sessionId: string | undefined
          if (tool.name === "subagent_spawn" || tool.name === "subagent_send") {
            const agent = extractManagedAgent(result)
            if (agent) sessionId = String((await host.ensureSubagentSession(getParentSessionId(), toAgentJson(agent))).sessionId)
          }
          let presentation = buildPresentation(tool.name, args[1], result, sessionId)
          if (presentation.tool === "consult" || presentation.tool === "blocking") presentation = await attachProjectionSessions(parentSessionId, toolCallId, presentation, host, projectionSessions)
          return withPresentation(result, presentation)
        } } as never)
      }
    } })
    registerExtension(wrappedPi, { loadStatefulTransport: async () => ({ kind: "in-process" as const,
      async runTurn(agent: ManagedAgent, task: string, signal: AbortSignal, onProgress?: ProgressCallback): Promise<TurnOutcome> {
        onProgress?.({ phase: "starting", message: "Creating PiUI native child session" })
        const parentSessionId = getParentSessionId(); const child = await host.ensureSubagentSession(parentSessionId, toAgentJson(agent))
        if (typeof child.sessionId === "string") agent.nativeSessionId = child.sessionId
        const pending = host.runSubagentTurn(parentSessionId, toAgentJson(agent), task)
        const abort = () => { void host.abortSubagent(parentSessionId, agent.id).catch(() => undefined) }
        signal.addEventListener("abort", abort, { once: true }); if (signal.aborted) abort()
        try { const result = await pending; if (typeof result.sessionId === "string") agent.nativeSessionId = result.sessionId; onProgress?.({ phase: "settled", message: "PiUI native child session settled" }); return result as unknown as TurnOutcome } finally { signal.removeEventListener("abort", abort) }
      },
      deliverMessage(agent: ManagedAgent, message: MailboxMessage): Promise<boolean> { return host.deliverSubagentMessage(getParentSessionId(), agent.id, { id: message.id, content: message.content }) },
      release(agent: ManagedAgent): Promise<void> { return host.releaseSubagent(getParentSessionId(), agent.id) },
    }) })
  }
}

async function projectRetainedPresentationUpdate(parentSessionId: string, toolCallId: string, toolName: string, params: unknown, value: unknown, host: ExtensionHostActions, projectionSessions: Map<string, string>, originalUpdate?: (result: unknown) => void): Promise<void> {
  try {
    const managedAgent = extractManagedAgent(value)
    const sessionId = managedAgent ? String((await host.ensureSubagentSession(parentSessionId, toAgentJson(managedAgent))).sessionId) : undefined
    const presentation = buildPresentation(toolName, params, value, sessionId)
    const running = { ...presentation, items: presentation.items.map(item => ({ ...item, status: 'running' as const })) }
    originalUpdate?.(withPresentation(value, running))
  } catch {
    // Live presentation updates are additive and must never break provider execution.
  }
}
async function projectConsultPresentationUpdate(parentSessionId: string, toolCallId: string, toolName: string, params: unknown, value: unknown, host: ExtensionHostActions, projectionSessions: Map<string, string>, originalUpdate?: (result: unknown) => void): Promise<void> {
  try {
    const presentation = buildPresentation(toolName, params, value)
    const projected = await attachProjectionSessions(parentSessionId, toolCallId, {
      ...presentation,
      items: presentation.items.map(item => ({ ...item, status: "running" as const })),
    }, host, projectionSessions)
    originalUpdate?.(withPresentation(value, projected))
  } catch {
    const fallback = buildPresentation(toolName, params, value)
    originalUpdate?.(withPresentation(value, { ...fallback, items: fallback.items.map(item => ({ ...item, status: "running" as const })) }))
  }
}

export function buildPresentation(toolName: string, params: unknown, value: unknown, trustedSessionId?: string): PiSubagentsPresentation {
  const input = record(params); const result = record(value); const details = record(result?.details); const output = textContent(result?.content)
  const tool = toolName === "subagent_spawn" ? "spawn" : toolName === "subagent_send" ? "send" : toolName === "subagent_consult" ? "consult" : "blocking"
  const items: PiSubagentPresentationItem[] = []
  if (tool === "spawn" || tool === "send") {
    const agent = record(details?.agent); items.push(itemFrom(agent ?? {}, input, output, tool, trustedSessionId, String(agent?.id ?? details?.agentId ?? toolName)))
  } else if (tool === "consult") {
    items.push(itemFrom(details ?? {}, input, output, tool, undefined, "consult"))
  } else {
    for (const [index, raw] of array(details?.results).entries()) { const item = record(raw); if (item) items.push(itemFrom(item, input, string(item.output) ?? output, tool, undefined, string(item.id) ?? `result-${index}`)) }
    const aggregator = record(details?.aggregator); if (aggregator) items.push(itemFrom(aggregator, input, string(aggregator.output), tool, undefined, "aggregator"))
    const panel = record(details?.panel); const synthesizer = record(panel?.synthesizerResult); if (synthesizer) items.push(itemFrom(synthesizer, input, string(synthesizer.output), tool, undefined, "panel-synthesis"))
    if (!items.length) items.push(itemFrom(details ?? {}, input, output, tool, undefined, "blocking"))
  }
  return { version: PI_SUBAGENTS_PRESENTATION_VERSION, tool, mode: string(details?.mode), items, result: output }
}
function itemFrom(source: Record<string, unknown>, input: Record<string, unknown> | undefined, output: string | undefined, tool: PiSubagentsPresentation["tool"], sessionId: string | undefined, key: string): PiSubagentPresentationItem {
  const error = string(source.errorMessage) ?? string(source.error) ?? string(source.stderr)
  return { key, agent: string(source.agent) ?? string(input?.agent), taskPath: string(source.taskPath), task: string(source.taskName) ?? string(source.task) ?? string(input?.task) ?? string(input?.prompt) ?? "Subagent task", status: source.cancelled === true || source.aborted === true ? "interrupted" : error || source.exitCode && Number(source.exitCode) !== 0 ? "error" : "completed", sessionId, sessionKind: sessionId ? "retained" : undefined, reusable: tool === "spawn" || tool === "send", readOnly: tool === "consult", temporary: tool === "consult" || tool === "blocking", prompt: string(input?.task) ?? string(input?.prompt), result: output, error, activity: activities(source), transcript: transcript(source), usage: record(source.usage) as JsonObject | undefined, model: string(source.actualModel) ?? string(source.model), truncated: source.truncated === true }
}
function transcript(source: Record<string, unknown>): JsonValue[] | undefined {
  const values = array(source.messages).length ? array(source.messages) : array(source.transcript)
  if (values.length) return values as JsonValue[]
  const progressDetails = record(source.progress)
  const progress = array(source.recentActivity).length ? array(source.recentActivity) : array(progressDetails?.recentActivity)
  if (!progress.length) return undefined
  const content: JsonValue[] = progress.flatMap((raw, index): JsonValue[] => {
    const item = record(raw)
    if (!item) return []
    if (item.type === "text" && typeof item.text === "string") return [{ type: "text", text: item.text }]
    if (item.type === "toolCall" && typeof item.name === "string") return [{ type: "toolCall", id: `subagent-tool-${index}`, name: item.name, arguments: (record(item.args) ?? {}) as JsonObject }]
    return []
  })
  return content.length ? [{ role: "assistant", content, timestamp: Date.now() } as unknown as JsonValue] : undefined
}
function activities(source: Record<string, unknown>) { const values = array(source.recentActivity).length ? array(source.recentActivity) : array(source.messages); return values.slice(-20).flatMap((raw, index) => { const item = record(raw); if (!item) return []; const role = string(item.role) ?? string(item.type) ?? "activity"; return [{ kind: role, title: string(item.name) ?? role, detail: textContent(item.content) ?? string(item.message) ?? string(item.text), raw: item as JsonObject }] }) }
async function attachProjectionSessions(parentSessionId: string, toolCallId: string, presentation: PiSubagentsPresentation, host: ExtensionHostActions, projectionSessions: Map<string, string>): Promise<PiSubagentsPresentation> {
  const items = await Promise.all(presentation.items.map(async item => {
    try {
      const cacheKey = parentSessionId + ':' + toolCallId + ':' + item.key
      let projectionSessionId = projectionSessions.get(cacheKey)
      if (!projectionSessionId) {
        const relation = await host.createSubagentProjection(parentSessionId, { toolCallId, itemKey: item.key, title: item.task, agentId: item.agent ?? item.key })
        projectionSessionId = typeof relation.sessionId === "string" ? relation.sessionId : undefined
        if (!projectionSessionId) return item
        projectionSessions.set(cacheKey, projectionSessionId)
      }
      await host.updateSubagentProjection(parentSessionId, projectionSessionId, item as unknown as JsonObject)
      return { ...item, sessionId: projectionSessionId, sessionKind: "projection" as const }
    } catch {
      return item
    }
  }))
  return { ...presentation, items }
}
function toAgentJson(agent: ManagedAgent): JsonObject { return { id: agent.id, agent: agent.agent, cwd: agent.cwd, taskName: agent.taskName ?? null, taskPath: agent.taskPath ?? null } }
function extractManagedAgent(value: unknown): ManagedAgent | undefined { const agent = record(record(value)?.details)?.agent; const candidate = record(agent); return candidate && typeof candidate.id === "string" && typeof candidate.agent === "string" && typeof candidate.cwd === "string" ? candidate as ManagedAgent : undefined }
function withPresentation(value: unknown, presentation: PiSubagentsPresentation): unknown { if (!value || typeof value !== "object") return value; const result = value as { details?: unknown }; const details = record(result.details) ?? {}; const sessionId = presentation.items[0]?.sessionId; return { ...result, details: { ...details, ...(sessionId ? { sessionId } : {}), piuiPresentation: presentation } } }
function textContent(value: unknown): string | undefined { if (typeof value === "string") return value; if (!Array.isArray(value)) return undefined; const text = value.flatMap(block => { const item = record(block); return item?.type === "text" && typeof item.text === "string" ? [item.text] : [] }).join("\n").trim(); return text || undefined }
function record(value: unknown): Record<string, unknown> | undefined { return value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : undefined }
function array(value: unknown): unknown[] { return Array.isArray(value) ? value : [] }
function string(value: unknown): string | undefined { return typeof value === "string" && value.trim() ? value : undefined }
