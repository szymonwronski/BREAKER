import { useCallback, useEffect, useRef, useState } from 'react'
import {
  DEMO_EVENT_1_GPZ_DOWN,
  DEMO_EVENT_2A_PUMP_OPTIMISTIC,
  DEMO_EVENT_2B_PUMP_DEAD_CONFLICT,
} from '../../contracts/index.ts'
import { useUiStore } from '../store/useUiStore.ts'
import { useBreakerSync } from '../sync/useBreakerSync.ts'
import { Kbd, PixelIcon, cx, useDismiss } from '../ui/index.ts'

export interface ChaosToolbarProps {
  /** Initial visibility (toggled at runtime with Shift+C or the Scenariusze demo button). */
  readonly defaultOpen?: boolean
  readonly className?: string
}

/** `id` of the bar; openers elsewhere (`[ SCENARIUSZE DEMO ]`) point at it with `aria-controls`. */
export const CHAOS_BAR_ID = 'brk-chaos-bar'

const isChaosOpener = (target: Element) => target.closest(`[aria-controls="${CHAOS_BAR_ID}"]`) !== null

function isEditableTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false
  const tag = target.tagName
  return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || target.isContentEditable
}

/**
 * Discreet stage control toolbar (`design/field/stage-chaos-and-import.html`).
 * Toggles with Shift+C or `[ SCENARIUSZE DEMO ]`; Shift+R triggers deterministic `<50 ms` demo reset.
 * Positioned at top-center below the top bar so it never overlaps `Schron SP 50` or `MapAttribution`.
 */
export function ChaosToolbar({ defaultOpen = false, className }: ChaosToolbarProps) {
  const { telemetry, actions } = useBreakerSync()
  const open = useUiStore((s) => s.isChaosOpen)
  const setOpen = useUiStore((s) => s.setIsChaosOpen)
  const toggleOpen = useUiStore((s) => s.toggleChaosOpen)

  const [blipFeedback, setBlipFeedback] = useState<string | null>(null)
  const feedbackTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const barRef = useRef<HTMLDivElement>(null)

  // Closes on a press or focus anywhere else, and on Escape (keyboard 1–4 keep working while it is open).
  useDismiss(open, { inside: [barRef], isInside: isChaosOpener, onDismiss: () => setOpen(false) })

  useEffect(() => {
    if (defaultOpen) setOpen(true)
    return () => setOpen(false)
  }, [defaultOpen, setOpen])

  useEffect(() => {
    return () => {
      if (feedbackTimerRef.current !== null) clearTimeout(feedbackTimerRef.current)
    }
  }, [])

  const runBlip = useCallback(async () => {
    if (feedbackTimerRef.current !== null) {
      clearTimeout(feedbackTimerRef.current)
      feedbackTimerRef.current = null
    }
    setBlipFeedback('BLIP 2G AKTYWNY...')
    const result = await actions.trigger2gBlip(2000)
    const total = result.sentBytes + result.receivedBytes
    setBlipFeedback(total > 0 ? `ZSYNCHRONIZOWANO · ${total} B` : 'SYNC OK · 0 B W KOLEJCE')
    feedbackTimerRef.current = setTimeout(() => {
      setBlipFeedback(null)
      feedbackTimerRef.current = null
    }, 2600)
  }, [actions])

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.ctrlKey || event.metaKey || event.altKey) return
      if (isEditableTarget(event.target)) return

      const key = event.key.toUpperCase()
      if (event.shiftKey) {
        if (key === 'C') {
          event.preventDefault()
          toggleOpen()
        } else if (key === 'R') {
          event.preventDefault()
          void actions.resetDemo()
        }
        return
      }

      if (!open) return
      if (key === '1') {
        event.preventDefault()
        void actions.ingestEvents([DEMO_EVENT_1_GPZ_DOWN], 'LOCAL_ORIGIN')
      } else if (key === '2') {
        event.preventDefault()
        void actions.ingestEvents(
          [DEMO_EVENT_1_GPZ_DOWN, DEMO_EVENT_2A_PUMP_OPTIMISTIC, DEMO_EVENT_2B_PUMP_DEAD_CONFLICT],
          'LOCAL_ORIGIN',
        )
      } else if (key === '3') {
        event.preventDefault()
        void runBlip()
      } else if (key === '4') {
        event.preventDefault()
        actions.setSimulatedOffline(!telemetry.simulatedOffline)
      }
    }

    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [actions, open, runBlip, telemetry.simulatedOffline, toggleOpen])

  if (!open) return null

  const triggerGpzFault = () => {
    void actions.ingestEvents([DEMO_EVENT_1_GPZ_DOWN], 'LOCAL_ORIGIN')
  }

  const triggerConflict = () => {
    void actions.ingestEvents(
      [DEMO_EVENT_1_GPZ_DOWN, DEMO_EVENT_2A_PUMP_OPTIMISTIC, DEMO_EVENT_2B_PUMP_DEAD_CONFLICT],
      'LOCAL_ORIGIN',
    )
  }

  const triggerBlip = () => {
    void runBlip()
  }

  const toggleOffline = () => {
    actions.setSimulatedOffline(!telemetry.simulatedOffline)
  }

  const triggerReset = () => {
    setBlipFeedback(null)
    void actions.resetDemo()
  }

  const btnBase =
    'brk-tag inline-flex h-7 cursor-pointer items-center gap-2 whitespace-nowrap border border-transparent bg-transparent px-2.5 text-[11px] leading-3.5 hover:border-line-2'

  const statusText = telemetry.blipActive ? 'BLIP 2G AKTYWNY...' : blipFeedback

  return (
    <div
      ref={barRef}
      id={CHAOS_BAR_ID}
      role="toolbar"
      aria-label="Sterowanie demem (Shift+C)"
      data-component="ChaosBar"
      data-state="open"
      className={cx(
        'fixed top-15 left-1/2 z-40 flex max-w-[calc(100vw-16px)] -translate-x-1/2 flex-wrap items-center gap-0.5 bg-panel py-1 pr-1 pl-3 outline outline-1 outline-line-2 sm:h-9 sm:flex-nowrap sm:py-0',
        className,
      )}
    >
      <span className="brk-tag mr-2 whitespace-nowrap text-[11px] text-text-3">Chaos // Shift+C</span>
      <span aria-hidden="true" className="hidden h-5 w-px bg-line-2 sm:block" />

      <button
        type="button"
        data-component="ChaosTriggerGpz"
        data-state="default"
        onClick={triggerGpzFault}
        className={cx(btnBase, 'text-alert')}
      >
        <Kbd>1</Kbd>
        Awaria GPZ
      </button>

      <button
        type="button"
        data-component="ChaosTriggerConflict"
        data-state="default"
        onClick={triggerConflict}
        className={cx(btnBase, 'text-text')}
      >
        <Kbd>2</Kbd>
        Konflikt #103/#102
      </button>

      <button
        type="button"
        data-component="ChaosTriggerBlip"
        data-state={telemetry.blipActive ? 'active' : 'default'}
        onClick={triggerBlip}
        className={cx(btnBase, telemetry.blipActive ? 'border-rescue text-rescue' : 'text-text')}
      >
        <Kbd>3</Kbd>
        Blip 2G (2s)
      </button>

      <button
        type="button"
        data-component="ChaosTriggerOffline"
        data-state={telemetry.simulatedOffline ? 'active' : 'default'}
        onClick={toggleOffline}
        className={cx(btnBase, telemetry.simulatedOffline ? 'text-text' : 'text-text-3')}
      >
        <Kbd>4</Kbd>
        Tryb offline
      </button>

      <span aria-hidden="true" className="hidden h-5 w-px bg-line-2 sm:block" />

      <button
        type="button"
        data-component="ChaosReset"
        data-state="default"
        onClick={triggerReset}
        className={cx(btnBase, 'text-text-2')}
      >
        <Kbd>⇧R</Kbd>
        Reset
      </button>

      {statusText && (
        <span
          role="status"
          data-component="ChaosBlipStatus"
          data-state={telemetry.blipActive ? 'active' : 'synced'}
          className="brk-mono ml-1 border border-rescue/60 bg-rescue-tint px-2 py-0.5 text-[10px] leading-3.5 whitespace-nowrap text-rescue"
        >
          {statusText}
        </span>
      )}

      <button
        type="button"
        aria-label="Zamknij pasek demo"
        data-component="ChaosClose"
        onClick={() => setOpen(false)}
        className="ml-0.5 flex size-7 flex-none cursor-pointer items-center justify-center border border-transparent bg-transparent text-text-3 hover:border-line-2 hover:text-text"
      >
        <PixelIcon name="close" size={10} />
      </button>
    </div>
  )
}
