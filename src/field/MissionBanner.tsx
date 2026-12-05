import { useEffect } from 'react'
import type { InfrastructureNode, InterventionPlacement } from '../../contracts/index.ts'
import { useBreakerSync } from '../sync/useBreakerSync.ts'
import { useUiStore } from '../store/useUiStore.ts'
import { Brackets, Countdown, PixelIcon, Runway, Switch, facilityDisplayName } from '../ui/index.ts'
import { ZONE_BACK_LABEL, compactAssetLabel, compactMissionAssetShort } from './fieldMeta.ts'

export interface PinnedMissionStripProps {
  readonly placement: InterventionPlacement
  readonly targetNode?: InfrastructureNode
  readonly onOpen: () => void
}

/**
 * Compact rescue-bracketed mission alert strip pinned at the top of `field-0`.
 */
export function PinnedMissionStrip({ placement, targetNode, onOpen }: PinnedMissionStripProps) {
  const targetLabel = targetNode ? facilityDisplayName(targetNode) : placement.targetNodeName
  const assetShort = compactMissionAssetShort(placement.assetName)

  return (
    <Brackets
      tone="rescue"
      component="PinnedMissionStrip"
      state="active"
      className="flex items-center justify-between gap-3 border border-rescue bg-rescue-tint py-3 pr-3 pl-3.5"
    >
      <span className="flex min-w-0 flex-col gap-1">
        <span className="brk-tag text-[11px] leading-3.5 font-medium text-rescue">Aktywny rozkaz</span>
        <span className="brk-tag text-[12px] leading-4 text-text">
          {assetShort} → {targetLabel} ({placement.etaMinutes}m)
        </span>
      </span>
      <button
        type="button"
        data-component="OpenMissionButton"
        data-state="default"
        onClick={onOpen}
        className="brk-tag inline-flex h-11 flex-none cursor-pointer items-center gap-1.5 border border-rescue bg-transparent px-2.5 text-[12px] font-medium text-rescue"
      >
        Otwórz
        <PixelIcon name="arrow" size={10} />
      </button>
    </Brackets>
  )
}

export interface MissionBannerProps {
  readonly placement: InterventionPlacement
  readonly targetNode?: InfrastructureNode
  readonly onConfirmDone?: (placement: InterventionPlacement) => void
  readonly onBack?: () => void
}

/**
 * Full-screen assigned mission view (`design/field/field-3-assigned-mission.html`).
 * 1-tap `ConfirmHookupButton` emits a 28 B `UP` status report with boosted generator/tanker buffer.
 */
export function MissionBanner({ placement, targetNode, onConfirmDone, onBack }: MissionBannerProps) {
  const { actions } = useBreakerSync()
  const activeCrewId = useUiStore((s) => s.activeCrewId)

  useEffect(() => {
    if (!onBack) return
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault()
        onBack()
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [onBack])

  const targetLabel = targetNode ? facilityDisplayName(targetNode) : placement.targetNodeName
  const assetLabel = compactAssetLabel(placement.assetName)
  const limitMinutes = Math.max(0, Math.round(placement.etaMinutes + placement.arrivalMarginMinutes))
  const marginMinutes = Math.round(placement.arrivalMarginMinutes)
  const marginText = `${marginMinutes >= 0 ? '+' : ''}${marginMinutes}m`

  const handleConfirmHookup = async () => {
    await actions.reportNodeStatus({
      nodeId: placement.targetNodeId,
      status: 'UP',
      bufferMinutes: placement.addedBufferMinutes,
      requestedResource: 'NONE',
      actorId: activeCrewId,
    })
    onConfirmDone?.(placement)
  }

  return (
    <section
      data-component="MissionBanner"
      data-state="active"
      className="flex min-h-0 flex-1 flex-col gap-4 px-5 pt-3 pb-6"
    >
      {onBack && (
        <button
          type="button"
          data-component="BackToListButton"
          data-state="default"
          onClick={onBack}
          className="inline-flex h-11 cursor-pointer items-center gap-2.5 self-start border-0 bg-transparent px-1 text-[14px] text-text-2"
        >
          <PixelIcon name="back" size={12} />
          Lista obiektów{targetNode ? ` (${ZONE_BACK_LABEL[targetNode.zone]})` : ''}
        </button>
      )}

      <Brackets
        tone="rescue"
        component="MissionCard"
        state="active"
        className="flex flex-col gap-5 border border-rescue bg-rescue-tint px-4.5 py-5.5"
      >
        <span className="brk-tag text-[13px] leading-4 font-medium text-rescue">
          Rozkaz dyspozycyjny // HQ
        </span>

        <div className="flex flex-col gap-1">
          <span className="brk-tag text-[12px] leading-4 text-text-3">Cel</span>
          <span className="brk-tag text-[19px] leading-6 font-medium text-text">{targetLabel}</span>
        </div>

        <div className="flex flex-col gap-1">
          <span className="brk-tag text-[12px] leading-4 text-text-3">Zasób</span>
          <span className="brk-tag text-[19px] leading-6 font-medium text-text">{assetLabel}</span>
        </div>

        <div className="grid grid-cols-3 gap-2 border-t border-line-2 pt-4.5">
          <div className="flex flex-col gap-1">
            <span className="brk-tag text-[12px] leading-4 text-text-3">ETA</span>
            <Countdown minutes={placement.etaMinutes} label={`${placement.etaMinutes}m`} size={34} tone="rescue" />
          </div>
          <div className="flex flex-col gap-1">
            <span className="brk-tag text-[12px] leading-4 text-text-3">Limit</span>
            <Countdown minutes={limitMinutes} label={`${limitMinutes}m`} size={34} tone="alert" />
          </div>
          <div className="flex flex-col gap-1">
            <span className="brk-tag text-[12px] leading-4 text-text-3">Marża</span>
            <Countdown minutes={marginMinutes} label={marginText} size={34} tone="text" />
          </div>
        </div>

        <Runway
          minutes={limitMinutes}
          marginFrom={placement.etaMinutes}
          variant="rescue"
          label={`ETA ${placement.etaMinutes} minut przed limitem ${limitMinutes} minut`}
          className="h-2"
        />
      </Brackets>

      <div className="mt-auto flex flex-col">
        <Switch
          variant="commit"
          size="lg"
          icon="check"
          component="ConfirmHookupButton"
          onClick={() => {
            void handleConfirmHookup()
          }}
        >
          Potwierdź podpięcie · 28 B
        </Switch>
      </div>
    </section>
  )
}
