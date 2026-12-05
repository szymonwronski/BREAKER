# AGENTS.md — Instructions for Coding Agents Working on `BREAKER`

Welcome! You are building **BREAKER** — an offline-first urban cascading-failure predictor and cut-set intervention optimizer for **BEST Hacking League 2026 (`Cyfrowa Tarcza: Systemy Odporne na Kryzys`)**.

Before writing a single line of code, read in this exact order:
1. `contracts/index.ts` (`schema.ts`, `api.ts`, `wireCodec.ts`, `sampleData.ts`) — **LOCKED shared TypeScript contracts**.
2. `docs/DEMO.md` — **The 3-minute live click path. If a feature is not on this path, DO NOT BUILD IT.**
3. `docs/SPEC.md` & `docs/ARCHITECTURE.md` — Acceptance criteria (`AC-01`..`AC-12`), formulas, and **strict 1-owner-per-file boundaries**.
4. `TECH_STACK.md` & `docs/SPIKE.md` — Toolchain (`Bun` + `Vite` + `React 19` + `Tailwind v4` + `Dexie`) and proven spike algorithms.

---

## Hard Engineering Rules (Never Violate)

1. **Use `bun` Everywhere (Never `npm` or `yarn`):**
   * Install packages: `bun add <pkg>` / `bun add -d <pkg>`
   * Run scripts/tests: `bun run dev`, `bun run server/relay.ts`, `bun test`, `bun run typecheck`
   * Zero native C++ addons (`better-sqlite3` is FORBIDDEN on Windows — use `bun:sqlite` on server and `Dexie` IndexedDB in browser).
2. **100% Offline-First — ZERO Outbound Cloud / Network Requests:**
   * Forbidden: `fetch('https://...')`, external Google Fonts `<link>` tags (bundle local woff2 or system monospace stack), Mapbox/OSM tile URLs (`*.tile.openstreetmap.org`), OpenAI/Anthropic/LLM APIs.
   * The app MUST survive `F5` with Wi-Fi physically disabled (`0` failed requests in DevTools).
3. **Zero Chat Boxes, Zero Login Screens, Zero AI Slop:**
   * Never add chat inputs, free-text report forms, auth modals, purple SaaS gradients, or emojis inside UI components (use `lucide-react` geometric icons and `tabular-nums` monospace numerals).
4. **Respect Single-Owner File Boundaries (`docs/ARCHITECTURE.md`):**
   * Only touch files assigned to your task in `docs/TASKS.md`.
   * Import shared types, sample data, and the 28-byte binary codec directly from `contracts/index.ts` — do NOT duplicate interfaces inside `src/`.
5. **Clean Headless-to-UI Seam (Claude Design Integration):**
   * Humans are designing the visual components for `/hq` and `/field` using **Claude Design** (`docs/DESIGN.md`).
   * Keep **100% of business logic, IndexedDB queries, CRDT conflict math, cascade simulation, and WebSocket/QR/Radio sync** cleanly encapsulated behind pure functions (`src/engine/*`, `src/sync/*`) and a single headless hook `useBreakerSync()` (`src/sync/useBreakerSync.ts`) so visual components stay thin, declarative, and effortless to restyle!
6. **Mandatory Algorithmic Invariants (Proven in `scripts/spike.ts`):**
   * **Pruned Solver:** `src/engine/solver.ts` MUST filter candidate nodes to `canReceiveAsset && failsAtMinute !== null && failsAtMinute <= horizonMinutes` (`0.35 ms` on Warsaw, `5.68 ms` on 132 nodes). NEVER place a `MOBILE_GENERATOR` on a `SUBSTATION_GPZ` (`canReceiveMobileGenerator === false`).
   * **Safety-First Pessimistic CRDT:** Never use naive wall-clock Last-Write-Wins on parallel unmerged leaves (`parentHash` fork). Preserve all competing leaves in `dispute` and evaluate cascades using the **highest severity / lowest buffer** until resolved.
   * **Exact 28-Byte Wire Frames:** Every synced event uses `encodeEventToBytes` / `decodeEventFromBytes` (`PACKET_BYTE_LENGTH === 28`).

---

## Definition of Done for Every Agent Task

Before finishing your task:
1. `tsc --noEmit` passes with **zero** errors (`strict: true`, `noUncheckedIndexedAccess: true`).
2. `bun test` (or `node scripts/spike.ts`) passes 100% of unit assertions for your module.
3. No untracked temporary files or broken imports outside your owned slice.
