import { randomUUID } from "node:crypto"
import { homedir } from "node:os"
import { existsSync } from "node:fs"
import { readdir } from "node:fs/promises"
import { open } from "node:fs/promises"
import { dirname, join, resolve } from "node:path"
import type { CommandEnvelope, CommandRecord, JsonObject, JsonValue, PiCapability, PiRegistrySnapshot, RegistrySnapshot, SessionActivityStatus, SessionsActivitySnapshot } from "@piui/protocol"
import { isJsonObject, validateParams } from "@piui/protocol"
import { getCommandCapability, type WorkerEvent } from "@piui/pi-worker"
import type { EventHub } from "../event-hub.ts"
import type { RuntimeSupervisor, SubagentHostCall } from "./supervisor.ts"
import { SessionExecutor, type SubmittedCommand } from "./session-executor.ts"
import { SessionRuntimeRegistry, type AttachedSession } from "./session-registry.ts"
import { ChildSessionStore, type ChildSessionRecord } from "./child-session-store.ts"

const SERVER_GLOBAL_CAPABILITIES: PiCapability[] = [
  {
    name: "session.open",
    scope: "global",
    source: "piui-adapter",
    description: "Attach or create a Pi session runtime",
    paramsSchema: {
      type: "object",
      additionalProperties: true,
      required: ["cwd"],
      properties: { cwd: { type: "string" }, sessionFile: { type: "string" }, reuseFromSessionId: { type: "string" } },
    },
    queue: "immediate",
  },
  {
    name: "session.child.create",
    scope: "global",
    source: "piui-adapter",
    description: "Create an independent native Pi session with durable parent metadata",
    paramsSchema: { type: "object", additionalProperties: false, required: ["parentSessionId", "agentId", "cwd"], properties: { parentSessionId: { type: "string" }, agentId: { type: "string" }, taskPath: { type: "string" }, cwd: { type: "string" }, title: { type: "string" } } },
    queue: "immediate",
  },
  {
    name: "session.children",
    scope: "global",
    source: "piui-adapter",
    description: "List durable native child session relations",
    paramsSchema: { type: "object", additionalProperties: false, required: ["parentSessionId"], properties: { parentSessionId: { type: "string" } } },
    queue: "immediate",
    idempotent: true,
  },
  {
    name: "session.child.relations",
    scope: "global",
    source: "piui-adapter",
    description: "List all durable native child session relations",
    paramsSchema: { type: "object", additionalProperties: false, properties: {} },
    queue: "immediate",
    idempotent: true,
  },
  {
    name: "session.child.get",
    scope: "global",
    source: "piui-adapter",
    description: "Get a durable native child session relation",
    paramsSchema: { type: "object", additionalProperties: false, required: ["childSessionId"], properties: { childSessionId: { type: "string" } } },
    queue: "immediate",
    idempotent: true,
  },
  {
    name: "session.projection.create",
    scope: "global",
    source: "piui-adapter",
    description: "Create a durable read-only PiUI projection session",
    paramsSchema: { type: "object", additionalProperties: false, required: ["parentSessionId", "toolCallId", "itemKey", "cwd"], properties: { parentSessionId: { type: "string" }, toolCallId: { type: "string" }, itemKey: { type: "string" }, cwd: { type: "string" }, title: { type: "string" }, agentId: { type: "string" } } },
    queue: "immediate",
  },
  {
    name: "session.child.close",
    scope: "global",
    source: "piui-adapter",
    description: "Abort and detach one native child session",
    paramsSchema: { type: "object", additionalProperties: false, required: ["childSessionId"], properties: { childSessionId: { type: "string" } } },
    queue: "immediate",
  },  {
    name: "session.attached",
    scope: "global",
    source: "piui-adapter",
    description: "List Pi session ids currently attached to this PiUI server",
    paramsSchema: { type: "object", additionalProperties: false, properties: {} },
    queue: "immediate",
  },
]

const SERVER_SESSION_CAPABILITIES: PiCapability[] = [{
  name: "session.close",
  scope: "session",
  source: "piui-adapter",
  description: "Detach a Pi session runtime from PiUI",
  paramsSchema: { type: "object", additionalProperties: false, properties: {} },
  queue: "immediate",
}]

const DEFAULT_IDLE_RUNTIME_TTL_MS = 2 * 60_000
const RUNTIME_REAPER_INTERVAL_MS = 30_000
const ATTACH_BUSY_RETRIES = 12
const ATTACH_BUSY_DELAY_MS = 100

function idleRuntimeTtlMs(): number {
  const configured = Number(process.env.PIUI_SESSION_IDLE_TTL_MS)
  return Number.isFinite(configured) && configured >= 30_000
    ? configured
    : DEFAULT_IDLE_RUNTIME_TTL_MS
}

export class SessionHost {
  private readonly runtimes = new SessionRuntimeRegistry()
  private readonly activity = new Map<string, SessionActivityStatus>()
  private readonly lastAccess = new Map<string, number>()
  private readonly materialized = new Set<string>()
  private readonly childSessions = new ChildSessionStore()
  private readonly childRelationBySession = new Map<string, ChildSessionRecord>()
  private readonly childCreateFlights = new Map<string, Promise<ChildSessionRecord>>()
  private readonly projectionCreateFlights = new Map<string, Promise<ChildSessionRecord>>()
  private readonly closingSessions = new Set<string>()
  private readonly runtimeReaper: NodeJS.Timeout
  readonly executor: SessionExecutor

  constructor(
    private readonly supervisor: RuntimeSupervisor,
    private readonly hub: EventHub,
  ) {
    this.executor = new SessionExecutor(record => this.emitCommandUpdate(record))
    this.supervisor.setSubagentHostHandler?.(call => this.handleSubagentHostCall(call))
    this.supervisor.onEvent(event => this.routeCatalogEvent(event))
    this.runtimeReaper = setInterval(() => {
      void this.reapIdleRuntimes()
    }, RUNTIME_REAPER_INTERVAL_MS)
    this.runtimeReaper.unref?.()
  }

  async openSession(cwd: string, sessionFile?: string, signal?: AbortSignal, reuseFromSessionId?: string): Promise<JsonObject> {
    if (sessionFile && reuseFromSessionId) {
      const switched = await this.switchAttachedSession(reuseFromSessionId, cwd, sessionFile, signal)
      if (switched) return switched
    }
    if (!sessionFile) {
      // 单共享 worker 进程：runtime 常驻，open 只是进程内建 runtime，
      // 无需 warm/prewarm（旧架构里预热一个 300MB 的独立进程）。
      return this.openSessionOnce(cwd, sessionFile, signal)
    }
    return this.runtimes.openFlight(sessionFile, openSignal => this.openSessionOnce(cwd, sessionFile, openSignal), signal)
  }

  private async switchAttachedSession(
    sourceSessionId: string,
    cwd: string,
    sessionFile: string,
    signal?: AbortSignal,
  ): Promise<JsonObject | undefined> {
    const source = this.runtimes.get(sourceSessionId)
    if (!source || (source.sessionFile && pathKey(source.sessionFile) === pathKey(sessionFile))) return undefined
    if (this.activity.has(sourceSessionId) || this.executor.hasPendingWork(sourceSessionId) || this.executor.isClosing(sourceSessionId)) {
      return undefined
    }
    if (!source.sessionFile || pathKey(dirname(source.sessionFile)) !== pathKey(dirname(sessionFile))) return undefined

    const result = await source.worker.command("switchSession", { sessionPath: sessionFile, cwdOverride: cwd }, signal)
    await this.trackReplacement(source, result)
    const target = this.requireAttached(source.sessionId)
    const state = await target.worker.command("state.get", undefined, signal) as JsonObject | undefined
    return {
      sessionId: target.sessionId,
      sessionFile: target.sessionFile ?? null,
      sessionFileReady: Boolean(target.sessionFile && existsSync(target.sessionFile)),
      cwd: target.cwd,
      state: state ?? null,
    }
  }

  private async openSessionOnce(cwd: string, sessionFile?: string, signal?: AbortSignal): Promise<JsonObject> {
    // Idempotent attach: reopening an already-attached session file reuses
    // its runtime instead of spawning a second worker that would lose the
    // session lease (SESSION_BUSY 409).
    if (sessionFile) {
      const closingId = this.runtimes.findBySessionFile(sessionFile)?.sessionId
      if (closingId && this.closingSessions.has(closingId)) throw Object.assign(new Error("session runtime is closing"), { code: "RUNTIME_CLOSING" })
      const existing = this.runtimes.findBySessionFile(sessionFile)
      if (existing) {
        if (this.executor.isClosing(existing.sessionId)) {
          throw Object.assign(new Error("session runtime is closing"), { code: "RUNTIME_CLOSING" })
        }
        this.touch(existing.sessionId)
        const state = await existing.worker.command("state.get") as JsonObject | undefined
        return {
          sessionId: existing.sessionId,
          sessionFile: existing.sessionFile ?? null,
          sessionFileReady: Boolean(existing.sessionFile && existsSync(existing.sessionFile)),
          cwd: existing.cwd,
          state: state ?? null,
        }
      }
    }
    let worker: Awaited<ReturnType<RuntimeSupervisor["open"]>> | undefined
    try {
      worker = await this.supervisor.open(cwd, sessionFile, signal)
      const state = await worker.command("state.get", undefined, signal) as JsonObject | undefined
      const session: AttachedSession = {
        sessionId: worker.getSessionId(),
        cwd: worker.getCwd() || cwd,
        sessionFile: worker.getSessionFile() ?? sessionFile,
        worker,
      }
      this.attach(session)
      if (session.sessionFile) {
        const relation = (await this.childSessions.list(session.sessionFile)).find(item => item.sessionId === session.sessionId && !item.closedAt)
        if (relation) this.childRelationBySession.set(session.sessionId, relation)
      }
      return {
        sessionId: session.sessionId,
        sessionFile: session.sessionFile ?? null,
        sessionFileReady: Boolean(session.sessionFile && existsSync(session.sessionFile)),
        cwd: session.cwd,
        state: state ?? null,
      }
    } catch (error) {
      await worker?.dispose().catch(() => undefined)
      throw error
    }
  }

  private attach(session: AttachedSession): void {
    this.executor.resetSession(session.sessionId)
    this.runtimes.set(session)
    this.touch(session.sessionId)
    // A session file that already exists is visible to the disk-scanning
    // session list; only fresh sessions need the materialized broadcast.
    if (session.sessionFile && existsSync(session.sessionFile)) {
      this.materialized.add(session.sessionId)
    }
    session.worker.onReplacementCommitted?.(replacement => this.trackReplacement(session, replacement, { leaseCommitted: true }))
    session.worker.onEvent(event => this.routeSessionEvent(session, event))
    session.worker.onCrash(() => {
      this.executor.markRuntimeCrashed(session.sessionId)
      this.runtimes.delete(session.sessionId)
      this.activity.delete(session.sessionId)
      this.lastAccess.delete(session.sessionId)
      // Dispose so the process exits and the supervisor releases the lease —
      // without this a crashed runtime orphans the session (permanent
      // SESSION_BUSY on reattach).
      void session.worker.dispose().catch(() => undefined)
      this.publishActivity()
      this.hub.publish({ kind: "session", id: session.sessionId }, "sessions.updated", {
        sessionId: session.sessionId,
        crashed: true,
      })
    })
    session.worker.onClose(() => {
      const wasAttached = this.runtimes.delete(session.sessionId)
      const hadActivity = this.activity.delete(session.sessionId)
      this.lastAccess.delete(session.sessionId)
      if (!wasAttached && !hadActivity) return
      this.publishActivity()
      this.hub.publish({ kind: "server", id: "server" }, "sessions.updated", {
        sessionId: session.sessionId,
        detached: true,
      })
    })
    this.hub.publish({ kind: "server", id: "server" }, "sessions.updated", {
      sessionId: session.sessionId,
      attached: true,
      cwd: session.cwd,
    })
  }

  createProjectionSession(input: { parentSessionId: string; toolCallId: string; itemKey: string; cwd?: string; title?: string; agentId?: string }, signal?: AbortSignal): Promise<ChildSessionRecord> {
    const key = `${input.parentSessionId}:${input.toolCallId}:${input.itemKey}`
    const existing = this.projectionCreateFlights.get(key)
    if (existing) return existing
    const flight = this.createProjectionSessionOnce(input, signal)
    this.projectionCreateFlights.set(key, flight)
    void flight.finally(() => {
      if (this.projectionCreateFlights.get(key) === flight) this.projectionCreateFlights.delete(key)
    }).catch(() => undefined)
    return flight
  }

  private async createProjectionSessionOnce(input: { parentSessionId: string; toolCallId: string; itemKey: string; cwd?: string; title?: string; agentId?: string }, signal?: AbortSignal): Promise<ChildSessionRecord> {
    const parent = await this.ensureAttached(input.parentSessionId, signal)
    if (!parent.sessionFile || (input.cwd && pathKey(parent.cwd) !== pathKey(input.cwd))) throw Object.assign(new Error("projection cwd must match parent"), { code: "FORBIDDEN" })
    const existing = (await this.childSessions.list(parent.sessionFile)).find(item => item.kind === "projection" && item.sourceToolCallId === input.toolCallId && item.sourceItemKey === input.itemKey && !item.closedAt)
    if (existing) return existing
    const opened = await this.openSession(parent.cwd, undefined, signal)
    const childSessionId = String(opened.sessionId)
    const child = this.requireAttached(childSessionId)
    if (!child.sessionFile) throw Object.assign(new Error("projection session has no durable session file"), { code: "SESSION_CONFLICT" })
    if (input.title) await child.worker.command("setSessionName", { name: `[projection] ${input.title}` }, signal)
    const record = await this.childSessions.add(parent.sessionFile, { kind: "projection", capabilities: { prompt: false, steer: false, followUp: false, abort: true, close: true }, sourceToolCallId: input.toolCallId, sourceItemKey: input.itemKey, agentId: input.agentId ?? input.itemKey, sessionId: childSessionId, sessionFile: child.sessionFile, parentSessionId: input.parentSessionId, rootSessionId: input.parentSessionId, cwd: child.cwd, title: input.title })
    this.childRelationBySession.set(record.sessionId, record)
    this.hub.publish({ kind: "server", id: "server" }, "sessions.updated", { child: record })
    return record
  }

  createChildSession(input: {
    parentSessionId: string
    agentId: string
    taskPath?: string
    cwd: string
    title?: string
  }, signal?: AbortSignal): Promise<ChildSessionRecord> {
    const key = `${input.parentSessionId}:${input.agentId}`
    const existing = this.childCreateFlights.get(key)
    if (existing) return existing
    const flight = this.createChildSessionOnce(input, signal)
    this.childCreateFlights.set(key, flight)
    void flight.finally(() => {
      if (this.childCreateFlights.get(key) === flight) this.childCreateFlights.delete(key)
    }).catch(() => undefined)
    return flight
  }

  private async createChildSessionOnce(input: {
    parentSessionId: string
    agentId: string
    taskPath?: string
    cwd: string
    title?: string
  }, signal?: AbortSignal): Promise<ChildSessionRecord> {
    const parent = await this.ensureAttached(input.parentSessionId, signal)
    if (!parent.sessionFile) throw Object.assign(new Error("parent session has no durable session file"), { code: "SESSION_CONFLICT" })
    if (pathKey(parent.cwd) !== pathKey(input.cwd)) {
      throw Object.assign(new Error("child cwd must match its parent session cwd"), { code: "FORBIDDEN" })
    }
    const existing = (await this.childSessions.list(parent.sessionFile)).find(item =>
      item.parentSessionId === input.parentSessionId && !item.closedAt &&
      (item.agentId === input.agentId || Boolean(input.taskPath && item.taskPath === input.taskPath)))
    if (existing) {
      await this.openSession(parent.cwd, existing.sessionFile, signal)
      this.childRelationBySession.set(existing.sessionId, existing)
      return existing
    }
    const parentRelation = (await this.childSessions.list(parent.sessionFile)).find(item =>
      item.sessionId === input.parentSessionId && !item.closedAt)
    const opened = await this.openSession(parent.cwd, undefined, signal)
    const childSessionId = String(opened.sessionId)
    const child = this.requireAttached(childSessionId)
    if (!child.sessionFile) {
      await this.closeSession(childSessionId).catch(() => undefined)
      throw Object.assign(new Error("child session has no durable session file"), { code: "SESSION_CONFLICT" })
    }
    if (input.title) await child.worker.command("setSessionName", { name: input.title }, signal)
    const record = await this.childSessions.add(parent.sessionFile, {
      agentId: input.agentId,
      taskPath: input.taskPath,
      sessionId: childSessionId,
      sessionFile: child.sessionFile,
      parentSessionId: input.parentSessionId,
      rootSessionId: parentRelation?.rootSessionId ?? input.parentSessionId,
      cwd: child.cwd,
      title: input.title,
    })
    this.childRelationBySession.set(record.sessionId, record)
    this.hub.publish({ kind: "server", id: "server" }, "sessions.updated", { child: record })
    return record
  }

  async listChildSessions(parentSessionId: string, signal?: AbortSignal): Promise<ChildSessionRecord[]> {
    const parent = await this.ensureAttached(parentSessionId, signal)
    if (!parent.sessionFile) return []
    const records = (await this.childSessions.list(parent.sessionFile)).filter(item =>
      item.parentSessionId === parentSessionId && !item.closedAt)
    for (const record of records) this.childRelationBySession.set(record.sessionId, record)
    return records
  }

  async closeChildSession(childSessionId: string): Promise<ChildSessionRecord> {
    const relation = await this.findChildRelation(childSessionId)
    if (!relation) throw Object.assign(new Error("child session relation not found"), { code: "SESSION_NOT_FOUND" })
    const parent = await this.ensureAttached(relation.parentSessionId)
    if (!parent.sessionFile) throw Object.assign(new Error("parent session has no durable session file"), { code: "SESSION_CONFLICT" })
    const child = this.runtimes.get(childSessionId)
    if (child) await this.closeSession(childSessionId)
    await this.childSessions.close(parent.sessionFile, childSessionId)
    const closed = { ...relation, closedAt: new Date().toISOString() }
    this.childRelationBySession.delete(childSessionId)
    this.hub.publish({ kind: "server", id: "server" }, "sessions.updated", { child: closed })
    return closed
  }

  private async findChildRelation(childSessionId: string): Promise<ChildSessionRecord | undefined> {
    const cached = this.childRelationBySession.get(childSessionId)
    if (cached) return cached
    const childLocation = await this.findSessionOnDisk(childSessionId)
    if (!childLocation) return undefined
    const relation = (await this.childSessions.list(childLocation.sessionFile)).find(item => item.sessionId === childSessionId)
    if (relation) this.childRelationBySession.set(childSessionId, relation)
    return relation
  }
  private async ensureSubagentChild(sourceSessionId: string, agent: JsonObject): Promise<ChildSessionRecord> {
    const agentId = typeof agent.id === "string" ? agent.id : undefined
    const requestedCwd = typeof agent.cwd === "string" ? agent.cwd : undefined
    const agentName = typeof agent.agent === "string" ? agent.agent : "subagent"
    const taskName = typeof agent.taskName === "string" ? agent.taskName : undefined
    const taskPath = typeof agent.taskPath === "string" ? agent.taskPath : undefined
    if (!agentId || !requestedCwd) {
      throw Object.assign(new Error("Subagent identity is incomplete"), { code: "INVALID_REQUEST" })
    }
    const parent = await this.ensureAttached(sourceSessionId)
    return this.createChildSession({
      parentSessionId: sourceSessionId,
      agentId,
      taskPath,
      cwd: parent.cwd,
      title: taskName ?? agentName,
    })
  }

  private async handleSubagentHostCall(call: SubagentHostCall): Promise<JsonValue> {
    if (call.type === "subagent.projection.create") {
      return this.createProjectionSession({ parentSessionId: call.sourceSessionId, toolCallId: call.toolCallId, itemKey: call.itemKey, cwd: call.cwd, title: call.title, agentId: call.agentId }) as unknown as JsonObject
    }
    if (call.type === "subagent.projection.update") {
      const relation = await this.findChildRelation(call.projectionSessionId)
      if (!relation || relation.kind !== "projection" || relation.parentSessionId !== call.sourceSessionId) throw Object.assign(new Error("projection relation not found"), { code: "SESSION_NOT_FOUND" })
      const projection = await this.ensureAttached(relation.sessionId)
      await projection.worker.command("appendCustomEntry", { customType: "piui-subagent-projection", data: { source: "piui-projection", projection: true, parentSessionId: relation.parentSessionId, sourceToolCallId: relation.sourceToolCallId, sourceItemKey: relation.sourceItemKey, projectionVersion: Date.now(), ...call.update } })
      const terminalProjectionStatus = typeof call.update.status === "string" && (call.update.status === "completed" || call.update.status === "error" || call.update.status === "interrupted") ? call.update.status : undefined
      if (projection.sessionFile && terminalProjectionStatus) { const settled = await this.childSessions.update(projection.sessionFile, relation.sessionId, { projectionStatus: terminalProjectionStatus, settledAt: new Date().toISOString() }); if (settled) this.childRelationBySession.set(settled.sessionId, settled) }
      this.hub.publish({ kind: "session", id: relation.sessionId }, "sessions.updated", { projection: call.update })
      return { updated: true, sessionId: relation.sessionId }
    }    if (call.type === "subagent.ensure") {
      return this.ensureSubagentChild(call.sourceSessionId, call.agent) as unknown as JsonObject
    }
    if (call.type === "subagent.runTurn") {
      const child = await this.ensureSubagentChild(call.sourceSessionId, call.agent)
      try {
        const submitted = await this.submitSessionCommand(child.sessionId, {
          id: randomUUID(),
          type: "prompt",
          params: { text: call.task },
        })
        await submitted.promise
        const command = this.executor.get(submitted.record.id)
        const branch = await this.sessionQuery(child.sessionId, "branch.get", { limit: 1_000 })
        return {
          sessionId: child.sessionId,
          output: extractLatestAssistantText(branch),
          exitCode: command?.status === "completed" ? 0 : 1,
          error: command?.status === "failed" ? command.error?.message ?? "Child session failed" : null,
        }
      } catch (error) {
        if (!this.runtimes.get(child.sessionId)) {
          return { sessionId: child.sessionId, output: "", exitCode: 130, aborted: true }
        }
        throw error
      }
    }
    if (call.type === "subagent.deliverMessage") {
      const child = (await this.listChildSessions(call.sourceSessionId)).find(item => item.agentId === call.agentId || item.taskPath === call.agentId)
      if (!child || typeof call.message.content !== "string") return false
      const state = await this.sessionQuery(child.sessionId, "state.get")
      if (!isJsonObject(state) || state.isStreaming !== true) return false
      await this.sessionQuery(child.sessionId, "steer", { text: call.message.content })
      return true
    }
    if (call.type === "subagent.abort") {
      const child = (await this.listChildSessions(call.sourceSessionId)).find(item => item.agentId === call.agentId || item.taskPath === call.agentId)
      if (child) await this.sessionQuery(child.sessionId, "abort")
      return { aborted: Boolean(child) }
    }
    if (call.type === "subagent.release") {
      const children = await this.listChildSessions(call.sourceSessionId)
      const child = children.find(item => item.agentId === call.agentId || item.taskPath === call.agentId)
      if (child) await this.closeChildSession(child.sessionId)
      return { released: Boolean(child) }
    }
    return false
  }

  async closeSession(sessionId: string): Promise<void> {
    const session = this.runtimes.get(sessionId)
    if (!session) throw Object.assign(new Error("session is not attached"), { code: "SESSION_NOT_FOUND" })
    this.lastAccess.delete(sessionId)
    this.closingSessions.add(sessionId)
    await this.executor.close(sessionId, {
      interrupt: async () => {
        const abortPromise = session.worker.command("abort").catch(() => undefined)
        if (session.sessionFile) {
          const descendants = (await this.childSessions.list(session.sessionFile)).filter(item => !item.closedAt && item.parentSessionId === sessionId)
          for (const child of descendants) {
            if (child.kind === "projection") {
              await this.closeSession(child.sessionId).catch(() => undefined)
            } else {
              await this.closeChildSession(child.sessionId).catch(() => undefined)
            }
          }
        }
        await abortPromise
      },
      dispose: async () => {
        this.runtimes.delete(sessionId)
        this.activity.delete(sessionId)
        await session.worker.dispose()
        this.hub.publish({ kind: "server", id: "server" }, "sessions.updated", {
          sessionId,
          detached: true,
        })
      },
    }).finally(() => this.closingSessions.delete(sessionId))
  }

  private async markCrashedProjectionInterrupted(session: AttachedSession): Promise<void> {
    const relation = await this.findChildRelation(session.sessionId)
    if (relation?.kind !== "projection" || relation.projectionStatus !== "running" || !session.sessionFile) return
    const interrupted = await this.childSessions.update(session.sessionFile, session.sessionId, {
      projectionStatus: "interrupted",
      settledAt: new Date().toISOString(),
    })
    if (!interrupted) return
    this.childRelationBySession.set(interrupted.sessionId, interrupted)
    this.hub.publish({ kind: "session", id: session.sessionId }, "sessions.updated", {
      projection: { status: "interrupted", unavailable: true },
    })
  }

  getAttached(sessionId: string): AttachedSession | undefined {
    return this.runtimes.get(sessionId)
  }

  listAttachedIds(): string[] {
    return [...this.runtimes.keys()]
  }

  requireAttached(sessionId: string): AttachedSession {
    const session = this.runtimes.get(sessionId)
    if (!session) {
      throw Object.assign(new Error("session is not attached"), { code: "SESSION_NOT_FOUND" })
    }
    return session
  }

  async sessionQuery(sessionId: string, type: string, params?: JsonObject, signal?: AbortSignal): Promise<JsonValue | undefined> {
    return withAbort((async () => {
      const session = await this.ensureAttached(sessionId, signal)
      this.touch(session.sessionId)
      if (this.executor.isClosing(sessionId)) {
        throw Object.assign(new Error("session runtime is closing"), { code: "RUNTIME_CLOSING" })
      }
      const capability = this.getSessionCapability(type)
      if (capability?.queue !== "immediate") {
        throw Object.assign(new Error(`${type} is not a query command`), { code: "INVALID_REQUEST" })
      }
      return session.worker.command(type, params, signal)
    })(), signal)
  }

  /**
   * Self-heal attach: when a session isn't attached (e.g. after a server
   * restart, or a client deep-linking to a session id), locate it on disk
   * via the global session list and attach it before failing.
   */
  private async ensureAttached(sessionId: string, signal?: AbortSignal): Promise<AttachedSession> {
    const existing = this.runtimes.get(sessionId)
    if (existing) return existing
    // Single-flight: concurrent queries (state.get + branch.get fire together)
    // must share one attach, or the second worker loses the session lease
    // with SESSION_BUSY.
    return this.runtimes.attachFlight(sessionId, async (): Promise<AttachedSession> => {
      const found = await this.findSessionOnDisk(sessionId)
      if (!found) {
        throw Object.assign(new Error("session is not attached"), { code: "SESSION_NOT_FOUND" })
      }
      let lastError: unknown
      for (let attempt = 0; attempt <= ATTACH_BUSY_RETRIES; attempt += 1) {
        try {
          // 复用现有进程：目标未 attach 时，优先把同目录空闲的已 attach worker
          // 切身份过去（switchSession），而不是新开一个——切 session 不单开。
          // 源 worker 忙/异目录时 switch 自动失败，回落正常 open（不影响正在工作）。
          const reusable = this.findReusableRuntime(found.sessionFile)
          await this.openSession(found.cwd, found.sessionFile, signal, reusable?.sessionId)
          return this.requireAttached(sessionId)
        } catch (error) {
          lastError = error
          if (!isSessionBusyError(error) || attempt === ATTACH_BUSY_RETRIES) throw error
          await waitForRetry(ATTACH_BUSY_DELAY_MS, signal)
          const attached = this.runtimes.get(sessionId)
          if (attached) return attached
        }
      }
      throw lastError
    })
  }

  /**
   * 找一个可以复用的已 attach 空闲 worker：同目录、未在工作、不在关闭中。
   * 用它承载目标 session（switchSession 切身份），避免每次切 session 新开进程。
   */
  private findReusableRuntime(sessionFile: string): AttachedSession | undefined {
    const targetPath = pathKey(sessionFile)
    const targetDir = pathKey(dirname(sessionFile))
    for (const session of this.runtimes.values()) {
      if (!session.sessionFile) continue
      if (pathKey(session.sessionFile) === targetPath) continue // 目标自己已 attach：幂等复用，不走 switch
      if (pathKey(dirname(session.sessionFile)) !== targetDir) continue // 异目录：worker 绑定 cwd，不可切
      if (this.activity.has(session.sessionId)) continue
      if (this.executor.hasPendingWork(session.sessionId)) continue
      if (this.executor.isClosing(session.sessionId)) continue
      return session
    }
    return undefined
  }

  private async findSessionOnDisk(sessionId: string): Promise<{ cwd: string; sessionFile: string } | undefined> {
    try {
      const listed = await this.catalogCommand("session.listAll", undefined, { retry: true, idempotent: true })
      if (Array.isArray(listed)) {
        const match = listed.find(item => isJsonObject(item) && item.id === sessionId)
        if (isJsonObject(match)) {
          const sessionFile = typeof match.path === "string"
            ? match.path
            : typeof match.sessionFile === "string" ? match.sessionFile : undefined
          const cwd = typeof match.cwd === "string" ? match.cwd : undefined
          if (sessionFile && cwd) return { cwd, sessionFile }
        }
      }
    } catch {
      // Fall back to the legacy default directory scan below.
    }

    // Scan the Pi sessions directory directly for `<ts>_<sessionId>.jsonl` —
    // more reliable than the catalog list, and reads cwd from the file header.
    try {
      const root = join(homedir(), ".pi", "agent", "sessions")
      const suffix = `_${sessionId}.jsonl`
      const dirs = await readdir(root, { withFileTypes: true }).catch(() => [])
      for (const dir of dirs) {
        if (!dir.isDirectory()) continue
        const files = await readdir(join(root, dir.name)).catch(() => [])
        const match = files.find(file => file.endsWith(suffix))
        if (!match) continue
        const sessionFile = join(root, dir.name, match)
        const firstLine = await readFirstLine(sessionFile)
        const cwd = firstLine ? parseHeaderCwd(firstLine) : undefined
        if (cwd) return { cwd, sessionFile }
      }
      return undefined
    } catch {
      return undefined
    }
  }

  async piRegistry(signal?: AbortSignal): Promise<PiRegistrySnapshot> {
    const data = await this.catalogCommand("registry.describe", undefined, { retry: true, idempotent: true, signal }) as PiRegistrySnapshot | undefined
    if (!data || typeof data !== "object") {
      throw Object.assign(new Error("Pi registry is unavailable"), { code: "REGISTRY_UNAVAILABLE" })
    }
    return {
      ...data,
      globalCommands: mergeCapabilities(SERVER_GLOBAL_CAPABILITIES, data.globalCommands),
      sessionCommands: mergeCapabilities(SERVER_SESSION_CAPABILITIES, data.sessionCommands),
    }
  }

  async executeGlobalCommand(type: string, params?: JsonObject, options: { signal?: AbortSignal } = {}): Promise<JsonValue | undefined> {
    const serverCapability = SERVER_GLOBAL_CAPABILITIES.find(item => item.name === type)
    if (serverCapability) validateParams(serverCapability.paramsSchema, params ?? {})
    if (type === "session.projection.create") {
      return this.createProjectionSession({ parentSessionId: String(params!.parentSessionId), toolCallId: String(params!.toolCallId), itemKey: String(params!.itemKey), cwd: String(params!.cwd), title: typeof params!.title === "string" ? params!.title : undefined, agentId: typeof params!.agentId === "string" ? params!.agentId : undefined }, options.signal) as unknown as JsonObject
    }
    if (type === "session.projection.get") {
      return (await this.findChildRelation(String(params!.projectionSessionId)) ?? null) as JsonValue
    }
    if (type === "session.child.create") {
      return this.createChildSession({
        parentSessionId: String(params!.parentSessionId),
        agentId: String(params!.agentId),
        taskPath: typeof params!.taskPath === "string" ? params!.taskPath : undefined,
        cwd: String(params!.cwd),
        title: typeof params!.title === "string" ? params!.title : undefined,
      }, options.signal) as unknown as JsonObject
    }
    if (type === "session.children") {
      return this.listChildSessions(String(params!.parentSessionId), options.signal) as unknown as JsonValue
    }
    if (type === "session.child.relations") {
      const listed = await this.catalogCommand("session.listAll", undefined, { retry: true, idempotent: true, signal: options.signal })
      const sessionFiles = Array.isArray(listed)
        ? listed.flatMap(item => isJsonObject(item) && typeof item.path === "string" ? [item.path] : [])
        : []
      const records = (await this.childSessions.listAll(sessionFiles)).filter(item => !item.closedAt)
      for (const record of records) this.childRelationBySession.set(record.sessionId, record)
      return records as unknown as JsonValue
    }
    if (type === "session.child.get") {
      return (await this.findChildRelation(String(params!.childSessionId)) ?? null) as JsonValue
    }
    if (type === "session.child.close") {
      return this.closeChildSession(String(params!.childSessionId)) as unknown as JsonObject
    }
    if (type === "session.open") {
      const cwd = typeof params?.cwd === "string" ? params.cwd : undefined
      if (!cwd) throw Object.assign(new Error("params.cwd must be a non-empty string"), { code: "INVALID_REQUEST" })
      const sessionFile = typeof params?.sessionFile === "string" ? params.sessionFile : undefined
      const reuseFromSessionId = typeof params?.reuseFromSessionId === "string" ? params.reuseFromSessionId : undefined
      return this.openSession(cwd, sessionFile, options.signal, reuseFromSessionId)
    }
    if (type === "session.attached") return this.listAttachedIds()
    if (type === "session.delete") {
      // Detach a live runtime before the file goes away: an attached worker
      // keeps serving the session from memory and would rewrite the file on
      // its next append, resurrecting the deleted session.
      const sessionFile = typeof params?.sessionFile === "string" ? params.sessionFile : undefined
      if (sessionFile) {
        const live = this.runtimes.findBySessionFile(sessionFile)
        if (live) await this.closeSession(live.sessionId)
      }
    }
    const capability = getCommandCapability(type)
    if (SERVER_SESSION_CAPABILITIES.some(item => item.name === type) || capability?.scope === "session") {
      throw Object.assign(new Error(`unknown global command: ${type}`), { code: "UNKNOWN_COMMAND" })
    }
    validateParams(capability?.paramsSchema, params ?? {})
    const idempotent = type === "registry.describe" || capability?.idempotent === true
    return this.catalogCommand(type, params, { retry: idempotent, idempotent, signal: options.signal })
  }

  executeSessionCommand(sessionId: string, type: string, params?: JsonObject, id?: string, options: { signal?: AbortSignal } = {}): JsonValue | SubmittedCommand | Promise<JsonValue | SubmittedCommand | undefined> {
    const allowed = this.assertProjectionCommandAllowed(sessionId, type)
    if (type === "abort") return allowed.then(() => this.abortProjectionSource(sessionId, options.signal))
    if (type === "session.close") return allowed.then(() => withAbort(this.closeSession(sessionId), options.signal)).then(() => ({ ok: true }))
    return allowed.then(() => this.executeAllowedSessionCommand(sessionId, type, params, id, options))
  }

  private async abortProjectionSource(sessionId: string, signal?: AbortSignal): Promise<JsonValue | SubmittedCommand | undefined> {
    const relation = await this.findChildRelation(sessionId)
    if (relation?.kind !== "projection") {
      return this.executeAllowedSessionCommand(sessionId, "abort", undefined, undefined, { signal })
    }
    const parent = await this.ensureAttached(relation.parentSessionId, signal)
    await parent.worker.command("abort", undefined, signal)
    if (parent.sessionFile) {
      const interrupted = await this.childSessions.update(parent.sessionFile, relation.sessionId, {
        projectionStatus: "interrupted",
        settledAt: new Date().toISOString(),
      })
      if (interrupted) this.childRelationBySession.set(interrupted.sessionId, interrupted)
    }
    this.hub.publish({ kind: "session", id: relation.sessionId }, "sessions.updated", {
      projection: { status: "interrupted", sourceToolCallId: relation.sourceToolCallId },
    })
    return { ok: true, forwardedToSessionId: relation.parentSessionId }
  }

  private executeAllowedSessionCommand(sessionId: string, type: string, params?: JsonObject, id?: string, options: { signal?: AbortSignal } = {}): JsonValue | SubmittedCommand | Promise<JsonValue | SubmittedCommand | undefined> {
    const capability = this.getSessionCapability(type)
    if (!capability) return this.dispatchExtensionCommand(sessionId, type, params, id, options)
    validateParams(capability.paramsSchema, params ?? {})
    if (capability.queue === "immediate") return this.sessionQuery(sessionId, type, params, options.signal)
    return this.submitSessionCommand(sessionId, { id: id ?? randomUUID(), type, params })
  }

  private async assertProjectionCommandAllowed(sessionId: string, type: string): Promise<void> {
    const relation = await this.findChildRelation(sessionId)
    if (relation?.kind !== "projection") return
    const allowed = new Set(["abort", "session.close", "state.get", "entries.get", "branch.get", "tree.get", "attachment.get", "exportHtml", "exportJsonl"])
    if (!allowed.has(type)) throw Object.assign(new Error(`projection session is read-only: ${type}`), { code: "FORBIDDEN" })
  }
  /**
   * 静态命令表未命中：对照该会话 Pi 运行时自己的注册表（loader.getExtensions
   * 的结果）原生路由扩展命令/工具——PiUI 不做第二份镜像。注册过才提交执行；
   * 冷会话（未 attach）不因一个未知命令而孵化 worker。
   */
  private async dispatchExtensionCommand(
    sessionId: string,
    type: string,
    params?: JsonObject,
    id?: string,
    options: { signal?: AbortSignal } = {},
  ): Promise<SubmittedCommand> {
    const existing = this.runtimes.get(sessionId)
    if (!existing) {
      throw Object.assign(new Error(`unknown command: ${type}`), { code: "UNKNOWN_COMMAND" })
    }
    const registry = await existing.worker.command("registry.get", undefined, options.signal) as RegistrySnapshot | undefined
    if (!registry) throw Object.assign(new Error(`unknown command: ${type}`), { code: "UNKNOWN_COMMAND" })
    const tool = registry.tools.find(item => item.name === type)
    const command = registry.commands.find(item => item.name === type)
    if (!tool && !command) throw Object.assign(new Error(`unknown command: ${type}`), { code: "UNKNOWN_COMMAND" })
    // 工具参数 schema 来自 Pi 自己的工具定义——在 HTTP 边界校验，畸形入参直接 400。
    if (tool?.parameters) validateParams(tool.parameters, params ?? {})
    return this.submitSessionCommand(sessionId, { id: id ?? randomUUID(), type, params })
  }

  submitSessionCommand(sessionId: string, envelope: Omit<CommandEnvelope, "sessionId">): SubmittedCommand | Promise<SubmittedCommand> {
    const full: CommandEnvelope = { ...envelope, sessionId }
    const submit = (session: AttachedSession): SubmittedCommand => {
      this.touch(session.sessionId)
      return this.executor.submit(full, async () => {
        const data = await session.worker.command(full.type, full.params)
        await this.trackReplacement(session, data)
        return data
      })
    }
    const existing = this.runtimes.get(sessionId)
    if (existing) return submit(existing)
    return this.ensureAttached(sessionId).then(submit)
  }

  getCommand(commandId: string): CommandRecord | undefined {
    return this.executor.get(commandId)
  }

  async catalogCommand(type: string, params?: JsonObject, options?: { retry?: boolean; idempotent?: boolean; signal?: AbortSignal }): Promise<JsonValue | undefined> {
    return this.supervisor.catalogCommand(type, params, options)
  }

  private getSessionCapability(type: string): PiCapability | undefined {
    const capability = SERVER_SESSION_CAPABILITIES.find(item => item.name === type) ?? getCommandCapability(type)
    return capability?.scope === "session" ? capability : undefined
  }

  private async trackReplacement(
    session: AttachedSession,
    data: JsonValue | undefined,
    options: { leaseCommitted?: boolean } = {},
  ): Promise<void> {
    if (!isJsonObject(data) || data.cancelled !== false || typeof data.targetSessionId !== "string") return
    if (data.targetSessionId === session.sessionId) return
    const sourceSessionId = session.sessionId
    const targetSessionId = data.targetSessionId
    const target = this.runtimes.get(targetSessionId)
    if (target && target !== session) {
      const error = Object.assign(new Error("replacement target session is already attached"), { code: "SESSION_BUSY" })
      setImmediate(() => { void session.worker.dispose() })
      throw error
    }
    const targetSessionFile = Object.prototype.hasOwnProperty.call(data, "targetSessionFile")
      ? (typeof data.targetSessionFile === "string" ? data.targetSessionFile : null)
      : session.sessionFile
    const targetCwd = typeof data.targetCwd === "string" ? data.targetCwd : session.cwd

    try {
      // Extension replacements have already committed their reservation in
      // supervisor.ts. Ordinary commands still need to move the lease here.
      if (!options.leaseCommitted) {
        await this.supervisor.replaceRuntimeLease(session.worker, targetSessionFile, targetSessionId)
      }

      const previousLastAccess = this.lastAccess.get(sourceSessionId)
      const previousActivity = this.activity.get(sourceSessionId)
      const wasMaterialized = this.materialized.delete(sourceSessionId)
      this.lastAccess.delete(sourceSessionId)
      this.activity.delete(sourceSessionId)
      this.runtimes.delete(sourceSessionId)
      this.executor.resetSession(targetSessionId)

      session.sessionId = targetSessionId
      session.sessionFile = targetSessionFile ?? undefined
      session.cwd = targetCwd
      session.worker.updateSessionIdentity(session.sessionId, session.sessionFile, session.cwd)
      if (previousLastAccess !== undefined) this.lastAccess.set(targetSessionId, previousLastAccess)
      if (previousActivity !== undefined) this.activity.set(targetSessionId, previousActivity)
      if (wasMaterialized) this.materialized.add(targetSessionId)
      this.runtimes.set(session)
      this.hub.publish({ kind: "server", id: "server" }, "sessions.updated", {
        replaced: true,
        sourceSessionId: typeof data.sourceSessionId === "string" ? data.sourceSessionId : sourceSessionId,
        targetSessionId,
        targetSessionFile: session.sessionFile,
        targetCwd: session.cwd,
      })
    } catch (error) {
      // The SDK has already changed identity. A failed parent-side commit
      // cannot be rolled back safely, so stop this worker before it can write.
      setImmediate(() => { void session.worker.dispose() })
      throw error
    }
  }

  private routeSessionEvent(session: AttachedSession, event: WorkerEvent): void {
    this.touch(session.sessionId)
    if (event.channel === "pi.event") {
      this.hub.publish({ kind: "session", id: session.sessionId }, "pi.event", {
        event: event.event,
        meta: this.childRelationBySession.has(session.sessionId) ? {
          ...event.meta,
          child: {
            agentId: this.childRelationBySession.get(session.sessionId)!.agentId,
            parentSessionId: this.childRelationBySession.get(session.sessionId)!.parentSessionId,
            rootSessionId: this.childRelationBySession.get(session.sessionId)!.rootSessionId,
          },
        } : event.meta,
      })
      return
    }
    if (event.channel === "session.activity") {
      this.trackActivity(session.sessionId, event.event)
      return
    }
    if (event.channel === "session.head") {
      this.hub.publish({ kind: "session", id: session.sessionId }, "session.head", event.head)
      // 列表 = 磁盘扫描：只有会话文件真的存在（首个条目落盘）才广播
      // materialized。head 事件来自内存 entries（setSessionName 等操作
      // 只改内存不改文件），不能当作落盘信号——否则前端重拉后磁盘还是
      // 扫不到，列表永远不出现。
      if (!this.materialized.has(session.sessionId) && session.sessionFile && existsSync(session.sessionFile)) {
        this.materialized.add(session.sessionId)
        this.hub.publish({ kind: "server", id: "server" }, "sessions.updated", {
          sessionId: session.sessionId,
          materialized: true,
        })
      }
      return
    }
    if (event.channel === "extension.ui") {
      this.hub.publish({ kind: "session", id: session.sessionId }, "extension.ui", event.event)
      return
    }
    if (event.channel === "registry.updated") {
      this.hub.publish({ kind: "session", id: session.sessionId }, "registry.updated", event.event)
      return
    }
    this.routeCatalogEvent(event)
  }

  private routeCatalogEvent(event: WorkerEvent): void {
    if (event.channel === "provider.auth") {
      const providerId = isJsonObject(event.event) && typeof event.event.providerId === "string"
        ? event.event.providerId
        : "global"
      this.hub.publish({ kind: "provider", id: providerId }, "provider.auth", event.event)
      return
    }
    if (event.channel === "packages.progress") {
      this.hub.publish({ kind: "server", id: "server" }, "packages.progress", event.event)
      return
    }
    if (event.channel === "resources.updated") {
      this.hub.publish({ kind: "server", id: "server" }, "resources.updated", {
        workspacePath: "workspacePath" in event ? event.workspacePath ?? null : null,
      })
    }
  }

  /**
   * Aggregate worker-reported activity status (derived from SDK isStreaming/
   * isRetrying on the worker side) and broadcast full snapshots on change.
   */
  private trackActivity(sessionId: string, event: JsonValue | undefined): void {
    const status = isJsonObject(event) && isJsonObject(event.status) ? event.status : null
    const previous = this.activity.get(sessionId)
    const next = status as SessionActivityStatus | null
    if (next) this.touch(sessionId)

    const changed = next === null
      ? previous !== undefined
      : !previous || previous.type !== next.type
    if (next) this.activity.set(sessionId, next)
    else this.activity.delete(sessionId)
    if (changed) this.publishActivity()
  }

  getActivitySnapshot(): SessionsActivitySnapshot {
    return { sessions: Object.fromEntries(this.activity) }
  }

  private publishActivity(): void {
    this.hub.publish({ kind: "server", id: "server" }, "sessions.activity", this.getActivitySnapshot() as unknown as JsonValue)
  }

  dispose(): void {
    clearInterval(this.runtimeReaper)
    this.lastAccess.clear()
    this.activity.clear()
    this.materialized.clear()
  }

  private touch(sessionId: string): void {
    this.lastAccess.set(sessionId, Date.now())
  }

  private async reapIdleRuntimes(): Promise<void> {
    const cutoff = Date.now() - idleRuntimeTtlMs()
    const candidates = [...this.runtimes.values()].filter(session => {
      const last = this.lastAccess.get(session.sessionId) ?? 0
      return last < cutoff
        && !this.activity.has(session.sessionId)
        && !this.executor.hasPendingWork(session.sessionId)
        && !this.executor.isClosing(session.sessionId)
    })

    for (const session of candidates) {
      // 双保险：向 worker 确认确实无未完成工作再回收。activity 是事件驱动
      // 上报（可能有延迟/遗漏），state.get 是 SDK 同步真相源——isStreaming
      // （agent run 活跃）、isBashRunning（长 bash 在跑）、pendingMessageCount
      // （队列有消息）任一成立都跳过，绝不误杀正在工作的会话。
      let stillBusy = false
      try {
        const state = await session.worker.command("state.get") as JsonObject | undefined
        if (state) {
          stillBusy = state.isStreaming === true
            || state.isBashRunning === true
            || Number(state.pendingMessageCount ?? 0) > 0
        }
      } catch {
        // worker 已不可用（崩溃/断开）：回收无妨
      }
      if (stillBusy) {
        this.touch(session.sessionId)
        continue
      }
      const cwd = session.cwd
      await this.closeSession(session.sessionId).catch(() => undefined)
      // 单共享进程下无需补 warm：worker 常驻，下次 attach 只是进程内建
      // runtime（旧架构里回收后补预热是为了避免冷启动新进程）。
    }
  }

  private emitCommandUpdate(record: CommandRecord): void {
    const stream = record.sessionId
      ? { kind: "session" as const, id: record.sessionId }
      : { kind: "server" as const, id: "server" }
    this.hub.publish(stream, "command.updated", record as unknown as JsonValue)
  }
}

function extractLatestAssistantText(value: JsonValue | undefined): string {
  if (!value || typeof value !== "object") return ""
  const entries = Array.isArray(value)
    ? value
    : Array.isArray(value.items) ? value.items : Array.isArray(value.entries) ? value.entries : []
  for (let index = entries.length - 1; index >= 0; index -= 1) {
    const entry = entries[index]
    if (!entry || typeof entry !== "object" || Array.isArray(entry)) continue
    const message = entry.message
    if (!message || typeof message !== "object" || Array.isArray(message) || message.role !== "assistant") continue
    if (!Array.isArray(message.content)) continue
    return message.content.flatMap(block =>
      block && typeof block === "object" && !Array.isArray(block) && block.type === "text" && typeof block.text === "string"
        ? [block.text]
        : [],
    ).join("\n")
  }
  return ""
}

function mergeCapabilities(local: PiCapability[], remote: PiCapability[]): PiCapability[] {
  const merged = new Map<string, PiCapability>()
  for (const capability of remote) merged.set(capability.name, capability)
  for (const capability of local) merged.set(capability.name, capability)
  return [...merged.values()]
}

async function readFirstLine(filePath: string): Promise<string | undefined> {
  try {
    const handle = await open(filePath, "r")
    try {
      const iterator = handle.readLines({ encoding: "utf8" })[Symbol.asyncIterator]()
      const { value } = await iterator.next()
      return value
    } finally {
      await handle.close()
    }
  } catch {
    return undefined
  }
}

function parseHeaderCwd(line: string): string | undefined {
  try {
    const header = JSON.parse(line) as { cwd?: unknown }
    return typeof header.cwd === "string" && header.cwd ? header.cwd : undefined
  } catch {
    return undefined
  }
}

function withAbort<T>(operation: Promise<T>, signal?: AbortSignal): Promise<T> {
  if (!signal) return operation
  void operation.catch(() => undefined)
  if (signal.aborted) return Promise.reject(abortError())
  return new Promise<T>((resolve, reject) => {
    let settled = false
    const cleanup = () => signal.removeEventListener("abort", onAbort)
    const onAbort = () => {
      if (settled) return
      settled = true
      cleanup()
      reject(abortError())
    }
    signal.addEventListener("abort", onAbort, { once: true })
    operation.then(
      value => {
        if (settled) return
        settled = true
        cleanup()
        resolve(value)
      },
      error => {
        if (settled) return
        settled = true
        cleanup()
        reject(error)
      },
    )
  })
}

function abortError(): Error {
  return Object.assign(new Error("request aborted"), { code: "REQUEST_ABORTED" })
}

function pathKey(path: string): string {
  const resolved = resolve(path)
  return process.platform === "win32" ? resolved.toLowerCase() : resolved
}

function isSessionBusyError(error: unknown): boolean {
  return Boolean(error && typeof error === "object" && "code" in error && error.code === "SESSION_BUSY")
}

async function waitForRetry(delayMs: number, signal?: AbortSignal): Promise<void> {
  if (signal?.aborted) throw signal.reason ?? abortError()
  await new Promise<void>((resolve, reject) => {
    let settled = false
    const timer = setTimeout(() => {
      if (settled) return
      settled = true
      cleanup()
      resolve()
    }, delayMs)
    const cleanup = () => signal?.removeEventListener("abort", onAbort)
    const onAbort = () => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      cleanup()
      reject(signal?.reason ?? abortError())
    }
    signal?.addEventListener("abort", onAbort, { once: true })
  })
}
