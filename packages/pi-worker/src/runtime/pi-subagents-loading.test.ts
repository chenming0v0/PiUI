import assert from 'node:assert/strict'
import test from 'node:test'
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { loadPiSdk } from '../sdk-host.ts'
import { RealPiSession, type ExtensionHostActions } from './real-session.ts'

await loadPiSdk()

test('loads the real pi-subagents extension and exposes stateful tools', async () => {
  const root = mkdtempSync(path.join(tmpdir(), 'piui-subagents-load-'))
  const cwd = path.join(root, 'workspace'); const agentDir = path.join(root, 'agent'); mkdirSync(cwd); mkdirSync(agentDir)
  const host: ExtensionHostActions = {
    reserveReplacement: async () => undefined, commitReplacement: async () => undefined, abortReplacement: async () => undefined,
    requestShutdown: () => undefined, ensureSubagentSession: async () => ({ sessionId: 'child' }),
    runSubagentTurn: async () => ({ sessionId: 'child', output: '', exitCode: 0 }), deliverSubagentMessage: async () => false,
    abortSubagent: async () => undefined, releaseSubagent: async () => undefined,
  }
  let session: RealPiSession | undefined
  try {
    session = await RealPiSession.open(cwd, undefined, { agentDir, hostActions: host })
    await session.initializeExtensions()
    const registry = session.getRegistry()
    assert.ok(registry.tools.some(tool => tool.name === 'subagent_spawn'))
  } finally { await session?.dispose(); rmSync(root, { recursive: true, force: true }) }
})
