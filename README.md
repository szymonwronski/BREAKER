<div align="center">

<img src="public/icons/favicon.svg" width="56" height="56" alt="BREAKER mark" />

# BREAKER

### Offline-First Urban Cascading-Failure Predictor & Cut-Set Intervention Optimizer

**BEST Hacking League 2026 (`[BHL][SW]`) — *Cyfrowa Tarcza: Systemy Odporne na Kryzys***

*Status maps show what already broke. Paper binders list phone numbers.*
**BREAKER computes the next 4 hours of cross-sector survival — live, deterministic, and 100% offline.**

`0.35 ms Cut-Set Solver` · `28 B CRC-32 Wire Frames` · `4-Channel Air-Gap Sync` · `0 Cloud Requests` · `477 / 477 Tests Passing`

<br />

<img src="docs/screenshots/step-7-plan.png" alt="BREAKER HQ Command Cockpit — 58.7% cascade cut counterfactual preview over Warsaw" width="100%" />

<sub><strong>BREAKER Command Cockpit (<code>/hq</code>):</strong> Computing a <code>&lt;1 ms</code> cut-set intervention over Warsaw — placing 2 mobile generators on true downstream choke points (<code>Pompownia Praga</code> + <code>Węzeł LTE Praga</code>) to sever the cross-silo cascade, protect 2 hospitals &amp; 82,700 residents, and clear the GSM blackout horizon.</sub>

</div>

---

## Executive Summary

| Metric | Measured Result | Why It Matters in a Blackout |
| :--- | :---: | :--- |
| **Cut-Set Solver Latency** | **`0.10–0.35 ms`** *(22 nodes)* / **`1.87–5.68 ms`** *(132 nodes)* | **`35–47×` lossless pruning speedup** — interactive counterfactual previews at 60 FPS on an offline laptop. |
| **Wire Payload Size** | **`28 bytes`** *(fixed `DataView` + IEEE CRC-32)* | **`10.1×` smaller than JSON (`282 B`)** — 10 field events (`280 B`) fit inside **1 static QR code**; slips through congested 2G. |
| **Voice-Radio Fallback** | **`19 chars`** *(`BRK1-N002-G000-90D5` + CCITT CRC-16)* | Dictatable in ~4 seconds over analog VHF/TETRA radio when all IP links are dead; catches 100% of single-char transcription errors. |
| **Conflict Safety** | **Pessimistic Causal CRDT** *(`parentHash → crc32`)* | Immune to NTP-less smartphone clock skew — prevents a fatal **`+40 min` LWW overestimate** on hospital water loss. |
| **Offline Sovereignty** | **`0` outbound network calls** *(`33` precached PWA assets)* | Survives `F5` with Wi-Fi disabled; classified feeder/pipe schematics **never leave the local crisis center**. |
| **Verification Suite** | **`477 / 477` passing tests** *(`41,987` assertions)* | Includes a **1,500-DAG differential fuzz test** proving 100% agreement between the cascade engine and intervention solver. |

---

## Why Static Crisis Binders Fail

Every Polish municipality and county operates a statutory *Plan Zarządzania Kryzysowego* built around a **Safety Matrix (*Siatka Bezpieczeństwa*)** — a static PDF competency table of *"who leads and whom to call"* where power, water, heating, and telecom outages sit in separate rows.

As **Supreme Audit Office (NIK) audits on *"water blackouts"*** and the **September 2024 Kłodzko / Stronie Śląskie / Nysa floods** confirmed:

1. **Hidden Cross-Silo Dominoes:** When `GPZ Praga-Północ (110/15 kV)` trips at `18:00`, nobody dies in minute 1. Every facility silently switches to finite local buffers while looking green on siloed boards. `Szpital Praski` has **240 minutes of diesel power**, so a power-only board marks it safe — while its **47-minute water hydro-tank** runs dry at **`T+65m`** (`18m` pump UPS + `47m` tank), halting dialysis for **1,450 patients and staff**.
2. **Paper-Plan Drift Under Degraded Field Reality:** Static catalog assumptions break the instant aged or frost-degraded batteries fail early. When an underground MPWiK crew reports the booster pump UPS dead at **`0m`** instead of catalog `18m`, hospital survival collapses to **`T+47m`** (**`-18m` drift** vs static plan; **`-193m`** vs power-only assumption).
3. **Disconnected Silos & Sovereign Security:** Power (*Stoen / PGE*), water (*MPWiK*), district heating (*Veolia*), cellular masts (*4 private telcos*), and hospitals run separate dispatch systems — and utility feeder/pipe schematics are **classified critical-infrastructure data** that legally cannot be uploaded to external clouds.
4. **Built for All 380 Polish `PCZK` / `MCZK` Crisis Centers:** BREAKER runs **on-premise, 24/7/365** — used in peacetime for winter stress-testing (*"Which 2 substations endanger the most hospital beds?"*) and seamlessly switching to **100% local-first offline operation** during storms, floods, blackouts, or cyberattacks.

---

## Core Features & Capabilities

| Capability | What It Does | Implementation |
| :--- | :--- | :--- |
| **`AND / OR` Lag-Time Cascade Engine** | Deterministically propagates upstream failures through redundant (`OR`) and joint (`AND`) resource gates (`POWER`, `WATER`, `COMMS`, `HEAT`), computing exact `degradesAtMinute`, `failsAtMinute`, `bottleneckResource`, causal chains, and **zone-scoped GSM Blackout Horizons**. | [`src/engine/failModel.ts`](src/engine/failModel.ts)<br />[`src/engine/cascade.ts`](src/engine/cascade.ts) |
| **`<1 ms` `BREAK CASCADE` Cut-Set Optimizer** | Evaluates finite mobile fleet placements (`2×` Mobile Generators, `1×` Water Tanker) against a unified late-arrival & ride-through model. Enforces **physical realism** (`canReceiveMobileGenerator: false` on 110 kV GPZ substations) and **ETA safety margins**, with live cyan counterfactual map previews and honest out-of-reach triage. | [`src/engine/solver.ts`](src/engine/solver.ts)<br />[`src/hq/InterventionPlan.tsx`](src/hq/InterventionPlan.tsx) |
| **Safety-First Pessimistic CRDT** | Tracks causal `parentHash → crc32` DAG leaves per facility (zero reliance on wall-clock timestamps). Concurrent offline forks surface an explicit conflict alert, automatically alarm on **independent worst-case bounds** (`max` severity, `min` buffer), display static-plan drift, and close cleanly via `28 B` `CONFLICT_RESOLVE` chains. | [`src/sync/crdt.ts`](src/sync/crdt.ts)<br />[`src/hq/ConflictDrawer.tsx`](src/hq/ConflictDrawer.tsx) |
| **28-Byte Binary Codec & 4-Channel Air-Gap Sync** | Packs status reports, **multi-resource request bitmasks**, HLC clocks, causal hashes, and IEEE CRC-32 into fixed `28 B` frames (`0` topology on wire). Degrades gracefully across: **(1)** On-premise Bun WebSocket relay, **(2)** `BroadcastChannel`, **(3)** **1 static QR code** (`1–10` events), and **(4)** **19-char CRC-16 VHF voice-radio code**. | [`contracts/wireCodec.ts`](contracts/wireCodec.ts)<br />[`src/sync/transport.ts`](src/sync/transport.ts)<br />[`src/sync/qr.ts`](src/sync/qr.ts) |
| **`+4h` Future Scrubber & Tactical Map** | Interactive `T+00m → T+240m` (`18:00 → 22:00`) scrubber with **`15×` / `60×` / `180×`** playback over a bundled offline `warsaw.geojson` (`59 KB`, `d3-geo` SVG). Encodes facility type via **5 pixel-crisp geometric silhouettes**, dual-ring hospital telemetry, stepped `45°/90°` octilinear vectors, and dynamic cascade **alert favicon**. | [`src/hq/WarsawMap.tsx`](src/hq/WarsawMap.tsx)<br />[`src/hq/FutureScrubber.tsx`](src/hq/FutureScrubber.tsx)<br />[`src/AlertFavicon.tsx`](src/AlertFavicon.tsx) |
| **Gloved-Hand OLED Crew Terminal (`/field`)** | Pure `#000000` OLED mobile PWA with `56–64px` touch targets, zero free-text inputs, 2-tap fault + multi-resource reporting (coalesced into `28 B` local drafts), offline QR/VHF outbox, closed-loop **`ROZKAZ DYSPOZYCYJNY // HQ`** mission cards, and **automatic asset recall** when a repaired grid node returns `UP`. | [`src/field/FieldPage.tsx`](src/field/FieldPage.tsx)<br />[`src/field/ReportSheet.tsx`](src/field/ReportSheet.tsx)<br />[`src/sync/breakerCore.ts`](src/sync/breakerCore.ts) |
| **Offline Bring-Your-Own-Topology & County Presets** | Drag-and-drop local GIS/JSON topology import with strict schema + acyclicity validation, JSON export, and a built-in **1-click `PCZK Kłodzko / Nysa` (8-node flood archetype)** preset alongside the 22-node `MCZK Warszawa` graph. | [`src/hq/TopologyImportModal.tsx`](src/hq/TopologyImportModal.tsx)<br />[`src/hq/klodzkoPreset.ts`](src/hq/klodzkoPreset.ts) |

---

## Live Pitch Walkthrough (3-Minute Stage Flow)

Every screen below is captured directly from the live production build (`dist/`, `0` console errors, `0` external network requests). You can jump directly to any stage beat using `?step=0..9`.

### 0. Peacetime 24/7 Watch & Dependency Inspection (`?step=0`)
All 22 Warsaw anchors stand nominal (`GSM OK 22/22`) over the bundled offline Vistula vector map. Selecting `Szpital Praski (#004)` exposes its real cross-sector gates (`[ OR ]` Power: `GPZ Praga` / `240m` diesel / `15m` UPS vs `[ AND ]` Water: `Pompownia MPWiK Praga` + `47m` hydro-tank) and lets coordinators run peacetime fault drills in one click.

<img src="docs/screenshots/step-0-nominal.png" alt="Nominal 24/7 Watch and Szpital Praski AND/OR Dependency Inspector" width="100%" />

---

### 1. Act I — Cross-Silo Domino & Comms Blackout Horizon (`?step=2` → `?step=3`)
The moment `GPZ Praga-Północ (110/15 kV)` drops (`28 B` delta from Crew `#101`), BREAKER ignites the live 4-hour domino chain across district borders and across the Vistula:
- **`T+18m (18:18)`** `Pompownia Strefowa Praga` *(38,400 residents lose water pressure)*
- **`T+55m (18:55)`** `Hala OSiR Targówek` *(cross-district feeder)*
- **`T+65m (19:05)`** `Szpital Praski (SOR & Dialysis)` *(dual ring shows **`PRĄD OK · BRAK WODY`** — fails from water starvation despite 240m diesel!)*
- **`T+82m (19:22)`** `Węzeł LTE Praga` *(Top bar flags **`GSM [PRAGA] · T+82M (2/3)`** — 42,000 residents enter cellular blackout)*
- **`T+113m (19:53)`** `Szpital Dziecięcy Kopernika` *(cross-river Powiśle–Praga pressure drop)*

<img src="docs/screenshots/step-2-cascade.png" alt="Act I — Active Cross-Silo Cascade on Warsaw HQ Cockpit" width="100%" />

Scrubbing the `+4h` timeline (`15×` / `60×` / `180×`) to **`T+90m (19:30)`** previews the wave-by-wave collapse (`5 PADŁO · 4 ZAGROŻONE`) and overlays the hatched **Praga GSM Blackout Zone** across the right bank:

<img src="docs/screenshots/step-3-scrubber.png" alt="Act I — Future Scrubber at T+90m (19:30) inside Praga GSM Blackout Zone" width="100%" />

---

### 2. Act II — Total-Blackout Air-Gap Ingest & Pessimistic CRDT Conflict (`?step=5` → `?step=6`)
When cellular towers saturate or underground concrete basements have zero signal, HQ ingests field reports over two air-gap channels inside one modal: **Channel 1 (`jsQR` optical webcam scanner)** and **Channel 2 (19-char `VHF / TETRA` radio code with instant `CRC-16` validation)**:

<img src="docs/screenshots/step-5-airgap.png" alt="Act II — Air-Gap Offline Ingest Modal showing live CRC-16 validation of BRK1-N002-G000-90D5" width="100%" />

Because Street Patrol `#103` (clock drifted `+5m` ahead without NTP, `18:14`) reported `Pompownia Praga = BACKUP · 40m` while Basement Crew `#102` (`18:10`, QR/VHF) reported `DOWN · 0m + REQ: AGREGAT` from the same causal parent (`parentHash: 0`), BREAKER flags an unresolved **CRDT Conflict** (`0 | 40m` white diagonal stripes on map) instead of letting Last-Write-Wins silently pick the drifted clock (`T+87m`):
- **Pessimistic Safety-First Bound:** Pulls `Szpital Praski` immediately to **`T+47m`** (**`-18m`** ahead of the static `65m` catalog plan, preventing a fatal **`+40m`** LWW delay).
- **1-Click Causal Resolution:** Emits a `28 B` `CONFLICT_RESOLVE` frame closing both branches across all peers.

<img src="docs/screenshots/step-6-conflict.png" alt="Act II — Safety-First Pessimistic CRDT Conflict Inspector comparing Crew #102 and Patrol #103" width="100%" />

---

### 3. Act III — `<1 ms` Optimal Cut-Set & Closed-Loop Dispatch (`?step=7` → `?step=8`)
Clicking **`SYMULUJ INTERWENCJĘ`** runs the pruned cut-set solver (shown in the [hero banner](#breaker) above):
- Refuses to place a trailer generator on 110 kV `GPZ Praga-Północ` (`BLOKADA AGREGATU`).
- Targets **`Agregat #1 (250 kVA) → Pompownia Praga`** (`ETA 14m` vs `47m` limit = **`+33m` margin**) and **`Agregat #2 (160 kVA) → Węzeł LTE Praga`** (`ETA 19m` vs `82m` limit = **`+63m` margin**).
- Cuts preventable cascade damage by **`58.7%`** — saving **`82,700` residents**, **2 hospitals (`Szpital Praski` + `Szpital Kopernika`)**, and clearing the GSM blackout (**`GSM OK (>6h)`**), while honestly flagging `Hala OSiR Targówek (T+55m)` and `Komora Ciepłownicza Praga-Port (T+130m)` under **`POZA ZASIĘGIEM REZERWY`**.

Committing **`ZADYSPONUJ ZASOBY [ 56 B ]`** emits `2 × 28 B` dispatch frames, calms the rescued subgraphs to steady cyan (`6h+`), pins `ZADYSPONOWANE (2)` in the rail, and pushes live mission cards to `/field`:

<img src="docs/screenshots/step-8-dispatched.png" alt="Act III — Closed-Loop Dispatched and Arrested Cascade (56 B)" width="100%" />

---

### 4. Mobile Field Crew OLED Terminal (`/field` · Pure `#000000`)
Engineered for wet gloves, dim basements, and dying phone batteries: zero free-text inputs, `56–64px` touch targets, multi-resource request selection packed into a single `28 B` packet, single-QR + VHF radio outbox, and closed-loop dispatch confirmation.

<table>
  <tr>
    <td align="center" width="33%">
      <img src="docs/screenshots/field-report.png" alt="Field OLED 2-Tap Fault and Multi-Resource Report Sheet" width="100%" />
      <br />
      <sub><strong>1. 2-Tap Offline Report (<code>28 B</code>)</strong><br />Status + multi-need bitmask saved locally to IndexedDB.</sub>
    </td>
    <td align="center" width="33%">
      <img src="docs/screenshots/field-outbox-qr.png" alt="Field OLED Air-Gap Static QR and 19-Char VHF Radio Outbox" width="100%" />
      <br />
      <sub><strong>2. Air-Gap QR &amp; VHF Outbox</strong><br />1 coarse static QR (up to 10 events) + <code>BRK1-N002-G000-90D5</code>.</sub>
    </td>
    <td align="center" width="33%">
      <img src="docs/screenshots/field-mission.png" alt="Field OLED Closed-Loop HQ Mission Dispatch Card" width="100%" />
      <br />
      <sub><strong>3. Closed-Loop HQ Mission</strong><br /><code>ETA 14m · LIMIT 47m · +33m</code> with 1-tap hookup ACK.</sub>
    </td>
  </tr>
</table>

---

### 5. Beyond Warsaw — Built-In `PCZK Kłodzko` Flood Preset (380-County Scalability)
Open **`Mapy i topologia (JSON)`** on `/hq` to validate and hot-load any municipal GIS/JSON topology 100% offline — or load the built-in **8-node `PCZK Kłodzko / Stronie Śląskie / Nysa` September 2024 flood archetype** in one click (`GPZ Kłodzko → SUW Kłodzko T+20m → Pomp. Stronie Śl. T+30m → Szpital Kłodzko T+65m → LTE Kłodzko T+75m → Szpital Nysa T+85m`):

<img src="docs/screenshots/klodzko-preset.png" alt="Built-in PCZK Klodzko 8-node flood topology cascade running offline" width="100%" />

---

## Architecture & Security Boundary

Classified municipal feeder and pipe schematics **never leave the on-premise crisis center** and **never travel over the wire**. Every transport — LAN/2G WebSocket, cross-tab `BroadcastChannel`, optical QR, and VHF voice radio — feeds **one idempotent ingestion funnel (`ingestEvents`)** carrying opaque **28-byte numeric frames**.

```mermaid
flowchart LR
  subgraph FIELD["Field Crew PWA (/field · OLED #000000)"]
    F_UI["2-Tap Report Sheet\n+ Mission Card"] --> F_DB[("Dexie IndexedDB\nbreaker-field")]
    F_DB --> F_CODEC["28 B Binary Codec\n+ 19-char VHF Code"]
  end

  subgraph SYNC["4-Channel Graceful Degradation (0 Topology on Wire)"]
    C1["1. Fleeting 2G/LTE or LAN\n(Bun WebSocket Relay)"]
    C2["2. Same-Device Tabs\n(BroadcastChannel)"]
    C3["3. Total Blackout Courier\n(1 Static QR · BRK1:)"]
    C4["4. Analog Voice Radio\n(19-char CRC-16 VHF)"]
  end

  subgraph ONPREM["MCZK / PCZK On-Premise Boundary (0 Cloud Calls)"]
    RELAY["Bun Sync Relay (server/relay.ts)\nbun:sqlite WAL append-only log"]
    HQ_DB[("Dexie IndexedDB\nbreaker-hq + Classified Topology")]
    CRDT["Safety-First Pessimistic CRDT\n(src/sync/crdt.ts)"]
    ENG["Unified Fail Model + Cascade Engine\n+ Pruned Cut-Set Solver (src/engine/)"]
    HQ_UI["HQ Command Cockpit (/hq)\nOffline warsaw.geojson SVG"]
  end

  F_CODEC --> C1 & C2 & C3 & C4
  C1 <--> RELAY <--> HQ_DB
  C2 <--> HQ_DB
  C3 & C4 --> HQ_DB
  HQ_DB --> CRDT --> ENG --> HQ_UI
  HQ_UI -- "28 B Dispatch / Resolve" --> HQ_DB
```

### Fixed 28-Byte Binary Wire Frame (`contracts/wireCodec.ts`)

| Offset | Size | Field | Encoding & Purpose |
| :---: | :---: | :--- | :--- |
| `0` | `1 B` | `version \| eventType` | 4-bit protocol v1 + 4-bit type (`STATUS_REPORT`, `RESOURCE_REQUEST`, `DISPATCH_INTERVENTION`, `EDGE_OVERRIDE`, `CONFLICT_RESOLVE`) |
| `1..2` | `2 B` | `nodeNumericId` | `uint16` big-endian (`1..65,535` facilities — zero names or coordinates on wire) |
| `3` | `1 B` | `status \| resource` | 4-bit status (`UP`/`BACKUP`/`CRITICAL`/`DOWN`) + 4-bit primary requested resource |
| `4..5` | `2 B` | `bufferMinutes` | `uint16` remaining local survival minutes or asset extension (`0..65,535`) |
| `6..11` | `6 B` | `hlc.wallTimeMs` | `uint48` Hybrid Logical Clock epoch ms (monotonic even without NTP) |
| `12..13` | `2 B` | `hlc.actorId` | `uint16` crew or HQ dispatcher identifier |
| `14..17` | `4 B` | `parentHash` | `uint32` causal predecessor `crc32` (`0` = genesis) — detects parallel forks deterministically |
| `18..21` | `4 B` | `payloadMeta` | `uint32` multi-need request bitmask (`0x0..0xF`), `(assetId << 16) \| eta`, or losing-leaf `crc32` |
| `22..23` | `2 B` | `logicalCounter \| flags` | `uint8` HLC counter (`0..255`) + reserved byte |
| `24..27` | `4 B` | `crc32` | **IEEE 802.3 CRC-32** over bytes `0..23` — 100% single-bit corruption rejection |

---

## Engineering Transparency: Real vs. Seeded

| Layer | Status | Verified Details |
| :--- | :---: | :--- |
| **`AND`/`OR` Cascade Engine & Unified Fail Model** | **REAL** | Pure synchronous fixed-point propagation (`src/engine/failModel.ts` + `cascade.ts`), handling late asset restoration gaps and buffer ride-through. |
| **Pruned `BREAK CASCADE` Cut-Set Solver** | **REAL** | Combinatorial search with greedy fallback (`>50,000` combos), physical GPZ guard (`AC-07`), and ETA arrival margin check (`AC-08`). |
| **Pessimistic CRDT + 28 B Codec + QR / VHF Air-Gap** | **REAL** | Order-independent causal DAG reconciler, `DataView` CRC-32 packets, `qrcode` + `jsqr` webcam scanner, and CRC-16 `BRK1-...` radio codec. |
| **Offline PWA + Per-Route IndexedDB + Bun Relay** | **REAL** | Workbox precaches 33 assets (`1,177.57 KiB`); separate `breaker-hq` / `breaker-field` Dexie DBs; `Bun.serve` + `bun:sqlite` delta relay with optional `wss://` TLS. |
| **Warsaw & Kłodzko Topologies + Basemap** | **SEEDED + IMPORTABLE** | Real OpenStreetMap/UKE coordinates (`22` Warsaw nodes + `8` Kłodzko nodes) and bundled `public/warsaw.geojson` (`59 KB`); utility feeder ties use a transparent zonal model replaceable offline via JSON/CIM import. |

---

## Tech Stack & Project Structure

| Layer | Technology | Role |
| :--- | :--- | :--- |
| **Runtime & Test Runner** | **Bun** (`v1.4+`, `bun:sqlite`, `bun test`) | Package manager, 477-test suite runner, zero-C++-addon on-premise WebSocket relay |
| **Frontend & Strict Typing** | **Vite 7** + **React 19** + **TypeScript 5.9** | Pure client-side SPA (`strict: true`, `noUncheckedIndexedAccess: true`) across `/hq` and `/field` |
| **Design System & Offline Fonts** | **Tailwind CSS v4** + `@fontsource/{doto,geist,geist-mono}` | Locked pixel-brutalist C2 tokens (`0px` radius, bundled Polish `latin-ext` woff2 fonts) |
| **Offline PWA & Local Storage** | **`vite-plugin-pwa` (Workbox)** + **Dexie.js** + **Zustand** | Offline precaching, per-route IndexedDB event logs & outboxes, ephemeral UI state |
| **Offline Vector Map** | **`d3-geo`** + React SVG + `public/warsaw.geojson` | Schematic + geographic Mercator projection with octilinear cascade vectors & zero map tile requests |
| **Air-Gap Transport** | **`qrcode`** + **`jsqr`** + zero-dep CRC-32 / CRC-16 codecs | Static outbox QR encoding, native `<video>`/`<canvas>` scanning, and VHF radio fallback |

```text
BREAKER/
├── contracts/                  # Locked TypeScript schemas, API contracts, 28 B wire codec, 22-node Warsaw data
├── public/
│   ├── warsaw.geojson          # Bundled offline OSM-derived basemap (59 KB: Vistula, districts, bridges, arterials)
│   └── icons/                  # Hand-made PWA icons & dynamic cascade alert favicon
├── server/
│   └── relay.ts                # On-premise Bun.serve WebSocket + bun:sqlite WAL delta relay (optional wss:// TLS)
├── scripts/
│   ├── spike.ts                # Benchmarked algorithm & wire-protocol spike (`bun run spike`)
│   └── build-warsaw-geojson.ts # Dev-time OSM basemap generator
├── src/
│   ├── engine/                 # Pure TS shared fail model (failModel.ts), cascade simulator, pruned cut-set solver
│   ├── sync/                   # Pessimistic CRDT, Dexie store, WS/BroadcastChannel transport, QR/VHF, useBreakerSync()
│   ├── hq/                     # /hq Command Cockpit: WarsawMap, TelemetryBar, FutureScrubber, TriageRail,
│   │                           # ConflictDrawer, InterventionPlan, AirGapIngestModal, TopologyImportModal, klodzkoPreset
│   ├── field/                  # /field OLED Terminal: FieldPage, ReportSheet, QrOutboxModal, MissionBanner, ChaosToolbar
│   ├── ui/                     # Props-only pixel-brutalist C2 primitives (Runway, HospitalDualRing, Countdown, Switch, BrkSprites)
│   └── __tests__/              # End-to-end docs/DEMO.md acceptance flow, PWA offline build guard, stabilization suite
├── design/                     # Static visual spec, tokens.css, pixel silhouettes, persona portraits, pitch slides
└── docs/                       # DEMO.md, SPEC.md, ARCHITECTURE.md, PRODUCT.md, QA_DEFENSE.md, SPIKE.md, screenshots/
```

---

## Quick Start & Rehearsal

### 1. Install, Verify & Run Locally
```bash
# Install dependencies (Bun only — zero npm/yarn, zero native C++ addons)
bun install

# Run full unit, fuzz, relay & end-to-end test suite (477 tests across 21 files)
bun test

# Run strict multi-project TypeScript check (src, tests, server, scripts, contracts)
bun run typecheck

# Run algorithm & 28-byte wire protocol benchmarks
bun run spike

# Start dev server (self-signed HTTPS on all LAN interfaces for PWA + webcam support)
bun run dev
# -> Open /hq (desktop command cockpit) and /field (mobile crew OLED terminal)
```

### 2. Optional On-Premise Multi-Device Sync Relay
The WebSocket relay is **opt-in** so offline `F5` reloads make zero failed socket requests when no relay is running. Start the relay before opening `/hq` and `/field`, then pass `?relay=1` (or `?relay=ws://<host>:8787` / `?relay=wss://...` — persisted in `sessionStorage` across routes, cleared via `?relay=0`):

```bash
# Binds 0.0.0.0:8787 (set BREAKER_TLS_CERT & BREAKER_TLS_KEY for wss://)
bun run relay
```

### 3. Production Offline PWA & Airplane-Mode Phone Test
Service Workers and mobile camera access (`getUserMedia`) require a secure context (`https://` or `localhost`). `vite.config.ts` bundles `@vitejs/plugin-basic-ssl` so phones on the same Wi-Fi/hotspot can precache `/field`:

```bash
bun run build
bun run preview   # Self-signed HTTPS on all LAN interfaces (port 4173)
```

1. On a phone connected to the same Wi-Fi/hotspot, open `https://<laptop-LAN-IP>:4173/field` and accept the one-time self-signed certificate warning.
2. Wait for initial load (Workbox precaches all 33 assets), then switch the phone to **Airplane Mode** and reload — `/field` boots with **`0` network calls**.
3. On the laptop, open `https://localhost:4173/hq`, disable Wi-Fi, and press `F5` to verify full offline survival.

### 4. Stage & Rehearsal Shortcuts
| Shortcut / Param | Action |
| :--- | :--- |
| **`?step=0..9`** | Preloads the exact in-memory state of `/hq` or `/field` after Click `n` of [`docs/DEMO.md`](docs/DEMO.md). |
| **`?mem=1`** | Clean in-memory session (zero IndexedDB writes, ideal for quick topology drills). |
| **`Shift + C`** | Toggles the docked `ChaosToolbar` (`1` GPZ Fault · `2` Conflict `#103/#102` · `3` Compound `2× GPZ` · `4` 2G Blip 2s · `5` Offline toggle · `⇧R` Reset). |
| **`Shift + R`** | Deterministic `<50 ms` reset across both `breaker-hq` and `breaker-field` IndexedDB stores back to `T0 18:00`. |

---

## Documentation Map

- [`docs/DEMO.md`](docs/DEMO.md) — Exact 3-minute live stage click path & verbal hook
- [`docs/SPEC.md`](docs/SPEC.md) — Mathematical specifications & acceptance criteria (`AC-01`..`AC-12`)
- [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md) — System topology, security boundary & file ownership map
- [`docs/PRODUCT.md`](docs/PRODUCT.md) — Institutional context, hard numbers & explicit non-goals
- [`docs/QA_DEFENSE.md`](docs/QA_DEFENSE.md) — Fact-checked technical & legal Q&A defense playbook
- [`docs/SPIKE.md`](docs/SPIKE.md) — Algorithm latency, CRDT conflict & wire-compression benchmark report
- [`docs/FRONTEND_GUIDE.md`](docs/FRONTEND_GUIDE.md) — Hook contract, screen-to-action map & visual tokens
- [`NOTES.md`](NOTES.md) — Post-wave stabilization & end-to-end verification ledger
- [`contracts/index.ts`](contracts/index.ts) — Locked shared contracts, 28 B codec & 22-node Warsaw dataset

---

## Data Attribution & License Credits

- **Warsaw Vector Basemap (`public/warsaw.geojson`):** Geometry for the Vistula River, district boundaries, bridges, and arterials is derived from **OpenStreetMap** data — **© OpenStreetMap contributors**, licensed under the **Open Database License (ODbL)**. Attribution is also displayed directly on the `/hq` tactical map.
- **Bundled Fonts:** `Doto`, `Geist`, and `Geist Mono` are bundled locally via `@fontsource/*` (SIL OFL 1.1) with zero external font network requests.
