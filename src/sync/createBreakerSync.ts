/**
 * BREAKER — The one place that chooses the `BreakerSync` implementation. Swapping it never touches
 * `main.tsx`, the hook or a screen.
 */

import type { BreakerRole, BreakerSyncImplementation } from './breakerSync.types.ts'
import { createDexieBreakerSync } from './dexieBreakerSync.ts'
import { defaultRelayUrl } from './transport.ts'

export interface BreakerLocation {
  readonly protocol: string
  readonly hostname: string
  readonly pathname: string
  readonly search: string
}

/** `/field` and everything under it is the crew terminal (its own database); the rest is HQ. */
export function roleForPath(pathname: string): BreakerRole {
  return /^\/field(\/|$)/.test(pathname) ? 'FIELD' : 'HQ'
}

/**
 * `?relay=1` connects to the on-premise relay on the same host. It is opt-in because a relay that is
 * not running shows up as a failed request, and an offline reload must have none (AC-01).
 */
export function createBreakerSync(location: BreakerLocation): BreakerSyncImplementation {
  const role = roleForPath(location.pathname)
  const query = new URLSearchParams(location.search)
  const relayUrl = query.get('relay') === '1' ? defaultRelayUrl(location) : null
  return createDexieBreakerSync({ role, relayUrl })
}
