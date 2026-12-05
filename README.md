# BREAKER — Offline-First Cascading-Failure Predictor & Intervention Optimizer

> **BEST Hacking League 2026 (`[BHL][SW]`) — *Cyfrowa Tarcza: Systemy Odporne na Kryzys***

Status maps show you the past—what already broke. **BREAKER** simulates the next **4 hours** of urban infrastructure dominoes (`Power → Water → Hospital Dialysis → LTE Comms`) **100% offline** and computes in **`<1 ms`** where to deploy finite mobile generators to sever the cascade before life-support buffers run dry and cellular towers go dark.

---

## Key Capabilities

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
* [`docs/DESIGN.md`](./docs/DESIGN.md) — Tactical Swiss Control Room design system & ready-to-paste **Claude Design** prompts
* [`docs/TASKS.md`](./docs/TASKS.md) — 14 concurrent AI-agent tasks across 3 waves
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
