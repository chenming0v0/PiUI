import assert from 'node:assert/strict'
import test from 'node:test'
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { loadPiSdk } from '../sdk-host.ts'
import { preferPiUiSubagentsAdapter, RealPiSession, type ExtensionHostActions } from './real-session.ts'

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
    const names = new Set(registry.tools.map(tool => tool.name))
    for (const name of ['subagent_spawn', 'subagent_send', 'subagent_consult', 'subagent', 'subagent_manage', 'subagent_mailbox', 'subagent_inspect']) assert.ok(names.has(name), name)
  } finally { await session?.dispose(); rmSync(root, { recursive: true, force: true }) }
})


test('prefers the PiUI adapter over a user-installed pi-subagents extension', () => {
  const runtime = {} as never
  const extension = (path: string, source: string) => ({ path, sourceInfo: { source }, tools: new Map(), commands: new Map(), handlers: new Map() }) as never
  const result = preferPiUiSubagentsAdapter({
    runtime,
    errors: [],
    extensions: [
      extension('C:\\agent\\node_modules\\@narumitw\\pi-subagents\\dist\\index.ts', 'npm:@narumitw/pi-subagents'),
      extension('other-user-extension', 'npm:other-extension'),
      extension('<inline:1>', 'inline'),
    ],
  })
  assert.deepEqual(result.extensions.map(item => item.path), ['other-user-extension', '<inline:1>'])
})
