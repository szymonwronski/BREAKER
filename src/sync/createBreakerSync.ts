/**
 * BREAKER — The one place that chooses the `BreakerSync` implementation. Swapping it never touches
 * `main.tsx`, the hook or a screen.
 */

import type { DexieOptions } from 'dexie'
import type { BreakerRole, BreakerSyncImplementation } from './breakerSync.types.ts'
import { applyDemoUi, demoScenario, parseDemoStep } from './demoScenario.ts'
import { createDexieBreakerSync } from './dexieBreakerSync.ts'
import { createMemoryBreakerSync } from './memoryBreakerSync.ts'
import {
  defaultRelayUrl,
  type BroadcastChannelLike,
  type WebSocketLike,
} from './transport.ts'

export const RELAY_SESSION_STORAGE_KEY = 'breaker:relay-url'

export interface BreakerLocation {
  readonly protocol: string
  readonly hostname: string
  readonly pathname: string
  readonly search: string
}

export interface CreateBreakerSyncOptions {
  readonly dbOptions?: DexieOptions
  readonly relayUrl?: string | null
  readonly simulatedOffline?: boolean
  readonly channelName?: string
  readonly createBroadcastChannel?: ((name: string) => BroadcastChannelLike) | null
  readonly createWebSocket?: (url: string) => WebSocketLike
  readonly fetch?: typeof fetch
  readonly now?: () => number
  /** Injectable env relay URL override (defaults to `import.meta.env.VITE_RELAY_URL`). */
  readonly envRelayUrl?: string | null
}

/** `/field` and everything under it is the crew terminal (its own database); the rest is HQ. */
export function roleForPath(pathname: string): BreakerRole {
  return /^\/field(\/|$)/.test(pathname) ? 'FIELD' : 'HQ'
}

function isValidWsUrl(value: string): boolean {
  return /^wss?:\/\/\S+$/i.test(value)
}

function readStoredRelayUrl(): string | null {
  try {
    if (typeof sessionStorage === 'undefined') return null
    const stored = sessionStorage.getItem(RELAY_SESSION_STORAGE_KEY)?.trim() ?? ''
    return isValidWsUrl(stored) ? stored : null
  } catch {
    return null
  }
}

function writeStoredRelayUrl(url: string | null): void {
  try {
    if (typeof sessionStorage === 'undefined') return
    if (url === null) sessionStorage.removeItem(RELAY_SESSION_STORAGE_KEY)
    else sessionStorage.setItem(RELAY_SESSION_STORAGE_KEY, url)
  } catch {
    // Private browsing or non-browser runtime without sessionStorage
  }
}

/**
 * Resolves the relay WebSocket URL in strict priority order:
 *  1) explicit `options.relayUrl` (if provided, including `null`),
 *  2) query param `?relay=wss://...` / `?relay=ws://...` (persisted in `sessionStorage`),
 *     or `?relay=0` / `?relay=off` (clears `sessionStorage` and disables relay),
 *  3) query param `?relay=1` -> `defaultRelayUrl(location)` (persisted in `sessionStorage`),
 *  4) previously stored `sessionStorage['breaker:relay-url']` (keeps link across `/field` <-> `/hq`),
 *  5) `import.meta.env.VITE_RELAY_URL` (if non-empty).
 */
export function resolveRelayUrl(
  location: BreakerLocation,
  options: Pick<CreateBreakerSyncOptions, 'relayUrl' | 'envRelayUrl'> = {},
): string | null {
  if (options.relayUrl !== undefined) {
    return options.relayUrl
  }

  const query = new URLSearchParams(location.search)
  const rawParam = query.get('relay')?.trim() ?? null

  if (rawParam !== null) {
    const lower = rawParam.toLowerCase()
    if (lower === '0' || lower === 'off') {
      writeStoredRelayUrl(null)
      return null
    }
    if (isValidWsUrl(rawParam)) {
      writeStoredRelayUrl(rawParam)
      return rawParam
    }
    if (rawParam === '1') {
      const url = defaultRelayUrl(location)
      writeStoredRelayUrl(url)
      return url
    }
  }

  const stored = readStoredRelayUrl()
  if (stored !== null) return stored

  const rawEnv =
    options.envRelayUrl !== undefined
      ? (options.envRelayUrl ?? '')
      : typeof import.meta !== 'undefined' && import.meta.env
        ? (import.meta.env.VITE_RELAY_URL ?? '')
        : ''
  const trimmedEnv = rawEnv.trim()
  if (trimmedEnv.length > 0 && isValidWsUrl(trimmedEnv)) {
    return trimmedEnv
  }

  return null
}

/**
 * Default: IndexedDB (`breaker-hq` or `breaker-field`) plus `T08`/`T09` transports.
 * Query switches, read once at page load:
 * - `?step=0..9` the demo scenario after that click, in memory (sets the UI store too);
 * - `?mem=1` an empty in-memory log, no database and no transport;
 * - `?relay=wss://...` / `?relay=ws://...` / `?relay=1` / `?relay=0|off` configures live relay sync.
 */
export function createBreakerSync(
  location: BreakerLocation,
  options: CreateBreakerSyncOptions = {},
): BreakerSyncImplementation {
  const role = roleForPath(location.pathname)
  const query = new URLSearchParams(location.search)

  const step = parseDemoStep(location.search)
  if (step !== null) {
    const scenario = demoScenario(step, role)
    applyDemoUi(scenario)
    return createMemoryBreakerSync({ role, initial: scenario, now: options.now })
  }
  if (query.get('mem') === '1') {
    return createMemoryBreakerSync({ role, now: options.now })
  }

  const relayUrl = resolveRelayUrl(location, options)

  return createDexieBreakerSync({
    role,
    relayUrl,
    dbOptions: options.dbOptions,
    simulatedOffline: options.simulatedOffline,
    channelName: options.channelName,
    createBroadcastChannel: options.createBroadcastChannel,
    createWebSocket: options.createWebSocket,
    fetch: options.fetch,
    now: options.now,
  })
}
