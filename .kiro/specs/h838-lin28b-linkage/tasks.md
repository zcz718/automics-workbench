# H838 / LIN28B Linkage — Tasks

Related: [requirements.md](requirements.md), [design.md](design.md).

"Implemented" means the code or test exists. Pass results come only from verification by the supervising session.

## Milestone 1 (completed)

- [x] Requirements spec with the approved same-RNA-copy rule
- [x] Static zero-dependency view with the saved 50-row subset
- [x] SHA-256 verification gate before rendering
- [x] Pure DOM-free evidence checker
- [x] Hypothetical "What would change the answer?" scenarios
- [x] Redesigned two-panel opening screen (replaced in Milestone 2)
- [x] Fixes for the placeholder-ID and both-minus-strand false positives
- [x] Node unit and static tests

## Step 1 review fixes (implemented)

### Kiro artifacts

- [x] Steering: `.kiro/steering/scientific-evidence.md`
- [x] Steering: `.kiro/steering/plain-language-ui.md`
- [x] Requirements reconciled with the two-panel screen and the strand policy
- [x] `design.md` and `tasks.md`
- [x] Test hook `.kiro/hooks/workbench-tests.json` on `PostFileSave` of `workbench/js/**/*.js`

### Checker and UI

- [x] Mixed files count and name unusable records in the suitability line
- [x] Hypothetical result panel shows record, used, left-out and qualifying counts from evaluation
- [x] Hypothetical mixed-file scenario
- [x] Split records checked for copy ID, experiment type and plus strand before classification
- [x] Match text discloses structured records, qualifying count and no cutoff
- [x] Strand provenance (Table 5, RepeatMasker minus strand) in `config.js` and the limits section

### Copy, layout and accessibility

- [x] Caption says "drawn the same height"
- [x] Self-contained question heading
- [x] Paper panel names Jang et al. (2019)
- [x] Score-sign note says neither the picture nor the table treats the sign as a strand
- [x] Summary chevron keeps long titles beside it at 375px
- [x] Always-mounted live region for example results
- [x] New-tab cues on external links

### Tests

- [x] Duplicate "different copy IDs" test removed
- [x] Tests for mixed valid and unusable files
- [x] Tests for wrong-strand and wrong-assay split records
- [x] Static tests for the caption, score-sign wording, live region, new-tab cues and chevron layout
- [x] Seeded property suite `workbench/tests/properties.test.js`

## Step 1 review follow-up corrections (implemented and verified)

- [x] A start-only or gene-only record whose own copy IDs disagree gives `split-record-conflict`, not `different-copies`. Its finding names only the half the record holds and never says the other half appears.
- [x] Wrong strand or wrong experiment type on a split record gives `not-compatible`, also when its copy IDs disagree. The disagreement is stated in one plain added sentence.
- [x] Only well-formed, internally consistent halves are compared across records. Valid separate halves still give `different-copies`, and linked records keep their planned outcomes.
- [x] Regression tests in `workbench/tests/checker.test.js` for both single-half messages, combined faults on either half with the ID disagreement on the record or on the reading, valid separate halves, linked records and the one-record positive rule. The outdated "different-copies" split test was reworded to the corrected behavior.
- [x] `requirements.md`, `design.md` and `workbench/README.md` updated. `design.md` now separates the checker's decision wording from the UI count labels.

## Milestone 2: visitor journey (implemented, not yet verified by the supervising session)

- [x] First screen replaced: natural question, attributed answer, gloss, scope line, then a three-option radio choice
- [x] Topic panels: "What they found", "How do we know?", "What would change the answer?"
- [x] "How do we know?" separates the paper's report from what the public file lets the app check
- [x] Sources, positions table, coordinates and "two pieces joined" kept in collapsed views under "How do we know?"
- [x] Hypothetical examples moved into their own topic, still labelled made-up
- [x] Button between topics moves focus to the new panel's heading
- [x] `plain-language-ui.md` steering, `requirements.md`, `design.md`, README and `tests/static.test.js` updated
- [ ] Supervisor runs `(cd workbench && node --test)`
- [ ] Supervisor checks Chrome at desktop width and at 375px: no horizontal scroll, radio choice reachable on the first screen, keyboard use of the radios and the topic button
- [ ] First-time human visitor comprehension check

## Milestone 3: first-visit revision (implemented, not yet verified by the supervising session)

First-visit testing of Milestone 2 in Chrome at 375x667 found that the intro filled the screen before any action, led with a citation, a glossary and a list of what the app cannot do, and showed a pre-selected radio, so tapping "What did they find?" appeared to do nothing. The result repeated the intro.

- [x] Start view: short question, one-sentence answer, two large links. No citation, glossary, scope line, badge or negative list
- [x] Radio group replaced by hash links (`#find`, `#know`) with focus moved to the new heading and a way back in every view
- [x] "What did they find?" explains where copying began in ordinary words first. Scientific names moved into an optional disclosure
- [x] "How do we know?" opens with the study and data links. The checksum result moved from the footer into the details. Footer removed
- [x] Made-up examples reached from a quiet link at the end of the evidence view
- [x] `plain-language-ui.md`, `requirements.md`, `design.md`, README and `tests/static.test.js` updated. Checker, data and their tests untouched
- [ ] Supervisor runs `(cd workbench && node --test)`
- [ ] Supervisor checks Chrome at 375x667: question, answer and both actions visible without scrolling. Tap and Enter on each link show the view at once, focus lands on the heading, Back returns, no horizontal scroll
- [ ] First-time human visitor comprehension check

## Verification by the supervising session

### Earlier run (before the follow-up corrections)

- [x] `(cd workbench && node --test)` passed all 97 tests. This count predates the follow-up corrections and is superseded by the final run below.
- [x] Hook schema verified, and its pattern matched the eight paths checked

### Final run (after the follow-up corrections)

- [x] `(cd workbench && node --test)` on the corrected code: 107 tests passed, with 0 failed, 0 skipped and 0 cancelled
- [x] The saved 50 rows are byte-identical to the previous build, and the compact rows SHA-256 digest matched
- [x] Native Kiro hook fired on save. While Kiro edited `workbench/js/checker.js`, a separate observer saw `node --test` running in the `workbench` directory as a descendant of the Kiro CLI process.

### Browser and accessibility

- [x] Chrome at desktop width and at 375px passed
- [x] The 2-line summary title stayed beside its chevron at 375px
- [x] Source links exposed the "(opens in a new tab)" cue
- [x] The already-mounted polite live region updated on the first keyboard choice of an example

## Not yet tested or decided

- [ ] Audible screen-reader output (the live-region update was verified, but actual speech was not tested)
- [ ] First-time human visitor comprehension check
- [ ] Alignment-quality policy and any read-count cutoff
- [ ] 24 reference judgments (entrant only)
