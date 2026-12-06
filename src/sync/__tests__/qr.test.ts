import { describe, expect, test } from 'bun:test'
import jsQR from 'jsqr'
import {
  DEMO_EVENT_1_GPZ_DOWN,
  DEMO_EVENT_2A_PUMP_OPTIMISTIC,
  DEMO_EVENT_2B_PUMP_DEAD_CONFLICT,
  DEMO_SCENARIO_EVENTS,
  PACKET_BYTE_LENGTH,
  WARSAW_MCZK_INSTANCE,
  encodeBatchToBytes,
  encodeEventToBytes,
  encodeRequestSet,
  type BreakerEvent,
  type OperationalStatus,
  type RequestedResource,
} from '../../../contracts/index.ts'
import {
  MAX_EVENTS_PER_QR,
  QR_MARGIN_MODULES,
  QR_PAYLOAD_PREFIX,
  createOutboxQrMatrix,
  encodeOutboxQrPayload,
  generateOutboxQrDataUrl,
  normalizeRadioCode,
  parseQrPayload,
  parseRadioCode,
  pickRadioCodeEvent,
  radioCodeForEvent,
  scanQrFromVideoFrame,
  startQrScanner,
  type MediaDevicesLike,
  type MediaStreamLike,
  type QrCanvasLike,
  type QrMatrix,
  type QrVideoLike,
} from '../qr.ts'

const T0 = Date.parse('2026-12-05T17:00:00Z')
const BASEMENT_CODE = 'BRK1-N002-G000-90D5'

function fieldEvent(params: {
  node?: number
  status?: OperationalStatus
  resource?: RequestedResource
  buffer?: number
  minute?: number
  actor?: number
  eventType?: BreakerEvent['eventType']
}): BreakerEvent {
  const resource = params.resource ?? 'NONE'
  return encodeEventToBytes({
    protocolVersion: 1,
    eventType: params.eventType ?? (resource === 'NONE' ? 'STATUS_REPORT' : 'RESOURCE_REQUEST'),
    nodeNumericId: params.node ?? 2,
    status: params.status ?? 'DOWN',
    requestedResource: resource,
    bufferMinutes: params.buffer ?? 0,
    hlc: { wallTimeMs: T0 + (params.minute ?? 0) * 60_000, logicalCounter: 0, actorId: params.actor ?? 102 },
    parentHash: 0,
    payloadMeta: 0,
  }).event
}

/** 10 distinct events (different nodes/buffers/clocks) -> 280 B. */
const TEN_EVENTS = Array.from({ length: 10 }, (_, i) =>
  fieldEvent({ node: i + 1, status: i % 2 ? 'BACKUP' : 'DOWN', buffer: i * 7, minute: i, actor: 101 + (i % 3) }),
)

/** Renders a module grid (with quiet zone) into RGBA pixels, the way a webcam frame would look. */
function renderPixels(size: number, isDark: (row: number, col: number) => boolean, scale = 4) {
  const total = size + 2 * QR_MARGIN_MODULES
  const width = total * scale
  const data = new Uint8ClampedArray(width * width * 4).fill(255)
  for (let row = 0; row < size; row++) {
    for (let col = 0; col < size; col++) {
      if (!isDark(row, col)) continue
      for (let dy = 0; dy < scale; dy++) {
        for (let dx = 0; dx < scale; dx++) {
          const i = (((row + QR_MARGIN_MODULES) * scale + dy) * width + (col + QR_MARGIN_MODULES) * scale + dx) * 4
          data[i] = data[i + 1] = data[i + 2] = 0
        }
      }
    }
  }
  return { data, width, height: width }
}

const renderMatrix = (m: QrMatrix) => renderPixels(m.size, m.isDark)

/** Parses the generated SVG back into dark modules (tests the actual output, not just the matrix). */
function modulesFromSvgDataUrl(dataUrl: string): { size: number; isDark: (r: number, c: number) => boolean } {
  const svg = atob(dataUrl.slice('data:image/svg+xml;base64,'.length))
  const total = Number(/viewBox="0 0 (\d+) \d+"/.exec(svg)![1])
  const size = total - 2 * QR_MARGIN_MODULES
  const dark = new Set<string>()
  for (const m of svg.matchAll(/M(\d+) (\d+)h1v1h-1z/g)) {
    dark.add(`${Number(m[2]) - QR_MARGIN_MODULES},${Number(m[1]) - QR_MARGIN_MODULES}`)
  }
  return { size, isDark: (r, c) => dark.has(`${r},${c}`) }
}

describe('Done When: outbox -> real QR matrix -> pixels -> jsQR -> identical events', () => {
  const cases: [string, readonly BreakerEvent[], number][] = [
    ['3-event demo outbox', DEMO_SCENARIO_EVENTS, 84],
    ['10-event outbox', TEN_EVENTS, 280],
  ]
  for (const [label, events, bytes] of cases) {
    test(`${label} (${bytes} B) round-trips through the matrix`, () => {
      const result = createOutboxQrMatrix(events)
      if (!result.ok) throw new Error(result.error)
      expect(result.byteLength).toBe(bytes)
      const frame = renderMatrix(result.matrix)
      const scanned = jsQR(frame.data, frame.width, frame.height)
      expect(scanned?.data).toBe(result.payload)

      const parsed = parseQrPayload(scanned!.data)
      if (!parsed.ok) throw new Error(parsed.error)
      expect(parsed.byteLength).toBe(bytes)
      expect(parsed.events).toEqual(events)
      expect(encodeBatchToBytes(parsed.events)).toEqual(encodeBatchToBytes(events))
    })

    test(`${label} round-trips through the generated SVG data URL`, () => {
      const result = generateOutboxQrDataUrl(events)
      if (!result.ok) throw new Error(result.error)
      expect(result.dataUrl.startsWith('data:image/svg+xml;base64,')).toBe(true)
      expect(result.eventCount).toBe(events.length)
      const modules = modulesFromSvgDataUrl(result.dataUrl)
      const frame = renderPixels(modules.size, modules.isDark)
      const parsed = parseQrPayload(jsQR(frame.data, frame.width, frame.height)!.data)
      if (!parsed.ok) throw new Error(parsed.error)
      expect(parsed.events).toEqual(events)
    })
  }

  test('QR versions stay webcam-friendly (3 events v7, 10 events v15)', () => {
    const three = createOutboxQrMatrix(DEMO_SCENARIO_EVENTS)
    const ten = createOutboxQrMatrix(TEN_EVENTS)
    expect(three.ok && three.matrix.version).toBe(7)
    expect(ten.ok && ten.matrix.version).toBe(15)
  })
})

describe('QR payload format and limits', () => {
  test('payload is BRK1: + Base64 of the raw 28-byte frames', () => {
    const result = encodeOutboxQrPayload(DEMO_SCENARIO_EVENTS)
    if (!result.ok) throw new Error(result.error)
    expect(result.payload.startsWith(QR_PAYLOAD_PREFIX)).toBe(true)
    const raw = Uint8Array.from(atob(result.payload.slice(QR_PAYLOAD_PREFIX.length)), (c) => c.charCodeAt(0))
    expect(Array.from(raw)).toEqual(Array.from(encodeBatchToBytes(DEMO_SCENARIO_EVENTS)))
    expect(result.payload).toHaveLength(QR_PAYLOAD_PREFIX.length + 112)
  })

  test('SVG is black on white with a 4-module quiet zone', () => {
    const result = generateOutboxQrDataUrl(DEMO_SCENARIO_EVENTS)
    if (!result.ok) throw new Error(result.error)
    const svg = atob(result.dataUrl.split(',')[1]!)
    expect(svg).toContain('fill="#FFFFFF"')
    expect(svg).toContain('fill="#000000"')
    expect(svg).toContain('shape-rendering="crispEdges"')
    const matrix = createOutboxQrMatrix(DEMO_SCENARIO_EVENTS)
    expect(svg).toContain(`viewBox="0 0 ${matrix.ok && matrix.matrix.size + 8} `)
  })

  test('exactly 10 events fit; 11 are rejected without dropping anything', () => {
    expect(encodeOutboxQrPayload(TEN_EVENTS).ok).toBe(true)
    const eleven = [...TEN_EVENTS, fieldEvent({ node: 11 })]
    const snapshot = [...eleven]
    const result = generateOutboxQrDataUrl(eleven)
    expect(result.ok).toBe(false)
    expect(!result.ok && result.error).toContain(`Kolejka ma 11 zdarzeń — QR mieści ${MAX_EVENTS_PER_QR}`)
    expect(eleven).toEqual(snapshot)
  })

  test('empty outbox is rejected', () => {
    const result = createOutboxQrMatrix([])
    expect(!result.ok && result.error).toContain('Kolejka jest pusta')
  })
})

describe('parseQrPayload rejects corrupted input with Polish messages', () => {
  const valid = encodeOutboxQrPayload(DEMO_SCENARIO_EVENTS)
  if (!valid.ok) throw new Error(valid.error)
  const raw = () => Uint8Array.from(atob(valid.payload.slice(5)), (c) => c.charCodeAt(0))
  const wrap = (bytes: Uint8Array) => QR_PAYLOAD_PREFIX + btoa(String.fromCharCode(...bytes))
  const errorOf = (text: string) => {
    const r = parseQrPayload(text)
    return r.ok ? null : r.error
  }

  test('accepts surrounding whitespace', () => {
    expect(parseQrPayload(`  ${valid.payload}\n`).ok).toBe(true)
  })

  test('wrong prefix (e.g. a URL QR code)', () => {
    expect(errorOf('https://example.org')).toContain('prefiksu BRK1:')
  })

  test('invalid Base64', () => {
    expect(errorOf('BRK1:@@@@')).toContain('nieprawidłowe Base64')
    expect(errorOf('BRK1:')).toContain('nieprawidłowe Base64')
  })

  test('length not a multiple of 28 bytes', () => {
    expect(errorOf(wrap(raw().subarray(0, 27)))).toContain('27 B')
  })

  test('single flipped bit is caught by CRC-32 and the frame is named', () => {
    const bytes = raw()
    bytes[PACKET_BYTE_LENGTH + 5]! ^= 0x01
    expect(errorOf(wrap(bytes))).toContain('Ramka 2/3 uszkodzona (błąd sumy CRC-32)')
  })

  test('unsupported protocol version', () => {
    const { bytes } = encodeEventToBytes({ ...DEMO_EVENT_1_GPZ_DOWN, protocolVersion: 2 as 1 })
    expect(errorOf(wrap(bytes))).toContain('nieobsługiwana wersja protokołu')
  })

  test('more than 10 frames', () => {
    expect(errorOf(wrap(encodeBatchToBytes([...TEN_EVENTS, DEMO_EVENT_1_GPZ_DOWN])))).toContain('11 zdarzeń')
  })
})

/* ============================================================================
 * Camera scanner with fake devices
 * ========================================================================== */

/** A blank webcam frame, or one showing the QR code of a BRK1 outbox payload. */
function fakeFrame(payload: string | null) {
  if (!payload) return { width: 64, height: 64, data: new Uint8ClampedArray(64 * 64 * 4).fill(255) }
  const parsed = parseQrPayload(payload)
  const matrix = parsed.ok ? createOutboxQrMatrix(parsed.events) : null
  if (!matrix?.ok) throw new Error('fake frames only support valid BRK1 payloads')
  return renderMatrix(matrix.matrix)
}

function fakeCamera(initialPayload: string | null) {
  let frame = fakeFrame(initialPayload)
  const video: QrVideoLike & { playCalls: number } = {
    get videoWidth() {
      return frame.width
    },
    get videoHeight() {
      return frame.height
    },
    readyState: 4,
    srcObject: null,
    playCalls: 0,
    play() {
      this.playCalls++
    },
  }
  const canvas: QrCanvasLike = {
    width: 0,
    height: 0,
    getContext: () => ({
      drawImage: () => undefined,
      getImageData: () => ({ data: frame.data }),
    }),
  }
  const tracks = [{ stopped: false, stop() { this.stopped = true } }]
  const stream: MediaStreamLike = { getTracks: () => tracks }
  let resolveStream: (s: MediaStreamLike) => void = () => undefined
  let rejectStream: (e: unknown) => void = () => undefined
  const mediaDevices: MediaDevicesLike = {
    getUserMedia: () =>
      new Promise((resolve, reject) => {
        resolveStream = resolve
        rejectStream = reject
      }),
  }
  const intervals: (() => void)[] = []
  let cleared = 0
  const timers = {
    setInterval: (fn: () => void) => {
      intervals.push(fn)
      return intervals.length
    },
    clearInterval: () => {
      cleared++
    },
  }
  return {
    video,
    canvas,
    tracks,
    mediaDevices,
    timers,
    grant: () => resolveStream(stream),
    deny: (name: string) => rejectStream(Object.assign(new Error(name), { name })),
    tick: () => intervals.forEach((fn) => fn()),
    show: (payload: string | null) => {
      frame = fakeFrame(payload)
    },
    get intervalCount() {
      return intervals.length
    },
    get clearedCount() {
      return cleared
    },
  }
}

describe('scanQrFromVideoFrame', () => {
  test('decodes a BRK1 payload from the current frame', () => {
    const payload = encodeOutboxQrPayload([DEMO_EVENT_2B_PUMP_DEAD_CONFLICT])
    if (!payload.ok) throw new Error(payload.error)
    const cam = fakeCamera(payload.payload)
    expect(scanQrFromVideoFrame(cam.video, cam.canvas)).toBe(payload.payload)
    expect(cam.canvas.width).toBe(cam.video.videoWidth)
  })

  test('returns null when no frame is ready, no QR is visible, or no 2D context exists', () => {
    const cam = fakeCamera(null)
    expect(scanQrFromVideoFrame(cam.video, cam.canvas)).toBeNull()
    expect(scanQrFromVideoFrame({ ...cam.video, readyState: 1 }, cam.canvas)).toBeNull()
    expect(scanQrFromVideoFrame(cam.video, { width: 0, height: 0, getContext: () => null })).toBeNull()
  })
})

describe('startQrScanner (StrictMode-safe lifecycle)', () => {
  const payload = (() => {
    const p = encodeOutboxQrPayload([DEMO_EVENT_2B_PUMP_DEAD_CONFLICT])
    if (!p.ok) throw new Error(p.error)
    return p.payload
  })()

  test('reports each distinct payload once, then releases the camera on stop', async () => {
    const cam = fakeCamera(null)
    const seen: string[] = []
    const handle = startQrScanner({ ...cam, onPayload: (p) => seen.push(p) })
    cam.grant()
    await handle.ready
    expect(cam.video.srcObject).not.toBeNull()
    expect(cam.video.playCalls).toBe(1)

    cam.tick()
    expect(seen).toEqual([])
    cam.show(payload)
    cam.tick()
    cam.tick()
    expect(seen).toEqual([payload])

    handle.stop()
    expect(cam.tracks.every((t) => t.stopped)).toBe(true)
    expect(cam.video.srcObject).toBeNull()
    expect(cam.clearedCount).toBe(1)
    cam.tick()
    expect(seen).toHaveLength(1)
  })

  test('stop() before the camera resolves (StrictMode unmount) stops the late stream immediately', async () => {
    const cam = fakeCamera(payload)
    const seen: string[] = []
    const handle = startQrScanner({ ...cam, onPayload: (p) => seen.push(p) })
    handle.stop()
    cam.grant()
    await handle.ready
    expect(cam.tracks.every((t) => t.stopped)).toBe(true)
    expect(cam.video.srcObject).toBeNull()
    expect(cam.intervalCount).toBe(0)
    expect(seen).toEqual([])
  })

  test('stop() twice is harmless', async () => {
    const cam = fakeCamera(null)
    const handle = startQrScanner({ ...cam, onPayload: () => undefined })
    cam.grant()
    await handle.ready
    handle.stop()
    handle.stop()
    expect(cam.clearedCount).toBe(1)
  })

  test('camera errors become Polish messages', async () => {
    const cases: [string, string][] = [
      ['NotAllowedError', 'Brak zgody na użycie kamery'],
      ['NotFoundError', 'Nie znaleziono kamery'],
      ['NotReadableError', 'zajęta przez inną aplikację'],
      ['AbortError', 'Nie udało się uruchomić kamery'],
    ]
    for (const [name, expected] of cases) {
      const cam = fakeCamera(null)
      const errors: string[] = []
      const handle = startQrScanner({ ...cam, onPayload: () => undefined, onError: (m) => errors.push(m) })
      cam.deny(name)
      await handle.ready
      expect(errors).toHaveLength(1)
      expect(errors[0]).toContain(expected)
    }
  })

  test('missing mediaDevices (insecure http:// context) asks for HTTPS', async () => {
    const cam = fakeCamera(null)
    const errors: string[] = []
    const handle = startQrScanner({
      video: cam.video,
      canvas: cam.canvas,
      timers: cam.timers,
      mediaDevices: undefined,
      onPayload: () => undefined,
      onError: (m) => errors.push(m),
    })
    await handle.ready
    expect(errors[0]).toContain('wymagane połączenie HTTPS')
  })

  test('no error is reported after an early stop', async () => {
    const cam = fakeCamera(null)
    const errors: string[] = []
    const handle = startQrScanner({ ...cam, onPayload: () => undefined, onError: (m) => errors.push(m) })
    handle.stop()
    cam.deny('NotAllowedError')
    await handle.ready
    expect(errors).toEqual([])
  })
})

/* ============================================================================
 * VHF radio code
 * ========================================================================== */

describe('Done When: BRK1-N002-G000-90D5 + CRC-16 rejection', () => {
  test('basement code decodes to the DOWN 0m generator request on pompownia-praga', () => {
    const result = parseRadioCode(BASEMENT_CODE, { nowMs: T0 + 10 * 60_000, actorId: 1, nodes: WARSAW_MCZK_INSTANCE.nodes })
    if (!result.ok) throw new Error(result.error)
    expect(result.code).toBe(BASEMENT_CODE)
    expect(result.event).toMatchObject({
      eventType: 'RESOURCE_REQUEST',
      nodeNumericId: 2,
      status: 'DOWN',
      requestedResource: 'MOBILE_GENERATOR',
      bufferMinutes: 0,
      parentHash: 0,
      hlc: { wallTimeMs: T0 + 10 * 60_000, actorId: 1 },
    })
  })

  test('the field event produces exactly that code', () => {
    const result = radioCodeForEvent(DEMO_EVENT_2B_PUMP_DEAD_CONFLICT)
    expect(result).toEqual({ ok: true, code: BASEMENT_CODE, warnings: [] })
  })

  test('one misheard character is rejected by CRC-16 with a Polish repeat request', () => {
    for (const misheard of ['BRK1-N003-G000-90D5', 'BRK1-N002-G001-90D5', 'BRK1-N002-G000-90D6', 'BRK1-N002-R000-90D5']) {
      const result = parseRadioCode(misheard)
      expect(result.ok).toBe(false)
      expect(!result.ok && result.error).toContain('Błąd sumy kontrolnej')
      expect(!result.ok && result.error).toContain('poproś brygadę o powtórzenie kodu')
    }
    const r = parseRadioCode('BRK1-N002-G000-90D6')
    expect(!r.ok && r.error).toContain('usłyszano 90D6, oczekiwano 90D5')
  })
})

describe('radio code entry leniency', () => {
  test('dictated forms normalise to the canonical code', () => {
    for (const typed of ['brk1-n002-g000-90d5', 'BRK1 N002 G000 90D5', 'brk1n002g00090d5', '  BRK1 - N002 - G000 - 90D5 ']) {
      expect(normalizeRadioCode(typed)).toBe(BASEMENT_CODE)
      expect(parseRadioCode(typed).ok).toBe(true)
    }
  })

  test('O -> 0 and I/L -> 1 only in hex fields, still verified by CRC-16', () => {
    expect(normalizeRadioCode('BRK1-NOO2-GOOO-9OD5')).toBe(BASEMENT_CODE)
    // Node 17 = N011, buffer 31 min = 01F.
    const withOne = radioCodeForEvent(fieldEvent({ node: 17, status: 'BACKUP', buffer: 31 }))
    if (!withOne.ok) throw new Error(withOne.error)
    expect(withOne.code.slice(0, 14)).toBe('BRK1-N011-B01F')
    const typo = withOne.code.replace('N011', 'NOlI').replace('B01F', 'BOLF')
    expect(normalizeRadioCode(typo)).toBe(withOne.code)
    expect(parseRadioCode(typo).ok).toBe(true)
  })

  test('a correction that yields a wrong code is still rejected by the checksum', () => {
    // "I" in the node field becomes 1 -> N012 instead of N002 -> CRC mismatch.
    const result = parseRadioCode('BRK1-N0I2-G000-90D5')
    expect(!result.ok && result.error).toContain('Błąd sumy kontrolnej')
  })

  test('the mode letter and prefix are never auto-corrected', () => {
    expect(parseRadioCode('BRK1-N002-O000-90D5')).toEqual({
      ok: false,
      error: 'Nieznany typ zgłoszenia „O” — dozwolone litery: U B C D G F W R.',
    })
    expect(normalizeRadioCode('BRKI-N002-G000-90D5')).toBeNull()
  })

  test('format errors', () => {
    expect(!parseRadioCode('').ok && (parseRadioCode('') as { error: string }).error).toContain('Wpisz 19-znakowy kod')
    for (const bad of ['BRK1-N002-G000', 'XYZ1-N002-G000-90D5', 'BRK1-N002-G000-90D5-00']) {
      const r = parseRadioCode(bad)
      expect(!r.ok && r.error).toContain('Nieprawidłowy format kodu')
    }
    const r = parseRadioCode('BRK1-N0G2-G000-90D5')
    expect(!r.ok && r.error).toContain('niedozwolone znaki')
  })

  test('unknown node in the active topology', () => {
    const code = radioCodeForEvent(fieldEvent({ node: 0xff, status: 'DOWN' }))
    if (!code.ok) throw new Error(code.error)
    const r = parseRadioCode(code.code, { nodes: WARSAW_MCZK_INSTANCE.nodes })
    expect(!r.ok && r.error).toContain('Nieznany węzeł N0FF')
    expect(parseRadioCode(code.code).ok).toBe(true)
  })
})

describe('radioCodeForEvent / pickRadioCodeEvent', () => {
  test('a multi-need frame warns that radio carries only the most urgent need (QR carries all)', () => {
    const multi = encodeEventToBytes({
      protocolVersion: 1,
      eventType: 'RESOURCE_REQUEST',
      nodeNumericId: 4,
      status: 'DOWN',
      ...encodeRequestSet(['WATER_TANKER', 'MOBILE_GENERATOR', 'REPAIR_CREW']),
      bufferMinutes: 0,
      hlc: { wallTimeMs: Date.parse('2026-12-05T17:10:00Z'), logicalCounter: 0, actorId: 102 },
      parentHash: 0,
    }).event
    const code = radioCodeForEvent(multi)
    if (!code.ok) throw new Error(code.error)
    expect(code.code.charAt(10)).toBe('G')
    expect(code.warnings).toEqual(['Kod radiowy przekaże tylko 1 z 3 potrzeb (najpilniejszą) — pełna lista w kodzie QR.'])
  })

  test('every mode letter round-trips', () => {
    const cases: [OperationalStatus, RequestedResource, string][] = [
      ['UP', 'NONE', 'U'],
      ['BACKUP', 'NONE', 'B'],
      ['CRITICAL', 'NONE', 'C'],
      ['DOWN', 'NONE', 'D'],
      ['DOWN', 'MOBILE_GENERATOR', 'G'],
      ['BACKUP', 'DIESEL_FUEL', 'F'],
      ['CRITICAL', 'WATER_TANKER', 'W'],
      ['DOWN', 'REPAIR_CREW', 'R'],
    ]
    for (const [status, resource, letter] of cases) {
      const ev = fieldEvent({ node: 3, status, resource, buffer: 45 })
      const code = radioCodeForEvent(ev)
      if (!code.ok) throw new Error(code.error)
      expect(code.code.charAt(10)).toBe(letter)
      expect(code.warnings).toEqual([])
      const parsed = parseRadioCode(code.code)
      if (!parsed.ok) throw new Error(parsed.error)
      expect(parsed.event).toMatchObject({ nodeNumericId: 3, status, requestedResource: resource, bufferMinutes: 45 })
    }
  })

  test('lossy cases warn instead of silently changing meaning', () => {
    const fuelWhileDown = radioCodeForEvent(fieldEvent({ status: 'DOWN', resource: 'DIESEL_FUEL' }))
    expect(fuelWhileDown.ok && fuelWhileDown.warnings[0]).toContain('status BACKUP zamiast DOWN')
    const longBuffer = radioCodeForEvent(fieldEvent({ status: 'BACKUP', buffer: 5000 }))
    expect(longBuffer.ok && longBuffer.warnings[0]).toContain('obcięty do 4095 min')
  })

  test('events that cannot travel by radio', () => {
    const dispatch = radioCodeForEvent(fieldEvent({ eventType: 'DISPATCH_INTERVENTION' }))
    expect(!dispatch.ok && dispatch.error).toContain('tylko zgłoszenie statusu lub zapotrzebowania')
    const bigNode = radioCodeForEvent(fieldEvent({ node: 5000 }))
    expect(!bigNode.ok && bigNode.error).toContain('użyj kodu QR')
  })

  test('picks the most urgent report: severity, then buffer, then newest clock', () => {
    expect(pickRadioCodeEvent([DEMO_EVENT_2A_PUMP_OPTIMISTIC, DEMO_EVENT_2B_PUMP_DEAD_CONFLICT])).toBe(
      DEMO_EVENT_2B_PUMP_DEAD_CONFLICT,
    )
    const older = fieldEvent({ status: 'BACKUP', buffer: 20, minute: 1 })
    const lowerBuffer = fieldEvent({ status: 'BACKUP', buffer: 10, minute: 0 })
    const newer = fieldEvent({ status: 'BACKUP', buffer: 20, minute: 5 })
    expect(pickRadioCodeEvent([older, newer, lowerBuffer])).toBe(lowerBuffer)
    expect(pickRadioCodeEvent([older, newer])).toBe(newer)
    expect(pickRadioCodeEvent([fieldEvent({ eventType: 'DISPATCH_INTERVENTION' })])).toBeNull()
    expect(pickRadioCodeEvent([])).toBeNull()
  })
})
