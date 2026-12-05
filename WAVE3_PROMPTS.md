# BREAKER Wave 3: run sheet and prompts

Every prompt starts a fresh Claude Code session inside its own worktree. Paste the **common header** first, then the task block.

## 0. How to use this file

This file lives at the repo root (`WAVE3_PROMPTS.md`). You normally don't paste from it: in a fresh Claude Code session inside the task's worktree, type `/wave3-task <ID>` and the skill loads the common header plus that task's block. The step-by-step setup (installing the kit, worktrees, merge order) is in the BREAKER Wave 3 runbook doc.

| ID | Branch | Worktree | Port | Model | Starts |
| --- | --- | --- | --- | --- | --- |
| S0-A | feat/T16-ui-foundation | ../breaker-S0A | 5180 | Opus | now |
| S0-B | feat/T10a-hook-contract | ../breaker-S0B | 5181 | Opus | now |
| A | feat/T08-T09-transport | ../breaker-A | 5182 | Opus | now |
| C | feat/T11-hq-warsaw-map | ../breaker-C | 5184 | Opus | now (plan, geometry) |
| B | feat/T10b-real-provider | ../breaker-B | 5183 | Opus | after the gate |
| D1 | feat/T12a-hq-shell | ../breaker-D1 | 5185 | Opus | after the gate |
| D2 | feat/T12b-hq-overlays | ../breaker-D2 | 5186 | Sonnet | after the gate |
| E | feat/T13-field-oled-terminal | ../breaker-E | 5187 | Sonnet | after the gate |
| F | feat/T14-e2e-pwa-polish | ../breaker-F | 5188 | Opus | after C, D1, D2, E merge |

The gate = S0-B and S0-A merged into `main`. One relay for everyone: `bun run relay` (port 8787).

## Common header (paste before every task)

```text
You are working on BREAKER task <ID> in its own git worktree on branch feat/<ID>-<slug>. Read CLAUDE.md first; it imports AGENTS.md. Your owned files are listed below; stop and ask before touching anything else, including contracts/. Use plan mode for the first step and show me the plan. Visual source of truth is design/ (design/README.md and design/tokens.css win over TASKS.md, DEMO.md, BREAKER.MD and the hex values in docs/FRONTEND_GUIDE.md §4.1). For wiring (which hook field drives an element, which action each button calls, the traps) follow docs/FRONTEND_GUIDE.md §3 and §5. Run your dev server with: bun run dev --port <port>. Before every commit: bun test <your test file> && bun run typecheck. Commit owned files only. When done, run the breaker-reviewer subagent, fix what it finds, push the branch and open a PR with a summary and screenshots.
```

## Step 0: the seam and the foundation (two agents in parallel, about 60 minutes)

### S0-A · T16 UI foundation (Opus, port 5180)

```text
Task T16-ui-foundation (new task, gate before Wave 3 screens).
Read design/README.md, design/tokens.css, design/system-states-and-shapes.html, design/assets/silhouettes-and-patterns.svg, docs/FRONTEND_GUIDE.md §4, src/index.css, src/App.tsx, src/__tests__/shell.test.tsx.
Owned: src/index.css, src/styles/brk-tokens.css, src/ui/**, src/App.tsx (dev /lab route only), package.json + bun.lock (font packages only), src/ui/__tests__/primitives.test.tsx, src/__tests__/shell.test.tsx (only if class names change).

1. Offline fonts: bun add @fontsource/doto @fontsource/geist @fontsource/geist-mono. Import only the weights used (Doto 900 and 700, Geist 400/500/600, Geist Mono 400/500). The packages include latin-ext for Polish diacritics and satisfy FRONTEND_GUIDE §4.1's "bundle locally" (no public/fonts/ needed).
2. Use the exact token values from design/tokens.css, not the approximate hex values in FRONTEND_GUIDE §4.1. Copy design/tokens.css to src/styles/brk-tokens.css WITHOUT its Google Fonts @import (that URL breaks the offline rule; design/ stays an untouched reference). Replace the old palette in src/index.css (emerald, magenta, #05070a, sig-* tokens) with: @import 'tailwindcss'; the font imports; @import './styles/brk-tokens.css'. Fix App.tsx placeholders and shell.test.tsx if old class names break.
3. Sprites: make every <symbol> and <pattern> from design/assets/silhouettes-and-patterns.svg available offline at runtime (an inline <BrkSprites/> mounted once in App). Typed helpers: <Shape kind="hex|diamond|square|tri|oct" state="nominal|buffer|down|rescued|conflict" size={33|22}/> and <PixelIcon name=.../>.
4. Primitives in src/ui/, props only, each root with data-component and data-state, matching design/README.md §5–§8 and system-states-and-shapes.html: Switch (alert | neutral | commit, with brackets), Brackets, Tag, Countdown (Doto), Runway (24 cells; props minutes, marginFrom, blackoutFrom, variant alert|rescue; lit cells = ceil(minutes/10)), HospitalDualRing (inner/outer minutes), StatusBadge, Panel, Card, ModalShell (scrim, close), Kbd.
5. A dev-only /lab route (behind import.meta.env.DEV) rendering every primitive in every state. Compare it with design/system-states-and-shapes.html using the design-parity subagent at 1440x900; fix the top differences.
6. Tests: data-state per primitive, runway cell counts, and after bun run build: grep -r "fonts.googleapis" dist returns nothing.
Done when bun test, bun run typecheck and bun run build pass.
```

### S0-B · T10a hook contract and in-memory engine (Opus, port 5181)

```text
Task T10a-hook-contract: freeze the UI-to-logic seam so Wave 3 screens can start now while T08 to T10 build the real sync.
Read contracts/index.ts, docs/FRONTEND_GUIDE.md (all of it: §3 is the hook API the screens will call), docs/DEMO.md (Clicks 1–9), docs/SPEC.md, docs/TASKS.md (T08, T10, T12, T13), NOTES.md §1.2, §1.3, §1.4, §4.5, §6.1, §8, src/engine/cascade.ts, src/engine/solver.ts, src/sync/crdt.ts, src/sync/db.ts.
Owned: src/sync/breakerSync.types.ts, src/sync/BreakerSyncProvider.tsx, src/sync/useBreakerSync.ts (the hook; it only reads the context), src/sync/createBreakerSync.ts (factory; returns the memory implementation for now), src/sync/memoryBreakerSync.ts, src/sync/demoScenario.ts, src/store/useUiStore.ts, src/sync/__tests__/memorySync.test.ts, src/main.tsx (wrap App in the provider built by the factory).

1. breakerSync.types.ts: the BreakerSync interface from TASKS T10 (instance, events, reconciledStates, simulationResult, catalogBaselineResult, optimalPlan, conflicts, outboxEvents, telemetry { simulatedOffline, lastSyncedByteCount, lastTransportUsed }, actions { reportNodeStatus, requestResource, dispatchPlan(plan), resolveConflict(nodeId, chosenEventId), ingestQrPayload, ingestRadioCode, setSimulatedOffline, trigger2gBlip, resetDemo, importTopologyJson }). Use exactly the field and action names that docs/FRONTEND_GUIDE.md §3 uses (e.g. simulationResult.urgencyQueue, simulationResult.commsBlackoutHorizonMinute, optimalPlan.solverComputeTimeMs, outboxEvents). Build every type from contracts types; duplicate nothing. If the guide and contracts disagree, contracts win: list the differences in your PR so F can fix the guide. Show me the types before implementing.
2. src/store/useUiStore.ts (zustand): scrubberMinute 0..240, isPlaying60x (1 sim minute per 16.6 ms), selectedZone, selectedNodeId, isHoveringIntervention, activeDrawer ('NONE' | 'CONFLICT' | 'AIRGAP_IN' | 'TOPOLOGY_IMPORT'), activeCrewId (101 | 102 | 103).
3. memoryBreakerSync.ts: an in-memory implementation using the REAL engines through one ingestEvents funnel: reconcileEventLog with DEFAULT_EMERGENCY_ASSETS, simulateCascade with dispatchedAssetIds turned into hypotheticalPlacements (NOTES §1.3), computeOptimalIntervention, and catalogBaselineResult (NOTES §8). No Dexie, no transport.
4. BreakerSyncProvider + useBreakerSync() (in src/sync/useBreakerSync.ts, as AGENTS.md rule 6 expects) + createBreakerSync() factory: the implementation is injected through the factory, so T10b swaps memory for Dexie + transports by changing only the factory, without touching main.tsx or any UI.
5. demoScenario.ts: an optional ?step=0..9 URL parameter that preloads the event log as it stands after DEMO.md Click n and sets the UI store (step 3: scrubber 90; step 5: activeDrawer AIRGAP_IN; step 6: CONFLICT; step 7: isHoveringIntervention; step 8: plan dispatched). Ignored when absent. It is used for parity screenshots, rehearsals and deck screenshots.
6. Tests for every step 0..9 with the DEMO.md numbers: Pompownia 18, OSiR 55, Szpital Praski 65 then 47 after the conflict, LTE 82, plan = pompownia-praga + lte-praga-centralna, dispatch clears the comms horizon. Also the radio path (NOTES §1.1): ingesting BRK1-N002-G000-90D5 must also move Szpital Praski to 47; if it doesn't, stop and report (contracts/ or the engine owner decides). Each transition under 10 ms.
Merge this first: every UI agent depends on it.
```

**Gate:** merge S0-B, then S0-A, into `main`. Everyone rebases. Agents A and C may start before the gate (they don't need it to begin).

## Wave 3 (six agents in parallel)

| Agent | Task | Model | Owned files (new ones in brackets) | Design refs |
| --- | --- | --- | --- | --- |
| A | T08 + T09 transport, QR, radio | Opus | `src/sync/transport.ts`, `src/sync/qr.ts`, their tests | none |
| B | T10b real provider | Opus | `src/sync/dexieBreakerSync.ts`, `src/sync/createBreakerSync.ts` (handed over from S0-B), `src/sync/__tests__/hooks.test.ts` | none |
| C | T11 map | Opus | `src/hq/WarsawMap.tsx`, `src/hq/NodeMarker.tsx`, [`src/hq/map/*`], test | README §7, hq-0, hq-1, hq-3, hq-5 |
| D1 | T12a HQ shell, rail, inspector, scrubber | Opus | `src/hq/HQPage.tsx`, `TelemetryBar.tsx`, `FutureScrubber.tsx`, `TriageRail.tsx`, [`NodeInspector.tsx`], test | hq-0, hq-1, hq-5 |
| D2 | T12b HQ overlays | Sonnet | `src/hq/ConflictDrawer.tsx`, `AirGapIngestModal.tsx`, [`InterventionPlan.tsx`, `TopologyImportModal.tsx`], [`src/hq/__tests__/overlays.test.tsx`] | hq-2, hq-3, hq-4, stage-chaos-and-import |
| E | T13 field and stage | Sonnet | `src/field/*` incl. `ChaosToolbar.tsx`, `QrOutboxModal.tsx`, `MissionBanner.tsx` (TASKS.md names), test | field-0 to field-3, stage-chaos-and-import |

### A · T08 + T09 (port 5182)

```text
Tasks T08 and T09 exactly as specified in docs/TASKS.md, in that order, each with its tests. Additions: expose an API that the BreakerSync implementation can call (subscribe to incoming 28-byte frames, send outbox, simulatedOffline, trigger2gBlip, lastSyncedByteCount, lastTransportUsed). The relay is server/relay.ts on port 8787. Keep parentHash 0 for radio-ingested events (NOTES §1.2). Note NOTES §1.5: the relay needs a wss:// option for the stage phone; add it only if T15 has not.
```

### B · T10b real provider (port 5183)

```text
Task T10b: implement the BreakerSync interface from src/sync/breakerSync.types.ts for real, without changing the interface (ask if it must change). Follow the data flow in docs/FRONTEND_GUIDE.md §1 and the traps in §5 (separate databases, dispatch must calm the map).
- Dexie with separate databases per route: breaker-hq and breaker-field (NOTES §6.1). resetDemo clears both. importTopologyJson resets events after a swap (NOTES §6.2).
- Use the T08 transports and T09 QR/radio helpers (rebase on A's branch when it merges; start with the Dexie part).
- Same single ingestEvents funnel and engine calls as memoryBreakerSync; keep the memory implementation as a fallback selected by ?mem=1.
- Swap the implementation only inside src/sync/createBreakerSync.ts; do not touch main.tsx, the hook or the types. Tests: hooks.test.ts covering reportNodeStatus, simulationResult, optimalPlan, dispatchPlan, resetDemo (<10 ms), and the /field to /hq path through the transport with simulatedOffline on and off.
```

### C · T11 map (port 5184)

```text
Task T11 /hq Warsaw map. Wiring per docs/FRONTEND_GUIDE.md §3.A (Warsaw SVG Map row) and §4.2 (dual ring, 45°/90° vectors, runway), with colours from design/tokens.css. Use the implement-screen skill for design/hq/hq-1-active-cascade.html, then the map parts of hq-0, hq-3 and hq-5.
Follow design/README.md §7 exactly: 980x796 schematic box, layer order, dot ground, Praga-Północ zone, dashed stepped districts, Vistula scanlines in water colour only, octilinear 2 px edges with pixel arrowheads, active vs downstream opacity, dashed rescue paths, cut bars 24 px before the choke point, target brackets, map tags (Doto countdown over name). Real geometry from public/warsaw.geojson via createWarsawProjection / loadWarsawBasemap; use the reference pixel positions to check placement. Shapes come from the src/ui Shape primitive. Show the ODbL attribution (NOTES §7.1). WarsawMap takes everything from useBreakerSync()/useUiStore() (scrubberMinute drives statusAtScrubber).
Tests: 22 markers with correct shape and data-state, active edges after step 2, conflict stripes at step 6, rescue paths at step 7, zero network requests.
```

### D1 · T12a HQ shell (port 5185)

```text
Task T12a /hq cockpit shell. Wiring per docs/FRONTEND_GUIDE.md §3.A (top bar, right rail HQ·0/HQ·1, bottom scrubber). Keep data-testid="route-hq" on the HQPage root. HQPage owns the page grid and mounts WarsawMap (from C; use a placeholder box until it merges) and the overlays from D2 by their agreed paths: src/hq/ConflictDrawer.tsx, src/hq/AirGapIngestModal.tsx, src/hq/InterventionPlan.tsx, src/hq/TopologyImportModal.tsx (D2 pushes stubs with final props first).
Use the implement-screen skill for design/hq/hq-0-nominal-and-inspector.html, hq-1-active-cascade.html and hq-5-future-scrubber-and-dispatched.html: TopBar (LinkStatus, CommsHorizon, AirGapIngestButton, conflict pill), TimelineScrubber (PlayButton 60x, PlayheadThumb, hatched comms blackout, ScrubPreviewBanner, ReturnToNowButton), Rail with QueueRow (PLAN PDF vs REALIA drift badge, NOTES §8), NodeInspector with DependencyGate and HospitalDualRing, DispatchedBadge.
Tests: queue order at step 2, play 60x advances the scrubber, drift badge at step 6, conflict pill opens the drawer.
```

### D2 · T12b HQ overlays (port 5186)

```text
Task T12b /hq overlays. Wiring per docs/FRONTEND_GUIDE.md §3.A (ConflictDrawer HQ·2 and PLAN INTERWENCJI HQ·3 render inside the right rail; AirGapIngestModal HQ·4). FIRST commit and push stub components with their final props for ConflictDrawer, AirGapIngestModal, InterventionPlan and TopologyImportModal, so D1 can mount them. Then use the implement-screen skill for design/hq/hq-2-crdt-conflict.html (ConflictInspector, ConflictBranchCard, ResolveConflictButton; collapse identical leaves into one card, NOTES §1.2), hq-3-intervention-plan.html (AssignmentRow, SimulateInterventionButton hover preview, DispatchButton, POZA ZASIĘGIEM REZERWY), hq-4-airgap-ingest-modal.html (QrViewfinder with webcam via the T09 helpers, RadioCodeInput, ChecksumBar, IngestResultBadge, LoadTestFrameButton as the stage fallback) and the import half of design/field/stage-chaos-and-import.html (TopologyImportModal).
Tests: resolve click emits one resolve, the radio code BRK1-N002-G000-90D5 ingests and opens the conflict, dispatch changes the plan state.
```

### E · T13 field and stage (port 5187, viewport 390x844)

```text
Task T13 /field OLED terminal and stage tools. Wiring per docs/FRONTEND_GUIDE.md §3.B (header, Field·0 to Field·3, ChaosToolbar presets). Keep data-testid="route-field" on the FieldPage root. Use the implement-screen skill for design/field/field-0-facility-list-and-crew-switcher.html (FieldTopBar, CrewSwitcher, ZoneTabs, PinnedMissionStrip, FacilityRow), field-1-report-sheet.html at /field/node/:id (StatusOption, BufferPresetChip, ResourceTile; pixel icons, no emoji), field-2-outbox-qr-radio.html (OutboxModal with QrCode and RadioCodeKeycaps, file src/field/QrOutboxModal.tsx), field-3-assigned-mission.html (src/field/MissionBanner.tsx with POTWIERDŹ PODPIĘCIE) and the chaos half of design/field/stage-chaos-and-import.html (src/field/ChaosToolbar.tsx on Shift+C with presets, Shift+R reset). Use the file names from docs/TASKS.md T13; the design's data-component names go on the elements. OLED #000 background, 56 to 64 px touch targets, 2 taps to queue a report.
Tests: 2-tap fault plus resource request queues 28 B, outbox shows N x 28 B, mission confirmation, every chaos preset.
```

## F · T14 integration, offline audit, docs, deck (after C, D1, D2, E merge)

```text
Task T14 plus the shell swap. Owned: src/App.tsx, src/__tests__/shell.test.tsx, src/__tests__/demoFlow.test.ts, README.md, docs/ (except WAVE3_PROMPTS.md), NOTES.md, and AGENTS.md (doc references only).
1. Swap HqPlaceholder/FieldPlaceholder for HQPage/FieldPage (NOTES §3.5) and update shell.test.tsx.
2. demoFlow.test.ts: every DEMO.md click through the real provider, including the radio path (NOTES §1.1) and dispatch calming the cascade (§1.3).
3. Offline audit with Playwright MCP: bun run build && bun run preview, load /hq and /field, go offline (browser context offline), reload, assert zero failed requests and that ?step=0..9 all render. Phone over HTTPS (NOTES §1.5): document the exact steps.
4. Run every DEMO.md click in the browser at 1920x1080 and list anything slower than 150 ms or visually broken.
5. README.md: what BREAKER is, architecture, technologies used (required by the BHL rules), how to run, offline and sync design, screenshots from ?step=2, 6, 7 and 8, OpenStreetMap credit.
6. Docs for the judges: align docs/FRONTEND_GUIDE.md with the code (hook names, §4.1 hex values replaced by the design/tokens.css values); update docs/TASKS.md (add T10a, T10b, T12a, T12b, T16; mark T15 as folded into Wave 3), the file map in docs/ARCHITECTURE.md, and AGENTS.md's docs/DESIGN.md references so they match the code that exists. Mark every NOTES.md item FIXED (commit hash) or OPEN. Docs and comments only, no type changes.
```

**Deck (due by email 11:45 Sunday):** the slides already exist in `design/slides/` (1920x1080 HTML). Export them to PDF with Playwright (or Chrome print), add 2 or 3 real screenshots from `?step=`, and mail the PDF. The preliminary round judges the deck and the code without you, so both must explain themselves.
