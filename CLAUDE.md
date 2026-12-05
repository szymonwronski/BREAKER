@AGENTS.md

# Which document wins (Wave 3)

| Question | Source of truth |
| --- | --- |
| Which task am I, which branch, which files do I own | `WAVE3_PROMPTS.md` (repo root), then `docs/TASKS.md` |
| What it looks like: colours, fonts and weights, sizes, spacing, copy, component names | `design/README.md`, `design/tokens.css` and the `design/**/*.html` screens |
| What it does: which hook field drives an element, which action a button calls, traps | `docs/FRONTEND_GUIDE.md` §3 and §5 |
| What is in scope | `docs/DEMO.md` (the click path) |

- Hex values in `docs/FRONTEND_GUIDE.md` §4.1 and `BREAKER.MD` §4 (`#0a0a0a`, `#ededed`, `#ff5a28`, `#3fc4f4`, `#2550e5`, …) are approximations. Use the exact tokens from `design/tokens.css` (`#0b0b0a`, `#ecebe4`, `#ff6b2c`, `#5fd4f4`, `#3552e8`, …). Countdowns use Doto 900, as in `design/README.md` §4.
- Fonts are bundled through `@fontsource/doto`, `@fontsource/geist` and `@fontsource/geist-mono`. That satisfies "bundle locally" (no `public/fonts/` needed). Never a Google Fonts URL.
- `docs/DESIGN.md` no longer exists. Wherever `AGENTS.md` or `docs/TASKS.md` mention it, read `design/README.md` instead.

# Wave 3 task ownership (read before AGENTS.md rule 4)

- Wave 3 tasks and their owned files are defined in `WAVE3_PROMPTS.md`: S0-A = T16, S0-B = T10a, A = T08 + T09, B = T10b, C = T11, D1 = T12a, D2 = T12b, E = T13, F = T14. Where it differs from `docs/TASKS.md` (new tasks, T10 and T12 split in two, file lists), **`WAVE3_PROMPTS.md` wins**, and AGENTS.md rule 4 applies to the files listed there.
- T15 is not run as a separate gate. Its open `NOTES.md` items are folded into Wave 3: §1.1 radio path and §1.3, §1.4, §4.5, §8 → S0-B; §1.2 → D2; §1.5 → A (`wss://`) and F (phone over HTTPS); §3.5 → F; §6.1, §6.2 → B; §7.1 → C; §2.x contract comments and §4.x docs drift → F (comments and docs only, no type changes).

# Wave 3 rules (UI)

- Screens in `design/hq/*` and `design/field/*` are **states of one page**, not separate pages. Derive the state from `useBreakerSync()` and `useUiStore()`; never hard-code the scenario.
- Components get their data only from `useBreakerSync()` / `useUiStore()`, using the field and action names in `docs/FRONTEND_GUIDE.md` §3 (typed in `src/sync/breakerSync.types.ts`). Never import `src/engine/*`, `src/sync/crdt.ts` or `src/sync/db.ts` inside `src/hq/*` or `src/field/*` components.
- Build from the primitives in `src/ui/` (Switch, Brackets, Tag, Countdown, Runway, Shape, PixelIcon, ModalShell). Tokens only; literal hex is allowed only in SVG presentation attributes.
- Keep `data-component="<Name>"` and `data-state="<state>"` on each component root, matching the design HTML. Keep `data-testid="route-hq"` on the `HQPage` root and `data-testid="route-field"` on the `FieldPage` root.
- No emoji anywhere in UI (AGENTS.md rule 3), even where `docs/DEMO.md` shows them. Use the `brk-icon-*` pixel icons.
- Copy text verbatim from the design HTML (Polish, uppercase telemetry tags). Follow the microcopy law in `BREAKER.MD` §4.
- Dev server per worktree: `bun run dev --port <your port>`. Design references are served by the same dev server at `/design/...`.
- Use plan mode for anything that touches `contracts/`, `src/sync/` or shared files; stop and ask instead of editing a file you don't own.
