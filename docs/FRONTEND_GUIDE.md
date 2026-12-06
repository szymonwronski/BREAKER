# BREAKER — Frontend Developer & UI Integration Guide (`docs/FRONTEND_GUIDE.md`)

> **Who this is for:** Any human frontend engineer or UI coding agent (`T11`, `T12`, `T13`) turning the Claude Design `/design` screens into live React components on `/hq` and `/field`.

---

## 1. Mental Model in 60 Seconds

BREAKER has **no REST API, no login screen, and no server-rendered pages**. Everything runs 100% locally in the browser:

1. **Two Routes (`src/App.tsx`):**
   * **`/hq` (`src/hq/HQPage.tsx`):** Desktop crisis command cockpit (`1440×900` zero-scroll layout) for MCZK / PCZK duty coordinators.
   * **`/field` (`src/field/FieldPage.tsx`):** Mobile OLED (`#000000`) 2-tap terminal (`390×844`) for utility crews & firefighters in basements/storms.
2. **All Math & Sync Already Exist Under `src/engine/` and `src/sync/`:**
   * You **never** calculate failure minutes, CRDT conflicts, binary bytes, or optimal generator placements inside `.tsx` components!
   * You read reactive state from **two hooks** (`useBreakerSync()` for domain/sync data + `useUiStore()` for pure UI view state) and trigger actions on button clicks.

```text
User Click in /hq or /field
   │
   ▼
actions.*() on useBreakerSync()   ──► Encodes 28-byte binary BreakerEvent (contracts/wireCodec.ts)
                                  ──► Saves to route's IndexedDB (src/sync/db.ts)
                                  ──► Sends over WebSocket / BroadcastChannel (or waits in Outbox if offline)
   │
   ▼
Dexie Live Query triggers automatically:
   events[] ──► reconcileEventLog() (src/sync/crdt.ts)
            ──► simulateCascade()   (src/engine/cascade.ts)
            ──► computeOptimalIntervention() (src/engine/solver.ts)
   │
   ▼
React UI re-renders in <2 ms with exact timers, conflicts, and rescue arcs!
```

---

## 2. Exact Already-Built Modules You Can Import Today

| Module | Exact Exports Already Implemented | What You Use It For |
| :--- | :--- | :--- |
| `contracts/index.ts` | `WARSAW_MCZK_INSTANCE`, `DEFAULT_EMERGENCY_ASSETS`, `DEMO_SCENARIO_EVENTS`, `PACKET_BYTE_LENGTH` (`28`), `encodeVoiceRadioCode`, `decodeVoiceRadioCode`, all TS types | Node metadata (`name`, `type`, `silhouette`, `canReceiveMobileGenerator`), demo presets, types. |
| `src/hq/geoProjection.ts` | `loadWarsawBasemap()`, `createWarsawProjection(width, height, zoneFilter, { nodes })` | Loads bundled `/warsaw.geojson` (`water`, `districts`, `bridges`, `arterials`, `attribution`) and projects `(lng, lat)` -> SVG `{ x, y }` + `path(feature)`! |
| `src/engine/cascade.ts` | `simulateCascade(instance, input)` | Returns `nodeForecasts`, sorted `urgencyQueue`, `commsBlackoutHorizonMinute`, `statusAtScrubber`. |
| `src/engine/solver.ts` | `computeOptimalIntervention(instance, reconciledStates, assets, horizon)`, `canAssetServeNode(asset, node)` | Computes the `<1 ms` `BREAK CASCADE` plan (`placements`, `cascadeReductionPercent`, `savedNodeIds`). |
| `src/sync/crdt.ts` | `reconcileEventLog(nodes, events, assets)`, `createFieldEvent(...)`, `createConflictResolveEvent(...)` | Order-independent Pessimistic CRDT state + `dispute` object per node. |
| `src/sync/db.ts` | `BreakerDexieDb`, `appendEvents`, `getUnsyncedPackets`, `resetDemoEvents`, `importCustomTopologyJson`, `getActiveInstance` | Local `IndexedDB` persistence, outbox byte queue, `<50 ms` demo reset, offline JSON topology import. |

---

## 3. Screen-by-Screen Interaction & State Map

### A. `/hq` — Command Cockpit (`src/hq/*`)

| UI Element | Data Source (`useBreakerSync` / `useUiStore`) | User Interaction -> Action Called |
| :--- | :--- | :--- |
| **Top Bar: Mode & Byte Badge** | `telemetry.simulatedOffline`, `telemetry.lastSyncedByteCount` (`28 B`) | Clicking `[ TRYB LOKALNY ]` toggles simulated offline if testing; shows `DELTA: 28 B` on sync. |
| **Top Bar: GSM Blackout Pill** | `simulationResult.commsBlackoutHorizonMinute` (`82` -> `null` when rescued) | Static/pulsing alert `ZANIK GSM · T+82m`; switches to cyan `GSM UTRZYMANE (>6H)` when previewing/dispatching rescue. |
| **Top Bar: Conflict Pill** | `conflicts` (nodes where `reconciledStates[id].dispute !== null`) | Hidden when `0` conflicts; shows `[ 1 KONFLIKT CRDT ]` with white diagonal stripes when `>0`. Clicking opens `ConflictDrawer` (`HQ · 2`). |
| **Top Bar: `[ ODBIERZ QR / RADIO ]`** | `uiStore.activeDrawer === 'AIRGAP_IN'` | Opens `AirGapIngestModal` (`HQ · 4`): webcam `jsqr` scanner + 4-box VHF code input (`BRK1-N002-G000-90D5`) -> calls `actions.ingestQrPayload()` or `actions.ingestRadioCode()`. |
| **Warsaw SVG Map (`WarsawMap.tsx`)** | `basemap` + `projection.nodePositions` + `simulationResult.nodeForecasts` + `previewResult` + `reconciledStates` | Click node -> selects node in `HQ · 0` Inspector (`selectedNodeId`). Renders dormant grey web when nominal, `#ff6b2c` stepped cascade vectors when failing, and `#5fd4f4` cyan cut-bars `||` + rescued vectors when previewing/dispatched. |
| **Right Rail: `HQ · 0` (Nominal)** | Shown when `simulationResult.urgencyQueue.length === 0` | Shows `DYŻUR 24/7` readiness + selected node's `AND / OR` dependency gates & buffers + `[ SYMULUJ AWARIĘ WĘZŁA ]` button + `[ IMPORT JSON ]` (`actions.validateTopologyJson` / `actions.importTopologyJson`). |
| **Right Rail: `HQ · 1` (`KOLEJKA KRYTYCZNA`)** | `simulationResult.urgencyQueue` + `catalogBaselineResult` (already sorted ascending by `failsAtMinute`!) | Renders right-aligned `Doto` `T+XXm` + 10-min pixel bar (`1 cell = 10 min`, `24 cells = 4h`) + drift vs static/silo assumption (`Plan stat.: 65m (-18m)`). Bottom button `[ SYMULUJ INTERWENCJĘ ]` toggles intervention plan view (`HQ · 3`). |
| **Right Rail: `HQ · 2` (`ConflictDrawer`)** | `reconciledStates[disputedNodeId].dispute` | Radio-select between competing leaves (collapsing identical `(status, buffer, req)` leaves); shows `PESYMISTYCZNY: T+47m` vs `OPTYMISTYCZNY: T+87m` (`forecast.optimisticFailsAtMinute`). Clicking `[ ZATWIERDŹ WYBRANY STAN · 28 B ]` calls `actions.resolveConflict(nodeId, chosenEventId)`. |
| **Right Rail: `HQ · 3` (`PLAN INTERWENCJI`)** | `optimalPlan` (`placements`, `cascadeReductionPercent`, `solverComputeTimeMs`) + `previewResult` | Hovering/opening sets `uiStore.isHoveringIntervention = true` (triggers live `#5fd4f4` cyan counterfactual preview on map!). Unsaved nodes (`failsAtMinute < 240` after plan, e.g. `Hala OSiR Targówek T+55m`) list under `POZA ZASIĘGIEM REZERWY`. Clicking `[ ZADYSPONUJ ZASOBY · 56 B ]` calls `actions.dispatchPlan(optimalPlan)`. |
| **Bottom Scrubber (`FutureScrubber.tsx`)** | `uiStore.scrubberMinute (0..240)`, `uiStore.isPlaying60x` | Dragging slider updates `evaluatedAtMinute` -> nodes flip visual state via `forecast.statusAtScrubber`. Clicking `[ ▶ 60× ]` advances `scrubberMinute` smoothly (`0 -> 240` in ~4–6s). Hatches region from `commsBlackoutHorizonMinute` to `240m`. When `scrubberMinute > 0`, show `[ ↩ WRÓĆ DO TERAZ ]`. |

---

### B. `/field` — Mobile Crew OLED Terminal (`src/field/*`)

| Screen / Modal | Data Source | User Interaction -> Action Called |
| :--- | :--- | :--- |
| **Top Header (All Frames)** | `uiStore.activeCrewId` (`101`, `102`, `103`), `outboxEvents.length` | Dropdown switches active crew ID; status pill shows `OFFLINE · N × 28 B` (or `ZSYNCHRONIZOWANO`). |
| **`Field · 0` Facility List** | `instance.nodes` filtered by `selectedZone` + `reconciledStates` + `dispatchedPlacements` | Tap any `64px` facility row -> opens `Field · 1` Report Sheet (`/field/node/:id`). Shows `PinnedMissionStrip` at top if `dispatchedPlacements` has an active unconfirmed mission. |
| **`Field · 1` Report Sheet** | Selected `InfrastructureNode` | Tap `[ AWARIA · 0m ]`, `[ NA ZAPASIE · 15m/30m/45m/90m ]`, or `[ SPRAWNY ]` -> calls `actions.reportNodeStatus(...)`; optional `ZAPOTRZEBOWANIE` tiles (`AGREGAT`, `PALIWO`, `CYSTERNA`, `EKIPA`) toggle independently (a facility can need several) -> calls `actions.reportNodeStatus({ ..., requestedResources })` with the current status kept (`SPRAWNY` clears all needs) -> coalesces into one `28 B` draft in `/field` `IndexedDB` immediately (request set: `docs/SPEC.md` §1.5). |
| **`Field · 2` Outbox QR / VHF Modal** | `outboxEvents` | Renders static QR (`generateOutboxQrDataUrl(outboxEvents)`) + 4-box `pickRadioCodeEvent` / `radioCodeForEvent` (`BRK1 | N002 | G000 | 90D5`). `[ OZNACZ JAKO ZSYNCHRONIZOWANE ]` calls `actions.markOutboxSynced()`. |
| **`Field · 3` Assigned Mission** | `dispatchedPlacements` targeting node in crew's zone | Shows `CEL`, `ZASÓB`, `ETA 14m`, `LIMIT 47m`, `MARŻA +33m`. Tapping `[ POTWIERDŹ PODPIĘCIE · 28 B ]` calls `actions.reportNodeStatus(..., status: 'UP', bufferMinutes: addedBufferMinutes)`. |
| **`ChaosToolbar` (`Shift + C`)** | Demo preset triggers | 1-click stage helpers: `[1: AWARIA GPZ]`, `[2: KONFLIKT #103/#102]`, `[3: BLIP 2G (2s)]`, `[4: TRYB OFFLINE]`, `[⇧R RESET]`. |

---

## 4. Visual Encoding Cheat-Sheet (Translating `/design` to React + SVG)

### 1. Locked Design Tokens (`src/styles/brk-tokens.css` & `src/index.css`)
`src/styles/brk-tokens.css` carries the **locked restrained palette** from `design/tokens.css` (without any remote font `@import`):
* Surfaces: `#0b0b0a` (`--brk-canvas` / `bg-canvas`), `#0f0f0e` (`--brk-map` / `bg-map`), `#000000` (`--brk-oled` / `bg-oled`), `#141413` (`--brk-panel` / `bg-panel`), `#1b1b19` (`--brk-card` / `bg-card`)
* Text & Borders: `#ecebe4` (`--brk-text` / `text-text`), `#b0afa6` (`--brk-text-2` / `text-text-2`), `#85847b` (`--brk-text-3` / `text-text-3`), `0px` border radius everywhere!
* **Strictly 3 Chromatic Accents:**
  * `#ff6b2c` (`--brk-alert`) — Warm Alert (`AWARIA` solid fill; `NA ZAPASIE` 50% Bayer SVG `<pattern>` dither)
  * `#5fd4f4` (`--brk-rescue`) — Rescue Cyan (`URATOWANY` preview, target brackets `[ ]`, cut-bars `||`, commit CTAs)
  * `#3552e8` (`--brk-water`) — **Vistula River Water ONLY** (horizontal pixel-scanline `<pattern>` fill on Vistula — **never** use `#3552e8` on UI borders!)
* **Conflict State:** Stark `#ecebe4` **white diagonal stripe SVG `<pattern>`** + split label `0 | 40m` (zero magenta!).
* **Fonts (Bundled Locally via `@fontsource/*` in `src/index.css` — NO Google Fonts `<link>`!):**
  * `Doto` (`700`/`900` weight via `@fontsource/doto`): big `T+47m` countdowns & `58.7%` KPIs only.
  * `Geist` (`400`/`500`/`600` via `@fontsource/geist`): Polish facility names & labels (`ą ć ę ł ń ó ś ź ż`).
  * `Geist Mono` (`400`/`500` via `@fontsource/geist-mono`, `tabular-nums`): `[ DELTA: 28 B ]`, timestamps, coordinates, `BRK1` boxes.

### 2. How to Render the Dual-Ring Hospital & `45°/90°` Cascade Vectors
* **`Szpital Praski` Dual Concentric Ring (`src/ui/HospitalDualRing.tsx`):**
  * Inspect `node.dependencies`: check `POWER` clause survival (`240m` -> healthy quiet/cyan inner ring) vs `WATER` clause survival (`65m -> 47m` -> `#ff6b2c` outer ring). When rescued (`rescuedByIntervention === true`), both rings turn `#5fd4f4` cyan!
* **`45°/90°` Stepped Cascade Vectors (`src/hq/map/octilinear.ts`):**
  * Given parent `SvgPoint (x1, y1)` and child `(x2, y2)` from the map layout/projection, build a crisp orthogonal/octilinear SVG `<path>` (`dx = x2 - x1`, `dy = y2 - y1`, bend at `45°` diagonal for `min(|dx|, |dy|)` then straight horizontal/vertical!).
* **10-Minute Pixel Runway Bars (`src/ui/Runway.tsx`):**
  * Every countdown bar has **`24` cells** (`24 × 10 min = 240 min = 4h`). Filled cells = `Math.ceil(failsAtMinute / 10)` in `#ff6b2c` (or `#5fd4f4` for ETA vs margin on `HQ · 3` / `Field · 3`).

---

## 5. Five Subtle Traps to Avoid (Must-Read!)

1. **Separate `IndexedDB` for `/hq` and `/field` on the Demo Laptop (`NOTES.md` §6.1):**
   * Because `/hq` and `/field` run on the same origin during a 1-laptop demo, sharing one `BreakerDexieDb('breaker')` would make `/hq` see `/field`'s "offline" report immediately before the 2G blip or QR scan!
   * Pass `'breaker-hq'` on `/hq` and `'breaker-field'` on `/field` (`resetDemo` clears both).
2. **Dispatched Assets Must Calm the Map (`NOTES.md` §1.3):**
   * Clicking `ZADYSPONUJ` stores `DISPATCH_INTERVENTION` events (`reconciledStates[id].dispatchedAssetIds`). Make sure `useBreakerSync()` converts active `dispatchedAssetIds` into `CascadeSimulationInput.hypotheticalPlacements` so the red cascade arcs actually turn `#3fc4f4` cyan and `ZANIK GSM` clears!
3. **ODbL Map Attribution (`NOTES.md` §7.1):**
   * Render `basemap.attribution` (`© OpenStreetMap contributors (ODbL)`) in tiny `--text-muted` text in the bottom-right corner of `WarsawMap.tsx`.
4. **Writing `.tsx` Tests for `bun test` (`NOTES.md` §3.3):**
   * Follow `src/__tests__/shell.test.tsx`: call `GlobalRegistrator.register()` **before** dynamic `await import('@testing-library/react')` at the top of `*.test.tsx` files.
5. **Preserve Route `data-testid`s (`NOTES.md` §3.5):**
   * Keep `data-testid="route-hq"` on the root element of `HQPage.tsx` and `data-testid="route-field"` on `FieldPage.tsx` (or update `src/__tests__/shell.test.tsx` when swapping them into `src/App.tsx`).
