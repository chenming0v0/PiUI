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
    createSubagentProjection: async () => ({ sessionId: 'projection-child' }), updateSubagentProjection: async () => undefined,
    deliverSubagentMessage: async () => false, abortSubagent: async () => undefined, releaseSubagent: async () => undefined,
    ...overrides,
  }
}

test('adapter gives subagent_send the retained child session id', async () => {
  let registered: { name: string; execute: (...args: unknown[]) => Promise<unknown> } | undefined
  const ensured: string[] = []
  const host = hostStub({ ensureSubagentSession: async (_parent, agent) => { ensured.push(String(agent.id)); return { sessionId: 'retained-child' } } })
  const extension = createPiSubagentsAdapter(() => 'parent', host, ((pi: { registerTool(tool: unknown): void }) => {
    pi.registerTool({ name: 'subagent_send', execute: async () => ({ details: { agent: { id: 'agent-1', agent: 'fixer', cwd: '/repo' } } }) })
  }) as never)
  extension({ registerTool: (tool: unknown) => { registered = tool as typeof registered } } as never)
  const result = await registered!.execute() as { details: { sessionId: string } }
  assert.equal(result.details.sessionId, 'retained-child')
  assert.deepEqual(ensured, ['agent-1'])
})

test('adapter projects consult results into an exact read-only session', async () => {
  let registered: { execute: (...args: unknown[]) => Promise<unknown> } | undefined
  const updates: Array<{ sessionId: string; update: unknown }> = []
  const host = hostStub({
    createSubagentProjection: async () => ({ sessionId: 'projection-1' }),
    updateSubagentProjection: async (_parent, sessionId, update) => { updates.push({ sessionId, update }) },
  })
  const extension = createPiSubagentsAdapter(() => 'parent', host, ((pi: { registerTool(tool: unknown): void }) => {
    pi.registerTool({ name: 'subagent_consult', execute: async () => ({ content: [{ type: 'text', text: 'answer' }], details: { agent: 'explorer', task: 'Inspect', messages: [{ role: 'assistant', content: [{ type: 'text', text: 'working' }] }] } }) })
  }) as never)
  extension({ registerTool: (tool: unknown) => { registered = tool as typeof registered } } as never)
  const result = await registered!.execute('call-1', { agent: 'explorer', task: 'Inspect' }) as { details: { piuiPresentation: { items: Array<{ sessionId?: string; sessionKind?: string }> } } }
  assert.equal(result.details.piuiPresentation.items[0]?.sessionId, 'projection-1')
  assert.equal(result.details.piuiPresentation.items[0]?.sessionKind, 'projection')
  assert.equal(updates[0]?.sessionId, 'projection-1')
})


test('adapter streams consult partial updates into the same projection', async () => {
  let registered: { execute: (...args: unknown[]) => Promise<unknown> } | undefined
  const statuses: string[] = []
  const callbackItems: Array<{ sessionId?: string; sessionKind?: string; status?: string }> = []
  const host = hostStub({
    createSubagentProjection: async () => ({ sessionId: 'projection-1' }),
    updateSubagentProjection: async (_parent, _sessionId, update) => { statuses.push(String(update.status)) },
  })
  const extension = createPiSubagentsAdapter(() => 'parent', host, ((pi: { registerTool(tool: unknown): void }) => {
    pi.registerTool({
      name: 'subagent_consult',
      execute: async (_id: unknown, _params: unknown, _signal: unknown, onUpdate: (value: unknown) => void) => {
        onUpdate({ content: [{ type: 'text', text: '(running...)' }], details: { agent: 'explorer' } })
        return { content: [{ type: 'text', text: 'done' }], details: { agent: 'explorer' } }
      },
    })
  }) as never)
  extension({ registerTool: (tool: unknown) => { registered = tool as typeof registered } } as never)
  await registered!.execute('call-1', { agent: 'explorer', task: 'Inspect' }, undefined, (value: unknown) => {
    const item = ((value as { details?: { piuiPresentation?: { items?: Array<{ sessionId?: string; sessionKind?: string; status?: string }> } } }).details?.piuiPresentation?.items ?? [])[0]
    if (item) callbackItems.push(item)
  })
  await new Promise(resolve => setImmediate(resolve))
  assert.ok(statuses.includes('running'))
  assert.equal(statuses.at(-1), 'completed')
  assert.equal(callbackItems[0]?.sessionId, 'projection-1')
  assert.equal(callbackItems[0]?.sessionKind, 'projection')
  assert.equal(callbackItems[0]?.status, 'running')
})

test('adapter converts consult progress blocks into a transcript', async () => {
  let registered: { execute: (...args: unknown[]) => Promise<unknown> } | undefined
  const updates: unknown[] = []
  const host = hostStub({ updateSubagentProjection: async (_parent, _session, update) => { updates.push(update) } })
  const extension = createPiSubagentsAdapter(() => 'parent', host, ((pi: { registerTool(tool: unknown): void }) => {
    pi.registerTool({
      name: 'subagent_consult',
      execute: async (_id: unknown, _params: unknown, _signal: unknown, onUpdate: (value: unknown) => void) => {
        onUpdate({ details: { agent: 'explorer', progress: { recentActivity: [{ type: 'text', text: 'Reading package.json' }, { type: 'toolCall', name: 'read', args: { path: 'package.json' } }] } } })
        return { content: [{ type: 'text', text: 'done' }], details: { agent: 'explorer' } }
      },
    })
  }) as never)
  extension({ registerTool: (tool: unknown) => { registered = tool as typeof registered } } as never)
  await registered!.execute('call-1', { agent: 'explorer', task: 'Inspect' }, undefined, () => undefined)
  await new Promise(resolve => setImmediate(resolve))
  const running = updates.find(update => (update as { status?: string }).status === 'running') as { transcript?: Array<{ role?: string; content?: Array<{ type?: string; text?: string; name?: string }> }> } | undefined
  assert.equal(running?.transcript?.[0]?.content?.[0]?.text, 'Reading package.json')
  assert.equal(running?.transcript?.[0]?.content?.[1]?.name, 'read')
})

test('adapter streams retained spawn partial updates with a running exact session', async () => {
  let registered: { execute: (...args: unknown[]) => Promise<unknown> } | undefined
  const updates: Array<{ sessionId?: string; status?: string }> = []
  const host = hostStub({ ensureSubagentSession: async () => ({ sessionId: 'retained-live' }) })
  const extension = createPiSubagentsAdapter(() => 'parent', host, ((pi: { registerTool(tool: unknown): void }) => {
    pi.registerTool({
      name: 'subagent_spawn',
      execute: async (_id: unknown, _params: unknown, _signal: unknown, onUpdate: (value: unknown) => void) => {
        onUpdate({ details: { agent: { id: 'agent-1', agent: 'explorer', cwd: '/repo' } } })
        return { details: { agent: { id: 'agent-1', agent: 'explorer', cwd: '/repo' } } }
      },
    })
  }) as never)
  extension({ registerTool: (tool: unknown) => { registered = tool as typeof registered } } as never)
  const result = await registered!.execute('call-1', { agent: 'explorer', task: 'Inspect' }, undefined, (value: unknown) => {
    const details = (value as { details?: { piuiPresentation?: { items?: Array<{ sessionId?: string; status?: string }> } } }).details
    const item = details?.piuiPresentation?.items?.[0]
    if (item) updates.push(item)
  })
  const finalItem = (result as { details: { piuiPresentation: { items: Array<{ sessionId?: string; status?: string }> } } }).details.piuiPresentation.items[0]
  await new Promise(resolve => setImmediate(resolve))
  assert.equal(updates[0]?.sessionId, 'retained-live')
  assert.equal(updates[0]?.status, 'running')
  assert.equal(finalItem.sessionId, 'retained-live')
})

test('adapter reuses one projection session across partial and final consult updates', async () => {
  let registered: { execute: (...args: unknown[]) => Promise<unknown> } | undefined
  let createCount = 0
  const host = hostStub({
    createSubagentProjection: async () => ({ sessionId: `projection-${++createCount}` }),
  })
  const extension = createPiSubagentsAdapter(() => 'parent', host, ((pi: { registerTool(tool: unknown): void }) => {
    pi.registerTool({
      name: 'subagent_consult',
      execute: async (_id: unknown, _params: unknown, _signal: unknown, onUpdate: (value: unknown) => void) => {
        onUpdate({ details: { agent: 'explorer', messages: [{ role: 'assistant', content: [{ type: 'text', text: 'working' }] }] } })
        return { content: [{ type: 'text', text: 'done' }], details: { agent: 'explorer', messages: [{ role: 'assistant', content: [{ type: 'text', text: 'done' }] }] } }
      },
    })
  }) as never)
  extension({ registerTool: (tool: unknown) => { registered = tool as typeof registered } } as never)
  const result = await registered!.execute('call-1', { agent: 'explorer', task: 'Inspect' }, undefined, () => undefined) as { details: { piuiPresentation: { items: Array<{ sessionId?: string }> } } }
  assert.equal(createCount, 1)
  assert.equal(result.details.piuiPresentation.items[0]?.sessionId, 'projection-1')
})
