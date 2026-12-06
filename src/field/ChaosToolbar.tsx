import { useCallback, useEffect, useRef, useState } from 'react'
import {
  DEMO_EVENT_1_GPZ_DOWN,
  DEMO_EVENT_2A_PUMP_OPTIMISTIC,
  DEMO_EVENT_2B_PUMP_DEAD_CONFLICT,
} from '../../contracts/index.ts'
import { useUiStore } from '../store/useUiStore.ts'
import { useBreakerSync } from '../sync/useBreakerSync.ts'
import { Kbd, PixelIcon, cx, useDismiss } from '../ui/index.ts'

/** `id` of the bar; openers elsewhere (`[ SCENARIUSZE DEMO ]`) point at it with `aria-controls`. */
export const CHAOS_BAR_ID = 'brk-chaos-bar'

const isChaosOpener = (target: Element) => target.closest(`[aria-controls="${CHAOS_BAR_ID}"]`) !== null

export interface ChaosToolbarProps {
  /** Initial visibility (toggled at runtime with Shift+C or the Scenariusze demo button). */
  readonly defaultOpen?: boolean
  readonly className?: string
}

function isEditableTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false
  const tag = target.tagName
  return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || target.isContentEditable
}

/**
 * Discreet in-flow stage control strip (`design/field/stage-chaos-and-import.html`).
 * Docked inside the layout flow (above FutureScrubber on /hq, bottom of column on /field) so it
 * never occludes TopBar pills, right-rail headers, map markers, or ODbL attribution.
 * Toggles with Shift+C or `[ SCENARIUSZE DEMO ]`; Shift+R triggers deterministic `<50 ms` reset.
 */
export function ChaosToolbar({ defaultOpen = false, className }: ChaosToolbarProps) {
  const { instance, telemetry, actions } = useBreakerSync()
  const open = useUiStore((s) => s.isChaosOpen)
  const setOpen = useUiStore((s) => s.setIsChaosOpen)
  const toggleOpen = useUiStore((s) => s.toggleChaosOpen)

  const [blipFeedback, setBlipFeedback] = useState<string | null>(null)
  const feedbackTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const barRef = useRef<HTMLDivElement>(null)

  // Closes on a press or focus anywhere else, and on Escape (keyboard 1–5 keep working while open).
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

  const triggerCompoundGpzFault = useCallback(async () => {
    const hasZeran = instance.nodes.some((n) => n.id === 'gpz-zeran')
    if (hasZeran) {
      await actions.ingestEvents([DEMO_EVENT_1_GPZ_DOWN], 'LOCAL_ORIGIN')
      await actions.reportNodeStatus({
        nodeId: 'gpz-zeran',
        status: 'DOWN',
        bufferMinutes: 0,
        requestedResource: 'REPAIR_CREW',
        actorId: 101,
      })
      return
    }
    const targets = instance.nodes.filter((n) => n.type === 'SUBSTATION_GPZ').slice(0, 2)
    const fallback = targets.length > 0 ? targets : instance.nodes.filter((n) => n.dependencies.length === 0).slice(0, 2)
    for (const node of fallback) {
      await actions.reportNodeStatus({
        nodeId: node.id,
        status: 'DOWN',
        bufferMinutes: 0,
        requestedResource: 'REPAIR_CREW',
        actorId: 101,
      })
    }
  }, [actions, instance.nodes])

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
        void triggerCompoundGpzFault()
      } else if (key === '4') {
        event.preventDefault()
        void runBlip()
      } else if (key === '5') {
        event.preventDefault()
        actions.setSimulatedOffline(!telemetry.simulatedOffline)
      }
    }

    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [actions, open, runBlip, telemetry.simulatedOffline, toggleOpen, triggerCompoundGpzFault])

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

  const triggerCompound = () => {
    void triggerCompoundGpzFault()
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
    'brk-tag inline-flex h-7 cursor-pointer items-center gap-1.5 whitespace-nowrap border border-transparent bg-transparent px-2 text-[11px] leading-3.5 hover:border-line-2'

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
        'flex w-full flex-none flex-wrap items-center gap-x-1 gap-y-1 border-t border-line-2 bg-panel px-3 py-1.5',
        className,
      )}
    >
      <span className="brk-tag mr-1 whitespace-nowrap text-[11px] text-text-3">Chaos // ⇧C</span>
      <span aria-hidden="true" className="hidden h-4 w-px bg-line-2 sm:block" />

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
        data-component="ChaosTriggerCompoundGpz"
        data-state="default"
        onClick={triggerCompound}
        className={cx(btnBase, 'text-alert')}
      >
        <Kbd>3</Kbd>
        Awaria 2× GPZ (Praga + Żerań)
      </button>

      <button
        type="button"
        data-component="ChaosTriggerBlip"
        data-state={telemetry.blipActive ? 'active' : 'default'}
        onClick={triggerBlip}
        className={cx(btnBase, telemetry.blipActive ? 'border-rescue text-rescue' : 'text-text')}
      >
        <Kbd>4</Kbd>
        Blip 2G (2s)
      </button>

      <button
        type="button"
        data-component="ChaosTriggerOffline"
        data-state={telemetry.simulatedOffline ? 'active' : 'default'}
        onClick={toggleOffline}
        className={cx(btnBase, telemetry.simulatedOffline ? 'text-text' : 'text-text-3')}
      >
        <Kbd>5</Kbd>
        Tryb offline
      </button>

      <span aria-hidden="true" className="hidden h-4 w-px bg-line-2 sm:block" />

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
        className="ml-auto flex size-7 flex-none cursor-pointer items-center justify-center border border-transparent bg-transparent text-text-3 hover:border-line-2 hover:text-text"
      >
        <PixelIcon name="close" size={10} />
      </button>
    </div>
  )
}
