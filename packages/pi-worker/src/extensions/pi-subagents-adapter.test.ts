import assert from 'node:assert/strict'
import test from 'node:test'
import type { ExtensionHostActions } from '../runtime/real-session.js'
import { createPiSubagentsAdapter } from './pi-subagents-adapter.js'

test('adapter adds the exact native session id to subagent_spawn details', async () => {
  let registered: { execute: (...args: unknown[]) => Promise<unknown> } | undefined
  const host = hostStub({ ensureSubagentSession: async () => ({ sessionId: 'native-child' }) })
  const extension = createPiSubagentsAdapter(() => 'parent', host, ((pi: { registerTool(tool: unknown): void }) => {
    pi.registerTool({ name: 'subagent_spawn', execute: async () => ({ details: { agent: { id: 'agent-1', agent: 'worker', cwd: '/repo' } } }) })
  }) as never)
  extension({ registerTool: (tool: unknown) => { registered = tool as typeof registered } } as never)
  const result = await registered!.execute() as { details: { sessionId: string } }
  assert.equal(result.details.sessionId, 'native-child')
})

test('adapter aborts a turn without releasing its durable child', async () => {
  let transport: { runTurn(agent: unknown, task: string, signal: AbortSignal): Promise<unknown> } | undefined
  let resolveTurn!: (value: Record<string, unknown>) => void
  const calls: string[] = []
  const host = hostStub({
    runSubagentTurn: () => new Promise(resolve => { resolveTurn = resolve }),
    abortSubagent: async () => { calls.push('abort') },
    releaseSubagent: async () => { calls.push('release') },
  })
  const extension = createPiSubagentsAdapter(() => 'parent', host, ((_pi: unknown, dependencies: { loadStatefulTransport(): Promise<unknown> }) => {
    void dependencies.loadStatefulTransport().then(value => { transport = value as typeof transport })
  }) as never)
  extension({ registerTool: () => undefined } as never)
  await new Promise(resolve => setImmediate(resolve))
  const controller = new AbortController()
  const pending = transport!.runTurn({ id: 'agent-1', agent: 'worker', cwd: '/repo' }, 'task', controller.signal)
  controller.abort(); await new Promise(resolve => setImmediate(resolve))
  resolveTurn({ sessionId: 'native-child', output: '', exitCode: 130, aborted: true })
  await pending
  assert.deepEqual(calls, ['abort'])
})

function hostStub(overrides: Partial<ExtensionHostActions>): ExtensionHostActions {
  return {
    reserveReplacement: async () => undefined, commitReplacement: async () => undefined, abortReplacement: async () => undefined,
    requestShutdown: () => undefined, ensureSubagentSession: async () => ({ sessionId: 'native-child' }),
    runSubagentTurn: async () => ({ sessionId: 'native-child', output: '', exitCode: 0 }),
    deliverSubagentMessage: async () => false, abortSubagent: async () => undefined, releaseSubagent: async () => undefined,
    ...overrides,
  }
}
