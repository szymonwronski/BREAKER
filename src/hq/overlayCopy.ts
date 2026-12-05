import type { OperationalStatus, RequestedResource, ResourceKind } from '../../contracts/index.ts'

/** Polish status copy as drawn in hq-2 (`Awaria · 0m`, `Na zapasie · 40m`). */
export const STATUS_LABEL: Record<OperationalStatus, string> = {
  UP: 'W normie',
  BACKUP: 'Na zapasie',
  CRITICAL: 'Krytyczny',
  DOWN: 'Awaria',
}

/** `[ REQ: AGREGAT ]` tag text per request; `NONE` shows no tag. */
export const REQUEST_LABEL: Record<RequestedResource, string | null> = {
  NONE: null,
  MOBILE_GENERATOR: 'AGREGAT',
  DIESEL_FUEL: 'PALIWO',
  WATER_TANKER: 'CYSTERNA',
  REPAIR_CREW: 'EKIPA',
}

export const RESOURCE_LABEL: Record<ResourceKind, string> = {
  POWER: 'PRĄD',
  WATER: 'WODA',
  COMMS: 'GSM',
  HEAT: 'CIEPŁO',
}

const CLOCK = new Intl.DateTimeFormat('pl-PL', { hour: '2-digit', minute: '2-digit', hour12: false, timeZone: 'Europe/Warsaw' })

/** `18:10` in Warsaw time, whatever the machine's zone. */
export function formatClock(wallTimeMs: number): string {
  return CLOCK.format(wallTimeMs)
}

/** Thin spaces are not used in the screens: `42 000 OS.`. */
export function formatPeople(count: number): string {
  return Math.round(count).toString().replace(/\B(?=(\d{3})+(?!\d))/g, ' ')
}
