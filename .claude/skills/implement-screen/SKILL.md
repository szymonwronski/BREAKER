---
name: implement-screen
description: Port a BREAKER Claude Design screen from design/ (hq-*, field-*, stage-*) into React 19 + Tailwind v4 components 1:1, wired to useBreakerSync() and useUiStore(), then verify visual parity in the browser. Use for every /hq or /field UI task in Wave 3.
argument-hint: "[design file, e.g. design/hq/hq-1-active-cascade.html] [task id]"
---

# Implement a design screen 1:1

Target: $ARGUMENTS

## 1. Read
- `CLAUDE.md`, your task and owned files in `docs/TASKS.md`
- `design/README.md` §2 (component map), §3 (tokens), §5 (state model), §7 (map), §8 (buttons and motion)
- the target HTML file, and `design/system-states-and-shapes.html` for shapes and runway
- `docs/FRONTEND_GUIDE.md` §3 (which hook field drives each element, which action each button calls) and §5 (traps)
- `src/sync/breakerSync.types.ts` (what the hook gives you) and `src/ui/` (existing primitives)

## 2. Inventory (print it, then continue)
A table of every `data-component` in the target file: its `data-state` values, whether it maps to an existing `src/ui/` primitive or a new component in your owned files, and which hook field or action drives it (from `docs/FRONTEND_GUIDE.md` §3). Anything that would need a `contracts/` change or a file you don't own: stop and ask.

## 3. Implement
- The screen is a **state** of the page. Derive what is shown from the hook and the UI store; never hard-code demo numbers.
- Match markup structure, spacing and copy verbatim. Component names = `data-component` names; keep `data-component` and `data-state` on each component root.
- Tokens and `src/ui/` primitives only: no new colours, radii, fonts or shadows, no emoji. Exact values come from `design/tokens.css`, not from the approximate hex values in `docs/FRONTEND_GUIDE.md` §4.1. Literal hex only inside SVG presentation attributes.
- No business logic in components: no Dexie, CRDT, cascade or solver imports.
- `/field`: OLED `#000` background, touch targets 56 to 64 px. Motion only if the design asks, and respect `prefers-reduced-motion`.

## 4. Test
Add React Testing Library tests in your owned `__tests__` file for each state transition this screen shows (follow the `GlobalRegistrator` pattern in `src/__tests__/shell.test.tsx`). Query by `data-component` / `data-state`.

## 5. Verify parity (max 3 rounds)
Run `bun run dev --port <port>`. Use the `design-parity` subagent with:
- design URL: `http://localhost:<port>/design/<file>`
- app URL: the route with the matching `?step=` (table below)
- viewport: 1440x900 for `/hq`, 390x844 for `/field`
Fix the top items of its punch list, then re-run.

| Design file | App URL |
| --- | --- |
| hq-0-nominal-and-inspector | `/hq?step=0` (select Szpital Praski) |
| hq-1-active-cascade | `/hq?step=2` |
| hq-5-future-scrubber-and-dispatched | `/hq?step=3` and `/hq?step=8` |
| hq-4-airgap-ingest-modal | `/hq?step=5` |
| hq-2-crdt-conflict | `/hq?step=6` |
| hq-3-intervention-plan | `/hq?step=7` |
| field-0-facility-list-and-crew-switcher | `/field?step=0` |
| field-1-report-sheet | `/field/node/<id>?step=1` |
| field-2-outbox-qr-radio | `/field?step=4` |
| field-3-assigned-mission | `/field?step=8` |

## 6. Finish
`bun test <owned test file>` and `bun run typecheck` pass. Stage only owned files, commit `feat(<task>): <screen>`, push the branch, open a PR.
