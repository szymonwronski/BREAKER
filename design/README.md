# BREAKER · `/design`

Static, agent-ready reference for implementing `/hq` and `/field` in React 19 + Tailwind v4.
Every screen here is one self-contained HTML file linked to `tokens.css`. Open any file in a browser
with no build step. Implement each one 1:1: the markup, spacing and copy are the spec.

The visual system is **locked** (canvas page *v4 · unslop + siatka* plus *Persony · silosy*). Do not add colours, radii or fonts.

---

## 1. Structure

```text
design/
├── README.md                          this file
├── tokens.css                         @theme tokens (Tailwind v4) + :root CSS variables + utility classes
├── system-states-and-shapes.html      reference sheet: 5 shapes x 5 states, runway, type, tokens
├── assets/
│   ├── silhouettes-and-patterns.svg   <symbol> + <pattern> library (IDs in section 6)
│   └── personas/                      4 portraits: 128 px PNG, @4x PNG, pixel SVG, 48 px avatars, card HTML
├── hq/        hq-0 … hq-5             /hq screens and modals (1440×900, fluid)
├── field/     field-0 … field-3       /field screens (390×844, OLED black) + stage utility
└── slides/                            1920×1080 pitch slides
```

## 2. Screen → route → React component

| File | Route / trigger | React component (suggested path) | `data-state` shown |
| --- | --- | --- | --- |
| `hq/hq-0-nominal-and-inspector.html` | `/hq`, T0 18:00, no faults | `src/hq/HqNominal.tsx` with `NodeInspector`, `DependencyGate` | all nodes `nominal`, Szpital Praski `selected` |
| `hq/hq-1-active-cascade.html` | `/hq` after GPZ fault (Demo click 2) | `src/hq/HqCascade.tsx` with `CriticalQueue`, `QueueRow` | cascade active, playhead `now` |
| `hq/hq-2-crdt-conflict.html` | `/hq` after QR/radio ingest (click 5–6) | `src/hq/ConflictInspector.tsx` with `ConflictBranchCard` | branch `#102` `selected` |
| `hq/hq-3-intervention-plan.html` | `/hq` after *Symuluj interwencję* (click 7) | `src/hq/InterventionPlan.tsx` with `AssignmentRow` | preview, commit pending |
| `hq/hq-4-airgap-ingest-modal.html` | *Odbierz QR / radio* (click 5) | `src/hq/AirGapIngestModal.tsx` with `QrViewfinder`, `RadioCodeInput`, `ChecksumBar` | `scanning`, `radio-verified`, success badge |
| `hq/hq-5-future-scrubber-and-dispatched.html` | playhead dragged to T+90m (click 3) | `src/hq/ScrubPreview.tsx` with `ScrubPreviewBanner`; `DispatchedBadge` | `scrubbed`, badge `en-route` |
| `field/field-0-facility-list-and-crew-switcher.html` | `/field` root | `src/field/FacilityList.tsx` with `CrewSwitcher`, `ZoneTabs`, `PinnedMissionStrip`, `FacilityRow` | switcher `open` |
| `field/field-1-report-sheet.html` | `/field/node/:id` (clicks 1, 4) | `src/field/ReportSheet.tsx` with `StatusOption`, `BufferPresetChip`, `ResourceTile` | *Awaria* + *Agregat* `selected` |
| `field/field-2-outbox-qr-radio.html` | *Kod QR / radio outbox* | `src/field/OutboxModal.tsx` with `QrCode`, `RadioCodeKeycaps` | 2 packets, 56 B |
| `field/field-3-assigned-mission.html` | after dispatch (click 8) | `src/field/MissionCard.tsx` | `active` |
| `field/stage-chaos-and-import.html` | `Shift+C` · *Import JSON* | `src/stage/ChaosBar.tsx`, `src/hq/TopologyImportModal.tsx` | bar `open`, import `validated` |

Slides (presentation only, not routes): `slide-1-klodzko-hook` (title / hook, the city going dark), `slide-2-four-silos-portraits`,
`slide-3-architecture-quadrants` (three-column architecture), `slide-4-closing` (impact + 380 counties),
plus `slide-2b-silent-domino` (kept: the domino timeline).

### Conventions in the HTML
* `data-component="PascalName"` on every interactive or stateful block; React components should use the same names.
* `data-state="…"` is the visual state drawn in that file: `default`, `selected`, `open`, `disabled`, `now`, `scrubbed`, `success`, `valid`, `en-route`, `down`, `buffer`, `nominal`.
* `data-action` appears where a generic button had no specific name; the value is the label in PascalCase.
* `<body data-screen data-route>` names the screen.
* Inline styles reference tokens as `var(--brk-*)`; SVG presentation attributes keep literal hex (CSS variables do not resolve there).

## 3. Colour tokens (exact)

| Token (`--brk-*` / Tailwind `--color-*`) | Value | Use |
| --- | --- | --- |
| `canvas` | `#0b0b0a` | app + slide background |
| `map` | `#0f0f0e` | map ground under the dot grid |
| `panel` | `#141413` | rails, modals |
| `card` | `#1b1b19` | raised cards, inspector, conflict rail |
| `cell-off` | `#242421` | empty runway cells, inner ring track |
| `ring-off` | `#2a2a27` | empty outer-ring cells |
| `text` | `#ecebe4` | primary text, playhead, conflict stripes |
| `text-2` | `#b0afa6` | secondary text |
| `text-3` | `#85847b` | meta, nominal outlines, grid, district borders |
| `alert` | `#ff6b2c` | danger: **down = solid**, **on buffer = 50 % dither** |
| `rescue` | `#5fd4f4` | rescue preview, success, commit actions |
| `water` | `#3552e8` | **Vistula only.** Never on UI chrome. |
| `oled` | `#000000` | `/field` background |
| `line` / `line-2` | `rgba(236,235,228,.08)` / `.16` | hairlines |
| `alert-tint`, `rescue-tint`, `rescue-margin` | see `tokens.css` | switch fills, success fills, ETA-to-limit cells |

Eyedropped approximations seen in screenshots (`#0a0a0a`, `#141414`, `#1c1c1c`, `#ededed`, `#ff5a28`, `#3fc4f4`, `#2550e5`) map to the tokens above. Use the exact values.

No other colours. Conflict is **white** diagonal stripes, not a hue. Red and magenta were removed in v3.

## 4. Typography

* **Doto 900**: countdowns and KPIs only (`T+18m`, `86%`, `0.35 ms`, `380`). Class `.brk-countdown`.
* **Geist 400/500**: Polish labels, facility names, sentences on slides.
* **Geist Mono 400/500 + `tabular-nums`**: telemetry, brackets `[ … ]`, IDs, byte counts. Uppercase tags use `.brk-tag` (uppercase, +0.04em).
* C2 microcopy: terse uppercase telemetry tags, no questions, no prose addressed to the operator. Facility names stay in normal case.
* Weights 400–500 (600 only for rare emphasis). No italic.

## 5. State model: shape = type, fill = state, colour reinforces

| Shape | Type |
| --- | --- |
| hexagon | GPZ substation |
| diamond | pump station |
| square + cross | hospital, POZ clinic |
| triangle | LTE / TETRA mast |
| octagon | shelter, evacuation hall |

| State | Fill | Colour |
| --- | --- | --- |
| `nominal` | outline | `text-3` |
| `buffer` | outline + 50 % Bayer dither | `alert` |
| `down` | solid | `alert` |
| `rescued` | outline + solid core (cross for hospitals) | `rescue` |
| `conflict` | outline + diagonal stripes | `text` |

Sprites are 11×11 pixel grids; render at 3 px per cell (33 px) for main nodes and 2 px (22 px) for secondary ones, with `shape-rendering: crispEdges`.

**Signature: the 10-minute pixel runway.** 24 cells = 4 hours. Lit cells = `ceil(minutes / 10)`. The timeline, queue rows, mission card and slides all use the same scale. The GSM blackout window is shown by striping the cells themselves (`data-blackout`).

**Hospital dual ring**: inner ring = own generator (power, 240 min); outer ring = municipal water. 24 cells each. HQ 1 lights 7 outer cells (65 min), HQ 2 lights 5 (47 min), HQ 3 lights all 24 in `rescue`.

## 6. `assets/silhouettes-and-patterns.svg` IDs

* `brk-shape-{hex|diamond|square|tri|oct}-{nominal|buffer|down|rescued|conflict}`: 25 sprites, `fill: currentColor`.
* `brk-hospital-dual-ring`: inner uses `currentColor`; outer uses `var(--brk-ring-outer, currentColor)`.
* `brk-target-brackets` (choke-point target), `brk-cut-bars` (severed dependency), `brk-arrowhead` (pixel arrow), `brk-logo-mark`.
* `brk-icon-*`: 8×8 pixel icons (`play`, `bolt`, `gen`, `fuel`, `drop`, `wrench`, `qr`, `lock`, `close`, `check`, `chev`, `radio`, `clock`, `queue`, `tower`, `arrow`, `back`, `up`, `reset`).
* Patterns: `brk-pattern-dither50`, `brk-pattern-stripes`, `brk-pattern-hatch-gsm`, `brk-pattern-dots`, `brk-pattern-zone`.

CSS equivalents in `tokens.css`: `.brk-brackets` (+ `--alert`, `--rescue`), `.brk-switch--alert|--neutral|--commit`, `.brk-dither-50`, `.brk-stripes`, `.brk-stripes--alert`, `.brk-runway`, `.brk-map-ground`, `.pixelated`.

## 7. Map geometry

The map is a **schematic** 980×796 px box (stays centred; the dot ground extends beyond it). Real geometry comes from `public/warsaw.geojson` via `d3-geo`; keep the layer order and styling.

Layer order: dot ground → Praga-Północ zone (brighter dots) → 1 px dashed stepped district borders → Vistula scanlines (`water`) → bridges → edge ticks / crosshairs → dormant links → pixel halo at the failed source → dependency edges → nodes → hospital rings → target brackets → HTML tags.

Edges are **octilinear** (45°/90° only), 2 px, pixel arrowhead at the target. Active edges from the failed source run at full opacity; downstream edges run at 55 %. Rescued paths use dashed `rescue`. Severed edges end in `brk-cut-bars` 24 px before the choke point.

Reference pixel positions (box space): GPZ 560,300 · Pompownia 480,400 · Szpital Praski 548,520 · POZ 640,630 · Schron SP 50 700,730 · LTE 760,470 · OSiR 740,160 · Kopernika 380,640.

Map tags: a Doto countdown (22 px) over the name (13 px) and an optional uppercase tag (11 px), on a `rgba(15,15,14,.86)` plate. Secondary nodes use a 14 px countdown and a `text-3` name.

## 8. Buttons and motion

* Primary actions are **tactical switches** with corner brackets: `alert` = simulate, neutral white = confirm a conflict, solid `rescue` = commit / dispatch. Never a solid white button.
* Touch targets ≥ 44 px (`/field` rows and buttons are 56–64 px).
* Motion: none required. Optional marching dashes on active edges must respect `prefers-reduced-motion`.

## 9. Data and copy assumptions to confirm in `contracts/sampleData.ts`

* Node IDs on `/field` (`#001` GPZ, `#002` Pompownia, `#003` LTE, `#004` Szpital Praski, `#005` OSiR, `#006` POZ, `#007` Schron) are placeholders, except `#002` (from the VHF code) and `#004`.
* HQ 2 shows Schron SP 50 at T+90m and Kopernika at T+95m: the pessimistic branch moves the pump failure 18 min earlier. Confirm against the engine.
* POZ Jagiellońska has no failure minute in the docs; it is labelled by dependency only.
* `topologia-praga.json` in the import modal is an example file name.
* The NIK subtitle on the silo slide: confirm the exact audit names before showing it to the jury.
