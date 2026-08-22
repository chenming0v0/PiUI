import { afterEach, describe, expect, it } from 'vitest'
import {
  clearPiSessionLoadSuppression,
  clearPiSessionLoadSuppressions,
  isPiSessionLoadSuppressed,
  suppressPiSessionLoad,
} from './sessionLoadGuard'

afterEach(() => clearPiSessionLoadSuppressions())

describe('session load guard', () => {
  it('suppresses automatic loads for a session after it is marked unavailable', () => {
    expect(isPiSessionLoadSuppressed('session-1')).toBe(false)
    suppressPiSessionLoad('session-1')
    expect(isPiSessionLoadSuppressed('session-1')).toBe(true)
  })

  it('allows an explicit retry to clear suppression', () => {
    suppressPiSessionLoad('session-1')
    clearPiSessionLoadSuppression('session-1')
    expect(isPiSessionLoadSuppressed('session-1')).toBe(false)
  })

  it('keeps suppression isolated by session id', () => {
    suppressPiSessionLoad('session-1')
    expect(isPiSessionLoadSuppressed('session-2')).toBe(false)
  })
})
