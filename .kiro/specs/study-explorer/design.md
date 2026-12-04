# Study explorer — Design

Related: [requirements.md](requirements.md), [tasks.md](tasks.md).

## Pages

| Page | Role |
|------|------|
| `workbench/index.html` | The study explorer. Main entry when the local service starts. |
| `workbench/lung.html` | The lung cancer walkthrough, moved from `index.html`. Offline, bundled data only. |

Old walkthrough fragments on the front page (`#start`, `#find`, `#know`, `#whatif`) are forwarded to `lung.html` with the same fragment.

## Modules

| File | Role |
|------|------|
| `js/query.js` | Pure. Turns a question into topic words, gene hints, a study ID, flagged evidence needs and an answerable offer. Also holds the featured question and the worked routes (study, gene, group labels, never a result), and `workedRouteFor`. |
| `js/api.js` | Same-origin client. Times out, cancels, classifies failures (`no-service`, `offline`, `timeout`, `server`, `invalid`, `aborted`), validates every payload and every link. |
| `js/present.js` | Pure wording and numbers: comparison sentences, the overview slide (`describeSlide`), plain names for the groups of a known study, figure geometry and description, group pairing, suggestion and pinning by label, error text, the status line. `formatValue` gives four significant figures with thousands separators. |
| `js/controller.js` | All state and transitions, including `runFeatured`, `openWorkedRoute` and the `route` field that pins groups. No DOM. The API is injected, so tests use a fake. |
| `js/explore.js` | Draws state. Redraws a section only when the objects it depends on change. Reads `?open=kidney` and `?ask=featured` once the service check says it is live. |

## State

`mode`, `question`, `terms`, `accession`, `gene`, `interpretation`, then four request slots in dependency order: `search` → `study` → `probes` → `compare`, plus `probe`, `a`, `b`, and `route`.

- `route` names a worked route (for example `kidney`) while the visitor is on it. It only decides how the first two groups are chosen: by the study's own labels, in the route's order. Typing a new question, choosing a study from a list or searching again clears it.
- Every request slot has a sequence number and an `AbortController`. A reply is used only if its number is still current.
- Changing an input clears its own slot and every later slot, and cancels their requests.
- `compareIsCurrent` checks that the shown comparison was made for the current study, gene, probe and groups.
- `mode` is never read by the controller's request code. The page shows Daily or Nerdy parts through `body[data-mode]` and CSS, so a mode change redraws nothing.
- The status line is computed from the request slots only.

## Figure

Two bars, each from zero to its group's mean, plus one dot per sample (up to 200 per group, with a count of any not drawn). The vertical range always includes zero. The SVG has no text, so nothing shrinks on a phone. Labels, averages and the scale sit in HTML below it, and a text description is linked with `aria-labelledby`. The overview slide places the sentence, the figure and the "Where these data stop" callout in one grid (two columns on desktop, stacked on a phone). The group legend under the figure is a two-column list, so each group's name and average sit under its own bar.

## Overview and detailed view

The result is drawn once. Daily-only and Nerdy-only parts are both in the page, and `body[data-mode]` shows one or the other. The overview slide is shown in both views. The Nerdy part starts with "Behind the dots" and lists each plotted sample (group, its place within the group, sample ID, deposited value). The full figure description is visually hidden in Daily and shown in Nerdy.

## Static preview

The service note is visible by default after 1.5 seconds through CSS, so it appears even when the module script cannot load (for example from `file://`). When the script runs it hides the note, probes `/api/studies`, and shows it again only for `no-service` (an HTML or 404 reply) or `offline` (no connection).


## Stage A design (4 December 2026, implemented)

Gates are in [requirements.md](requirements.md#stage-a-acceptance-gates-4-december-2026).

### New and changed modules

There is no `js/context.js`. The controller holds the Grill Me answers.

| File | Role |
|------|------|
| `js/controller.js` (changed) | Holds `grill` (the current Grill Me answers) and `grillAtRun` (the answers a run used), and uses `query.js` and the app API. Study, gene, probe, group and Grill Me changes clear the handoff. Mode is still never read by request code. |
| `js/query.js` (changed) | Maps organism to the `/api/studies` parameter and claim to the guardrail. |
| `js/handoff.js` (new, shared) | Owns `handoffRequest`, `handoffIsCurrent`, the handoff sequence number and abort, and the lazily loaded package viewer, plus `safeHref`, the 5 MiB bound and the zip download. Used by `index.html` and `handoff.html`. Renders only with `textContent`. |
| `handoff.html` (new) | Standalone viewer. File input and `webkitdirectory`. Client-side only. No server path reads. |
| `js/explore.js` (changed) | Draws the four Daily step labels, the Nerdy Grill Me rows, the handoff area, and the relabelled topic-search action. |
| `server.py` (changed) | Two POST routes, one optional `organism` parameter. No existing GET or HEAD change. No subprocess for Kiro. |
| `automics_bridge.py` (new) | Wraps the frozen 0.4.0 engine through the supported `python -m automics` CLI. Server-side only. |
| `geo_backend.py` (changed) | Still deterministic. Its only scope change is the validated optional `organism`. |
| `skills/automics-{daily,nerdy}/SKILL.md` (new) | Agent instructions. |

### "Ask instead" correction

A single selector in `explore.js`, driven by `compareIsCurrent(state)` and `state.study.status`, decides what sits under the question. When no worked route fits, the narrower-question action reads "Search topics for: …" and is followed by "Nothing has been checked." When the comparison is not current, or the study request is not `done`, only topic matches or "This is not a result yet" appear. The existing worked-route button (GDS507) is untouched.

### Handoff currency

`handoffIsCurrent(state)` (in `js/handoff.js`) is true only if the handoff's recorded accession, gene, probe, groups and Grill Me answers equal the current state and its sequence number is current. A reply carrying an older sequence number is dropped, so a late reply cannot restore a withdrawn handoff. Mode changes are not part of this key.

### Bridge

```
subprocess.Popen([sys.executable, "-m", "automics", ...],
                 env=PATH=<dirname(sys.executable)>:..., cwd=<TemporaryDirectory>,
                 start_new_session=True)
```

Not `-m automics.cli` (silent no-op in the preflight). Timeout 15 s, then kill the process group. `BoundedSemaphore(2)` guards concurrency; a full semaphore returns a busy error, never a queue. `TTLCache(max_entries=8)` is in memory only. The zip is built from a fixed allowlist of names, rejects symlinks and writes fixed entry names, so no data value forms a path. A missing engine returns 503 `{ "error": ..., "code": "automics_unavailable" }`.

### Package layout

`context.json` and `sample_values.tsv` hold every dynamic value, copied from the current service reply. Three static stdlib scripts read them: `01_summarize_groups.py` → `02_tables`, `02_plot_samples.py` → `03_figures`, `03_write_report.py` → `04_reports`. The export also holds a generated `README.md` and the fixed `access_log.jsonl` provenance file next to the data, scripts and outputs. The package carries the real `automics check` output, the output-to-script map, `access_log` (gaps listed as gaps) and the handoff manifest at schema `1.0`. The bridge's check must report 0 errors and 0 warnings.

### POST guard

One function runs before any body read: method and path match, `Content-Type` is `application/json`, `X-Workbench-Request: 1` present, `Origin` equals the request's own origin exactly, `Sec-Fetch-Site` is `same-origin` when present, `Content-Length` is present and at most 65536. `OPTIONS` returns 405 with no CORS headers. The body is validated against a closed schema, and each field is length-bounded.


## Visual redesign: "2D Porcelain Wet-Lab Direct Split-Pane" (Stage V, implemented and verified, 4 December 2026)

Full rules: `.kiro/steering/visual-design.md` (always included). This section is the plan, followed by the implemented result.
Requirements and gates stay in [requirements.md](requirements.md).

### Token and type plan

Tokens are the seven in the steering file: `--ceramic` `#eaf0f2`, `--stage` `#ffffff`,
`--hairline` `#d3dde3`, `--ink` `#16212b`, `--data` `#1c4e80`, `--limit` `#8c1d35`,
`--status` `#1b6548`. Verdicts use Charter, then Georgia, then `serif`. UI uses Avenir Next,
then system sans. IDs and values use tabular mono. No new colour, font download, framework,
shadow, gradient or uppercase label.

### Layout plan

- Desktop (1440 by 900): a viewport-pinned porcelain bar holds the brand, the claim input and the
  View switch (Daily | Nerdy). Below it, a left bench of about 344 px holds the worked-case rows,
  the question guardrail, the Nerdy intake and the controls. The right stage is one continuous
  white surface.
- Stage order: verdict (serif, first when data are ready), figure, sample ledger (hairline table),
  open plot, limits and source (crimson rule, label), then the Nerdy-only data and handoff.
- Phone (375 by 667): one column. Front door, featured question, lung route, View switch and
  guardrail stay above the fold. Grill Me rows appear before the new-query submit.
- Lung page and standalone handoff page use the same tokens. Lung keeps real and hypothetical
  evidence visibly separate. Handoff shows local file choices and verified data only.

### Wireframe

The ASCII wireframe for the desktop split-pane is in the steering file, under "Layout: desktop".

### Files touched in implementation

| File | Change |
|------|--------|
| `workbench/index.html`, `lung.html`, `handoff.html` | Layout markup only where the wireframe needs it. Selectors, ids, text nodes and attributes the tests read stay. |
| The workbench stylesheet | Tokens, type and layout. |
| `js/*.js` | No change to request, state or gate logic. Any class or attribute change is listed in the task that makes it. |
| `tests/*` | No test removed. New tests only for visual rule checks (no forbidden token, no uppercase, no box shadow, no middle dot, no arrow label). |

### Preserved contract

Daily's four labels, "Search topics for: …", "Nothing has been checked.", `compareIsCurrent`,
`state.study.status === 'done'`, the scientific wording, the Grill Me answers and their defaults,
the zero-network mode switch, Automics 0.4.0 and zero runtime dependencies. No warm neutral,
no 23× statistic, no prototype "Plain" or "Raw data" labels, no auto-filled sample values.

### Verification

Baseline `node --test` and Python unittest counts are recorded before any visual edit. Final
counts equal baseline plus new tests. Native Chrome screenshots at 1440 by 900 and 375 by 667 for
Daily, Nerdy, Guardrail, Lung and Handoff (ten images). Rider runs the final verification. The
implementing agent does not mark it verified.

### Implemented result (Rider receipt, 4 December 2026)

- Stage order on the stage, as built: serif verdict, ruled two-group average legend, open dot plot, limits and source, then Nerdy sample values and handoff. The prototype labels and the derived fold ratio were never used. The planned ledger and figure order above is superseded by this sequence.
- The existing control and report behavior was preserved.
- Production changes: three HTML wrappers (`workbench/index.html`, `lung.html`, `handoff.html`), the shared `styles.css`, and two middle-dot metadata joins in `js/explore.js`, now commas. Three existing visual and markup tests were updated. No test was removed.
- Counts: 253 Node passes and 146 Python passes, 0 skips, at the baseline (V1) and after implementation (V3).
- Browser evidence: Rider verified native Chrome 158.0.8127.108 at 1440 by 900 and 375 by 667, all five views, ten screenshots. Records are in `../kiroween-run-records/20261204-porcelain.QJ1Dzw/` (`Porcelain-chrome.json`, tests and PNG files).
- Layout: the 344 px desktop rail and pinned claim fit. The phone front door and both guardrail actions fit when shown. No horizontal page scroll. Keyboard focus is native, and Grill Me is reachable before submit.
- Contract: accents are visible. Decimals and the Lung count are intact. The real GEO GDS507 plot drew 17 points, with zero GEO requests on mode switch. Lung displayed 50 saved starts with no external request or search.
- Handoff: the actual Automics 0.4.0 export passed `automics check` with 0 errors and 0 warnings. Its file and folder opened in an offline browser with no request.
- Style checks: text token contrast on white and ceramic was at least 4.86:1, and the darkest data dots over the bars met 3:1. No nested framed cards, uppercase transforms, visible drop shadows, old palette, middle-dot chains or arrow-ended buttons were found. The file picker disables shadows explicitly. The preserved numbered step labels use one separator.

## Stage W: black-and-white explorer redesign (implemented and verified, 4 December 2026)

Status: implemented and verified on 4 December 2026 by Rider's final verification (Chrome 158.0.8127.108 at 1280x820 and 375x667; final 254 JavaScript and 146 Python tests at Automics 0.4.0, zero skips; records in `../kiroween-run-records/20261204-minimal-bw.8dli9T`). This is not a whole-site compliance claim. Governing rules: `.kiro/steering/plain-language-ui.md`.

- Scope: `workbench/index.html` first view, Check form, Nerdy-only controls and result column. `lung.html` and `handoff.html` keep their behaviour and take the same tokens where they share markup.
- First view: "Automics" name, heading "Check a biology claim", one native Check form, three ruled examples (includes the EGLN3 question and the saved lung route), a link line to the four steps, and the "View" switch (Daily, Nerdy).
- Nerdy: three native "Grill Me" radio groups as compact controls under the form. Defaults stay "I don't know".
- Submitted state: the Check form docks into a sticky header. Answer column is white, centred, 740px.
- Tokens: `#fff`, `#0a0a0a`, `#666`, `#e5e5e5` (rules only). Square 1.5px dark controls. Text 14px minimum. Sans headlines, mono plots and values.
- Unchanged: Automics 0.4.0 engine, zero runtime dependencies, guardrail reasons, phrasing contracts, accessibility rules, same-state gates (`compareIsCurrent`, `study.status === 'done'`), handoff currency rules.
- Baseline before Stage W (Automics 0.4.0): Node `node --test` 253 passed; Python unittest 146 passed.
- Prototype reference was a local black-and-white design study.
