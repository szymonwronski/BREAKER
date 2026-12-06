# BREAKER — Product Definition (`docs/PRODUCT.md`)

> **One-Line Pitch:** Municipal crisis plans (*Siatka Bezpieczeństwa*) are static *"who calls whom"* competency matrices, and status maps only show what already broke. **BREAKER** adds the missing **live, offline-first cross-silo time engine**—recalculating the next 4 hours of infrastructure dominoes as real field deviations arrive (`28 B` packets) and computing in `<1 ms` where to deploy 2 mobile generators before hospital dialysis loses water and cellular towers go dark.

---

## 1. Users, Deployment Scale & Why Static Paper Plans Fail

BREAKER is deployed **on-premise across Poland's 380 county and city crisis centers (314 `PCZK` + 66 `MCZK` — from county offices like Kłodzko/Nysa up to Warsaw's Stołeczne Centrum Bezpieczeństwa)**, operating **24/7/365** under Poland's *Crisis Management Act*:
* **Outside crises (peacetime 24/7 duty):** Used for multi-agency tabletop exercises, winter stress-testing (*"What if 2 substations + 1 booster pump fail simultaneously at 40% fuel?"*), and routine outage coordination. Devices auto-sync static topology updates over station Wi-Fi—no manual daily refreshing required.
* **During crises (blackout / storm / flood / cyberattack):** Runs **100% local-first** in the browser (`PWA + IndexedDB`). Classified utility schematics stay strictly on authorized HQ machines; only **28-byte numeric event deltas** cross intermittent 2G/LTE, local HQ Wi-Fi, static QR codes, or 19-char VHF voice-radio codes.

### Why Statutory Crisis Plans (*Plany Zarządzania Kryzysowego*) Fail Under Compound Blackouts
1. **Competency Matrices, Not Dynamic Time Calculators (*Siatka Bezpieczeństwa* & NIK Audits):**  
   Under Poland's *2007 Crisis Management Act*, municipal and county plans (*MPZK / PPZK*) consist of a **Safety Matrix (*Siatka Bezpieczeństwa*)**—assigning lead/supporting institutions per hazard type in **separate rows** (power outage vs. water failure vs. telecom outage)—plus static phonebooks and asset inventories. **Supreme Audit Office (NIK) audits** on municipal *"water blackouts"* and the **September 2024 floods** explicitly found that local governments lacked cross-sector power-to-water failure analysis, suffered from outdated static binders, and had no live view when real buffers (aged/cold UPS dying at `0m` instead of catalog `18–60m`) diverged from nominal specs.
2. **Cross-Operator SCADA Silos (Even in Warsaw's 24/7 MSK/SCB):**  
   Power (`Stoen Operator / PGE`), water (`MPWiK`), heating (`Veolia`), LTE towers (`4 private telcos`), and hospitals (`City / Marshal / Ministry` owners) each run internal dispatch systems, **not a shared cross-sector cascade clock**—coordination happens by phone/TETRA radio, which breaks down under multi-point overload.
3. **380 Crisis Centers (314 `PCZK` + 66 `MCZK` — The Sept 2024 Kłodzko / Stronie Śląskie Lesson):**  
   We use Warsaw on our demo map so Politechnika Warszawska judges immediately recognize the geography—but the acute beachhead is the **380 crisis centers (314 `PCZK` + 66 `MCZK`)**, above all the county-level `PCZK`s that have zero enterprise GIS/SCADA, coordinating OSP fire brigades and waterworks off static Word/PDF binders that go blind the moment power and LTE drop.

### Primary Personas
1. **MCZK / PCZK Duty Coordinator (`/hq` — Laptop / Wall Display):**
   * Owns finite emergency reserves (e.g., **2 trailer-mounted diesel generators, 1 MPWiK water tanker**) while facing 15+ simultaneous alarms and contradicting field reports.
2. **Field Technical & Rescue Crew (`/field` — Smartphone in Gloved Hand, OLED `#000000`):**
   * Stoen power crews, MPWiK water technicians, and OSP/PSP firefighters inspecting substations and underground pumping rooms with zero cellular signal and dying phone batteries.

---

## 2. The Pain — With Hard Numbers

When `GPZ Praga-Północ (110/15 kV)` trips during a winter storm at `18:00`, **nobody dies in minute 1**—every facility silently flips to finite local buffers while looking "green" on traditional status boards:
* **`18 min` (`18:18`):** `Pompownia Strefowa Praga` exhausts its short booster UPS and drops district water pressure for **38,400 residents**.
* **`65 min` (`19:05`):** `Szpital Praski (SOR & Dialysis)` **has its own diesel for the entire 4-hour window and beyond** (realistically ~12–48 h, typically ~24 h + fuel deliveries per § 30 MZ)—so reactive HQ boards ignore it—**but its dialysis station's reverse-osmosis (RO) unit loses the continuous water pressure it needs, and the small sterile post-RO buffer runs out after 47 minutes (`18 + 47 = 65 min`)**, forcing emergency shutdown of dialysis for **1,450 patients/staff**.
* **`82 min` (`19:22`):** `LTE Praga-Centralna` base-station batteries die (catalog 2–4 h on 48 V DC packs, but older lead-acid cells lose 30–50% of capacity in December frost), plunging **42,000 residents** and field crews into a **total cellular blackout** before HQ dispatches evacuation or generator orders.
* **`-193 min` / `-18 min` Paper-Plan Drift:** On paper, `Szpital Praski`'s silo plan says **`SAFE · 240 min` (own diesel generator)**—`240 min` being the full simulation window, since the real tank lasts ~24 h—and even a textbook single-fault water calculation expects **`T+65 min`** (`18m` catalog pump UPS + `47m` sterile post-RO buffer). When MPWiK's basement crew reports offline that the aged pump UPS tripped immediately (`0m`), live reality drops to **`T+47 min`**—a fatal gap no static PDF binder updates in real time.
* **`+40 min` fatal clock-skew error:** When two offline crews report conflicting pump states without NTP (`BACKUP 40m` on a phone whose clock drifted +5 min ahead vs `DOWN 0m` from the basement), naive *Last-Write-Wins* miscalculates hospital failure at `T+87m` instead of `T+47m`—arriving after dialysis has already failed.
* **`10.1x` wire bloat:** Standard JSON REST payloads (~282 B + HTTP headers) stall on congested 2G; BREAKER packs every report/request into **28 raw bytes** (10 events = 280 B = **1 static QR code**).

---

## 3. The 10-Second Stage "WOW" Moment

With **Wi-Fi visibly OFF**, two offline field inputs (`GPZ Praga = DOWN` + conflicting `Pompownia Praga` basement QR/delta) merge into `/hq`:
1. **Pessimistic CRDT + Plan-Drift Alert** catches the parallel conflict (`40m` vs `0m`), crosses out the static paper plan (`~~PLAN PDF: 240m agregat / 65m katalog~~`), and locks onto live cross-silo reality: **`SZPITAL PRASKI FAILS IN 47 MIN`**.
2. Clicking **`▶ PLAY 60×`** animates glowing red cascade pulses across Warsaw (`Pompownia → Szpital Dializy → OSiR Shelter → T+82m GSM BLACKOUT ZONE`).
3. Hovering and clicking **`⚡ BREAK CASCADE (2 GENERATORS)`** in **`0.35 ms`** ignores the hospital's already-working power bus and targets the true choke points—**`Pompownia Praga` + `LTE Praga-Centralna`**—turning the doomed red subgraph **cyan/emerald live on screen**, saving **Szpital Praski + 42,000 LTE users + 38,400 water consumers** in one click.

---

## 4. Explicit Non-Goals (10 Hard Boundaries — DO NOT BUILD)

To ship a flawless, bug-free product in 24 hours, agents **MUST NOT** build any of the following:
1. **NO AI Chatbots / LLM API Wrappers:** Zero chat boxes, zero OpenAI/Anthropic runtime calls, zero natural-language "crisis assistants." All math is 100% deterministic local code.
2. **NO Citizen Mass-Market App:** Citizens do not install BREAKER; zero public crowd-reporting feed, zero social feed, zero push notifications to civilians.
3. **NO User Authentication / RBAC / Login Screens:** Crew ID (`#101`, `#102`) and Role (`/hq` vs `/field`) are selected via a 1-click switcher—never block demo flow behind login forms or JWTs.
4. **NO External Map Tile Servers:** Zero Mapbox, Google Maps, or live OpenStreetMap raster/vector tile fetches (`*.tile.openstreetmap.org` is forbidden—must work with Wi-Fi unplugged).
5. **NO Complex Electrical Power-Flow Physics:** Do not model AC phase angles, reactive power (kVAR), or hydraulic pipe-friction PDEs; model discrete **`AND`/`OR` dependency gates + minute buffers + `canReceiveMobileGenerator` physical guards**.
6. **NO Multi-County Cloud Federation UI:** Mention WCZK summary rollups in architecture docs only; build **one crisp `MCZK Warszawa` instance** with 3 switchable zones (`Praga-Północ`, `Targówek`, `Śródmieście`).
7. **NO Free-Text Field Messaging:** Field crews never type paragraphs; all status reports and resource requests (`Generator / Fuel / Water / Crew`) are 2-tap structured enums serialized into 28 bytes.
8. **NO Animated Multi-Frame Fountain QR Codes:** 1–10 events equal 28–280 bytes, which fits in **one static QR code**—never build fragile multi-frame animated QR scanners.
9. **NO Native Mobile Wrappers (Capacitor / React Native / BLE):** Pure installable Web PWA (`Service Worker + IndexedDB`).
10. **NO Heavy Graph Editor CRUD:** Include a clean **JSON/CIM Topology Import** button + **2-tap Field Edge Override**, not a full drag-and-drop Visio node authoring suite.

---

## 5. What Is REAL vs What Is SEEDED (Honest Engineering Matrix)

| Capability | Status | Exact Details |
| :--- | :---: | :--- |
| **Deterministic `AND`/`OR` Lag-Time Cascade Engine** | **REAL** | Live fixed-point propagation computing `degradesAtMinute`, `failsAtMinute`, `bottleneckResource`, causal chain, and `Comms Blackout Horizon`. |
| **`BREAK CASCADE` Optimal Cut-Set Solver** | **REAL** | Live combinatorial search with ETA arrival-margin guard (`etaMinutes <= failsAtMinute`) and `canReceiveMobileGenerator` physical realism check (`<1 ms` on Warsaw). |
| **28-Byte `DataView` Binary Wire Codec + CRC-32** | **REAL** | Exact bit-packed `Uint8Array(28)` serializer/deserializer (`10.1x` smaller than JSON) displayed live in telemetry bar. |
| **Pessimistic Safety-First CRDT & Conflict Inspector** | **REAL** | Causal `parentHash` leaf detection; preserves concurrent offline conflicts, enforces worst-case bound for alarms, and supports 1-click causal resolution. |
| **Offline PWA (`Service Worker` + `Dexie` IndexedDB)** | **REAL** | Survives Wi-Fi off + hard browser refresh (`F5`) on `/hq` and `/field` with `0` network requests. |
| **Multi-Transport Sync (WebSocket + BroadcastChannel + Static QR + 19-char VHF Code)** | **REAL** | Live Bun WebSocket relay + cross-tab `BroadcastChannel` + real `qrcode`/`jsqr` camera/paste air-gap sync + `BRK1-...` CRC-16 voice-radio code input. |
| **22 Warsaw Infrastructure Nodes (Coordinates & Names)** | **SEEDED (Real OSM/UKE)** | Real WGS84 coordinates and names (`GPZ Praga`, `Szpital Praski`, `SUW Filtry`, `UCK Banacha`, etc.) bundled in `contracts/sampleData.ts`. |
| **Feeder & Pipe Dependency Edges** | **SEEDED (Zonal Model + Importable)** | Real utility cable maps are classified; edges use a realistic zonal model tagged `OSM_ZONAL_MODEL` / `OPERATOR_GIS_CIM`, with live JSON import + field override support. |
| **Warsaw Vector Basemap (`public/warsaw.geojson`)** | **SEEDED (Bundled Offline)** | Pre-packaged simplified Warsaw districts, Vistula river polygon, and major bridges/arterials (~150–250 KB) rendered via `d3-geo` SVG. |
| **Emergency Fleet Pool & Storm Chaos Triggers** | **SEEDED** | 2 Mobile Generators (`250 kVA`, `160 kVA`) + 1 Water Tanker (`10,000 L`) + 1-click Chaos Simulator buttons for deterministic stage rehearsal. |
