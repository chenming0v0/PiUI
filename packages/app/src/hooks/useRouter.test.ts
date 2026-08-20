import { act, renderHook } from '@testing-library/react'
import { beforeEach, describe, expect, it } from 'vitest'
import { useRouter } from './useRouter'

beforeEach(() => {
  window.history.replaceState(null, '', '#/')
  window.dispatchEvent(new HashChangeEvent('hashchange'))
})

describe('useRouter virtual subagent routes', () => {
  it('writes a parent session route with a virtual child selector', () => {
    const { result } = renderHook(() => useRouter())

    act(() => {
      result.current.navigateToSubagent('parent/session', 'run-1:0', 'C:/repo')
    })

    const [path, query] = window.location.hash.split('?')
    const params = new URLSearchParams(query)
    expect(path).toBe('#/session/parent%2Fsession')
    expect(params.get('dir')).toBe('C:/repo')
    expect(params.get('subagent')).toBe('run-1:0')
    expect(result.current.sessionId).toBe('parent/session')
    expect(result.current.subagentId).toBe('run-1:0')
  })

  it('clears the virtual selector when navigating to a normal session', () => {
    const { result } = renderHook(() => useRouter())

    act(() => {
      result.current.navigateToSubagent('parent', 'run-1:0', 'C:/repo')
      result.current.navigateToSession('other', 'C:/other')
    })

    expect(result.current.sessionId).toBe('other')
    expect(result.current.subagentId).toBeNull()
    expect(window.location.hash).not.toContain('subagent=')
  })

  it('clears only the virtual selector when returning to the parent session', () => {
    const { result } = renderHook(() => useRouter())

    act(() => {
      result.current.navigateToSubagent('parent', 'run-1:0', 'C:/repo')
      result.current.replaceSubagent(null)
    })

    expect(result.current.sessionId).toBe('parent')
    expect(result.current.directory).toBe('C:/repo')
    expect(result.current.subagentId).toBeNull()
    expect(window.location.hash).toBe('#/session/parent?dir=C%3A%2Frepo')
  })

  it('can explicitly clear a stale directory while replacing a session route', () => {
    const { result } = renderHook(() => useRouter())

    act(() => {
      result.current.navigateToSession('parent', 'C:/repo')
      result.current.replaceSession('parent', null, null)
    })

    expect(result.current.sessionId).toBe('parent')
    expect(result.current.directory).toBeUndefined()
    expect(window.location.hash).toBe('#/session/parent')
  })

  it('restores the child selector from a hash change', () => {
    const { result } = renderHook(() => useRouter())

    act(() => {
      window.location.hash = '#/session/parent?dir=C%3A%2Frepo&subagent=run-2%3A1'
      window.dispatchEvent(new HashChangeEvent('hashchange'))
    })

    expect(result.current.sessionId).toBe('parent')
    expect(result.current.directory).toBe('C:/repo')
    expect(result.current.subagentId).toBe('run-2:1')
  })
})
