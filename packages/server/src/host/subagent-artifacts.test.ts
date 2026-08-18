import assert from "node:assert/strict"
import { mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import path from "node:path"
import { afterEach, describe, it } from "node:test"
import { readSubagentArtifact } from "./subagent-artifacts.ts"

const cleanups: string[] = []

afterEach(() => {
  for (const target of cleanups.splice(0)) rmSync(target, { recursive: true, force: true })
})

function fixture(prefix = "piui-subagent-artifact-"): string {
  const root = mkdtempSync(path.join(tmpdir(), prefix))
  cleanups.push(root)
  return root
}

describe("readSubagentArtifact", () => {
  it("reads UTF-8 artifacts in byte ranges without corrupting page boundaries", async () => {
    const root = fixture()
    const file = path.join(root, "worker_transcript.jsonl")
    const source = `${JSON.stringify({ text: "第一段" })}\n${JSON.stringify({ text: "second" })}\n`
    writeFileSync(file, source, "utf8")

    const first = await readSubagentArtifact(file, { allowedRoots: [root], maxBytes: 17 })
    const second = await readSubagentArtifact(file, {
      allowedRoots: [root],
      offset: first.nextOffset,
      maxBytes: 17,
    })
    const third = second.complete
      ? undefined
      : await readSubagentArtifact(file, {
          allowedRoots: [root],
          offset: second.nextOffset,
          maxBytes: 17,
        })

    assert.equal(first.offset, 0)
    assert.ok(first.nextOffset > first.offset)
    assert.equal([first.content, second.content, third?.content ?? ""].join(""), source)
    assert.equal((third ?? second).complete, true)
    assert.equal((third ?? second).nextOffset, Buffer.byteLength(source))
    assert.equal(first.size, Buffer.byteLength(source))
    assert.ok(first.mtimeMs > 0)
  })

  it("allows artifacts under an explicitly approved workspace root", async () => {
    const workspace = fixture("piui-subagent-workspace-")
    const file = path.join(workspace, ".pi", "subagents", "artifacts", "run_output.md")
    const parent = path.dirname(file)
    const { mkdirSync } = await import("node:fs")
    mkdirSync(parent, { recursive: true })
    writeFileSync(file, "workspace output", "utf8")

    const result = await readSubagentArtifact(file, { allowedRoots: [workspace] })

    assert.equal(result.content, "workspace output")
    assert.equal(result.complete, true)
  })

  it("rejects files outside the approved roots", async () => {
    const allowed = fixture("piui-subagent-allowed-")
    const outside = fixture("piui-subagent-outside-")
    const file = path.join(outside, "status.json")
    writeFileSync(file, "{}", "utf8")

    await assert.rejects(
      readSubagentArtifact(file, { allowedRoots: [allowed] }),
      /approved subagent artifact roots/i,
    )
  })

  it("rejects symbolic-link artifacts", async t => {
    const root = fixture()
    const target = path.join(root, "target.jsonl")
    const link = path.join(root, "linked.jsonl")
    writeFileSync(target, "{}\n", "utf8")
    try {
      symlinkSync(target, link, "file")
    } catch (error) {
      const code = (error as NodeJS.ErrnoException).code
      if (code === "EPERM" || code === "EACCES") {
        t.skip("symlinks are unavailable on this Windows host")
        return
      }
      throw error
    }

    await assert.rejects(
      readSubagentArtifact(link, { allowedRoots: [root] }),
      /symbolic link/i,
    )
  })

  it("rejects unsupported artifact extensions", async () => {
    const root = fixture()
    const file = path.join(root, "secret.txt")
    writeFileSync(file, "nope", "utf8")

    await assert.rejects(
      readSubagentArtifact(file, { allowedRoots: [root] }),
      /unsupported subagent artifact extension/i,
    )
  })
})
