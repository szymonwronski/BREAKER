import { useRef, type KeyboardEvent, type PointerEvent } from 'react'
import { CHAOS_BAR_ID } from '../field/ChaosToolbar.tsx'
import { MAX_SCRUBBER_MINUTE, PLAYBACK_SPEEDS, useUiStore } from '../store/useUiStore.ts'
import { useBreakerSync } from '../sync/useBreakerSync.ts'
import { threatShapeState } from './NodeInspector.tsx'
import { cx, MINUTES_PER_CELL, PixelIcon, RUNWAY_CELLS, Shape, shapeKindFor, type ShapeKind, type ShapeState } from '../ui/index.ts'

const UPPER = 'font-mono uppercase tracking-[0.04em]'
const TAG = `${UPPER} text-[12px] font-medium`
const AXIS_LABEL = 'absolute top-9 whitespace-nowrap font-mono text-[11px] leading-3.5 text-text-3'
/** T0 of every scenario (docs/DEMO.md). */
const T0_MINUTES_OF_DAY = 18 * 60

/** `T+00m`, `T+90m`: the playhead keeps two digits. */
// eslint-disable-next-line react-refresh/only-export-components
export function formatPlayhead(minute: number): string {
  return `T+${String(minute).padStart(2, '0')}m`
}

/** Wall clock at a scrubber minute: `19:30`. */
// eslint-disable-next-line react-refresh/only-export-components
export function clockAt(minute: number): string {
  const total = (T0_MINUTES_OF_DAY + minute) % (24 * 60)
  return `${String(Math.floor(total / 60)).padStart(2, '0')}:${String(total % 60).padStart(2, '0')}`
}

const pct = (minute: number) => `${((minute / MAX_SCRUBBER_MINUTE) * 100).toFixed(4)}%`

/** The forecast the cockpit shows: the counterfactual while the plan is previewed. */
function useShownResult() {
  const { simulationResult, previewResult } = useBreakerSync()
  return useUiStore((s) => s.isHoveringIntervention || s.isPlanOpen) ? previewResult : simulationResult
}

function FailureMarker({ minute, kind, state }: { minute: number; kind: ShapeKind; state: ShapeState }) {
  return (
    <span data-component="FailureMarker" data-minute={minute} className="absolute top-0.5" style={{ left: `calc(${pct(minute)} - 7px)` }}>
      <Shape kind={kind} state={state} size={22} className="size-3.5" />
    </span>
  )
}

function PlayheadThumb({ minute }: { minute: number }) {
  return (
    <span
      data-component="PlayheadThumb"
      data-state={minute === 0 ? 'now' : 'scrubbed'}
      className="pointer-events-none absolute -top-0.5 flex -translate-x-1/2 flex-col items-center"
      style={{ left: pct(minute) }}
    >
      <span className="whitespace-nowrap bg-text px-[5px] py-px font-mono text-[11px] leading-3.5 text-canvas">{formatPlayhead(minute)}</span>
      <svg aria-hidden="true" width="10" height="5" viewBox="0 0 10 5" className="pixelated block text-text">
        <path d="M0 0h10v1h-1v1h-1v1h-1v1h-1v1h-2v-1h-1v-1h-1v-1h-1v-1h-1z" fill="currentColor" />
      </svg>
      <span className="h-4 w-0.5 bg-text" />
    </span>
  )
}

function TimelineScrubber() {
  const { instance } = useBreakerSync()
  const result = useShownResult()
  const minute = useUiStore((s) => s.scrubberMinute)
  const setScrubberMinute = useUiStore((s) => s.setScrubberMinute)
  const setPlaying60x = useUiStore((s) => s.setPlaying60x)
  const trackRef = useRef<HTMLDivElement>(null)

  const blackout = result.commsBlackoutHorizonMinute
  const blackoutCell = blackout === null ? RUNWAY_CELLS : Math.floor(blackout / MINUTES_PER_CELL)
  const elapsedCells = Math.ceil(minute / MINUTES_PER_CELL)
  // One marker per failure up to the GSM blackout (hq-1): the facility's own shape, in its state.
  const lastMarker = blackout ?? MAX_SCRUBBER_MINUTE - 1
  const markers = result.urgencyQueue.flatMap((f) => {
    const node = instance.nodes.find((n) => n.id === f.nodeId)
    const kind = node ? shapeKindFor(node.silhouette) : null
    if (!kind || f.failsAtMinute === null || f.failsAtMinute <= 0 || f.failsAtMinute > lastMarker) return []
    return [{ id: f.nodeId, minute: f.failsAtMinute, kind, state: threatShapeState(f) }]
  })
  // The label moves clear of the playhead when it sits just past the blackout start (hq-5).
  const labelOffset = blackout !== null && minute > blackout - 5 && minute < blackout + 40 ? 84 : 12

  const seek = (clientX: number) => {
    const rect = trackRef.current?.getBoundingClientRect()
    if (!rect || rect.width === 0) return
    setScrubberMinute(((clientX - rect.left) / rect.width) * MAX_SCRUBBER_MINUTE)
  }
  const onPointerDown = (event: PointerEvent<HTMLDivElement>) => {
    setPlaying60x(false)
    event.currentTarget.setPointerCapture?.(event.pointerId)
    seek(event.clientX)
  }
  const onPointerMove = (event: PointerEvent<HTMLDivElement>) => {
    if (event.currentTarget.hasPointerCapture?.(event.pointerId)) seek(event.clientX)
  }
  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const step = event.shiftKey ? 60 : MINUTES_PER_CELL
    const keys: Record<string, number> = {
      ArrowLeft: minute - step,
      ArrowDown: minute - step,
      ArrowRight: minute + step,
      ArrowUp: minute + step,
      Home: 0,
      End: MAX_SCRUBBER_MINUTE,
    }
    const target = keys[event.key]
    if (target === undefined) return
    event.preventDefault()
    setPlaying60x(false)
    setScrubberMinute(target)
  }

  return (
    <div
      ref={trackRef}
      role="slider"
      tabIndex={0}
      aria-label="Oś czasu prognozy"
      aria-valuemin={0}
      aria-valuemax={MAX_SCRUBBER_MINUTE}
      aria-valuenow={minute}
      aria-valuetext={formatPlayhead(minute)}
      data-component="TimelineScrubber"
      data-state={minute === 0 ? 'now' : 'scrubbed'}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onKeyDown={onKeyDown}
      className="relative h-13 min-w-0 flex-auto cursor-ew-resize touch-none select-none"
    >
      <div aria-hidden="true" className="absolute inset-x-0 top-5.5 grid h-2 grid-cols-24 gap-0.5">
        {Array.from({ length: RUNWAY_CELLS }, (_, i) => (
          <span
            key={i}
            data-blackout={i >= blackoutCell ? '' : undefined}
            data-elapsed={i < elapsedCells && i < blackoutCell ? '' : undefined}
            className={cx(i >= blackoutCell ? 'brk-stripes--alert opacity-70' : i < elapsedCells ? 'bg-text/42' : 'bg-line-2')}
          />
        ))}
      </div>
      {blackout !== null && (
        <span
          className={cx(UPPER, 'absolute top-px whitespace-nowrap text-[11px] leading-3.5 text-alert')}
          style={{ left: `calc(${pct(blackout)} + ${labelOffset}px)` }}
        >
          Zanik GSM
        </span>
      )}
      {blackout === null && markers.length === 0 && (
        <span className={cx(UPPER, 'absolute top-px right-0 whitespace-nowrap text-[11px] leading-3.5 text-text-3')}>Brak zdarzeń w oknie 4h</span>
      )}
      <span className={AXIS_LABEL} style={{ left: 0 }}>T0 {clockAt(0)}</span>
      {[1, 2, 3].map((h) => (
        <span key={h} className={cx(AXIS_LABEL, '-translate-x-1/2')} style={{ left: pct(h * 60) }}>+{h}h</span>
      ))}
      <span className={cx(AXIS_LABEL, '-translate-x-full')} style={{ left: '100%' }}>+4h</span>
      {markers.map((m) => <FailureMarker key={m.id} minute={m.minute} kind={m.kind} state={m.state} />)}
      <PlayheadThumb minute={minute} />
    </div>
  )
}

/** Bottom bar: playback + 15×/60×/180× speed selector, live wall-clock, 4 h timeline, and demo toggle. */
export function FutureScrubber() {
  const playing = useUiStore((s) => s.isPlaying60x)
  const playbackSpeed = useUiStore((s) => s.playbackSpeed)
  const scrubberMinute = useUiStore((s) => s.scrubberMinute)
  const togglePlaying60x = useUiStore((s) => s.togglePlaying60x)
  const setPlaybackSpeed = useUiStore((s) => s.setPlaybackSpeed)
  const isChaosOpen = useUiStore((s) => s.isChaosOpen)
  const toggleChaosOpen = useUiStore((s) => s.toggleChaosOpen)
  return (
    <div className="flex h-18 flex-none items-center gap-4 border-t border-line bg-canvas pr-4 pl-4 xl:gap-6 xl:pr-6 xl:pl-5">
      <div className="flex flex-none items-center gap-1.5">
        <button
          type="button"
          aria-label={`Odtwórz prognozę ${playbackSpeed}×`}
          aria-pressed={playing}
          data-component="PlayButton"
          data-state={playing ? 'playing' : 'paused'}
          onClick={togglePlaying60x}
          className={cx(
            UPPER,
            'inline-flex h-10 flex-none cursor-pointer items-center gap-2 border bg-transparent px-3 text-[12px] text-text',
            playing ? 'border-text' : 'border-line-2 hover:border-text',
          )}
        >
          <PixelIcon name="play" size={10} />
          {playbackSpeed}×
        </button>

        <div
          role="group"
          aria-label="Prędkość symulacji"
          data-component="PlaybackSpeedSelector"
          className="flex flex-none items-center"
        >
          {PLAYBACK_SPEEDS.map((speed) => {
            const selected = playbackSpeed === speed
            return (
              <button
                key={speed}
                type="button"
                aria-pressed={selected}
                data-component="PlaybackSpeedOption"
                data-speed={speed}
                data-state={selected ? 'selected' : 'default'}
                onClick={() => setPlaybackSpeed(speed)}
                className={cx(
                  'brk-mono -ml-px h-8 cursor-pointer border px-1.5 text-[11px] leading-3.5 first:ml-0',
                  selected
                    ? 'z-10 border-text bg-line text-text'
                    : 'border-line bg-transparent text-text-3 hover:border-line-2 hover:text-text-2',
                )}
              >
                {speed}×
              </button>
            )
          })}
        </div>

        <span
          data-component="SimulatedClock"
          data-state={scrubberMinute === 0 ? 'now' : 'scrubbed'}
          className={cx(
            'brk-mono ml-1 inline-flex h-8 items-center gap-1.5 border bg-panel px-2 text-[12px] leading-4 whitespace-nowrap',
            scrubberMinute > 0 ? 'border-alert/60 text-alert' : 'border-line text-text-2',
          )}
        >
          <PixelIcon name="clock" size={11} className="text-text-3" />
          {clockAt(scrubberMinute)}
        </span>
      </div>

      <TimelineScrubber />

      <button
        type="button"
        aria-pressed={isChaosOpen}
        aria-controls={CHAOS_BAR_ID}
        data-component="DemoScenariosToggle"
        data-state={isChaosOpen ? 'open' : 'closed'}
        onClick={toggleChaosOpen}
        title="Scenariusze demo (Shift+C)"
        className={cx(
          UPPER,
          'inline-flex h-8 flex-none cursor-pointer items-center gap-1.5 whitespace-nowrap border bg-transparent px-2.5 text-[11px] leading-3.5',
          isChaosOpen ? 'border-text text-text' : 'border-line text-text-3 hover:border-line-2 hover:text-text-2',
        )}
      >
        Scenariusze demo
        <span className="text-text-3">[⇧C]</span>
      </button>
    </div>
  )
}

/** Above the map while the playhead is off T0: which minute the map shows, and the way back. */
export function ScrubPreviewBanner() {
  const { instance } = useBreakerSync()
  const result = useShownResult()
  const minute = useUiStore((s) => s.scrubberMinute)
  const setScrubberMinute = useUiStore((s) => s.setScrubberMinute)
  const setPlaying60x = useUiStore((s) => s.setPlaying60x)
  if (minute === 0) return null

  const blackout = result.commsBlackoutHorizonMinute
  const zone = instance.zones.find((z) => z.id === result.commsBlackoutZone)
  const gsmLost = blackout !== null && minute >= blackout
  const zoneLabel = zone ? `strefa ${zone.name.split(/[-\s/]/)[0]}` : 'strefa'

  return (
    <div
      role="status"
      data-component="ScrubPreviewBanner"
      data-state={`t+${minute}`}
      className="flex h-12 flex-none items-center justify-between gap-4 border-b border-alert bg-alert/12 px-5"
    >
      <span className={cx(TAG, 'flex items-center gap-3 leading-4 text-alert')}>
        <span aria-hidden="true" className="block size-3.5 bg-[repeating-linear-gradient(135deg,var(--brk-alert)_0_2px,transparent_2px_4px)]" />
        Podgląd symulacji: {formatPlayhead(minute)} ({clockAt(minute)}){gsmLost && ` — ${zoneLabel} bez łączności GSM`}
      </span>
      <button
        type="button"
        data-component="ReturnToNowButton"
        data-state="default"
        onClick={() => {
          setPlaying60x(false)
          setScrubberMinute(0)
        }}
        className={cx(TAG, 'inline-flex h-8 flex-none cursor-pointer items-center gap-2 border border-text bg-canvas px-3 text-text')}
      >
        <PixelIcon name="back" size={10} />
        Wróć do teraz (T+00m)
      </button>
    </div>
  )
}
