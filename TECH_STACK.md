# BREAKER — Technology Stack & Architecture Specification

> **Project:** BREAKER (Offline-First Cascading-Failure Predictor & Crisis Intervention Optimizer)  
> **Track:** BEST Hacking League 2026 — *Cyfrowa Tarcza: Systemy Odporne na Kryzys*  
> **Design Goal:** 100% TypeScript end-to-end, zero external cloud dependencies, single Bun toolchain on Windows/macOS/Linux (zero C++ `node-gyp` build friction), optimized for 4 AI-native engineers working in parallel over 24 hours.

---

## 1. Core Stack Overview

| Layer | Technology | Purpose & Resilience Justification |
| :--- | :--- | :--- |
| **Language** | **TypeScript 5.x** (strict mode) | Shared domain contracts (`Node`, `CRDTEvent`, `CascadeResult`, `InterventionPlan`) across engine, sync layer, UI, and local relay. |
| **Runtime & Package Manager** | **Bun 1.3+** | One binary for installs (`bun install`, text `bun.lock`), scripts (`bun run`), and the relay server. Runs `.ts` natively — no `tsx`/`ts-node` transpile step. |
| **Frontend Runtime & Build** | **Vite 7** + **React 19** | Pure client-side SPA (no SSR/RSC hydration failure modes when offline). Fast HMR and static bundle output. |
| **Offline PWA Engine** | **`vite-plugin-pwa`** (Workbox) | Pre-caches the entire app shell, fonts, local Warsaw GeoJSON map, and default topology graph so hard refresh (`F5`) works with zero internet (`0 network requests`). |
| **Routing** | **`react-router-dom`** (v7 / v6) | Clean split between `/hq` (Crisis Center Command Cockpit) and `/field` (OLED Mobile Crew Terminal). |
| **Styling & Design System** | **Tailwind CSS v4** (`@tailwindcss/vite`) | Swiss tactical control-room aesthetic (`#05070A` / `#000000` OLED dark themes, 1px structural borders, `tabular-nums` monospace timers). |
| **UI State** | **Zustand** | Lightweight client UI state for the `+4h` future scrubber, playback loop, hover counterfactual preview, chaos triggers, and conflict inspector drawer. |
| **Icons** | **`lucide-react`** | Crisp geometric vector icons (no emojis in production UI). |
| **Offline Vector Map** | **`d3-geo`** + **React SVG** + bundled `warsaw.geojson` (~200 KB) | Zero external map tile servers, zero WebGL context issues, 60 FPS animated directional cascade arcs (`stroke-dashoffset`), 100% offline inside the bundle. |
| **Local-First Database** | **`Dexie.js`** (`dexie` + `dexie-react-hooks`) | Structured `IndexedDB` wrapper with reactive `useLiveQuery`. Persists the append-only CRDT event log, unsynced outbox, topology overrides, and dispatches across restarts. |
| **Cascade Engine & Solver** | **Pure TypeScript** (zero runtime dependencies) | Deterministic `AND`/`OR` gate failure propagation with lag-time buffers, Comms Blackout Horizon forecasting, and `<20 ms` `BREAK CASCADE` cut-set intervention optimizer. |
| **Unit Testing** | **`bun test`** (Bun's built-in runner) + `@happy-dom/global-registrator` + `@testing-library/react` for `.tsx` | Zero extra runner; test files typecheck via `tsconfig.test.json` (`"types": ["bun"]`) so Bun globals never leak into DOM-typed `src/`. UI tests call `GlobalRegistrator.register()` then `await import(...)` React/RTL at module top level. Fast deterministic verification of cascade math, `AND`/`OR` edge cases, binary encode/decode roundtrips, and pessimistic CRDT conflict resolution. |
| **Binary Wire Protocol** | Native **`DataView` / `Uint8Array`** | Zero-dependency binary serialization packing each field report / resource request / dispatch into **~28 bytes** (10 events < 300 bytes). |
| **On-Premise Sync Relay** | **Bun** + built-in **`Bun.serve({ websocket })`** | Lightweight ~100-line on-premise HQ relay running directly on the crisis center server/laptop (LAN, hotspot, or intermittent 2G/LTE). Native WebSocket server with pub/sub topics — no `ws` dependency. Can also serve the built `dist/` so HQ is a single process. |
| **Relay Persistence** | Built-in **`bun:sqlite`** (WAL mode) or append-only **`events.jsonl`** | Single `events` append-only log with **zero native C++ compilation (`node-gyp`)** and zero Docker/cloud setup. Optional drop-in adapter for PostgreSQL (`Bun.sql`) in municipal server deployments. |
| **Same-Device Demo Sync** | Native **`BroadcastChannel` API** | Instant zero-server sync between `/hq` and `/field` browser tabs during local development and fallback testing. |
| **Air-Gap Transport (QR)** | **`qrcode`** + **`jsqr`** (on native `<video>` + `<canvas>`) | Encodes 1–10 unsynced binary deltas (<300 B) into **one static QR code** for total-blackout courier transfer; avoids React StrictMode camera crashes common in wrapper libraries. |
| **Voice-Radio Fallback** | Custom **Base32 / CRC-16 Radio Code** (pure TS) | Renders a *reduced* emergency event (`eventType`, `nodeId`, `status + resource`, `bufferMinutes`, CRC-16 ≈ 64–80 bits) as a ~16-char checksummed code (e.g., `BRK4-P012-D000-F9A2`) readable over VHF/TETRA radio or SMS when IP networks are dead. The full 28 B event (224 bits) would need ~45 Base32 chars, so HLC/`parentHash`/`crewId` are re-stamped by the HQ operator on entry. |

---

## 2. Explicit Technology Decisions & Guardrails

> Keep these rules pinned so all 4 engineers (and coding agents) stay completely aligned.

1. **Vite SPA over Next.js App Router:**  
   BREAKER must survive `F5` with Wi-Fi disabled on both `/hq` and `/field`. Static Vite + Workbox guarantees deterministic offline caching without SSR/RSC runtime dependencies.
2. **Local-First (`IndexedDB`) over Cloud DB:**  
   The browser's `IndexedDB` (`Dexie.js`) is the primary database. The HQ relay is strictly an **on-premise sync node** owned by the local Crisis Center (MCZK / PCZK)—never a third-party cloud service. Classified city topology stays on authorized HQ machines; only compact 28-byte event deltas traverse the network.
3. **Bun Everywhere, Zero Native C++ Addons:**  
   Bun is the only required runtime (`bun install`, `bun run dev`, `bun server/relay.ts`). Avoid `better-sqlite3` (`node-gyp` failures on Windows, and not loadable in Bun anyway) and `node:sqlite`. Use `bun:sqlite` or an append-only `events.jsonl` file with an in-memory `Map` index. (If PostgreSQL is later added, use `Bun.sql`.) Commit `bun.lock`; never commit `package-lock.json`.
4. **`d3-geo` SVG over MapLibre GL:**  
   Bundled GeoJSON rendered via `d3-geo` + SVG eliminates external tile requests, WebGL crashes, and style-spec mismatches while making animated cascading failure paths trivial in CSS/SVG.
5. **`jsqr` + Native `<video>` over `html5-qrcode`:**  
   Direct `navigator.mediaDevices.getUserMedia` + `<canvas>` + `jsqr` avoids double-mount camera lockups in React 19 `StrictMode`.
6. **Single-Project Modular Layout (No Complex Workspace Build Chains):**  
   Use one Vite + TypeScript repository with strict directory ownership instead of multi-package `tsconfig` project references (`composite: true`). Exception: `server/` gets its own small `tsconfig.json` with `"types": ["bun"]` so Bun globals don't leak into the DOM-typed `src/`.
7. **HTTPS on the LAN (Secure Context Required):**  
   Service workers (offline PWA) and `getUserMedia` (QR camera) only work on `https://` or `localhost`. A phone opening `http://192.168.x.x` will get **no offline cache and no camera**. `vite.config.ts` uses `@vitejs/plugin-basic-ssl` (self-signed HTTPS on all interfaces for `dev` and `preview`; accept the warning once per device), and the relay speaks `wss://` when `BREAKER_TLS_CERT` / `BREAKER_TLS_KEY` point at PEM files.

---

## 3. Repository Structure & 4-Engineer Ownership

```text
breaker/
├── contracts/                  # LOCKED shared contracts (schema, api, 28 B wireCodec, sampleData) — import via contracts/index.ts
├── public/
│   ├── warsaw.geojson          # Bundled offline OSM-derived basemap (~58 KB: Vistula, districts, bridges, arterials)
│   └── icons/                  # App icons from design/assets/app-icons (favicon, PWA)
├── scripts/
│   ├── spike.ts                # Algorithm spike benchmark (bun run spike)
│   └── build-warsaw-geojson.ts # Dev-time-only OSM -> warsaw.geojson generator
├── server/
│   ├── relay.ts                # Bun.serve WebSocket relay (bun:sqlite append-only), optional TLS for wss://
│   ├── __tests__/relay.test.ts
│   └── tsconfig.json           # "types": ["bun"]
├── src/
│   ├── engine/                 # [Engineer 1] Pure TS cascade simulator + BREAK CASCADE solver
│   │   ├── cascade.ts          # AND/OR gate propagation + lag-time buffers + Comms Blackout Horizon
│   │   ├── solver.ts           # Pruned optimal cut-set intervention search (<20 ms)
│   │   └── __tests__/          # cascade.test.ts, solver.test.ts
│   ├── sync/                   # [Engineer 2] Offline storage, CRDT & transports
│   │   ├── db.ts               # Dexie.js IndexedDB (events, outbox, meta)
│   │   ├── crdt.ts             # Pessimistic Safety-First CRDT merge, HLC, field/resolve event builders
│   │   ├── transport.ts        # Unified sync manager (WebSocket + BroadcastChannel + simulated offline)
│   │   ├── qr.ts               # Static QR encode/decode helpers (qrcode + jsqr) + VHF radio helpers
│   │   ├── useBreakerSync.ts   # Single headless React hook for the UI
│   │   └── __tests__/
│   ├── store/
│   │   └── useUiStore.ts       # Zustand UI state (scrubberMinute, isPlaying60x, drawers, hover preview)
│   ├── hq/                     # [Engineer 3] Crisis Center Command Cockpit (/hq)
│   │   ├── geoProjection.ts    # d3-geo Mercator projection + basemap parser/loader
│   │   ├── WarsawMap.tsx       # SVG map + NodeMarker.tsx geometric silhouettes + pulsing cascade arcs
│   │   ├── HQPage.tsx, TelemetryBar.tsx, FutureScrubber.tsx, TriageRail.tsx, ConflictDrawer.tsx, AirGapIngestModal.tsx
│   │   └── __tests__/
│   ├── field/                  # [Engineer 4] Mobile Crew Terminal (/field) + Demo Chaos Harness
│   │   ├── FieldPage.tsx, ReportSheet.tsx, MissionBanner.tsx, QrOutboxModal.tsx, ChaosToolbar.tsx
│   │   └── __tests__/
│   ├── __tests__/              # shell.test.tsx (T01), stabilization.test.ts (T15), demoFlow.test.ts (T14)
│   ├── App.tsx                 # React Router (/hq, /field, / -> /hq)
│   ├── index.css               # Tailwind v4 @theme design tokens
│   └── main.tsx
├── vite.config.ts              # React + Tailwind v4 + vite-plugin-pwa + self-signed HTTPS (basic-ssl)
├── tsconfig*.json              # app / node / test / scripts (+ server/tsconfig.json) — `bun run typecheck` = tsc -b
├── package.json
├── bun.lock
└── README.md                   # Required BHL project & technology documentation
```

---

## 4. Wire Format & Offline Data Budget

Every state change (`STATUS_REPORT`, `RESOURCE_REQUEST`, `DISPATCH_INTERVENTION`, `EDGE_OVERRIDE`, `CONFLICT_RESOLVE`) is serialized to **28 bytes** via `DataView`:

| Offset | Field | Type | Size | Notes |
| :---: | :--- | :--- | :---: | :--- |
| `0` | `version + eventType` | `uint8` | `1 B` | 4-bit protocol version + 4-bit event type |
| `1` | `nodeId` | `uint16` | `2 B` | Supports up to 65,535 infrastructure nodes |
| `3` | `status + resourceFlag` | `uint8` | `1 B` | `UP / BACKUP / CRITICAL / DOWN` + requested resource (`GEN / FUEL / WATER / CREW`) |
| `4` | `bufferMinutes` | `uint16` | `2 B` | Remaining backup/fuel/water minutes (`0–65535`) |
| `6` | `hlcTimestamp` | `uint48` | `6 B` | Hybrid Logical Clock epoch ms + logical counter (NTP-independent) |
| `12` | `crewId` | `uint16` | `2 B` | Authorized unit / dispatcher ID |
| `14` | `parentHash` | `uint32` | `4 B` | Causal parent hash for deterministic parallel-conflict detection |
| `18` | `payloadMeta` | `uint32` | `4 B` | Target node/edge or intervention asset ID |
| `22` | `crc32 + tag` | `uint48` | `6 B` | Integrity check & compact sender tag |
| **Total** | | | **28 B** | **10 field events = 280 bytes (fits in 1 static QR code)** |

---

## 5. Quick Bootstrap Commands

```bash
# 1. Initialize Vite + React + TypeScript
bun create vite breaker --template react-ts
cd breaker

# 2. Install runtime dependencies
bun add react-router-dom zustand dexie dexie-react-hooks d3-geo lucide-react qrcode jsqr

# 3. Install dev & PWA dependencies
bun add -d tailwindcss @tailwindcss/vite vite-plugin-pwa @types/bun @types/d3-geo @types/qrcode \
  @happy-dom/global-registrator @testing-library/react @testing-library/dom
```

Suggested `package.json` scripts:

```json
"scripts": {
  "dev": "vite",
  "build": "tsc -b && vite build",
  "preview": "vite preview",
  "typecheck": "tsc -b",
  "test": "bun test",
  "relay": "bun --watch server/relay.ts"
}
```

### PWA Offline Verification Checklist (Before Pre-Eliminations)
- [ ] `vite-plugin-pwa` includes `globPatterns: ['**/*.{js,css,html,ico,png,svg,json,geojson,woff2}']`.
- [ ] `navigateFallback: 'index.html'` is set so `F5` on `/hq` and `/field` resolves offline.
- [ ] Build and serve production bundle over HTTPS (`bun run build && bun run preview`).
- [ ] Open `/hq` and `/field` once, disconnect Wi-Fi completely, press `F5` on both routes → **0 failed requests in DevTools Network tab**.
- [ ] Log a fault + resource request on `/field` while offline → verify `28 B` queued in `IndexedDB`.
- [ ] Sync via **WebSocket reconnect** AND via **1-frame QR scan** into `/hq` → verify **Pessimistic CRDT Conflict** triggers and recalculates cascade immediately.
