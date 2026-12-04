---
inclusion: manual
---

# Visual design rules for the workbench

> Historical and superseded. This porcelain direction is no longer the approved design.
> Use `plain-language-ui.md` (section "Explorer visual system", black and white) for `workbench/`.
> This file is manual-inclusion only and is kept for reference.

Apply to every change to `workbench/` (`index.html`, `lung.html`, `handoff.html` and their
stylesheet and scripts that touch layout). The approved direction is "2D Porcelain Wet-Lab
Direct Split-Pane", designed under Anthropic frontend-design v1.1.1. The historical references were a frontend-design skill and local prototype renders.

Where this file and the skill differ on a value, this file wins for this project. Where it is
silent, follow the skill.

## Direction

A bench-and-stage layout. A quiet porcelain frame holds the controls. A continuous white
evidence stage holds the verdict and the data. Hierarchy comes from type size, weight,
whitespace and hairline rules, never from nested cards, shadows or heavy fills.

## Tokens

| Token | Value | Use |
|---|---|---|
| `--ceramic` | `#eaf0f2` | Page frame, top bar, left bench |
| `--stage` | `#ffffff` | Continuous white evidence stage (one surface, no inner cards) |
| `--hairline` | `#d3dde3` | Rules, sample ledger lines, bench separators, focus-adjacent borders |
| `--ink` | `#16212b` | Body text and headings |
| `--data` | `#1c4e80` | Prussian blue: data marks, primary actions, links, selected states |
| `--limit` | `#8c1d35` | Crimson: refusals and evidence limits only |
| `--status` | `#1b6548` | Green: status line and "ready" states only |

Colours are used for meaning. Do not use a colour for decoration. Check every text pair
against WCAG 2.2 AA (4.5:1 for body text, 3:1 for large text and non-text marks) before
merging. Do not rely on colour alone: a limit also has a label and a rule.

Forbidden: warm beige, terracotta, cream or any warm neutral background; gradients on
surfaces; box shadows; glass or blur effects.

## Typography

| Role | Face | Notes |
|---|---|---|
| Verdict and headings that carry a result | Charter, then Georgia, then `serif` | Verdict sentence first when data are ready |
| UI text, labels, buttons, body | Avenir Next, then system sans (`system-ui`, `-apple-system`, `Segoe UI`, `sans-serif`) | Body 16px minimum on phone, 15px on desktop bench |
| IDs, values, accessions, gene symbols, probe IDs | Tabular mono (`ui-monospace`, `SFMono-Regular`, `Menlo`, `Consolas`, `monospace`) with `font-variant-numeric: tabular-nums` | Never for prose |

Scale: 12, 14, 16, 20, 24, 32, 40 px. Use at most one step between neighbouring levels in
a single block. Do not shrink text to fit; cut content instead. Line length in prose stays
at 65 to 75 characters.

Forbidden: uppercase eyebrows or labels made with `text-transform: uppercase`; middle-dot
chains ("A · B · C") as separators; arrow-suffixed buttons (for example "Next →").

## Hierarchy without cards

- Separate regions with a 1px `--hairline` rule or with whitespace (24 to 40 px desktop,
  16 to 24 px phone).
- No nested framed boxes. A panel is a region of the page, not a container with a border
  and a background.
- Sample ledger: a hairline table with tabular mono values. Rows are separated by hairlines,
  not striped.
- Buttons: solid `--data` for the one primary action in a view; outlined `--data` text with
  a hairline for secondary actions. Radius 2 to 4 px. Text labels only.
- Focus: a visible 2px outline in `--data` with 2px offset. Never remove focus styles.

## Layout: desktop (1440 by 900 gate)

The top bar is pinned to the viewport. Under it, a left bench of about 344 px holds the
controls. The right stage is one continuous white surface.

```
+--------------------------------------------------------------------------------------+
| Automics  Workbench            [ Ask a question about a study or gene       ] [Find]  |
|                                                              View: [Daily] [Nerdy]   |  <- pinned porcelain bar
+-----------------------+--------------------------------------------------------------+
| Worked cases          |                                                              |
|  Kidney cancer  >     |  Verdict (serif, one sentence, ready data only)              |
|  Yeast (example) >    |                                                              |
|  Lung (saved)   >     |  ----------------------------------------------------------  |
|                       |  Figure: two bars with dots, averages in HTML, scale        |
| Question guardrail    |                                                              |
|  Your question ...    |  ----------------------------------------------------------  |
|  Narrower question    |  Sample ledger (hairline table, mono values)                 |
|  [Open worked case]   |                                                              |
|  Search topics for:   |  ----------------------------------------------------------  |
|  Nothing checked.     |  Limits (crimson rule, label, source line)                  |
|                       |                                                              |
| Nerdy intake          |  Nerdy only: data and handoff (below the rule)              |
|  Organism  (radios)   |                                                              |
|  Context   (radios)   |                                                              |
|  Claim     (radios)   |                                                              |
+-----------------------+--------------------------------------------------------------+
```

Order inside the stage: verdict, figure, sample ledger, open plot, restrained limit and
source, then the Nerdy-only data and handoff. Daily shows the first four in this order.

Forbidden on the stage: the prototype's "Plain" and "Raw data" labels, auto-filled sample
values, and the "23×" statistic. Do not reproduce them.

## Layout: phone (375 by 667 gate)

One column. Order from top:

1. Compact header with brand and the View switch (Daily, Nerdy).
2. Front door: the hero "Check the biology behind the news", the featured question, the
   saved lung route, the question box.
3. Question guardrail, when it applies. It stays visible above the fold with its narrower
   question and direct action.
4. Nerdy only: the three Grill Me rows, shown before the new-query submit is pressed.
5. Result stage (verdict, figure, ledger, limits, source, data and handoff in Nerdy).

At 375 by 667 the front door, the featured question, the lung route, the view choice and
the guardrail gate stay visible without scrolling. Do not hide them behind a disclosure.

## Same language on the other pages

- `lung.html` (offline, no search): same tokens, type and rules. It keeps the real evidence
  and the made-up examples visually separate. The real file is the default. Each made-up
  record is marked hypothetical in its label and its result text, on the same stage with a
  crimson-free treatment. It has no search box and no control that suggests searching.
- `handoff.html` (standalone, local file choices): same tokens. It shows the file and folder
  choices, then verified data only: the check badge, the output-to-script map, the
  `access_log` gaps and the copyable command. Its badge never says "Checked here".

## Content rules that the visual system must keep

- Verdicts are sentences in the serif face. Numbers are tabular mono.
- Every result names its study, gene, probe and groups.
- The comparison wording stays "average in A minus average in B".
- The figure keeps its text description (`aria-labelledby`). The SVG has no text.
- "Where these data stop" stays one callout with the crimson rule.

## Accessibility (unchanged, and checked in every redesign)

- Keep every `aria-live` region mounted from page load and never put `hidden` on the live
  element itself.
- Every disclosure and scrollable region is reachable by keyboard, with `tabindex="0"`, a
  role and an accessible name where it scrolls.
- Links that open a new tab carry a visually hidden "(opens in a new tab)".
- Minimum target size 24 by 24 px; prefer 44 px on phone.
- Respect `prefers-reduced-motion` and `prefers-reduced-transparency`. Do not add motion.
- Text reflows at 400% zoom without horizontal scrolling of prose.

## Functional contract (do not change)

- Keep every functional selector and `id` used by `js/*.js` and the tests. Change CSS and
  layout markup only where needed, and keep text nodes and attribute values the tests read.
- Keep Daily's four step labels in this order: "1 Question", "2 Primary Study",
  "3 Actual Sample Data", "4 What This Proves vs. Leaves Open".
- Keep "Search topics for: …" and the statement "Nothing has been checked."
- Keep both current-state gates: `compareIsCurrent(state)` and `state.study.status === 'done'`.
  A redesign never shows an earlier comparison under a newer question.
- Keep the exact scientific claims and the wording of the guardrail reasons.
- Keep Automics 0.4.0 as the frozen engine and zero runtime dependencies. No CSS framework,
  icon font, web font download or script library is added. Fonts are system and local
  stacks only.
- No new network request on mode switching (Daily and Nerdy).

## Verification gates

Baseline (before any visual edit):

1. Run `node --test` and record the pass and skip counts.
2. Run the Python unittest discovery and record the pass and skip counts.
3. Record both results in the task list.

Final (after implementation, before Rider verifies):

1. `node --test` and Python tests pass with no new skips. Counts match the baseline plus any
   new tests, and no test was removed.
2. Native Chrome screenshots at 1440 by 900 and 375 by 667 for: Daily, Nerdy, Guardrail,
   Lung and Handoff. Ten images in total, named by view and width.
3. Keyboard pass: tab order, visible focus, Grill Me reachable before submit.
4. Contrast check of every token pair in use.
5. Automatic check that no `text-transform: uppercase`, no `box-shadow`, no middle-dot
   separator and no arrow-suffixed label remain in `workbench/`.

Rider runs the final verification after implementation. The agent that implements the
redesign does not mark it verified.

## Checklist for a redesign change

- [ ] Tokens used from the table only; no new colours
- [ ] Desktop layout matches the wireframe; top bar pinned
- [ ] Phone: one column, front door and guardrail visible at 375 by 667
- [ ] Grill Me rows before submit on phone and desktop
- [ ] Verdict first in serif when data are ready; no auto-filled values or "23×"
- [ ] No cards within cards, shadows, uppercase, middle dots or arrow buttons
- [ ] Lung and handoff use the same tokens; hypothetical records labelled
- [ ] Selectors, labels, gates and scientific claims unchanged
- [ ] Baseline and final test counts recorded; screenshots at both widths for all five views
