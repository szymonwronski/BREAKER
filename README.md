<div align="center">

<img src="public/icons/favicon.svg" width="52" height="52" alt="BREAKER" />

# BREAKER

**Offline-First Urban Cascading-Failure Predictor & Cut-Set Intervention Optimizer**

*Status maps show what already broke. BREAKER computes the next 4 hours of cross-sector survival, offline.*

`0.35 ms Cut-Set Solver` · `28 B CRC-32 Frames` · `4-Channel Air-Gap Sync` · `0 Cloud Calls`

<br />

<img src="docs/screenshots/step-7-plan.png" alt="BREAKER HQ Command Cockpit showing 58.7% cascade reduction preview over Warsaw" width="100%" />

<sub><strong>HQ Command Cockpit (<code>/hq</code>):</strong> Sub-millisecond intervention plan deploying 2 mobile generators to true choke points (<code>Pompownia Praga</code> + <code>Węzeł LTE Praga</code>), cutting preventable cascade damage by <strong>58.7%</strong> and clearing the GSM blackout.</sub>

</div>

---

## Why BREAKER

- **Static plans cannot compute dominoes:** Municipal crisis plans (*Siatka Bezpieczeństwa*) list contacts per sector in separate rows. As NIK audits on water blackouts and the 2024 Kłodzko/Nysa floods showed, static binders fail when compound outages and degraded batteries collide.
- **Cross-silo blind spots:** `Szpital Praski` has 240 min of diesel power, yet loses dialysis water at `T+65m` when `Pompownia Praga` exhausts its 18 min UPS.
- **Zero-cloud sovereignty:** Classified utility feeder and pipe schematics never leave the local crisis center (`MCZK` / `PCZK`). Only opaque 28-byte numeric deltas move over the wire.

---

## Core Features

- **AND/OR Cascade Engine:** Deterministic 4-hour propagation across `POWER`, `WATER`, `COMMS`, and `HEAT` with zone-scoped GSM blackout horizons (`src/engine/`).
- **`<1 ms` Cut-Set Optimizer:** Pruned multi-asset solver with physical realism guards (never places a trailer generator on a 110 kV GPZ) and ETA arrival margins (`src/engine/solver.ts`).
- **Safety-First Pessimistic CRDT:** Causal `parentHash` fork detection immune to NTP-less clock drift. Alarms on worst-case bounds and shows drift vs. static catalog plans (`src/sync/crdt.ts`).
- **28 B Binary Codec & 4-Channel Sync:** Fixed `DataView` CRC-32 frames (`10.1x` smaller than JSON) degrading across WebSocket relay, `BroadcastChannel`, 1 static QR code (up to 10 events), and a 19-char CRC-16 VHF radio code (`contracts/wireCodec.ts`).
- **OLED Field Terminal & BYO Topology:** Gloved-hand `#000000` `/field` PWA with 2-tap multi-resource reporting, closed-loop HQ mission cards, auto-recall on grid repair, and offline JSON topology import with a built-in `PCZK Kłodzko` flood preset.

---

## Product Walkthrough

### 1. Active Cross-Silo Cascade (`?step=2`)
`GPZ Praga-Północ` drops at `T+0`. BREAKER maps the 4-hour domino chain: `Pompownia Praga` (`T+18m`), `Hala OSiR Targówek` (`T+55m`), `Szpital Praski` water starvation (`T+65m`, dual ring), `Węzeł LTE Praga` (`T+82m`), and cross-river `Szpital Kopernika` (`T+113m`).

<img src="docs/screenshots/step-2-cascade.png" alt="Active cross-silo cascade on Warsaw HQ map" width="100%" />

### 2. `+4h` Timeline Scrubber & GSM Blackout Zone (`?step=3`)
Scrubbing or playing (`15x` / `60x` / `180x`) to `T+90m (19:30)` previews wave-by-wave facility loss and overlays the hatched Praga cellular blackout zone.

<img src="docs/screenshots/step-3-scrubber.png" alt="Future scrubber at T+90m inside the GSM blackout zone" width="100%" />

### 3. Air-Gap QR / VHF Ingest & Pessimistic CRDT Conflict (`?step=5`, `?step=6`)
Offline crews report via optical QR (`jsQR`) or a 19-char CRC-16 VHF voice code (`BRK1-N002-G000-90D5`).

<img src="docs/screenshots/step-5-airgap.png" alt="Air-gap offline ingest modal with CRC-16 VHF verification" width="100%" />

When Patrol `#103` (drifted clock `18:14`) reports `40m` while Basement Crew `#102` (`18:10`) reports `0m + REQ: AGREGAT`, BREAKER rejects naive Last-Write-Wins (`T+87m`), flags the conflict (`0 | 40m`), and pulls `Szpital Praski` immediately to **`T+47m`** (`-18m` vs. static plan).

<img src="docs/screenshots/step-6-conflict.png" alt="Safety-first pessimistic CRDT conflict drawer" width="100%" />

### 4. Closed-Loop Dispatch (`?step=8`)
Dispatching (`56 B` = 2 x `28 B`) calms rescued subgraphs to cyan, clears the GSM blackout (`GSM OK >6h`), honestly flags out-of-reach nodes, and pushes mission cards to `/field`.

<img src="docs/screenshots/step-8-dispatched.png" alt="Dispatched and arrested cascade on HQ cockpit" width="100%" />

### 5. Mobile Field Crew Terminal (`/field` · OLED `#000000`)

<table>
  <tr>
    <td align="center" width="33%">
      <img src="docs/screenshots/field-report.png" alt="2-tap offline fault report" width="100%" />
      <br />
      <sub><strong>2-Tap Report (<code>28 B</code>)</strong><br />Status + multi-resource bitmask</sub>
    </td>
    <td align="center" width="33%">
      <img src="docs/screenshots/field-outbox-qr.png" alt="Offline static QR and VHF radio outbox" width="100%" />
      <br />
      <sub><strong>Air-Gap Outbox</strong><br />1 static QR + <code>BRK1</code> VHF code</sub>
    </td>
    <td align="center" width="33%">
      <img src="docs/screenshots/field-mission.png" alt="Active HQ mission dispatch card" width="100%" />
      <br />
      <sub><strong>Active HQ Mission</strong><br /><code>ETA 14m · +33m</code> margin + 1-tap ACK</sub>
    </td>
  </tr>
</table>

### 6. Offline Topology Import & `PCZK Kłodzko` Preset
Any Polish county (`380` `PCZK` / `MCZK`) can validate and hot-load local GIS/JSON graphs offline, including the built-in 8-node `PCZK Kłodzko / Nysa` flood archetype.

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

- **Wire format:** Fixed `28 B` frame (`eventType`, `nodeNumericId`, `status`, multi-need bitmask / dispatch metadata, `bufferMinutes`, 48-bit HLC, causal `parentHash`, IEEE CRC-32).
- **Verified performance:** `0.10-0.35 ms` solver on 22 nodes (`1.87-5.68 ms` on 132 nodes, `35-47x` lossless pruning speedup), `0` outbound requests on offline `F5` (33 precached PWA assets), and a unified fail-time model verified by a 1,500-DAG differential fuzz test.
- **Honest scope:** Cascade engine, cut-set solver, CRDT, 28 B codec, offline PWA, and Bun relay are 100% real. Warsaw (22 nodes) and Kłodzko (8 nodes) use real OSM/UKE coordinates with replaceable zonal dependency graphs.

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
bun install                  # Install dependencies (Bun only)
bun test && bun run typecheck # Run full test suite & strict tsc -b
bun run dev                  # Start HTTPS dev server (/hq and /field)
bun run relay                # Optional on-premise WebSocket relay (:8787)
bun run build && bun run preview # Production offline PWA over LAN HTTPS (:4173)
```

- **Multi-device sync:** Start `bun run relay` first, then open `/hq?relay=1` and `/field?relay=1` (add `&room=<id>` to isolate sessions; persisted in `sessionStorage`).
- **Airplane-mode phone test:** Load `https://<laptop-LAN-IP>:4173/field` once on local Wi-Fi, enable Airplane Mode, and reload (`0` network calls).
- **Stage shortcuts:** `?step=0` to `?step=9` (demo presets), `?mem=1` (in-memory session), `Shift+C` (`ChaosToolbar`), `Shift+R` (`<50 ms` reset).

---

## Docs & Credits

**Docs:** [`DEMO.md`](docs/DEMO.md) · [`SPEC.md`](docs/SPEC.md) · [`ARCHITECTURE.md`](docs/ARCHITECTURE.md) · [`PRODUCT.md`](docs/PRODUCT.md) · [`QA_DEFENSE.md`](docs/QA_DEFENSE.md) · [`SPIKE.md`](docs/SPIKE.md) · [`contracts/`](contracts/index.ts)

**Credits:** `public/warsaw.geojson` derived from OpenStreetMap (**© OpenStreetMap contributors**, ODbL). Local fonts (`Doto`, `Geist`, `Geist Mono`) bundled via `@fontsource/*` (SIL OFL 1.1).
