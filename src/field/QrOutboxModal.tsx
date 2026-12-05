import { useEffect, useMemo } from 'react'
import { PACKET_BYTE_LENGTH } from '../../contracts/index.ts'
import { generateOutboxQrDataUrl, pickRadioCodeEvent, radioCodeForEvent } from '../sync/qr.ts'
import { useBreakerSync } from '../sync/useBreakerSync.ts'
import { PixelIcon, Switch } from '../ui/index.ts'
import { pluralizePackets } from './fieldMeta.ts'

export interface QrOutboxModalProps {
  readonly onClose: () => void
}

/**
 * Air-gap offline outbox view (`design/field/field-2-outbox-qr-radio.html`).
 * Encodes unsynced 28-byte frames into 1 static QR code + 19-char CRC-16 VHF radio code.
 */
export function QrOutboxModal({ onClose }: QrOutboxModalProps) {
  const { outboxEvents, actions } = useBreakerSync()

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

  const radioResult = useMemo(() => {
    const urgent = pickRadioCodeEvent(outboxEvents)
    return urgent ? radioCodeForEvent(urgent) : null
  }, [outboxEvents])

  const radioGroups = useMemo(() => {
    if (!radioResult || !radioResult.ok) return null
    return radioResult.code.split('-')
  }, [radioResult])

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
          className="flex size-12 flex-none cursor-pointer items-center justify-center border border-line-2 bg-transparent text-text-2"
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
        <span className="brk-tag text-[12px] leading-4 text-text-3">Opt 2 // kod radiowy VHF (CRC-16)</span>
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
      </div>

      <div className="mt-auto flex flex-col gap-1.5">
        <Switch
          variant="neutral"
          size="lg"
          component="CloseButton"
          onClick={onClose}
          className="border-2"
        >
          Zamknij
        </Switch>
        <button
          type="button"
          data-component="MarkSyncedButton"
          data-state={count === 0 ? 'disabled' : 'default'}
          disabled={count === 0}
          onClick={() => {
            void handleMarkSynced()
          }}
          className="brk-mono h-12 cursor-pointer border-0 bg-transparent text-[13px] text-text-2 disabled:cursor-not-allowed disabled:opacity-40"
        >
          [ OZNACZ JAKO ZSYNCHRONIZOWANE ]
        </button>
      </div>
    </section>
  )
}
