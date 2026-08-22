import { dirname, join } from "node:path"
import { mkdir, readFile, rename, writeFile } from "node:fs/promises"
import { randomUUID } from "node:crypto"

export type ChildSessionKind = "retained" | "projection"
export type ChildSessionCapabilities = { prompt: boolean; steer: boolean; followUp: boolean; abort: boolean; close: boolean }
export type ChildSessionRecord = {
  version: 1
  kind?: ChildSessionKind
  capabilities?: ChildSessionCapabilities
  sourceToolCallId?: string
  sourceItemKey?: string
  projectionStatus?: "running" | "completed" | "error" | "interrupted"
  settledAt?: string
  agentId: string
  taskPath?: string
  sessionId: string
  sessionFile: string
  parentSessionId: string
  rootSessionId: string
  cwd: string
  title?: string
  createdAt: string
  closedAt?: string
}
function relationFile(sessionFile: string): string { return join(dirname(sessionFile), ".piui-child-sessions.json") }
export class ChildSessionStore {
  private readonly mutations = new Map<string, Promise<void>>()
  async listAll(sessionFiles: string[]): Promise<ChildSessionRecord[]> { const paths = [...new Set(sessionFiles.map(relationFile))]; const groups = await Promise.all(paths.map(async path => { await this.mutations.get(path)?.catch(() => undefined); return this.read(path) })); return groups.flat() }
  async list(parentSessionFile: string): Promise<ChildSessionRecord[]> { const path = relationFile(parentSessionFile); await this.mutations.get(path)?.catch(() => undefined); return this.read(path) }
  add(parentSessionFile: string, input: Omit<ChildSessionRecord, "version" | "createdAt">): Promise<ChildSessionRecord> { const record: ChildSessionRecord = { ...input, version: 1, createdAt: new Date().toISOString() }; return this.mutate(parentSessionFile, records => ({ records: [...records.filter(item => item.sessionId !== record.sessionId), record], result: record })) }
  update(parentSessionFile: string, sessionId: string, patch: Partial<Pick<ChildSessionRecord, "projectionStatus" | "settledAt" | "title">>): Promise<ChildSessionRecord | undefined> { return this.mutate(parentSessionFile, records => { const found = records.find(item => item.sessionId === sessionId); if (!found) return { records, result: undefined }; const updated = { ...found, ...patch }; return { records: records.map(item => item.sessionId === sessionId ? updated : item), result: updated } }) }
  close(parentSessionFile: string, sessionId: string): Promise<ChildSessionRecord | undefined> { return this.mutate(parentSessionFile, records => { const found = records.find(item => item.sessionId === sessionId && !item.closedAt); if (!found) return { records, result: undefined }; const closed = { ...found, closedAt: new Date().toISOString() }; return { records: records.map(item => item.sessionId === sessionId ? closed : item), result: closed } }) }
  private async mutate<T>(parentSessionFile: string, update: (records: ChildSessionRecord[]) => { records: ChildSessionRecord[]; result: T }): Promise<T> { const target = relationFile(parentSessionFile); const previous = this.mutations.get(target) ?? Promise.resolve(); let result!: T; const mutation = previous.catch(() => undefined).then(async () => { const updated = update(await this.read(target)); result = updated.result; await this.write(target, updated.records) }); this.mutations.set(target, mutation); try { await mutation; return result } finally { if (this.mutations.get(target) === mutation) this.mutations.delete(target) } }
  private async read(path: string): Promise<ChildSessionRecord[]> { try { const parsed: unknown = JSON.parse(await readFile(path, "utf8")); if (!Array.isArray(parsed)) throw new Error("invalid child session relation file"); return parsed.filter(isRecord) } catch (error) { if ((error as NodeJS.ErrnoException).code === "ENOENT") return []; throw error } }
  private async write(target: string, records: ChildSessionRecord[]): Promise<void> { const temporary = `${target}.${randomUUID()}.tmp`; await mkdir(dirname(target), { recursive: true }); await writeFile(temporary, `${JSON.stringify(records, null, 2)}\n`, "utf8"); await rename(temporary, target) }
}
function isRecord(value: unknown): value is ChildSessionRecord { if (!value || typeof value !== "object") return false; const item = value as Partial<ChildSessionRecord>; return item.version === 1 && (item.kind === undefined || item.kind === "retained" || item.kind === "projection") && typeof item.agentId === "string" && (item.taskPath === undefined || typeof item.taskPath === "string") && typeof item.sessionId === "string" && typeof item.sessionFile === "string" && typeof item.parentSessionId === "string" && typeof item.rootSessionId === "string" && typeof item.cwd === "string" && typeof item.createdAt === "string" }
