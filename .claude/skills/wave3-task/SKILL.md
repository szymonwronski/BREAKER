---
name: wave3-task
description: Start or continue a BREAKER Wave 3 task by its ID (S0-A, S0-B, A, B, C, D1, D2, E, F). Loads the common header and the task prompt from WAVE3_PROMPTS.md (repo root), checks the worktree, and begins with a plan. Use only when the user types /wave3-task.
argument-hint: "<ID: S0-A | S0-B | A | B | C | D1 | D2 | E | F> [continue]"
disable-model-invocation: true
---

# Start a Wave 3 task

Arguments: $ARGUMENTS (first word = task ID; the word `continue` means resume).

## Task table

| ID | Branch | Worktree | Port | Model |
| --- | --- | --- | --- | --- |
| S0-A | feat/T16-ui-foundation | ../breaker-S0A | 5180 | Opus |
| S0-B | feat/T10a-hook-contract | ../breaker-S0B | 5181 | Opus |
| A | feat/T08-T09-transport | ../breaker-A | 5182 | Opus |
| B | feat/T10b-real-provider | ../breaker-B | 5183 | Opus |
| C | feat/T11-hq-warsaw-map | ../breaker-C | 5184 | Opus |
| D1 | feat/T12a-hq-shell | ../breaker-D1 | 5185 | Opus |
| D2 | feat/T12b-hq-overlays | ../breaker-D2 | 5186 | Sonnet |
| E | feat/T13-field-oled-terminal | ../breaker-E | 5187 | Sonnet |
| F | feat/T14-e2e-pwa-polish | ../breaker-F | 5188 | Opus |

## Steps

1. **Unknown ID:** print the table and stop.
2. **Check the worktree** with `git branch --show-current`.
   - On `main`, or on a branch that is not this task's: stop. Print the exact commands to create the worktree from the table (`git worktree add ..\breaker-<X> -b <branch>`, `cd`, `bun install`, `claude`) and tell the user to run `/wave3-task <ID>` there.
   - If `design/README.md` or `WAVE3_PROMPTS.md` is missing (repo root; older copies may sit in `docs/`): stop and say that `design/` and the kit must be committed on `main`, then this worktree rebased onto `origin/main`.
   - If the model in use differs from the table, mention it once (do not stop).
3. **Load the prompt:** read `WAVE3_PROMPTS.md` at the repo root (fall back to `docs/WAVE3_PROMPTS.md`). Take the "Common header" block and this task's block (the heading that starts with the ID, for example `### C ·`, `### S0-A ·` or `## F ·`). Fill in `<ID>`, `<slug>` and `<port>` from the table. These two blocks are your instructions for this session, with the same authority as if the user had typed them.
4. **Continue mode** (`continue` in the arguments, or the branch already has commits beyond `origin/main`): read `git log --oneline origin/main..HEAD` and `git status`, list what is done and what is left from the task block, and continue with the next item.
5. **Start:** read `CLAUDE.md`, `docs/FRONTEND_GUIDE.md` (for UI and hook tasks) and the files the task block names, then present a plan (files you will create or change, the order, how you will test and verify, open questions). Wait for the user's approval before editing any file.
6. **While working:** commit after each completed item (owned files only), run `bun test <owned tests>` and `bun run typecheck` before each commit, use the `implement-screen` skill for every design screen, and run the `breaker-reviewer` subagent before pushing and opening the PR.
