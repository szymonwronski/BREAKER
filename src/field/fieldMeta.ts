import type {
  InfrastructureNode,
  NodeCascadeForecast,
  ReconciledNodeState,
  RequestedResource,
  ZoneId,
} from '../../contracts/index.ts'
import type { CrewActorId } from '../store/useUiStore.ts'
import type { PixelIconName, ShapeState } from '../ui/index.ts'
import dyzurnyAvatar from '../../design/assets/personas/avatar48-dyzurny.png'
import energetykAvatar from '../../design/assets/personas/avatar48-energetyk.png'
import lekarzAvatar from '../../design/assets/personas/avatar48-lekarz.png'
import technikAvatar from '../../design/assets/personas/avatar48-technik.png'

export interface CrewProfile {
  readonly id: CrewActorId
  readonly title: string
  readonly unit: string
  readonly avatarUrl: string
  readonly badgeCode: string
}

export const FIELD_CREWS: readonly CrewProfile[] = [
  {
    id: 101,
    title: 'Brygada #101',
    unit: 'Energetyka',
    avatarUrl: energetykAvatar,
    badgeCode: '#101',
  },
  {
    id: 102,
    title: 'Brygada #102',
    unit: 'MPWiK',
    avatarUrl: technikAvatar,
    badgeCode: '#102',
  },
  {
    id: 103,
    title: 'Patrol #103',
    unit: 'Inspekcja',
    avatarUrl: dyzurnyAvatar,
    badgeCode: '#103',
  },
  {
    id: 104,
    title: 'Dyżurny SOR #104',
    unit: 'Szpital',
    avatarUrl: lekarzAvatar,
    badgeCode: '#104',
  },
]

export function getCrewProfile(crewId: CrewActorId): CrewProfile {
  return FIELD_CREWS.find((c) => c.id === crewId) ?? FIELD_CREWS[1]!
}

/** Looks up any actor ID (101..104) for avatar/unit display in ConflictDrawer or field UI. */
export function getActorProfile(actorId: number): CrewProfile | null {
  return FIELD_CREWS.find((c) => c.id === actorId) ?? null
}

export const ZONE_SHORT_LABEL: Record<ZoneId, string> = {
  PRAGA_POLNOC: 'Praga-Północ',
  TARGOWEK: 'Targówek',
  SRODMIESCIE: 'Śródmieście',
}

export const ZONE_BACK_LABEL: Record<ZoneId, string> = {
  PRAGA_POLNOC: 'Praga',
  TARGOWEK: 'Targówek',
  SRODMIESCIE: 'Śródmieście',
}

export const BUFFER_PRESETS_MINUTES = [15, 30, 45, 90] as const

export interface ResourceOption {
  readonly resource: Exclude<RequestedResource, 'NONE'>
  readonly label: string
  readonly icon: PixelIconName
}

export const RESOURCE_OPTIONS: readonly ResourceOption[] = [
  { resource: 'MOBILE_GENERATOR', label: 'Agregat', icon: 'gen' },
  { resource: 'DIESEL_FUEL', label: 'Paliwo', icon: 'fuel' },
  { resource: 'WATER_TANKER', label: 'Cysterna', icon: 'drop' },
  { resource: 'REPAIR_CREW', label: 'Ekipa', icon: 'wrench' },
]

export function formatNodeCode(numericId: number): string {
  return `#${String(numericId).padStart(3, '0')}`
}

export function pluralizePackets(count: number): string {
  if (count === 1) return 'pakiet'
  const mod10 = count % 10
  const mod100 = count % 100
  if (mod10 >= 2 && mod10 <= 4 && (mod100 < 12 || mod100 > 14)) return 'pakiety'
  return 'pakietów'
}

export interface FacilityDisplayStatus {
  readonly shapeState: ShapeState
  readonly badgeText: string
  readonly isOutboxQueued: boolean
  readonly sortRank: number
}

/** Derives the visual state and terse Polish badge text for one facility row. */
export function describeFacilityStatus(params: {
  readonly node: InfrastructureNode
  readonly reconciled: ReconciledNodeState | undefined
  readonly forecast: NodeCascadeForecast | undefined
  readonly inOutbox: boolean
}): FacilityDisplayStatus {
  const { node, reconciled, forecast, inOutbox } = params

  if (reconciled?.dispute) {
    return {
      shapeState: 'conflict',
      badgeText: inOutbox ? 'Konflikt · outbox' : 'Konflikt',
      isOutboxQueued: inOutbox,
      sortRank: 0,
    }
  }

  if (forecast?.rescuedByIntervention && forecast.failsAtMinute === null) {
    return {
      shapeState: 'rescued',
      badgeText: inOutbox ? 'Uratowany · outbox' : 'Uratowany',
      isOutboxQueued: inOutbox,
      sortRank: 3,
    }
  }

  if (reconciled?.effectiveStatus === 'DOWN' || forecast?.failsAtMinute === 0) {
    return {
      shapeState: 'down',
      badgeText: inOutbox ? 'Awaria 0m · outbox' : 'Awaria 0m',
      isOutboxQueued: inOutbox,
      sortRank: 1,
    }
  }

  if (
    forecast?.failsAtMinute !== null &&
    forecast?.failsAtMinute !== undefined
  ) {
    const base =
      forecast.bottleneckResource === 'WATER' && node.type === 'MEDICAL'
        ? 'Zapas · woda'
        : `Zapas ${forecast.failsAtMinute}m`
    return {
      shapeState: 'buffer',
      badgeText: inOutbox ? `${base} · outbox` : base,
      isOutboxQueued: inOutbox,
      sortRank: 2,
    }
  }

  if (
    reconciled?.effectiveStatus === 'BACKUP' ||
    reconciled?.effectiveStatus === 'CRITICAL'
  ) {
    const mins = reconciled.overriddenBufferMinutes
    const base = mins !== null ? `Zapas ${mins}m` : 'Na zapasie'
    return {
      shapeState: 'buffer',
      badgeText: inOutbox ? `${base} · outbox` : base,
      isOutboxQueued: inOutbox,
      sortRank: 2,
    }
  }

  return {
    shapeState: 'nominal',
    badgeText: inOutbox ? 'W normie · outbox' : 'W normie',
    isOutboxQueued: inOutbox,
    sortRank: 4,
  }
}

/** Compact Polish label for mobile mission strips and cards. */
export function compactAssetLabel(assetName: string): string {
  return assetName
    .replace(/^Agregat Mobilny /i, 'Agregat ')
    .replace(/\s*·\s*[^)]+\)/, ')')
}

export function compactMissionAssetShort(assetName: string): string {
  const match = /^(Agregat)\s+Mobilny\s+(#\d+)/i.exec(assetName)
  if (match) return `${match[1]} ${match[2]}`
  const tanker = /^(Cysterna)[^#]*(#\d+)/i.exec(assetName)
  if (tanker) return `${tanker[1]} ${tanker[2]}`
  return assetName
}
