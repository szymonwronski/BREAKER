# BREAKER — Open Issues Backlog (fix after Wave 1)

> Collected while implementing `T01` (merged) and `T04` (branch `feat/T04-pessimistic-crdt`).
> Each item lists **who must act** per `docs/ARCHITECTURE.md` ownership. Items touching `contracts/` need coordinator approval.
> Legend: **[DEMO RISK]** can break a click in `docs/DEMO.md` · **[INTEGRATION]** must be handled when wiring Wave 2 · **[DOCS]** documentation drift only.

---

## T15 Resolution Ledger (Post-Wave-1 Gate, 2026-12-05)

> Every item below is **FIXED** (commit on `feat/T15-stabilization`) or **HANDED OFF** (written into the owning task's spec in `docs/TASKS.md` as a "T15 handoffs" block). **Zero items remain open.** Regression guards live in `src/__tests__/stabilization.test.ts`.

**Coordinator decisions (2026-12-05):** §1.1 fix both engine and codec · N1 fix the narration, not the solver · §3.6 repoint references, keep `DESIGN.md` deleted · §1.5 `@vitejs/plugin-basic-ssl` · §2.7 `EDGE_OVERRIDE` out of scope (DEMO scope law) · §4.4 reset budget `<50 ms`.

| Item | Status | Where |
| :--- | :--- | :--- |
| 1.1 Radio `G` → `CRITICAL` | **FIXED** `a7c5769`. Worse than predicted: on the radio path the cascade engine did not rescue the pump after `ZADYSPOJ` (hospital stayed `T+47m`) while the solver claimed it saved it. `cascade.ts` now restores a `BACKUP`/`CRITICAL` node whose buffer runs out before an applicable asset's ETA exactly like `DOWN` (matches `solver.ts`'s late-placement model; covers field `BACKUP 0m` too), and radio `G` decodes to `DOWN`. | `src/engine/cascade.ts`, `contracts/wireCodec.ts` |
| 1.2 Radio reports are new leaves | **FIXED** `2ea6c51` (`T10a`), `e3ec3f0` (`T10b`), `896c12c` (`T12b`) — `ingestRadioCode` keeps `parentHash: 0`; `ConflictDrawer` collapses identical `(status, buffer, request)` leaves into one card | `src/sync/memoryBreakerSync.ts`, `src/sync/dexieBreakerSync.ts`, `src/hq/ConflictDrawer.tsx` |
| 1.3 Dispatch does not calm the cascade | **FIXED** `2ea6c51` (`T10a`), `e3ec3f0` (`T10b`), `ec19b4e` (`T14`) — `buildDispatchedPlacements` feeds committed assets into `simulateCascade`; verified end-to-end on both QR and VHF paths in `demoFlow.test.ts` | `src/sync/breakerCore.ts`, `src/__tests__/demoFlow.test.ts` |
| 1.4 Pass assets to the reconciler | **FIXED** `2ea6c51` (`T10a`) — `deriveBreakerState` passes `DEFAULT_EMERGENCY_ASSETS` as the 3rd arg of `reconcileEventLog` | `src/sync/breakerCore.ts` |
| 1.5 HTTPS for the phone | **FIXED** `7a871df` + `T14` — self-signed HTTPS on all interfaces for `dev`/`preview`; relay `wss://` via `BREAKER_TLS_CERT`/`BREAKER_TLS_KEY`; exact phone setup steps documented in `README.md` and `docs/DEMO.md` | `vite.config.ts`, `server/relay.ts`, `README.md` |
| 2.1–2.5 Contract comments | **FIXED** `57da39c` (comments only, no type changes) | `contracts/api.ts` |
| 2.6 Spike reconciler vs SPEC | **FIXED** `57da39c` (independent bounds; spike output unchanged) | `scripts/spike.ts` |
| 2.7 `EDGE_OVERRIDE` from the wire | **FIXED** `57da39c` — documented as out of scope | `contracts/api.ts` |
| 3.1 Typecheck coverage | **FIXED** — `server/` by `T06`; `scripts/` + `contracts/` by `tsconfig.scripts.json` in `918d9bb` | `tsconfig*.json` |
| 3.2 `noUncheckedIndexedAccess` rebases | **FIXED** — all Wave 1 branches merged green under the flag | — |
| 3.3 / 3.4 Test conventions, `public/` race | **FIXED** `918d9bb` — documented in `AGENTS.md`. Also found: `AGENTS.md` and the `TASKS.md` protocol prescribed `tsc --noEmit`, which checks nothing; now `bun run typecheck` (+ `pipefail` advice). | `AGENTS.md`, `docs/TASKS.md` |
| 3.5 App placeholders | **FIXED** `f02ea54` (`HQPage`), `2a18438` (`T14`) — `App.tsx` renders real `HQPage`, `FieldPage`, and `/field/node/:id`; `HQPage.tsx` mounts real `WarsawMap`, overlays, and `ChaosToolbar`; `shell.test.tsx` updated | `src/App.tsx`, `src/hq/HQPage.tsx`, `src/__tests__/shell.test.tsx` |
| 3.6 Deleted `DESIGN.md` references | **FIXED** `918d9bb` + `T14` — repointed to `design/README.md`, `design/tokens.css`, `src/styles/brk-tokens.css` | `AGENTS.md`, `docs/TASKS.md` |
| 4.1–4.3 Doc drift | **FIXED** `2647233` + `T14` — `docs/FRONTEND_GUIDE.md`, `docs/TASKS.md`, `docs/ARCHITECTURE.md` aligned to final Wave 3 code | `TECH_STACK.md`, `docs/` |
| 4.4 Reset budget | **FIXED** `2647233` — `SPEC.md` AC-12 now `<50 ms` | `docs/SPEC.md` |
| 4.5 `ingestEvents` funnel | **FIXED** `2ea6c51` (`T10a`), `e3ec3f0` (`T10b`) — every transport (WebSocket, BroadcastChannel, QR, radio) funnels through `ingestEvents` | `src/sync/memoryBreakerSync.ts`, `src/sync/dexieBreakerSync.ts` |
| 5 Housekeeping | **FIXED** — merged branches and worktrees removed | — |
| 6.1 Shared IndexedDB | **FIXED** `e3ec3f0` (`T10b`), verified in `ec19b4e` (`T14`) — separate `breaker-hq` and `breaker-field` databases; `resetDemo` wipes both | `src/sync/dexieBreakerSync.ts`, `src/sync/transport.ts` |
| 6.2 Topology import keeps events | **FIXED** `2ea6c51` (`T10a`), `e3ec3f0` (`T10b`) — `importTopologyJson` resets stale events after activating a validated topology | `src/sync/dexieBreakerSync.ts`, `src/sync/memoryBreakerSync.ts` |
| 7.1 ODbL attribution | **FIXED** `ce0e08b` (`T11`), `T14` — `© OpenStreetMap contributors (ODbL)` rendered on `/hq` map and credited in `README.md` | `src/hq/WarsawMap.tsx`, `README.md` |
| 7.2 Basemap regeneration | **FIXED** — script now typechecked by `bun run typecheck` (`918d9bb`); the manual `tsc` command in §7.2 is obsolete | — |
| 7.3 `szpital-kopernika` coordinates | **FIXED (verified, no change)** — OSM: "Warszawski Szpital dla Dzieci", ul. Mikołaja Kopernika, 138 m from the seeded point; the name refers to the street. (`szpital-praski-dializy` is ~430 m north of its OSM position, same bank — harmless.) | — |
| 8 Mentor critique | **FIXED** `2ea6c51` (`T10a`), `f02ea54` (`T12a`), `896c12c` (`T12b`) — `catalogBaselineResult` drives `DriftBadge` (`Plan stat.: 65m (-18m)`) in `TriageRail` and `ConflictDrawer` | `src/sync/breakerCore.ts`, `src/hq/TriageRail.tsx`, `src/hq/ConflictDrawer.tsx` |
| **N1** `DEMO.md` promised `86%` (solver: `58.7%`) and rescued `POZ Jagiellońska`/`Schron SP 50` (only delayed) | **FIXED** `2647233` — Act III narrates the computed values (`58.7% · 82,700 OSÓB · 2 SZPITALE`); `stabilization.test.ts` fails if narration and engine/solver ever diverge | `docs/DEMO.md` |
| **N2** Rescued nodes report `statusAtScrubber: 'BACKUP'` | **FIXED** `ce0e08b` (`T11`) — `mapModel.ts` paints rescued nodes cyan (`rescued`), not amber | `src/hq/map/mapModel.ts` |
| **N3** `urgencyQueue` starts with the DOWN GPZ at `T+0` | **FIXED** `f02ea54` (`T12a`) — `TriageRail` renders already-DOWN roots in `FailedStrip` (`PADŁO`) separate from future countdowns | `src/hq/TriageRail.tsx` |
| **N4** `rescuedByIntervention` is also `true` for merely delayed nodes | **FIXED** `ce0e08b` (`T11`) — `SAVED`/`6h+` cyan state shown only when `rescuedByIntervention && failsAtMinute === null`; delayed nodes keep updated countdowns (`T+95m`, `T+120m`) | `src/hq/map/mapModel.ts` |

---

## 1. Demo-path risks

### 1.1 [DEMO RISK] Radio code `G` decodes to `CRITICAL`, not `DOWN`
- **Where:** `contracts/wireCodec.ts` → `decodeVoiceRadioCode()` (`case 'G': status = 'CRITICAL'`).
- **Problem:** Act II (Click 5) ingests `BRK1-N002-G000-90D5` for the basement crew, which reported `DOWN · 0 min + GENERATOR`. Via radio, HQ gets `CRITICAL / 0 min`. The CRDT then reports pessimistic `CRITICAL/0m` instead of `DOWN/0m`.
- **Impact:** If `T02` does not treat `CRITICAL` + `0 min` buffer as failing at `T+0`, Szpital Praski will not jump to `T+47m` when the radio path is used.
- **Fix (pick one):** (a) contracts owner maps `G` to `DOWN` (the decoder already maps `R` to `DOWN`); or (b) `T02` treats `overriddenBufferMinutes === 0` as an immediate failure for any non-`UP` status. Add a `T14` demo-flow test for the radio path either way.
- **Owner:** contracts owner (Eng 2, `wireCodec.ts`) + `T02`.

### 1.2 [DEMO RISK] Radio-ingested events are always new parallel leaves
- **Where:** `decodeVoiceRadioCode()` stamps `parentHash: 0`, `actorId: 999`, `wallTimeMs: now`.
- **Problem:** The decoded event never equals the original QR frame (different `crc32`/`eventId`):
  - If HQ receives the same report via QR **and** radio, the pump has **3 leaves** (2A, 2B, radio) and needs a 2-event resolve chain. This works, but the drawer shows 3 cards.
  - Because `parentHash` is always `0`, any radio report on a node that already has history creates a dispute, even with no real conflict.
- **Note:** The demo *relies* on `parentHash: 0` to conflict with Patrol #103. Re-stamping `parentHash = latestHeadHash` in `T10` would silently supersede 2A, and the conflict pill would never appear.
- **Fix:** Decide the policy in `T10` (`ingestRadioCode`). Recommendation: keep `parentHash: 0`, and have the ConflictDrawer collapse leaves that carry identical `(status, bufferMinutes, requestedResource)` into one card.
- **Owner:** `T10` + `T12` (ConflictDrawer).

### 1.3 [INTEGRATION] Dispatch does not calm the cascade by itself (AC-09)
- **Decision taken in T04:** `DISPATCH_INTERVENTION` only fills `ReconciledNodeState.dispatchedAssetIds`. It does **not** boost `overriddenBufferMinutes` and is not part of the causal DAG.
- **Required:** `T10` must turn `dispatchedAssetIds` (plus `DEFAULT_EMERGENCY_ASSETS`) into `CascadeSimulationInput.hypotheticalPlacements` when calling `simulateCascade`. Otherwise the red arcs will not collapse after `ZADYSPOJ` (Click 8) and the `COMMS BLACKOUT` warning will not clear.
- **Owner:** `T10` (+ verify in `T14` `demoFlow.test.ts`).

### 1.4 [INTEGRATION] Pass assets to the reconciler
- `reconcileEventLog(nodes, events, assets?)` takes an optional third argument. Without it, dispatched assets show as `asset-1` instead of `gen-mobilny-1`. `T10` must pass `DEFAULT_EMERGENCY_ASSETS`.
- **Owner:** `T10`.

### 1.5 [DEMO RISK] No HTTPS setup for the physical phone
- `TECH_STACK.md` §2.7: service workers and `getUserMedia` require `https://` or `localhost`. The demo uses an **Airplane-Mode physical phone** on `/field` and the HQ webcam.
- No task covers `@vitejs/plugin-basic-ssl` / `mkcert` or a `wss://` relay. A phone opening `http://192.168.x.x` gets no offline cache, so AC-01 on the phone fails.
- **Fix:** Add HTTPS to `vite.config.ts` (preview + dev) and `wss://` support to `server/relay.ts`, or pre-load the phone over `localhost` via USB port forwarding.
- **Owner:** `vite.config.ts` owner (Agent 4) + `T06` + `T14`.

---

## 2. Contract gaps (decisions made in T04; document them in `contracts/api.ts`)

Behaviour is implemented and tested in `src/sync/crdt.ts`. The contract comments are silent or misleading, so other agents may assume something else.

| # | Topic | Contract today | Implemented decision |
| :-: | :--- | :--- | :--- |
| 2.1 | `DISPATCH_INTERVENTION.payloadMeta` | "numeric asset ID + ETA minutes" (packing unspecified) | `(numericAssetId << 16) \| etaMinutes`. Use `encodeDispatchMeta` / `decodeDispatchMeta` from `src/sync/crdt.ts`. |
| 2.2 | `CONFLICT_RESOLVE` | "`payloadMeta` = crc32 of losing branch" (only 1 loser fits) | `parentHash` = chosen leaf, `payloadMeta` = one loser. For N leaves, emit N−1 chained resolves (`createConflictResolveEvent`). Status/buffer/request are copied from the winner. |
| 2.3 | Which events form the causal DAG | Comment implies all events have causal `parentHash` | Only `STATUS_REPORT`, `RESOURCE_REQUEST`, `CONFLICT_RESOLVE`. Dispatch and edge overrides are side channels (otherwise a dispatch would silently close a dispute). |
| 2.4 | `activeRequests` lifetime | Unspecified | Requests from current causal leaves only. Resolves keep the winner's request, attributed to the original crew. |
| 2.5 | `downstreamRiskDeltaMinutes` | "Difference in downstream hospital/critical survival minutes" | `optimisticBuffer − pessimisticBuffer` (CRDT stays pure, no engine import). The exact downstream delta comes from `NodeCascadeForecast.optimisticFailsAtMinute` (`T02`). Either rename/re-document the field, or have `T10` overwrite it. |
| 2.6 | Dispute bounds | SPEC §1.3: severity and buffer bounds taken independently | Implemented per SPEC. **`scripts/spike.ts` differs**: it picks the single worst *event*, giving `DOWN/30` instead of `DOWN/10` for `DOWN/30` vs `BACKUP/10`. Update the spike or add a comment so nobody "fixes" crdt.ts back. |

### 2.7 [INTEGRATION] `EDGE_OVERRIDE` cannot be reconstructed from the wire
- `EdgeOverridePatch` needs `targetNodeId, upstreamNodeId, resource, gate, action, provenance`. The 28-byte event carries only the node, `payloadMeta` (upstream id) and status, so there is no room for resource/gate/action.
- Nothing derives `edgeOverrides` from events yet (the CRDT ignores `EDGE_OVERRIDE`). It is not on the demo path, so it can stay out of scope. Otherwise define a packing in `payloadMeta` (e.g. upstream uint16 + resource 2 bits + gate 1 bit + action 1 bit).
- **Owner:** contracts owner + `T10`.

---

## 3. Platform / tooling

### 3.1 [INTEGRATION] `server/` is not typechecked by `bun run typecheck`
- Root `tsconfig.json` references `tsconfig.app.json`, `tsconfig.node.json`, `tsconfig.test.json` only. `T06` must add `server/tsconfig.json` (`"types": ["bun"]`, per `TECH_STACK.md` §2.6) **and** a reference in root `tsconfig.json` (no owner: needs coordinator OK).
- Same for `scripts/spike.ts`: it is typechecked by nothing.
- `contracts/*.ts` are only typechecked transitively when something in `src/` imports them. They pass with `noUncheckedIndexedAccess` today, but nothing enforces it.

### 3.2 `noUncheckedIndexedAccess` is now ON
- Enabled in `tsconfig.app.json` / `tsconfig.node.json` (T01). Wave 1 branches created from the pre-T01 `main` will hit new type errors when rebased.

### 3.3 Test-file typing convention
- Tests live under `src/**/__tests__/` and are typechecked by `tsconfig.test.json` (`"types": ["bun", "vite/client"]`). They are excluded from `tsconfig.app.json` so Bun globals don't leak into DOM code.
- `.tsx` tests must call `GlobalRegistrator.register()` and then `await import(...)` React/Testing Library **at module top level** (RTL registers `beforeAll` on import). See `src/__tests__/shell.test.tsx`.

### 3.4 `shell.test.tsx` runs a real production build
- About 1 s on every `bun test`. While it runs, `vite-plugin-pwa`'s `pwaAssets` writes generated icons into `public/`; the test deletes them afterwards. Running `bun test` in two agents **in the same working tree** at once can race on `public/`, so use separate worktrees.

### 3.5 App shell placeholders
- `src/App.tsx` renders inline `HqPlaceholder` / `FieldPlaceholder`. When `T12` (`src/hq/HQPage.tsx`) and `T13` (`src/field/FieldPage.tsx`) land, the `App.tsx` owner (Agent 4) swaps them in. Update the `data-testid` assertions in `shell.test.tsx` accordingly.

### 3.6 `docs/DESIGN.md` was deleted (commit `053a0ed`) but is still referenced
- Referenced by `AGENTS.md` rule 6 and `docs/TASKS.md` (`T01`, `T11`, `T12`, `T13`). The tokens were recovered from git history into `src/index.css` (`@theme` utilities plus the original `--bg-canvas`-style aliases).
- **Fix:** restore the file, or point references at `src/index.css` and `git show 053a0ed^:docs/DESIGN.md` (silhouettes, typography scale, screen blueprints).

---

## 4. Documentation drift [DOCS]

| # | Where | Drift |
| :-: | :--- | :--- |
| 4.1 | `TECH_STACK.md` §3 repo tree | Lists `src/types.ts`, `src/data/warsawGraph.ts`, `src/sync/codec.ts`, `src/engine/engine.test.ts`, `src/store/useBreakerStore.ts`, `QrSyncModal.tsx`, `ChaosPanel.tsx`. Real or planned: `contracts/*`, `src/engine/__tests__/{cascade,solver}.test.ts`, `src/store/useUiStore.ts`, `QrOutboxModal.tsx`, `ChaosToolbar.tsx`. |
| 4.2 | `TECH_STACK.md` §1 | Says Vite 6; installed is Vite 7.3. |
| 4.3 | `docs/ARCHITECTURE.md` §3 | Lists `src/engine/__tests__/engine.test.ts` (TASKS uses `cascade.test.ts` + `solver.test.ts`), Dexie tables `outboxIds` / `customTopology` (TASKS T05: `outbox` / `meta`), and omits `src/hq/geoProjection.ts`, `src/hq/NodeMarker.tsx`, all `__tests__` files. |
| 4.4 | Reset timing | `docs/SPEC.md` AC-12 says `<100 ms`; `docs/TASKS.md` T05 and `docs/DEMO.md` say `<50 ms`. Pick one (T05 tests `<50 ms`). |
| 4.5 | `ARCHITECTURE.md` invariant 2 | Requires a single `ingestEvents(events)` funnel, but no task owns it explicitly. It belongs in `T10` `useBreakerSync()`. |

---

## 5. Repo housekeeping (current state)

- All Wave 1 branches are merged; the `T01`/`T04`/`T07`/docs local branches and the `../breaker-T04`, `../breaker-T07` worktrees were removed during `T15`.
- `feat/T15-stabilization`: worktree at `../breaker-T15`. Remove it after merging (`git worktree remove ../breaker-T15`).

---

## 6. Note from `T05` (for `T08` / `T10`)

> Found by reading the merged code; not reproduced in a real browser yet.

### 6.1 [DEMO RISK] `/hq` and `/field` tabs share one IndexedDB by default
- **Where:** `src/sync/db.ts` → `getBreakerDb()` and `new BreakerDexieDb()` both use the database name `breaker`.
- **Problem:** IndexedDB is shared per origin, so `/hq` and `/field` in the same browser (the demo laptop with its docked `/field` window) read and write the same `events` and `outbox` tables. A report queued "offline" on `/field` (Click 1) is therefore already readable on `/hq` before the 2G blip (Click 2), and Dexie `useLiveQuery` would show it at once. `T08`'s `simulatedOffline` only blocks `WebSocket` / `BroadcastChannel`, so it cannot prevent this.
- **Fix:** Give each route its own database, e.g. `new BreakerDexieDb('breaker-hq')` and `new BreakerDexieDb('breaker-field')`, and pass it as the last argument of the store functions (every function that touches the database accepts one, so `db.ts` needs no change). Events then cross tabs only through `T08` transports. Follow-ons: `resetDemo` must reach both databases, and an imported topology applies only to the database it was imported into.
- **Owner:** `T08` + `T10`.

### 6.2 [INTEGRATION] Importing a topology keeps the existing events
- **Where:** `src/sync/db.ts` → `importCustomTopologyJson()` / `clearCustomTopology()`.
- **Problem:** Events identify nodes only by `nodeNumericId`. After a topology swap, old events attach to whichever node now has that number, or to none.
- **Fix:** Decide in `T10` (`importTopologyJson`): call `resetDemoEvents()` after a swap, or keep the log deliberately.
- **Owner:** `T10`.

---

## 7. Added by `T07` (offline basemap)

### 7.1 [INTEGRATION] ODbL attribution must be visible
- `public/warsaw.geojson` is derived from OpenStreetMap (ODbL). Its top-level `attribution` field holds `© OpenStreetMap contributors (ODbL)`, and `parseWarsawBasemap()` exposes it as `basemap.attribution`.
- **Required:** `T11` renders it in a corner of the `/hq` map (small `--text-muted` label). `T14` credits OpenStreetMap in `README.md`.
- **Owner:** `T11` + `T14`.

### 7.2 Regenerating the basemap
- `bun run scripts/build-warsaw-geojson.ts [--cache <file>] [--refresh]`. This is the only dev-time network access (Overpass API). The public endpoint is often overloaded, so the script retries with exponential backoff. Do not put personal data (e.g. an email) in its User-Agent.
- The script is not covered by `bun run typecheck` until `T15` adds `tsconfig.scripts.json` (§3.1). Until then, check it with `bunx tsc --noEmit --strict --noUncheckedIndexedAccess --moduleResolution bundler --module ESNext --target ES2022 --allowImportingTsExtensions --skipLibCheck --types bun scripts/build-warsaw-geojson.ts`.

### 7.3 [DOCS] Verify `szpital-kopernika` coordinates
- `contracts/sampleData.ts` places it at `52.2375, 21.0212` (Powiśle, left bank, zone `SRODMIESCIE`). All T07 bank-side tests pass with this position.
- The real Szpital Dziecięcy im. M. Kopernika *may* be on the right bank (ul. Niekłańska, Saska Kępa). This is **unverified**. If confirmed, moving it changes its zone and the `DEMO.md` "cross-river pressure drop" story, so decide deliberately.
- **Owner:** contracts owner (via `T15`).

---

## 8. Mentor Critique Resolution: "Static Paper Plan vs. Compound Cross-Silo Reality"

- **Mentor pushback received:** *"Doesn't Warsaw already have static crisis plans written out minute-by-minute? Does this solve a real problem?"*
- **Resolution baked into `README.md`, `PRODUCT.md`, `DEMO.md`, `QA_DEFENSE.md` (`Q0`), `SPEC.md` (§1.4), and `TASKS.md` (`T10`, `T12`) — ZERO `contracts/` changes required:**
  1. **Thesis & Demo Hook:** Agree upfront that cities have static PDF binders for *1 textbook fault at 100% catalog buffers*, then show how **compound faults + degraded field buffers (`0m` vs `18m` UPS) + separate legal SCADA silos (Stoen ≠ MPWiK ≠ Private Telcos ≠ Hospitals)** break static binders in 5 minutes—especially across Poland's **380 county `PCZK` centers** (Kłodzko/Nysa 2024 flood lesson).
  2. **UI Proof (`HANDED OFF → T10 + T12`):** `T10` computes `catalogBaselineResult` alongside live `simulationResult` (pure function call, zero schema changes), and `T12` (`TriageRail.tsx`) renders a crossed-out `~~PLAN PDF: T+65m (240m agregat)~~ → REALIA: T+47m (-18m DRIFT)` badge whenever field reports diverge from static assumptions.

---

## 9. Wave 2 Verification (2026-12-05, after `T08` + `T09` + `T10` merged)

> Verified on a clean checkout of `origin/main` at `8405df6`. Checks: `bun test` 262/262, `tsc -b`, `eslint`, production build (precaches `warsaw.geojson`). File ownership respected: `T08` touched only `transport.ts` plus its test; `T10` only `useBreakerSync.ts`, `useUiStore.ts`, `hooks.test.ts`. No external URLs in `src/` or `server/`. All T15 handoffs for `T08` (§6.1) and `T10` (§1.2, §1.3, §1.4, §4.5, §6.1, §6.2, extra Done-When) are implemented.
>
> **End-to-end check:** the exact `docs/DEMO.md` click order (Act I → Act II → Click 6 resolve → Click 7 plan → Click 8 `ZADYSPOJ` → Click 9 +240) was run through `deriveBreakerState` on both the QR and the VHF radio path. All 20 narrated values match: 18/55/65/82/113 · T+47 (catalog T+65) · 28 B resolve · +33/+63 · 58.7 % · 82,700 · 2 hospitals · 56 B · hospital and LTE saved, blackout cleared · POZ T+95 / SP 50 T+120 · still rescued at +240. (`hooks.test.ts` dispatches *before* resolving; the stage order was covered by this check.)

| # | Finding | Status |
| :-: | :--- | :--- |
| 9.1 | **[DEMO RISK] Stale `optimalPlan` after dispatch.** `deriveBreakerState` removed dispatched assets from the fleet without telling the solver they were deployed, so after `ZADYSPOJ` the plan recommended "Cysterna → Szpital Praski, 11.5 %, blackout T+82" while the live forecast showed the hospital saved and no blackout. T12's always-visible BREAK CASCADE card would have shown this between Clicks 8 and 9. | **FIXED** `0fc962c`. Dispatched assets are now passed to `computeOptimalIntervention` as committed (`assignedToNodeId` + the dispatched ETA). The solver already supported this, so `solver.ts` is unchanged. After dispatch: no placements, `baselineCommsBlackoutMinute: null`, people at risk equal to the live forecast. Regression test in `hooks.test.ts`. |
| 9.2 | `docs/DEMO.md` Click 3 said `T+0m → T+120m` in 4 s; `useUiStore` plays 6 sim-min per 100 ms and stops at +240 (0 → 240 in 4 s). | **FIXED** `4e5cfb3`. Narration corrected, and `stabilization.test.ts` derives the duration from the store constants. |
| 9.3 | Transport restart after `stop()` (React StrictMode remount) was correct in code but untested. | **FIXED** `4e5cfb3`. New test in `transport.test.ts`. |
| 9.4 | **[INTEGRATION] Empty plan after dispatch.** Once everything rescuable is committed, `optimalPlan.placements` is `[]` and `cascadeReductionPercent` is `0`. | **FIXED** `f02ea54` (`T12a`) — `TriageRail` renders `BRAK DALSZYCH DZIAŁAŃ — ZASOBY ZADYSPONOWANE` (`data-component="NoFurtherActions"`). |
| 9.5 | **[INTEGRATION] Relay limits (documented in `transport.ts`).** (a) The relay is opt-in (`?relay=1`, `relayUrl: null` by default) so an offline F5 makes zero failed requests (AC-01). (b) An outbox entry is cleared by the first ACK from **any** peer, so a relay started *after* the tabs never receives events a tab already acknowledged. | **FIXED** `2ea6c51` (`createBreakerSync.ts` opt-in `?relay=1`) + `T14` (`README.md` documents starting `bun run relay` before opening `/hq` and `/field`). |

---

## 10. Wave 3 Final Integration Verification (`T14`)

- **Shell & Component Wiring:** `src/App.tsx` mounts real `HQPage` (`/hq`) and `FieldPage` (`/field`, `/field/node/:id`); `src/hq/HQPage.tsx` mounts real `WarsawMap`, `ConflictDrawer`, `InterventionPlan`, `AirGapIngestModal`, `TopologyImportModal`, and `ChaosToolbar` (`2a18438`).
- **End-to-End Demo Suite:** `src/__tests__/demoFlow.test.ts` (`ec19b4e`) runs Clicks 1–9 through the real per-route Dexie + BroadcastChannel provider on both QR and VHF radio (`BRK1-N002-G000-90D5`) paths in stage order (resolve before plan/dispatch), verifying all 20 narrated numbers, cascade calm, `/field` mission delivery + hookup confirmation, and `<50 ms` reset.
- **Offline PWA Build Audit:** `bun run build` emits `dist/sw.js` precaching 29 entries (`1162.52 KiB`), including `warsaw.geojson` and bundled `@fontsource/*` woff2 fonts with `0` external URLs. Browser rehearsal at `1920×1080` verified `?step=0..9` on `/hq` and `/field` with `0` console errors and `0` external/failed requests.
- **Minor UI notes observed during 1920×1080 rehearsal (non-blocking):**
  - On `/hq?step=0`, clicking `Symuluj awarię węzła` starts the cascade while keeping `NodeInspector` open until closed (normal `railViewOf` priority: inspector over queue).
  - `AirGapIngestModal` uses an intentional `800 ms` `CONFLICT_HANDOFF_MS` delay so operators can read the `CRC OK` confirmation badge before switching to `ConflictInspector`.
