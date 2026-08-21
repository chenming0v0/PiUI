import { useSyncExternalStore } from 'react'
import type { PiChildSessionRecord } from './transport/index.js'

let records: PiChildSessionRecord[] = []
const listeners = new Set<() => void>()
const notify = () => listeners.forEach(listener => listener())
export const childSessionStore = {
  replace(next: PiChildSessionRecord[]) { records = next.filter(record => !record.closedAt); notify() },
  apply(record: PiChildSessionRecord) {
    records = record.closedAt ? records.filter(item => item.sessionId !== record.sessionId) : [...records.filter(item => item.sessionId !== record.sessionId), record]
    notify()
  },
  getSnapshot: () => records,
  subscribe(listener: () => void) { listeners.add(listener); return () => listeners.delete(listener) },
}
export function useChildSessionRecords(): PiChildSessionRecord[] {
  return useSyncExternalStore(childSessionStore.subscribe, childSessionStore.getSnapshot, childSessionStore.getSnapshot)
}
