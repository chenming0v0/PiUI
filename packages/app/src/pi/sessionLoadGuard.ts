const suppressedSessionIds = new Set<string>()

export function isPiSessionLoadSuppressed(sessionId: string): boolean {
  return suppressedSessionIds.has(sessionId)
}

export function suppressPiSessionLoad(sessionId: string): void {
  suppressedSessionIds.add(sessionId)
}

export function clearPiSessionLoadSuppression(sessionId: string): void {
  suppressedSessionIds.delete(sessionId)
}

export function clearPiSessionLoadSuppressions(): void {
  suppressedSessionIds.clear()
}
