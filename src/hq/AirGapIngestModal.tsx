import { useCallback, useEffect, useRef, useState, type ClipboardEvent, type KeyboardEvent } from 'react'
import { DEMO_EVENT_2B_PUMP_DEAD_CONFLICT, PACKET_BYTE_LENGTH } from '../../contracts/index.ts'
import { encodeOutboxQrPayload, normalizeRadioCode, parseRadioCode, startQrScanner } from '../sync/qr.ts'
import { useBreakerSync } from '../sync/useBreakerSync.ts'
import { useUiStore } from '../store/useUiStore.ts'
import { ModalShell, PixelIcon, Shape, Switch, cx, shapeKindFor } from '../ui/index.ts'
import { REQUEST_LABEL, STATUS_LABEL } from './overlayCopy.ts'

export interface AirGapIngestModalProps {
  /** Defaults to `setActiveDrawer('NONE')`. */
  onClose?: () => void
}

type Ingested = { readonly ok: true; readonly packets: number; readonly crc: 'CRC-32' | 'CRC-16' } | { readonly ok: false; readonly error: string }

const SEGMENTS = 4
const SEGMENT_LENGTH = 4
const CONFLICT_HANDOFF_MS = 800

/** 1 pakiet, 2 pakiety, 5 pakietów. */
function packetNoun(count: number): string {
  if (count === 1) return 'PAKIET'
  const last = count % 10
  return last >= 2 && last <= 4 && (count < 10 || count > 20) ? 'PAKIETY' : 'PAKIETÓW'
}

function ChecksumBar({ state, children }: { state: 'valid' | 'invalid'; children: React.ReactNode }) {
  const valid = state === 'valid'
  return (
    <div
      data-component="ChecksumBar"
      data-state={state}
      role="status"
      className={cx(
        'flex flex-col gap-2 border px-3.5 py-3',
        valid ? 'border-rescue bg-rescue-tint' : 'border-alert bg-alert-tint',
      )}
    >
      {children}
    </div>
  )
}

function RadioCodeInput({ segments, onChange, invalid }: { segments: string[]; onChange: (next: string[]) => void; invalid: boolean }) {
  const refs = useRef<(HTMLInputElement | null)[]>([])

  const setSegment = (index: number, raw: string) => {
    // A whole code typed into one box spreads over the boxes after it.
    const clean = raw.toUpperCase().replace(/[^0-9A-Z]/g, '')
    const whole = normalizeRadioCode(clean)
    if (whole !== null) {
      onChange(whole.split('-'))
      refs.current[SEGMENTS - 1]?.focus()
      return
    }
    const value = clean.slice(0, SEGMENT_LENGTH)
    onChange(segments.map((s, i) => (i === index ? value : s)))
    if (value.length === SEGMENT_LENGTH) refs.current[index + 1]?.focus()
  }

  const onPaste = (event: ClipboardEvent<HTMLInputElement>) => {
    const code = normalizeRadioCode(event.clipboardData.getData('text'))
    if (code === null) return
    event.preventDefault()
    onChange(code.split('-'))
    refs.current[SEGMENTS - 1]?.focus()
  }

  const onKeyDown = (index: number, event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key === 'Backspace' && segments[index] === '') refs.current[index - 1]?.focus()
  }

  return (
    <div role="group" aria-label="Kod radiowy, 4 segmenty" data-component="RadioCodeInput" className="flex items-center gap-2">
      {segments.map((value, index) => (
        <div key={index} className="contents">
          {index > 0 && (
            <span aria-hidden="true" className="brk-mono text-2xl text-text-3">
              -
            </span>
          )}
          <label className="flex flex-col gap-1">
            <span className="sr-only">Segment {index + 1}</span>
            <input
              ref={(el) => {
                refs.current[index] = el
              }}
              data-component="RadioCodeSegment"
              data-state={invalid ? 'invalid' : value.length === SEGMENT_LENGTH ? 'valid' : 'empty'}
              maxLength={index === 0 ? SEGMENT_LENGTH * SEGMENTS : SEGMENT_LENGTH}
              value={value}
              spellCheck={false}
              autoComplete="off"
              placeholder={['BRK1', 'N000', 'G000', '0000'][index]}
              onChange={(event) => setSegment(index, event.target.value)}
              onPaste={onPaste}
              onKeyDown={(event) => onKeyDown(index, event)}
              className={cx(
                'brk-mono box-border h-19 w-22 rounded-none border border-b-[5px] border-line-2 bg-card text-center text-[30px] font-medium text-text uppercase placeholder:text-text-3/40',
                invalid ? 'border-b-alert' : 'border-b-ring-off',
              )}
            />
          </label>
        </div>
      ))}
    </div>
  )
}

/** HQ · 4: ODBIERZ QR / RADIO. Mounted by HQPage while `activeDrawer === 'AIRGAP_IN'`. */
export function AirGapIngestModal({ onClose }: AirGapIngestModalProps) {
  const { instance, conflicts, actions } = useBreakerSync()
  const setActiveDrawer = useUiStore((s) => s.setActiveDrawer)
  const close = useCallback(() => (onClose ? onClose() : setActiveDrawer('NONE')), [onClose, setActiveDrawer])

  const [segments, setSegments] = useState<string[]>(['BRK1', '', '', ''])
  const [result, setResult] = useState<Ingested | null>(null)
  const [camera, setCamera] = useState<{ phase: 'starting' | 'live' } | { phase: 'error'; message: string }>({ phase: 'starting' })
  const videoRef = useRef<HTMLVideoElement>(null)
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const ingestQr = useRef(actions.ingestQrPayload)
  ingestQr.current = actions.ingestQrPayload

  const handleQr = useCallback(async (payload: string) => {
    const res = await ingestQr.current(payload)
    setResult(res.ok ? { ok: true, packets: res.events.length, crc: 'CRC-32' } : { ok: false, error: res.error })
  }, [])

  useEffect(() => {
    const video = videoRef.current
    const canvas = canvasRef.current
    if (!video || !canvas) return
    let cancelled = false
    const scanner = startQrScanner({
      video,
      canvas,
      onPayload: (payload) => void handleQr(payload),
      onError: (message) => !cancelled && setCamera({ phase: 'error', message }),
    })
    void scanner.ready.then(() => {
      if (!cancelled) setCamera((c) => (c.phase === 'starting' ? { phase: 'live' } : c))
    })
    return () => {
      cancelled = true
      scanner.stop()
    }
  }, [handleQr])

  // A successful ingest that leaves a dispute behind goes straight to the conflict drawer.
  const landed = result?.ok === true
  // After a beat, so the operator reads the ODEBRANO badge first.
  useEffect(() => {
    if (!landed || conflicts.length === 0) return
    const timer = setTimeout(() => setActiveDrawer('CONFLICT'), CONFLICT_HANDOFF_MS)
    return () => clearTimeout(timer)
  }, [landed, conflicts.length, setActiveDrawer])

  const code = segments.join('-')
  const complete = segments.every((s) => s.length === SEGMENT_LENGTH)
  const parsed = complete ? parseRadioCode(code, { nodes: instance.nodes }) : null
  const node = parsed?.ok ? instance.nodes.find((n) => n.numericId === parsed.event.nodeNumericId) : undefined
  const kind = node ? shapeKindFor(node.silhouette) : null

  const appendRadio = async () => {
    if (!parsed?.ok) return
    const res = await actions.ingestRadioCode(parsed.code)
    setResult(res.ok ? { ok: true, packets: 1, crc: 'CRC-16' } : { ok: false, error: res.error })
  }

  const loadTestFrame = async () => {
    const frame = encodeOutboxQrPayload([DEMO_EVENT_2B_PUMP_DEAD_CONFLICT])
    if (!frame.ok) return setResult({ ok: false, error: frame.error })
    await handleQr(frame.payload)
  }

  const state = result?.ok ? 'success' : result ? 'error' : parsed?.ok ? 'radio-verified' : 'scanning'

  return (
    <ModalShell
      title="Odbiór offline // QR · radio"
      meta="[ BEZ SIECI · 0 CHMURY ]"
      onClose={close}
      width={1080}
      component="AirGapIngestModal"
      state={state}
      bodyClassName="grid grid-cols-1 md:grid-cols-2"
    >
      <div data-component="QrChannelPanel" className="flex flex-col items-start gap-4 px-7 pt-6 pb-7">
        <h3 className="brk-tag m-0 text-xs leading-4 font-medium">Kanał 1 // skaner optyczny QR (jsQR)</h3>
        <div
          data-component="QrViewfinder"
          data-state={camera.phase === 'live' ? 'scanning' : camera.phase}
          className="relative size-65 flex-none bg-oled outline outline-1 outline-line-2"
        >
          <video ref={videoRef} muted playsInline className="absolute inset-0 size-full object-cover" aria-label="Podgląd kamery z celownikiem" />
          <canvas ref={canvasRef} hidden />
          <svg aria-hidden="true" width="260" height="260" viewBox="0 0 260 260" className="absolute inset-0 block" style={{ shapeRendering: 'crispEdges' }}>
            <path
              d="M24 54V24H54M236 54V24H206M24 206V236H54M236 206V236H206"
              fill="none"
              stroke="#ecebe4"
              strokeWidth="3"
              strokeLinecap="square"
            />
            <rect fill="#ecebe4" height="2" width="212" x="24" y="118" />
            <rect fill="#ecebe4" height="1" opacity="0.35" width="212" x="24" y="121" />
            <rect fill="#ecebe4" height="1" opacity="0.2" width="212" x="24" y="114" />
          </svg>
          <span className="brk-mono absolute top-2 left-2.5 text-[10px] leading-3 text-text-3">CAM 0 · 720p</span>
        </div>
        <span data-component="StatusReadout" role="status" className="brk-mono flex items-center gap-2 text-xs leading-4 text-text-2">
          <span aria-hidden="true" className={cx('block size-1.5 flex-none', camera.phase === 'error' ? 'bg-alert' : 'bg-text')} />
          {camera.phase === 'error'
            ? camera.message
            : camera.phase === 'starting'
              ? 'URUCHAMIANIE KAMERY…'
              : `KAMERA AKTYWNA · OCZEKIWANIE NA PAKIET BRK1 (${PACKET_BYTE_LENGTH}–${PACKET_BYTE_LENGTH * 10} B)…`}
        </span>
        {result && (
          <span
            data-component="IngestResultBadge"
            data-state={result.ok ? 'success' : 'error'}
            role="status"
            className={cx(
              'brk-mono inline-flex items-center gap-2 border px-2.5 py-1 text-xs leading-4',
              result.ok ? 'border-rescue text-rescue' : 'border-alert text-alert',
            )}
          >
            <PixelIcon name={result.ok ? 'check' : 'close'} size={12} />
            {result.ok
              ? `ODEBRANO ${result.packets} ${packetNoun(result.packets)} · ${result.packets * PACKET_BYTE_LENGTH} B · ${result.crc} OK`
              : result.error}
          </span>
        )}
        <button
          type="button"
          data-component="LoadTestFrameButton"
          data-state="default"
          onClick={loadTestFrame}
          className="brk-mono h-8 cursor-pointer border-0 bg-transparent p-0 text-xs text-text-3"
        >
          [ WCZYTAJ RAMKĘ TESTOWĄ (#102 PIWNICA) ]
        </button>
      </div>

      <div data-component="RadioChannelPanel" className="flex flex-col gap-4.5 border-l border-line px-7 pt-6 pb-7">
        <h3 className="brk-tag m-0 text-xs leading-4 font-medium">Kanał 2 // kod radiowy VHF / TETRA (CRC-16)</h3>
        <RadioCodeInput segments={segments} onChange={(next) => (setSegments(next), setResult(null))} invalid={parsed?.ok === false} />
        {parsed?.ok && (
          <ChecksumBar state="valid">
            <span className="brk-tag flex items-center gap-2 text-xs leading-4 font-medium text-rescue">
              <PixelIcon name="check" size={12} />
              Suma kontrolna CRC-16: poprawna
            </span>
            <span className="brk-mono flex items-center gap-2.5 text-xs leading-4 uppercase">
              {kind !== null && <Shape kind={kind} state="down" size={22} />}
              Węzeł #{String(parsed.event.nodeNumericId).padStart(3, '0')} ({node?.name ?? '?'}) · {STATUS_LABEL[parsed.event.status]}{' '}
              {parsed.event.bufferMinutes}m
              {REQUEST_LABEL[parsed.event.requestedResource] !== null && ` · REQ: ${REQUEST_LABEL[parsed.event.requestedResource]}`}
            </span>
          </ChecksumBar>
        )}
        {parsed?.ok === false && (
          <ChecksumBar state="invalid">
            <span className="brk-tag flex items-center gap-2 text-xs leading-4 font-medium text-alert">
              <PixelIcon name="close" size={12} />
              {parsed.error}
            </span>
          </ChecksumBar>
        )}
        <div className="mt-auto">
          <Switch variant="commit" icon="check" meta={`[ ${PACKET_BYTE_LENGTH} B ]`} component="AppendToCrdtLogButton" disabled={!parsed?.ok} onClick={appendRadio}>
            Dołącz do dziennika CRDT
          </Switch>
        </div>
      </div>
    </ModalShell>
  )
}
