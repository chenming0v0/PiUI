import assert from "node:assert/strict"
import { mkdtemp, readFile, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import test from "node:test"
import { ChildSessionStore } from "./child-session-store.ts"

test("ChildSessionStore serializes parallel children and closes only its target", async () => {
  const root = await mkdtemp(join(tmpdir(), "piui-child-store-"))
  try {
    const parent = join(root, "parent.jsonl")
    const store = new ChildSessionStore()
    await Promise.all(["a", "b"].map(id => store.add(parent, {
      agentId: `agent-${id}`,
      sessionId: `child-${id}`,
      sessionFile: join(root, `child-${id}.jsonl`),
      parentSessionId: "root",
      rootSessionId: "root",
      cwd: root,
    })))
    assert.deepEqual((await store.list(parent)).map(item => item.sessionId), ["child-a", "child-b"])
    await store.close(parent, "child-a")
    const records = await store.list(parent)
    assert.equal(typeof records.find(item => item.sessionId === "child-a")?.closedAt, "string")
    assert.equal(records.find(item => item.sessionId === "child-b")?.closedAt, undefined)
    assert.equal(JSON.parse(await readFile(join(root, ".piui-child-sessions.json"), "utf8")).length, 2)
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})