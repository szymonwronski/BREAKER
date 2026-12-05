import type { ZoneId } from '../../contracts/index.ts'
import { useUiStore } from '../store/useUiStore.ts'
import { useBreakerSync } from '../sync/useBreakerSync.ts'
import { cx, PixelIcon, formatCountdown } from '../ui/index.ts'

const TAG = 'font-mono text-[12px] font-medium uppercase tracking-[0.04em]'
const OUTLINE_BUTTON = cx(TAG, 'inline-flex h-8 cursor-pointer items-center gap-2 border border-line-2 bg-transparent px-3 text-text')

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
  const { instance } = useBreakerSync()
  const selectedZone = useUiStore((s) => s.selectedZone)
  const setSelectedZone = useUiStore((s) => s.setSelectedZone)
  const cycle: (ZoneId | 'ALL')[] = ['ALL', ...instance.zones.map((z) => z.id)]
  const zoneName = instance.zones.find((z) => z.id === selectedZone)?.name ?? 'Wszystkie strefy'
  const next = cycle[(cycle.indexOf(selectedZone) + 1) % cycle.length] ?? 'ALL'

  return (
    <button
      type="button"
      data-component="ZoneSwitcher"
      data-state="closed"
      data-zone={selectedZone}
      onClick={() => setSelectedZone(next)}
      className="inline-flex h-8 cursor-pointer items-center gap-2 border border-line bg-transparent px-2.5 text-[13px] text-text"
    >
      <span className="text-text-3">{centreName(instance.name)} /</span>
      {zoneName}
      <PixelIcon name="chev" size={10} className="text-text-2" />
    </button>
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
      className="inline-flex cursor-pointer items-center gap-2.5 border-0 bg-transparent p-0"
    >
      <span className={cx(TAG, 'inline-flex items-center gap-2', offline ? 'text-alert' : 'text-text')}>
        <span aria-hidden="true" className={cx('block size-1.5 flex-none', offline ? 'bg-alert' : 'bg-text')} />
        {offline ? `Offline · ${outboxEvents.length} × 28 B` : 'Tryb lokalny'}
      </span>
      <span className="font-mono text-[12px] text-text-2">[ DELTA: {telemetry.lastSyncedByteCount} B ]</span>
    </button>
  )
}

function CommsHorizon() {
  const { instance, simulationResult, previewResult, dispatchedPlacements } = useBreakerSync()
  const previewing = useUiStore((s) => s.isHoveringIntervention)
  const live = simulationResult.commsBlackoutHorizonMinute
  const horizon = previewing ? previewResult.commsBlackoutHorizonMinute : live

  if (horizon !== null) {
    return (
      <span data-component="CommsHorizon" data-state="warning" className={cx(TAG, 'inline-flex items-center gap-2 text-alert')}>
        <PixelIcon name="tower" size={14} />
        Zanik GSM · {formatCountdown(horizon)}
      </span>
    )
  }
  // Cyan while the plan would save the masts (hq-3), and once dispatched assets actually do (DEMO click 8).
  const previewRescue = previewing && live !== null
  if (previewRescue || dispatchedPlacements.length > 0) {
    return (
      <span data-component="CommsHorizon" data-state="rescued" className={cx(TAG, 'inline-flex items-center gap-2 text-rescue')}>
        <PixelIcon name="tower" size={14} />
        {previewRescue ? 'Podgląd // GSM utrzymane (>6h)' : 'GSM utrzymane (>6h)'}
      </span>
    )
  }
  const total = instance.nodes.length
  const up = instance.nodes.filter((n) => simulationResult.nodeForecasts[n.id]?.statusAtScrubber !== 'DOWN').length
  return (
    <span data-component="CommsHorizon" data-state="stable" className={cx(TAG, 'inline-flex items-center gap-2 text-text-2')}>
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
      className={cx(TAG, 'inline-flex h-8 cursor-pointer items-center gap-2 border border-text bg-transparent px-3 text-text')}
    >
      <span aria-hidden="true" className="brk-stripes block size-3.5 flex-none" />
      [ {conflicts.length} {conflictWord(conflicts.length)} CRDT ]
    </button>
  )
}

/** HQ top bar: centre and zone, link mode and last delta, GSM horizon, conflicts, air-gap ingest. */
export function TelemetryBar() {
  const { simulationResult } = useBreakerSync()
  const setActiveDrawer = useUiStore((s) => s.setActiveDrawer)
  const nominal = simulationResult.urgencyQueue.length === 0

  return (
    <header
      data-component="TopBar"
      className="flex min-h-13 flex-none flex-wrap items-center justify-between gap-x-4 gap-y-2 border-b border-line bg-canvas px-5"
    >
      <div className="flex min-w-0 items-center gap-5">
        <span className="flex items-center gap-2.5">
          <svg aria-hidden="true" width="16" height="12.31" viewBox="0 0 13 10" className="pixelated block flex-none text-text">
            <use href="#brk-logo-mark" />
          </svg>
          <span className="font-mono text-[14px] font-medium tracking-[0.06em]">BREAKER</span>
        </span>
        <ZoneSwitcher />
      </div>
      <div className="flex flex-wrap items-center justify-end gap-5">
        <LinkStatus />
        <CommsHorizon />
        <ConflictPill />
        {nominal && (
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
        )}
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
      </div>
    </header>
  )
}
