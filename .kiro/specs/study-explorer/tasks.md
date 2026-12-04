# Study explorer — Tasks

Related: [requirements.md](requirements.md), [design.md](design.md).

- [x] Move the lung cancer walkthrough to `lung.html` and forward old fragments
- [x] Point the walkthrough's static and example tests at `lung.html`, keeping every scientific assertion
- [x] Question box, runnable GDS507 example and a non-cancer discovery example
- [x] Editable search words, separate from the question, and direct study IDs
- [x] Evidence-need flags with an answerable offer and an "anyway" path
- [x] Study list, study view, gene and probe choice, same-factor group choice, swap
- [x] Comparison wording, bar-and-dot figure with text description
- [x] Daily / Nerdy switch with no refetch and a stable status line
- [x] Payload, link and staleness checks in `js/api.js` and `js/controller.js`
- [x] Static-preview and offline instructions
- [x] Node tests in `tests/explorer.test.js`
- [x] Study-linked PubMed title and excerpt, GDS direct versus GSE search, group averages versus explicitly matched (paired) groups, and the unsupported-outcome versus descriptive-comparison wording, in the README
- [x] Fix offline test fixtures: the DOM test window registers listeners for the legacy bridge, and `compareResult` always returns an unpaired payload while `pairedResult` supplies the paired one
- [x] Supervisor, real Chrome on desktop and phone against the live service: independent human kidney and yeast inputs, scope and Daily/Nerdy switching, and both bookmark paths passed
- [x] Run the full Node and Python suites and record the result. The supervisor observed independently: all 174 JavaScript tests and 86 Python backend tests passed. In desktop and phone Chrome, mode switching, typed yeast and kidney comparisons with actual data, and fresh and same-tab H838 bookmarks passed. No entrant reference judgments were generated and nothing was published.

## Presentation brief (3 December 2026)

- [x] First view: promise, journal-club reader, live featured question, saved lung route, preview of the outcome without numbers, sentence on what Daily and Nerdy add
- [x] Featured question as a first-class action. Clicking and typing reach the same guardrail
- [x] Guardrail: question kept in view, why this comparison cannot settle cause or survival, narrower question, "Open the worked comparison" and a separate "Browse topic matches", "nothing has been checked yet"
- [x] Worked route in `js/query.js` and `openWorkedRoute` in the controller. Groups pinned by the study's own labels, in order
- [x] Overview slide: one sentence to say aloud, dots, both group names and averages, one "Where these data stop" callout, "RCC" explained where first used
- [x] Daily to Nerdy buttons in the result, "Behind the dots", numbered sample rows, figure description shown in Nerdy
- [x] Topic-match and pending-search wording in the results list and the status line
- [x] Links both ways: `lung.html` from the first view and the result, `index.html?open=kidney` from the walkthrough's evidence and made-up views
- [x] Walkthrough: question carried into the evidence view, missing-link line, side-by-side made-up demonstration, return to the real file
- [x] Tests: `tests/journey.test.js` (wording, route, pinning, links) and new cases in `tests/explore-dom.test.js` (featured click and typed paths, worked route, view buttons, browse, `?open=kidney`)
- [ ] Run the Node and Python suites and capture desktop and 375 px phone journeys in real Chrome. Not done by the author of this change. The supervisor must run and record them.

## Second pass: observed visitor failures

- [x] Phone first screen: compact header key for Daily and Nerdy, route tags, short intro, phone-only CSS that drops route notes
- [x] Result focus waits for the comparison itself, with a visible loading note, an error fallback and cancellation when the visitor changes intent
- [x] Brief overview with one "Where these data stop" block. Method, gap, formula and factors in the detailed view
- [x] Dots drawn and the complete values table told apart when a group exceeds the drawing limit
- [x] Topic-match and guardrail wording scoped to what was checked. Named study or series respected, different study labelled
- [x] Scientific notation for very small and very large readings
- [x] Made-up A/B buttons bring the hypothetical verdict into view, focus it, offer the other record, and return to the real file with its verified count
- [x] Tests: new cases in `tests/journey.test.js` and `tests/explore-dom.test.js` (gated service for the focus sequence). Two old assertions were replaced on purpose: "None of them can answer" and the extra "This is a measurement of gene activity" warning
- [ ] Run Node and Python suites and re-check both widths in real Chrome. Not done by the author of this change.

## Third pass: first impression and guardrail

- [x] Route labels describe what the visitor gets. Service instruction appears only for a real no-service or offline state
- [x] Guardrail reordered: question, one brief scoped reason, narrower question, direct button, Browse topic matches, then a closed disclosure with the longer explanation
- [x] Tests: `journey.test.js` (order, phone CSS, per-need reasons, route labels) and `explore-dom.test.js` (exact reason text). Intentional copy changes only: the old title "Your question asks about …", the old route labels, the old "needs the local service" tag
- [ ] Independent Chrome check at 375x667 after the featured click and the typed submit. Not done by the author.

## Fourth pass: next evidence first

- [x] Lung evidence view: "Try made-up examples" action directly after the missing-link line, before the three disclosures, outside the checksum-gated block. The old quiet link after the disclosures is removed
- [x] Made-up verdict: what flips it, switch to the other record, and "Back to the real evidence" beside it
- [x] Kidney detailed view: sample table first, then probe and sources, then metadata and calculation
- [x] Tests: `static.test.js` (invitation order and placement), `journey.test.js` (flip note, return route, single invitation), `explore-dom.test.js` (detailed-view order)
- [ ] Two-size Chrome check. Not done by the author.


## Stage A: Frankenstein handoff (4 December 2026)

Rider read the 3 December review and independently observed the common implementation tasks A–E, updated and verified. Rider also checked live Chrome at 1365×865 and 375×667 (no GEO requests on mode switching), a checked ZIP, the offline manifest and folder import, and the 503 for a missing wheel. The offline test acceptance entries (F1–F4) stay pending Rider's final counts. Gates refer to [requirements.md](requirements.md#stage-a-acceptance-gates-4-december-2026).

### A. Product review and front door (gate 1)

- [x] A1. Read `kiroween-codex-review/runs/2026-12-03-product/product-review.md` and reconcile the "Ask instead" wording in requirements gate 1 with it
- [x] A2. Compact front door at 375x667 with the hero "Check the biology behind the news", linking health reports and news to first-hand biology and visible reasoning
- [x] A3. Daily labels "1 Question", "2 Primary Study", "3 Actual Sample Data", "4 What This Proves vs. Leaves Open" and asks no intake question
- [x] A4. Relabel "Ask instead" as "Search topics for: …" with "nothing has been checked", gated on `compareIsCurrent` and `study.status === 'done'`
- [x] A5. Keep the GDS507 worked route unchanged

### B. Grill Me and handoff state (gate 2)

- [x] B1. Grill Me answers (`grill` and `grillAtRun`) in `js/controller.js`, and the three accessible radio rows in Nerdy, visible before the question is submitted and all defaulting to "I don't know"
- [x] B2. Optional validated `organism` on `/api/studies` (through `js/query.js` and the app API), context in study choice, claim into the guardrail, answers in `context.json`
- [x] B3. Mode switch on a loaded result makes no request
- [x] B4. `handoffIsCurrent` and `handoffRequest` in `js/handoff.js`, with study, gene, probe, groups and Grill Me, a sequence number and abort, and late-reply discard

### C. Bridge and package (gate 4)

- [x] C1. Re-run the preflight on the installed 0.4.0 wheel: confirm `-m automics.cli` does nothing and `-m automics` works; record the command and output
- [x] C2. `automics_bridge.py` with PATH, 15 s timeout, new session and process-group cleanup, `BoundedSemaphore(2)`, `TemporaryDirectory`, `TTLCache(max_entries=8)`, fixed symlink-free allowlisted zip, 503 `automics_unavailable`
- [x] C3. Static scripts `01_summarize_groups.py`, `02_plot_samples.py`, `03_write_report.py` and the `02_tables` / `03_figures` / `04_reports` map
- [x] C4. `context.json`, `sample_values.tsv`, generated `README.md`, fixed `access_log.jsonl`, actual check and map, handoff schema 1.0, 0 errors and 0 warnings

### D. Routes and viewer (gates 3 and 5)

- [x] D1. `POST /api/automics/handoff` and `/api/automics/export` with the full guard; `OPTIONS` 405 with no CORS; request and output bounds
- [x] D2. Keep `geo_backend.py` deterministic, with only the validated optional `organism` as a scope change; existing GET/HEAD unchanged; no Kiro subprocess
- [x] D3. `js/handoff.js`, the lazy Nerdy viewer, copyable CLI command, and the quiet `handoff.html` link
- [x] D4. `handoff.html`: file input and `webkitdirectory`, 5 MiB bound, `safeHref`, `textContent`, zero server path reads
- [x] D5. Viewer content: check badge, output-to-script map, readable scripts, `access_log` gaps, `.zip` download, copyable command

### E. Skills (gate 6)

- [x] E1. `skills/automics-daily/SKILL.md`
- [x] E2. `skills/automics-nerdy/SKILL.md` with R and Python breadcrumbs from `automics/env/environment.yml`

### F. Verification (gates 5 and 7)

- [x] F1. Node tests (including `tests/handoff.test.js`): front door, four Daily labels, Grill Me defaults, no refetch on mode switch, `handoffIsCurrent` including late replies, relabelled topic search
- [x] F2. Python tests (including `tests/test_automics_bridge.py`): POST guard cases, OPTIONS 405, size limit, bridge limits, 503, zip path safety, existing GET/HEAD unchanged
- [x] F3. Hostile-data test with inert synthetic GEO text: static script bytes unchanged, data rendered as text only
- [x] F4. Offline Node + Python integration suites, using synthetic transport and local sockets
- [x] F5. Native Chrome at 1365×865 and 375×667, observed by Rider: no GEO requests on mode switching, checked ZIP, offline manifest and folder import, missing wheel 503
- [x] F6. Workbench README

4 December Rider verification: `node --test` 253 passed and unittest discovery 146 passed, zero skips. Native Chrome at 1365×865 and 375×667 with live GDS507 passed (the desktop recheck passed on retry after one GEO load error). Both modes switched with zero GEO refetches. The generated ZIP and an independently extracted package check reported 0 errors and 0 warnings. Local file and folder import and the 5 MiB cap passed with zero network reads.


## Stage V: visual redesign, "2D Porcelain Wet-Lab Direct Split-Pane" (implemented and verified, 4 December 2026)

Rules: `.kiro/steering/visual-design.md`. Plan and implemented result: [design.md](design.md#visual-redesign-2d-porcelain-wet-lab-direct-split-pane-stage-v-implemented-and-verified-4-december-2026).
Implemented and verified on 4 December 2026. Existing receipts above stay as they are.

### V0. Spec

- [x] V0.1 Write `.kiro/steering/visual-design.md` (tokens, type, desktop and phone layout, wireframe, rules, gates)
- [x] V0.2 Append the token and layout plan to `design.md`
- [x] V0.3 Append this checklist to `tasks.md`

### V1. Baseline (before any visual edit)

- [x] V1.1 Run `node --test` in `workbench/` and record the pass and skip counts: 253 passed, 0 skipped
- [x] V1.2 Run the Python unittest discovery and record the pass and skip counts: 146 passed, 0 skipped
- [x] V1.3 Record both results in this file under V1 (this line)

### V2. Implementation

- [x] V2.1 Tokens and type in the workbench stylesheet (`styles.css`), from the steering table: checked by Rider; text token contrast at least 4.86:1
- [x] V2.2 Desktop split-pane: pinned claim bar, 344 px bench, continuous white stage (Rider, 1440 by 900)
- [x] V2.3 Stage order as built: serif verdict, ruled two-group average legend, open dot plot, limits and source, then Nerdy sample values and handoff. The planned order (ledger, figure) is superseded; see design.md
- [x] V2.4 Phone at 375 by 667: front door, featured question, lung route, and both guardrail actions fit when shown; no horizontal page scroll; Grill Me reachable before submit
- [x] V2.5 Guardrail: both actions fit; "Search topics for: …" and "Nothing has been checked." kept (existing behavior preserved)
- [x] V2.6 Nerdy intake rows (Organism, Context, Claim) in the bench, before submit, defaulting to "I don't know". Rider confirmed three native rows with broad defaults at 1440 by 900 and 375 by 667. The desktop capture shows them in the 344 px bench, and keyboard reached them before submit on both sizes.
- [x] V2.7 `lung.html`: same tokens; real and hypothetical evidence visibly separate; no search control. Chrome confirmed 50 saved starts, no outside request and no search. Passing Node tests verified the made-up panels are separately labelled and closed by default.
- [x] V2.8 `handoff.html`: same tokens; file and folder choices, verified data, check badge, output-to-script map, `access_log` gaps, copyable command. Chrome opened the file and folder offline and surfaced the script path and clean badge. Passing Node tests verified the output-to-script mapping, source gaps and fixed copy command.
- [x] V2.9 Contract check: existing control and report behavior preserved; zero GEO requests on mode switch; no new dependency or font download
- [x] V2.10 Tests: three existing visual and markup tests updated; no test removed. No new visual-rule test is claimed
- [x] V2.11 Markup and class changes recorded: three HTML wrappers, shared `styles.css`, and two middle-dot joins replaced with commas in `js/explore.js`

### V3. Verification (agent does the checks, Rider marks them verified)

- [x] V3.1 `node --test` and Python tests: 253 Node and 146 Python passed, 0 skipped, equal to the V1 baseline (no new tests added)
- [x] V3.2 Native Chrome screenshots at 1440 by 900 and 375 by 667 for Daily, Nerdy, Guardrail, Lung and Handoff: ten PNG files with Rider's records in `../kiroween-run-records/20261204-porcelain.QJ1Dzw/`
- [x] V3.3 Keyboard pass: native focus order and visible focus; Grill Me reachable before submit
- [x] V3.4 Contrast check of token pairs: text on white and ceramic at least 4.86:1; darkest data dots over bars at least 3:1
- [x] V3.5 Scan of `workbench/` (as checked by Rider): no nested framed cards, uppercase transforms, visible drop shadows, old palette, middle-dot chains or arrow-ended buttons. The file picker disables shadows explicitly
- [x] V3.6 Rider final verification after implementation: Rider verified native Chrome 158.0.8127.108 at 1440 by 900 and 375 by 667, all five views, ten screenshots (receipt transcribed by the implementing agent; records in `../kiroween-run-records/20261204-porcelain.QJ1Dzw/`)

### V-receipt (4 December 2026)

- Real GEO GDS507 plotted 17 points. Zero GEO requests on mode switch.
- Lung showed 50 saved starts with no external request or search.
- Actual Automics 0.4.0 export: check 0 errors, 0 warnings. Opened offline with no request.
- Desktop rail 344 px with pinned claim. Phone front door and both guardrail actions fit. No horizontal page scroll. Decimals and the Lung count intact.

### V4. Checklist for each redesign change

This is a checklist for future changes. It is not a receipt, and this record does not stamp it.

- [ ] Tokens from the steering table only; no new colours
- [ ] Desktop matches the wireframe; top bar pinned
- [ ] Phone: one column; front door and guardrail visible at 375 by 667
- [ ] Grill Me rows before submit on phone and desktop
- [ ] Verdict first in serif when data are ready; no auto-filled values or "23×"
- [ ] No cards within cards, shadows, uppercase, middle dots or arrow buttons
- [ ] Lung and handoff use the same tokens; hypothetical records labelled
- [ ] Selectors, labels, gates and scientific claims unchanged
- [ ] Baseline and final test counts recorded; screenshots at both widths for all five views

## Stage W: black-and-white explorer redesign checklist

Implemented and verified by Rider on 4 December 2026. Records: `../kiroween-run-records/20261204-minimal-bw.8dli9T`.

- [x] W0 Record baseline at Automics 0.4.0: Node 253 passed, Python 146 passed.
- [x] W1 Update steering: `plain-language-ui.md` first view, result and visual system; `visual-design.md` set to manual and marked superseded.
- [x] W2 First view: Automics name, "Check a biology claim", one native Check form that docks on submit, keeps focus on edit and returns when cleared; three ruled examples; four compact links at a current result and in a disclosure on preview; "View" switch (Daily, Nerdy).
- [x] W3 Three Nerdy "Grill Me" rows below the landing form: native, labelled, compact, Nerdy-only, defaulting to "I don't know".
- [x] W4 Approved 740px monochrome single column for the answer; the Check form docks sticky when a question is submitted.
- [x] W5 Monochrome tokens (`#fff`, `#0a0a0a`, `#666`, `#e5e5e5` for rules), square 1.5px controls, 14px minimum text, sans headlines, mono plots and values; no ornaments, cards, drop shadows or badges.
- [x] W6 Tests: final 254 JavaScript (one dock test added) and 146 Python passed at Automics 0.4.0, zero skips, no tests removed.
- [x] W7 Rider's Chrome 158.0.8127.108 captures (14) at 1280x820 and 375x667 across landing, guardrail, Daily, Nerdy, search list, Lung and Handoff.
- [x] W8 Keyboard pass by Rider: visible focus, Grill Me reachable before submit, docked form reachable, file and folder pickers reachable.
- [x] W9 Contrast check of the token pairs in use, against WCAG 2.2 AA, as recorded in Rider's verification.
- [x] W10 Grayscale audit tests in `workbench/` pass: no actual drop shadows, no uppercase transforms. Numbered single separators are allowed, and explicit `box-shadow: none` is allowed.
- [x] W11 Rider ran the final verification on 4 December 2026. Stage W is marked verified on Rider's record, not on the implementing agent's.
