# BREAKER — Master Product, Technology, Design & Narrative Bible (`BREAKER.MD`)

> **Purpose of This File:** Self-contained ground truth for auditing, verifying, or extending **BREAKER** in any fresh AI or human session with zero prior chat context.  
> **Competition:** BEST Hacking League 2026 (`[BHL][SW]`) — *Cyfrowa Tarcza: Systemy Odporne na Kryzys*  
> **Rubric Weights:** Innovation (`30%`) · Resilience Engineering (`20%`) · Practical Utility (`20%`) · Design & Stress-UX (`20%`) · Completeness & Sync/Conflict Handling (`10%`).

---

## 1. Executive Thesis & Verified Institutional Reality

### One-Sentence Pitch
Statutory crisis plans (*Siatka Bezpieczeństwa*) are static *"who calls whom"* tables, and traditional status maps only show what already broke; **BREAKER** is an **on-premise, offline-first cross-silo time engine** that recalculates the next **4 hours** of urban infrastructure dominoes (`Power → Water → Hospital Dialysis → LTE Comms`) from **28-byte field deltas** and computes in **`<1 ms`** where to deploy finite mobile generators before hospitals lose water and cellular towers go dark.

### What BREAKER Is — and Is NOT
* **NOT a fortune-teller:** Never claims to predict random transformer explosions. It activates **the second an initial fault is confirmed** and deterministically propagates finite backup-buffer depletion (`UPS`, `water hydro-tanks`, `diesel reserves`, `LTE tower batteries`).
* **NOT a citizen crowd-reporting app:** Zero chicken-and-egg mass civilian install requirement. Deployed **on-premise across Poland's 380 county and city crisis centers (314 `PCZK` + 66 `MCZK`)**, which operate **24/7/365** under Poland's *2007 Crisis Management Act* (e.g., *Stołeczne Centrum Bezpieczeństwa* in Warsaw or *PCZK Kłodzko*).
* **NOT an AI chatbot / LLM wrapper:** Zero chat inputs, zero free-text forms, zero OpenAI/Anthropic/cloud calls. 100% deterministic graph math, binary wire codecs, and causal CRDTs.

### Fact-Checked Polish Domain Truth (NIK & Statutory PZK — Never Misstate!)
1. **Do NOT claim cities "only have a plan for one hazard" or "have minute-by-minute physics tables":**  
   Under Poland's *Ustawa o zarządzaniu kryzysowym*, every city/county *Plan Zarządzania Kryzysowego (PZK)* covers multiple hazards via a **Safety Matrix (*Siatka Bezpieczeństwa*)** + equipment/phone inventories. However, the *Siatka Bezpieczeństwa* is a **static competency matrix** (*Podmiot wiodący / współpracujący* — who leads and whom to call) where power failures, water failures, and telecom outages sit in **separate rows**, with **zero dynamic cross-sector countdown engine**.
2. **Backed by official NIK (*Najwyższa Izba Kontroli*) audits:**
   * **NIK "Wodny Blackout" audit:** Explicitly found most Polish municipalities never analyzed how power outages cascade into water-supply loss, kept outdated "drawer" binders, and lacked operational coordination with water utilities.
   * **NIK September 2024 Flood audit (Kłodzko / Stronie Śląskie / Nysa):** Confirmed outdated crisis plans, broken real-time information flow between infrastructure operators and local HQs, and delayed evacuations when power, water, roads, and LTE towers failed simultaneously (forcing night boat evacuations of *Szpital Powiatowy w Nysie*).
3. **Cross-Operator SCADA Silos (Even in Warsaw):**  
   Power (*Stoen Operator / PGE*), water (*MPWiK*), district heating (*Veolia*), cellular towers (*4 private telcos*), and hospitals (*City / Marshal / Ministry* owners) run separate internal dispatch systems. Because exact feeder/pipe schematics are **classified critical-infrastructure data**, no city can upload them to AWS or external clouds—making BREAKER's **100% local-first / on-premise zero-cloud architecture** a hard legal & security requirement.
4. **Peacetime Value (No Shelfware):**  
   Used year-round on 24/7 duty for winter stress-testing (*"Which 2 substations put the most hospital beds at risk?"*) and multi-agency tabletop exercises; static topology updates sync automatically on station Wi-Fi without daily manual page refreshes.

---

## 2. Core Functional & Mathematical Mechanics (Must Be 100% Real)

### A. `AND / OR` Lag-Time Cascade Engine (`src/engine/cascade.ts`)
* Models **22 real Warsaw OSM/UKE anchors** (`WARSAW_MCZK_INSTANCE`: `Praga-Północ`, `Targówek`, `Śródmieście`).
* Each node defines `0..k` `DependencyRule` clauses (`POWER`, `WATER`, `COMMS`, `HEAT`):
  * **`OR` gate** (redundant supply, e.g., Grid OR Hospital Diesel): upstream fails when the **last** input fails (`max`).
  * **`AND` gate** (all inputs required): upstream fails when the **first** input fails (`min`).
  * Once upstream fails at `t_up`, the clause survives on `localBufferMinutes` (or field-reported `overriddenBufferMinutes`) until `t_up + buffer`. Node fails at the earliest failing clause (`min` across resources).
  * **Important edge rule:** Any non-`UP` status reported with `overriddenBufferMinutes === 0` (including radio-ingested `CRITICAL / 0m` or `DOWN / 0m`) fails immediately at `T+0`.
* **Canonical Warsaw Demo Timers (when `gpz-praga-polnoc` goes `DOWN` at `T=0`):**
  1. `pompownia-praga`: **`T+18m`** (`18m` booster UPS; `38,400` residents).
  2. `schron-osir-targowek`: **`T+55m`** (cross-district feeder; `900` evacuees).
  3. `szpital-praski-dializy`: **`T+65m`** (`bottleneckResource: 'WATER'` — `18m` pump + `47m` sterile post-RO buffer at the dialysis station, which needs continuous water pressure for reverse osmosis, **even though its own `agregat-szpital-praski` covers the full `240m` simulation window!** Realistically the generator holds ~12–48 h of fuel, typically ~24 h + fuel deliveries per § 30 MZ. `1,450` patients/staff).
  4. `lte-praga-centralna`: **`T+82m`** (**Comms Blackout Horizon** — `42,000` residents lose GSM/LTE; catalog autonomy of the 48 V DC packs is 2–4 h, but older lead-acid cells lose 30–50% of capacity in December frost).
  5. `schron-sp50-praga`: **`T+108m`**; `szpital-kopernika` (left-bank Powiśle cross-river pressure drop): **`T+113m`**.

### B. Safety-First Pessimistic CRDT (`src/sync/crdt.ts`)
* Events per `nodeNumericId` form a causal DAG via `parentHash -> crc32` (`STATUS_REPORT`, `RESOURCE_REQUEST`, `CONFLICT_RESOLVE`).
* **Why Naive Last-Write-Wins (LWW) Is Forbidden:** Without NTP in a blackout, smartphone clocks drift. In our demo, Street Patrol `#103` (`18:14` drifted clock, `parentHash: 0`) reports `pompownia-praga = BACKUP · 40m`, while Basement Crew `#102` (`18:10`, `parentHash: 0`) reports `DOWN · 0m + REQ: MOBILE_GENERATOR`.
  * Naive LWW picks `18:14` and predicts hospital failure at **`T+87m`** (a fatal **`+40m` error**).
  * **BREAKER Pessimistic CRDT:** Detects `>=2` unmerged causal leaves (order-independent across all arrival permutations!), flags `dispute != null`, takes worst severity (`DOWN`) and lowest buffer (`0m`), and pulls `Szpital Praski` immediately to **`T+47m`** (`-18m` vs catalog `65m`, `-193m` vs siloed `240m` power).
* Operator resolution emits a `28 B` `CONFLICT_RESOLVE` event advancing the causal head across all peers.

### C. Pruned `BREAK CASCADE` Cut-Set Optimizer (`src/engine/solver.ts`)
* Given finite MCZK reserves (`Agregat #1` 250 kVA `ETA 14m`, `Agregat #2` 160 kVA `ETA 19m`, `Cysterna #1` `ETA 22m`):
  1. **Physical Realism Guard:** Never places a trailer generator on a 110 kV substation (`canReceiveMobileGenerator === false` on all `SUBSTATION_GPZ` nodes).
  2. **Threatened-Node Pruning:** Filters candidates strictly to `canReceiveAsset && failsAtMinute !== null && failsAtMinute <= horizonMinutes` (`0.35 ms` on 22-node Warsaw; `~3–5 ms` on 132-node metro — `35x+` speedup).
  3. **ETA Margin Check:** Verifies asset arrives in time (`14m <= 47m` hospital deadline -> `+33m` margin; `19m <= 82m` LTE deadline -> `+63m` margin).
  4. **Optimal Output:** Selects **`Agregat #1 → Pompownia Praga`** + **`Agregat #2 → Węzeł LTE Praga`** (`~86%` preventable cascade reduction), saving `Szpital Praski` dialysis, `38,400` water users, and `42,000` GSM users—while honestly listing `Hala OSiR Targówek (T+55m)` under `POZA ZASIĘGIEM REZERWY` (requires evacuation / 3rd generator).
  5. **Closed-Loop Dispatch:** Clicking `ZADYSPONUJ ZASOBY` emits `DISPATCH_INTERVENTION` deltas (`56 B` for 2 assets), feeds `dispatchedAssetIds` into `simulateCascade` so red arcs collapse to rescued cyan on `/hq`, and pins an active `ROZKAZ // HQ` mission card onto `/field`.

### D. 28-Byte Binary Wire Codec & 4-Channel Graceful Degradation (`contracts/wireCodec.ts`, `src/sync/`)
* Fixed **`28-byte` `DataView` packet** (`10.1x` smaller than `282 B` JSON) protected by **IEEE CRC-32**. Zero topology data ever crosses the wire.
* All 4 channels feed one idempotent ingestion funnel:
  1. **On-Premise `Bun.serve` WebSocket Relay (`server/relay.ts` + `bun:sqlite`):** Exchanges only missing 28 B frames (`HELLO_SYNC` -> `DELTA_BATCH` / `PUSH_BINARY_DELTAS`) over fleeting 2G/LTE or station hotspot (`ws://` + `wss://` TLS support).
  2. **`BroadcastChannel` (`breaker-28b-bus`):** Same-laptop multi-tab sync. *(Critical demo detail: `/hq` and `/field` MUST use separate Dexie DB names `breaker-hq` and `breaker-field` so `simulatedOffline` genuinely isolates `/field`'s outbox before the 2G blip or QR scan!)*
  3. **1 Static QR Code (`qrcode` + `jsqr`):** Packs 1–10 unsynced outbox events (`28–280 B`) into a single coarse, glare-resistant static QR code (`BRK1:<base64>`) scannable via webcam in Airplane Mode.
  4. **19-Char VHF/TETRA Voice-Radio Code (`BRK1-N002-G000-90D5`):** Protected by **16-bit CCITT CRC**—dictatable in 4 seconds over standard SOR/OSP analog radio when all IP links are dead (`100%` single-digit mishear rejection).

---

## 3. Technology Stack & Hard Guardrails

* **Runtime & Package Manager:** `Bun` (`bun install`, `bun test`, `bun run dev`, `bun run relay`, `bun run build`). Zero native C++ `node-gyp` packages (`better-sqlite3` forbidden; use built-in `bun:sqlite`).
* **Frontend & Offline PWA:** `Vite` + `React 19` + `TypeScript 5` (`strict: true`, `noUncheckedIndexedAccess: true`) + `Tailwind CSS v4` + `vite-plugin-pwa` (Workbox precaching JS, CSS, local fonts, and `public/warsaw.geojson`; HTTPS enabled via basic-ssl/mkcert so Service Worker & mobile camera `getUserMedia` work on physical phones).
* **Storage & State:** `Dexie.js` (`IndexedDB`) + `Zustand` UI store.
* **Offline Map:** `d3-geo` + crisp React SVG over bundled `public/warsaw.geojson` (`<250 KB`, visible `© OpenStreetMap contributors (ODbL)` attribution). **Zero external tile fetches, zero Google Fonts network links, zero cloud APIs.**

---

## 4. Design System, Vibe & Clinical Microcopy Law

### Visual Identity ("Pixel-Brutalist C2 Tactical Terminal")
Inspired by *Anduril Lattice × Departure Mono × Factory.ai × TesterArmy*—industrial, stark, high-contrast life-safety hardware.
* **Strict Restrained Palette (LOCKED — Do NOT Add Magenta, Green-Rainbows, or Purple Gradients!):**
  * `#0a0a0a` HQ canvas (`#000000` pure OLED black on `/field` to conserve crew battery)
  * `#141414` docked panels · `#1c1c1c` cards · `1px` crisp structural borders (`0px` border-radius everywhere + `[  ]` corner target brackets)
  * `#ededed` stark white primary text & conflict stripe accent · `#8a8a8a` secondary · `#555e70` muted metadata & dormant web lines
  * **`#ff5a28` (Single Warm Alert Accent):** Solid fill = `AWARIA (DOWN)`; 50% Bayer pixel dither = `NA ZAPASIE (Ticking Buffer)`
  * **`#3fc4f4` (Single Cool Rescue Accent):** Counterfactual `BREAK CASCADE` preview, cut-bars `||`, rescued subgraphs, and commit dispatch CTAs
  * **`#2550e5` (Geography Only):** Horizontal pixel-scanline Vistula river ribbon (**NEVER** use `#2550e5` on UI borders or buttons!)
* **Typography Pairing (Polish Diacritics Safe!):**
  * **`Doto` (800 weight dot-matrix pixel):** Strictly for big `T+47m` countdowns and `86%` hero KPIs.
  * **`Geist` (400/500):** Facility names and Polish UI labels (flawless `ą ć ę ł ń ó ś ź ż`).
  * **`Geist Mono` (`tabular-nums`):** Bracketed badges `[ DELTA: 28 B ]`, `[ 0.35 ms ]`, timestamps, coordinates, and `BRK1 | N002 | G000 | 90D5` boxes.
* **Signature Visual Primitives:**
  1. **5 Geometric Node Silhouettes:** `Hexagon` (GPZ), `Diamond` (Water Pump), `Square+Cross` (Medical), `Triangle` (LTE), `Octagon` (Shelter/Heating).
  2. **Dual Concentric Hospital Ring (`Szpital Praski`):** Inner quiet ring (`własny prąd 240m`) + outer pulsing `#ff5a28` ring (`woda 65m → 47m`) visually proving cross-silo water starvation!
  3. **White Diagonal Conflict Stripes + `0 | 40m` Split Marker:** Encodes CRDT disputes via high-contrast pattern rather than extra colors.
  4. **10-Minute Pixel Runway Bars:** Unified 24-cell (`4h`) pixel bar across `/hq` queue, timeline, `/field` mission card, and pitch slides.
  5. **`45°/90°` Stepped Schematic Cascade Vectors** + faint `1px` stepped Warsaw district borders (`Praga-Północ`, `Targówek`, `Śródmieście`) & `52°15'N` edge reticles.
  6. **1-Bit Bayer-Dithered Operator Portraits (For Slides / Crew Switcher Only):** Stoic *Codec/Obra Dinn*-style portraits (`Dyżurny MCZK`, `Technik MPWiK #102` in hardhat/headlamp, `Energetyka/OSP #101` in rain with VHF radio, `Koordynator SOR`). **Zero cute cartoon mascots.**

### Clinical C2 Microcopy Law (Zero AI-Slop / Zero Narrator Prose in UI!)
Operators in a crisis center read **terse SCADA telemetry**, never conversational questions or pitch explanations:
* **FORBIDDEN in UI:** *"Co padnie najpierw"*, *"Co się dzieje?"*, *"Czego potrzebujesz?"*, *"Oba przyszły offline. Dopóki nie zdecydujesz..."*, *"Nowszy raport (LWW) dałby T+87m..."*, *"GPZ 110 kV nie przyjmie agregatu, szpital ma własny prąd..."*, *"zegar telefonu +5 min"* (impossible to know exact offset offline!), *"0 zapytań do chmury"* (rubric brag).
* **REQUIRED in UI:** `KOLEJKA KRYTYCZNA`, `TRYB LOKALNY [ DELTA: 28 B ]`, `KONFLIKT CRDT // POMPOWNIA PRAGA (#002)`, `REGUŁA: SAFETY-FIRST (WARIANT PESYMISTYCZNY)`, `PATROL #103 · BRAK NTP (GAŁĄŹ RÓWNOLEGŁA)`, `POZA ZASIĘGIEM REZERWY (1)`, `STAN OBIEKTU`, `ZAPOTRZEBOWANIE`, `ROZKAZ DYSPOZYCYJNY // HQ`.

---

## 5. Narration & 3-Minute Live Demo Flow (5-Minute Finalist Pitch)

1. **`0:00–0:55` · Kłodzko & Nysa (`15.09.2024`) + NIK "Wodny Blackout" Hook:**
   * Real story of September 15, 2024 (simultaneous loss of power, water, bridges, and LTE; Szpital Powiatowy w Nysie cut off).
   * Statutory *Siatka Bezpieczeństwa* = table of phone numbers with power, water, and telecoms in separate rows (confirmed by NIK "wodny blackout" & 2024 flood audits). Status maps show the past; BREAKER computes the next 4 hours offline.
2. **`0:55–2:10` · Live Offline Demo — Silent Hospital Water Death & Air-Gap CRDT Conflict:**
   * **Wi-Fi visibly OFF + `F5` reload** (`<150 ms` from Service Worker).
   * Crew `#101` logs `GPZ Praga = AWARIA (0m)` offline (`28 B`) -> 2s 2G blip syncs to `/hq` -> `Pompownia T+18m`, `OSiR T+55m`, **`Szpital Praski T+65m` (green inner power ring `240m`, burning outer water ring!)**, `LTE Praga T+82m` (`ZANIK GSM`).
   * Parallel offline conflict: Patrol `#103` (`40m`, no NTP) vs Airplane-Mode Phone `#102` in pump basement (`0m + REQ: AGREGAT`). Scan static QR via `/hq` webcam (or enter `BRK1-N002-G000-90D5` VHF code) -> **Pessimistic CRDT** flags white-striped conflict, rejects naive LWW's fatal `T+87m`, and updates `Szpital Praski` to **`T+47m`** -> operator resolves in 1 click (`28 B`).
3. **`2:10–3:20` · The 3-Second Silent `▶ PLAY 60×` & `0.35 ms` Rescue:**
   * Click `▶ PLAY 60×` — **3 full seconds of speaker silence** as cascade crosses the pixel Vistula to `Szpital Kopernika` and hits the `+82m ZANIK GSM` wall.
   * Click `SYMULUJ INTERWENCJĘ` (`0.35 ms`): GPZ 110 kV physically locked out; solver targets **`Pompownia Praga` (`ETA 14m`, `+33m` margin)** + **`Węzeł LTE Praga` (`ETA 19m`, `+63m` margin)** (`86% REDUKCJA KASKADY`, `Hala OSiR` flagged `BRAK REZERWY`).
   * Click `ZADYSPONUJ ZASOBY [ 56 B ]` -> map turns `#3fc4f4` cyan, GSM blackout clears, physical `#000000` OLED phone displays `ROZKAZ // HQ`.
4. **`3:20–4:45` · Durov Engineering Quadrant + Closing Line:**
   * `28 B` binary CRC-32 · Safety-First CRDT · `0.35 ms` pruned cut-set solver · `380 × PCZK/MCZK` (314 + 66) 24/7 on-premise instances.
   * Close: *„W blackoucie ludzie nie giną w pierwszej minucie, kiedy gaśnie światło — giną w 65. minucie, w ciszy między silosami. Dzięki BREAKER żaden szpital w Polsce nie zgaśnie po cichu.”*

---

## 6. Verification Checklist for Auditing Sessions (Pass / Fail Gate)

When auditing the repository against `BREAKER.MD`, verify every item below:

### Engineering & Resilience Checks
- [ ] **Zero Outbound Network:** `grep` confirms zero `https://` API/tile/Google-Font URLs in `src/` and `index.html`; `bun run build && bun run preview` survives Wi-Fi OFF + `F5` on both `/hq` and `/field` (`0` failed requests).
- [ ] **HTTPS Ready for Stage Phone:** `vite.config.ts` / `relay.ts` supports local HTTPS / `wss://` (or documented port-forwarding) so mobile `ServiceWorker` and camera `getUserMedia` work.
- [ ] **Isolated Demo Databases:** `/hq` and `/field` on the same browser origin use separate `IndexedDB` names (`breaker-hq` vs `breaker-field`) so `simulatedOffline` on `/field` does not leak through shared `IndexedDB` before sync!
- [ ] **Exact Cascade Math:** `GPZ Praga DOWN` yields `Pompownia 18m`, `OSiR 55m`, `Szpital Praski 65m (WATER)`, `LTE Praga 82m`, `SP 50 108m`, `Kopernika 113m`; any non-`UP` status with `0m` buffer (including VHF radio `G000`) triggers immediate `T+0` node failure (`Szpital Praski -> 47m`).
- [ ] **Order-Independent Pessimistic CRDT:** Ingesting `DEMO_SCENARIO_EVENTS` in all `6` permutations produces identical `dispute` state (`0m` pessimistic vs `40m` optimistic); `ConflictDrawer` collapses duplicate leaves with identical `(status, buffer, request)` and lets the operator select & resolve either branch.
- [ ] **Pruned Solver & Closed-Loop Calm:** Solver runs in `<5 ms`, never assigns a generator to `SUBSTATION_GPZ`, picks `pompownia-praga + lte-praga-centralna`, and clicking `ZADYSPONUJ` feeds `dispatchedAssetIds` into `simulateCascade` so red cascade arcs actually turn cyan/calm and `/field` shows the active mission!
- [ ] **All 4 Sync Transports Working:** `28 B` `Uint8Array` roundtrips cleanly across Bun WebSocket relay, `BroadcastChannel`, static QR (`qrcode` -> `jsqr` + stage glare preset fallback), and `BRK1-N002-G000-90D5` VHF code (rejecting 1-char CRC-16 typos).
- [ ] **Strict Checks Green:** `bun run typecheck` (covering `src/`, `server/`, `scripts/`, `contracts/`) and `bun test` pass `100%` with zero `.skip`/`.todo`.

### Design, Copy & Demo Polish Checks
- [ ] **Strict Palette Compliance:** Only `#0a0a0a`/`#000000`, `#141414`, `#1c1c1c`, `#ededed`, greys, `#ff5a28` alert, `#3fc4f4` rescue cyan, and `#2550e5` river water (`0px` corners, corner brackets, zero magenta/purple/shadcn rounded pills).
- [ ] **Signature Visuals Present:** `Doto` + `Geist` + `Geist Mono` (`tabular-nums`), pixel-scanline Vistula + district outlines + ODbL attribution, 5 geometric silhouettes, dual-ring `Szpital Praski` widget, 10-min pixel bars, full-height `ZANIK GSM` scrubber hatch (no wrapped `+4h`), and `60×` playback.
- [ ] **Zero AI-Slop Copy:** None of the forbidden conversational phrases appear anywhere in `/hq` or `/field`.
- [ ] **Instant Stage Reset:** `Shift+R` / `Reset` clears demo state in `<50 ms` across local DBs for instant Q&A re-runs.
