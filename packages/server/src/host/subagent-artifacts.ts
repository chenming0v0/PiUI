import { homedir, tmpdir } from "node:os"
import { lstat, open, realpath } from "node:fs/promises"
import path from "node:path"

const DEFAULT_PAGE_BYTES = 512 * 1024
const MAX_PAGE_BYTES = 2 * 1024 * 1024
const MAX_ARTIFACT_BYTES = 64 * 1024 * 1024
const ALLOWED_EXTENSIONS = new Set([".json", ".jsonl", ".log", ".md"])

export type SubagentArtifactReadOptions = {
  offset?: number
  maxBytes?: number
  workspaceRoot?: string
  allowedRoots?: string[]
}

export type SubagentArtifactReadResponse = {
  path: string
  content: string
  offset: number
  nextOffset: number
  size: number
  complete: boolean
  mtimeMs: number
}

export async function readSubagentArtifact(
  filePath: string,
  options: SubagentArtifactReadOptions = {},
): Promise<SubagentArtifactReadResponse> {
  if (!path.isAbsolute(filePath)) throw invalidArtifact("subagent artifact path must be absolute")
  if (!ALLOWED_EXTENSIONS.has(path.extname(filePath).toLowerCase())) {
    throw invalidArtifact("unsupported subagent artifact extension")
  }

  const offset = options.offset ?? 0
  const maxBytes = options.maxBytes ?? DEFAULT_PAGE_BYTES
  if (!Number.isSafeInteger(offset) || offset < 0) throw invalidArtifact("subagent artifact offset must be a non-negative integer")
  if (!Number.isSafeInteger(maxBytes) || maxBytes < 1 || maxBytes > MAX_PAGE_BYTES) {
    throw invalidArtifact(`subagent artifact maxBytes must be between 1 and ${MAX_PAGE_BYTES}`)
  }

  const pathStat = await lstat(filePath).catch(error => {
    throw artifactAccessError("subagent artifact does not exist", error)
  })
  if (pathStat.isSymbolicLink()) throw invalidArtifact("symbolic link subagent artifacts are not allowed")
  if (!pathStat.isFile()) throw invalidArtifact("subagent artifact path is not a file")
  if (pathStat.size > MAX_ARTIFACT_BYTES) throw invalidArtifact("subagent artifact exceeds the 64 MiB read limit")
  if (offset > pathStat.size) throw invalidArtifact("subagent artifact offset exceeds file size")

  const canonicalPath = await realpath(filePath)
  const roots = options.allowedRoots ?? defaultAllowedRoots(options.workspaceRoot)
  const canonicalRoots = await Promise.all(roots.map(canonicalRoot))
  if (!canonicalRoots.some(root => isWithinRoot(canonicalPath, root))) {
    throw forbiddenArtifact("subagent artifact is outside the approved subagent artifact roots")
  }

  const requestedBytes = Math.min(maxBytes, pathStat.size - offset)
  const handle = await open(canonicalPath, "r")
  try {
    const opened = await handle.stat()
    if (!opened.isFile()) throw invalidArtifact("subagent artifact path is not a file")
    if (opened.dev !== pathStat.dev || opened.ino !== pathStat.ino) {
      throw forbiddenArtifact("subagent artifact target changed during read")
    }

    const buffer = Buffer.alloc(requestedBytes)
    const { bytesRead } = requestedBytes > 0
      ? await handle.read(buffer, 0, requestedBytes, offset)
      : { bytesRead: 0 }
    const payload = buffer.subarray(0, bytesRead)
    const safeLength = utf8PrefixLength(payload)
    const consumed = safeLength > 0 || bytesRead === 0 ? safeLength : bytesRead
    const content = payload.subarray(0, consumed).toString("utf8")
    const nextOffset = offset + consumed

    return {
      path: canonicalPath,
      content,
      offset,
      nextOffset,
      size: opened.size,
      complete: nextOffset >= opened.size,
      mtimeMs: opened.mtimeMs,
    }
  } finally {
    await handle.close()
  }
}

function defaultAllowedRoots(workspaceRoot?: string): string[] {
  const agentRoot = process.env.PI_AGENT_DIR?.trim() || path.join(homedir(), ".pi", "agent")
  return [tmpdir(), agentRoot, ...(workspaceRoot ? [workspaceRoot] : [])]
}

async function canonicalRoot(root: string): Promise<string> {
  try {
    return await realpath(path.resolve(root))
  } catch {
    return path.resolve(root)
  }
}

function isWithinRoot(candidate: string, root: string): boolean {
  const normalizedCandidate = path.resolve(candidate)
  const normalizedRoot = path.resolve(root)
  const relative = path.relative(normalizedRoot, normalizedCandidate)
  if (process.platform === "win32") {
    const candidateKey = normalizedCandidate.toLowerCase()
    const rootKey = normalizedRoot.toLowerCase()
    if (candidateKey === rootKey) return true
    const keyRelative = path.relative(rootKey, candidateKey)
    return keyRelative !== "" && !keyRelative.startsWith("..") && !path.isAbsolute(keyRelative)
  }
  return relative === "" || (!relative.startsWith("..") && !path.isAbsolute(relative))
}

function utf8PrefixLength(buffer: Buffer): number {
  if (buffer.length === 0) return 0
  const decoder = new TextDecoder("utf-8", { fatal: true })
  const minimum = Math.max(0, buffer.length - 3)
  for (let length = buffer.length; length >= minimum; length -= 1) {
    try {
      decoder.decode(buffer.subarray(0, length))
      return length
    } catch {
      // A ranged read can end inside one UTF-8 sequence; trim only that tail.
    }
  }
  return buffer.length
}

function invalidArtifact(message: string): Error {
  return Object.assign(new Error(message), { code: "INVALID_REQUEST" })
}

function forbiddenArtifact(message: string): Error {
  return Object.assign(new Error(message), { code: "FORBIDDEN" })
}

function artifactAccessError(message: string, cause: unknown): Error {
  return Object.assign(new Error(message, { cause: cause instanceof Error ? cause : undefined }), { code: "NOT_FOUND" })
}
