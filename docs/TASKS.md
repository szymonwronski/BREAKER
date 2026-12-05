# BREAKER — Concurrent AI-Agent Task Breakdown (`docs/TASKS.md`)

> **Workflow Strategy:**  
> * **Humans + Claude Design** own the **Design System & Visual Screen Layouts** (`design/README.md`, `design/tokens.css`, `design/hq/*`, `design/field/*`) so the UI looks bespoke and zero-slop. Runtime tokens live in `src/styles/brk-tokens.css` and primitives in `src/ui/`.
> * **AI Coding Agents** execute the modular tasks below across 3 waves (`T01`–`T16`, with `T15` stabilization folded into Wave 3), exposing clean headless TypeScript engines + a single `useBreakerSync()` hook that plugs straight into the UI screens with zero friction!
> * **Git & Testing Protocol for Every Task:** Each agent **MUST**:
>   1. Work on its dedicated branch (`feat/TXX-<slug>` — use `git worktree add ../breaker-TXX -b feat/TXX-<slug>` if running multiple agents on one machine), never committing directly to `main`.
>   2. Write real automated tests in its owned `*.test.ts(x)` file covering happy paths, edge cases, and `docs/SPEC.md` acceptance criteria.
>   3. Run **`bun test <owned-test-file>` AND `bun run typecheck` (`tsc -b`; a bare `tsc --noEmit` checks nothing) before every commit**, making regular atomic commits (`feat(TXX): ...`, `test(TXX): ...`) staging **only** owned files.

---

## Dependency Wave Map

```text
WAVE 1 (100% Parallel — Zero Cross-Dependencies, Read Only `contracts/`):
  ├── [T01] Bootstrap Vite + Bun + Tailwind v4 + PWA Shell
  ├── [T02] Pure Cascade Engine (`AND`/`OR` + Lag-Time + Comms Horizon) + Tests
  ├── [T03] Pruned `BREAK CASCADE` Cut-Set Optimizer + ETA Guard + Tests
  ├── [T04] Safety-First Pessimistic CRDT Reconciler + Clock-Skew Tests
  ├── [T05] Dexie IndexedDB Store + Topology JSON Import / Reset
  ├── [T06] On-Premise Bun WebSocket + `bun:sqlite` Delta Relay (`server/relay.ts`)
  └── [T07] Offline Warsaw Simplified Vector Basemap (`public/warsaw.geojson`) + Projection

GATE 1.5 (Completed / Remaining handoffs folded into Wave 3):
  └── [T15] Post-Wave-1 Stabilization (fixed core issues; remaining items completed in T10a/T10b/T11/T12a/T12b/T13/T14)

WAVE 2 + WAVE 3 FOUNDATION (Step 0 Gate):
  ├── [T16] UI Foundation (`src/ui/*` primitives, `@fontsource/*` offline fonts, `src/styles/brk-tokens.css`, `<BrkSprites/>`)
  ├── [T10a] Frozen `BreakerSync` Hook Contract, In-Memory Engine, `?step=0..9` Scenarios & `useUiStore()`
  ├── [T08] Multi-Transport Sync Manager (`WebSocket` + `BroadcastChannel` + Offline Sim)
  └── [T09] Air-Gap Codec UI Helpers (Static `qrcode` Generator + `jsqr` Webcam + VHF Code)

WAVE 3 (Parallel Provider & Screen Wiring — Plugs Into `src/ui/` & `useBreakerSync()`):
  ├── [T10b] Real Dexie + Multi-Transport `BreakerSync` Provider (`breaker-hq` / `breaker-field` isolation)
  ├── [T11] `/hq` Warsaw SVG Map Layer (`WarsawMap`, `NodeMarker`, `src/hq/map/*`, ODbL attribution)
  ├── [T12a] `/hq` Cockpit Shell (`HQPage`, `TelemetryBar`, `FutureScrubber`, `TriageRail`, `NodeInspector`)
  ├── [T12b] `/hq` Overlays (`ConflictDrawer`, `InterventionPlan`, `AirGapIngestModal`, `TopologyImportModal`)
  ├── [T13] `/field` OLED Mobile Terminal (`FieldPage`, `ReportSheet`, `MissionBanner`, `QrOutboxModal`, `ChaosToolbar`)
  └── [T14] Shell Swap, End-to-End `demoFlow.test.ts`, Offline PWA Audit (`F5` Wi-Fi Off), `README.md` & Docs Alignment
```

---

## Detailed Agent Task Specifications

### `T01` — Bootstrap Vite + React 19 + Tailwind v4 + Offline PWA Config
* **Wave:** 1 | **Branch:** `feat/T01-pwa-shell` | **Owner:** Agent 4 (Platform/PWA)
* **Files Owned:** `package.json`, `vite.config.ts`, `index.html`, `src/main.tsx`, `src/App.tsx`, `src/index.css`, `src/__tests__/shell.test.tsx`
* **Task:** Initialize Vite React-TS with Bun (`react-router-dom`, `zustand`, `dexie`, `dexie-react-hooks`, `d3-geo`, `lucide-react`, `qrcode`, `jsqr`, `@tailwindcss/vite`, `vite-plugin-pwa`). Configure routes `/hq`, `/field`, and `/` -> redirect `/hq`. Configure `vite-plugin-pwa` (`registerType: 'autoUpdate'`, `globPatterns: ['**/*.{js,css,html,ico,png,svg,json,geojson,woff2}']`). Define CSS custom properties from `docs/DESIGN.md` (removed since; recover with `git show 053a0ed^:docs/DESIGN.md`) in `src/index.css`.
* **Done When:** `bun test src/__tests__/shell.test.tsx` verifies route resolution (`/hq`, `/field`) AND `bun run build` generates `dist/sw.js` precaching `.geojson` assets.

---

### `T02` — Deterministic `AND`/`OR` Lag-Time Cascade Simulator
* **Wave:** 1 | **Branch:** `feat/T02-cascade-engine` | **Owner:** Agent 1 (Engine)
* **Files Owned:** `src/engine/cascade.ts`, `src/engine/__tests__/cascade.test.ts`
* **Inputs:** `AdministrativeInstance`, `CascadeSimulationInput` from `contracts/index.ts`.
* **Task:** Implement pure `simulateCascade(instance, input): CascadeSimulationResult`. Compute exact `degradesAtMinute`, `failsAtMinute`, `optimisticFailsAtMinute` (when a node or upstream has an active `DisputedNodeState`), `bottleneckResource`, `causalChain` (shortest failing upstream path), `statusAtScrubber` (`0..240`), `urgencyQueue`, and `commsBlackoutHorizonMinute` (earliest `TELECOM_LTE` failure). Support `hypotheticalPlacements` and `edgeOverrides`.
* **Done When:** `bun test src/engine/__tests__/cascade.test.ts` verifies `AC-02` & `AC-03` (`GPZ Praga DOWN` -> `Pompownia 18m`, `OSiR 55m`, `Szpital Praski 65m WATER`, `LTE Praga 82m`).

---

### `T03` — Pruned `BREAK CASCADE` Optimal Cut-Set Solver
* **Wave:** 1 | **Branch:** `feat/T03-cutset-solver` | **Owner:** Agent 1 (Engine)
* **Files Owned:** `src/engine/solver.ts`, `src/engine/__tests__/solver.test.ts`
* **Inputs:** `AdministrativeInstance`, `ReconciledNodeState`, `EmergencyAsset[]` from `contracts/index.ts`.
* **Task:** Implement pure `computeOptimalIntervention(instance, reconciledStates, assets, horizonMinutes): InterventionPlan`.
  * Enforce `canReceiveMobileGenerator` / `canReceiveWaterTanker` guards (`AC-07`).
  * Enforce spike pruning rule: only evaluate candidate nodes where `baselineForecast.failsAtMinute !== null && baselineForecast.failsAtMinute <= horizonMinutes`.
  * Check ETA feasibility (`arrivalMarginMinutes`, allowing intermediate pump/LTE restoration if downstream critical dependents still have buffer >= `etaMinutes`).
  * Compute `cascadeReductionPercent` over preventable downstream damage.
* **Done When:** Unit tests prove `<5 ms` runtime on Warsaw, zero GPZ generator placements, and exact optimal selection (`pompownia-praga` + `lte-praga-centralna`).

---

### `T04` — Safety-First Pessimistic CRDT Reconciler
* **Wave:** 1 | **Branch:** `feat/T04-pessimistic-crdt` | **Owner:** Agent 2 (Sync/CRDT)
* **Files Owned:** `src/sync/crdt.ts`, `src/sync/__tests__/crdt.test.ts`
* **Inputs:** `InfrastructureNode[]`, `BreakerEvent[]`, `STATUS_SEVERITY` from `contracts/index.ts`.
* **Task:** Implement pure, order-independent `reconcileEventLog(nodes, events): Record<string, ReconciledNodeState>` plus helper `createConflictResolveEvent(...)` and `createFieldEvent(...)` (wrapping `encodeEventToBytes` from `contracts/wireCodec.ts`). Detect concurrent causal forks via `parentHash -> crc32` leaf analysis; populate `DisputedNodeState` with pessimistic vs optimistic bounds (`AC-05`, `AC-06`).
* **Done When:** Property/permutation tests confirm ingesting `DEMO_SCENARIO_EVENTS` in all `3! = 6` permutations produces identical `ReconciledNodeState` with `pompownia-praga` disputed (`0m` pessimistic, `40m` optimistic).

---

### `T05` — Local-First `Dexie` IndexedDB Store & Topology Import
* **Wave:** 1 | **Branch:** `feat/T05-dexie-store` | **Owner:** Agent 2 (Sync/CRDT)
* **Files Owned:** `src/sync/db.ts`, `src/sync/__tests__/db.test.ts`
* **Inputs:** `BreakerEvent`, `AdministrativeInstance`, `WARSAW_MCZK_INSTANCE` from `contracts/index.ts`.
* **Task:** Define `BreakerDexieDb` (plus `fake-indexeddb` dev dependency for headless `bun test`) storing:
  1. `events` (`&eventId, nodeNumericId, [hlc.wallTimeMs+hlc.logicalCounter]`) + raw `bytes: Uint8Array`
  2. `outbox` (`&eventId, createdAtMs`) for unsynced local events
  3. `meta` (`key` -> custom imported `AdministrativeInstance` JSON or active `instanceId`)
  Implement idempotent `appendEvents(rawPacketsOrEvents)`, `getUnsyncedPackets()`, `markSynced(eventIds)`, `resetDemoEvents()` (`<50 ms`), and `importCustomTopologyJson(rawJson)` (`AC-12`).
* **Done When:** `bun test src/sync/__tests__/db.test.ts` passes idempotent duplicate-append, outbox lifecycle, `<50 ms` reset, and valid/invalid topology JSON import assertions.

---

### `T06` — On-Premise Bun WebSocket + `bun:sqlite` Delta Relay
* **Wave:** 1 | **Branch:** `feat/T06-bun-relay` | **Owner:** Agent 2 (Sync/CRDT)
* **Files Owned:** `server/relay.ts`, `server/__tests__/relay.test.ts`
* **Inputs:** `RelayClientMessage`, `RelayServerMessage`, `decodeBatchFromBytes`, `PACKET_BYTE_LENGTH` from `contracts/index.ts`.
* **Task:** Build a standalone `~90`-line `Bun.serve` WebSocket server (default port `8787`, CORS enabled, configurable port + `:memory:` SQLite option for tests) backed by `bun:sqlite` (`breaker-relay.sqlite`, single append-only table `events(event_id TEXT PRIMARY KEY, raw_bytes BLOB, created_at INTEGER)`).
  * On `HELLO_SYNC`: compare `knownEventIds` against SQLite and reply with a single `DELTA_BATCH` containing ONLY missing 28-byte frames.
  * On `PUSH_BINARY_DELTAS`: validate CRC-32 via `decodeBatchFromBytes`, insert new events idempotently, reply `RELAY_ACK`, and broadcast new 28-byte frames to all connected peers.
* **Done When:** `bun test server/__tests__/relay.test.ts` spins up an ephemeral relay, connects 2 WebSocket clients, verifies missing-only `DELTA_BATCH` sync, and confirms corrupted CRC-32 bytes are rejected.

---

### `T07` — Bundled Offline Warsaw Vector Basemap (`warsaw.geojson`) & SVG Projection
* **Wave:** 1 | **Branch:** `feat/T07-warsaw-geojson` | **Owner:** Agent 3 (HQ Geo/Viz)
* **Files Owned:** `public/warsaw.geojson`, `src/hq/geoProjection.ts`, `src/hq/__tests__/geoProjection.test.ts`
* **Task:** Generate/author a crisp, accurate offline GeoJSON (`<200 KB`) covering central/northern Warsaw (`lng: 20.94..21.10`, `lat: 52.19..52.32`):
  * Feature layer 1: `Vistula River` polygon + Żerań Canal
  * Feature layer 2: Key district polygons (`Śródmieście`, `Wola`, `Praga-Północ`, `Praga-Południe`, `Targówek`, `Żoliborz`)
  * Feature layer 3: Key Vistula bridges (`Gdański`, `Śląsko-Dąbrowski`, `Świętokrzyski`, `Poniatowskiego`, `Łazienkowski`) & main arterial lines.
  Write `createWarsawProjection(width, height, zoneFilter)` using `d3-geo` (`geoMercator().fitExtent(...)`) mapping all 22 `WARSAW_MCZK_INSTANCE` `(lng, lat)` nodes accurately onto SVG `(x, y)` coordinates.
* **Done When:** `bun test src/hq/__tests__/geoProjection.test.ts` asserts `warsaw.geojson` parses cleanly (`<250 KB`), all 22 nodes project inside viewport bounds, and Praga nodes have greater `x` than left-bank Śródmieście/Wola nodes across the Vistula.

---

### `T15` — Post-Wave-1 Stabilization Gate (Fix Every Open Issue in `NOTES.md`)
* **Wave:** Gate 1.5 *(depends on `T01`–`T07` ALL merged into `main`; blocks `T08`–`T10`)* | **Branch:** `feat/T15-stabilization` | **Owner:** Agent 1 (Lead) — coordinator-approved `contracts/` edits
* **Files Owned:** `NOTES.md`, `contracts/api.ts` *(comments only)*, `contracts/wireCodec.ts`, `scripts/spike.ts`, `tsconfig.json`, `server/tsconfig.json`, `tsconfig.scripts.json`, `vite.config.ts` + `package.json` + `bun.lock` *(HTTPS only)*, `server/relay.ts` *(`wss://` TLS option only — ownership handed over from completed `T06`)*, `AGENTS.md`, `TECH_STACK.md`, `docs/SPEC.md`, `docs/ARCHITECTURE.md`, `docs/TASKS.md`, `src/__tests__/stabilization.test.ts`
* **Pre-Flight (before any edit):**
  1. Confirm every Wave 1 branch is merged and `main` passes `bun test` + `bun run typecheck` (incl. `noUncheckedIndexedAccess`, `NOTES.md` §3.2). Delete merged branches and remove stale worktrees (`NOTES.md` §5).
  2. Re-read `NOTES.md` against the merged code — drop items Wave 1 already fixed (e.g. `T02` may already fail `CRITICAL` + `0m` at `T+0`) and add any new issues found.
  3. Get coordinator answers for the 3 open decisions below; record them in `NOTES.md`.
* **Open Decisions (ask, don't guess):**
  * `NOTES.md` §1.1 — map radio code `G` to `DOWN` in `wireCodec.ts` **(recommended)** vs. make `T02` treat `0m` buffer as immediate failure.
  * `NOTES.md` §3.6 — repoint `docs/DESIGN.md` references to `src/index.css` + `git show 053a0ed^:docs/DESIGN.md` **(recommended; the file was removed deliberately)** vs. restore it.
  * `NOTES.md` §2.7 — keep `EDGE_OVERRIDE` out of scope (document as such, **recommended**: not on the demo path) vs. define a `payloadMeta` bit packing.
* **Task — fix directly (on this branch):**
  * **Demo risks:** §1.1 radio `G` status per decision; §1.5 HTTPS for `bun run dev` / `bun run preview` (`@vitejs/plugin-basic-ssl` or local `mkcert` certs, no network fetch) + optional `tls` in `Bun.serve` so the relay speaks `wss://`.
  * **Contract docs (§2.1–§2.6):** rewrite the `contracts/api.ts` comments for dispatch `payloadMeta` packing, `CONFLICT_RESOLVE` chain semantics, which event types form the causal DAG, `activeRequests` lifetime, and `downstreamRiskDeltaMinutes` (= buffer delta). **No type/shape changes.** Align `scripts/spike.ts` `reconcileEvents` with SPEC §1.3 independent bounds (or comment why it differs).
  * **Tooling (§3.1, §3.3, §3.4):** add `server/tsconfig.json` (`"types": ["bun"]`) and `tsconfig.scripts.json` (covers `scripts/` + `contracts/`), reference both from root `tsconfig.json` so `bun run typecheck` checks `src/`, `server/`, `scripts/`, `contracts/`. Document the test typing convention + `.tsx` `GlobalRegistrator` pattern + "separate worktrees for concurrent `bun test`" in `AGENTS.md`.
  * **Docs drift (§3.6, §4.1–§4.4):** fix `TECH_STACK.md` repo tree + Vite version, `docs/ARCHITECTURE.md` file map & Dexie table names, reconcile the reset budget (`SPEC.md` AC-12 vs `T05`/`DEMO.md`), and the `docs/DESIGN.md` references per decision.
* **Task — hand off into downstream specs (edit this file, sections `T10`–`T14`):** items that need Wave 2/3 code get explicit bullets + "Done When" assertions in their owning task so nothing is lost:
  * `T10`: §1.2 radio-ingest `parentHash` policy, §1.3 `dispatchedAssetIds` → `hypotheticalPlacements`, §1.4 pass `DEFAULT_EMERGENCY_ASSETS` to `reconcileEventLog`, §4.5 single `ingestEvents(events)` funnel.
  * `T12`: §1.2 ConflictDrawer collapses identical competing leaves into one card.
  * `T12`/`T13` + `src/App.tsx` owner: §3.5 swap `HqPlaceholder`/`FieldPlaceholder` for real pages and update `shell.test.tsx`.
  * `T14`: radio-path demo-flow assertion (§1.1), dispatch-calms-cascade assertion (§1.3), phone-over-HTTPS offline `F5` check (§1.5).
* **Done When:** `bun test src/__tests__/stabilization.test.ts` asserts `decodeVoiceRadioCode('BRK1-N002-G000-90D5')` matches the chosen §1.1 status, and that `bun run typecheck` covers `server/` + `scripts/` + `contracts/` (root `tsconfig.json` references); full `bun test` + `bun run typecheck` + `bun run build` pass; `bun run preview` serves over `https://`; every `NOTES.md` item is marked **FIXED** (with commit hash) or **HANDED OFF → `TXX`**, with zero items left open.

---

### `T08` — Multi-Transport Sync Engine (`WebSocket` + `BroadcastChannel` + Offline Toggle)
* **Wave:** 2 *(depends on `T04`, `T05`, `T06`, `T15`)* | **Branch:** `feat/T08-sync-transport` | **Owner:** Agent 2 (Sync/CRDT)
* **Files Owned:** `src/sync/transport.ts`, `src/sync/__tests__/transport.test.ts`
* **Task:** Build `SyncTransportManager`:
  * Connects to `ws://<host>:8787` with automatic exponential reconnect AND bridges same-laptop tabs via `BroadcastChannel('breaker-28b-bus')`.
  * Supports an explicit **`simulatedOffline: boolean`** switch (plus `triggerTwoSecond2gBlip()` helper for Act I of `docs/DEMO.md`!) that hard-blocks WebSocket/`BroadcastChannel` egress so events queue visibly in `outbox` (`N × 28 B`) even when rehearsing on a single machine!
  * Tracks `lastSyncedByteCount` and `lastTransportUsed` for the top telemetry strip.
* **T15 handoffs (`NOTES.md`):**
  * §6.1 **[DEMO RISK]** `/hq` and `/field` share one IndexedDB per origin, so `simulatedOffline` cannot hide a queued `/field` report from `/hq`. Use one Dexie database per route (`new BreakerDexieDb('breaker-hq')` / `('breaker-field')`, passed as the last argument of the `db.ts` functions) so events cross tabs only through this transport; `resetDemo` must reach both.
* **Done When:** `bun test src/sync/__tests__/transport.test.ts` verifies `simulatedOffline: true` blocks egress and queues `28 B` frames in `outbox`, and `triggerTwoSecond2gBlip()` flushes exact missing bytes (`AC-10`).

---

### `T09` — Air-Gap QR Generator/Scanner & 19-Char VHF Radio Modal Logic
* **Wave:** 2 *(depends on `T05`, `T15`)* | **Branch:** `feat/T09-airgap-qr-radio` | **Owner:** Agent 2 (Sync/CRDT)
* **Files Owned:** `src/sync/qr.ts`, `src/sync/__tests__/qr.test.ts`
* **Inputs:** `encodeBatchToBytes`, `decodeBatchFromBytes`, `encodeVoiceRadioCode`, `decodeVoiceRadioCode` from `contracts/wireCodec.ts`.
* **Task:**
  * `generateOutboxQrDataUrl(events)`: packs unsynced `BreakerEvent[]` into raw bytes -> Base64 prefixed `BRK1:` -> high-contrast white-margined SVG/DataURL via `qrcode` (`errorCorrectionLevel: 'M'`).
  * `scanQrFromVideoFrame(videoEl, canvasEl)`: extracts frame via `jsqr` without React `StrictMode` camera lockups; properly stops `MediaStream` tracks on unmount.
  * Export clean helpers wrapping `encodeVoiceRadioCode` / `decodeVoiceRadioCode` with human-friendly Polish validation messages.
* **Done When:** `bun test src/sync/__tests__/qr.test.ts` encodes a 3-event (`84 B`) and 10-event (`280 B`) outbox into a real QR matrix, decodes pixels back via `jsqr`, and verifies `BRK1-N002-G000-90D5` + CRC-16 error rejection.

---

### `T16` (`S0-A`) — UI Foundation, Offline Fonts & Primitive Library
* **Wave:** 3 Gate (`S0-A`) | **Branch:** `feat/T16-ui-foundation` *(merged)*
* **Files Owned:** `src/index.css`, `src/styles/brk-tokens.css`, `src/ui/**`, `src/App.tsx` (`/lab` dev route), `package.json` + `bun.lock` (`@fontsource/{doto,geist,geist-mono}`), `src/ui/__tests__/primitives.test.tsx`
* **Task:** Bundle local `@fontsource` weights (Doto 700/900, Geist 400/500/600, Geist Mono 400/500), copy exact `design/tokens.css` values into `src/styles/brk-tokens.css` without Google Fonts imports, inline `<BrkSprites/>` symbols/patterns, and build props-only `src/ui/` primitives (`Switch`, `Brackets`, `Tag`, `Countdown`, `Runway`, `HospitalDualRing`, `StatusBadge`, `Panel`, `Card`, `ModalShell`, `Kbd`, `Shape`, `PixelIcon`).

---

### `T10a` (`S0-B`) — Frozen `BreakerSync` Hook Contract & In-Memory Engine
* **Wave:** 3 Gate (`S0-B`) | **Branch:** `feat/T10a-hook-contract` *(merged)*
* **Files Owned:** `src/sync/breakerSync.types.ts`, `src/sync/breakerCore.ts`, `src/sync/BreakerSyncProvider.tsx`, `src/sync/useBreakerSync.ts`, `src/sync/createBreakerSync.ts`, `src/sync/memoryBreakerSync.ts`, `src/sync/demoScenario.ts`, `src/store/useUiStore.ts`, `src/sync/__tests__/memorySync.test.ts`, `src/main.tsx`
* **Task:** Freeze the UI-to-logic seam (`BreakerSync`, `BreakerSyncActions`, `useUiStore`), implement `deriveBreakerState` (reconciler with `DEFAULT_EMERGENCY_ASSETS`, dispatched placements calming cascade, `catalogBaselineResult` drift, `previewResult`), and expose `?step=0..9` scenarios.

---

### `T10b` (`B`) — Real Dexie + Multi-Transport `BreakerSync` Provider
* **Wave:** 3 | **Branch:** `feat/T10b-real-provider` *(merged)*
* **Files Owned:** `src/sync/dexieBreakerSync.ts`, `src/sync/createBreakerSync.ts`, `src/sync/__tests__/hooks.test.ts`
* **Task:** Implement `BreakerSync` over per-route Dexie databases (`breaker-hq` / `breaker-field`, `NOTES.md` §6.1), T08 transports, and T09 QR/radio helpers; swap `createBreakerSync.ts` default to Dexie while retaining `?mem=1` and `?step=0..9` in-memory modes.

---

### `T10` — Unified Headless `useBreakerSync()` & `useUiStore()` Hooks *(Split into `T10a` + `T10b` above)*
* **Wave:** 2 *(depends on `T02`, `T03`, `T04`, `T08`, `T09`, `T15`)* | **Branch:** `feat/T10-headless-hooks` | **Owner:** Agent 2 + Agent 3
* **Files Owned:** `src/sync/useBreakerSync.ts` (Agent 2), `src/store/useUiStore.ts` (Agent 3), `src/sync/__tests__/hooks.test.ts` (Agent 2)
* **Task:** Expose a clean, strongly-typed React hook API so Claude Design UI components require **zero** inline business logic:
  * `useBreakerSync()` returns: `{ instance, events, reconciledStates, simulationResult, catalogBaselineResult, optimalPlan, conflicts, outboxEvents, telemetry, actions: { reportNodeStatus, requestResource, dispatchPlan, resolveConflict, ingestQrPayload, ingestRadioCode, setSimulatedOffline, trigger2gBlip, resetDemo, importTopologyJson } }` (where `catalogBaselineResult` runs `simulateCascade` on root GPZ faults with nominal `localBufferMinutes` so UI cards can display `PLAN PDF` vs `REALIA Z TERENU` drift with zero `contracts/` edits).
  * `useUiStore()` manages: `scrubberMinute (0..240)`, `isPlaying60x` (`requestAnimationFrame` / `100ms` interval advancing `1 sim min` per `16.6ms` = `60x` real-time!), `selectedZone`, `selectedNodeId`, `isHoveringIntervention`, `activeDrawer ('NONE' | 'CONFLICT' | 'AIRGAP_IN' | 'TOPOLOGY_IMPORT')`, `activeCrewId (101 | 102 | 103)`.
* **T15 handoffs (`NOTES.md`):**
  * §1.4 Pass the active fleet (`DEFAULT_EMERGENCY_ASSETS`) as the 3rd argument of `reconcileEventLog` so `dispatchedAssetIds` read `gen-mobilny-1`, not `asset-1`.
  * §1.3 **[DEMO RISK]** `dispatchPlan` emits one `DISPATCH_INTERVENTION` per placement (`createFieldEvent` + `encodeDispatchMeta(numericAssetId, etaMinutes)`), and `simulationResult` is computed with `hypotheticalPlacements` rebuilt from `dispatchedAssetIds` × the asset list (ETA from `decodeDispatchMeta`). Dispatches never change `overriddenBufferMinutes`, so without this the map stays red after `ZADYSPOJ`.
  * §4.5 Every transport (WebSocket, `BroadcastChannel`, QR, radio) calls one idempotent `ingestEvents(events)` funnel.
  * §1.2 `ingestRadioCode` keeps the decoder's `parentHash: 0` (re-stamping it with the head would silently supersede the patrol report and hide the Act II conflict).
  * §6.1 Use the per-route Dexie database from `T08`. §6.2 `importTopologyJson` must decide what happens to the existing log (recommended: `resetDemoEvents()`, since events key on `nodeNumericId`) and test it.
  * **Extra Done-When:** after `dispatchPlan` on the Act II state — via the QR frame **and** via `ingestRadioCode('BRK1-N002-G000-90D5')` — `simulationResult` has `szpital-praski-dializy.failsAtMinute === null` and `commsBlackoutHorizonMinute === null`.
* **Done When:** `bun test src/sync/__tests__/hooks.test.ts` verifies store/hook state transitions (`reportNodeStatus` -> updated `simulationResult` & `optimalPlan` -> `dispatchPlan` -> `resetDemo`) in `<10 ms`.

---

### `T11` — `/hq` Tactical Warsaw SVG Map & Geometric Silhouettes
* **Wave:** 3 *(depends on `T07`, `T10` + Claude Design styling)* | **Branch:** `feat/T11-hq-warsaw-map` | **Owner:** Agent 3 (HQ Cockpit)
* **Files Owned:** `src/hq/WarsawMap.tsx`, `src/hq/NodeMarker.tsx`, `src/hq/__tests__/WarsawMap.test.tsx`
* **Task:** Render the dark offline Warsaw vector map (`#05070A` canvas, `#0C192C` Vistula, district labels) + dependency edges + geometric SVG silhouettes (`HEXAGON`, `DIAMOND`, `TRIANGLE`, `SQUARE_CROSS`, `OCTAGON`, `CIRCLE_BOLT`):
  * Quiet `#1E293B` hairlines when nominal; animated directional pulsing red/amber `stroke-dashoffset` arcs along failing causal chains (`AC-02`).
  * Striped amber/magenta conflict ring when `node.dispute !== null`.
  * Dashed `#38BDF8` electric-cyan rescued path preview + `+360m` tags when `isHoveringIntervention` is true (`AC-08`).
* **T15 handoffs (`NOTES.md`):**
  * §7.1 Render `basemap.attribution` (`© OpenStreetMap contributors (ODbL)`) in a map corner (small `--text-muted` label) — required by the ODbL.
  * N2/N4 A rescued node keeps `statusAtScrubber: 'BACKUP'` (it runs on a generator) — paint it cyan `RESCUED`, not amber. Show the `SAVED` cyan state only when `rescuedByIntervention && failsAtMinute === null`; nodes that are merely delayed (`POZ Jagiellońska T+75m → T+95m`) keep a countdown with their new time.
* **Done When:** `bun test src/hq/__tests__/WarsawMap.test.tsx` verifies all 22 geometric markers, active cascade edge classes, conflict ring, and cyan rescued-arc state render with `0` network calls.

---

### `T12a` (`D1`) & `T12b` (`D2`) — `/hq` Cockpit Shell & Overlays *(Split from `T12`)*
* **`T12a` (Shell — `feat/T12a-hq-shell`, merged):** `src/hq/HQPage.tsx`, `src/hq/TelemetryBar.tsx`, `src/hq/FutureScrubber.tsx`, `src/hq/TriageRail.tsx`, `src/hq/NodeInspector.tsx`, `src/hq/__tests__/HQPage.test.tsx`.
* **`T12b` (Overlays — `feat/T12b-hq-overlays`, merged):** `src/hq/ConflictDrawer.tsx`, `src/hq/InterventionPlan.tsx`, `src/hq/AirGapIngestModal.tsx`, `src/hq/TopologyImportModal.tsx`, `src/hq/overlayCopy.ts`, `src/hq/__tests__/{conflictAndPlan,ingestModal,topologyImport}.test.tsx`.

### `T12` — `/hq` Cockpit Panels (`TelemetryBar`, `FutureScrubber`, `TriageRail`, `ConflictDrawer`, `AirGapIngestModal`) *(Split into `T12a` + `T12b` above)*
* **Wave:** 3 *(depends on `T10`, `T11` + Claude Design components)* | **Branch:** `feat/T12-hq-cockpit-panels` | **Owner:** Agent 3 (HQ Cockpit)
* **Files Owned:** `src/hq/HQPage.tsx`, `src/hq/TelemetryBar.tsx`, `src/hq/FutureScrubber.tsx`, `src/hq/TriageRail.tsx`, `src/hq/ConflictDrawer.tsx`, `src/hq/AirGapIngestModal.tsx`, `src/hq/__tests__/HQPage.test.tsx`
* **Task:** Wire your Claude Design `/hq` layouts to `useBreakerSync()` and `useUiStore()`:
  * Top 40px strip (`OFFLINE · 0 CLOUD`, `LAST DELTA: 28 B`, `COMMS WINDOW`, clickable `⚠ CRDT CONFLICT` pill, `[QR / RADIO IN]`).
  * Bottom `TERAZ -> +240m` scrubber with `▶ PLAY 60×` and hatched `COMMS BLACKOUT ZONE` past `commsBlackoutHorizonMinute`.
  * Right-hand Urgency Queue (displaying crossed-out `~~PLAN PDF~~` vs `REALIA Z TERENU` drift badges when live field buffers diverge from static catalog assumptions) + `⚡ BREAK CASCADE` button (hover preview + 1-click `ZADYSPOJ`).
  * `ConflictDrawer` showing Patrol `#103` (`40m` skewed clock) vs Basement `#102` (`0m` QR/Radio) + 1-click causal resolve (`AC-06`).
  * `AirGapIngestModal` supporting live webcam `jsqr` scan + 19-char `BRK1-...` radio code paste/type + instant demo preset fallback.
* **T15 handoffs (`NOTES.md`):**
  * §1.2 `ConflictDrawer`: collapse competing leaves with identical `(status, bufferMinutes, requestedResource)` into one card (the same basement report via QR **and** radio would otherwise show 3 cards).
  * N3 `urgencyQueue` starts with already-DOWN roots (`gpz-praga-polnoc`, `failsAtMinute: 0`). Show those in a separate `DOWN` strip; the countdown rail starts at the first future failure (`T+18m Pompownia`), matching `docs/DEMO.md`.
  * N1 Every HUD number (`PREVENTABLE CASCADE CUT`, people saved, hospitals) comes from `optimalPlan` — never hard-coded. `src/__tests__/stabilization.test.ts` pins the `docs/DEMO.md` narration to the computed values.
  * §3.5 With the `src/App.tsx` owner (Agent 4): replace `HqPlaceholder` with `HQPage` and update `src/__tests__/shell.test.tsx` (`data-testid="route-hq"`).
  * NOTES §9.4 After `ZADYSPOJ`, `optimalPlan.placements` can be empty (`cascadeReductionPercent: 0`): show `BRAK DALSZYCH DZIAŁAŃ — ZASOBY ZADYSPONOWANE`, not a 0 % plan card.
  * NOTES §9.5 The relay is opt-in: decide with `T13` whether `/hq` passes `defaultRelayUrl(location)` to `useBreakerSync` (AC-01 needs zero failed requests after an offline F5 when no relay runs).
* **Done When:** `bun test src/hq/__tests__/HQPage.test.tsx` verifies Urgency Queue ordering, `ConflictDrawer` resolution click, VHF radio code ingest, and `BREAK CASCADE` dispatch.

---

### `T13` — `/field` Gloved-Hand `#000000` OLED Crew Terminal & Chaos Toolbar
* **Wave:** 3 *(depends on `T10` + Claude Design `/field` components)* | **Branch:** `feat/T13-field-oled-terminal` | **Owner:** Agent 4 (Field & Demo)
* **Files Owned:** `src/field/FieldPage.tsx`, `src/field/ReportSheet.tsx`, `src/field/MissionBanner.tsx`, `src/field/QrOutboxModal.tsx`, `src/field/ChaosToolbar.tsx`, `src/field/__tests__/FieldPage.test.tsx`
* **Task:** Wire `/field` on pure `#000000` OLED background:
  * Crew selector (`#101 Energetyka`, `#102 MPWiK`, `#103 Patrol`), `ONLINE/OFFLINE` switch, `N × 28 B OUTBOX` badge.
  * Pinned `MISJA AKTYWNA` banner when HQ dispatches an asset, with 1-tap `[POTWIERDŹ PODPIĘCIE]` (`AC-09`).
  * 2-tap `ReportSheet` (`>= 56px` touch targets) for status + resource request chips (`⚡ Agregat`, `⛽ Paliwo`, `💧 Woda`, `🔧 Ekipa`) (`AC-11`).
  * `QrOutboxModal` rendering crisp static QR + 19-char `BRK1-...` VHF radio code.
  * Discreet `ChaosToolbar` (keyboard shortcut `Shift+C` or footer drawer) with 1-click stage presets: `[1. Burza GPZ Praga]`, `[2. Wstrzyknij Konflikt Pompowni]`, `[3. 2s Blip 2G]`, `[4. Reset Demo (Shift+R)]`.
* **T15 handoffs (`NOTES.md`):**
  * §3.5 With the `src/App.tsx` owner (Agent 4): replace `FieldPlaceholder` with `FieldPage` and update `src/__tests__/shell.test.tsx` (`data-testid="route-field"`).
  * The `[AWARIA · 0m] + [⚡ Agregat]` path produces `DOWN / 0m / MOBILE_GENERATOR`, and its radio code `BRK1-N002-G000-90D5` now decodes to the same `DOWN` status (`contracts/wireCodec.ts`).
* **Done When:** `bun test src/field/__tests__/FieldPage.test.tsx` verifies 2-tap fault + resource request queueing (`28 B`), `MISJA AKTYWNA` confirmation, and Chaos preset buttons.

---

### `T14` — Offline PWA Hardening, End-to-End Acceptance Suite & Final Polish
* **Wave:** 3 *(final gate after `T11`–`T13`)* | **Branch:** `feat/T14-e2e-pwa-polish` | **Owner:** Agent 1 + Agent 4
* **Files Owned:** `src/__tests__/demoFlow.test.ts`, `README.md`
* **Task:**
  * Write an automated integration test (`demoFlow.test.ts`) running every step of `docs/DEMO.md` programmatically against `crdt.ts` + `cascade.ts` + `solver.ts` + `wireCodec.ts` (`AC-02`..`AC-10`).
  * Build production PWA (`bun run build && bun run preview`), disable Wi-Fi, verify `F5` on `/hq` and `/field` (`0` failed requests, `AC-01`).
  * Finalize `README.md` screenshots & technology documentation required by BHL rules before the `11:45` presentation deadline.
* **T15 handoffs (`NOTES.md`):**
  * §1.1 / §1.3 `demoFlow.test.ts` covers Act II via the QR frame **and** the radio code, and asserts that `ZADYSPOJ` arrests the cascade on both paths (`src/__tests__/stabilization.test.ts` has the engine-level version).
  * §1.5 Rehearse `docs/DEMO.md` pre-stage step 0: phone loads `https://<laptop-LAN-IP>:4173/field` once (self-signed cert accepted), then Airplane Mode + `F5` with `0` failed requests.
  * §7.1 Credit OpenStreetMap (ODbL) in `README.md`.
  * NOTES §9.5 If the relay is used on stage, start `bun run relay` **before** opening `/hq` and `/field` (an outbox entry acknowledged by another tab never reaches a relay that starts later).
  * `demoFlow.test.ts` follows the stage order exactly: resolve the conflict (Click 6) **before** `BREAK CASCADE` and `ZADYSPOJ` (Clicks 7–8). `hooks.test.ts` dispatches first.
* **Done When:** `bun run typecheck`, `bun test`, and offline `F5` check all pass with zero warnings.
