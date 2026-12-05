import { useEffect, useState } from 'react'
import {
  DEMO_EVENT_1_GPZ_DOWN,
  DEMO_EVENT_2A_PUMP_OPTIMISTIC,
  DEMO_EVENT_2B_PUMP_DEAD_CONFLICT,
} from '../../contracts/index.ts'
import { useBreakerSync } from '../sync/useBreakerSync.ts'
import { Kbd, cx } from '../ui/index.ts'

export interface ChaosToolbarProps {
  /** Initial visibility (toggled at runtime with Shift+C). */
  readonly defaultOpen?: boolean
  readonly className?: string
}

function isEditableTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false
  const tag = target.tagName
  return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || target.isContentEditable
}

/**
 * Discreet stage control toolbar (`design/field/stage-chaos-and-import.html`).
 * Toggles with Shift+C; Shift+R triggers deterministic `<50 ms` demo reset.
 */
export function ChaosToolbar({ defaultOpen = false, className }: ChaosToolbarProps) {
  const { telemetry, actions } = useBreakerSync()
  const [open, setOpen] = useState(defaultOpen)

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.ctrlKey || event.metaKey || event.altKey) return
      if (isEditableTarget(event.target)) return

      const key = event.key.toUpperCase()
      if (event.shiftKey) {
        if (key === 'C') {
          event.preventDefault()
          setOpen((prev) => !prev)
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
        void actions.trigger2gBlip(2000)
      } else if (key === '4') {
        event.preventDefault()
        actions.setSimulatedOffline(!telemetry.simulatedOffline)
      }
    }

    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [actions, open, telemetry.simulatedOffline])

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
    void actions.trigger2gBlip(2000)
  }

  const toggleOffline = () => {
    actions.setSimulatedOffline(!telemetry.simulatedOffline)
  }

  const triggerReset = () => {
    void actions.resetDemo()
  }

  const btnBase =
    'brk-tag inline-flex h-7 cursor-pointer items-center gap-2 whitespace-nowrap border border-transparent bg-transparent px-2.5 text-[11px] leading-3.5'

  return (
    <div
      role="toolbar"
      aria-label="Sterowanie demem (Shift+C)"
      data-component="ChaosBar"
      data-state="open"
      className={cx(
        'fixed bottom-3 left-1/2 z-40 flex max-w-[calc(100vw-16px)] -translate-x-1/2 flex-wrap items-center gap-0.5 bg-panel py-1 pr-1 pl-3 outline outline-1 outline-line-2 sm:bottom-23 sm:h-9 sm:flex-nowrap sm:py-0',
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
        className={cx(btnBase, telemetry.simulatedOffline ? 'border-text text-text' : 'text-text-2')}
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
    </div>
  )
}
