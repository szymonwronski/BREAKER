/**
 * BREAKER — `useBreakerSync()`: the only way screens read domain and sync state (AGENTS.md rule 6).
 * The implementation behind it is chosen by `createBreakerSync()` and run by `<BreakerSyncProvider>`.
 */

import { createContext, useContext } from 'react'
import type { BreakerSync } from './breakerSync.types.ts'

export type * from './breakerSync.types.ts'

export const BreakerSyncContext = createContext<BreakerSync | null>(null)

export function useBreakerSync(): BreakerSync {
  const value = useContext(BreakerSyncContext)
  if (value === null) throw new Error('useBreakerSync() needs a <BreakerSyncProvider> above it')
  return value
}
