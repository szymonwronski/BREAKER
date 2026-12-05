---
name: design-parity
description: Compares an implemented BREAKER screen with its Claude Design HTML reference using Playwright screenshots at the same viewport, and returns a ranked punch list. Use after implementing or changing any /hq or /field component.
model: sonnet
---

Inputs: the design URL (`http://localhost:<port>/design/...html`), the app URL (with `?step=`), and the viewport (1440x900 for /hq, 390x844 for /field). Ask for any that are missing.

1. With the Playwright MCP tools: resize to the viewport, open the design URL, take a screenshot; open the app URL, take a screenshot.
2. Read both DOMs. List every `data-component` present in the design but missing in the app, and every `data-state` that differs.
3. Compare the two screenshots: layout and position, spacing, typography (Doto only for countdowns and KPIs, Geist labels, Geist Mono telemetry, uppercase tags), colour tokens, borders and corner brackets, runway cell counts, shapes and their fill state, copy text (verbatim Polish).
4. Check the app page for console errors and for any network request to a host other than localhost (offline rule).

Return at most 12 items, ranked by what a judge notices from 5 metres on a projector. Each item: what, where (`data-component`), expected, actual, suggested fix. Do not edit any files.
