# Automics Workbench

Two visitor pages and a standalone handoff viewer, for a visitor with no biology background.

- **Study explorer** (`index.html`, the main entry). It connects health reports and news to the first-hand biology behind them and shows the reasoning in view. Type a question about biology, find published GEO gene-expression studies on it across species, open the study's paper and data, and compare real measured values for one gene between two groups in that study. It needs the local service.
- **Handoff viewer** (`handoff.html`). A standalone page that opens a saved handoff package from your own disk. See "Hand a comparison to a coding agent".
- **Lung cancer walkthrough** (`lung.html`). One real study of lung cancer cells grown in a lab. Jang et al. (2019) studied the H838 cell line and reported that some RNA copies that start in a repeated stretch of DNA also contain part of the nearby gene LIN28B. It works offline from a bundled, checksummed subset. It has no search and no view switch. The page title is "What did a real lung cancer study find?".

Specs: `.kiro/specs/study-explorer/` for the explorer and `.kiro/specs/h838-lin28b-linkage/` for the walkthrough.

## Run the real product

Use one Python 3.11 or newer environment for both the install and the server. The server itself uses the standard library only. Handoff packages also need the local Automics 0.4.0 wheel in that same environment. Browsing and comparing studies work without it.

From the repository root, install the bundled wheel offline in a Python 3.11 or newer environment, check its version, and start the service.

```
python -m pip install --no-index --no-deps 'dist/automics-0.4.0-py3-none-any.whl'
python -m automics --version
python workbench/server.py --port 8767
```

`python -m automics --version` should print 0.4.0. Open <http://127.0.0.1:8767/>. The service binds to 127.0.0.1, answers the page's `/api/*` requests and fetches public GEO records on the visitor's behalf, so searching needs an internet connection. The walkthrough is at <http://127.0.0.1:8767/lung.html>.

**If the wheel is missing.** The service still starts and the explorer is browse-only: search, study and comparison work. The two package routes answer 503 (`automics_unavailable`, "Automics 0.4.0 is not installed for this server, so handoff packages are unavailable."), and the page says so instead of showing a package.

### The old static preview

`python3 -m http.server 8000 --bind 127.0.0.1 --directory workbench` still serves the files, but it has no `/api`. The explorer notices this and tells the visitor how to start the real product, with a link to the walkthrough, which works there. Opening `index.html` straight from disk shows the same steps. Old links such as `index.html#know` forward to `lung.html#know`. `handoff.html` also works from this static preview host, because it reads a saved package in the browser and needs no `/api`.

## The study explorer

The same question, results and selections drive both modes. A switch labelled **View** offers **Daily** (the default) and **Nerdy**. The first view says what each adds: Daily is the overview of a result, Nerdy adds the compact Scope bar, the Question Window, the probe, each sample's ID and deposited value, the data file and the handoff package. Buttons inside the result switch the view too. Switching only changes what is shown. A loaded result stays as it is, no GEO request is sent or repeated, and the status line does not change, even during a request. The choice is remembered in `localStorage` when the browser allows it.

**Daily** asks no intake questions. Its first view and result label four steps in this order: "1 Question", "2 Primary Study", "3 Actual Sample Data", "4 What This Proves vs. Leaves Open".

Once a question is submitted, a step navigation links the four results, "1 Question", "2 Primary Study", "3 Actual Sample Data" and "4 What This Proves vs. Leaves Open". It appears only when a result is loaded, and each link goes to that step.

**Nerdy and Grill Me.** In Nerdy, the Scope bar sits under the Check form on the home view and above the active result. It shows "Guide me" while no scope is set, and the selected values with "Change" and "Reset" once one is. The first explicit switch from Daily to Nerdy on the home view opens the Question Window automatically, once per loaded page. Switching to Nerdy on an active result never opens it, and no view switch refetches GEO. Guide me and Change both open the window at Organism. Skip, Escape and a click on the backdrop keep the selected answers and return focus to the opener. Completing the questions shows "Ready" and returns focus to the question box. Reset restores the broad answers. Changing a Grill Me answer invalidates a handoff package, while the comparison stays visible with no GEO refetch. Each choice is a native radio group and defaults to "I don't know", so the visitor can submit without touching them. The saved lung route and the worked GDS507 route do not wait for these choices. The answers are the visitor's own statements and are stored in the handoff's `context.json`.

- Organism (Human, Mouse, I don't know). Human or mouse narrows the study search through the optional `organism` parameter of `/api/studies`.
- Context (Tissue, Cell line, I don't know). It adds one search keyword ("tissue" or "cell line"). It never says what a study's samples are. The study's own sample labels decide that.
- Claim (Expression, Survival, Causation, I don't know). It selects the evidence guardrail. Survival and Causation keep the guardrail. Expression does not lift it for other claims.

1. **Ask.** The front door has one heading, "Check a biology claim.", and a labelled "Your question" box with a Check button. Below the box, Nerdy shows the compact Scope bar, with the Question Window opened once by the first explicit Daily-to-Nerdy switch on the home view, then three links: "Does EGLN3 cause kidney cancer or predict survival?" (the featured question, which reads public GEO records through the local service), "A saved lung cancer study (works offline)", which opens `lung.html`, and "Has exercise been studied in human muscle?", an ordinary search with no gene. A closed disclosure, "What the worked example gives you", lists the four steps and the scope, and holds a direct link to the EGLN3 kidney comparison in GDS507. A sentence under the links says what Daily and Nerdy add. When the service is not running, its start-up steps appear at the top of the page, and the saved lung route still works. "How does EGLN3 activity differ between kidney tumours and nearby normal tissue?" opens the published study GDS507, looks up EGLN3, selects the RCC and normal groups by their own labels and loads the comparison.
2. **What we are looking for.** The full question, then the search words taken from it (topic words only, never the raw question as a phrase) and an optional study ID. Both can be edited. Nerdy shows the exact query sent. The featured question, clicked or typed, stops here first (see the guardrail below).
3. **Has this been studied?** A short answer and a list of matching studies, each with organism, sample count, a trimmed summary in Daily, and paper and study-record links. The list says these are topic matches and that no measurement has been checked yet. "No results" says it does not mean the topic is unstudied.
4. **The study.** Paper, GEO record and data file links. Nerdy adds dataset ID, data SHA-256, service notes and a table of every group with its factor, ID and size. Then a gene box, the probe (one is chosen and named; several are offered as a choice; none is explained as "not measured here", not "inactive") and two group menus limited to one factor. Groups named in the question, or chosen by the worked route, are preselected and say so. "Swap the groups" reverses the direction.
5. **What the data show.** The question, the exact comparison (gene, first group, second group, study), then one overview slide: a sentence a reader could say aloud (for GDS507: "In this study, kidney tumour samples had higher average EGLN3 readings than nearby normal tissue."), the real sample dots beside both group names and averages (for example "RCC (kidney tumour): 3,788 across 9 measurements"), a one-line meaning of RCC, the deposited scale, and one short "Where these data stop" block. The sentence, the direction and every number come from the service reply. Sources and the paper's own abstract excerpt follow. Nerdy adds "Behind the dots" and the calculation: the numeric gap, "Difference = average in A minus average in B", the other-factors line, probe ID, group IDs, statistic, units, the raw difference, what is not assumed or tested, the data SHA-256, every sample ID and deposited value (rows beyond the 200-dot drawing limit are marked "not drawn"), and the full figure description.

**The guardrail.** Questions about survival, cause, diagnosis, treatment or personal health are flagged before anything is fetched. The page keeps the visitor's question in view and shows, together, one brief reason ("Survival needs patients followed over time; cause needs an experiment built to test it. Comparing gene readings between groups can show neither."), the narrower question and the actions. The longer explanation (what each need requires, that other studies may have collected such data and this page does not compare them, and what each button does) sits in a closed "Why, and what each button does" disclosure below the actions. For the featured question the narrower question is the kidney question above, with the action "Open the worked comparison: EGLN3 in real study GDS507". A separate "Browse topic matches" action searches topic words only, and nothing has been measured or checked until a study, gene and groups are chosen. If the visitor named a study or series, the matching button says "Open the named study GDS…" or "Search for datasets from the named series GSE…", and "Browse topic matches" is reserved for keyword browsing. If the named study differs from the worked one, the worked route is offered as "Open a different study instead". For other flagged questions without a named source the offer is a topic search, labelled "Search topics for: …", with a note beside it that nothing has been checked. It leads to unchecked topic matches, never to a result. Until a comparison exists for the current study, gene, probe and groups and the study request is done, the page shows only topic matches or a "This is not a result yet" note, and never an earlier comparison under a newer question. GDS507 stays a direct worked route for the kidney question. "Has asthma treatment been studied?" is a discovery question and is not flagged.

## Hand a comparison to a coding agent

In Nerdy, once a comparison is shown, the page offers a package of that one comparison. The page ran no model, and the package is a record of the comparison, not a new finding.

- **Explicit, lazy build.** Nothing is built until the visitor presses "Build the checked Automics package". Switching view never builds one. The local service builds it with the frozen Automics 0.4.0 engine, which runs as a child process. The service runs no model and no Kiro.
- **What the visitor sees.** A check badge, a map of the package, the three analysis scripts and the source access gaps. The badge reports the Automics package check on that package only. It does not judge the biology and is never labelled "Checked here". Gaps in the `access_log` are listed as gaps, not as negatives.
- **ZIP.** The download is `automics-handoff.zip`. Its folder `automics-handoff` holds a manifest and a generated `README.md`, with `00_inputs` (`context.json`, `sample_values.tsv` and the fixed provenance file `access_log.jsonl`), `01_scripts`, `02_tables`, `03_figures` and `04_reports`. Every dynamic value is in the two data files, copied from the current service reply. The scripts are static and read those files. The supported command line is `python -m automics`.
- **Two copyable Kiro commands.** "Copy the Nerdy command" (full method, `skills/automics-nerdy/SKILL.md`) and "Copy the Daily command" (plain-words answer, `skills/automics-daily/SKILL.md`). The visitor runs one from the Automics project folder, which holds the `skills` folder. Kiro asks for the extracted folder, so nothing from the page is typed into the command. Kiro runs on the visitor's machine, never on the server.
- **Stale packages.** A package is shown only while the study, gene, probe, groups and Grill Me answers are unchanged. Any change clears it and the status line says it is out of date. A late reply for an older state is discarded.

Check an extracted folder with the same environment's engine:

```
python -m automics check automics-handoff
```

**Standalone viewer.** `handoff.html` opens a saved package without the service. Choose either one `handoff.json` file (from `04_reports`) or the extracted `automics-handoff` folder. The folder choice also shows the text of each script and reads only `00_inputs/context.json`, `04_reports/handoff.json` and the scripts in `01_scripts`. Input is capped at 5 MiB in all. The page reads the files in the browser, uploads nothing, and the service reads no path from it. Script text is rendered as plain text.

## Service routes

- `GET` and `HEAD`: the static pages and the read-only `/api/studies`, `/api/study`, `/api/probes` and `/api/compare`. Only listed parameters are accepted, and at most 8 API requests run at once (a ninth gets 503 `busy`).
- Same-origin `POST`: only `/api/automics/handoff` (build and return the package data) and `/api/automics/export` (return the ZIP). The body must be one JSON object of selectors (accession, gene, probe, groups, design, optional data checksum, question, Grill Me answers), at most 64 KiB (413 above that). The service checks the Host, Origin and a `X-Workbench-Request` header, and recomputes the comparison itself. Without the wheel, both routes answer 503 `automics_unavailable`. Other methods get 405.

Links between the routes follow.

**Links between the routes.** The explorer links to `lung.html` from its first view and under every result. The walkthrough links to `index.html?open=kidney` from its evidence view and its made-up view. On a live service that address runs the worked comparison. `index.html?ask=featured` asks the featured question. Without the service the page shows how to start it.

Every failure (static preview, stopped service, timeout, upstream error, unreadable reply) says plainly that it is not a result. Replies for a different study, gene, probe or groups are refused. Replies to superseded requests are dropped, and changing an input clears everything that depended on it. Research text is written with `textContent`, and links must be public `https` addresses.

The difference is mean(a) minus mean(b) in the study's deposited scale. It is descriptive. The page claims no significance, independence, log scale, count units, cause or effect on a person.

Short notes on what the page shows:

- **Real measurements.** Daily and Nerdy show the same real measured values from the service. Nerdy only adds detail.
- **Paper.** When the study record links a PubMed paper, the page shows that paper's title and an excerpt. It does not claim the app read the paper.
- **Study IDs.** A GDS ID (such as GDS507) opens that dataset directly. A GSE ID or a search finds series through the search service.
- **Group averages and matched groups.** The ordinary comparison is average in A minus average in B across the samples in each group. A paired comparison is offered only when the study explicitly matches samples by individual. It then reports the average of the within-individual differences and lists the pairs. A paired request is never answered with ordinary averages, or the reverse.
- **Unsupported outcome versus descriptive comparison.** Survival, cause, diagnosis, treatment and personal health are unsupported outcomes. The page says so and offers a measurement question. A group comparison is a descriptive measurement only.

Earlier supervisor checks (real Chrome on desktop and phone, live service) covered independent human kidney and yeast inputs, the scope line, Daily/Nerdy switching, and both old bookmark paths (`index.html#know` and the walkthrough links). They predate the current build.

**Observed by Rider** (who read the 3 December review): in live Chrome at 1365×865 and 375×667, the updated common implementation tasks A–E are verified. Mode switching sent no GEO requests. A checked ZIP, the offline manifest and the folder import worked. With the wheel missing, the package routes answered 503. The checklist below remains the way to repeat these checks. This file does not claim that any test run passes. The offline test counts are pending Rider's final run and are not stated here.

**Verification checklist** (real Chrome, desktop and 375×667, with the service running and the wheel installed):

- First view: the heading "Check a biology claim.", the question box, the three example links and the View switch are visible at 375×667 without scrolling, with no horizontal scroll.
- Daily: no intake questions, and the four steps appear in order.
- Nerdy: three Grill Me rows, each defaulting to "I don't know", before a new question runs.
- Switching Daily and Nerdy on a loaded result sends no GEO request and keeps the result and status line.
- Featured question: the guardrail appears first, then the GDS507 worked route gives a result.
- A generic flagged question offers "Search topics for: …" and shows no result.
- Build a package, then change the gene or a group. The package is withdrawn and marked out of date.
- Download the ZIP, extract it and run `python -m automics check automics-handoff`. Open `handoff.html` with the file and with the folder.
- Stop the service or remove the wheel. The page says how to start it, or that packages are unavailable. Neither is shown as a result.
- Old bookmarks `index.html#know` and `index.html?open=kidney` still work.

## The lung cancer walkthrough

The walkthrough is one centred column, with no side rail, no search and no view switch.

1. **Start.** "What did a real lung cancer study find?", a one-sentence answer (one study of lung cancer cells grown in a lab traced an unexpected place where the cells began copying a gene's instructions) and two large links: "What did they find?" and "How do we know?". No acronym, citation, glossary or checksum.
2. **What did they find?** Two short paragraphs in ordinary words: on some copies in these lab cells, copying started inside a repeated stretch and the same copy included part of a nearby gene. Credited once as the paper's report (Jang et al. 2019) that this app has not confirmed itself. The scientific names sit in an optional disclosure. A link leads to "How do we know?".
3. **How do we know?** Links to the study and the data file come first. The question for this view is "What can this public file tell us about the paper's finding?" A short introduction then explains the study, the copied message (RNA), the repeat and the named gene, and the contrast: two readings of one message would tie its beginning to the gene, while the public file shows beginnings only. This lets a visitor arriving straight from the start follow it. Then two cards side by side. "Reported by the scientists" is what the paper says about readings from the same piece of RNA. "What this app could check itself" is what the public file of starting positions shows: the checker's limit sentence, the count of starting places (positions in one sample, not molecules), the strip, and the missing link (a second reading of the gene part from the same RNA copy). Directly after it, before any optional view, a visible "Try made-up examples" action (outside the block that waits for the checksum, so it works when the data cannot load). Three optional views follow: the table of positions, coordinates and checksums (including the checksum result), and the "two pieces joined" explanation. A quiet link at the end leads to the live kidney comparison (`index.html?open=kidney`, which needs the local service). The real result never reaches "Checked here".
4. **What would change the answer?** Reached by a quiet link at the end of the evidence. It opens with a short, labelled made-up demonstration: record A, whose start reading and LIN28B reading come from different RNA copies, and record B, whose two readings come from one copy. Each card says "Hypothetical. Made-up data." and has a button that shows the checker's response in the live result below. A line then returns to the real file, which stays unresolved, and links to the live kidney comparison. The seven made-up examples remain below, each labelled hypothetical and run through the same checker. They never change the real result.

The views are hash links (`#find`, `#know`, `#whatif`, `#start`), so Enter, a tap and the browser's Back button all work. `js/app.js` only shows and hides views and moves focus to the new heading. All decision wording still comes from `js/checker.js`.

The walkthrough has no dependencies and makes no outside requests. The only external links are the two source links, opened when a visitor clicks them. It runs under the local service or any static server, for example:

```
python3 -m http.server 8000 --bind 127.0.0.1 --directory workbench
```

Then open <http://127.0.0.1:8000/lung.html>. Opening it straight from disk will not work, because browsers block local module and data loading. The page then says so instead of showing numbers.

## Test

Needs Node 18 or newer and no packages. Both suites run offline: the tests use synthetic transport and local sockets, with no public network. The new files are `tests/test_automics_bridge.py` and `tests/handoff.test.js`.

```
node --test workbench/tests/*.test.js
python -m unittest discover -s workbench/tests -p "test_*.py" -v
```

Run both from the project root. From inside `workbench`, `node --test` (or `npm test`) runs the same Node suite. The unittest command uses the Python 3.11+ environment with the Automics 0.4.0 wheel installed. A Kiro hook in `.kiro/hooks/` runs the Node tests when a file under `workbench/js/` is saved.

- `tests/explorer.test.js`: the explorer. Question hints, evidence-need flags, link and payload checks, error kinds, comparison wording, the figure with zero and negative means, group pairing, and state transitions against a fake API: the GDS507 example, Daily/Nerdy switching with no refetch (also mid-request), superseded replies, clearing and reversing inputs, several or no probes, failed comparisons and direct study IDs.
- `tests/journey.test.js`: the guided journey. Number format, the overview slide wording (including swaps and other studies), the featured question and its worked route, group pinning by label, the status line wording, and the links between the two pages. `tests/explore-dom.test.js` also drives the real page script against a fake service: the featured question clicked and typed, the worked route, the view buttons, Browse topic matches and `?open=kidney`.
- `tests/static.test.js`, `checker.test.js`, `examples.test.js`, `data.test.js`, `plot.test.js`, `properties.test.js`: the walkthrough and its evidence checker, unchanged except that they now read `lung.html`. `properties.test.js` is a seeded property test over several hundred valid and mutated records.

The backend has its own Python tests in `tests/test_server.py` (the service, its routes and the Automics bridge), run with the unittest command above. `tests/legacy-bridge.test.js` also runs in the Node suite.

## What is here

| Path | Purpose |
|------|---------|
| `index.html` | The study explorer |
| `handoff.html` | Standalone viewer for a saved handoff file or folder |
| `server.py`, `geo_backend.py`, `automics_bridge.py` | Local service, GEO backend and the Automics 0.4.0 bridge |
| `01_scripts/` | The three static analysis scripts placed in a package |
| `lung.html` | The lung cancer walkthrough |
| `styles.css` | Black-and-white styles for the three pages |
| `js/explore.js` | Draws the explorer from state |
| `js/controller.js` | Explorer state and transitions. No DOM |
| `js/handoff.js` | Handoff request, currency check, request sequence and abort, and the package viewer. Shared with `handoff.html` |
| `js/api.js` | Same-origin client: timeouts, cancellation, error kinds, payload and link checks |
| `js/present.js` | Explorer wording, figure geometry, group pairing, status line |
| `js/query.js` | Question to search words, gene hints, study ID and evidence needs |
| `js/config.js` | Walkthrough: interval, source links and the expected checksum, fixed from the spec |
| `js/data.js`, `js/digest.js` | Walkthrough: loads the saved subset and checks its SHA-256 before any number is shown |
| `js/checker.js` | Walkthrough: deterministic evidence checker. No DOM |
| `js/examples.js` | Walkthrough: seven made-up scenarios |
| `js/plot.js` | Walkthrough: the strip of starting places |
| `js/app.js` | Walkthrough: views and focus, real-case limit sentence, data views, examples |
| `data/gsm3124387_alujb_subset.json` | The saved subset |
| `tests/` | Node built-in tests |

## What the checker does

The real page evaluates the selected file, which lists starting places only and keeps no pairs. The checker's result for it is the limit sentence shown in the "What this app could check itself" card: the public file leaves out the pairs, so the Workbench cannot check the connection itself. The phrase "Checked here" never appears on the real page. It appears only in the qualifying hypothetical example, marked hypothetical.

The checker says "Checked here" only when one record holds all of these together. No field is borrowed from another record.

- Cell line H838 and genome build hg19.
- A cap-aware paired-end experiment.
- A start reading on chr6 inside the repeat interval, with a capped beginning and one clear placement.
- A LIN28B-specific transcript reading.
- The same copy ID on the record and on both readings. An ID needs at least one letter or digit, so placeholders such as `*`, `.`, `?` or `-` count as missing.
- The same kind of experiment on both readings.
- Both readings assigned to the transcript strand expected for LIN28B, which is `+` (`EXPECTED_TRANSCRIPT_STRAND` in `js/config.js`). This comes from the transcript. It never comes from the sign of a score or from a universal raw read orientation.

Different copy IDs inside a linked record, or well-formed halves in separate start-only and gene-only records, give "not tied to the same RNA copy". A wrong experiment mix or the wrong transcript strand gives "do not fit the RNA this check expects". This applies to split records too, even when their copy IDs also disagree, so a wrong-strand or wrong-assay split half is never reported as "different copies". A start-only or gene-only record whose own copy IDs disagree, with nothing else wrong, is reported as "a record gives two different RNA copy IDs for one reading". That result names only the half the record holds and is never compared with another record. Only well-formed, internally consistent halves are compared across records, and they never combine into "Checked here".

Unusable records are never dropped silently. When a file mixes usable and unusable records, the suitability line says how many were left out and names the first reasons. The hypothetical result panel shows the record, used, left-out and qualifying-match counts from the checker's own evaluation. The "A file with one unusable record and one match" scenario shows this.

A hypothetical match says how many qualifying records matched, that the check read structured experiment records and not raw alignment files, and that no read-count or alignment-quality cutoff is applied.

The plus-strand requirement comes from the published AluJb-to-LIN28B transcript (Jang et al. 2019, Supplementary Table 5, Sheet1 row 7, cited for orientation only). The repeat element itself is annotated on the minus strand by the hg19 UCSC RepeatMasker track at chr6 [105384699, 105384994). That is a separate fact about the repeat.

An ordinary splice read can say that two pieces sit together. It must name the donor-side exon (the AluJb-associated one) and the target exon. It never produces "Checked here". Unknown or missing values make a record unusable. A usable file with no matching record reports zero matches, which is not evidence that the link is absent.

The data file's series, sample, source file name, cell line, build and interval are all checked against the spec's values before the checksum is trusted.

The checker sets no read-count or alignment-quality cutoff. That policy is left for later review. No raw H838 molecule data is available here, so the examples are made up and labelled "Hypothetical".

## Provenance

- Series GSE113946, sample GSM3124387 (H838 CAGE), file `GSM3124387_CAGE_CTSS_H838.bedGraph.gz`.
- Record: <https://www.ncbi.nlm.nih.gov/geo/query/acc.cgi?acc=GSM3124387>
- Paper: Jang et al. 2019, <https://pmc.ncbi.nlm.nih.gov/articles/PMC6443099/>. The file and the paper come from the same study.
- Repeat: AluJb, hg19 chr6, zero-based half-open interval [105384699, 105384994).
- The saved subset holds the 50 one-base positions with nonzero deposited scores inside that interval, with their signed scores. The 50 is counted from the file, not from the GEO page. Scores are not molecule counts, and the sign has no documented strand meaning.
- Checksum of the rows (compact JSON array of `[position, score]` pairs in ascending order, no whitespace): `535cb2fbab25c1125f5f18c23c6b7e2fb9dbc0440c608ef40af40d55ebbf3206`.
- Source gzip SHA-256: `5cbe3ed8b6e340a9a2d02d737cdc4ecf21e49a902877593da49489b1193790cd`. Recorded here, not recomputed by the app.
- Archived Automics seal: `f070bf152a3ac4c51aa324e7578b4fa38c1bc7ae54cee76a4a029b9b90ef85ca`. Automics 0.3.2.dev1 produced the previous sealed public measurement.
- A separate earlier Kiro prototype existed. This implementation is new and reuses none of its files.

If the data file fails to load or its checksum does not match, the page withholds the count, picture and table and shows a plain error.
