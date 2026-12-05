# BREAKER — Visual System & Claude Design Inspiration Guide (`docs/DESIGN.md`)

> **Purpose:** Reference spec & ready-to-paste prompts for generating our Design System and `/hq` + `/field` screens in **Claude Design**.  
> **Vibe:** *Swiss Air-Traffic Control × Palantir Gotham × Bloomberg Terminal* — clinical, calm, high-contrast life-safety instrumentation.

---

## 1. Anti-AI-Slop Manifesto (What Judges Hate vs What Wins)

* **NEVER DO THIS:** Purple/indigo radial blurs, glassmorphic frosted cards, rounded `2xl` startup pills, bouncy spring animations, D3 force-directed hairball graphs, emoji badges (`🔥`, `🚨`), or jittering proportional-width countdown numbers.
* **DO THIS INSTEAD:**
  * Crisp **1px hairline structural borders** (`#1E293B`) with tight `2px–4px` industrial corners.
  * **Quiet when nominal, loud ONLY when failing:** Healthy infrastructure fades into muted slate/emerald so active cascading paths burn bright across the dark Warsaw canvas.
  * **Shape + Color Redundancy:** Every infrastructure class has a distinct **geometric silhouette** so colorblind or sleep-deprived coordinators read the map without a legend.
  * **Monospace `tabular-nums` everywhere:** Every timer, coordinate, byte badge (`28 B`), and population counter uses fixed-width numerals so live ticking clocks never shift pixels horizontally.

---

## 2. Exact Design Tokens

### Color Palette
```css
:root {
  /* Surfaces */
  --bg-canvas:        #05070A; /* HQ deep obsidian canvas (projector high-contrast) */
  --bg-field-oled:    #000000; /* Field mobile pure black (saves OLED battery in blackout) */
  --bg-panel:         #0B0F14; /* Control-room docked sidebars & timeline bar */
  --bg-elevated:      #111822; /* Hover cards, active rows, drawers */
  --border-hairline:  #1E293B; /* 1px crisp structural dividers */
  --border-active:    #334155;

  /* Typography */
  --text-primary:     #F8FAFC;
  --text-secondary:   #94A3B8;
  --text-muted:       #475569;

  /* Tactical Signal Semantics */
  --sig-nominal:      #10B981; /* Healthy / UP (keep muted at 65% opacity on map edges) */
  --sig-backup:       #F59E0B; /* Degraded / Ticking UPS or Tank Buffer */
  --sig-critical:     #EF4444; /* DOWN or Failure < 60 min */
  --sig-rescued:      #38BDF8; /* Counterfactual BREAK CASCADE shield / saved path */
  --sig-conflict:     #E879F9; /* Parallel CRDT Dispute (pair with amber hazard stripe) */

  /* Map Geography (Warsaw Offline Vector) */
  --map-land:         #070A0F;
  --map-district-stroke: #131C2B;
  --map-vistula:      #0C192C; /* Instantly recognizable Vistula river ribbon */
  --map-arterial:     #111824;
}
```

### Typography Scale
* **UI Sans (`IBM Plex Sans` or `Inter`, bundled local or system fallback):**
  * Section Micro-Headers: `11px`, `font-weight: 600`, `text-transform: uppercase`, `letter-spacing: 0.08em`, color `--text-secondary`.
  * Facility Titles: `13px–14px`, `font-weight: 600`, color `--text-primary`.
* **Telemetry Mono (`JetBrains Mono` / `IBM Plex Mono` / `Cascadia Mono`, ALWAYS `font-variant-numeric: tabular-nums`):**
  * Hero Countdown Clock (`T+47m`, `COMMS WINDOW 82:00`): `28px–36px`, `font-weight: 700`.
  * Map Node Countdown Pill (`-18m`, `-65m`): `11px`, `font-weight: 700`, high-contrast dark pill with `1px` signal border.
  * Wire Telemetry Badges (`28 B`, `0.35 ms`, `BRK1-N002-G000-90D5`): `11px`.

### Geometric Node Silhouettes (24×24 px SVG Markers)
* **Substation GPZ (`SUBSTATION_GPZ`):** **Hexagon** (lightning glyph inside; lock icon if `canReceiveMobileGenerator: false`)
* **Water Pumping Station (`WATER_PUMP`):** **Diamond** (rotated 45° square; droplet glyph)
* **Telecom Base Station (`TELECOM_LTE`):** **Upward Triangle** (radio wave glyph)
* **Hospital / Dialysis (`MEDICAL`):** **Square with Swiss Medical Cross** (thick 2px perimeter)
* **Shelter / District Heating (`SHELTER` / `DISTRICT_HEATING`):** **Octagon**

---

## 3. Screen Blueprints

### Screen A: `/hq` — Crisis Center Command Cockpit (`100vw × 100vh`, zero page scroll)
```text
┌──────────────────────────────────────────────────────────────────────────────────────────┐
│ BREAKER // MCZK WARSZAWA  [Praga ▾] │ ● OFFLINE (0 CLOUD) │ DELTA: 28B │ 📡 GSM: 82m │ ⚠ 1 CONFLICT │ [QR/RADIO IN] │
├─────────────────────────────────────────────────────────────┬────────────────────────────┤
│                                                             │ [⚡ BREAK CASCADE (2 GEN)] │
│                                                             │  Assets: 2x Gen · 1x Water │
│                 OFFLINE WARSAW VECTOR MAP                   ├────────────────────────────┤
│              (Vistula River + District Borders)             │ URGENCY QUEUE (SORT: MIN)  │
│                                                             │ ┌────────────────────────┐ │
│        [⬡ GPZ Praga: DOWN] ═══► [◆ Pompownia: -0m ⚠]        │ │ T+47m  🏥 Szp. Praski  │ │
│                 ║                        ║                  │ │ Bottleneck: WATER      │ │
│                 ▼                        ▼                  │ │ 1,450 pacj. (Opt: +87m)│ │
│        [▲ LTE Praga: -82m]      [✚ Szpital Praski: -47m]    │ └────────────────────────┘ │
│                                                             │ ┌────────────────────────┐ │
│   (Hovering BREAK CASCADE turns doomed red edges            │ │ T+55m  ⯃ OSiR Targówek │ │
│    into dashed #38BDF8 CYAN with "+360m RESCUED" tags!)     │ └────────────────────────┘ │
│                                                             │ ┌────────────────────────┐ │
│                                                             │ │ T+82m  📡 LTE Praga    │ │
├─────────────────────────────────────────────────────────────┤ │ Zone Comms Blackout!   │ │
│ [▶ PLAY 60x]  TERAZ ●━━━━━━━┯━━━━━━━━┯━━░░░░░░░░░░░ +240m   │ └────────────────────────┘ │
│                           +47m     +82m [GSM BLACKOUT ZONE] │ [Reset] [Chaos ▾] [Import] │
└─────────────────────────────────────────────────────────────┴────────────────────────────┘
```

### Screen B: `/field` — Gloved-Hand Crew OLED Terminal (`390×844` Mobile Viewport)
* Pure `#000000` background (`OLED ECO MODE` badge).
* **Top Bar:** Crew switcher (`Brygada #102 · MPWiK`) + Connectivity toggle (`OFFLINE · 1 × 28B OUTBOX`) + `[QR / RADIO OUT]` button.
* **Pinned Active Mission Card (when HQ dispatches):** Crisp `#38BDF8` / `#10B981` card: `MISJA: PODŁĄCZ AGREGAT #1 → POMPOWNIA PRAGA (ETA 14m)` + `[POTWIERDŹ WYKONANIE]`.
* **District Facility List:** High-contrast `64px`-tall rows with geometric silhouette + current local status.
* **2-Tap Report Bottom Sheet:**
  * 3 massive `68px` status buttons: `[AWARIA · 0m]` (Red) | `[NA ZAPASIE]` (Amber + quick chips `15m / 30m / 45m / 90m`) | `[SPRAWNY]` (Green).
  * 4 structured resource request chips: `[⚡ Agregat]` `[⛽ Paliwo]` `[💧 Cysterna]` `[🔧 Ekipa]`.
  * Instant confirmation toast: `ZAPISANO W INDEXEDDB · PAKIET 28 BAJTÓW`.

---

## 4. Ready-to-Paste Prompts for **Claude Design**

### Prompt 1: `/hq` Command Cockpit + Counterfactual Cascade View
> Design a full-viewport (`1440×900`, zero scroll) desktop crisis-engineering command cockpit called **BREAKER** (`MCZK Warszawa`). Aesthetic: **Swiss Air-Traffic Control meets Palantir Gotham**—deep obsidian `#05070A` canvas, `#0B0F14` docked panels, crisp `1px` `#1E293B` hairline borders, `2px` sharp industrial corners, `IBM Plex Sans` uppercase micro-labels (`11px`, `0.08em` tracking), and `JetBrains Mono` `tabular-nums` for every timer and metric. ZERO purple gradients, ZERO glassmorphism, ZERO rounded SaaS cards, ZERO emojis.
>
> Layout:
> 1. **Top 40px Telemetry Strip:** `BREAKER // MCZK WARSZAWA` + zone selector (`Praga-Północ`), `● OFFLINE · 0 CLOUD REQ` emerald dot, `LAST DELTA: 28 B` mono pill, `📡 COMMS BLACKOUT WINDOW: 82 MIN` amber countdown, `⚠ 1 CRDT CONFLICT` striped amber/magenta alert button, and `[INGEST QR / VHF CODE]` action button.
> 2. **Left 68% Dark Vector Map of Warsaw:** Minimalist `#070A0F` land, `#0C192C` Vistula river cutting vertically, faint `#131C2B` district lines. Plot infrastructure nodes using distinct geometric SVG silhouettes: Hexagon (`GPZ Praga-Północ`, red `#EF4444` DOWN), Diamond (`Pompownia Praga`, striped conflict halo `0m`), Square-with-Cross (`Szpital Praski Dializy`, red countdown ring `-47m` with `WATER BOTTLENECK` tag), Triangle (`LTE Praga-Centralna`, amber `-82m`). Show glowing directional red dashed cascade arcs from GPZ → Pompownia → Szpital Praski, plus a hovered counterfactual state showing `Pompownia` and `LTE` highlighted in electric cyan `#38BDF8` (`RESCUED +360m`).
> 3. **Bottom 64px Timeline Scrubber (under map):** `[▶ PLAY 60×]` button + horizontal ruler `TERAZ (0m)` to `+240m` with vertical milestone pins at `+47m (Dializy)` and `+82m (LTE)`, and a red diagonal-hatched region from `+82m` to `+240m` labeled `ZONE GSM BLACKOUT`.
> 4. **Right 32% Urgency & Solver Rail:** Top prominent tactical button `⚡ BREAK CASCADE (2 GEN · 1 TANKER)` with a counterfactual result card (`86% PREVENTABLE CASCADE CUT · 0.35 ms · SAVES SZPITAL PRASKI + 42,000 RESIDENTS` + `[ZADYSPOJ — 56 B]`). Below it, a strict vertical Urgency Countdown Queue sorted by minutes to failure (`T+47m Szpital Praski`, `T+55m OSiR Targówek`, `T+82m Węzeł LTE Praga`).

### Prompt 2: `ConflictDrawer` (Safety-First Pessimistic CRDT Inspector)
> Design a slide-over tactical inspector drawer (`460px` wide, `#0B0F14` surface, `1px` `#1E293B` borders, monospace telemetry) for **BREAKER** titled `CRDT PARALLEL CONFLICT INSPECTOR // POMPOWNIA PRAGA (NODE #002)`. Show a causal fork diagram (`parentHash: 0x00000000` splitting into two offline leaf events): Left card = `BRYGADA #103 (PATROL ULICZNY)` reporting `BACKUP · 40 MIN` at `18:14` (warning tag: `POSSIBLE +5m CLOCK SKEW — NO NTP`), noting `Naive Last-Write-Wins would pick this → Hospital fails at T+87m (DANGEROUS)`. Right card (highlighted active with `#EF4444` border) = `BRYGADA #102 (MPWiK PIWNICA · QR SYNC)` reporting `DOWN · 0 MIN + REQ: GENERATOR` at `18:10`, badged `ACTIVE SAFETY-FIRST PESSIMISTIC BOUND → Hospital T+47m`. Include one-click resolution buttons at the bottom to emit a 28-byte `CONFLICT_RESOLVE` event.

### Prompt 3: `/field` Gloved-Hand OLED Crew Terminal + QR/Radio Outbox
> Design a `390×844` mobile PWA screen on pure `#000000` OLED black for utility/firefighter crews working in dark basements with gloves (`BREAKER // FIELD TERMINAL`). Zero map clutter, zero text inputs, minimum `60px` touch targets, `JetBrains Mono` numerals. Show: (1) Top status bar `BRYGADA #102 · OFFLINE` + amber outbox pill `2 × 28 B QUEUED` + `[QR / RADIO]`, (2) Pinned cyan mission card `AKTYWNA MISJA: PODŁĄCZ AGREGAT #1 → POMPOWNIA PRAGA (ETA 14m)` with `[POTWIERDŹ PODPIĘCIE]`, (3) Open bottom-sheet for `Pompownia Strefowa Praga` with three giant status tiles (`AWARIA 0m`, `NA ZAPASIE`, `SPRAWNY`), four resource request chips (`⚡ Agregat`, `⛽ Paliwo`, `💧 Woda`, `🔧 Ekipa`), and a preview of the 19-character VHF voice-radio fallback code `BRK1-N002-G000-90D5` alongside a crisp static QR button.
