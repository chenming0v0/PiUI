import assert from "node:assert/strict"
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import path from "node:path"
import { describe, it } from "node:test"
import { resolveNativeTaskExtensionPath } from "./native-task-extension.ts"

describe("native task extension resolution", () => {
  it("resolves the workspace plugin entry", () => {
    const root = mkdtempSync(path.join(tmpdir(), "piui-native-task-resolution-"))
    try {
      mkdirSync(path.join(root, "temp", "pi-native-task", "src"), { recursive: true })
      writeFileSync(path.join(root, "temp", "pi-native-task", "src", "index.ts"), "export default () => {}")
      const result = resolveNativeTaskExtensionPath({}, root)
      assert.equal(result.path, path.join(root, "temp", "pi-native-task", "src", "index.ts"))
      assert.equal(result.source, "workspace")
    } finally {
      rmSync(root, { recursive: true, force: true })
    }
  })

  it("finds the workspace plugin from an arbitrary process cwd", () => {
    const result = resolveNativeTaskExtensionPath({}, "C:\\definitely-not-piui")
    assert.equal(result.source, "module")
    assert.match(result.path ?? "", /temp[\\/]pi-native-task[\\/]src[\\/]index\.ts$/)
  })
  it("fails loudly when the plugin is unavailable", () => {
    assert.throws(
      () => resolveNativeTaskExtensionPath({}, "C:\\definitely-not-piui", "C:\\missing-piui-worker-module"),
      /Native task extension is not installed/,
    )
  })
  it("resolves an explicit extension path and rejects missing paths", () => {
    const root = mkdtempSync(path.join(tmpdir(), "piui-native-task-resolution-"))
    try {
      const entry = path.join(root, "index.ts")
      writeFileSync(entry, "export default () => {}")
      assert.deepEqual(resolveNativeTaskExtensionPath({ PIUI_NATIVE_TASK_EXTENSION: entry }, "/missing"), {
        path: entry,
        source: "env",
      })
      assert.throws(
        () => resolveNativeTaskExtensionPath({ PIUI_NATIVE_TASK_EXTENSION: path.join(root, "missing") }, "/missing"),
        /Native task extension path does not exist/,
      )
    } finally {
      rmSync(root, { recursive: true, force: true })
    }
  })
})
