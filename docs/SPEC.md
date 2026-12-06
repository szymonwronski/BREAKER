# BREAKER — Functional Specification (`docs/SPEC.md`)

> Ground-truth acceptance criteria, mathematical rules, and exhaustive UI screen states for `/hq` and `/field`.

---

## 1. Core Domain Rules & Formulas

1. **Top-Level Resource Clause Evaluation (`src/engine/cascade.ts`):**
   * Each node has `0..k` `DependencyRule` clauses (`POWER`, `WATER`, `COMMS`, `HEAT`).
   * For a single clause `c`:
     * If `c.gate === 'OR'`: upstream supply fails when the **last** input fails: `t_upstream(c) = max_{u in c.inputs} t_fail(u)`.
     * If `c.gate === 'AND'`: upstream supply fails when the **first** input fails: `t_upstream(c) = min_{u in c.inputs} t_fail(u)`.
     * Clause failure minute: if `t_upstream(c) < ∞`, then `t_clause(c) = t_upstream(c) + effectiveBuffer(node, c.resource)`.
   * Node failure minute: `t_fail(node) = min_{c in node.dependencies} t_clause(c)` (or `0` if `effectiveStatus === 'DOWN'` without active timely intervention).
   * `degradesAtMinute`: earliest `t_upstream(c) < ∞` across clauses (marks transition from `UP` green to `BACKUP` ticking amber).
   * `effectiveBuffer(node, c.resource)` is the field-reported buffer only when the report carries one (`BACKUP` / `CRITICAL`, which also caps the node at that minute); an `UP` report carries **no** buffer, so `UP / 0m` and `UP / 360m` both keep the catalog `localBufferMinutes`. A `DOWN` report is `t_fail = 0` unless an asset restores it.
   * **Placed assets (one model for the map, the scrubber and the solver — `src/engine/failModel.ts`):** an asset of the bottleneck resource arriving at `eta` on a node that would fail at `t`:
     * `eta <= t` (on time): `t_fail' = t + addedBufferMinutes`.
     * `eta > t` (late): the node is **out on `[t, eta)`** (drawn `DOWN` on the scrubber), restored at `eta`, and runs on the asset until `min(eta + addedBufferMinutes, other clauses)`. A dependent rides through the gap only if `eta - t <= ` its own buffer for that resource; otherwise it fails at `t + buffer`.
     * Assets of a resource the node does not need are ignored. A node is lost iff its final `t_fail <= horizonMinutes`; `simulateCascade` and `findOptimalIntervention` agree on every node (differential fuzz test over 1 500 random DAGs in `src/engine/__tests__/cascade.test.ts`).
   * Dependency graphs must be acyclic: `validateAdministrativeInstance` rejects cycles at import, so the fixed-point evaluation is the unique least solution and is order-independent.
2. **Physical Intervention & ETA Feasibility (`src/engine/solver.ts`):**
   * An `EmergencyAsset` providing `R` with `addedBufferMinutes` and `etaMinutes` can only target node `N` if:
     1. `R === 'POWER' ? N.canReceiveMobileGenerator : N.canReceiveWaterTanker` is `true`, AND
     2. Either `t_fail_baseline(N) >= asset.etaMinutes` (arrives before local buffer dies) OR `N` is an intermediate pump/tower whose downstream critical dependents still have `t_fail_downstream >= asset.etaMinutes` (restoring pumping/power at `etaMinutes` before hospital tank empties!).
   * **Preventable Cascade Reduction %:** Computed over *downstream preventable damage* (nodes with `t_fail_baseline > 0` or restorable non-GPZ nodes) so an un-generator-able 110 kV GPZ at `T=0` does not artificially cap rescue percentage below 100%.
3. **Safety-First Pessimistic CRDT (`src/sync/crdt.ts`):**
   * Events per `nodeNumericId` form a causal DAG via `parentHash -> crc32`.
   * Let `L` be the set of causal leaf events (events whose `crc32` is not referenced as `parentHash` by any known event on the same node).
   * If `|L| === 1`: node state is `L[0]`, `dispute = null`.
   * If `|L| >= 2`: node has an **Unresolved Parallel Conflict** (`dispute != null`). Effective status is `argmax_{e in L} STATUS_SEVERITY[e.status]`, and effective buffer is `min_{e in L, e.status != UP} e.bufferMinutes` (an `UP` leaf carries no buffer — its `0` would otherwise invent a T+0 failure; when every leaf is `UP` the plain min applies). Active requests are the union of every leaf's request set.
   * Clicking **Resolve Conflict** in `/hq` emits a new `CONFLICT_RESOLVE` event referencing the chosen state and advancing the causal head so all peers converge upon sync.
4. **Static Paper Plan vs. Live Field Reality Drift (`useBreakerSync` / `/hq` UI — Zero Contract Edits):**
   * To prove visually why static municipal PDF binders fail under compound degraded reality, `/hq` contrasts each threatened node's live `failsAtMinute` against:
     1. **Siloed Single-Sector Assumption:** e.g., `Szpital Praski` power-only backup (`240 min` diesel) when blind to cross-sector water loss, AND
     2. **Catalog Baseline Forecast:** `simulateCascade` evaluated with *only* root `SUBSTATION_GPZ` faults at 100% nominal `localBufferMinutes` (ignoring field buffer drops like `Pompownia Praga` `18m -> 0m`).
   * Whenever `liveFailsAtMinute < catalogFailsAtMinute`, `/hq` renders a crossed-out **`~~PLAN PDF: T+65m~~ → REALIA: T+47m (-18m DRIFT)`** badge on the Triage Rail card.
5. **Request sets — several needs in one 28 B frame (`contracts/wireCodec.ts`):**
   * A facility may need a generator **and** water **and** a crew at once. `STATUS_REPORT` / `RESOURCE_REQUEST` carry the most urgent need in `requestedResource` (priority `MOBILE_GENERATOR > DIESEL_FUEL > WATER_TANKER > REPAIR_CREW`) and, only for two or more needs, the full set as a bitmask in `payloadMeta` (bit `i` = `REQUESTABLE_RESOURCES[i]`).
   * A single need keeps `payloadMeta = 0`, so those frames are byte-identical to earlier v1 frames. Readers ignore `payloadMeta` on other event types and when it has bits outside `0xF`. Each frame replaces the facility's whole set; `UP` clears it.
   * The 19-char radio code carries only the primary need; `/field` warns about it when a frame has more (the QR code carries the full set).

---

## 2. Acceptance Criteria (`AC-01` .. `AC-12`)

* **`AC-01` True Offline Reload:** After initial load of production build (`bun run build && bun run preview`), disabling network completely and pressing `F5` on `/hq` and `/field` renders full UI + Warsaw GeoJSON map with `0` failed requests.
* **`AC-02` Exact Warsaw Cascade Timers:** Marking `gpz-praga-polnoc` `DOWN` at `T=0` produces `pompownia-praga = T+18m`, `schron-osir-targowek = T+55m`, `szpital-praski-dializy = T+65m` (`bottleneckResource: 'WATER'`), and `lte-praga-centralna = T+82m` (`commsBlackoutHorizonMinute: 82`).
* **`AC-03` Timeline Scrubber & 60× Playback:** Dragging the scrubber across `0..240` min (or clicking `▶ PLAY 60×`) updates every node's visual state (`UP` → `BACKUP` → `DOWN`) and highlights the hatched `COMMS BLACKOUT ZONE` after `T+82m`.
* **`AC-04` Exact 28-Byte Binary Delta:** Creating any status report, resource request, or dispatch serializes to `Uint8Array` of length **exactly `28`** (`PACKET_BYTE_LENGTH`) and displays `28 B` (or `N × 28 B`) in the UI telemetry bar.
* **`AC-05` Pessimistic CRDT Conflict Detection:** Ingesting `DEMO_EVENT_2A_PUMP_OPTIMISTIC` (`40m`, clock `+5m`) and `DEMO_EVENT_2B_PUMP_DEAD_CONFLICT` (`0m`) in **either arrival order** produces the exact same `dispute` state, sets `Szpital Praski` failure to **`T+47m`** (not `T+87m`), and surfaces `⚠ 1 CRDT CONFLICT`.
* **`AC-06` Causal Conflict Resolution:** Resolving the dispute in `ConflictDrawer` clears the hazard badge, logs a 28-byte `CONFLICT_RESOLVE` delta, and syncs cleanly to `/field`.
* **`AC-07` Physical Realism Guard:** `BREAK CASCADE` never recommends placing a `MOBILE_GENERATOR` on a `SUBSTATION_GPZ` (`canReceiveMobileGenerator === false`).
* **`AC-08` Sub-20ms Optimal Cut-Set Plan:** Clicking `BREAK CASCADE` completes in `<20 ms` and recommends `Agregat #1 -> pompownia-praga` + `Agregat #2 -> lte-praga-centralna`, showing a hover counterfactual preview on the map before dispatch.
* **`AC-09` Closed-Loop Crew Dispatch:** Clicking `ZADYSPOJ` emits `DISPATCH_INTERVENTION` deltas, collapses red cascade paths to cyan/emerald on `/hq`, and displays an actionable `MISJA AKTYWNA` card on `/field`.
* **`AC-10` Multi-Transport Sync Parity:** Ingesting identical 28-byte frames via (a) Bun WebSocket relay, (b) `BroadcastChannel`, (c) static QR code, or (d) 19-char `BRK1-...` VHF radio code yields bit-identical reconciled state (idempotent set union by `eventId`).
* **`AC-11` Gloved-Hand OLED `/field` UX:** `/field` uses `#000000` background, minimum `56px` touch targets, zero free-text inputs for reporting, and 2 taps from node selection to queued 28-byte packet.
* **`AC-12` Deterministic Demo Reset & Topology Import:** Clicking `Reset Demo` clears `IndexedDB` events in `<50 ms`; clicking `Import GIS/JSON` validates and loads a custom `AdministrativeInstance` JSON offline.

---

## 3. Exhaustive Screen States

### A. `/hq` — Crisis Center Command Cockpit
1. **`NOMINAL_QUIET`:** All 22 nodes `UP` (muted emerald `#10B981`), dependency lines faint (`#1E293B`), Urgency Rail shows *"Brak aktywnych kaskad — tryb symulacji / gotowości 24/7"*, Comms Horizon shows `SAFE (>4h)`.
2. **`ACTIVE_CASCADE`:** Root node(s) red (`#EF4444`), downstream threatened arcs pulsing amber/red, radial countdown badges (`-18m`, `-65m`) next to threatened silhouettes, Urgency Rail sorted ascending by `failsAtMinute` (with crossed-out `PLAN PDF` vs `REALIA Z TERENU` drift badge whenever field reports degrade catalog buffers or cross-silo assumptions), Comms Blackout countdown ticking in top bar if `<240m`.
3. **`SCRUBBER_FUTURE_PREVIEW` (`evaluatedAtMinute > 0`):** Top banner border pulses amber (`PODGLĄD PRZYSZŁOŚCI: T + XX MIN [WRÓĆ DO TERAZ]`); nodes whose `failsAtMinute <= evaluatedAtMinute` render in failed state.
4. **`CONFLICT_DISPUTED`:** Top bar pill `⚠ N CRDT CONFLICT` glows amber/magenta; disputed node renders hazard ring; Urgency Rail shows pessimistic time alongside subtle `(optymistycznie: T+87m)` tag; clicking opens `ConflictDrawer`.
5. **`COUNTERFACTUAL_HOVER`:** Solver modal/card hovered → rescued cascade arcs render in dashed electric cyan (`#38BDF8`), rescued nodes show `+360m SAVED` pill, impact delta banner shows `URATOWANO: X SZPITALI · Y MIESZKAŃCÓW`.
6. **`INTERVENTION_DISPATCHED`:** Dispatched assets badged onto target nodes (`⚡ GEN #1 · ETA 14m`), mitigated cascade arcs calm to steady cyan/green.
7. **`INGEST_AIRGAP_MODAL`:** Split tab for **Webcam QR Scanner (`jsqr`)** + **19-char VHF Radio Code Input (`BRK1-N002-G000-90D5`)** with instant CRC-16 validation feedback.

### B. `/field` — Mobile Crew OLED Terminal
1. **`NODE_LIST_IDLE`:** Pure `#000000` OLED surface, crew selector (`Brygada #101 Energetyka` / `#102 MPWiK` / `#103 Patrol`), zone filter pills, high-contrast node cards sorted by proximity/criticality, top status strip (`ONLINE` vs `OFFLINE · N × 28 B W KOLEJCE`).
2. **`MISSION_ASSIGNED_BANNER`:** Pinned high-visibility cyan/emerald card at top when HQ dispatches an asset to this crew's zone, with 1-tap `[POTWIERDŹ PODPIĘCIE ZASOBU]`.
3. **`REPORT_BOTTOM_SHEET` (2-Tap Action):** Giant status buttons (`[AWARIA 0m]`, `[NA ZAPASIE]`, `[SPRAWNY]`), quick buffer presets (`0m`, `15m`, `30m`, `45m`, `90m`), and 1-tap resource request chips (`⚡ Agregat`, `⛽ Paliwo`, `💧 Woda`, `🔧 Ekipa`).
4. **`OUTBOX_QR_RADIO_MODAL`:** Renders crisp white-padded static QR code of all unsynced 28-byte packets + copyable/readable `BRK1-...` VHF voice-radio code for the latest urgent report.
