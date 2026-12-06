/**
 * BREAKER — Exact 28-Byte Binary Wire Codec & 19-Char VHF Radio Fallback Codec
 * Owner: Sync Engineer (shared contract module, zero external dependencies)
 *
 * Byte Layout (28 bytes fixed):
 *   [0]      uint8   (protocolVersion << 4) | eventTypeCode
 *   [1..2]   uint16  nodeNumericId (big-endian)
 *   [3]      uint8   (statusCode << 4) | requestedResourceCode
 *   [4..5]   uint16  bufferMinutes (0..65535, big-endian)
 *   [6..11]  uint48  hlc.wallTimeMs (big-endian: uint16 hi + uint32 lo)
 *   [12..13] uint16  hlc.actorId (big-endian)
 *   [14..17] uint32  parentHash (big-endian)
 *   [18..21] uint32  payloadMeta (big-endian)
 *   [22]     uint8   hlc.logicalCounter (0..255)
 *   [23]     uint8   reserved / flags (0)
 *   [24..27] uint32  crc32 over bytes [0..23] (big-endian)
 */

import type {
  BreakerEvent,
  EventType,
  RequestedResource,
} from './api.ts';
import type { OperationalStatus } from './schema.ts';

export const PACKET_BYTE_LENGTH = 28 as const;

const EVENT_TYPES: readonly EventType[] = [
  'STATUS_REPORT',
  'RESOURCE_REQUEST',
  'DISPATCH_INTERVENTION',
  'EDGE_OVERRIDE',
  'CONFLICT_RESOLVE',
];

const STATUS_LIST: readonly OperationalStatus[] = [
  'UP',
  'BACKUP',
  'CRITICAL',
  'DOWN',
];

const RESOURCE_LIST: readonly RequestedResource[] = [
  'NONE',
  'MOBILE_GENERATOR',
  'DIESEL_FUEL',
  'WATER_TANKER',
  'REPAIR_CREW',
];

/** Requestable resources in priority order; bit `i` of a request set is `REQUESTABLE_RESOURCES[i]`. */
export const REQUESTABLE_RESOURCES = [
  'MOBILE_GENERATOR',
  'DIESEL_FUEL',
  'WATER_TANKER',
  'REPAIR_CREW',
] as const satisfies readonly RequestedResource[];

export type RequestableResource = (typeof REQUESTABLE_RESOURCES)[number];

const REQUEST_SET_BITS = (1 << REQUESTABLE_RESOURCES.length) - 1;

/**
 * Packs a facility's full list of needs into one frame. A `STATUS_REPORT` / `RESOURCE_REQUEST`
 * carries the most urgent need in `requestedResource` (what old readers and the 19-char radio code
 * see) and, only when there are two or more, the whole set as a bitmask in `payloadMeta`
 * (bit i = `REQUESTABLE_RESOURCES[i]`). A single need keeps `payloadMeta = 0`, so those frames are
 * byte-identical to protocol v1 frames written before request sets existed.
 */
export function encodeRequestSet(resources: readonly RequestedResource[]): {
  readonly requestedResource: RequestedResource;
  readonly payloadMeta: number;
} {
  const present = REQUESTABLE_RESOURCES.filter((r) => resources.includes(r));
  if (present.length === 0) return { requestedResource: 'NONE', payloadMeta: 0 };
  const mask = present.reduce((bits, r) => bits | (1 << REQUESTABLE_RESOURCES.indexOf(r)), 0);
  return { requestedResource: present[0]!, payloadMeta: present.length >= 2 ? mask : 0 };
}

/**
 * Every need a frame carries, in priority order (`[]` for none). Only `STATUS_REPORT` and
 * `RESOURCE_REQUEST` read the `payloadMeta` bitmask (other event types use that field for asset or
 * hash metadata); a `payloadMeta` with bits outside the set is not a request set and is ignored.
 */
export function decodeRequestSet(
  event: Pick<BreakerEvent, 'eventType' | 'requestedResource' | 'payloadMeta'>
): readonly RequestableResource[] {
  let mask = 0;
  const idx = REQUESTABLE_RESOURCES.indexOf(event.requestedResource as RequestableResource);
  if (idx >= 0) mask |= 1 << idx;
  const isRequestCarrier = event.eventType === 'STATUS_REPORT' || event.eventType === 'RESOURCE_REQUEST';
  const meta = event.payloadMeta >>> 0;
  if (isRequestCarrier && (meta & ~REQUEST_SET_BITS) === 0) mask |= meta;
  return REQUESTABLE_RESOURCES.filter((_, i) => (mask & (1 << i)) !== 0);
}

/** Deterministic IEEE 802.3 CRC-32 lookup table (zero dependencies). */
const CRC32_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let i = 0; i < 256; i++) {
    let c = i;
    for (let k = 0; k < 8; k++) {
      c = (c & 1) !== 0 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    table[i] = c >>> 0;
  }
  return table;
})();

export function computeCrc32(bytes: Uint8Array): number {
  let crc = 0xffffffff;
  for (let i = 0; i < bytes.length; i++) {
    const byte = bytes[i] ?? 0;
    const idx = (crc ^ byte) & 0xff;
    crc = (CRC32_TABLE[idx] ?? 0) ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

export function computeCrc16Ccitt(bytes: Uint8Array): number {
  let crc = 0xffff;
  for (let i = 0; i < bytes.length; i++) {
    crc ^= (bytes[i] ?? 0) << 8;
    for (let b = 0; b < 8; b++) {
      crc = (crc & 0x8000) !== 0 ? ((crc << 1) ^ 0x1021) & 0xffff : (crc << 1) & 0xffff;
    }
  }
  return crc & 0xffff;
}

export function encodeEventToBytes(
  event: Omit<BreakerEvent, 'eventId' | 'crc32'>
): { readonly bytes: Uint8Array; readonly event: BreakerEvent } {
  const buf = new ArrayBuffer(PACKET_BYTE_LENGTH);
  const view = new DataView(buf);
  const bytes = new Uint8Array(buf);

  const eventTypeIdx = Math.max(0, EVENT_TYPES.indexOf(event.eventType));
  const statusIdx = Math.max(0, STATUS_LIST.indexOf(event.status));
  const resourceIdx = Math.max(0, RESOURCE_LIST.indexOf(event.requestedResource));

  view.setUint8(0, ((event.protocolVersion & 0x0f) << 4) | (eventTypeIdx & 0x0f));
  view.setUint16(1, event.nodeNumericId & 0xffff, false);
  view.setUint8(3, ((statusIdx & 0x0f) << 4) | (resourceIdx & 0x0f));
  view.setUint16(4, Math.min(65535, Math.max(0, Math.round(event.bufferMinutes))), false);

  const wallMs = Math.max(0, Math.floor(event.hlc.wallTimeMs));
  const wallHi = Math.floor(wallMs / 0x100000000) & 0xffff;
  const wallLo = wallMs >>> 0;
  view.setUint16(6, wallHi, false);
  view.setUint32(8, wallLo, false);

  view.setUint16(12, event.hlc.actorId & 0xffff, false);
  view.setUint32(14, event.parentHash >>> 0, false);
  view.setUint32(18, event.payloadMeta >>> 0, false);
  view.setUint8(22, event.hlc.logicalCounter & 0xff);
  view.setUint8(23, 0);

  const crc32 = computeCrc32(bytes.subarray(0, 24));
  view.setUint32(24, crc32, false);

  const eventId = `ev-${crc32.toString(16).padStart(8, '0')}-${(event.hlc.actorId & 0xffff)
    .toString(16)
    .padStart(4, '0')}`;

  return {
    bytes,
    event: {
      ...event,
      crc32,
      eventId,
    },
  };
}

export function decodeEventFromBytes(bytes: Uint8Array): BreakerEvent {
  if (bytes.byteLength !== PACKET_BYTE_LENGTH) {
    throw new Error(`Invalid packet length: expected ${PACKET_BYTE_LENGTH} B, got ${bytes.byteLength} B`);
  }
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const expectedCrc = computeCrc32(bytes.subarray(0, 24));
  const actualCrc = view.getUint32(24, false);
  if (expectedCrc !== actualCrc) {
    throw new Error(
      `CRC-32 mismatch: packet corrupted in transit (expected 0x${expectedCrc.toString(16)}, got 0x${actualCrc.toString(16)})`
    );
  }

  const byte0 = view.getUint8(0);
  const version = (byte0 >>> 4) & 0x0f;
  if (version !== 1) {
    throw new Error(`Unsupported protocol version: ${version}`);
  }

  const eventType = EVENT_TYPES[byte0 & 0x0f];
  if (!eventType) {
    throw new Error(`Unknown eventType code: ${byte0 & 0x0f}`);
  }

  const nodeNumericId = view.getUint16(1, false);
  const byte3 = view.getUint8(3);
  const status = STATUS_LIST[(byte3 >>> 4) & 0x0f];
  const requestedResource = RESOURCE_LIST[byte3 & 0x0f];
  if (!status || !requestedResource) {
    throw new Error(`Invalid status/resource byte: 0x${byte3.toString(16)}`);
  }

  const bufferMinutes = view.getUint16(4, false);
  const wallHi = view.getUint16(6, false);
  const wallLo = view.getUint32(8, false);
  const wallTimeMs = wallHi * 0x100000000 + wallLo;
  const actorId = view.getUint16(12, false);
  const parentHash = view.getUint32(14, false);
  const payloadMeta = view.getUint32(18, false);
  const logicalCounter = view.getUint8(22);

  const eventId = `ev-${actualCrc.toString(16).padStart(8, '0')}-${actorId.toString(16).padStart(4, '0')}`;

  return {
    eventId,
    protocolVersion: 1,
    eventType,
    nodeNumericId,
    status,
    requestedResource,
    bufferMinutes,
    hlc: {
      wallTimeMs,
      logicalCounter,
      actorId,
    },
    parentHash,
    payloadMeta,
    crc32: actualCrc,
  };
}

export function encodeBatchToBytes(events: readonly BreakerEvent[]): Uint8Array {
  const out = new Uint8Array(events.length * PACKET_BYTE_LENGTH);
  events.forEach((ev, idx) => {
    const { bytes } = encodeEventToBytes(ev);
    out.set(bytes, idx * PACKET_BYTE_LENGTH);
  });
  return out;
}

export function decodeBatchFromBytes(batch: Uint8Array): BreakerEvent[] {
  if (batch.byteLength % PACKET_BYTE_LENGTH !== 0) {
    throw new Error(`Invalid batch size ${batch.byteLength} B (not a multiple of ${PACKET_BYTE_LENGTH} B)`);
  }
  const count = batch.byteLength / PACKET_BYTE_LENGTH;
  const result: BreakerEvent[] = [];
  for (let i = 0; i < count; i++) {
    result.push(decodeEventFromBytes(batch.subarray(i * PACKET_BYTE_LENGTH, (i + 1) * PACKET_BYTE_LENGTH)));
  }
  return result;
}

/**
 * Compact 19-char human-dictatable VHF / TETRA / SMS emergency fallback code
 * for when ALL IP networks are dead and a hospital/crew calls over voice radio:
 * Format: `BRK1-N002-D000-F9A2`
 *  - `BRK1`: protocol header
 *  - `N002`: 3-hex-digit nodeNumericId (1..4095)
 *  - `D000`: 1-char status (`U`/`B`/`C`/`D` or `G`/`F`/`W`/`R` for resource req) + 3-hex-digit bufferMinutes (0..4095)
 *  - `F9A2`: 16-bit CCITT CRC checksum preventing voice-transcription digit errors!
 */
export function encodeVoiceRadioCode(params: {
  readonly nodeNumericId: number;
  readonly status: OperationalStatus;
  readonly requestedResource?: RequestedResource;
  readonly bufferMinutes: number;
}): string {
  const nodeHex = (params.nodeNumericId & 0xfff).toString(16).toUpperCase().padStart(3, '0');
  const bufClamped = Math.min(4095, Math.max(0, Math.round(params.bufferMinutes)));
  const bufHex = bufClamped.toString(16).toUpperCase().padStart(3, '0');

  let modeChar = 'D';
  if (params.requestedResource && params.requestedResource !== 'NONE') {
    const reqMap: Record<RequestedResource, string> = {
      NONE: 'U',
      MOBILE_GENERATOR: 'G',
      DIESEL_FUEL: 'F',
      WATER_TANKER: 'W',
      REPAIR_CREW: 'R',
    };
    modeChar = reqMap[params.requestedResource];
  } else {
    const statusMap: Record<OperationalStatus, string> = {
      UP: 'U',
      BACKUP: 'B',
      CRITICAL: 'C',
      DOWN: 'D',
    };
    modeChar = statusMap[params.status];
  }

  const stem = `BRK1-N${nodeHex}-${modeChar}${bufHex}`;
  const stemBytes = new TextEncoder().encode(stem);
  const crcHex = computeCrc16Ccitt(stemBytes).toString(16).toUpperCase().padStart(4, '0');
  return `${stem}-${crcHex}`;
}

export function decodeVoiceRadioCode(
  rawCode: string,
  nowMs: number = Date.now(),
  actorId: number = 999
): BreakerEvent {
  const normalized = rawCode.trim().toUpperCase();
  const match = /^BRK1-N([0-9A-F]{3})-([UBCDGFWR])([0-9A-F]{3})-([0-9A-F]{4})$/.exec(normalized);
  if (!match) {
    throw new Error(`Invalid radio code format: "${rawCode}" (expected BRK1-Nxxx-Sxxx-CCCC)`);
  }
  const [, nodeHex, modeChar, bufHex, crcHex] = match;
  const stem = `BRK1-N${nodeHex}-${modeChar}${bufHex}`;
  const expectedCrc = computeCrc16Ccitt(new TextEncoder().encode(stem))
    .toString(16)
    .toUpperCase()
    .padStart(4, '0');
  if (crcHex !== expectedCrc) {
    throw new Error(`Radio code checksum error (heard ${crcHex}, expected ${expectedCrc}) — ask crew to repeat!`);
  }

  const nodeNumericId = parseInt(nodeHex ?? '0', 16);
  const bufferMinutes = parseInt(bufHex ?? '0', 16);

  let eventType: EventType = 'STATUS_REPORT';
  let status: OperationalStatus = 'DOWN';
  let requestedResource: RequestedResource = 'NONE';

  switch (modeChar) {
    case 'U':
      status = 'UP';
      break;
    case 'B':
      status = 'BACKUP';
      break;
    case 'C':
      status = 'CRITICAL';
      break;
    case 'D':
      status = 'DOWN';
      break;
    case 'G':
      // Generator requests come from crews whose power is already gone (demo Act II basement report).
      eventType = 'RESOURCE_REQUEST';
      status = 'DOWN';
      requestedResource = 'MOBILE_GENERATOR';
      break;
    case 'F':
      eventType = 'RESOURCE_REQUEST';
      status = 'BACKUP';
      requestedResource = 'DIESEL_FUEL';
      break;
    case 'W':
      eventType = 'RESOURCE_REQUEST';
      status = 'CRITICAL';
      requestedResource = 'WATER_TANKER';
      break;
    case 'R':
      eventType = 'RESOURCE_REQUEST';
      status = 'DOWN';
      requestedResource = 'REPAIR_CREW';
      break;
  }

  return encodeEventToBytes({
    protocolVersion: 1,
    eventType,
    nodeNumericId,
    status,
    requestedResource,
    bufferMinutes,
    hlc: { wallTimeMs: nowMs, logicalCounter: 0, actorId },
    parentHash: 0,
    payloadMeta: 0,
  }).event;
}
