# H838 / LIN28B Linkage — Design

Related: [requirements.md](requirements.md), [tasks.md](tasks.md).

## Architecture

The view is a zero-dependency static site in `workbench/`. It uses plain HTML and CSS with native ES modules. There is no build step and no package to install. Python's stock HTTP server serves only `workbench/` on localhost. The page makes no outside requests. The only external URLs are the two source links, opened when a visitor clicks them. Tests use Node's built-in `node:test`.

Since 3 December 2026 this view lives at `workbench/lung.html` and the study explorer is `workbench/index.html` (see [../study-explorer/design.md](../study-explorer/design.md)). The walkthrough still makes no outside requests and reads only its bundled, checksummed subset. Only the explorer calls the local `/api/*` service.

## Modules

| File | Role |
|------|------|
| `js/config.js` | Fixed case facts: interval, sample, links, expected row checksum, transcript strand and its provenance. Values come from the spec, not the data file, so a tampered data file cannot change expectations. |
| `js/digest.js` | SHA-256 hex via Web Crypto, with Node's `webcrypto` as the test fallback. |
| `js/data.js` | Loads the saved subset. Checks shape, series, sample, source filename, cell line, build, chromosome, interval, row order and nonzero scores. Then it checks the digest. Only then does it return frozen rows and the count. |
| `js/checker.js` | Pure, DOM-free evidence checker. |
| `js/examples.js` | Seven hypothetical scenarios. Each builder returns a fresh object. |
| `js/plot.js` | Pure SVG markup for the strip of starting places. |
| `js/app.js` | Wires the page: view switching and focus, the real-case limit sentence, the verified data views and the examples. It holds no decision wording. Its only result-panel text of its own is the count labels described under "Count labels in the UI". |
| `data/gsm3124387_alujb_subset.json` | The 50 saved rows. |

## Verification gate

Nothing data-derived is rendered before the gate passes. The gate checks the document shape and provenance fields first, so malformed input is rejected before hashing. It then computes SHA-256 over `JSON.stringify(rows)` and compares it with `535cb2fb…3206`. On load, shape or integrity failure, the page shows a plain error and withholds the count, chart and table. The source gzip digest and the earlier Automics seal are recorded for provenance and not recomputed.

## Checker

- `checkRecord(rec)` judges one record on its own fields. It returns `usable`, an `outcome` and `problems`. Missing, unknown and placeholder values make a record unusable. Copy IDs need at least one letter or digit.
- Linked records must pass the start and gene conditions, then agree on copy ID, experiment type and the plus transcript strand.
- Split start-only and gene-only records are checked against their own reading before classification. Each split result carries `half` (`start` or `gene`) and `idConflict` (the record's copy ID differs from its reading's).
  - A wrong strand or experiment type gives `incompatible`, also when the copy IDs disagree. The copy-ID disagreement is then added to the record's `problems`.
  - A copy-ID disagreement with nothing else wrong gives `split-conflict`. It is never `mismatch`, because a start-only record holds no LIN28B reading and a gene-only record holds no start.
  - Only a well-formed, internally consistent half counts as `split-start` or `split-gene`. One of each gives "different copies" and never combines into a match. A `split-conflict` or `incompatible` half is never compared with another record.
- Linked records keep their order: no-match, then `mismatch` for any copy-ID disagreement, then `incompatible` for experiment type or strand, then `match`.
- `evaluateEvidence(input, { hypothetical })` aggregates in this order: match, splice, different copies, not compatible, split-record conflict, zero matches. All-unusable input gives "ineligible". Only a single record that meets the rule produces a match.
- `counts` (records, usable, unusable, matched) come from evaluation. The suitability line names left-out records when any exist. The match text states the qualifying count, that structured records were read, and that no cutoff is applied.
- Results are frozen. The checker never mutates input and has no clock, randomness or I/O.
- The real selected file is `SELECTED_FILE`, a start-positions-only file. It yields the limit sentence shown under the answer.

### Decision wording from the checker

`evaluateEvidence` returns `title`, `suitability` and `finding`. These hold all decision wording, and `app.js` copies them into the page unchanged.

| State | Title | Finding, in short |
|-------|-------|-------------------|
| `different-copies` | The readings are not tied to the same RNA copy. | A start and a LIN28B reading both appear, but not on one piece of RNA. |
| `not-compatible` | The readings do not fit the RNA this check expects. | Wrong experiment mix or direction. They do not count. |
| `split-record-conflict` | A record gives two different RNA copy IDs for one reading. | Names only the half each such record holds, says it holds no other half, and says it was not compared with any other record. |

When `split-record-conflict` records sit beside a splice, different-copies or not-compatible result, the finding adds one sentence giving their number and saying they were not compared with any other record. A match finding adds "Qualifying record(s) matched: N", the structured-records disclosure and the no-cutoff disclosure. Hypothetical mode prefixes all three strings.

### Count labels in the UI

`countsLine()` in `app.js` builds a separate line, `#ex-counts`, from `result.counts`: "Records in this made-up file", "Used", "Left out" and, for a match only, "Qualifying matches". These labels report numbers. They make no decision and are not checker output. The checker's own "Qualifying record(s) matched" sentence is part of the decision text and is kept distinct from the UI label "Qualifying matches".

## Visitor journey and views

The page opens on a start view: the question "What did a real lung cancer study find?", one sentence of answer and two large links, `#find` ("What did they find?") and `#know` ("How do we know?"). Three `section.topic` views follow in the markup. `showView()` in `app.js` sets `hidden` on every view but the one named by `location.hash`, and a `hashchange` listener repeats that and moves focus to the view's heading (`tabindex="-1"`) and scrolls to the top. Other fragments, such as the skip link's `#main`, are ignored. It touches nothing else, so navigation cannot change the checker, the data or the real result. Because the views are hash links, a tap, Enter and the browser's Back button all work with no extra script.

- `panel-start` is open at load. It has no molecular words, citation, glossary, number, checksum, badge, scope line or negative list. At 375x667 it fits without scrolling.
- `panel-find` explains the finding as where copying began, in ordinary words, then labels it as the paper's report (Jang et al. 2019). A collapsed "The scientific names" disclosure holds RNA, AluJb and LIN28B.
- `panel-know` opens with the two source links, then two cards, then three collapsed views. The `limit` sentence comes from `evaluateEvidence(SELECTED_FILE).title`. The paper card and the data card carry different tags ("Reported by the scientists" and "What this app could check itself") so reported and checked content never mix. The checksum result (`#integrity-note`) sits in the "Coordinates, checksums and limits" disclosure. A quiet closing link leads to the made-up examples.
- `panel-whatif` holds the hypothetical examples, the always-mounted live result and the optional record view. Its way back leads to the evidence.
- Each view except the start has a "Back to start" or "Back to the evidence" link at the top.
- There is no search box, form or free-text input, and no radio choice on the first screen.

## Hypothetical scenarios

The page and the scenarios use the same checker. Hypothetical mode prefixes the title and body text. Scenario labels and summaries avoid jargon, and raw records sit in a nested optional disclosure. "Checked here" appears only in scenarios whose records really contain a qualifying match.

## Accessibility

- Disclosures use native `details` and `summary`, so they are keyboard-operable.
- The two actions are native links, so Enter and tap work, and the browser's Back button returns to the start.
- Each view's heading takes focus on arrival, and each view has a visible way back.
- The table and the made-up record dump sit in `role="region"` elements with `tabindex="0"` and an accessible name.
- The chart is an SVG with a title and description.
- The example result is an always-mounted `role="status"` `aria-live="polite"` region. It never carries `hidden` itself. It sits inside a topic panel, which is visible whenever the visitor can cause an update. Only its text changes, and the record dump sits outside it.
- New-tab links carry a visually hidden "(opens in a new tab)" cue.
- Focus outlines are visible on every link and control.

## Responsive layout

The two actions stack in one column on a phone and sit side by side from 40rem. Each is at least 3.5rem tall. The two evidence cards collapse to one column below about 52rem. Summaries use a non-wrapping flex row. The chevron is a fixed item and the text wrapper takes the remaining width, so long titles wrap beside the chevron at 375px. Text is not shrunk to fit. The question uses `text-wrap: balance`. The start view's text column is capped at 40rem for readability.

## Kiro configuration

- Steering lives in `.kiro/steering/scientific-evidence.md` and `.kiro/steering/plain-language-ui.md`.
- `.kiro/hooks/workbench-tests.json` runs `(cd workbench && node --test)` from the workspace root on `PostFileSave` of any `.js` file under `workbench/js/`, direct or nested.
