<div align="center">

<img src="public/icons/favicon.svg" width="52" height="52" alt="BREAKER" />

# BREAKER

**Offline-First Urban Cascade Predictor & Crisis Intervention Engine**

*Status maps show what already broke. BREAKER calculates the next 4 hours of urban dominoes and breaks the cascade, offline.*

`0.35 ms Cut-Set Solver` · `28 B CRC-32 Frames` · `4-Channel Air-Gap Sync` · `0 Cloud Calls`

**[Launch Live App -> breaker-vert.vercel.app](https://breaker-vert.vercel.app/)**

<br />

<img src="docs/screenshots/step-7-plan.png" alt="BREAKER HQ Command Cockpit showing 58.7% cascade reduction preview over Warsaw" width="100%" />

<sub><strong>HQ Command Cockpit (<code>/hq</code>):</strong> Optimal cut-set computed in <code>&lt;1 ms</code>. Two mobile generators on <code>Pompownia Praga</code> and <code>Węzeł LTE Praga</code> cut preventable cascade damage by <strong>58.7%</strong>, protect <strong>2 hospitals and 82,700 residents</strong>, and clear the GSM blackout.</sub>

</div>

---

## Live App

- **Launch BREAKER:** https://breaker-vert.vercel.app/
- **HQ Command Cockpit (Desktop):** https://breaker-vert.vercel.app/hq
- **Field Crew OLED Terminal (Mobile):** https://breaker-vert.vercel.app/field
- **Try offline:** Load once, turn off Wi-Fi (or enable Airplane Mode), and press `F5` (`0` network calls). Append `?step=0` to `?step=9` to jump to any scenario step.

---

## Why BREAKER

- **Binders do not tick:** Statutory crisis plans (*Siatka Bezpieczeństwa*) separate power, water, and telecoms into static tables. NIK audit `P/23/087` (0/10 municipalities prepared for a "water blackout") and the Sept 15, 2024 Nysa/Kłodzko flood (which cut power, water, and comms at Nysa County Hospital, forcing boat evacuations) proved paper matrices go blind under compound faults.
- **Hospitals fail silently:** `Szpital Praski` runs on diesel power for ~24 h (12-48 h + fuel deliveries per § 30 MZ, outlasting the 4 h window) and holds a 12 h domestic water reserve (§ 29 MZ), so siloed boards mark it safe. Its 15-chair dialysis station still halts at `T+65m`: reverse osmosis (120-190 L/session) needs continuous mains pressure, and once `Pompownia Praga` exhausts its 18 min UPS, the small sterile post-RO buffer lasts 47 min.
- **Schematics never touch the cloud:** Utility feeder and pipe graphs are classified. BREAKER runs on-premise across Poland's 380 crisis centers (`314 PCZK` + `66 MCZK`), syncing only opaque 28-byte deltas.

---

## Core Features

- **4-Hour Cross-Silo Cascade Engine:** Propagates `AND`/`OR` dependencies across `POWER`, `WATER`, `COMMS`, and `HEAT`, pinpointing exact failure times and zone GSM blackouts (`src/engine/`).
- **`<1 ms` Cut-Set Optimizer:** Ranks mobile generator and water tanker placements against real travel ETAs and physical guards, never assigning a trailer generator to a 110 kV substation (`src/engine/solver.ts`).
- **Clock-Skew-Safe Pessimistic CRDT:** Detects conflicting offline reports via causal `parentHash` without NTP, alarms on worst-case bounds, and highlights drift against static paper plans (`src/sync/crdt.ts`).
- **28-Byte Binary Sync & Air-Gap Fallbacks:** Packs status, multi-resource requests, and CRC-32 into 28 bytes (`10.1x` smaller than JSON), degrading from WebSocket/LAN to 1 static QR code or a 19-char CRC-16 VHF voice code (`contracts/wireCodec.ts`).
- **Gloved-Hand OLED Terminal (`/field`):** Pure `#000000` mobile PWA for 2-tap offline reporting, closed-loop HQ mission cards, automatic asset recall on grid repair, and offline GIS/JSON topology imports.

---

## Product Walkthrough

### 1. First Domino & Hidden Cross-Silo Failure (`?step=2`)
`GPZ Praga-Północ` trips at `T+0`. Within milliseconds, BREAKER exposes the downstream chain: `Pompownia Praga` (`T+18m`), `Hala OSiR Targówek` (`T+55m`), `Szpital Praski` dialysis RO pressure loss (`T+65m`, dual ring), `Węzeł LTE Praga` (`T+82m`, aged 48 V DC packs losing 30-50% capacity in December frost vs. 2-4 h catalog spec), and cross-river `Szpital Kopernika` (`T+113m`).

<img src="docs/screenshots/step-2-cascade.png" alt="Active cross-silo cascade on Warsaw HQ map" width="100%" />

### 2. Scrubbing Into the Blackout (`?step=3`)
Play (`15x` / `60x` / `180x`) or scrub to `T+90m (19:30)` to watch facilities drop wave by wave as the hatched Praga GSM blackout closes over the right bank.

<img src="docs/screenshots/step-3-scrubber.png" alt="Future scrubber at T+90m inside the GSM blackout zone" width="100%" />

### 3. Air-Gap Sync & Pessimistic Conflict Resolution (`?step=5`, `?step=6`)
When IP networks die, HQ ingests field reports via webcam QR (`jsQR`) or a 4-second CRC-16 VHF radio code (`BRK1-N002-G000-90D5`).

<img src="docs/screenshots/fota.png" alt="Live webcam QR ingest receiving a 28 B CRC-32 packet from a phone in offline mode" width="100%" />

Patrol `#103` (clock skewed to `18:14`) estimates `40m` left; Basement Crew `#102` (`18:10`) reports `0m + REQ: AGREGAT`. Naive Last-Write-Wins would delay the alarm to `T+87m`. BREAKER flags the split (`0 | 40m`) and snaps `Szpital Praski` immediately to **`T+47m`** (`-18m` ahead of the static plan).

<img src="docs/screenshots/step-6-conflict.png" alt="Safety-first pessimistic CRDT conflict drawer" width="100%" />

### 4. Arresting the Cascade (`?step=8`)
One click dispatches `56 B` (`2 x 28 B`), locking rescued subgraphs to cyan, clearing the GSM blackout (`GSM OK >6h`), honestly listing out-of-reach sites, and pushing live orders to `/field`.

<img src="docs/screenshots/step-8-dispatched.png" alt="Dispatched and arrested cascade on HQ cockpit" width="100%" />

### 5. Built for Wet Gloves & Dead Batteries (`/field` · OLED `#000000`)

<table>
  <tr>
    <td align="center" width="33%">
      <img src="docs/screenshots/field-report.png" alt="2-tap offline fault report" width="100%" />
      <br />
      <sub><strong>2-Tap Offline Report (<code>28 B</code>)</strong><br />Fault status + multi-need bitmask</sub>
    </td>
    <td align="center" width="33%">
      <img src="docs/screenshots/field-outbox-qr.png" alt="Offline static QR and VHF radio outbox" width="100%" />
      <br />
      <sub><strong>Zero-Signal Outbox</strong><br />1 static QR + 19-char VHF code</sub>
    </td>
    <td align="center" width="33%">
      <img src="docs/screenshots/field-mission.png" alt="Active HQ mission dispatch card" width="100%" />
      <br />
      <sub><strong>Closed-Loop HQ Order</strong><br /><code>ETA 14m · +33m</code> margin · 1-tap ACK</sub>
    </td>
  </tr>
</table>

### 6. Ready for All 380 Crisis Centers: 314 `PCZK` + 66 `MCZK` (`PCZK Kłodzko` Preset)
Drop any local GIS/JSON graph into `/hq` offline, or switch in one click to the built-in 8-node `PCZK Kłodzko / Nysa` flood topology.

<img src="docs/screenshots/klodzko-preset.png" alt="Built-in PCZK Klodzko 8-node flood topology cascade" width="100%" />

---

## Architecture

```mermaid
flowchart LR
  subgraph FIELD["Field PWA (/field · OLED)"]
    F_UI["2-Tap UI + Mission Card"] --> F_DB[("Dexie DB\nbreaker-field")] --> F_CODEC["28 B Codec\n+ VHF Code"]
  end

  subgraph SYNC["4-Channel Fallback (0 Topology on Wire)"]
    C1["1. WebSocket Relay (2G / LAN)"]
    C2["2. BroadcastChannel (Local Tabs)"]
    C3["3. 1 Static QR (BRK1:)"]
    C4["4. 19-char CRC-16 VHF Radio"]
  end

  subgraph ONPREM["On-Premise HQ Boundary (0 Cloud Calls)"]
    RELAY["Bun Relay (server/relay.ts)\nbun:sqlite WAL"]
    HQ_DB[("Dexie DB\nbreaker-hq + Topology")]
    CORE["Pessimistic CRDT +\nCascade & Cut-Set Engine"]
    HQ_UI["HQ Cockpit (/hq)\nOffline warsaw.geojson"]
  end

  F_CODEC --> C1 & C2 & C3 & C4
  C1 <--> RELAY <--> HQ_DB
  C2 <--> HQ_DB
  C3 & C4 --> HQ_DB
  HQ_DB --> CORE --> HQ_UI
  HQ_UI -- "28 B Dispatch / Resolve" --> HQ_DB
```

- **28-Byte Wire Contract:** Fixed `DataView` frame carrying event type, numeric facility ID, status, multi-need bitmask or dispatch ETA, remaining minutes, 48-bit HLC, causal `parentHash`, and IEEE CRC-32.
- **Benchmarked & Fuzz-Tested:** `0.10-0.35 ms` solver on 22 nodes (`1.87-5.68 ms` on 132 nodes, `35-47x` lossless pruning speedup), `0` outbound requests on offline `F5` (33 precached assets), and 482 passing tests including a 1,500-DAG differential fuzz test.
- **Real vs. Seeded:** Cascade engine, cut-set solver, CRDT, 28 B codec, offline PWA, and Bun relay are 100% real. Warsaw (22 nodes) and Kłodzko (8 nodes) pair real OSM/UKE coordinates with importable zonal dependency graphs.

---

## Tech Stack

| Layer | Stack |
| :--- | :--- |
| **Runtime & Relay** | Bun (`bun:sqlite`, `Bun.serve`, `bun test`), optional `Dockerfile.relay` |
| **Frontend** | Vite 7, React 19, TypeScript 5.9 (`strict`), Tailwind CSS v4, `@fontsource/{doto,geist,geist-mono}` |
| **Offline & State** | `vite-plugin-pwa` (Workbox), Dexie.js (per-route IndexedDB), Zustand |
| **Map & Air-Gap** | `d3-geo` + bundled `public/warsaw.geojson` (`59 KB`), `qrcode`, `jsqr`, custom CRC-32 / CRC-16 |

---

## Quick Start

```bash
bun install                      # Install dependencies (Bun only)
bun test && bun run typecheck    # Run 482 tests & strict tsc -b
bun run dev                      # Start local HTTPS dev server (/hq, /field)
bun run relay                    # Optional on-premise WebSocket relay (:8787)
bun run build && bun run preview # Production offline PWA over LAN HTTPS (:4173)
```

- **Multi-device sync:** Start `bun run relay` first, then open `/hq?relay=1` and `/field?relay=1` (add `&room=<id>` to isolate sessions; persisted in `sessionStorage`).
- **Airplane-mode phone test:** Load `https://<laptop-LAN-IP>:4173/field` once on local Wi-Fi, enable Airplane Mode, and reload (`0` network calls).
- **Stage shortcuts:** `?step=0` to `?step=9` (demo presets), `?mem=1` (in-memory session), `Shift+C` (`ChaosToolbar`), `Shift+R` (`<50 ms` reset).

---

## Docs & Credits

**Docs:** [`DEMO.md`](docs/DEMO.md) · [`SPEC.md`](docs/SPEC.md) · [`ARCHITECTURE.md`](docs/ARCHITECTURE.md) · [`PRODUCT.md`](docs/PRODUCT.md) · [`QA_DEFENSE.md`](docs/QA_DEFENSE.md) · [`SPIKE.md`](docs/SPIKE.md) · [`contracts/`](contracts/index.ts)

**Credits:** `public/warsaw.geojson` derived from OpenStreetMap (**© OpenStreetMap contributors**, ODbL). Local fonts (`Doto`, `Geist`, `Geist Mono`) bundled via `@fontsource/*` (SIL OFL 1.1).
