import { existsSync } from "node:fs"
import { dirname, isAbsolute, join, resolve } from "node:path"
import { fileURLToPath } from "node:url"

export interface NativeTaskExtensionResolution {
  path?: string
  source?: "env" | "workspace" | "module"
}

export function resolveNativeTaskExtensionPath(
  env: NodeJS.ProcessEnv = process.env,
  cwd = process.cwd(),
  moduleDirectory = dirname(fileURLToPath(import.meta.url)),
): NativeTaskExtensionResolution {
  const explicit = env.PIUI_NATIVE_TASK_EXTENSION?.trim() || env.PIUI_NATIVE_TASK_ROOT?.trim()
  if (explicit) {
    const candidate = resolveExtensionEntry(explicit)
    if (!candidate) {
      throw Object.assign(new Error(`Native task extension path does not exist: ${explicit}`), {
        code: "NATIVE_TASK_EXTENSION_NOT_FOUND",
      })
    }
    return { path: candidate, source: "env" }
  }

  const candidates: Array<[string, NativeTaskExtensionResolution["source"]]> = [
    [join(cwd, "temp", "pi-native-task"), "workspace" as const],
    [join(moduleDirectory, "..", "..", "..", "temp", "pi-native-task"), "module" as const],
    [env.PIUI_PROJECT_ROOT ? join(env.PIUI_PROJECT_ROOT, "temp", "pi-native-task") : "", "workspace" as const],
  ]
  for (const [candidateRoot, source] of candidates) {
    const entry = candidateRoot ? resolveExtensionEntry(candidateRoot) : undefined
    if (entry) return { path: entry, source }
  }
  throw Object.assign(new Error("Native task extension is not installed. Set PIUI_NATIVE_TASK_EXTENSION or provide PiUI/temp/pi-native-task."), {
    code: "NATIVE_TASK_EXTENSION_NOT_FOUND",
  })
}

function resolveExtensionEntry(value: string): string | undefined {
  const absolute = isAbsolute(value) ? value : resolve(value)
  if (!existsSync(absolute)) return undefined
  return absolute.toLowerCase().endsWith(".ts") || absolute.toLowerCase().endsWith(".js")
    ? absolute
    : join(absolute, "src", "index.ts")
}
