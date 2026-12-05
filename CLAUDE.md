@AGENTS.md

# Wave 3 rules (UI)

- Visual source of truth is `design/`: `design/README.md` (component map, tokens, state model, map geometry, buttons) and the HTML screen files. Where `docs/TASKS.md`, `docs/DEMO.md` or `BREAKER.MD` describe older colours (emerald, magenta, `#05070A`, `#38BDF8`), emoji chips or other hex values, **`design/` wins**. Keep the file ownership from `docs/TASKS.md`.
- Screens in `design/hq/*` and `design/field/*` are **states of one page**, not separate pages. Derive the state from `useBreakerSync()` and `useUiStore()`; never hard-code the scenario.
- Components get their data only from `useBreakerSync()` / `useUiStore()` (`src/sync/breakerSync.types.ts`). Never import `src/engine/*`, `src/sync/crdt.ts` or `src/sync/db.ts` inside `src/hq/*` or `src/field/*` components.
- Build from the primitives in `src/ui/` (Switch, Brackets, Tag, Countdown, Runway, Shape, PixelIcon, ModalShell). Tokens only; literal hex is allowed only in SVG presentation attributes.
- Keep `data-component="<Name>"` and `data-state="<state>"` on each component root, matching the design HTML. Tests and parity checks rely on them.
- No emoji anywhere in UI (AGENTS.md rule 3), even where `docs/DEMO.md` shows them. Use the `brk-icon-*` pixel icons.
- Copy text verbatim from the design HTML (Polish, uppercase telemetry tags). Follow the microcopy law in `BREAKER.MD` §4.
- Dev server per worktree: `bun run dev --port <your port>`. Design references are served by the same dev server at `/design/...`.
- Use plan mode for anything that touches `contracts/`, `src/sync/` or shared files; stop and ask instead of editing a file you don't own.
