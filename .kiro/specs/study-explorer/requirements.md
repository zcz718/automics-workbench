# Study explorer — Requirements

**Automics Workbench · Public biology questions**
**Date:** 2026-12-03
**Status:** Passes one to four and Stage A (front door, Daily steps, Grill Me, handoff state, bridge routes, viewer) are implemented in `workbench/index.html`, `workbench/handoff.html`, `workbench/js/{explore,controller,api,present,query,handoff}.js`, `workbench/server.py` and `workbench/automics_bridge.py`. Rider independently observed the common implementation tasks A–E in live Chrome (see [tasks.md](tasks.md)). The offline test acceptance entries (gate 7) stay pending Rider's final counts. Where Stage A conflicts with earlier text, Stage A wins and the earlier text is marked "(retired by Stage A)".

Related: [design.md](design.md), [tasks.md](tasks.md). The lung cancer walkthrough keeps its own spec in [../h838-lin28b-linkage/requirements.md](../h838-lin28b-linkage/requirements.md).

## Direction

The entrant chose study discovery across biology. A visitor types their own question. The app finds published GEO gene-expression studies on that topic, across species, shows the study's linked paper and its actual data, and, where the study records comparable groups, compares real measured values for one gene between two groups. The available datasets decide what can be answered. Lung cancer is one example, reachable as a walkthrough. The app never answers a question with H838 by default.

## Two modes, one result

- A clearly labelled switch offers exactly two modes, **Daily** and **Nerdy**. Daily is the default. The first view says what each adds before anything is chosen: Daily is the overview of a result. Nerdy adds the Grill Me rows, the probe, each sample's ID and deposited value, the data file and the handoff package (extended by Stage A).
- Daily uses short answers, ordinary words and few choices per step. It still shows the paper, the abstract excerpt attributed to its authors, and the links to the paper, study record and data file.
- Nerdy adds dataset ID, organism, the actual group IDs, probe ID, every sample ID and value (one row per plotted dot, numbered within its group), statistic, units, the data file link, its SHA-256, the full figure description and the service's own notes and limits.
- In the result, Daily offers "Switch to Nerdy: show the value behind each dot" and Nerdy offers "Switch to Daily: back to the overview". These buttons only set the mode and move focus.
- Both modes show the same inputs and the same fetched objects. Switching keeps the question, search, study, gene, probe, groups and comparison, and makes no request. The status line does not change when the mode changes, including during a request.

## Flow

1. **Ask.** The first view is a compact hero, "Check the biology behind the news", for a broad audience of readers of health reports and news (no journal-club eyebrow; the old promise and journal-club reader are retired by Stage A). It offers two labelled routes. *Live: ask about measurements* is the featured question "Does EGLN3 cause kidney cancer or predict survival?", which uses public GEO records through the local service. *Saved: follow one published claim* links to the lung walkthrough ("See what a paper reported and what its data can show"), whose data are saved in the app and which works without the service. Below are the free-text question box, the two runnable examples (the kidney example opens the real study GDS507 and finishes at its comparison, the second is a non-cancer discovery question that goes through ordinary search), a short list of what the worked example gives (it never states a number or direction), the scope sentence (published GEO gene-expression datasets, only where comparable measured values are available) and the sentence about the View switch.
2. **What we are looking for.** The full question is shown separately from the editable search words. Search words are topic words taken from the question, never the raw question as a mandatory phrase. A visitor can edit them or type a study ID. A GDS ID opens that study directly. A GSE ID searches for linked curated datasets. Nerdy shows the exact query sent. For a flagged question this step holds at the guardrail described below.
3. **Has this been studied?** A visitor who only asks whether a topic has been studied gets a paper-backed discovery answer without naming a gene. Results say they match the search words, which is not the same as answering the question, and that no measurement has been checked yet: a suitable study, gene and groups still have to be chosen and checked. While a search runs, the status line says a search is not an answer. Zero results never mean the topic is unstudied.
4. **The study.** Title, organism, sample count and source links. The paper link comes from the study record. The app never claims to have read a paper.
5. **Compare.** Gene symbol, then probe. One probe is chosen automatically and named. Several probes are offered as a labelled choice. An absent gene is explained as absent from this study's measurements, not as inactive. Two groups come from one factor only. Groups named in the question may be preselected and say so. The worked route selects its two groups by the study's own labels (see below). The server validates overlaps.
6. **What the data show: the overview slide.** The visitor's question, the exact comparison (gene, first group, second group, study), then one slide. It holds one sentence a reader could say aloud (for the kidney study: "In this study, kidney tumour samples had higher average EGLN3 readings than nearby normal tissue."), the real sample dots beside it with both group names and averages (for example "RCC (kidney tumour): 3,788 across 9 measurements"), the line "Each dot is one deposited sample measurement", and one short callout, "Where these data stop". The gap, the formula "average in A minus average in B", the calculation note and the other-factors line sit in the detailed view. The sentence, direction and every number come from the reply. Only the plain names of a known study's groups (RCC as "kidney tumour", normal as "nearby normal tissue") are fixed wording, and the study's own labels are always shown beside them. "RCC" is explained where it first appears. Group order and swaps are preserved. For any other study the sentence names the study's own group labels. A matched-pairs result keeps its own "Across N matched pairs" sentence. Then the paper (title, authors' abstract excerpt, sources) and, in Nerdy, "Behind the dots".

## Third pass: first impression and the first overclaim screen

- **Detailed view order.** Switching to Nerdy lands on "Behind the dots" with the way back to Daily directly under it, then the table of every sample's deposited value at once, then the probe and the links to the data file, study record and paper, and only then the retrieved metadata and the calculation. All of it stays in the page.
- **Route labels say what the visitor gets.** "Live: check a claim against a real study" and "Saved: a lung cancer study (works offline)". The lung topic is visible on a phone because it is in the label. A connected visitor sees no instruction about the local service. Only when the service check says `no-service` or `offline` does the live label add "The local app is not running. Start it with the steps above.", next to the existing start-up steps and the saved route. A health check shows only that the local app runs, not that GEO will answer, so the note says public GEO records are read and not every question has a matching study.
- **The featured tap and the typed submit hand off the same way.** A runnable question (the featured one or an example) writes the question and opens its steps in one state update, so no state with the steps hidden is ever published. Focus and scroll to the "What we are looking for" heading therefore land on the installed guardrail, with the original question, the reason, the narrower question and the direct button together on a 375x667 phone. The tests assert the tapped heading's focus, not only that a section became visible.
- **The guardrail shows the action first.** In order: the visitor's own question ("Your question"), one brief reason (one short clause per need, such as "Survival needs patients followed over time; cause needs an experiment built to test it", then "Comparing gene readings between groups can show neither."), the narrower question, the direct worked-comparison button, "Browse topic matches", and a line saying nothing has been checked and that browsing searches topic words only. On a 375x667 phone the direct button is fully visible after both the featured click and the typed submit. The list of needs, the sentence about other studies that may hold outcome data, what each button does, and the note that a suitable study, gene and groups still have to be checked, sit in a closed "Why, and what each button does" disclosure below the actions. Named-ID labels and the different-study label are unchanged.

## Observed-visitor corrections (second pass, 3 December 2026)

Real Chrome showed failures that unit tests missed. These rules now hold and are tested.

- **Phone first screen (375x667).** The promise, the complete featured question, the saved lung action and the meaning of the view choice are all visible before scrolling. A compact key beside the switch in the header reads "Daily overview. Nerdy values and sources." The two route labels say "(needs the local service)" and "(works offline)". On narrow screens the longer route notes are dropped, actions stay at least 3rem tall, and no text is below 0.85rem. The fuller View sentence stays lower on the page and both describe the switch to assistive technology.
- **The result takes the viewport when it is ready.** After the worked route, the kidney example or `?open=kidney`, focus and scroll go to the result heading only when the comparison has arrived or failed. Starting or clearing a request is too soon. While it loads, a note near the top says "Loading the real comparison from public GEO records. This is not a result yet." If the study or gene step fails, that message is brought into view. Typing, editing search words, a study ID or the gene, changing a group or the kind of comparison cancels the pending move. A failed comparison is shown as a failure at the result.
- **Brief overview.** The overview holds the result sentence, the dots with both group names and averages (plus a one-line meaning of RCC), the scale line, the sources and one short "Where these data stop" block scoped to this comparison. The flagged question adds no second warning above it. The gap, formula, calculation note, factors and what n counts are in the detailed view. When a group has more samples than the drawing limit (200), the caption says how many dots are drawn and how many are not, and the complete values table lists every sample, marking the rows "not drawn".
- **Topic matches.** Wording never says a returned study cannot answer a question the app has not inspected. It says the keyword search has not checked whether any of them can answer. Guardrail messages speak of "a comparison of gene readings between groups", not of all gene-expression studies. A question that names a study or a series is never answered with the worked route as if it were the visitor's choice. The page offers it only as "a different study" and says it does not look at the named one. Accepting a generic narrower question keeps the named study.
- **A direct journey survives its own transitions.** The controller publishes idle states between clearing and starting a request, and between the study, gene and comparison steps. The requested move to the result is therefore decided from the whole state (`journeyStep`), not from any one notification. It waits through every transient state and ends only when the comparison has arrived or failed (result heading), or when the study or gene step failed, the gene is absent, several probes need a choice, or the groups need choosing (study heading). A newer action by the visitor (typing, a new search, choosing a result or an offer) cancels it. This holds for the worked-route button, the kidney example and the link from the walkthrough.
- **Named sources.** When the visitor named a study or series, the guardrail button says "Open the named study GDS…" or "Search for datasets from the named series GSE…". "Browse topic matches" is used only for keyword browsing.
- **Numbers.** A reading under 1e-6 or at least 1e15 prints in scientific notation (1e-24, −1e-24), so a real nonzero value is never shown as 0. Other values keep four significant figures with thousands separators (3,788; 164.7).
- **Made-up demonstration.** Each of the two buttons shows the hypothetical verdict, scrolls it into view and moves focus to it. A second button shows the other record, so the contrast is easy to repeat. Below, the link back to the real file names its verified count of starting positions once the saved data pass their checksum, and says the connection stays open.

## Questions that need other evidence

Survival, cause, diagnosis, treatment and personal health questions are flagged before any request. The guardrail keeps the visitor's question in view, says why a comparison of gene readings between groups cannot settle that part (a causal claim needs a design built to test cause, a survival claim needs patient outcomes followed over time, and other studies may have collected those data), and says nothing has been measured or checked yet. It offers a narrower question in ordinary words and two separate actions. When the question fits a known worked route (the featured question: gene EGLN3 and a kidney topic), the narrower question is "How does EGLN3 activity differ between kidney tumours and nearby normal tissue?" and the first action is "Open the worked comparison: EGLN3 in real study GDS507", which opens GDS507, looks up EGLN3, selects RCC then normal and loads the finished comparison. Otherwise the narrower question is offered as a topic search labelled "Search topics for: …" with "Nothing has been checked" beside it. The label "Ask instead" is retired by Stage A: it read as an answer path and left stale or pending results looking like a result of the narrower question (the 3 December product-review finding, see Stage A gate 1). The second action, "Browse topic matches", is always a topic search only. A later result repeats that it does not answer that part. A discovery question such as "Has asthma treatment been studied?" is not flagged. Clicking the featured question and typing the same words reach the same guardrail. The result keeps what the visitor asked and the narrower question it answered, as two lines.

The worked route stores only where to look (study, gene, group labels) and never a result. If the study's labels do not allow the pair, ordinary suggestions apply and the visitor chooses.

## Links between the two routes

- Explorer to walkthrough: the first view and the result ("What next") link to `lung.html`.
- Walkthrough to explorer: the evidence view and the made-up view link to `index.html?open=kidney`. On a live service this runs the worked kidney comparison. `?ask=featured` asks the featured question. Without a live service the page shows how to start it and does nothing else. Other values are ignored.

## Honesty rules

- A failed, empty, offline or timed-out request is never a biological negative. Each error says so.
- The default difference is mean(a) minus mean(b), descriptive, in the deposited scale. Explicitly requested matched comparisons use only source-annotated complete pairs. If the study cannot support them, the app keeps the original question and offers ordinary group averages as a separate choice. Both Daily and Nerdy show the selected paper's genuine PubMed citation and the short abstract excerpt when available, plus the same computed result. The app does not assume paired or independent samples, log scale, count units, significance or effects on a person.
- No finding is hard-coded. Every number comes from the service reply for the current request.
- A reply for a different accession, gene, probe or group pair is refused.
- Superseded replies are discarded. Changing or clearing an input clears everything that depended on it.
- Research metadata is rendered with `textContent`. Links must be public `https` addresses. NIH `ftp` and `http` links are upgraded to `https`. Other schemes, local hosts, IP addresses, credentials and non-default ports are dropped.
- No personal diagnostic claims and no medical disclaimer wall.
- "Checked here" belongs only to the H838 evidence checker in the walkthrough. The explorer never uses it.

## Local service and the static preview

- The real product runs with `python3 workbench/server.py --port 8767` and is opened at `http://127.0.0.1:8767/`. Python standard library only.
- A visitor on the old static preview (`python3 -m http.server`) or a file opened from disk sees how to start the live app, and a link to the walkthrough, which works without the service.
- A stopped service and the static preview are told apart. Upstream failures show the service's own message.

## Backend contract (same origin)

Errors: non-200 status with `{ "error": string, "code"?: string }`.

Stage A adds two POST routes (gate 5) and one optional query parameter; it changes no existing GET or HEAD behaviour.

- `GET /api/studies?q=&organism=` → `{ studies: [{ accession, title, summary, organism, sampleCount, paperUrl, studyUrl }] }`. `organism` is optional (Stage A) and absent means no narrowing.
- `GET /api/study?accession=` → `{ accession, title, organism, sampleCount, paperUrl, studyUrl, dataUrl, sha256, groups: [{ id, factor, label, n }], ... }`
- `GET /api/probes?accession=&gene=` → `{ probes: [{ id, gene }], ... }`, exact case-insensitive gene match.
- `GET /api/compare?accession=&gene=&probe=&a=&b=` → `{ accession, title, organism, paperUrl, studyUrl, dataUrl, sha256, gene, probe, statistic, units, a: { id, label, n, mean, samples: [{ id, value }] }, b: {...}, difference, ... }`

## Accessibility and layout

- Works down to 375px wide without horizontal scrolling.
- Native radios for the mode switch and probe choice, native selects for groups, real buttons for actions.
- One `role="status"` `aria-live="polite"` line, mounted from load and never hidden. Large technical tables sit outside it.
- Scrollable tables have `tabindex="0"`, `role="region"` and a name. New-tab links carry a visually hidden cue.
- Focus moves to the next step's heading after a question is submitted or a study is chosen.
- The figure has a text description and draws bars from zero, so zero and negative means are honest. The description stays in the page for screen readers in both views (visually hidden in Daily) and is shown in Nerdy. The overview names both groups and their averages in text beside the dots.
- Buttons that change view move focus to the matching heading in the result. The worked-route button and the kidney example move focus to the result heading.


## Stage A acceptance gates (4 December 2026)

Each gate is met only when its tasks in [tasks.md](tasks.md) are done and observed; the observed state is recorded there. Preserved without change: the lung evidence rules and `lung.html`, the direct GDS507 worked comparison, the "Checked here" boundary, the 50 saved rows and their checksum, and the frozen Automics library.

### Gate 1. Front door, Daily steps, and the "Ask instead" correction

- A compact 375x667 front door, with the hero "Check the biology behind the news" for a broad news and health-report audience, connects those reports to first-hand biology and to the visible reasoning behind a conclusion. No journal-club or other single-audience eyebrow. The hero, the featured question, the lung route and the view choice are visible without scrolling.
- Daily has zero grilling: no intake question of any kind. Its first view and result visibly label four steps in this order: "1 Question", "2 Primary Study", "3 Actual Sample Data", "4 What This Proves vs. Leaves Open".
- The worked GDS507 route is unchanged and still opens the study, looks up EGLN3, selects RCC then normal and loads the comparison.
- Product-review bug (3 December 2026): "Ask instead" read as an answer path. It is relabelled as a topic search ("Search topics for: …", with "nothing has been checked" beside it). Until `compareIsCurrent(state)` is true and `state.study.status === 'done'`, the page shows only topic matches or the pending note "This is not a result yet". No earlier comparison, sentence or figure appears under a newer question.
- The review file itself was outside the worktree and unreadable when this gate was first written. Rider has since read the 3 December review and verified the updated common implementation tasks A–E (see tasks.md).

### Gate 2. Grill Me, mode switch and handoff currency

- In Nerdy, three accessible rows are visible before the question is submitted, each a native radio group with a visible label: Organism (Human, Mouse, I don't know), Context (Tissue, Cell line, I don't know), Claim (Expression, Survival, Causation, I don't know). All default to "I don't know". Daily never shows them. The saved lung route and the worked GDS507 route do not wait for them.
- Organism may narrow the study search through the optional `organism` parameter. Context informs study selection and never replaces the study's own sample labels. Claim selects the evidence guardrail: Survival and Causation keep the existing guardrail, and Expression does not lift it for other claims. Answers are recorded in `context.json`.
- Switching Daily/Nerdy on a loaded result makes no request, resets nothing and leaves the status line unchanged.
- Any change to study, gene, probe, groups or a Grill Me answer makes the handoff stale (`handoffIsCurrent` false). A late reply for an older state is discarded and cannot revive a handoff. The status line says the handoff is out of date and not a result.

### Gate 3. Service, handoff surfaces and the external viewer

- `geo_backend.py` stays deterministic. Its only scope change here is the validated optional `organism` parameter. Existing discovery and comparison GET and HEAD routes keep their behaviour. The server starts no Kiro subprocess.
- The Nerdy handoff area has: an explicitly copyable CLI command that uses the Daily and Nerdy Workbench skills, a lazily loaded package viewer, and one quiet link to the standalone `handoff.html`. Both pages share `js/handoff.js`. The area says the page ran no model and the package records one comparison and adds no finding.
- `handoff.html` loads external handoff JSON or a folder through a file input and `webkitdirectory`, client-side only. Input is bounded at 5 MiB. Links pass through `safeHref`. All text is rendered with `textContent`. It makes zero reads of server paths.
- The package view shows: the check badge, links or a map from each output to its script, readable scripts, `access_log` gaps (as gaps, not negatives), a `.zip` download and the copyable command. The export holds a generated `README.md`, the fixed `access_log.jsonl` provenance file, and the data, scripts and outputs folders.

### Gate 4. Automics bridge (Workbench-only)

- `automics_bridge.py` uses the frozen local Automics 0.4.0 wheel. No source or wheel patch.
- Preflight finding (empirical, to be re-confirmed in task C1): `python -m automics.cli` silently does nothing, while `python -m automics` invokes the same CLI `main` correctly. The documented runnable equivalent is `[sys.executable, "-m", "automics", ...]`.
- Process limits: `PATH` prepends the interpreter directory; timeout 15 s; the child runs in a new session and its process group is cleaned up; `BoundedSemaphore(2)`; an ephemeral `TemporaryDirectory`; an in-memory `TTLCache` with `max_entries=8`; a fixed, allowlisted, symlink-free zip. A missing engine returns 503 with code `automics_unavailable`.
- Package scripts are static stdlib Python: `01_summarize_groups.py` writes `02_tables`, `02_plot_samples.py` writes `03_figures`, `03_write_report.py` writes `04_reports`. No executable string is generated and no shell input is built from data. Dynamic values live only in `context.json` and `sample_values.tsv`. The package carries the actual check output and map, handoff schema `1.0`, and the check reports 0 errors and 0 warnings.

### Gate 5. Request security and hostile-data tests

- The only Automics routes are `POST /api/automics/handoff` and `POST /api/automics/export`. Each requires `Content-Type: application/json`, `X-Workbench-Request: 1`, an `Origin` exactly equal to the same origin, `Sec-Fetch-Site: same-origin` when the header is supplied, and `Content-Length` at most 65536. `OPTIONS` returns 405 with no CORS headers. Request and output scopes stay bounded.
- Tests use inert synthetic GEO text containing syntax characters (quotes, backticks, `$()`, `;`, newlines, `<script>`, `../`). They show the static script bytes are identical for any input, data render only as text, and zip entry paths are safe (no absolute path, no `..`, no symlink, only the fixed allowlist).

### Gate 6. Agent skills

- Two skills: `skills/automics-daily/SKILL.md` and `skills/automics-nerdy/SKILL.md`.
- Daily prioritises first-hand sources, uses the browser as fallback for `access_log` gaps, produces the four-step output, and uses the map and check.
- Nerdy records three to four intake questions with broad defaults, leaves R breadcrumbs (DESeq2, limma, edgeR, ggplot2) and Python breadcrumbs (pandas, scipy, matplotlib, scanpy) taken from `automics/env/environment.yml`, uses the browser fallback, produces a clean numbered handoff, and runs `--dry-run`, `run` and `check`.

### Gate 7. Final stage

Offline Node and Python integration suites, a native Chrome check at desktop and 375x667, and the Workbench README. Rider independently observed live Chrome at 1365×865 and 375×667, no GEO requests on mode switching, a checked ZIP, the offline manifest and folder import, and the 503 for a missing wheel. The offline Node and Python test acceptance remains pending Rider's final counts.
