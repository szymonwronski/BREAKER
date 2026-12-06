/**
 * BREAKER — Air-gap transports: static outbox QR + 19-char VHF radio code (T09).
 *
 * Pure helpers (no React). Every transport ends in the same 28-byte frames from
 * `contracts/wireCodec.ts`, so QR / radio ingest is bit-identical to WebSocket sync (AC-10).
 * User-facing messages are Polish; the UI shows `error` / `warning` strings verbatim.
 */

import QRCode from 'qrcode'
import jsQR from 'jsqr'
import {
  PACKET_BYTE_LENGTH,
  STATUS_SEVERITY,
  computeCrc16Ccitt,
  decodeEventFromBytes,
  decodeRequestSet,
  decodeVoiceRadioCode,
  encodeBatchToBytes,
  encodeVoiceRadioCode,
  type BreakerEvent,
  type InfrastructureNode,
} from '../../contracts/index.ts'

export const QR_PAYLOAD_PREFIX = 'BRK1:'
/** 10 × 28 B = 280 B -> QR v15-M, still reliable for a laptop webcam on stage. */
export const MAX_EVENTS_PER_QR = 10
export const QR_ERROR_CORRECTION_LEVEL = 'M'
/** Quiet zone required by the QR spec, in modules. */
export const QR_MARGIN_MODULES = 4
export const SCAN_INTERVAL_MS = 150

/** Radio code fields are 3 hex digits. */
const RADIO_MAX_VALUE = 0xfff
const RADIO_MODE_LETTERS = 'UBCDGFWR'

export type Failure = { readonly ok: false; readonly error: string }

/* ============================================================================
 * 1. Outbox QR payload
 * ========================================================================== */

export type QrPayloadResult = { readonly ok: true; readonly payload: string; readonly byteLength: number } | Failure

/** `BRK1:` + Base64 of N × 28-byte frames (1..MAX_EVENTS_PER_QR events, never truncated). */
export function encodeOutboxQrPayload(events: readonly BreakerEvent[]): QrPayloadResult {
  if (events.length === 0) return fail('Kolejka jest pusta — brak zdarzeń do przekazania kodem QR.')
  if (events.length > MAX_EVENTS_PER_QR) {
    return fail(
      `Kolejka ma ${events.length} zdarzeń — QR mieści ${MAX_EVENTS_PER_QR}. Zsynchronizuj przez sieć lub zgłoś najpilniejsze kodem radiowym.`,
    )
  }
  const bytes = encodeBatchToBytes(events)
  return { ok: true, payload: QR_PAYLOAD_PREFIX + bytesToBase64(bytes), byteLength: bytes.byteLength }
}

export interface QrMatrix {
  /** Modules per side, without the quiet zone. */
  readonly size: number
  readonly version: number
  readonly isDark: (row: number, col: number) => boolean
}

export type QrMatrixResult =
  | { readonly ok: true; readonly payload: string; readonly byteLength: number; readonly matrix: QrMatrix }
  | Failure

export function createOutboxQrMatrix(events: readonly BreakerEvent[]): QrMatrixResult {
  const encoded = encodeOutboxQrPayload(events)
  if (!encoded.ok) return encoded
  const qr = QRCode.create(encoded.payload, { errorCorrectionLevel: QR_ERROR_CORRECTION_LEVEL })
  const { size } = qr.modules
  return {
    ...encoded,
    matrix: { size, version: qr.version, isDark: (row, col) => Boolean(qr.modules.get(row, col)) },
  }
}

export type QrDataUrlResult =
  | {
      readonly ok: true
      readonly dataUrl: string
      readonly payload: string
      readonly byteLength: number
      readonly eventCount: number
      readonly version: number
    }
  | Failure

/** High-contrast black-on-white SVG with a 4-module quiet zone, as a `data:` URL (crisp at any size). */
export function generateOutboxQrDataUrl(events: readonly BreakerEvent[]): QrDataUrlResult {
  const result = createOutboxQrMatrix(events)
  if (!result.ok) return result
  const svg = renderQrSvg(result.matrix)
  return {
    ok: true,
    dataUrl: `data:image/svg+xml;base64,${btoa(svg)}`,
    payload: result.payload,
    byteLength: result.byteLength,
    eventCount: events.length,
    version: result.matrix.version,
  }
}

function renderQrSvg(matrix: QrMatrix): string {
  const total = matrix.size + 2 * QR_MARGIN_MODULES
  let path = ''
  for (let row = 0; row < matrix.size; row++) {
    for (let col = 0; col < matrix.size; col++) {
      if (matrix.isDark(row, col)) path += `M${col + QR_MARGIN_MODULES} ${row + QR_MARGIN_MODULES}h1v1h-1z`
    }
  }
  return (
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${total} ${total}" shape-rendering="crispEdges">` +
    `<rect width="${total}" height="${total}" fill="#FFFFFF"/><path fill="#000000" d="${path}"/></svg>`
  )
}

export type QrParseResult =
  | { readonly ok: true; readonly events: readonly BreakerEvent[]; readonly byteLength: number }
  | Failure

/** Validates a scanned `BRK1:` payload; every frame must pass its CRC-32. */
export function parseQrPayload(text: string): QrParseResult {
  const trimmed = text.trim()
  if (!trimmed.startsWith(QR_PAYLOAD_PREFIX)) {
    return fail('To nie jest kod BREAKER — oczekiwano prefiksu BRK1:.')
  }
  const bytes = base64ToBytes(trimmed.slice(QR_PAYLOAD_PREFIX.length))
  if (!bytes) return fail('Uszkodzona treść kodu QR (nieprawidłowe Base64) — zeskanuj ponownie.')
  if (bytes.byteLength === 0 || bytes.byteLength % PACKET_BYTE_LENGTH !== 0) {
    return fail(
      `Nieprawidłowa długość danych: ${bytes.byteLength} B (oczekiwano wielokrotności ${PACKET_BYTE_LENGTH} B) — zeskanuj ponownie.`,
    )
  }
  const count = bytes.byteLength / PACKET_BYTE_LENGTH
  if (count > MAX_EVENTS_PER_QR) {
    return fail(`Kod QR zawiera ${count} zdarzeń — maksymalnie ${MAX_EVENTS_PER_QR}.`)
  }

  const events: BreakerEvent[] = []
  for (let i = 0; i < count; i++) {
    try {
      events.push(decodeEventFromBytes(bytes.subarray(i * PACKET_BYTE_LENGTH, (i + 1) * PACKET_BYTE_LENGTH)))
    } catch (err) {
      const message = (err as Error).message
      if (message.includes('CRC-32')) {
        return fail(`Ramka ${i + 1}/${count} uszkodzona (błąd sumy CRC-32) — zeskanuj kod ponownie.`)
      }
      if (message.includes('protocol version')) {
        return fail(`Ramka ${i + 1}/${count}: nieobsługiwana wersja protokołu.`)
      }
      return fail(`Ramka ${i + 1}/${count} nieczytelna — zeskanuj kod ponownie.`)
    }
  }
  return { ok: true, events, byteLength: bytes.byteLength }
}

/* ============================================================================
 * 2. Webcam scanner (StrictMode-safe)
 * ========================================================================== */

/** Structural subsets of `HTMLVideoElement` / `HTMLCanvasElement`, so tests can pass fakes. */
export interface QrVideoLike {
  readonly videoWidth: number
  readonly videoHeight: number
  readonly readyState: number
  srcObject: unknown
  play?: () => Promise<void> | void
}

export interface QrCanvasLike {
  width: number
  height: number
  getContext(
    type: '2d',
    options?: { willReadFrequently?: boolean },
  ): {
    drawImage(image: never, dx: number, dy: number, dw: number, dh: number): void
    getImageData(sx: number, sy: number, sw: number, sh: number): { readonly data: Uint8ClampedArray }
  } | null
}

interface TrackLike {
  stop(): void
}

export interface MediaStreamLike {
  getTracks(): readonly TrackLike[]
}

export interface MediaDevicesLike {
  getUserMedia(constraints: { video: unknown; audio: boolean }): Promise<MediaStreamLike>
}

/** `HTMLMediaElement.HAVE_CURRENT_DATA`: a frame is available to draw. */
const HAVE_CURRENT_DATA = 2

/** Draws the current video frame and decodes a QR code from it (`null` if none / not ready). */
export function scanQrFromVideoFrame(video: QrVideoLike, canvas: QrCanvasLike): string | null {
  const { videoWidth: width, videoHeight: height } = video
  if (video.readyState < HAVE_CURRENT_DATA || width === 0 || height === 0) return null
  const ctx = canvas.getContext('2d', { willReadFrequently: true })
  if (!ctx) return null
  canvas.width = width
  canvas.height = height
  ctx.drawImage(video as never, 0, 0, width, height)
  const { data } = ctx.getImageData(0, 0, width, height)
  return jsQR(data, width, height, { inversionAttempts: 'dontInvert' })?.data ?? null
}

export interface QrScannerOptions {
  readonly video: QrVideoLike
  readonly canvas: QrCanvasLike
  /** Called once per distinct `BRK1:` payload (feed it to `parseQrPayload`). */
  readonly onPayload: (payload: string) => void
  readonly onError?: (message: string) => void
  /** Defaults to `navigator.mediaDevices` (undefined outside a secure context). */
  readonly mediaDevices?: MediaDevicesLike
  readonly intervalMs?: number
  readonly timers?: {
    readonly setInterval: (fn: () => void, ms: number) => unknown
    readonly clearInterval: (id: unknown) => void
  }
}

export interface QrScannerHandle {
  /** Idempotent. Safe before the camera has started (React StrictMode mount → unmount → mount). */
  readonly stop: () => void
  /** Resolves once the camera is live, or after a failure / early stop. */
  readonly ready: Promise<void>
}

export function startQrScanner(options: QrScannerOptions): QrScannerHandle {
  const { video, canvas, onPayload, onError } = options
  const timers = options.timers ?? {
    setInterval: (fn: () => void, ms: number) => globalThis.setInterval(fn, ms),
    clearInterval: (id: unknown) => globalThis.clearInterval(id as ReturnType<typeof setInterval>),
  }
  const mediaDevices =
    options.mediaDevices ??
    (typeof navigator !== 'undefined' ? (navigator.mediaDevices as MediaDevicesLike | undefined) : undefined)

  let stopped = false
  let stream: MediaStreamLike | null = null
  let timer: unknown = null
  let lastPayload: string | null = null

  const stopTracks = (s: MediaStreamLike) => s.getTracks().forEach((t) => t.stop())

  const stop = () => {
    if (stopped) return
    stopped = true
    if (timer !== null) timers.clearInterval(timer)
    timer = null
    if (stream) stopTracks(stream)
    stream = null
    video.srcObject = null
  }

  const tick = () => {
    if (stopped) return
    const payload = scanQrFromVideoFrame(video, canvas)
    if (payload && payload.startsWith(QR_PAYLOAD_PREFIX) && payload !== lastPayload) {
      lastPayload = payload
      onPayload(payload)
    }
  }

  const ready = (async () => {
    if (!mediaDevices) {
      onError?.('Kamera niedostępna (wymagane połączenie HTTPS) — wpisz kod radiowy.')
      return
    }
    try {
      const s = await mediaDevices.getUserMedia({ video: { facingMode: 'environment' }, audio: false })
      if (stopped) {
        // Unmounted while the permission prompt was open: release the camera immediately.
        stopTracks(s)
        return
      }
      stream = s
      video.srcObject = s
      await Promise.resolve(video.play?.()).catch(() => undefined)
      if (stopped) return
      timer = timers.setInterval(tick, options.intervalMs ?? SCAN_INTERVAL_MS)
    } catch (err) {
      if (!stopped) onError?.(cameraErrorMessage(err))
    }
  })()

  return { stop, ready }
}

function cameraErrorMessage(err: unknown): string {
  const name = (err as { name?: string } | null)?.name
  if (name === 'NotAllowedError' || name === 'SecurityError') {
    return 'Brak zgody na użycie kamery — zezwól w ustawieniach przeglądarki lub wpisz kod radiowy.'
  }
  if (name === 'NotFoundError' || name === 'OverconstrainedError') {
    return 'Nie znaleziono kamery — wpisz kod radiowy.'
  }
  if (name === 'NotReadableError') return 'Kamera jest zajęta przez inną aplikację — zamknij ją lub wpisz kod radiowy.'
  return 'Nie udało się uruchomić kamery — wpisz kod radiowy.'
}

/* ============================================================================
 * 3. VHF / TETRA radio code (19 chars, CRC-16)
 * ========================================================================== */

export type RadioCodeResult =
  | { readonly ok: true; readonly code: string; readonly warnings: readonly string[] }
  | Failure

/** 19-char code for a status report / resource request, or the Polish reason it cannot be sent by radio. */
export function radioCodeForEvent(event: BreakerEvent): RadioCodeResult {
  if (event.eventType !== 'STATUS_REPORT' && event.eventType !== 'RESOURCE_REQUEST') {
    return fail('Kodem radiowym można przekazać tylko zgłoszenie statusu lub zapotrzebowania.')
  }
  if (event.nodeNumericId > RADIO_MAX_VALUE) {
    return fail(`Węzeł #${event.nodeNumericId} ma numer powyżej ${RADIO_MAX_VALUE} — użyj kodu QR.`)
  }
  const warnings: string[] = []
  if (event.bufferMinutes > RADIO_MAX_VALUE) {
    warnings.push(`Bufor ${event.bufferMinutes} min obcięty do ${RADIO_MAX_VALUE} min w kodzie radiowym.`)
  }
  const needs = decodeRequestSet(event)
  if (needs.length > 1) {
    warnings.push(`Kod radiowy przekaże tylko 1 z ${needs.length} potrzeb (najpilniejszą) — pełna lista w kodzie QR.`)
  }
  const code = encodeVoiceRadioCode(event)
  const heardAtHq = decodeVoiceRadioCode(code).status
  if (heardAtHq !== event.status) {
    warnings.push(`Kod radiowy przekaże status ${heardAtHq} zamiast ${event.status} (kod zapotrzebowania niesie własny status).`)
  }
  return { ok: true, code, warnings }
}

/** The single most urgent radio-encodable report: highest severity, lowest buffer, newest HLC. */
export function pickRadioCodeEvent(events: readonly BreakerEvent[]): BreakerEvent | null {
  const candidates = events.filter((e) => radioCodeForEvent(e).ok)
  candidates.sort(
    (a, b) =>
      STATUS_SEVERITY[b.status] - STATUS_SEVERITY[a.status] ||
      a.bufferMinutes - b.bufferMinutes ||
      b.hlc.wallTimeMs - a.hlc.wallTimeMs ||
      b.hlc.logicalCounter - a.hlc.logicalCounter ||
      (a.eventId < b.eventId ? -1 : a.eventId > b.eventId ? 1 : 0),
  )
  return candidates[0] ?? null
}

/**
 * Canonical `BRK1-Nxxx-Sxxx-CCCC` from what an operator typed: case, spaces and dashes are
 * ignored; in the hex fields only, `O` reads as `0` and `I`/`L` as `1` (never valid hex, and the
 * CRC-16 still has to verify). Returns `null` if the shape is wrong.
 */
export function normalizeRadioCode(raw: string): string | null {
  const compact = raw.toUpperCase().replace(/[\s-]+/g, '')
  if (compact.length !== 16 || !compact.startsWith('BRK1N')) return null
  const fixHex = (s: string) => s.replace(/O/g, '0').replace(/[IL]/g, '1')
  const node = fixHex(compact.slice(5, 8))
  const mode = compact.slice(8, 9)
  const buffer = fixHex(compact.slice(9, 12))
  const crc = fixHex(compact.slice(12, 16))
  return `BRK1-N${node}-${mode}${buffer}-${crc}`
}

export type RadioParseResult =
  | { readonly ok: true; readonly event: BreakerEvent; readonly code: string }
  | Failure

export interface RadioParseOptions {
  /** HQ entry time stamped on the event (defaults to now). */
  readonly nowMs?: number
  /** HQ operator / unit id stamped on the event (decoder default 999). */
  readonly actorId?: number
  /** When given, the node must exist in the active topology. */
  readonly nodes?: readonly InfrastructureNode[]
}

/**
 * Decodes a typed/heard radio code into a 28-byte-compatible event. Keeps the decoder's
 * `parentHash: 0` on purpose (see docs/TASKS.md T10 handoff: re-stamping would hide conflicts).
 */
export function parseRadioCode(raw: string, options: RadioParseOptions = {}): RadioParseResult {
  if (raw.trim() === '') return fail('Wpisz 19-znakowy kod radiowy (BRK1-Nxxx-Sxxx-CCCC).')
  const code = normalizeRadioCode(raw)
  if (!code) return fail('Nieprawidłowy format kodu — oczekiwano BRK1-Nxxx-Sxxx-CCCC (19 znaków).')

  const mode = code.charAt(10)
  if (!RADIO_MODE_LETTERS.includes(mode)) {
    return fail(`Nieznany typ zgłoszenia „${mode}” — dozwolone litery: ${RADIO_MODE_LETTERS.split('').join(' ')}.`)
  }
  if (!/^BRK1-N[0-9A-F]{3}-[A-Z][0-9A-F]{3}-[0-9A-F]{4}$/.test(code)) {
    return fail('Kod zawiera niedozwolone znaki — dozwolone cyfry 0-9 i litery A-F.')
  }

  const stem = code.slice(0, 14)
  const heard = code.slice(15)
  const expected = computeCrc16Ccitt(new TextEncoder().encode(stem)).toString(16).toUpperCase().padStart(4, '0')
  if (heard !== expected) {
    return fail(`Błąd sumy kontrolnej (usłyszano ${heard}, oczekiwano ${expected}) — poproś brygadę o powtórzenie kodu.`)
  }

  const event = decodeVoiceRadioCode(code, options.nowMs ?? Date.now(), options.actorId ?? 999)
  if (options.nodes && !options.nodes.some((n) => n.numericId === event.nodeNumericId)) {
    return fail(`Nieznany węzeł N${code.slice(6, 9)} w bieżącej topologii — sprawdź numer z brygadą.`)
  }
  return { ok: true, event, code }
}

/* ============================================================================
 * Helpers
 * ========================================================================== */

function fail(error: string): Failure {
  return { ok: false, error }
}

function bytesToBase64(bytes: Uint8Array): string {
  let binary = ''
  for (const b of bytes) binary += String.fromCharCode(b)
  return btoa(binary)
}

function base64ToBytes(text: string): Uint8Array | null {
  if (text.length === 0 || text.length % 4 !== 0 || !/^[A-Za-z0-9+/]+={0,2}$/.test(text)) return null
  try {
    const binary = atob(text)
    const out = new Uint8Array(binary.length)
    for (let i = 0; i < binary.length; i++) out[i] = binary.charCodeAt(i)
    return out
  } catch {
    return null
  }
}
