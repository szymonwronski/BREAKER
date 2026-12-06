/**
 * BREAKER — On-Premise Bun WebSocket + bun:sqlite 28-Byte Delta Relay
 * Owner: Agent 2 (Sync/CRDT)
 *
 * Zero-cloud, zero-native-addon sync relay running on the MCZK / PCZK local
 * server or laptop. Stores ONLY opaque 28-byte binary CRDT event packets —
 * classified municipal topology never leaves authorized HQ machines.
 */

import { readFileSync } from 'node:fs';
import { Database } from 'bun:sqlite';
import type { Server, ServerWebSocket } from 'bun';
import {
  PACKET_BYTE_LENGTH,
  decodeBatchFromBytes,
} from '../contracts/index.ts';
import type {
  RelayClientMessage,
  RelayServerMessage,
} from '../contracts/index.ts';

const RELAY_TOPIC = 'breaker-28b-deltas';

const CORS_HEADERS: Record<string, string> = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type',
};

interface RelaySocketData {
  clientId: string;
  role: 'HQ' | 'FIELD';
}

interface StoredEventRow {
  event_id: string;
  raw_bytes: Uint8Array;
}

interface CountRow {
  count: number;
}

export interface RelayTlsOptions {
  /** PEM-encoded certificate chain. */
  readonly cert: string;
  /** PEM-encoded private key. */
  readonly key: string;
}

export interface RelayServerOptions {
  readonly port?: number;
  readonly dbPath?: string;
  /** Serve `wss://` + `https://` (phones need a secure context). Defaults to `resolveTlsFromEnv()`. */
  readonly tls?: RelayTlsOptions | null;
}

/**
 * Reads `BREAKER_TLS_CERT` / `BREAKER_TLS_KEY` (PEM file paths). Both or neither must be set.
 */
export function resolveTlsFromEnv(
  env: Readonly<Record<string, string | undefined>> = process.env,
  readFile: (path: string) => string = (path) => readFileSync(path, 'utf8')
): RelayTlsOptions | null {
  const certPath = env.BREAKER_TLS_CERT;
  const keyPath = env.BREAKER_TLS_KEY;
  if (!certPath && !keyPath) return null;
  if (!certPath || !keyPath) {
    throw new Error('Set both BREAKER_TLS_CERT and BREAKER_TLS_KEY (PEM file paths) to enable wss://');
  }
  return { cert: readFile(certPath), key: readFile(keyPath) };
}

export function relayUrls(port: number, secure: boolean): { readonly url: string; readonly httpUrl: string } {
  return {
    url: `${secure ? 'wss' : 'ws'}://127.0.0.1:${port}`,
    httpUrl: `${secure ? 'https' : 'http'}://127.0.0.1:${port}`,
  };
}

export interface RelayServerHandle {
  readonly server: Server<RelaySocketData>;
  readonly port: number;
  readonly url: string;
  readonly httpUrl: string;
  readonly stop: () => void;
}

function bytesToBase64(bytes: Uint8Array): string {
  if (bytes.byteLength === 0) return '';
  return Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength).toString(
    'base64'
  );
}

function decodeStrictBase64(b64: string): Uint8Array | null {
  if (b64.length === 0) return new Uint8Array(0);
  if (b64.length % 4 !== 0 || !/^[A-Za-z0-9+/]*={0,2}$/.test(b64)) {
    return null;
  }
  const buf = Buffer.from(b64, 'base64');
  return new Uint8Array(buf.buffer, buf.byteOffset, buf.byteLength);
}

function concatFrames(frames: readonly Uint8Array[]): Uint8Array {
  const out = new Uint8Array(frames.length * PACKET_BYTE_LENGTH);
  for (let i = 0; i < frames.length; i++) {
    out.set(frames[i]!, i * PACKET_BYTE_LENGTH);
  }
  return out;
}

function sendMessage(
  ws: ServerWebSocket<RelaySocketData>,
  message: RelayServerMessage
): void {
  ws.send(JSON.stringify(message));
}

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      'Content-Type': 'application/json',
      ...CORS_HEADERS,
    },
  });
}

export function createRelayServer(
  options: RelayServerOptions = {}
): RelayServerHandle {
  const port = options.port ?? Number(process.env.PORT || 8787);
  const dbPath =
    options.dbPath ?? process.env.DB_PATH ?? 'breaker-relay.sqlite';
  const tls = options.tls === undefined ? resolveTlsFromEnv() : options.tls;

  const db = new Database(dbPath, { create: true });
  if (dbPath !== ':memory:') {
    db.run('PRAGMA journal_mode = WAL;');
  }
  db.run(`
    CREATE TABLE IF NOT EXISTS events (
      event_id TEXT PRIMARY KEY,
      raw_bytes BLOB NOT NULL,
      created_at INTEGER NOT NULL
    );
  `);

  const selectAllStmt = db.query<StoredEventRow, []>(
    'SELECT event_id, raw_bytes FROM events ORDER BY created_at ASC, rowid ASC'
  );
  const insertIgnoreStmt = db.query<null, [string, Uint8Array, number]>(
    'INSERT OR IGNORE INTO events (event_id, raw_bytes, created_at) VALUES (?, ?, ?)'
  );
  const countStmt = db.query<CountRow, []>(
    'SELECT COUNT(*) AS count FROM events'
  );
  const clearStmt = db.query<null, []>('DELETE FROM events');

  const getTotalStoredEvents = (): number => countStmt.get()?.count ?? 0;

  const insertBatchTx = db.transaction(
    (entries: readonly { eventId: string; frame: Uint8Array }[], nowMs: number) => {
      const newlyInserted: Uint8Array[] = [];
      for (const entry of entries) {
        const result = insertIgnoreStmt.run(entry.eventId, entry.frame, nowMs);
        if (result.changes > 0) {
          newlyInserted.push(entry.frame);
        }
      }
      return newlyInserted;
    }
  );

  const server = Bun.serve<RelaySocketData>({
    hostname: '0.0.0.0',
    port,
    ...(tls ? { tls: { cert: tls.cert, key: tls.key } } : {}),
    fetch(req, srv) {
      if (req.method === 'OPTIONS') {
        return new Response(null, { status: 204, headers: CORS_HEADERS });
      }

      if (req.headers.get('upgrade')?.toLowerCase() === 'websocket') {
        const upgraded = srv.upgrade(req, {
          data: { clientId: '', role: 'FIELD' },
        });
        if (upgraded) {
          return undefined;
        }
        return new Response('WebSocket upgrade failed', {
          status: 400,
          headers: CORS_HEADERS,
        });
      }

      const url = new URL(req.url);
      if (req.method === 'GET' && url.pathname === '/health') {
        return jsonResponse({
          ok: true,
          totalStoredEvents: getTotalStoredEvents(),
        });
      }

      if (req.method === 'POST' && url.pathname === '/reset') {
        clearStmt.run();
        return jsonResponse({
          ok: true,
          totalStoredEvents: 0,
        });
      }

      return new Response('Not Found', { status: 404, headers: CORS_HEADERS });
    },
    websocket: {
      open(ws) {
        ws.subscribe(RELAY_TOPIC);
      },
      close(ws) {
        ws.unsubscribe(RELAY_TOPIC);
      },
      message(ws, raw) {
        const text =
          typeof raw === 'string' ? raw : new TextDecoder().decode(raw);
        let parsed: unknown;
        try {
          parsed = JSON.parse(text);
        } catch {
          return;
        }

        if (typeof parsed !== 'object' || parsed === null || !('type' in parsed)) {
          return;
        }

        const msg = parsed as RelayClientMessage;

        if (msg.type === 'HELLO_SYNC') {
          if (typeof msg.clientId === 'string') {
            ws.data.clientId = msg.clientId;
          }
          if (msg.role === 'HQ' || msg.role === 'FIELD') {
            ws.data.role = msg.role;
          }

          const known = new Set<string>(
            Array.isArray(msg.knownEventIds) ? msg.knownEventIds : []
          );
          const missingFrames: Uint8Array[] = [];
          for (const row of selectAllStmt.all()) {
            if (!known.has(row.event_id)) {
              missingFrames.push(new Uint8Array(row.raw_bytes));
            }
          }

          const combined = concatFrames(missingFrames);
          sendMessage(ws, {
            type: 'DELTA_BATCH',
            packetsBase64: bytesToBase64(combined),
            byteLength: combined.byteLength,
            eventCount: missingFrames.length,
          });
          return;
        }

        if (msg.type === 'PUSH_BINARY_DELTAS') {
          const rejectPush = () => {
            sendMessage(ws, {
              type: 'RELAY_ACK',
              acceptedEventIds: [],
              totalStoredEvents: getTotalStoredEvents(),
            });
          };

          if (
            typeof msg.packetsBase64 !== 'string' ||
            typeof msg.byteLength !== 'number' ||
            !Number.isInteger(msg.byteLength) ||
            msg.byteLength < 0 ||
            msg.byteLength % PACKET_BYTE_LENGTH !== 0
          ) {
            rejectPush();
            return;
          }

          const rawBytes = decodeStrictBase64(msg.packetsBase64);
          if (rawBytes === null || rawBytes.byteLength !== msg.byteLength) {
            rejectPush();
            return;
          }

          let decoded;
          try {
            decoded = decodeBatchFromBytes(rawBytes);
          } catch {
            rejectPush();
            return;
          }

          const entries = decoded.map((ev, idx) => ({
            eventId: ev.eventId,
            frame: rawBytes.slice(
              idx * PACKET_BYTE_LENGTH,
              (idx + 1) * PACKET_BYTE_LENGTH
            ),
          }));

          const newlyInserted = insertBatchTx(entries, Date.now());

          sendMessage(ws, {
            type: 'RELAY_ACK',
            acceptedEventIds: decoded.map((ev) => ev.eventId),
            totalStoredEvents: getTotalStoredEvents(),
          });

          if (newlyInserted.length > 0) {
            const broadcastBytes = concatFrames(newlyInserted);
            const batchMsg: RelayServerMessage = {
              type: 'DELTA_BATCH',
              packetsBase64: bytesToBase64(broadcastBytes),
              byteLength: broadcastBytes.byteLength,
              eventCount: newlyInserted.length,
            };
            ws.publish(RELAY_TOPIC, JSON.stringify(batchMsg));
          }
        }
      },
    },
  });

  const boundPort = server.port ?? port;

  return {
    server,
    port: boundPort,
    ...relayUrls(boundPort, tls !== null),
    stop() {
      server.stop(true);
      db.close();
    },
  };
}

if (import.meta.main) {
  const handle = createRelayServer();
  console.log(`[BREAKER RELAY] Listening on ${handle.url} (HTTP ${handle.httpUrl})`);
}
