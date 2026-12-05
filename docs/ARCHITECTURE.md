# BREAKER — Architecture, Slice Map & File Ownership (`docs/ARCHITECTURE.md`)

---

## 1. System Topology & Security Boundary

```mermaid
flowchart LR
  subgraph FIELD["Field Devices (/field PWA · OLED #000000)"]
    F_UI["2-Tap Crew UI"] --> F_DB[("Dexie IndexedDB\n(Events + Outbox)")]
    F_DB --> F_CODEC["28 B Binary Codec\n+ 19-char VHF Code"]
  end

  subgraph TRANSPORTS["Graceful-Degradation Sync (NO Topology Sent!)"]
    T1["1. Fleeting 2G/LTE or HQ Wi-Fi\n(WebSocket binary frames)"]
    T2["2. Same-Laptop Demo\n(BroadcastChannel)"]
    T3["3. Total Blackout Air-Gap\n(1 Static QR / VHF Radio Code)"]
  end

  subgraph ONPREM["MCZK / PCZK On-Premise Boundary (Zero External Cloud)"]
    RELAY["Bun Sync Relay (server/relay.ts)\nbun:sqlite append-only events"]
    HQ_DB[("HQ Dexie IndexedDB\n+ Classified Topology")]
    CRDT["Safety-First Pessimistic CRDT\n(src/sync/crdt.ts)"]
    ENG["AND/OR Cascade Engine\n+ <1ms Cut-Set Solver\n(src/engine/)"]
    HQ_UI["HQ Tactical Cockpit (/hq)\nBundled warsaw.geojson SVG"]
  end

  F_CODEC --> T1 & T2 & T3
  T1 <--> RELAY <--> HQ_DB
  T2 <--> HQ_DB
  T3 --> HQ_DB
  HQ_DB --> CRDT --> ENG --> HQ_UI
  HQ_UI -- "28 B Dispatch / Resolve" --> HQ_DB
```

### Key Architectural Invariants
1. **Zero Cloud Calls:** Neither `/hq`, `/field`, nor `server/relay.ts` makes any outbound internet request. Classified feeder/pipe topology lives strictly inside the MCZK/PCZK instance (`contracts/sampleData.ts` + local `IndexedDB` overrides).
2. **Single Ingestion Funnel:** Whether bytes arrive from WebSocket, `BroadcastChannel`, webcam `jsqr`, or `decodeVoiceRadioCode()`, every transport calls **one** idempotent function: `ingestEvents(events: BreakerEvent[])`.
3. **Pure Deterministic Core:** `src/engine/cascade.ts`, `src/engine/solver.ts`, and `src/sync/crdt.ts` are **100% pure synchronous functions** `(topology, events, options) => result` with zero React or IndexedDB imports—making them trivially unit-testable and immune to async race bugs.

---

## 2. Vertical Slice Map

| Slice | Name | End-to-End Proof | Target Hour |
| :---: | :--- | :--- | :---: |
| **`S0`** | **Locked Contracts & Spike** | `contracts/` + `scripts/spike.ts` pass `tsc --noEmit` & benchmark (`DONE`). | Hour 0 |
| **`S1`** | **Pure Engine & Solver** | `cascade.ts` + `solver.ts` pass 100% unit tests against `DEMO_SCENARIO_EVENTS` (`T+18m`, `T+65m`, `T+82m`, `T+47m` conflict, `<1ms` cut-set). | Hour 3 |
| **`S2`** | **Local-First DB, CRDT & Transports** | `Dexie` event store + Pessimistic CRDT + `BroadcastChannel` + Bun WebSocket relay + QR/Radio helpers sync 28 B deltas across 2 tabs offline/online. | Hour 5 |
| **`S3`** | **HQ Command Cockpit (`/hq`)** | Offline `warsaw.geojson` SVG map, silhouette nodes, pulsing cascade arcs, `+4h` scrubber, Urgency Rail, `BREAK CASCADE` hover + dispatch, Conflict Drawer. | Hour 9 |
| **`S4`** | **Field Crew OLED PWA (`/field`) + Chaos** | `#000000` 2-tap status/request reporter, Active Mission card, static QR + VHF code modal, 1-click stage Chaos Simulator presets. | Hour 9 |
| **`S5`** | **Offline PWA Hardening & Rehearsal** | `vite-plugin-pwa` production build passes `F5` Wi-Fi-off test; full 3-minute `docs/DEMO.md` click path rehearsed 5× cleanly. | Hour 12 |

---

## 3. Strict File Ownership Map (ONE Owner Per File — Zero Merge Conflicts)

> **Rule for Humans & AI Agents:** Only the designated owner edits a file. Cross-boundary changes happen by importing from `contracts/index.ts` or requesting an interface addition from **Owner A (Lead/Engine)**.

| Path | Single Owner | Responsibility |
| :--- | :--- | :--- |
| `contracts/schema.ts`, `contracts/api.ts`, `contracts/index.ts` | **Agent / Eng 1 (Engine & Lead)** | Shared strict TypeScript contracts (**LOCKED** — additive changes only). |
| `contracts/sampleData.ts` | **Agent / Eng 1 (Engine & Lead)** | 22-node Warsaw topology, emergency fleet, demo storm scenario constants. |
| `contracts/wireCodec.ts` | **Agent / Eng 2 (Sync & CRDT)** | 28-byte `DataView` codec, CRC-32, 19-char `BRK1-...` VHF radio codec. |
| `src/engine/cascade.ts` | **Agent / Eng 1 (Engine & Lead)** | Pure `AND`/`OR` lag-time simulator, causal chain builder, Comms Blackout Horizon. |
| `src/engine/solver.ts` | **Agent / Eng 1 (Engine & Lead)** | Pruned `BREAK CASCADE` cut-set optimizer + ETA guard + counterfactual diff. |
| `src/engine/__tests__/cascade.test.ts`, `src/engine/__tests__/solver.test.ts` | **Agent / Eng 1 (Engine & Lead)** | Unit tests verifying `AC-02`, `AC-03`, `AC-07`, `AC-08`. |
| `src/sync/crdt.ts` | **Agent / Eng 2 (Sync & CRDT)** | Pure Pessimistic Safety-First CRDT reconciliation & `DisputedNodeState` builder. |
| `src/sync/db.ts` | **Agent / Eng 2 (Sync & CRDT)** | `Dexie.js` IndexedDB tables (`events`, `outbox`, `meta`) + reset/import. |
| `src/sync/__tests__/*` | **Agent / Eng 2 (Sync & CRDT)** | `crdt.test.ts`, `db.test.ts`, `transport.test.ts`, `qr.test.ts`, `hooks.test.ts`. |
| `src/sync/transport.ts` | **Agent / Eng 2 (Sync & CRDT)** | Unified sync engine (`WebSocket` + `BroadcastChannel` + simulated offline toggle). |
| `src/sync/qr.ts` | **Agent / Eng 2 (Sync & CRDT)** | Static QR DataURL generator (`qrcode`) + `<canvas>` frame decoder (`jsqr`). |
| `src/sync/useBreakerSync.ts` | **Agent / Eng 2 (Sync & CRDT)** | Single React hook exposing reconciled state, cascade result, actions & telemetry to UI! |
| `server/relay.ts`, `server/__tests__/relay.test.ts`, `server/tsconfig.json` | **Agent / Eng 2 (Sync & CRDT)** | Standalone `Bun.serve` WebSocket + `bun:sqlite` append-only delta relay (optional TLS for `wss://`). |
| `public/warsaw.geojson`, `scripts/build-warsaw-geojson.ts` | **Agent / Eng 3 (HQ Cockpit)** | Offline OSM-derived GeoJSON of Warsaw districts, Vistula, bridges, arterials (<200 KB) + its dev-time generator. |
| `src/hq/geoProjection.ts`, `src/hq/__tests__/geoProjection.test.ts` | **Agent / Eng 3 (HQ Cockpit)** | `d3-geo` Mercator projection + basemap parser/loader. |
| `src/store/useUiStore.ts` | **Agent / Eng 3 (HQ Cockpit)** | Client-only UI state (`scrubberMinute`, `isPlaying`, `hoveredPlan`, `selectedNodeId`, modals). |
| `src/hq/*` (`HQPage.tsx`, `WarsawMap.tsx`, `NodeMarker.tsx`, `TelemetryBar.tsx`, `FutureScrubber.tsx`, `TriageRail.tsx`, `ConflictDrawer.tsx`, `AirGapIngestModal.tsx`) | **Agent / Eng 3 (HQ Cockpit)** | Entire `/hq` tactical control-room interface (integrating Claude Design components). |
| `src/field/*` (`FieldPage.tsx`, `ReportSheet.tsx`, `MissionBanner.tsx`, `QrOutboxModal.tsx`, `ChaosToolbar.tsx`) | **Agent / Eng 4 (Field & PWA)** | Entire `/field` `#000000` OLED crew terminal + stage Chaos Simulator presets. |
| `src/App.tsx`, `src/main.tsx`, `src/index.css`, `vite.config.ts`, `src/__tests__/shell.test.tsx` | **Agent / Eng 4 (Field & PWA)** | Router shell (`/hq`, `/field`, `/` redirect) + `vite-plugin-pwa` offline pre-cache + HTTPS config. |
| `tsconfig*.json`, `scripts/spike.ts`, `src/__tests__/stabilization.test.ts`, `NOTES.md` | **Agent / Eng 1 (Engine & Lead)** | Build/typecheck projects, spike benchmark, T15 stabilization guards, issue backlog. |
