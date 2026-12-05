import type { ReactNode } from 'react'
import type { BreakerSyncImplementation } from './breakerSync.types.ts'
import { BreakerSyncContext } from './useBreakerSync.ts'

export interface BreakerSyncProviderProps {
  /** From `createBreakerSync()`: create it once, outside React, and never swap it. */
  readonly implementation: BreakerSyncImplementation
  readonly children: ReactNode
}

/** Runs one implementation for everything below it. */
export function BreakerSyncProvider({ implementation, children }: BreakerSyncProviderProps) {
  const value = implementation.useSync()
  return <BreakerSyncContext.Provider value={value}>{children}</BreakerSyncContext.Provider>
}
