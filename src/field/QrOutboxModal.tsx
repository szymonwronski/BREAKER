import { useEffect, useMemo, useState } from 'react'
import { PACKET_BYTE_LENGTH, type BreakerEvent } from '../../contracts/index.ts'
import { generateOutboxQrDataUrl, pickRadioCodeEvent, radioCodeForEvent } from '../sync/qr.ts'
import { useBreakerSync } from '../sync/useBreakerSync.ts'
import { PixelIcon, facilityDisplayName } from '../ui/index.ts'
import { formatNodeCode, pluralizePackets } from './fieldMeta.ts'

export interface QrOutboxModalProps {
  readonly onClose: () => void
}

/**
 * Air-gap offline outbox view (`design/field/field-2-outbox-qr-radio.html`).
 * Encodes unsynced 28-byte frames into 1 static QR code + 19-char CRC-16 VHF radio codes
 * with `< Pakiet 1 / N >` stepping when multiple packets are queued.
 */
export function QrOutboxModal({ onClose }: QrOutboxModalProps) {
  const { instance, outboxEvents, actions } = useBreakerSync()
  const [packetIndex, setPacketIndex] = useState(0)

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault()
        onClose()
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [onClose])

  const count = outboxEvents.length
  const byteLength = count * PACKET_BYTE_LENGTH

  const qrResult = useMemo(() => generateOutboxQrDataUrl(outboxEvents), [outboxEvents])

  // Put the most urgent radio-encodable event first so index 0 matches `pickRadioCodeEvent`.
  const radioEvents = useMemo<readonly BreakerEvent[]>(() => {
    const encodable = outboxEvents.filter((ev) => radioCodeForEvent(ev).ok)
    const urgent = pickRadioCodeEvent(encodable)
    if (!urgent) return encodable
    return [urgent, ...encodable.filter((ev) => ev.eventId !== urgent.eventId)]
  }, [outboxEvents])

  const safeIndex = radioEvents.length === 0 ? 0 : Math.min(packetIndex, radioEvents.length - 1)

  useEffect(() => {
    if (packetIndex !== safeIndex) setPacketIndex(safeIndex)
  }, [packetIndex, safeIndex])

  const activeRadioEvent = radioEvents[safeIndex] ?? null

  const radioResult = useMemo(
    () => (activeRadioEvent ? radioCodeForEvent(activeRadioEvent) : null),
    [activeRadioEvent],
  )

  const radioGroups = useMemo(() => {
    if (!radioResult || !radioResult.ok) return null
    return radioResult.code.split('-')
  }, [radioResult])

  const activeRadioNode = useMemo(() => {
    if (!activeRadioEvent) return null
    return instance.nodes.find((n) => n.numericId === activeRadioEvent.nodeNumericId) ?? null
  }, [activeRadioEvent, instance.nodes])

  const handleMarkSynced = async () => {
    await actions.markOutboxSynced()
    onClose()
  }

  return (
    <section
      data-component="OutboxModal"
      data-state={count > 0 ? 'queued' : 'empty'}
      className="flex min-h-0 flex-1 flex-col gap-4 px-5 pt-3 pb-6"
    >
      <div className="flex items-center justify-between gap-3">
        <h1 className="brk-tag m-0 text-[14px] leading-5 font-medium text-text">
          Outbox offline // {count} {pluralizePackets(count)}{' '}
          <span className="whitespace-nowrap">({byteLength} B)</span>
        </h1>
        <button
          type="button"
          aria-label="Zamknij"
          data-component="CloseButton"
          data-state="default"
          onClick={onClose}
          className="flex size-12 flex-none cursor-pointer items-center justify-center border border-line-2 bg-transparent text-text-2 hover:border-text hover:text-text"
        >
          <PixelIcon name="close" size={14} />
        </button>
      </div>

      <div className="flex flex-col gap-2">
        <span className="brk-tag text-[12px] leading-4 text-text-3">Opt 1 // skan QR</span>
        <div
          data-component="QrCode"
          data-state={qrResult.ok ? 'ready' : count === 0 ? 'empty' : 'error'}
          className="flex justify-center"
        >
          {qrResult.ok ? (
            <img
              src={qrResult.dataUrl}
              alt={`Kod QR, ${count} ${pluralizePackets(count)}, ${byteLength} bajtów`}
              width={312}
              height={312}
              className="pixelated block size-78"
            />
          ) : (
            <div className="brk-mono flex size-78 items-center justify-center border border-line-2 bg-panel p-6 text-center text-[12px] leading-4.5 text-text-2">
              {qrResult.error}
            </div>
          )}
        </div>
      </div>

      <div className="flex flex-col gap-2">
        <div className="flex items-center justify-between gap-2">
          <span className="brk-tag text-[12px] leading-4 text-text-3">Opt 2 // kod radiowy VHF (CRC-16)</span>
          {radioEvents.length > 1 && (
            <div data-component="RadioPacketPager" className="flex items-center gap-1">
              <button
                type="button"
                aria-label="Poprzedni pakiet"
                data-component="RadioPacketPrev"
                disabled={safeIndex === 0}
                onClick={() => setPacketIndex((i) => Math.max(0, i - 1))}
                className="brk-mono flex h-7 w-7 cursor-pointer items-center justify-center border border-line-2 bg-transparent text-[12px] text-text disabled:cursor-not-allowed disabled:opacity-40"
              >
                &lt;
              </button>
              <span
                data-component="RadioPacketCounter"
                className="brk-mono px-1.5 text-[11px] leading-4 whitespace-nowrap text-text-2"
              >
                Pakiet {safeIndex + 1} / {radioEvents.length}
              </span>
              <button
                type="button"
                aria-label="Następny pakiet"
                data-component="RadioPacketNext"
                disabled={safeIndex >= radioEvents.length - 1}
                onClick={() => setPacketIndex((i) => Math.min(radioEvents.length - 1, i + 1))}
                className="brk-mono flex h-7 w-7 cursor-pointer items-center justify-center border border-line-2 bg-transparent text-[12px] text-text disabled:cursor-not-allowed disabled:opacity-40"
              >
                &gt;
              </button>
            </div>
          )}
        </div>

        {activeRadioEvent && (
          <span data-component="RadioPacketMeta" className="brk-mono text-[11px] leading-3.5 text-text-3">
            {formatNodeCode(activeRadioEvent.nodeNumericId)}
            {activeRadioNode ? ` · ${facilityDisplayName(activeRadioNode)}` : ''}
          </span>
        )}

        <div
          role="group"
          aria-label={radioResult?.ok ? `Kod radiowy ${radioResult.code}` : 'Brak kodu radiowego'}
          data-component="RadioCodeKeycaps"
          data-state={radioGroups ? 'ready' : 'empty'}
          className="grid grid-cols-4 gap-1.5"
        >
          {(radioGroups ?? ['----', '----', '----', '----']).map((part, idx) => (
            <span
              key={idx}
              className="brk-mono flex h-19 items-center justify-center border border-line-2 border-b-[5px] border-b-ring-off bg-panel text-[30px] leading-8.5 font-medium text-text"
            >
              {part}
            </span>
          ))}
        </div>

        {radioResult?.ok && radioResult.warnings.length > 0 && (
          <ul data-component="RadioCodeWarnings" className="m-0 flex list-none flex-col gap-1 p-0">
            {radioResult.warnings.map((warning) => (
              <li key={warning} className="brk-mono text-[11px] leading-4 text-text-2">
                {warning}
              </li>
            ))}
          </ul>
        )}
      </div>

      {count > 0 && (
        <div className="mt-auto flex flex-col">
          <button
            type="button"
            data-component="MarkSyncedButton"
            data-state="default"
            onClick={() => {
              void handleMarkSynced()
            }}
            className="brk-mono h-12 cursor-pointer border border-line-2 bg-transparent text-[13px] text-text-2 hover:border-text hover:text-text"
          >
            [ OZNACZ JAKO ZSYNCHRONIZOWANE ]
          </button>
        </div>
      )}
    </section>
  )
}
