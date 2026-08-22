import assert from "node:assert/strict"
import test from "node:test"
import { randomUUID } from "node:crypto"
import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { EventHub } from "../event-hub.ts"
import type { WorkerSession } from "./worker-client.ts"
import type { RuntimeSupervisor } from "./supervisor.ts"
import { SessionHost } from "./session-host.ts"

test("SessionHost notifies the session list when the session file materializes on disk", async () => {
  const sessionFile = join(tmpdir(), `piui-session-host-${randomUUID()}.jsonl`)
  let emitEvent!: (event: { channel: string; head?: unknown }) => void
  const worker = {
    command: async () => ({}),
    getSessionId: () => "session-1",
    getSessionFile: () => sessionFile,
    getCwd: () => ".",
    updateSessionIdentity: () => {},
    onEvent: (listener: (event: { channel: string; head?: unknown }) => void) => {
      emitEvent = listener
      return () => {}
    },
    onCrash: () => () => {},
    onClose: () => () => {},
    dispose: async () => {},
  } as unknown as WorkerSession
  const supervisor = {
    onEvent: () => () => {},
    open: async () => worker,
  } as unknown as RuntimeSupervisor
  const hub = new EventHub()
  const host = new SessionHost(supervisor, hub)

  const updated: unknown[] = []
  const off = hub.subscribe(event => {
    if (event.channel === "sessions.updated") updated.push(event.payload)
  })

  await host.openSession(".", sessionFile)
  // attach 会发一条 attached；清掉，只观察 head 推进的通知
  updated.length = 0
  // head 但文件未落盘（setSessionName 等只改内存）：不是 materialized，
  // 列表磁盘扫描看不到它——不能广播，否则前端重拉后列表永远不出现。
  emitEvent({ channel: "session.head", head: { revision: 1, entryCount: 1 } })
  assert.equal(updated.length, 0)

  // 文件首次落盘 + head：materialized 必发（列表可扫到）
  writeFileSync(sessionFile, '{"type":"session","version":1}\n')
  emitEvent({ channel: "session.head", head: { revision: 2, entryCount: 2 } })
  assert.equal(updated.length, 1)
  assert.deepEqual(updated[0], {
    sessionId: "session-1",
    materialized: true,
  })

  // 原生语义：后续 head 推进（新消息）不再广播列表事件——列表 = 磁盘扫描，
  // 文件已存在，重扫结果不会变；排序/消息数由下一次生命周期事件或显式
  // 刷新时更新。
  emitEvent({ channel: "session.head", head: { revision: 3 } })
  emitEvent({ channel: "session.head", head: { revision: 4, entryCount: 4 } })
  assert.equal(updated.length, 1)

  off()
  host.dispose()
  rmSync(sessionFile, { force: true })
})

test("SessionHost rejects reopening a runtime while it is closing", async () => {
  let releaseAbort!: () => void
  let opens = 0
  const worker = {
    command: async (type: string) => {
      if (type === "abort") return new Promise<void>(resolve => { releaseAbort = resolve })
      return {}
    },
    getSessionId: () => "session-1",
    getSessionFile: () => "session-1.jsonl",
    getCwd: () => ".",
    updateSessionIdentity: () => {},
    onEvent: () => () => {},
    onCrash: () => () => {},
    onClose: () => () => {},
    dispose: async () => {},
  } as unknown as WorkerSession
  const supervisor = {
    onEvent: () => () => {},
    open: async () => {
      opens += 1
      return worker
    },
  } as unknown as RuntimeSupervisor
  const host = new SessionHost(supervisor, new EventHub())

  await host.openSession(".", "session-1.jsonl")
  const closing = host.closeSession("session-1")
  await assert.rejects(host.openSession(".", "session-1.jsonl"), { code: "RUNTIME_CLOSING" })

  releaseAbort()
  await closing
  await host.openSession(".", "session-1.jsonl")
  assert.equal(opens, 2)
})

test("SessionHost retries a busy self-heal attach", async () => {
  let opens = 0
  const worker = {
    command: async (type: string) => type === "tree.get" ? [{ id: "root" }] : {},
    getSessionId: () => "session-1",
    getSessionFile: () => "session-1.jsonl",
    getCwd: () => ".",
    updateSessionIdentity: () => {},
    onEvent: () => () => {},
    onCrash: () => () => {},
    onClose: () => () => {},
    dispose: async () => {},
  } as unknown as WorkerSession
  const supervisor = {
    onEvent: () => () => {},
    catalogCommand: async () => [{ id: "session-1", path: "session-1.jsonl", cwd: "." }],
    open: async () => {
      opens += 1
      if (opens === 1) throw Object.assign(new Error("lock is busy"), { code: "SESSION_BUSY" })
      return worker
    },
  } as unknown as RuntimeSupervisor
  const host = new SessionHost(supervisor, new EventHub())

  assert.deepEqual(await host.sessionQuery("session-1", "tree.get"), [{ id: "root" }])
  assert.equal(opens, 2)
  host.dispose()
})

test("SessionHost reuses an idle runtime for a session switch", async () => {
  let opens = 0
  const worker = {
    command: async (type: string) => {
      if (type === "switchSession") {
        return {
          operation: "switch",
          sourceSessionId: "session-1",
          targetSessionId: "session-2",
          targetSessionFile: "session-2.jsonl",
          targetCwd: ".",
          cancelled: false,
        }
      }
      if (type === "state.get") return { sessionId: "session-2" }
      return {}
    },
    getSessionId: () => "session-1",
    getSessionFile: () => "session-1.jsonl",
    getCwd: () => ".",
    updateSessionIdentity: () => {},
    onEvent: () => () => {},
    onCrash: () => () => {},
    onClose: () => () => {},
    dispose: async () => {},
  } as unknown as WorkerSession
  const supervisor = {
    onEvent: () => () => {},
    open: async () => {
      opens += 1
      return worker
    },
    replaceRuntimeLease: async () => {},
  } as unknown as RuntimeSupervisor
  const host = new SessionHost(supervisor, new EventHub())

  await host.openSession(".", "session-1.jsonl")
  const opened = await host.openSession(".", "session-2.jsonl", undefined, "session-1")

  assert.equal(opens, 1)
  assert.equal(opened.sessionId, "session-2")
  assert.equal(host.getAttached("session-1"), undefined)
  assert.equal(host.getAttached("session-2")?.sessionFile, "session-2.jsonl")
  host.dispose()
})

test("SessionHost routes extension commands by name through the runtime registry", async () => {
  const executed: Array<{ type: string; params?: unknown }> = []
  const worker = {
    command: async (type: string, params?: unknown) => {
      if (type === "registry.get") {
        return {
          sdkVersion: "0.84.0",
          tools: [],
          activeTools: [],
          commands: [{ name: "my-ext-command", description: "extension command" }],
          extensions: [],
          eventHandlers: [],
        }
      }
      if (type === "state.get") return {}
      executed.push({ type, params })
      return { ok: true }
    },
    getSessionId: () => "session-1",
    getSessionFile: () => "session-1.jsonl",
    getCwd: () => ".",
    updateSessionIdentity: () => {},
    onEvent: () => () => {},
    onCrash: () => () => {},
    onClose: () => () => {},
    dispose: async () => {},
  } as unknown as WorkerSession
  const supervisor = {
    onEvent: () => () => {},
    open: async () => worker,
  } as unknown as RuntimeSupervisor
  const host = new SessionHost(supervisor, new EventHub())
  await host.openSession(".", "session-1.jsonl")

  const submitted = await host.executeSessionCommand("session-1", "my-ext-command", { args: "hello" }) as { promise: Promise<unknown> }
  await submitted.promise
  assert.deepEqual(executed, [{ type: "my-ext-command", params: { args: "hello" } }])

  // 注册表里没有的命令仍然响亮 404，不落到 worker。
  await assert.rejects(
    async () => { await host.executeSessionCommand("session-1", "does.not.exist") },
    { code: "UNKNOWN_COMMAND" },
  )
  assert.deepEqual(executed, [{ type: "my-ext-command", params: { args: "hello" } }])
  host.dispose()
})

test("SessionHost rejects unknown session commands on a cold session without spawning a worker", async () => {
  let opens = 0
  const supervisor = {
    onEvent: () => () => {},
    open: async () => {
      opens += 1
      throw new Error("should not spawn")
    },
  } as unknown as RuntimeSupervisor
  const host = new SessionHost(supervisor, new EventHub())

  await assert.rejects(
    async () => { await host.executeSessionCommand("cold-session", "my-ext-command") },
    { code: "UNKNOWN_COMMAND" },
  )
  assert.equal(opens, 0)
  host.dispose()
})

test("SessionHost validates extension tool arguments against Pi's own tool schema", async () => {
  const executed: Array<{ type: string; params?: unknown }> = []
  const worker = {
    command: async (type: string, params?: unknown) => {
      if (type === "registry.get") {
        return {
          sdkVersion: "0.84.0",
          tools: [{
            name: "my-tool",
            description: "extension tool",
            parameters: {
              type: "object",
              properties: { value: { type: "string" } },
              required: ["value"],
              additionalProperties: false,
            },
          }],
          activeTools: [],
          commands: [],
          extensions: [],
          eventHandlers: [],
        }
      }
      if (type === "state.get") return {}
      executed.push({ type, params })
      return { ok: true }
    },
    getSessionId: () => "session-1",
    getSessionFile: () => "session-1.jsonl",
    getCwd: () => ".",
    updateSessionIdentity: () => {},
    onEvent: () => () => {},
    onCrash: () => () => {},
    onClose: () => () => {},
    dispose: async () => {},
  } as unknown as WorkerSession
  const supervisor = {
    onEvent: () => () => {},
    open: async () => worker,
  } as unknown as RuntimeSupervisor
  const host = new SessionHost(supervisor, new EventHub())
  await host.openSession(".", "session-1.jsonl")

  // 畸形入参：schema 来自 Pi 的工具定义，在 HTTP 边界响亮 400。
  await assert.rejects(
    async () => { await host.executeSessionCommand("session-1", "my-tool", { value: 42 }) },
    { code: "INVALID_REQUEST" },
  )
  assert.deepEqual(executed, [])

  const submitted = await host.executeSessionCommand("session-1", "my-tool", { value: "ok" }) as { promise: Promise<unknown> }
  await submitted.promise
  assert.deepEqual(executed, [{ type: "my-tool", params: { value: "ok" } }])
  host.dispose()
})

test("SessionHost reaps an idle runtime without prewarming", async () => {
  let prewarmed = 0
  const worker = {
    command: async (type: string) => type === "state.get" ? { sessionId: "idle-session" } : {},
    getSessionId: () => "idle-session",
    getSessionFile: () => "idle-session.jsonl",
    getCwd: () => "/workspace",
    updateSessionIdentity: () => {},
    onEvent: () => () => {},
    onCrash: () => () => {},
    onClose: () => () => {},
    dispose: async () => {
      // 句柄 dispose = session.close（关 runtime，不杀进程）
    },
  } as unknown as WorkerSession
  const supervisor = {
    onEvent: () => () => {},
    open: async () => worker,
    prewarm: async () => {
      prewarmed += 1
    },
  } as unknown as RuntimeSupervisor
  const host = new SessionHost(supervisor, new EventHub())
  await host.openSession("/workspace", "idle-session.jsonl")

  // 把 lastAccess 改成过去，让 reaper 判定该会话空闲
  const lastAccess = (host as unknown as { lastAccess: Map<string, number> }).lastAccess
  lastAccess.set("idle-session", Date.now() - 10 * 60_000)

  try {
    // reaper 每 30s 跑一次，直接触发内部回收逻辑
    const reap = (host as unknown as { reapIdleRuntimes(): Promise<void> }).reapIdleRuntimes
    await reap.call(host)
  } finally {
    delete process.env.PIUI_SESSION_IDLE_TTL_MS
  }

  assert.equal(host.getAttached("idle-session"), undefined)
  // 单共享进程架构：回收后不再补预热（worker 常驻，无需预热进程）
  assert.equal(prewarmed, 0)
  host.dispose()
})

 test("SessionHost creates independent child runtimes and aborts only the selected child", async () => {
  const root = join(tmpdir(), `piui-child-host-${randomUUID()}`)
  const parentFile = join(root, "parent.jsonl")
  const childFiles = [join(root, "child-a.jsonl"), join(root, "child-b.jsonl")]
  mkdirSync(root, { recursive: true })
  writeFileSync(parentFile, '{"type":"session","version":1,"id":"root","cwd":"' + root.replaceAll("\\", "\\\\") + '"}\n')
  let childIndex = 0
  const aborted: string[] = []
  const disposed: string[] = []
  const makeWorker = (sessionId: string, sessionFile: string) => ({
    command: async (type: string) => {
      if (type === "abort") aborted.push(sessionId)
      return type === "state.get" ? { sessionId } : {}
    },
    getSessionId: () => sessionId,
    getSessionFile: () => sessionFile,
    getCwd: () => root,
    updateSessionIdentity: () => {},
    onEvent: () => () => {},
    onCrash: () => () => {},
    onClose: () => () => {},
    dispose: async () => { disposed.push(sessionId) },
  }) as unknown as WorkerSession
  const supervisor = {
    onEvent: () => () => {},
    open: async (_cwd: string, sessionFile?: string) => sessionFile
      ? makeWorker("root", parentFile)
      : makeWorker(`child-${childIndex + 1}`, childFiles[childIndex++]!),
  } as unknown as RuntimeSupervisor
  const host = new SessionHost(supervisor, new EventHub())
  try {
    await host.openSession(root, parentFile)
    const [first, second] = await Promise.all([
      host.createChildSession({ parentSessionId: "root", agentId: "agent-a", cwd: root }),
      host.createChildSession({ parentSessionId: "root", agentId: "agent-b", cwd: root }),
    ])
    assert.notEqual(first.sessionId, second.sessionId)
    assert.deepEqual((await host.listChildSessions("root")).map(item => item.agentId).sort(), ["agent-a", "agent-b"])
    await host.closeChildSession(first.sessionId)
    assert.deepEqual(aborted, [first.sessionId])
    assert.deepEqual(disposed, [first.sessionId])
    assert.ok(host.getAttached(second.sessionId))
    assert.ok(host.getAttached("root"))
  } finally {
    host.dispose()
    rmSync(root, { recursive: true, force: true })
  }
})

test("SessionHost reuses one retained child by canonical taskPath after agent identity changes", async () => {
  const root = join(tmpdir(), `piui-child-task-path-${randomUUID()}`)
  const parentFile = join(root, "parent.jsonl")
  const childFile = join(root, "child.jsonl")
  mkdirSync(root, { recursive: true })
  writeFileSync(parentFile, '{"type":"session","version":1,"id":"root","cwd":"' + root.replaceAll("\\", "\\\\") + '"}\n')
  let childOpens = 0
  const worker = (id: string, file: string) => ({
    command: async (type: string) => type === "state.get" ? { sessionId: id } : {},
    getSessionId: () => id, getSessionFile: () => file, getCwd: () => root,
    updateSessionIdentity: () => {}, onEvent: () => () => {}, onCrash: () => () => {}, onClose: () => () => {}, dispose: async () => {},
  }) as unknown as WorkerSession
  const supervisor = { onEvent: () => () => {}, open: async (_cwd: string, file?: string) => file
    ? worker(file === parentFile ? "root" : "child", file)
    : worker(`child-${++childOpens}`, childFile) } as unknown as RuntimeSupervisor
  const host = new SessionHost(supervisor, new EventHub())
  try {
    await host.openSession(root, parentFile)
    const first = await host.createChildSession({ parentSessionId: "root", agentId: "agent-old", taskPath: "/worker/fix", cwd: root })
    const second = await host.createChildSession({ parentSessionId: "root", agentId: "agent-new", taskPath: "/worker/fix", cwd: root })
    assert.equal(second.sessionId, first.sessionId)
    assert.equal((await host.listChildSessions("root")).length, 1)
    assert.equal((await host.listChildSessions("root"))[0]?.taskPath, "/worker/fix")
  } finally { host.dispose(); rmSync(root, { recursive: true, force: true }) }
})
test("SessionHost closes root children and marks relations closed", async () => {
  const root = join(tmpdir(), `piui-child-recovery-${randomUUID()}`)
  const parentFile = join(root, "parent.jsonl")
  const childFile = join(root, "child.jsonl")
  mkdirSync(root, { recursive: true })
  writeFileSync(parentFile, '{"type":"session","version":1,"id":"root","cwd":"' + root.replaceAll("\\", "\\\\") + '"}\n')
  const disposed: string[] = []
  const makeWorker = (sessionId: string, sessionFile: string) => ({
    command: async (type: string) => type === "state.get" ? { sessionId } : {},
    getSessionId: () => sessionId, getSessionFile: () => sessionFile, getCwd: () => root,
    updateSessionIdentity: () => {}, onEvent: () => () => {}, onCrash: () => () => {}, onClose: () => () => {},
    dispose: async () => { disposed.push(sessionId) },
  }) as unknown as WorkerSession
  const supervisor = {
    onEvent: () => () => {},
    open: async (_cwd: string, sessionFile?: string) => sessionFile === childFile
      ? makeWorker("child", childFile)
      : sessionFile ? makeWorker("root", parentFile) : makeWorker("child", childFile),
  } as unknown as RuntimeSupervisor
  const host = new SessionHost(supervisor, new EventHub())
  try {
    await host.openSession(root, parentFile)
    const child = await host.createChildSession({ parentSessionId: "root", agentId: "retained", cwd: root })
    assert.equal(child.sessionId, "child")
    await host.closeSession("root")
    assert.deepEqual(disposed.sort(), ["child", "root"])
    const relations = JSON.parse(readFileSync(join(root, ".piui-child-sessions.json"), "utf8")) as Array<{ sessionId: string; closedAt?: string }>
    assert.equal(typeof relations.find(item => item.sessionId === "child")?.closedAt, "string")
  } finally { host.dispose(); rmSync(root, { recursive: true, force: true }) }
})
test("SessionHost preserves projection history when the parent runtime closes", async () => {
  const root = join(tmpdir(), "piui-projection-recovery-" + randomUUID())
  const parentFile = join(root, "parent.jsonl")
  const projectionFile = join(root, "projection.jsonl")
  mkdirSync(root, { recursive: true })
  writeFileSync(parentFile, '{"type":"session","version":1,"id":"root"}\n')
  const disposed: string[] = []
  const worker = (id: string, file: string) => ({
    command: async () => ({}),
    getSessionId: () => id, getSessionFile: () => file, getCwd: () => root,
    updateSessionIdentity: () => {}, onEvent: () => () => {}, onCrash: () => () => {}, onClose: () => () => {},
    dispose: async () => { disposed.push(id) },
  }) as unknown as WorkerSession
  const supervisor = {
    onEvent: () => () => {},
    open: async (_cwd: string, file?: string) => file === parentFile
      ? worker("root", parentFile)
      : worker("projection", projectionFile),
  } as unknown as RuntimeSupervisor
  const host = new SessionHost(supervisor, new EventHub())
  try {
    await host.openSession(root, parentFile)
    const projection = await host.createProjectionSession({ parentSessionId: "root", toolCallId: "call-history", itemKey: "consult", title: "Consult" })
    await host.closeSession("root")
    assert.deepEqual(disposed.sort(), ["projection", "root"])
    const stored = JSON.parse(readFileSync(join(root, ".piui-child-sessions.json"), "utf8")) as Array<{ sessionId: string; kind?: string; closedAt?: string }>
    const storedProjection = stored.find(item => item.sessionId === projection.sessionId)
    assert.equal(storedProjection?.kind, "projection")
    assert.equal(storedProjection?.closedAt, undefined)
    await host.openSession(root, parentFile)
    const restored = await host.listChildSessions("root")
    assert.equal(restored.some(item => item.sessionId === projection.sessionId && item.kind === "projection"), true)
  } finally { host.dispose(); rmSync(root, { recursive: true, force: true }) }
})
test("SessionHost rebinds a retained child runtime after host restart", async () => {
  const root = join(tmpdir(), `piui-child-rebind-${randomUUID()}`)
  const parentFile = join(root, "parent.jsonl")
  const childFile = join(root, "child.jsonl")
  mkdirSync(root, { recursive: true })
  writeFileSync(parentFile, '{"type":"session","version":1,"id":"root","cwd":"' + root.replaceAll("\\", "\\\\") + '"}\n')
  writeFileSync(childFile, '{"type":"session","version":1,"id":"child","cwd":"' + root.replaceAll("\\", "\\\\") + '"}\n')
  const opened: string[] = []
  const worker = (id: string, file: string) => ({
    command: async (type: string) => type === "state.get" ? { sessionId: id } : {},
    getSessionId: () => id, getSessionFile: () => file, getCwd: () => root,
    updateSessionIdentity: () => {}, onEvent: () => () => {}, onCrash: () => () => {}, onClose: () => () => {}, dispose: async () => {},
  }) as unknown as WorkerSession
  const supervisor = { onEvent: () => () => {}, open: async (_cwd: string, file?: string) => {
    opened.push(file ?? "new"); return file === parentFile ? worker("root", parentFile) : worker("child", childFile)
  } } as unknown as RuntimeSupervisor
  const first = new SessionHost(supervisor, new EventHub())
  try {
    await first.openSession(root, parentFile)
    await first.createChildSession({ parentSessionId: "root", agentId: "retained", cwd: root })
  } finally { first.dispose() }
  const second = new SessionHost(supervisor, new EventHub())
  try {
    await second.openSession(root, parentFile)
    const relation = await second.createChildSession({ parentSessionId: "root", agentId: "retained", cwd: root })
    assert.equal(relation.sessionId, "child")
    assert.equal(second.getAttached("child")?.sessionFile, childFile)
    assert.ok(opened.includes(childFile))
  } finally { second.dispose(); rmSync(root, { recursive: true, force: true }) }
})
test("SessionHost persists read-only projections, reuses their source key, and rejects prompt", async () => {
  const root = join(tmpdir(), `piui-projection-${randomUUID()}`)
  const parentFile = join(root, "parent.jsonl")
  const projectionFile = join(root, "projection.jsonl")
  mkdirSync(root, { recursive: true })
  writeFileSync(parentFile, '{"type":"session","version":1,"id":"root"}\n')
  const commands: Array<{ id: string; type: string; params?: unknown }> = []
  let hostHandler: ((call: any) => Promise<unknown>) | undefined
  const worker = (id: string, file: string) => ({
    command: async (type: string, params?: unknown) => { commands.push({ id, type, params }); return {} },
    getSessionId: () => id, getSessionFile: () => file, getCwd: () => root,
    updateSessionIdentity: () => {}, onEvent: () => () => {}, onCrash: () => () => {}, onClose: () => () => {}, dispose: async () => {},
  }) as unknown as WorkerSession
  const supervisor = {
    onEvent: () => () => {},
    setSubagentHostHandler: (handler: (call: any) => Promise<unknown>) => { hostHandler = handler },
    open: async (_cwd: string, file?: string) => file === parentFile ? worker("root", parentFile) : worker("projection", projectionFile),
  } as unknown as RuntimeSupervisor
  const host = new SessionHost(supervisor, new EventHub())
  try {
    await host.openSession(root, parentFile)
    const [first, second] = await Promise.all([
      host.createProjectionSession({ parentSessionId: "root", toolCallId: "call-1", itemKey: "reviewer", title: "Review" }),
      host.createProjectionSession({ parentSessionId: "root", toolCallId: "call-1", itemKey: "reviewer", title: "Review" }),
    ])
    assert.equal(first.sessionId, second.sessionId)
    assert.equal(first.kind, "projection")
    assert.equal(first.capabilities?.prompt, false)
    await hostHandler!({ type: "subagent.projection.update", sourceSessionId: "root", projectionSessionId: first.sessionId, update: { status: "completed", result: "ok" } })
    assert.ok(commands.some(command => command.id === "projection" && command.type === "appendCustomEntry"))
    await assert.rejects(Promise.resolve(host.executeSessionCommand(first.sessionId, "prompt", { text: "no" }) as any), (error: any) => error?.code === "FORBIDDEN")
    await host.executeSessionCommand(first.sessionId, "abort")
    assert.ok(commands.some(command => command.id === "root" && command.type === "abort"))
    assert.ok(!commands.some(command => command.id === "projection" && command.type === "abort"))
    const stored = JSON.parse(readFileSync(join(root, ".piui-child-sessions.json"), "utf8")) as Array<{ kind?: string; sourceToolCallId?: string }>
    assert.equal(stored[0]?.kind, "projection")
    assert.equal(stored[0]?.sourceToolCallId, "call-1")
  } finally { host.dispose(); rmSync(root, { recursive: true, force: true }) }
})
