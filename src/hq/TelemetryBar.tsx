import { useEffect, useRef, useState } from 'react'
import { Link, useInRouterContext } from 'react-router-dom'
import type { ZoneId } from '../../contracts/index.ts'
import { useUiStore } from '../store/useUiStore.ts'
import { useBreakerSync } from '../sync/useBreakerSync.ts'
import { cx, PixelIcon, formatCountdown } from '../ui/index.ts'

const TAG = 'font-mono text-[11px] xl:text-[12px] font-medium uppercase tracking-[0.04em]'
const OUTLINE_BUTTON = cx(
  TAG,
  'inline-flex h-8 cursor-pointer items-center gap-1.5 whitespace-nowrap border border-line-2 bg-transparent px-2.5 text-text hover:border-text xl:gap-2 xl:px-3',
)

/** Crisp pixel north-east external/route arrow (SVG — zero Unicode emoji). */
function PixelArrowUpRight() {
  return (
    <svg aria-hidden="true" width="10" height="10" viewBox="0 0 8 8" className="pixelated block flex-none">
      <path d="M2 1h5v5H6V3H5v1H4v1H3v1H2v1H1V6h1V5h1V4h1V3h1V2H2V1z" fill="currentColor" />
    </svg>
  )
}

/** `Stołeczne Centrum Bezpieczeństwa (MCZK Warszawa)` -> `MCZK Warszawa`. */
function centreName(instanceName: string): string {
  return /\(([^)]+)\)\s*$/.exec(instanceName)?.[1] ?? instanceName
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

  useEffect(() => {
    if (!open) return
    const onPointerDown = (event: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(event.target as Node)) {
        setOpen(false)
      }
    }
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault()
        setOpen(false)
      }
    }
    document.addEventListener('mousedown', onPointerDown)
    document.addEventListener('keydown', onKeyDown)
    return () => {
      document.removeEventListener('mousedown', onPointerDown)
      document.removeEventListener('keydown', onKeyDown)
    }
  }, [open])

  const zoneName = instance.zones.find((z) => z.id === selectedZone)?.name ?? 'Wszystkie strefy'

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
    { id: 'ALL', label: 'Wszystkie strefy' },
    ...instance.zones.map((z) => ({ id: z.id, label: z.name })),
  ]

  return (
    <div ref={containerRef} className="relative">
      <button
        type="button"
        aria-haspopup="listbox"
        aria-expanded={open}
        data-component="ZoneSwitcher"
        data-state={open ? 'open' : 'closed'}
        data-zone={selectedZone}
        onClick={() => setOpen((prev) => !prev)}
        className={cx(
          'inline-flex h-8 cursor-pointer items-center gap-2 whitespace-nowrap border bg-transparent px-2.5 text-[12px] text-text xl:text-[13px]',
          open ? 'border-text bg-line' : 'border-line hover:border-line-2',
        )}
      >
        <span className="text-text-3">{centreName(instance.name)} /</span>
        {zoneName}
        <span className={cx('inline-flex transition-transform', open && 'rotate-180')}>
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
  return (
    <button
      type="button"
      data-component="LinkStatus"
      data-state={offline ? 'offline' : 'local'}
      aria-pressed={offline}
      onClick={() => actions.setSimulatedOffline(!offline)}
      className="inline-flex cursor-pointer items-center gap-2 whitespace-nowrap border-0 bg-transparent p-0"
    >
      <span className={cx(TAG, 'inline-flex items-center gap-1.5', offline ? 'text-alert' : 'text-text')}>
        <span aria-hidden="true" className={cx('block size-1.5 flex-none', offline ? 'bg-alert' : 'bg-text')} />
        {offline ? `Offline · ${outboxEvents.length} × 28 B` : 'Tryb lokalny'}
      </span>
      <span className="font-mono text-[11px] text-text-2 xl:text-[12px]">[ DELTA: {telemetry.lastSyncedByteCount} B ]</span>
    </button>
  )
}

function CommsHorizon() {
  const { instance, simulationResult, previewResult, dispatchedPlacements } = useBreakerSync()
  const previewing = useUiStore((s) => s.isHoveringIntervention || s.isPlanOpen)
  const live = simulationResult.commsBlackoutHorizonMinute
  const horizon = previewing ? previewResult.commsBlackoutHorizonMinute : live

  if (horizon !== null) {
    return (
      <span data-component="CommsHorizon" data-state="warning" className={cx(TAG, 'inline-flex items-center gap-1.5 whitespace-nowrap text-alert')}>
        <PixelIcon name="tower" size={14} />
        Zanik GSM · {formatCountdown(horizon)}
      </span>
    )
  }
  // Cyan while the plan would save the masts (hq-3), and once dispatched assets actually do (DEMO click 8).
  const previewRescue = previewing && live !== null
  if (previewRescue || dispatchedPlacements.length > 0) {
    return (
      <span data-component="CommsHorizon" data-state="rescued" className={cx(TAG, 'inline-flex items-center gap-1.5 whitespace-nowrap text-rescue')}>
        <PixelIcon name="tower" size={14} />
        {previewRescue ? 'Podgląd // GSM utrzymane (>6h)' : 'GSM utrzymane (>6h)'}
      </span>
    )
  }
  const total = instance.nodes.length
  const up = instance.nodes.filter((n) => simulationResult.nodeForecasts[n.id]?.statusAtScrubber !== 'DOWN').length
  return (
    <span data-component="CommsHorizon" data-state="stable" className={cx(TAG, 'inline-flex items-center gap-1.5 whitespace-nowrap text-text-2')}>
      <PixelIcon name="tower" size={14} />
      Łączność GSM: stabilna ({up}/{total})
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
      onClick={() => setActiveDrawer('CONFLICT')}
      className={cx(TAG, 'inline-flex h-8 cursor-pointer items-center gap-2 whitespace-nowrap border border-text bg-transparent px-2.5 text-text xl:px-3')}
    >
      <span aria-hidden="true" className="brk-stripes block size-3.5 flex-none" />
      [ {conflicts.length} {conflictWord(conflicts.length)} CRDT ]
    </button>
  )
}

function FieldTerminalRouteLink() {
  const inRouter = useInRouterContext()
  const cls = cx(
    TAG,
    'inline-flex h-8 items-center gap-1.5 whitespace-nowrap border border-line bg-transparent px-2 text-text-2 no-underline hover:border-text hover:text-text xl:px-2.5',
  )
  const content = (
    <>
      Terminal brygady
      <PixelArrowUpRight />
    </>
  )
  if (inRouter) {
    return (
      <Link to="/field" data-component="FieldTerminalLink" data-state="default" className={cls}>
        {content}
      </Link>
    )
  }
  return (
    <a href="/field" data-component="FieldTerminalLink" data-state="default" className={cls}>
      {content}
    </a>
  )
}

/** HQ top bar: centre and zone, link mode and last delta, GSM horizon, conflicts, air-gap ingest. */
export function TelemetryBar() {
  const setActiveDrawer = useUiStore((s) => s.setActiveDrawer)

  return (
    <header
      data-component="TopBar"
      className="flex min-h-13 flex-none flex-wrap items-center justify-between gap-x-3 gap-y-1.5 border-b border-line bg-canvas px-3 py-1.5 xl:px-5"
    >
      <div className="flex min-w-0 items-center gap-3 xl:gap-4">
        <span className="flex items-center gap-2">
          <svg aria-hidden="true" width="16" height="12.31" viewBox="0 0 13 10" className="pixelated block flex-none text-text">
            <use href="#brk-logo-mark" />
          </svg>
          <span className="font-mono text-[13px] font-medium tracking-[0.06em] xl:text-[14px]">BREAKER</span>
        </span>
        <ZoneSwitcher />
      </div>
      <div className="flex flex-wrap items-center justify-end gap-x-3 gap-y-1.5 xl:gap-x-4">
        <LinkStatus />
        <CommsHorizon />
        <ConflictPill />
        <button
          type="button"
          data-component="ImportTopologyButton"
          data-state="default"
          onClick={() => setActiveDrawer('TOPOLOGY_IMPORT')}
          className={OUTLINE_BUTTON}
        >
          <PixelIcon name="up" size={12} />
          Import JSON
        </button>
        <button
          type="button"
          data-component="AirGapIngestButton"
          data-state="default"
          onClick={() => setActiveDrawer('AIRGAP_IN')}
          className={OUTLINE_BUTTON}
        >
          <PixelIcon name="qr" size={12} />
          Odbierz QR / radio
        </button>
        <FieldTerminalRouteLink />
      </div>
    </header>
  )
}
