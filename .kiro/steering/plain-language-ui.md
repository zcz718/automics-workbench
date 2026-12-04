---
inclusion: always
---

# Plain-language UI and accessibility rules

`workbench/` has two visitor pages. `index.html` is the study explorer, the main entry. The entrant chose it on 3 December 2026: a visitor types a question, finds published GEO studies across biology, and compares measured values. It uses a search box and calls the same-origin local service on purpose. `lung.html` is the bundled lung cancer walkthrough, offline and with no search.

## Study explorer (`index.html`)

- The first view is a compact front door named Automics, with the heading "Check a biology claim" in the sans face. It holds one native Check form: a labelled question box and a Check button. Under the form sit three ruled examples, each a plain-language question the visitor can run. Two of them are the featured question "Does EGLN3 cause kidney cancer or predict survival?" (live, public GEO records through the local service, reaching the worked GDS507 comparison) and the saved lung study (works offline). A short line under the examples links to the four steps ("1 Question" to "4 What This Proves vs. Leaves Open") without repeating them in long copy. The "View" switch with "Daily" and "Nerdy" sits on the same screen. At 375x667 the heading, the Check form, the three examples and the view switch stay visible without scrolling. No giant form, badges, faux chat, bare spinner, cards, shadows or ornaments. The preview names the kind of outcome. It never states a number or a direction.
- Daily asks the visitor no intake questions ("zero grilling"). Its result and first view visibly label four steps in this order: "1 Question", "2 Primary Study", "3 Actual Sample Data", "4 What This Proves vs. Leaves Open".
- In Nerdy, the Scope bar (`#grill-bar`) sits under the Check form on the home view and above the active result. It reads "Scope: Broad" with a "Guide me" button, or the selected values with "Change" and "Reset" once a scope is set. Daily never shows the bar or the window. The first explicit switch from Daily to Nerdy on the home view opens the Question Window automatically, once per loaded page. Active result switching never auto-opens the window and never refetches. "Guide me" and "Change" open the window at Organism. The window is a native `<dialog id="grill">` presenting three questions in order: Organism (Human, Mouse, I don't know), Context (Tissue, Cell line, I don't know) and Claim (Expression, Survival, Causation, I don't know). Each answer is a native radio with a visible label, and its number key (1 to 4) is hidden from assistive tech. Every question defaults to the broad answer ("I don't know"). Back and the breadcrumbs return to an earlier question. Skip, Escape and a click on the backdrop keep the selected answers and return focus to the opener. Completion shows "Ready" and returns focus to the question box. Reset restores the broad answers. Changing a Grill Me answer invalidates a handoff, while the comparison stays visible with no GEO refetch. Keyboard: Tab and arrow keys move among the radios, and 1 to 4 pick a choice. Under reduced motion the window and progress fill change without animation. The saved lung route and the worked GDS507 route do not wait for any of this.
- Label the view switch "View" and its options exactly "Daily" and "Nerdy". Daily is the default. A sentence on the first view and in the result says what each adds: Daily is the overview, Nerdy adds the compact scope bar and its Question Window, the probe, each sample's ID and deposited value, the data file and the handoff package. Both modes show the same state. Switching on a loaded result never refetches GEO, resets or changes the status line.
- The handoff area offers a copyable command for a coding agent, a lazily loaded Nerdy package viewer, and one quiet link to the standalone `handoff.html`. It states that the page ran no model and that the package is a record of this comparison, not a new finding. A handoff is shown only while it matches the current study, gene, probe, groups and Grill Me answers. After any relevant change it is withdrawn, including when a late reply arrives. The status line says it is out of date and not a result.
- The featured question, clicked or typed, reaches the same guardrail before anything is fetched. The guardrail keeps the question in view, says why this comparison cannot establish cause or predict survival, offers the narrower question, and gives two separate actions: a labelled direct route to the real worked comparison (GDS507, unchanged), and "Browse topic matches". Topic matches say that a suitable study, gene and groups still have to be checked.
- When no worked route fits, the narrower-question action must not be called "Ask instead". "Ask instead" read as an answer path and left stale or pending results looking like a result of the narrower question. Label it as a topic search, for example "Search topics for: …", and say beside it that nothing has been checked. Until a comparison exists for the current study, gene, probe and groups (`compareIsCurrent`) and the study request is done (`study.status === 'done'`), show only topic matches or a pending note ("This is not a result yet"). Never show an earlier comparison, sentence or figure under a newer question.
- The result sits in one white answer column, centred and 740px wide. When a submitted question is active, the Check form docks into a sticky header, so the question stays editable above the answer. The answer is an overview: one sentence a reader could say aloud, the real sample dots and both group averages in a plot with mono values, and one "Where these data stop" callout. Headlines use the sans face. Counts are stated as counted: how many samples or studies were found, how many were used and how many were left out, with the reason. Limits are plain text with a label, not ornaments. Group names the reader may not know (RCC) are explained where they first appear, and the study's own labels are kept.
- Show the visitor's full question separately from the editable search words. Never search the raw question as a mandatory phrase. Allow a direct study ID.
- Always say which study, gene, probe and groups a result belongs to, and show the comparison wording "average in A minus average in B".
- Say once, in ordinary words, that the source is published GEO gene-expression datasets where comparable measured values are available.
- Daily shows sources too. Never claim the app read a paper.
- Failed, empty or offline requests say plainly that they are not a result.
- Questions about survival, cause, diagnosis, treatment or personal health get a plain explanation and, where possible, an answerable measurement question. Gene expression is never presented as the answer to them.
- If the service is missing, tell the visitor how to start it (`python3 workbench/server.py --port 8767`) and link the walkthrough.

### Explorer visual system (Stage W, black and white)

- Colours: `#fff` background and result column, `#0a0a0a` text and controls, `#666` secondary text, `#e5e5e5` rules only (never text). Add no other colour.
- Controls are square, with 1.5px dark borders and no radius. Text is at least 14px everywhere. Headlines use the sans face; plots and values use mono.
- No ornaments, cards, shadows, gradients, badges, uppercase labels or middle-dot separators. Visible focus stays on every control.
- The existing engine (Automics 0.4.0, zero runtime dependencies), guardrails, phrasing contracts, accessibility rules and the Grill Me default answers ("I don't know") are unchanged.
- Gates: 1280x820 desktop Chrome and 375x667 phone. The offline `lung.html` and `handoff.html` keep working and follow these tokens where they share markup.
- The prior porcelain rules in `visual-design.md` are historical and superseded by this file.

## Lung cancer walkthrough (`lung.html`)

The rules below apply to the walkthrough page.

## Copy

- The first screen is a short human question, one short direct answer and two working actions. Nothing else.
- It says in ordinary words that this is a real study of lung cancer cells grown in a lab, and what the app lets a person do. Say the benefit once.
- Keep RNA, DNA, gene symbols, cell-line codes, author-year citations, glossaries, checksums, numbers and charts off the first screen.
- Do not list what the app cannot do. State the positive scope. Do not add a badge, scope line or subtitle that repeats the answer or the actions. Do not add a search box or any control that suggests the walkthrough searches. Searching belongs to the explorer.
- The actions are the first two links: "What did they find?" and "How do we know?". Each works on the first tap or Enter and shows its view at once, including on phones. Each view has a visible way back.
- A link that moves to another view must move focus to that view's heading, because its own view hides.
- The finding explains the one interesting result in ordinary words first, as where a cell began copying a gene's instructions. Scientific names come only after that, as optional depth in a disclosure.
- The finding names its source, "Jang et al. (2019)", and says only that the paper reports it and the app has not confirmed it itself.
- Put the checker's limit sentence in the view that answers "How do we know?", beside the paper's report and labelled separately from it. Put the links to the study and the data file at the top of that view.
- Put coordinates, genome build, checksums, the checksum result, strand provenance and record fields behind disclosures in the evidence view.
- The made-up scenarios are secondary to the real evidence but not buried. The evidence view invites them with a visible "Try made-up examples" action right after the missing-link line and before any disclosure, not from the first screen. The made-up demonstration of different-copy and same-copy readings sits there. Each record says it is hypothetical, and the view returns to the real file, which stays open.
- Both pages link to each other by a concrete action. The evidence view and the made-up view link to the live kidney comparison (`index.html?open=kidney`, which needs the local service). The first screen of the walkthrough stays unchanged.
- Keep jargon such as exon, assay, transcript and junction out of simulation labels and results. It may appear in the optional record view.
- Avoid a medical disclaimer wall.
- Use short standalone sentences. Avoid filler and repeated sections.

## Charts

- Captions must not be readable as proof of gene linkage. Do not use words like "match" that a visitor could read as "matches LIN28B". Say "drawn the same height".
- Draw no gene, arrow or direction that the data do not show.
- Say what the picture leaves out.

## Layout

- Both pages must work down to 375px wide without horizontal scrolling.
- At 375x667 the walkthrough's first screen must show the question, the answer and both actions without scrolling.
- Disclosure chevrons stay in their own column. Long summary titles wrap beside the chevron, never beneath it.
- Do not shrink text to fit. Cut repeated content instead.

## Accessibility

- Every disclosure and scrollable region must be reachable by keyboard. Scrollable regions need `tabindex="0"`, a role and an accessible name.
- Keep `aria-live` regions mounted from page load, and never put `hidden` on the live element itself. A region inside a topic panel is visible whenever its panel is, and the visitor must open that panel to cause an update. Change only its text, so the first update is announced.
- Keep large technical dumps outside live regions.
- Links that open a new tab need a screen-reader cue such as a visually hidden "(opens in a new tab)".
- Provide a text description for every chart.
