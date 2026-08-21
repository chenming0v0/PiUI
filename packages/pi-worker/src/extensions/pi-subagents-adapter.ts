import type { ExtensionAPI } from "@earendil-works/pi-coding-agent"
import subagentsExtension from "@narumitw/pi-subagents"
import type { JsonObject } from "@piui/protocol"
import type { ExtensionHostActions } from "../runtime/real-session.js"

type ManagedAgent = {
  id: string
  agent: string
  cwd: string
  taskName?: string
  [key: string]: unknown
}

type MailboxMessage = {
  id: string
  content: string
  [key: string]: unknown
}

type ProgressCallback = (event: unknown) => void

type TurnOutcome = {
  output: string
  exitCode: number
  aborted?: boolean
  error?: string
  [key: string]: unknown
}

export function createPiSubagentsAdapter(
  getParentSessionId: () => string,
  host: ExtensionHostActions,
  registerExtension: typeof subagentsExtension = subagentsExtension,
): (pi: ExtensionAPI) => void {
  return pi => {
    const wrappedPi = new Proxy(pi, {
      get(target, property, receiver) {
        if (property !== "registerTool") return Reflect.get(target, property, receiver)
        return (tool: { name: string; execute: (...args: unknown[]) => Promise<unknown> }) => {
          if (tool.name !== "subagent_spawn") {
            target.registerTool(tool as never)
            return
          }
          target.registerTool({
            ...tool,
            async execute(...args: unknown[]) {
              const result = await tool.execute(...args)
              const agent = extractSpawnedAgent(result)
              if (!agent) return result
              const child = await host.ensureSubagentSession(getParentSessionId(), toAgentJson(agent))
              return withSessionId(result, String(child.sessionId))
            },
          } as never)
        }
      },
    })
    registerExtension(wrappedPi, {
      loadStatefulTransport: async () => ({
        kind: "in-process" as const,
        async runTurn(
          agent: ManagedAgent,
          task: string,
          signal: AbortSignal,
          onProgress?: ProgressCallback,
        ): Promise<TurnOutcome> {
          onProgress?.({ phase: "starting", message: "Creating PiUI native child session" })
          const parentSessionId = getParentSessionId()
          const child = await host.ensureSubagentSession(parentSessionId, toAgentJson(agent))
          if (typeof child.sessionId === "string") agent.nativeSessionId = child.sessionId
          const pending = host.runSubagentTurn(parentSessionId, toAgentJson(agent), task)
          const abort = () => {
            void host.abortSubagent(parentSessionId, agent.id).catch(() => undefined)
          }
          signal.addEventListener("abort", abort, { once: true })
          if (signal.aborted) abort()
          try {
            const result = await pending
            if (typeof result.sessionId === "string") {
              agent.nativeSessionId = result.sessionId
            }
            onProgress?.({ phase: "settled", message: "PiUI native child session settled" })
            return result as unknown as TurnOutcome
          } finally {
            signal.removeEventListener("abort", abort)
          }
        },
        deliverMessage(agent: ManagedAgent, message: MailboxMessage): Promise<boolean> {
          return host.deliverSubagentMessage(
            getParentSessionId(),
            agent.id,
            { id: message.id, content: message.content },
          )
        },
        release(agent: ManagedAgent): Promise<void> {
          return host.releaseSubagent(getParentSessionId(), agent.id)
        },
      }),
    })
  }
}

function toAgentJson(agent: ManagedAgent): JsonObject {
  return {
    id: agent.id,
    agent: agent.agent,
    cwd: agent.cwd,
    taskName: agent.taskName ?? null,
  }
}

function extractSpawnedAgent(value: unknown): ManagedAgent | undefined {
  if (!value || typeof value !== "object") return undefined
  const details = (value as { details?: unknown }).details
  if (!details || typeof details !== "object") return undefined
  const agent = (details as { agent?: unknown }).agent
  if (!agent || typeof agent !== "object") return undefined
  const candidate = agent as Partial<ManagedAgent>
  return typeof candidate.id === "string" && typeof candidate.agent === "string" &&
    typeof candidate.cwd === "string" ? candidate as ManagedAgent : undefined
}

function withSessionId(value: unknown, sessionId: string): unknown {
  if (!value || typeof value !== "object") return value
  const result = value as { details?: unknown }
  const details = result.details && typeof result.details === "object" ? result.details : {}
  return { ...result, details: { ...details, sessionId } }
}
