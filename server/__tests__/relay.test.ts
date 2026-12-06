import { afterEach, describe, expect, test } from 'bun:test';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  DEMO_EVENT_1_GPZ_DOWN,
  DEMO_EVENT_2A_PUMP_OPTIMISTIC,
  DEMO_EVENT_2B_PUMP_DEAD_CONFLICT,
  DEMO_SCENARIO_EVENTS,
  PACKET_BYTE_LENGTH,
  decodeBatchFromBytes,
  encodeBatchToBytes,
} from '../../contracts/index.ts';
import type {
  BreakerEvent,
  RelayClientMessage,
  RelayServerMessage,
} from '../../contracts/index.ts';
import { Database } from 'bun:sqlite';
import { DEFAULT_RELAY_ROOM, createRelayServer, sanitizeRoom } from '../relay.ts';
import type { RelayServerHandle } from '../relay.ts';

function toBase64(bytes: Uint8Array): string {
  return Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength).toString(
    'base64'
  );
}

function fromBase64(b64: string): Uint8Array {
  const buf = Buffer.from(b64, 'base64');
  return new Uint8Array(buf.buffer, buf.byteOffset, buf.byteLength);
}

interface TestClient {
  readonly ws: WebSocket;
  readonly send: (msg: RelayClientMessage) => void;
  readonly nextMessage: (timeoutMs?: number) => Promise<RelayServerMessage>;
  readonly expectNoMessage: (waitMs?: number) => Promise<void>;
  readonly close: () => void;
}

function connectClient(url: string): Promise<TestClient> {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(url);
    const queue: RelayServerMessage[] = [];
    const waiters: Array<(msg: RelayServerMessage) => void> = [];

    ws.addEventListener('message', (event) => {
      const msg = JSON.parse(String(event.data)) as RelayServerMessage;
      const waiter = waiters.shift();
      if (waiter) {
        waiter(msg);
      } else {
        queue.push(msg);
      }
    });

    ws.addEventListener('open', () => {
      resolve({
        ws,
        send(msg) {
          ws.send(JSON.stringify(msg));
        },
        nextMessage(timeoutMs = 2000) {
          const queued = queue.shift();
          if (queued) return Promise.resolve(queued);
          return new Promise<RelayServerMessage>((res, rej) => {
            const timer = setTimeout(() => {
              const idx = waiters.indexOf(onMsg);
              if (idx >= 0) waiters.splice(idx, 1);
              rej(new Error(`Timed out after ${timeoutMs}ms waiting for relay message`));
            }, timeoutMs);
            const onMsg = (msg: RelayServerMessage) => {
              clearTimeout(timer);
              res(msg);
            };
            waiters.push(onMsg);
          });
        },
        expectNoMessage(waitMs = 80) {
          if (queue.length > 0) {
            return Promise.reject(
              new Error(`Unexpected queued message: ${JSON.stringify(queue[0])}`)
            );
          }
          return new Promise<void>((res, rej) => {
            const timer = setTimeout(() => {
              const idx = waiters.indexOf(onUnexpected);
              if (idx >= 0) waiters.splice(idx, 1);
              res();
            }, waitMs);
            const onUnexpected = (msg: RelayServerMessage) => {
              clearTimeout(timer);
              rej(new Error(`Unexpected relay message: ${JSON.stringify(msg)}`));
            };
            waiters.push(onUnexpected);
          });
        },
        close() {
          ws.close();
        },
      });
    });

    ws.addEventListener('error', (err) => reject(err));
  });
}

function makePushMessage(
  clientId: string,
  events: readonly BreakerEvent[]
): RelayClientMessage {
  const bytes = encodeBatchToBytes(events);
  return {
    type: 'PUSH_BINARY_DELTAS',
    clientId,
    packetsBase64: toBase64(bytes),
    byteLength: bytes.byteLength,
  };
}

let activeRelays: RelayServerHandle[] = [];
let activeClients: TestClient[] = [];
let tempDirs: string[] = [];

function spawnRelay(dbPath = ':memory:'): RelayServerHandle {
  const handle = createRelayServer({ port: 0, dbPath });
  activeRelays.push(handle);
  return handle;
}

async function openClient(url: string): Promise<TestClient> {
  const client = await connectClient(url);
  activeClients.push(client);
  return client;
}

afterEach(() => {
  for (const c of activeClients) {
    try {
      c.close();
    } catch {
      // ignore already closed
    }
  }
  activeClients = [];

  for (const r of activeRelays) {
    try {
      r.stop();
    } catch {
      // ignore already stopped
    }
  }
  activeRelays = [];

  for (const dir of tempDirs) {
    rmSync(dir, { recursive: true, force: true });
  }
  tempDirs = [];
});

describe('BREAKER On-Premise Relay — Live Sync & Delta Protocol', () => {
  test('broadcasts valid 28-byte PUSH_BINARY_DELTAS to connected peer and replies RELAY_ACK to sender', async () => {
    const relay = spawnRelay();
    const fieldClient = await openClient(relay.url);
    const hqClient = await openClient(relay.url);

    fieldClient.send(makePushMessage('crew-101', [DEMO_EVENT_1_GPZ_DOWN]));

    const ack = await fieldClient.nextMessage();
    expect(ack).toEqual({
      type: 'RELAY_ACK',
      acceptedEventIds: [DEMO_EVENT_1_GPZ_DOWN.eventId],
      totalStoredEvents: 1,
    });

    const broadcast = await hqClient.nextMessage();
    expect(broadcast.type).toBe('DELTA_BATCH');
    if (broadcast.type === 'DELTA_BATCH') {
      expect(broadcast.byteLength).toBe(PACKET_BYTE_LENGTH);
      expect(broadcast.eventCount).toBe(1);
      const decoded = decodeBatchFromBytes(fromBase64(broadcast.packetsBase64));
      expect(decoded).toEqual([DEMO_EVENT_1_GPZ_DOWN]);
    }

    // Sender does not receive an echo of its own push
    await fieldClient.expectNoMessage();
  });

  test('HELLO_SYNC returns ONLY missing 28-byte frames based on knownEventIds', async () => {
    const relay = spawnRelay();
    const seeder = await openClient(relay.url);

    seeder.send(makePushMessage('seeder', DEMO_SCENARIO_EVENTS));
    const seedAck = await seeder.nextMessage();
    expect(seedAck).toEqual({
      type: 'RELAY_ACK',
      acceptedEventIds: DEMO_SCENARIO_EVENTS.map((e) => e.eventId),
      totalStoredEvents: 3,
    });

    // Reconnecting client already has event 1 -> should receive ONLY events 2a and 2b (56 B)
    const lateClient = await openClient(relay.url);
    lateClient.send({
      type: 'HELLO_SYNC',
      clientId: 'hq-main',
      role: 'HQ',
      knownEventIds: [DEMO_EVENT_1_GPZ_DOWN.eventId],
    });

    const delta = await lateClient.nextMessage();
    expect(delta.type).toBe('DELTA_BATCH');
    if (delta.type === 'DELTA_BATCH') {
      expect(delta.eventCount).toBe(2);
      expect(delta.byteLength).toBe(2 * PACKET_BYTE_LENGTH);
      const decoded = decodeBatchFromBytes(fromBase64(delta.packetsBase64));
      expect(decoded.map((e) => e.eventId)).toEqual([
        DEMO_EVENT_2A_PUMP_OPTIMISTIC.eventId,
        DEMO_EVENT_2B_PUMP_DEAD_CONFLICT.eventId,
      ]);
    }

    // Client knowing all 3 events receives an empty DELTA_BATCH (0 B)
    lateClient.send({
      type: 'HELLO_SYNC',
      clientId: 'hq-main',
      role: 'HQ',
      knownEventIds: DEMO_SCENARIO_EVENTS.map((e) => e.eventId),
    });
    const emptyDelta = await lateClient.nextMessage();
    expect(emptyDelta).toEqual({
      type: 'DELTA_BATCH',
      packetsBase64: '',
      byteLength: 0,
      eventCount: 0,
    });
  });

  test('re-pushing an already stored event is idempotent and does not rebroadcast duplicates', async () => {
    const relay = spawnRelay();
    const clientA = await openClient(relay.url);
    const clientB = await openClient(relay.url);

    clientA.send(makePushMessage('crew-101', [DEMO_EVENT_1_GPZ_DOWN]));
    await clientA.nextMessage(); // RELAY_ACK
    await clientB.nextMessage(); // DELTA_BATCH

    // Duplicate push from clientA
    clientA.send(makePushMessage('crew-101', [DEMO_EVENT_1_GPZ_DOWN]));
    const dupAck = await clientA.nextMessage();
    expect(dupAck).toEqual({
      type: 'RELAY_ACK',
      acceptedEventIds: [DEMO_EVENT_1_GPZ_DOWN.eventId],
      totalStoredEvents: 1,
    });

    // Peer must NOT receive a duplicate broadcast
    await clientB.expectNoMessage();
  });
});

describe('BREAKER On-Premise Relay — CRC-32 & Malformed Payload Rejection', () => {
  test('rejects 1-bit corrupted CRC-32 frame without inserting or broadcasting, keeping socket open', async () => {
    const relay = spawnRelay();
    const sender = await openClient(relay.url);
    const peer = await openClient(relay.url);

    const corrupted = new Uint8Array(encodeBatchToBytes([DEMO_EVENT_1_GPZ_DOWN]));
    corrupted[5] = (corrupted[5] ?? 0) ^ 0x01; // Flip 1 bit -> CRC-32 mismatch!

    sender.send({
      type: 'PUSH_BINARY_DELTAS',
      clientId: 'crew-corrupt',
      packetsBase64: toBase64(corrupted),
      byteLength: corrupted.byteLength,
    });

    const rejectAck = await sender.nextMessage();
    expect(rejectAck).toEqual({
      type: 'RELAY_ACK',
      acceptedEventIds: [],
      totalStoredEvents: 0,
    });
    await peer.expectNoMessage();

    // Socket remains healthy and accepts a subsequent valid push
    sender.send(makePushMessage('crew-corrupt', [DEMO_EVENT_1_GPZ_DOWN]));
    const okAck = await sender.nextMessage();
    expect(okAck).toEqual({
      type: 'RELAY_ACK',
      acceptedEventIds: [DEMO_EVENT_1_GPZ_DOWN.eventId],
      totalStoredEvents: 1,
    });
    const peerBatch = await peer.nextMessage();
    expect(peerBatch.type).toBe('DELTA_BATCH');
  });

  test('rejects mismatched byteLength, invalid Base64, non-28B multiple, and ignores invalid JSON', async () => {
    const relay = spawnRelay();
    const client = await openClient(relay.url);

    // Invalid JSON should not crash server or close socket
    client.ws.send('{not-valid-json');

    // Mismatched byteLength
    const validBytes = encodeBatchToBytes([DEMO_EVENT_1_GPZ_DOWN]);
    client.send({
      type: 'PUSH_BINARY_DELTAS',
      clientId: 'c1',
      packetsBase64: toBase64(validBytes),
      byteLength: 56,
    });
    expect(await client.nextMessage()).toEqual({
      type: 'RELAY_ACK',
      acceptedEventIds: [],
      totalStoredEvents: 0,
    });

    // Non-multiple of 28 bytes
    client.send({
      type: 'PUSH_BINARY_DELTAS',
      clientId: 'c1',
      packetsBase64: toBase64(new Uint8Array(10)),
      byteLength: 10,
    });
    expect(await client.nextMessage()).toEqual({
      type: 'RELAY_ACK',
      acceptedEventIds: [],
      totalStoredEvents: 0,
    });

    // Invalid Base64 characters
    client.send({
      type: 'PUSH_BINARY_DELTAS',
      clientId: 'c1',
      packetsBase64: '!!!not-base64!!!',
      byteLength: 28,
    });
    expect(await client.nextMessage()).toEqual({
      type: 'RELAY_ACK',
      acceptedEventIds: [],
      totalStoredEvents: 0,
    });
  });
});

describe('BREAKER On-Premise Relay — HTTP Endpoints, CORS & SQLite Persistence', () => {
  test('serves GET /health, OPTIONS CORS preflight, and POST /reset', async () => {
    const relay = spawnRelay();
    const client = await openClient(relay.url);

    // CORS preflight
    const preflight = await fetch(`${relay.httpUrl}/health`, {
      method: 'OPTIONS',
    });
    expect(preflight.status).toBe(204);
    expect(preflight.headers.get('access-control-allow-origin')).toBe('*');

    // Push 2 events
    client.send(
      makePushMessage('crew-101', [
        DEMO_EVENT_1_GPZ_DOWN,
        DEMO_EVENT_2A_PUMP_OPTIMISTIC,
      ])
    );
    await client.nextMessage();

    // Check /health
    const healthRes = await fetch(`${relay.httpUrl}/health`);
    expect(healthRes.status).toBe(200);
    expect(healthRes.headers.get('access-control-allow-origin')).toBe('*');
    expect(await healthRes.json()).toEqual({ ok: true, totalStoredEvents: 2 });

    // POST /reset clears SQLite
    const resetRes = await fetch(`${relay.httpUrl}/reset`, { method: 'POST' });
    expect(resetRes.status).toBe(200);
    expect(await resetRes.json()).toEqual({ ok: true, totalStoredEvents: 0 });

    // Subsequent HELLO_SYNC sees 0 events
    client.send({
      type: 'HELLO_SYNC',
      clientId: 'hq',
      role: 'HQ',
      knownEventIds: [],
    });
    expect(await client.nextMessage()).toEqual({
      type: 'DELTA_BATCH',
      packetsBase64: '',
      byteLength: 0,
      eventCount: 0,
    });
  });

  test('persists 28-byte events across relay restart using file-backed bun:sqlite', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'breaker-t06-'));
    tempDirs.push(dir);
    const dbFile = join(dir, 'relay.sqlite');

    const relay1 = spawnRelay(dbFile);
    const writer = await openClient(relay1.url);
    writer.send(makePushMessage('crew-101', DEMO_SCENARIO_EVENTS));
    expect(await writer.nextMessage()).toEqual({
      type: 'RELAY_ACK',
      acceptedEventIds: DEMO_SCENARIO_EVENTS.map((e) => e.eventId),
      totalStoredEvents: 3,
    });
    writer.close();
    relay1.stop();

    // Restart relay against the same SQLite file
    const relay2 = spawnRelay(dbFile);
    const reader = await openClient(relay2.url);
    reader.send({
      type: 'HELLO_SYNC',
      clientId: 'hq-rebooted',
      role: 'HQ',
      knownEventIds: [],
    });

    const batch = await reader.nextMessage();
    expect(batch.type).toBe('DELTA_BATCH');
    if (batch.type === 'DELTA_BATCH') {
      expect(batch.eventCount).toBe(3);
      expect(batch.byteLength).toBe(3 * PACKET_BYTE_LENGTH);
      expect(decodeBatchFromBytes(fromBase64(batch.packetsBase64))).toEqual([
        ...DEMO_SCENARIO_EVENTS,
      ]);
    }
  });
});

describe('BREAKER On-Premise Relay — Room Isolation (?room=)', () => {
  test('sanitizeRoom allows [a-zA-Z0-9_-]{1,32} and falls back to default on invalid input', () => {
    expect(sanitizeRoom('bhl')).toBe('bhl');
    expect(sanitizeRoom('room_A-2026')).toBe('room_A-2026');
    expect(sanitizeRoom('  demo-1  ')).toBe('demo-1');
    expect(sanitizeRoom(null)).toBe(DEFAULT_RELAY_ROOM);
    expect(sanitizeRoom(undefined)).toBe(DEFAULT_RELAY_ROOM);
    expect(sanitizeRoom('')).toBe(DEFAULT_RELAY_ROOM);
    expect(sanitizeRoom('bad/room')).toBe(DEFAULT_RELAY_ROOM);
    expect(sanitizeRoom('has space')).toBe(DEFAULT_RELAY_ROOM);
    expect(sanitizeRoom('a'.repeat(33))).toBe(DEFAULT_RELAY_ROOM);
  });

  test('isolates broadcasts, HELLO_SYNC, dedup keys, /health and POST /reset between room=a and room=b', async () => {
    const relay = spawnRelay();
    const a1 = await openClient(`${relay.url}/?room=a`);
    const a2 = await openClient(`${relay.url}/?room=a`);
    const b1 = await openClient(`${relay.url}/?room=b`);

    // 1) Push in room=a reaches a2, NEVER b1
    a1.send(makePushMessage('crew-a', [DEMO_EVENT_1_GPZ_DOWN, DEMO_EVENT_2A_PUMP_OPTIMISTIC]));
    expect(await a1.nextMessage()).toEqual({
      type: 'RELAY_ACK',
      acceptedEventIds: [
        DEMO_EVENT_1_GPZ_DOWN.eventId,
        DEMO_EVENT_2A_PUMP_OPTIMISTIC.eventId,
      ],
      totalStoredEvents: 2,
    });
    const broadcastA2 = await a2.nextMessage();
    expect(broadcastA2.type).toBe('DELTA_BATCH');
    if (broadcastA2.type === 'DELTA_BATCH') {
      expect(broadcastA2.eventCount).toBe(2);
    }
    await b1.expectNoMessage(80);

    // 2) HELLO_SYNC in room=b sees 0 events; room=a sees its 2 events
    b1.send({ type: 'HELLO_SYNC', clientId: 'hq-b', role: 'HQ', knownEventIds: [] });
    expect(await b1.nextMessage()).toEqual({
      type: 'DELTA_BATCH',
      packetsBase64: '',
      byteLength: 0,
      eventCount: 0,
    });

    // 3) Same eventId can be stored independently in room=b without colliding with room=a
    b1.send(makePushMessage('crew-b', [DEMO_EVENT_1_GPZ_DOWN]));
    expect(await b1.nextMessage()).toEqual({
      type: 'RELAY_ACK',
      acceptedEventIds: [DEMO_EVENT_1_GPZ_DOWN.eventId],
      totalStoredEvents: 1,
    });
    await a1.expectNoMessage(80);
    await a2.expectNoMessage(80);

    // 4) /health reports per-room totals
    expect(await (await fetch(`${relay.httpUrl}/health?room=a`)).json()).toEqual({
      ok: true,
      totalStoredEvents: 2,
    });
    expect(await (await fetch(`${relay.httpUrl}/health?room=b`)).json()).toEqual({
      ok: true,
      totalStoredEvents: 1,
    });
    expect(await (await fetch(`${relay.httpUrl}/health`)).json()).toEqual({
      ok: true,
      totalStoredEvents: 0,
    });

    // 5) POST /reset?room=a wipes ONLY room=a; room=b remains intact
    const resetA = await fetch(`${relay.httpUrl}/reset?room=a`, { method: 'POST' });
    expect(resetA.status).toBe(200);
    expect(await resetA.json()).toEqual({ ok: true, totalStoredEvents: 0 });

    a2.send({ type: 'HELLO_SYNC', clientId: 'hq-a', role: 'HQ', knownEventIds: [] });
    expect(await a2.nextMessage()).toEqual({
      type: 'DELTA_BATCH',
      packetsBase64: '',
      byteLength: 0,
      eventCount: 0,
    });

    const bLate = await openClient(`${relay.url}/?room=b`);
    bLate.send({ type: 'HELLO_SYNC', clientId: 'hq-b-late', role: 'HQ', knownEventIds: [] });
    const batchB = await bLate.nextMessage();
    expect(batchB.type).toBe('DELTA_BATCH');
    if (batchB.type === 'DELTA_BATCH') {
      expect(batchB.eventCount).toBe(1);
      expect(decodeBatchFromBytes(fromBase64(batchB.packetsBase64))).toEqual([
        DEMO_EVENT_1_GPZ_DOWN,
      ]);
    }
  });

  test('migrates legacy single-room events table into events_v2 under default room', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'breaker-legacy-'));
    tempDirs.push(dir);
    const dbFile = join(dir, 'relay.sqlite');

    // Seed legacy schema without room column
    const legacyDb = new Database(dbFile, { create: true });
    legacyDb.run(`
      CREATE TABLE events (
        event_id TEXT PRIMARY KEY,
        raw_bytes BLOB NOT NULL,
        created_at INTEGER NOT NULL
      );
    `);
    legacyDb
      .query('INSERT INTO events (event_id, raw_bytes, created_at) VALUES (?, ?, ?)')
      .run(
        DEMO_EVENT_1_GPZ_DOWN.eventId,
        encodeBatchToBytes([DEMO_EVENT_1_GPZ_DOWN]),
        Date.now()
      );
    legacyDb.close();

    const relay = spawnRelay(dbFile);
    const defaultClient = await openClient(relay.url);
    defaultClient.send({ type: 'HELLO_SYNC', clientId: 'hq-default', role: 'HQ', knownEventIds: [] });
    const defaultBatch = await defaultClient.nextMessage();
    expect(defaultBatch.type).toBe('DELTA_BATCH');
    if (defaultBatch.type === 'DELTA_BATCH') {
      expect(defaultBatch.eventCount).toBe(1);
      expect(decodeBatchFromBytes(fromBase64(defaultBatch.packetsBase64))).toEqual([
        DEMO_EVENT_1_GPZ_DOWN,
      ]);
    }

    const otherRoomClient = await openClient(`${relay.url}/?room=bhl`);
    otherRoomClient.send({ type: 'HELLO_SYNC', clientId: 'hq-bhl', role: 'HQ', knownEventIds: [] });
    expect(await otherRoomClient.nextMessage()).toEqual({
      type: 'DELTA_BATCH',
      packetsBase64: '',
      byteLength: 0,
      eventCount: 0,
    });
  });
});
