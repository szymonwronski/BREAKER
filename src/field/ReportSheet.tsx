import { useState } from 'react'
import {
  PACKET_BYTE_LENGTH,
  type InfrastructureNode,
  type OperationalStatus,
  type RequestedResource,
} from '../../contracts/index.ts'
import { useUiStore } from '../store/useUiStore.ts'
import { useBreakerSync } from '../sync/useBreakerSync.ts'
import { PixelIcon, Shape, Switch, cx, shapeKindFor } from '../ui/index.ts'
import {
  BUFFER_PRESETS_MINUTES,
  RESOURCE_OPTIONS,
  ZONE_BACK_LABEL,
  describeFacilityStatus,
  formatNodeCode,
} from './fieldMeta.ts'

export interface ReportSheetProps {
  readonly node: InfrastructureNode
  readonly onBack: () => void
  readonly onOpenOutbox: () => void
}

/**
 * 2-tap gloved-hand facility report sheet (`design/field/field-1-report-sheet.html`).
 * Every touch target is >= 44px (status options 64px, resource tiles 72px, primary switch 64px).
 */
export function ReportSheet({ node, onBack, onOpenOutbox }: ReportSheetProps) {
  const { reconciledStates, simulationResult, outboxEvents, actions } = useBreakerSync()
  const activeCrewId = useUiStore((s) => s.activeCrewId)
  const [lastSavedBytes, setLastSavedBytes] = useState<number | null>(null)

  const reconciled = reconciledStates[node.id]
  const forecast = simulationResult.nodeForecasts[node.id]
  const inOutbox = outboxEvents.some((ev) => ev.nodeNumericId === node.numericId)

  const effectiveStatus: OperationalStatus = reconciled?.effectiveStatus ?? node.defaultStatus
  const overriddenBuffer = reconciled?.overriddenBufferMinutes ?? null
  // A facility can need several things at once (generator AND water AND a crew): one frame carries them all.
  const activeResources: readonly RequestedResource[] = RESOURCE_OPTIONS.map((opt) => opt.resource).filter((r) =>
    reconciled?.activeRequests.some((req) => req.resource === r),
  )

  const display = describeFacilityStatus({ node, reconciled, forecast, inOutbox })
  const shapeKind = shapeKindFor(node.silhouette)
  const optionShapeKind = shapeKind ?? 'hex'

  const isDown = effectiveStatus === 'DOWN'
  const isBackup = effectiveStatus === 'BACKUP' || effectiveStatus === 'CRITICAL'
  const isUp = effectiveStatus === 'UP'

  const report = async (status: OperationalStatus, bufferMinutes: number, requestedResources: readonly RequestedResource[]) => {
    await actions.reportNodeStatus({
      nodeId: node.id,
      status,
      bufferMinutes,
      requestedResources,
      actorId: activeCrewId,
      coalesceOutboxDraft: true,
    })
    setLastSavedBytes(PACKET_BYTE_LENGTH)
  }

  // "Sprawny" closes every request; any other status keeps what the facility still needs.
  const handleStatus = (status: OperationalStatus, bufferMinutes: number) =>
    report(status, bufferMinutes, status === 'UP' ? [] : activeResources)

  // A request never invents a status: a healthy facility asking for fuel stays UP (CRITICAL / 0m would
  // tell HQ it failed at T+0). The tiles toggle independently.
  const handleResourceToggle = (resource: Exclude<RequestedResource, 'NONE'>) => {
    const next = activeResources.includes(resource)
      ? activeResources.filter((r) => r !== resource)
      : [...activeResources, resource]
    return report(effectiveStatus, isDown || isUp ? 0 : (overriddenBuffer ?? 0), next)
  }

  const showSaved = lastSavedBytes !== null || inOutbox

  return (
    <section
      data-component="ReportSheet"
      data-state={display.shapeState}
      className="flex min-h-0 flex-1 flex-col gap-4 px-5 pt-3 pb-6"
    >
      <button
        type="button"
        data-component="BackToListButton"
        data-state="default"
        onClick={onBack}
        className="inline-flex h-11 cursor-pointer items-center gap-2.5 self-start border-0 bg-transparent px-1 text-[14px] text-text-2"
      >
        <PixelIcon name="back" size={12} />
        Lista obiektów ({ZONE_BACK_LABEL[node.zone]})
      </button>

      <div className="flex items-center gap-3.5">
        {shapeKind ? (
          <Shape
            kind={shapeKind}
            state={display.shapeState}
            size={33}
            tone={display.shapeState === 'nominal' ? 'text-2' : undefined}
          />
        ) : (
          <PixelIcon name="gen" size={33} className="text-text-2" />
        )}
        <div className="flex min-w-0 flex-col gap-0.5">
          <h1 className="m-0 text-[20px] leading-6.5 font-medium text-text">{node.name}</h1>
          <span className="brk-tag text-[12px] text-text-3">Węzeł {formatNodeCode(node.numericId)}</span>
        </div>
      </div>

      {reconciled?.dispute && (
        <div
          role="status"
          data-component="ReportConflictStrip"
          data-state="conflict"
          className="flex items-center gap-2.5 border border-text bg-card px-3 py-2"
        >
          <span aria-hidden="true" className="brk-stripes block size-3.5 flex-none" />
          <span className="brk-tag text-[11px] leading-4 text-text">
            Konflikt CRDT · {reconciled.dispute.pessimisticBufferMinutes} |{' '}
            {reconciled.dispute.optimisticBufferMinutes}m ({reconciled.dispute.competingEvents.length} rap.)
          </span>
        </div>
      )}

      <div className="flex flex-col gap-2">
        <span className="brk-tag text-[12px] leading-4 text-text-3">Stan obiektu</span>

        <button
          type="button"
          aria-pressed={isDown}
          data-component="StatusOption"
          data-state={isDown ? 'selected' : 'default'}
          onClick={() => {
            void handleStatus('DOWN', 0)
          }}
          className={cx(
            'flex h-16 cursor-pointer items-center justify-between px-4',
            isDown
              ? 'border-2 border-alert bg-alert text-canvas'
              : 'border border-line-2 bg-transparent text-text',
          )}
        >
          <span className="brk-tag flex items-center gap-3 text-[16px] font-medium">
            <Shape
              kind={optionShapeKind}
              state="down"
              size={22}
              className={cx('size-4.5', isDown && 'text-canvas!')}
            />
            Awaria
          </span>
          <span className={cx('brk-mono text-[15px]', isDown ? 'text-canvas' : 'text-text-3')}>0m</span>
        </button>

        <div
          role="group"
          aria-label="Na zapasie, wybierz bufor"
          data-component="BufferPresetGroup"
          data-state={isBackup ? 'selected' : 'default'}
          className={cx(
            'flex h-16 items-center justify-between gap-2 pr-2.5 pl-2',
            isBackup ? 'border-2 border-alert bg-alert-tint' : 'border border-line-2 bg-transparent',
          )}
        >
          <button
            type="button"
            aria-pressed={isBackup}
            data-component="BackupStatusButton"
            data-state={isBackup ? 'selected' : 'default'}
            onClick={() => {
              void handleStatus('BACKUP', isBackup && overriddenBuffer !== null && overriddenBuffer > 0 ? overriddenBuffer : 30)
            }}
            className="brk-tag flex h-12 min-w-0 flex-1 cursor-pointer items-center gap-3 border-0 bg-transparent px-2 text-left text-[15px] font-medium whitespace-nowrap text-text"
          >
            <Shape kind={optionShapeKind} state="buffer" size={22} className="size-4.5" />
            Na zapasie
          </button>
          <span className="flex gap-1">
            {BUFFER_PRESETS_MINUTES.map((mins) => {
              const selected = isBackup && overriddenBuffer === mins
              return (
                <button
                  key={mins}
                  type="button"
                  aria-pressed={selected}
                  data-component="BufferPresetChip"
                  data-state={selected ? 'selected' : 'default'}
                  onClick={() => {
                    void handleStatus('BACKUP', mins)
                  }}
                  className={cx(
                    'brk-mono h-11 w-10.5 flex-none cursor-pointer text-[13px]',
                    selected
                      ? 'border border-alert bg-alert font-medium text-canvas'
                      : 'border border-line-2 bg-transparent text-text',
                  )}
                >
                  {mins}m
                </button>
              )
            })}
          </span>
        </div>

        <button
          type="button"
          aria-pressed={isUp}
          data-component="StatusOption"
          data-state={isUp ? 'selected' : 'default'}
          onClick={() => {
            void handleStatus('UP', 0)
          }}
          className={cx(
            'flex h-16 cursor-pointer items-center justify-between px-4',
            isUp
              ? 'border-2 border-text bg-transparent text-text'
              : 'border border-line-2 bg-transparent text-text',
          )}
        >
          <span className="brk-tag flex items-center gap-3 text-[16px] font-medium">
            <Shape kind={optionShapeKind} state="nominal" size={22} tone="text-2" className="size-4.5" />
            Sprawny
          </span>
          <span className="brk-mono text-[15px] text-text-3" />
        </button>
      </div>

      <div className="flex flex-col gap-2">
        <span className="flex items-baseline justify-between gap-2">
          <span id={`needs-${node.id}`} className="brk-tag text-[12px] leading-4 text-text-3">
            Zapotrzebowanie
          </span>
          {activeResources.length > 0 && (
            <span data-component="NeedsCount" className="brk-mono text-[11px] leading-4 text-text-2">
              {activeResources.length} / {RESOURCE_OPTIONS.length}
            </span>
          )}
        </span>
        <div role="group" aria-labelledby={`needs-${node.id}`} className="grid grid-cols-2 gap-2">
          {RESOURCE_OPTIONS.map((opt) => {
            const selected = activeResources.includes(opt.resource)
            return (
              <button
                key={opt.resource}
                type="button"
                aria-pressed={selected}
                data-component="ResourceTile"
                data-state={selected ? 'selected' : 'default'}
                onClick={() => {
                  void handleResourceToggle(opt.resource)
                }}
                className={cx(
                  'relative flex h-18 cursor-pointer items-center gap-3 px-4 text-left',
                  selected
                    ? 'border-2 border-text bg-text text-canvas'
                    : 'border border-line-2 bg-transparent text-text',
                )}
              >
                <PixelIcon
                  name={opt.icon}
                  size={20}
                  className={selected ? '[color:var(--brk-canvas)]' : 'text-text-2'}
                />
                <span className="brk-tag text-[15px] font-medium">{opt.label}</span>
                {selected && (
                  <span
                    aria-hidden="true"
                    className="absolute top-0 right-0 flex size-6 items-center justify-center bg-canvas text-text"
                  >
                    <PixelIcon name="check" size={12} />
                  </span>
                )}
              </button>
            )
          })}
        </div>
      </div>

      <div className="mt-auto flex flex-col gap-3.5">
        <span
          role="status"
          data-component="StatusReadout"
          data-state={showSaved ? 'saved' : 'idle'}
          className="brk-tag flex min-h-4 items-center justify-center gap-2 text-[12px] text-text-2"
        >
          {showSaved && (
            <>
              <span className="text-rescue">
                <PixelIcon name="check" size={12} />
              </span>
              Zapisano lokalnie (IndexedDB) · {lastSavedBytes ?? PACKET_BYTE_LENGTH} B
            </>
          )}
        </span>

        <Switch
          variant="neutral"
          size="lg"
          icon="qr"
          component="OpenOutboxButton"
          onClick={onOpenOutbox}
          className="border-2"
        >
          Kod QR / radio outbox
        </Switch>
      </div>
    </section>
  )
}
