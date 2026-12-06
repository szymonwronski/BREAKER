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
export const ROOM_SESSION_STORAGE_KEY = 'breaker:room'

const ROOM_PATTERN = /^[a-zA-Z0-9_-]{1,32}$/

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

function isValidRoom(value: string): boolean {
  return ROOM_PATTERN.test(value)
}

function withRoomParam(baseUrl: string, room: string): string {
  const url = new URL(baseUrl)
  url.searchParams.set('room', room)
  return url.toString()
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

function readStoredRoom(): string | null {
  try {
    if (typeof sessionStorage === 'undefined') return null
    const stored = sessionStorage.getItem(ROOM_SESSION_STORAGE_KEY)?.trim() ?? ''
    return isValidRoom(stored) ? stored : null
  } catch {
    return null
  }
}

function writeStoredRoom(room: string | null): void {
  try {
    if (typeof sessionStorage === 'undefined') return
    if (room === null) sessionStorage.removeItem(ROOM_SESSION_STORAGE_KEY)
    else sessionStorage.setItem(ROOM_SESSION_STORAGE_KEY, room)
  } catch {
    // Private browsing or non-browser runtime without sessionStorage
  }
}

/**
 * Resolves the relay WebSocket URL in strict priority order:
 *  1) explicit `options.relayUrl` (if provided, including `null`),
 *  2) `?room=<code>` (persisted in `sessionStorage['breaker:room']`; `?room=0` / `?room=off` clears it),
 *  3) `?relay=wss://...` / `?relay=ws://...` / `?relay=1` (persisted in `sessionStorage['breaker:relay-url']`,
 *     with `?room=` appended when active; `?relay=0` / `?relay=off` clears storage and disables relay),
 *  4) previously stored `sessionStorage['breaker:relay-url']` (with `?room=` appended when active),
 *  5) `import.meta.env.VITE_RELAY_URL` ONLY when a room is active (`?room=` or stored `breaker:room`),
 *     so the public URL without `?room=` stays in pure local mode with zero cross-user collisions.
 */
export function resolveRelayUrl(
  location: BreakerLocation,
  options: Pick<CreateBreakerSyncOptions, 'relayUrl' | 'envRelayUrl'> = {},
): string | null {
  if (options.relayUrl !== undefined) {
    return options.relayUrl
  }

  const query = new URLSearchParams(location.search)

  // Resolve and persist `?room=` first so it can attach to either `?relay=` or `VITE_RELAY_URL`.
  const rawRoomParam = query.get('room')?.trim() ?? null
  let activeRoom: string | null
  if (rawRoomParam !== null) {
    const lowerRoom = rawRoomParam.toLowerCase()
    if (lowerRoom === '0' || lowerRoom === 'off') {
      writeStoredRoom(null)
      activeRoom = null
    } else if (isValidRoom(rawRoomParam)) {
      writeStoredRoom(rawRoomParam)
      activeRoom = rawRoomParam
    } else {
      activeRoom = null
    }
  } else {
    activeRoom = readStoredRoom()
  }

  const rawRelayParam = query.get('relay')?.trim() ?? null
  if (rawRelayParam !== null) {
    const lowerRelay = rawRelayParam.toLowerCase()
    if (lowerRelay === '0' || lowerRelay === 'off') {
      writeStoredRelayUrl(null)
      writeStoredRoom(null)
      return null
    }
    if (isValidWsUrl(rawRelayParam)) {
      writeStoredRelayUrl(rawRelayParam)
      return activeRoom !== null ? withRoomParam(rawRelayParam, activeRoom) : rawRelayParam
    }
    if (rawRelayParam === '1') {
      const url = defaultRelayUrl(location)
      writeStoredRelayUrl(url)
      return activeRoom !== null ? withRoomParam(url, activeRoom) : url
    }
  }

  const storedRelay = readStoredRelayUrl()
  if (storedRelay !== null) {
    return activeRoom !== null ? withRoomParam(storedRelay, activeRoom) : storedRelay
  }

  // Safe default for public deployments: never auto-connect to VITE_RELAY_URL unless a `?room=` is active.
  if (activeRoom !== null) {
    const rawEnv =
      options.envRelayUrl !== undefined
        ? (options.envRelayUrl ?? '')
        : typeof import.meta !== 'undefined' && import.meta.env
          ? (import.meta.env.VITE_RELAY_URL ?? '')
          : ''
    const trimmedEnv = rawEnv.trim()
    if (trimmedEnv.length > 0 && isValidWsUrl(trimmedEnv)) {
      return withRoomParam(trimmedEnv, activeRoom)
    }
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
