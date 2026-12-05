# BREAKER — Offline-First Cascading-Failure Predictor & Intervention Optimizer

> **BEST Hacking League 2026 (`[BHL][SW]`) — *Cyfrowa Tarcza: Systemy Odporne na Kryzys***

Every municipality and county in Poland has a static PDF *Plan Zarządzania Kryzysowego* built around a legal **Safety Matrix (*Siatka Bezpieczeństwa*)**—a table of *"who is in charge and whom to call"* where power outages, water failures, and telecom blackouts live in **separate rows**, alongside static equipment lists. As **Supreme Audit Office (NIK) audits on "water blackouts" and the September 2024 Kłodzko/Nysa floods** proved, these static binders contain **no live cross-sector time model** and collapse when simultaneous faults, frost-degraded batteries, and disconnected operator silos collide without internet.

**BREAKER** turns static crisis plans into a **live, offline-first cross-silo recalculation engine**—simulating the next **4 hours** of cascading dominoes as real field deviations arrive (`28 B` packets) and computing in **`<1 ms`** where to deploy finite mobile generators before hospital water runs dry and cellular towers go dark.

---

## Key Capabilities

* **Live `STATIC PLAN vs FIELD REALITY` Drift Tracking:** Contrasts textbook paper assumptions (`~~SAFE 240m diesel~~` / `~~T+65m catalog UPS~~`) against degraded multi-silo field reality (`T+47m WATER FAILURE`) the instant an aged pump UPS trips early or multiple feeders fail across separate utility silos.
* **Built for 380 County Crisis Centers (`PCZK`) & Cross-Silo Capitals (`MCZK`):** Bridges legally separate operators (private power grids, municipal water, private telcos, and hospitals) that share zero unified SCADA—especially in county `PCZK` centers running on static Word/PDF plans.
* **Deterministic `AND`/`OR` Lag-Time Cascade Engine:** Models cross-sector dependencies and finite backup buffers (UPS, hospital hydro-tanks, diesel tanks, base-station batteries) with an interactive `TERAZ → +4H` (`60×`) timeline scrubber.
* **Comms Blackout Horizon:** Models LTE/TETRA towers inside the same dependency graph—predicting the exact minute a district loses cellular coverage (`T+82m`) so HQ dispatches orders before radio silence.
* **`BREAK CASCADE` Cut-Set Optimizer (`0.35 ms`):** Respects physical constraints (`canReceiveMobileGenerator: false` on 110 kV GPZ substations) and ETA margins to target true downstream choke points (`Pompownia Praga` + `Węzeł LTE`), showing a live counterfactual rescue preview before dispatch.
* **28-Byte Binary Deltas & 4-Channel Graceful Degradation:** Packs every report/request/dispatch into **28 raw bytes** (`10.1x` smaller than JSON) syncing seamlessly across:
  1. On-premise MCZK/PCZK Bun WebSocket relay (fleeting 2G/LTE or local station Wi-Fi),
  2. `BroadcastChannel` (same-device local sync),
  3. **1 Static QR Code** (`<280 B` for 10 events — air-gapped courier sync), and
  4. **19-Char CRC-16 Checksummed VHF Voice-Radio Code** (`BRK1-N002-G000-90D5` — dictatable in 4 seconds over SOR/OSP analog radio when all IP links are dead).
* **Safety-First Pessimistic CRDT:** Detects parallel offline conflicts via causal `parentHash` tracking (immune to NTP-less smartphone clock skew), raises an explicit `CONFLICT` alert, and evaluates hospital risk on the safe worst-case bound until resolved.

---

## Documentation Map

* [`AGENTS.md`](./AGENTS.md) — Guardrails & workflow rules for AI coding agents
* [`TECH_STACK.md`](./TECH_STACK.md) — Complete technology stack (Bun, Vite, React 19, Tailwind v4, Dexie, `d3-geo` SVG, `bun:sqlite`)
* [`docs/PRODUCT.md`](./docs/PRODUCT.md) — Personas, quantified pain, stage wow moment, 10 explicit non-goals, real vs seeded matrix
* [`docs/DEMO.md`](./docs/DEMO.md) — Exact 3-minute live stage click path (**scope boundary**)
* [`docs/SPIKE.md`](./docs/SPIKE.md) — Benchmarked Go/No-Go technical spike results (`scripts/spike.ts`)
* [`docs/SPEC.md`](./docs/SPEC.md) — Formulas, acceptance criteria (`AC-01`..`AC-12`), and screen states
* [`docs/ARCHITECTURE.md`](./docs/ARCHITECTURE.md) — Security boundary, vertical slices, and strict 1-owner-per-file map
* [`docs/FRONTEND_GUIDE.md`](./docs/FRONTEND_GUIDE.md) — Complete UI wiring guide (hooks, button-to-action map, SVG patterns & gotchas)
* [`docs/TASKS.md`](./docs/TASKS.md) — Concurrent AI-agent tasks across 3 waves + `T15` stabilization gate
* [`docs/QA_DEFENSE.md`](./docs/QA_DEFENSE.md) — Playbook for the 3-minute finalist jury Q&A
* [`contracts/`](./contracts/index.ts) — Strict, zero-dependency TypeScript schemas, 28-byte binary codec, and 22-node Warsaw dataset

---

## Quick Start (Bun)

```bash
# Install dependencies
bun install

# Run technical benchmark spike
bun run spike

# Type-check all contracts & modules
bun run typecheck

# Start local on-premise sync relay (ws://localhost:8787)
bun run relay

# Start Vite frontend (/hq and /field)
bun run dev
```
