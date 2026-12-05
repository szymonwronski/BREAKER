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
5. **Mandatory Git Branch Isolation & Regular Atomic Commits:**
   * **Never commit directly to `main`.** Before editing any file, create and work on your task's dedicated branch named `feat/<TASK_ID>-<slug>` (e.g., `git switch -c feat/T02-cascade-engine`).
   * *Multi-agent local safety:* If multiple agents run concurrently on the **same machine**, use separate Git worktrees (`git worktree add ../breaker-T02 -b feat/T02-cascade-engine`) so agents never switch branches inside a shared working tree.
   * **Commit early and regularly** after each meaningful milestone (scaffold -> core implementation -> passing unit tests) rather than one giant dump at the end:
     * Stage **ONLY your owned files** (`git add src/engine/cascade.ts src/engine/__tests__/cascade.test.ts` — **NEVER** run blind `git add -A` or `git add .`).
     * Use clear conventional commit messages prefixed with your task ID: `feat(T02): implement AND/OR lag-time cascade simulator`.
     * Never run `git push --force`, `git reset --hard`, or modify `contracts/` without explicit coordinator approval.
6. **Clean Headless-to-UI Seam (Claude Design Integration):**
   * Humans are designing the visual components for `/hq` and `/field` using **Claude Design**. `docs/DESIGN.md` was removed deliberately (`053a0ed`): design tokens live in `src/index.css` (Tailwind `@theme` utilities + the original `--bg-canvas`-style variables); silhouettes, type scale and screen blueprints are in `git show 053a0ed^:docs/DESIGN.md`.
   * Keep **100% of business logic, IndexedDB queries, CRDT conflict math, cascade simulation, and WebSocket/QR/Radio sync** cleanly encapsulated behind pure functions (`src/engine/*`, `src/sync/*`) and a single headless hook `useBreakerSync()` (`src/sync/useBreakerSync.ts`) so visual components stay thin, declarative, and effortless to restyle!
7. **Mandatory Algorithmic Invariants (Proven in `scripts/spike.ts`):**
   * **Pruned Solver:** `src/engine/solver.ts` MUST filter candidate nodes to `canReceiveAsset && failsAtMinute !== null && failsAtMinute <= horizonMinutes` (`0.35 ms` on Warsaw, `5.68 ms` on 132 nodes). NEVER place a `MOBILE_GENERATOR` on a `SUBSTATION_GPZ` (`canReceiveMobileGenerator === false`).
   * **Safety-First Pessimistic CRDT:** Never use naive wall-clock Last-Write-Wins on parallel unmerged leaves (`parentHash` fork). Preserve all competing leaves in `dispute` and evaluate cascades using the **highest severity / lowest buffer** until resolved.
   * **Exact 28-Byte Wire Frames:** Every synced event uses `encodeEventToBytes` / `decodeEventFromBytes` (`PACKET_BYTE_LENGTH === 28`).

8. **Mandatory Automated Testing Policy (No Untested Code):**
   * **Every task MUST ship with automated tests (`*.test.ts` / `*.test.tsx` run via `bun test`).** Type-checking alone is NOT testing.
   * Write tests **alongside** implementation covering happy paths, edge cases, corrupted/malformed inputs, and exact `docs/SPEC.md` acceptance criteria (`AC-01`..`AC-12`).
   * **Run `bun test` + `bun run typecheck` BEFORE every `git commit`.** `bun run typecheck` is `tsc -b` over every project (`src/`, tests, `server/`, `scripts/`, `contracts/`); a bare `tsc --noEmit` at the repo root checks **nothing** (root `tsconfig.json` has `"files": []`). When piping gate output (e.g. `| tail`), use `set -o pipefail` so a failing gate actually stops the commit. Never commit failing tests, `.skip` / `.todo` placeholders, or mocked-out assertions that bypass real `contracts/` logic.
   * **Test typing & DOM setup:** tests live in `src/**/__tests__/` and are typechecked by `tsconfig.test.json` (`"types": ["bun", "vite/client"]`), excluded from `tsconfig.app.json` so Bun globals never leak into DOM code. `.tsx` tests call `GlobalRegistrator.register()` (`@happy-dom/global-registrator`) and then `await import(...)` React / Testing Library **at module top level** — RTL registers `beforeAll` on import, so importing it inside a hook fails (see `src/__tests__/shell.test.tsx`).
   * **Concurrent agents:** `src/__tests__/shell.test.tsx` runs a real production build that briefly writes PWA icons into `public/`. Agents running `bun test` at the same time must use separate worktrees, never one shared working tree.
   * For UI tasks (`T11`–`T13`), include component/interaction smoke tests verifying key state transitions (nominal -> cascade -> hover rescue -> dispatch, and 2-tap offline outbox queueing).

---

## Definition of Done for Every Agent Task

Before finishing your task:
1. Automated unit/integration tests exist in your owned `__tests__/*.test.ts(x)` file and **100% pass** via `bun test`.
2. `bun run typecheck` (`tsc -b`) passes with **zero** errors (`strict: true`, `noUncheckedIndexedAccess: true`).
3. All work + tests live on your dedicated `feat/<TASK_ID>-<slug>` branch with clean, atomic commits (`git status` clean, `git log` verified).
4. No untracked temporary files or edits outside your assigned file ownership boundary.
