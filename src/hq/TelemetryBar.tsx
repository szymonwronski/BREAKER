import { useEffect, useRef, useState } from 'react'
import { Link, useInRouterContext } from 'react-router-dom'
import type { AdministrativeInstance, ZoneId } from '../../contracts/index.ts'
import { useUiStore } from '../store/useUiStore.ts'
import { useBreakerSync } from '../sync/useBreakerSync.ts'
import { cx, PixelIcon, formatCountdown, useDismiss } from '../ui/index.ts'

const TAG = 'font-mono text-[11px] font-medium uppercase tracking-[0.04em] xl:text-[12px]'
const OUTLINE_BUTTON = cx(
  TAG,
  'inline-flex h-8 shrink-0 cursor-pointer items-center gap-1.5 whitespace-nowrap border border-line-2 bg-transparent px-2 text-text hover:border-text xl:px-2.5',
)

/** Crisp pixel north-east external/route arrow (SVG — zero Unicode emoji). */
function PixelArrowUpRight() {
  return (
    <svg aria-hidden="true" width="10" height="10" viewBox="0 0 8 8" className="pixelated block flex-none">
      <path d="M2 1h5v5H6V3H5v1H4v1H3v1H2v1H1V6h1V5h1V4h1V3h1V2H2V1z" fill="currentColor" />
    </svg>
  )
}

/** Crisp pixel folded map / topology layers icon (SVG — zero Unicode emoji). */
function PixelMapIcon() {
  return (
    <svg aria-hidden="true" width="14" height="14" viewBox="0 0 12 12" className="pixelated block flex-none">
      <path
        d="M1 2h3v1h1V2h3v1h1V2h2v8H8V9H7v1H4V9H3v1H1V2zm1 1v6h2V3H2zm3 0v6h2V3H5zm3 0v6h2V3H8z"
        fill="currentColor"
      />
    </svg>
  )
}

/** Compact top-bar centre code: `MCZK Warszawa` -> `MCZK WAW`, `PCZK Kłodzko` -> `PCZK Kłodzko`. */
function shortCentreName(instance: AdministrativeInstance): string {
  const full = /\(([^)]+)\)\s*$/.exec(instance.name)?.[1] ?? instance.name
  if (instance.instanceId === 'mczk-warszawa' || /^MCZK Warszawa$/i.test(full)) return 'MCZK WAW'
  return full
}

const ALL_ZONES_FULL_LABEL = 'Sektor Płn-Centrum (3 strefy)'

const WARSAW_SHORT_ZONE: Record<ZoneId, string> = {
  PRAGA_POLNOC: 'Praga-Płn',
  TARGOWEK: 'Targówek',
  SRODMIESCIE: 'Śródmieście',
}

const WARSAW_GSM_TAG: Record<ZoneId, string> = {
  PRAGA_POLNOC: 'PRAGA',
  TARGOWEK: 'TARGÓWEK',
  SRODMIESCIE: 'CENTRUM',
}

function shortZoneButtonLabel(instance: AdministrativeInstance, zone: ZoneId | 'ALL'): string {
  if (zone === 'ALL') return 'Wszystkie'
  if (instance.instanceId === 'mczk-warszawa') return WARSAW_SHORT_ZONE[zone]
  const found = instance.zones.find((z) => z.id === zone)?.name
  return found ? (found.split('/')[0]?.trim() ?? found) : zone
}

function gsmZoneTag(instance: AdministrativeInstance, zone: ZoneId | null): string | null {
  if (!zone) return null
  if (instance.instanceId === 'mczk-warszawa') return WARSAW_GSM_TAG[zone]
  const found = instance.zones.find((z) => z.id === zone)?.name
  if (!found) return zone
  return (found.split('/')[0]?.trim() ?? found).toUpperCase()
}

/** 1 KONFLIKT, 2–4 KONFLIKTY, 5+ KONFLIKTÓW. */
function conflictWord(count: number): string {
  const tens = count % 100
  if (count === 1) return 'KONFLIKT'
  if (count % 10 >= 2 && count % 10 <= 4 && (tens < 12 || tens > 14)) return 'KONFLIKTY'
  return 'KONFLIKTÓW'
}

function ZoneSwitcher() {
  const { instance, simulationResult } = useBreakerSync()
  const selectedZone = useUiStore((s) => s.selectedZone)
  const setSelectedZone = useUiStore((s) => s.setSelectedZone)
  const [open, setOpen] = useState(false)
  const containerRef = useRef<HTMLDivElement>(null)

  useDismiss(open, { inside: [containerRef], onDismiss: () => setOpen(false) })

  const buttonZoneLabel = shortZoneButtonLabel(instance, selectedZone)
  const allZonesDropdownLabel =
    instance.instanceId === 'mczk-warszawa' ? ALL_ZONES_FULL_LABEL : `Wszystkie strefy (${instance.zones.length})`

  const countFor = (zone: ZoneId | 'ALL') => {
    let total = 0
    let threatened = 0
    for (const node of instance.nodes) {
      if (zone !== 'ALL' && node.zone !== zone) continue
      total += 1
      const f = simulationResult.nodeForecasts[node.id]
      if (f && (f.failsAtMinute !== null || f.statusAtScrubber === 'DOWN' || f.hasUnresolvedConflict)) {
        threatened += 1
      }
    }
    return { total, threatened }
  }

  const options: readonly { readonly id: ZoneId | 'ALL'; readonly label: string }[] = [
    { id: 'ALL', label: allZonesDropdownLabel },
    ...instance.zones.map((z) => ({ id: z.id, label: z.name })),
  ]

  return (
    <div ref={containerRef} className="relative min-w-0">
      <button
        type="button"
        aria-haspopup="listbox"
        aria-expanded={open}
        data-component="ZoneSwitcher"
        data-state={open ? 'open' : 'closed'}
        data-zone={selectedZone}
        onClick={() => setOpen((prev) => !prev)}
        className={cx(
          'inline-flex h-8 max-w-full cursor-pointer items-center gap-1.5 whitespace-nowrap border bg-transparent px-2 text-[12px] text-text xl:gap-2 xl:px-2.5',
          open ? 'border-text bg-line' : 'border-line hover:border-line-2',
        )}
      >
        <span className="truncate text-text-3">{shortCentreName(instance)} /</span>
        <span className="truncate">{buttonZoneLabel}</span>
        <span className={cx('inline-flex flex-none transition-transform', open && 'rotate-180')}>
          <PixelIcon name="chev" size={10} className={open ? 'text-text' : 'text-text-2'} />
        </span>
      </button>

      {open && (
        <div
          role="listbox"
          aria-label="Wybierz strefę"
          data-component="ZoneSwitcherMenu"
          data-state="open"
          className="absolute top-full left-0 z-50 mt-1 flex min-w-[270px] flex-col border border-text bg-panel"
        >
          {options.map((opt) => {
            const selected = opt.id === selectedZone
            const { total, threatened } = countFor(opt.id)
            return (
              <button
                key={opt.id}
                type="button"
                role="option"
                aria-selected={selected}
                data-component="ZoneOption"
                data-zone={opt.id}
                data-state={selected ? 'selected' : 'default'}
                onClick={() => {
                  setSelectedZone(opt.id)
                  setOpen(false)
                }}
                className={cx(
                  'flex h-10 w-full cursor-pointer items-center justify-between gap-3 border-0 border-t border-line px-3 text-left text-[13px] text-text first:border-t-0 hover:bg-line',
                  selected ? 'bg-line' : 'bg-transparent',
                )}
              >
                <span className="flex min-w-0 items-center gap-2">
                  <span className="truncate font-medium">{opt.label}</span>
                  <span className="brk-mono text-[11px] text-text-3">({total})</span>
                </span>
                <span className="flex flex-none items-center gap-2">
                  {threatened > 0 && (
                    <span className="brk-mono text-[11px] text-alert">[{threatened} ZAGR.]</span>
                  )}
                  <span className="flex w-3.5 items-center justify-center text-text">
                    {selected && <PixelIcon name="check" size={11} />}
                  </span>
                </span>
              </button>
            )
          })}
        </div>
      )}
    </div>
  )
}

function LinkStatus() {
  const { telemetry, outboxEvents, actions } = useBreakerSync()
  const offline = telemetry.simulatedOffline
  const relayState = telemetry.relayState
  const prevBytesRef = useRef(telemetry.lastSyncedByteCount)
  const prevSyncAtRef = useRef(telemetry.lastSyncAtMs)
  const [deltaFlashing, setDeltaFlashing] = useState(false)

  useEffect(() => {
    const changed =
      telemetry.lastSyncedByteCount > 0 &&
      (telemetry.lastSyncedByteCount !== prevBytesRef.current || telemetry.lastSyncAtMs !== prevSyncAtRef.current)
    prevBytesRef.current = telemetry.lastSyncedByteCount
    prevSyncAtRef.current = telemetry.lastSyncAtMs
    if (!changed) return
    setDeltaFlashing(true)
    const timer = setTimeout(() => setDeltaFlashing(false), 500)
    return () => clearTimeout(timer)
  }, [telemetry.lastSyncedByteCount, telemetry.lastSyncAtMs])

  let dataState: 'offline' | 'live' | 'connecting' | 'local'
  let label: string
  let textTone: string
  let dotTone: string
  let title: string | undefined

  if (offline) {
    dataState = 'offline'
    label = `OFFLINE · ${outboxEvents.length}×28 B`
    textTone = 'text-alert'
    dotTone = 'bg-alert'
    title = 'Symulowany brak sieci — kliknij aby wznowić synchronizację'
  } else if (relayState === 'CONNECTING' || relayState === 'BACKOFF') {
    dataState = 'connecting'
    label = 'ŁĄCZENIE...'
    textTone = 'text-text-3'
    dotTone = 'bg-text-3'
    title = 'Trwa łączenie z relayem synchronizacji...'
  } else if (relayState === 'OPEN') {
    dataState = 'live'
    label = 'ONLINE'
    textTone = 'text-text'
    dotTone = 'bg-rescue'
    title = 'Online — synchronizacja live z relayem WebSocket aktywna'
  } else {
    dataState = 'local'
    label = 'ONLINE'
    textTone = 'text-text'
    dotTone = 'bg-text'
    title = 'Online — tryb lokalny (karty tej przeglądarki). Połącz ?room= lub ?relay= dla synchronizacji między urządzeniami.'
  }

  return (
    <button
      type="button"
      data-component="LinkStatus"
      data-state={dataState}
      aria-pressed={offline}
      title={title}
      onClick={() => actions.setSimulatedOffline(!offline)}
      className="inline-flex shrink-0 cursor-pointer items-center gap-1.5 whitespace-nowrap border-0 bg-transparent p-0 xl:gap-2"
    >
      <span className={cx(TAG, 'inline-flex items-center gap-1.5', textTone)}>
        <span aria-hidden="true" className={cx('block size-1.5 flex-none', dotTone)} />
        {label}
      </span>
      <span
        data-component="DeltaBadge"
        data-flashing={deltaFlashing ? 'true' : undefined}
        className={cx(
          'px-1 font-mono text-[11px] xl:text-[12px]',
          deltaFlashing ? 'brk-delta-flash text-rescue' : 'text-text-2',
        )}
      >
        [ DELTA: {telemetry.lastSyncedByteCount} B ]
      </span>
    </button>
  )
}

function CommsHorizon() {
  const { instance, simulationResult, previewResult, dispatchedPlacements } = useBreakerSync()
  const previewing = useUiStore((s) => s.isHoveringIntervention || s.isPlanOpen)
  const shown = previewing ? previewResult : simulationResult
  const live = simulationResult.commsBlackoutHorizonMinute
  const horizon = shown.commsBlackoutHorizonMinute

  const lteNodes = instance.nodes.filter((n) => n.type === 'TELECOM_LTE')
  const totalLte = lteNodes.length
  const aliveLte = lteNodes.filter((n) => {
    const f = shown.nodeForecasts[n.id]
    return f?.failsAtMinute === null && f?.statusAtScrubber !== 'DOWN'
  }).length

  if (horizon !== null) {
    const zoneTag = gsmZoneTag(instance, shown.commsBlackoutZone)
    const totalOutage = totalLte > 0 && aliveLte === 0
    const lteRatio = totalLte > 0 ? ` (${aliveLte}/${totalLte})` : ''
    const label = totalOutage
      ? `BRAK GSM · ${formatCountdown(horizon)}${lteRatio}`
      : `GSM${zoneTag ? ` [${zoneTag}]` : ''} · ${formatCountdown(horizon)}${lteRatio}`
    return (
      <span
        data-component="CommsHorizon"
        data-state="warning"
        data-scope={totalOutage ? 'total' : 'zone'}
        className={cx(TAG, 'inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap text-alert')}
      >
        <PixelIcon name="tower" size={14} />
        {label}
      </span>
    )
  }
  // Cyan while the plan would save the masts (hq-3), and once dispatched assets actually do (DEMO click 8).
  const previewRescue = previewing && live !== null
  if (previewRescue || dispatchedPlacements.length > 0) {
    return (
      <span
        data-component="CommsHorizon"
        data-state="rescued"
        className={cx(TAG, 'inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap text-rescue')}
      >
        <PixelIcon name="tower" size={14} />
        GSM OK (&gt;6h)
      </span>
    )
  }
  const total = instance.nodes.length
  const up = instance.nodes.filter((n) => simulationResult.nodeForecasts[n.id]?.statusAtScrubber !== 'DOWN').length
  return (
    <span
      data-component="CommsHorizon"
      data-state="stable"
      className={cx(TAG, 'inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap text-text-2')}
    >
      <PixelIcon name="tower" size={14} />
      GSM OK ({up}/{total})
    </span>
  )
}

function ConflictPill() {
  const { conflicts } = useBreakerSync()
  const setActiveDrawer = useUiStore((s) => s.setActiveDrawer)
  const open = useUiStore((s) => s.activeDrawer === 'CONFLICT')
  if (conflicts.length === 0) return null
  return (
    <button
      type="button"
      data-component="ConflictPill"
      data-state={open ? 'open' : 'default'}
      title="Otwórz inspektor konfliktu CRDT"
      onClick={() => setActiveDrawer('CONFLICT')}
      className={cx(
        TAG,
        'inline-flex h-8 shrink-0 cursor-pointer items-center gap-1.5 whitespace-nowrap border border-text bg-transparent px-2 text-text xl:px-2.5',
        !open && 'brk-conflict-pulse',
      )}
    >
      <span aria-hidden="true" className="brk-stripes block size-3 flex-none" />
      [ {conflicts.length} {conflictWord(conflicts.length)} ]
    </button>
  )
}

function FieldTerminalRouteLink() {
  const inRouter = useInRouterContext()
  const cls = cx(
    TAG,
    'inline-flex h-8 shrink-0 items-center gap-1.5 whitespace-nowrap border border-line bg-transparent px-2 text-text-2 no-underline hover:border-text hover:text-text xl:px-2.5',
  )
  const content = (
    <>
      Brygada
      <PixelArrowUpRight />
    </>
  )
  if (inRouter) {
    return (
      <Link
        to="/field"
        data-component="FieldTerminalLink"
        data-state="default"
        title="Otwórz terminal brygady (/field)"
        className={cls}
      >
        {content}
      </Link>
    )
  }
  return (
    <a
      href="/field"
      data-component="FieldTerminalLink"
      data-state="default"
      title="Otwórz terminal brygady (/field)"
      className={cls}
    >
      {content}
    </a>
  )
}

/** HQ top bar: single-row at 1280px+ even under active cascade + CRDT conflict. */
export function TelemetryBar() {
  const setActiveDrawer = useUiStore((s) => s.setActiveDrawer)

  return (
    <header
      data-component="TopBar"
      className="flex h-13 flex-none flex-nowrap items-center justify-between gap-2 border-b border-line bg-canvas px-3 xl:gap-3 xl:px-4"
    >
      <div className="flex min-w-0 shrink items-center gap-2.5 xl:gap-3">
        <span className="flex shrink-0 items-center gap-2">
          <svg aria-hidden="true" width="16" height="12.31" viewBox="0 0 13 10" className="pixelated block flex-none text-text">
            <use href="#brk-logo-mark" />
          </svg>
          <span className="font-mono text-[13px] font-medium tracking-[0.06em] xl:text-[14px]">BREAKER</span>
        </span>
        <ZoneSwitcher />
      </div>
      <div className="flex shrink-0 flex-nowrap items-center justify-end gap-2 xl:gap-3">
        <LinkStatus />
        <CommsHorizon />
        <ConflictPill />
        <button
          type="button"
          aria-label="Mapy i topologia (JSON)"
          title="Zmień mapę / importuj topologię JSON"
          data-component="ImportTopologyButton"
          data-state="default"
          onClick={() => setActiveDrawer('TOPOLOGY_IMPORT')}
          className="inline-flex size-8 shrink-0 cursor-pointer items-center justify-center border border-line-2 bg-transparent p-0 text-text hover:border-text"
        >
          <PixelMapIcon />
        </button>
        <button
          type="button"
          title="Odbierz meldunek przez QR lub kod radiowy VHF"
          data-component="AirGapIngestButton"
          data-state="default"
          onClick={() => setActiveDrawer('AIRGAP_IN')}
          className={OUTLINE_BUTTON}
        >
          <PixelIcon name="qr" size={12} />
          QR / Radio
        </button>
        <FieldTerminalRouteLink />
      </div>
    </header>
  )
}
