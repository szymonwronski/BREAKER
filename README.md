# BREAKER — Offline-First Urban Cascading-Failure Predictor & Intervention Optimizer

> **BEST Hacking League 2026 (`[BHL][SW]`) — *Cyfrowa Tarcza: Systemy Odporne na Kryzys***

Every Polish municipality and county operates a statutory *Plan Zarządzania Kryzysowego* built around a static **Safety Matrix (*Siatka Bezpieczeństwa*)**—a PDF table of *"who leads and whom to call"* where power, water, and telecom outages sit in separate rows. As **Supreme Audit Office (NIK) audits on "water blackouts" and the September 2024 Kłodzko/Nysa floods** proved, static binders have **no live cross-sector countdown engine** when compound faults, frost-degraded batteries, and disconnected operator silos collide without internet.

**BREAKER** is a **100% offline-first, on-premise cross-silo time engine** for municipal and county crisis centers (`MCZK` / `PCZK`). The moment an initial outage is confirmed, BREAKER propagates finite backup buffers (`UPS`, hospital hydro-tanks, diesel reserves, LTE tower batteries) across the next **4 hours**, resolves conflicting offline field reports safely via a **Pessimistic CRDT**, and computes in **`<1 ms`** where to deploy finite mobile generators before hospitals lose water pressure and districts enter a GSM/LTE blackout.

---

## Live Screenshots (Warsaw `MCZK` Scenario, 1920×1080)

### 1. Act I — Cross-Silo Domino & Comms Blackout Horizon (`?step=2`)
`GPZ Praga-Północ` drops at `T+0`. BREAKER immediately flags cross-silo water loss at `Szpital Praski` (`T+65m` despite `240m` of hospital diesel), cross-river pressure risk at `Szpital Kopernika` (`T+113m`), and the cellular blackout wall at `Węzeł LTE Praga` (`T+82m`).

![Act I Active Cascade](docs/screenshots/step-2-cascade.png)

### 2. Act II — Air-Gap Sync & Safety-First Pessimistic CRDT Conflict (`?step=6`)
Patrol `#103` (drifted clock, no NTP) reports `Pompownia Praga = 40m` while Basement Crew `#102` sends `0m + REQ: AGREGAT` over static QR or VHF voice code (`BRK1-N002-G000-90D5`). Instead of naive Last-Write-Wins (`T+87m`), BREAKER surfaces the conflict and pulls `Szpital Praski` immediately to **`T+47m`** (`-18m` vs static plan `65m`).

![Act II CRDT Conflict](docs/screenshots/step-6-conflict.png)

### 3. Act III — `<1 ms` `BREAK CASCADE` Cut-Set Preview (`?step=7`)
Respecting physical realism (`canReceiveMobileGenerator: false` on 110 kV GPZ substations) and travel ETAs, the pruned solver targets **`Pompownia Praga` (`Agregat #1`, ETA `14m`, `+33m` margin)** and **`Węzeł LTE Praga` (`Agregat #2`, ETA `19m`, `+63m` margin)**—cutting preventable cascade damage by **58.7%** (`82,700` residents, 2 hospitals, GSM blackout cleared) while honestly flagging `Hala OSiR Targówek` (`T+55m`) as out of reserve reach.

![Act III Optimal Plan Preview](docs/screenshots/step-7-plan.png)

### 4. Act III — Closed-Loop Dispatch & Arrested Cascade (`?step=8`)
Dispatching (`56 B` = 2 × `28 B`) calms the rescued subgraphs to cyan, clears the GSM blackout warning (`GSM UTRZYMANE (>6H)`), and pins an actionable `ROZKAZ DYSPOZYCYJNY // HQ` mission card onto the mobile `/field` OLED terminal.

![Act III Dispatched State](docs/screenshots/step-8-dispatched.png)

---

## Architecture & Security Boundary

Classified municipal feeder and pipe schematics **never leave the local crisis center** and **never travel over the wire**. Only fixed **28-byte binary CRDT frames** (numeric node IDs, status, buffer minutes, HLC clock, causal parent hash, IEEE CRC-32) sync between `/field` crews and `/hq`.

```mermaid
flowchart LR
  subgraph FIELD["Field Crew PWA (/field · OLED #000000)"]
    F_UI["2-Tap Crew UI + Mission Card"] --> F_DB[("Dexie IndexedDB\nbreaker-field")]
    F_DB --> F_CODEC["28 B Binary Codec\n+ 19-char VHF Code"]
  end

  subgraph SYNC["4-Channel Graceful Degradation (Zero Topology on Wire)"]
    C1["1. Fleeting 2G/LTE or LAN Wi-Fi\n(Bun WebSocket Relay)"]
    C2["2. Same-Device Tabs\n(BroadcastChannel)"]
    C3["3. Total Blackout Courier\n(1 Static QR Code · BRK1:)"]
    C4["4. Analog Voice Radio\n(19-char CRC-16 VHF Code)"]
  end

  subgraph ONPREM["MCZK / PCZK On-Premise Boundary (Zero Cloud Calls)"]
    RELAY["Bun Sync Relay (server/relay.ts)\nbun:sqlite append-only log"]
    HQ_DB[("Dexie IndexedDB\nbreaker-hq + Local Topology")]
    CRDT["Safety-First Pessimistic CRDT\n(src/sync/crdt.ts)"]
    ENG["AND/OR Cascade Engine\n+ Pruned Cut-Set Solver\n(src/engine/)"]
    HQ_UI["HQ Command Cockpit (/hq)\nOffline warsaw.geojson SVG"]
  end

  F_CODEC --> C1 & C2 & C3 & C4
  C1 <--> RELAY <--> HQ_DB
  C2 <--> HQ_DB
  C3 & C4 --> HQ_DB
  HQ_DB --> CRDT --> ENG --> HQ_UI
  HQ_UI -- "28 B Dispatch / Resolve" --> HQ_DB
```

---

## Offline & Sync Design

- **100% Zero Cloud / Zero Outbound Requests (`AC-01`):** Production builds (`vite-plugin-pwa` + Workbox) precache all JS, CSS, bundled `@fontsource/*` woff2 fonts (with Polish `latin-ext` diacritics), and `public/warsaw.geojson` (`59 KB`). Both `/hq` and `/field` survive hard reload (`F5`) with Wi-Fi disabled (`0` failed requests).
- **Exact 28-Byte Binary Wire Format (`contracts/wireCodec.ts`):** Fixed `DataView` packet (`10.1×` smaller than equivalent JSON) protected by **IEEE CRC-32**, with a single idempotent ingestion funnel (`ingestEvents`) shared across all 4 transports.
- **Safety-First Pessimistic CRDT (`src/sync/crdt.ts`):** Tracks causal `parentHash -> crc32` forks per node (immune to drifted clocks without NTP). Concurrent unmerged leaves trigger an explicit dispute and evaluate cascades using independent worst-case bounds (`max` severity, `min` buffer) until resolved with a causal `CONFLICT_RESOLVE` event.
- **Per-Route Database Isolation (`NOTES.md` §6.1):** `/hq` (`breaker-hq`) and `/field` (`breaker-field`) use separate IndexedDB instances so single-laptop rehearsals genuinely queue offline `/field` reports in the outbox until a 2G blip, QR scan, or VHF code ingest.
- **Air-Gap Fallbacks (`src/sync/qr.ts`):** Packs up to 10 unsynced events (`280 B`) into one coarse static QR code (`BRK1:<base64>`) scannable via webcam (`jsqr`) AND generates a 19-character CRC-16 checksummed VHF voice-radio code (`BRK1-N002-G000-90D5`) that rejects single-digit transcription errors.

---

## Technologies Used

| Layer | Technology | Role |
| :--- | :--- | :--- |
| **Runtime & Test Runner** | **Bun** (`v1.4+`, `bun:sqlite`, `bun test`) | Package manager, unit/integration test runner, and zero-C++-addon on-premise WebSocket relay |
| **Frontend & Build** | **Vite 7** + **React 19** + **TypeScript 5** (`strict`, `noUncheckedIndexedAccess`) | SPA cockpit (`/hq`) and mobile OLED terminal (`/field`) |
| **Styling & Offline Fonts** | **Tailwind CSS v4** + `@fontsource/{doto,geist,geist-mono}` | Locked pixel-brutalist C2 design tokens (`0px` radius, bundled Polish woff2 fonts) |
| **Offline PWA & Storage** | **`vite-plugin-pwa` (Workbox)** + **Dexie.js** (`IndexedDB`) + **Zustand** | Offline precaching, per-route local-first event logs & outboxes, ephemeral UI state |
| **Offline Vector Map** | **`d3-geo`** + React SVG + bundled `public/warsaw.geojson` | Schematic + geographic Warsaw map with zero external map tile fetches |
| **Air-Gap Sync** | **`qrcode`** + **`jsqr`** + custom 28 B `DataView` / CRC-32 / CRC-16 codecs | Static outbox QR generation, webcam scanning, and 19-char VHF voice-radio fallback |
| **On-Premise Relay** | **`Bun.serve` WebSocket** + **`bun:sqlite`** (`server/relay.ts`) | Delta-only `HELLO_SYNC` / `PUSH_BINARY_DELTAS` relay with optional `wss://` TLS |

---

## How to Run

### Local Development
```bash
# Install dependencies (Bun only — never npm/yarn)
bun install

# Run full unit & end-to-end test suite (350+ tests)
bun test

# Run strict multi-project TypeScript check (src, tests, server, scripts, contracts)
bun run typecheck

# Start Vite dev server (self-signed HTTPS on all LAN interfaces)
bun run dev
# Open /hq (desktop command cockpit) and /field (mobile crew OLED terminal)
```

### Optional On-Premise Sync Relay
The WebSocket relay is **opt-in** (`?relay=1` query parameter) so offline reloads make zero failed socket requests when no relay is running. **If using the relay on stage, start it before opening `/hq` and `/field`** (`NOTES.md` §9.5):

```bash
# Start relay on ws://localhost:8787 (or set BREAKER_TLS_CERT & BREAKER_TLS_KEY for wss://)
bun run relay
```

### Production Offline PWA & Physical Phone Setup (Over HTTPS)
Service Workers and mobile webcam access (`getUserMedia`) require a secure context (`https://` or `localhost`). `vite.config.ts` bundles `@vitejs/plugin-basic-ssl` so phones on the same Wi-Fi/hotspot can pre-load the PWA offline:

```bash
# 1. Build production PWA (emits dist/sw.js precaching warsaw.geojson and local fonts)
bun run build

# 2. Serve production build over self-signed HTTPS on all LAN interfaces (port 4173)
bun run preview
```

1. On the physical phone (same Wi-Fi/hotspot as the laptop), open `https://<laptop-LAN-IP>:4173/field`.
2. Accept the one-time self-signed certificate warning and let the page finish loading (Workbox activates and precaches all 29 assets).
3. Switch the phone to **Airplane Mode** and reload (`F5` / pull-to-refresh) — `/field` boots offline with `0` network calls.
4. On the laptop, open `https://localhost:4173/hq`, disable Wi-Fi, and press `F5` to prove full offline survival.

### Demo & Rehearsal Shortcuts
- **`?step=0..9`**: Preloads the exact state of `/hq` or `/field` after Click `n` of [`docs/DEMO.md`](docs/DEMO.md) (in-memory, instant).
- **`Shift + C`**: Toggles the stage `ChaosToolbar` (`1` Awaria GPZ, `2` Konflikt `#103/#102`, `3` Blip 2G 2s, `4` Tryb offline, `⇧R` Reset).
- **`Shift + R`**: Deterministic `<50 ms` reset across local databases back to `T0 18:00` nominal baseline.

---

## Documentation Map

- [`docs/DEMO.md`](docs/DEMO.md) — Exact 3-minute live stage click path
- [`docs/SPEC.md`](docs/SPEC.md) — Mathematical formulas and acceptance criteria (`AC-01`..`AC-12`)
- [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md) — System topology, security boundary, and file map
- [`docs/FRONTEND_GUIDE.md`](docs/FRONTEND_GUIDE.md) — Hook contract, screen-to-action map, and locked visual tokens
- [`docs/TASKS.md`](docs/TASKS.md) — Full Wave 1–3 task breakdown
- [`docs/SPIKE.md`](docs/SPIKE.md) — Benchmarked Go/No-Go algorithm spike (`bun run spike`)
- [`NOTES.md`](NOTES.md) — Post-wave stabilization & verification ledger
- [`contracts/`](contracts/index.ts) — Locked shared TypeScript schemas, 28-byte wire codec, and 22-node Warsaw dataset

---

## Data Attribution & License Credits

- **Warsaw Basemap (`public/warsaw.geojson`):** Map geometry (Vistula River, district boundaries, bridges, and arterials) is derived from **OpenStreetMap** data — **© OpenStreetMap contributors**, licensed under the **Open Database License (ODbL)**. Attribution is also displayed directly on the `/hq` tactical map.
- **Bundled Fonts:** `Doto`, `Geist`, and `Geist Mono` are bundled locally via `@fontsource/*` packages (SIL OFL 1.1) with zero external font requests.
