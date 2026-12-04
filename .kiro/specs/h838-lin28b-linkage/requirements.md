# H838 / LIN28B Linkage — Requirements

**Automics Workbench · Linkage Evidence**
**Date:** 2026-12-03
**Status:** The "Checked here" rule was approved by the entrant on 3 December 2026. Milestone 1 is implemented in `workbench/`. Step 1 review fixes are recorded in [tasks.md](tasks.md). Milestone 2 replaces the opening screen with a visitor journey. Milestone 3 revises that journey after first-visit testing. Alignment-quality policy and any read-count cutoff remain open for later review.

Related: [design.md](design.md), [tasks.md](tasks.md).

---

## Question

In H838 lung cancer cells, public CAGE data show RNA starting inside an AluJb repeat on chromosome 6. Do some RNA copies that start in that repeat also include part of the nearby gene LIN28B? The question is about physical linkage on one RNA copy. It is not about proximity, expression or causation.

The visitor's question is simpler: "What did a real lung cancer study find?" The page answers with one study of lung cancer cells grown in a lab, then leads the visitor to the linkage question above. The walkthrough page itself is not a search. Lung cancer is its only example.

**Update, 3 December 2026.** The entrant chose study discovery across biology as the main product. The walkthrough moved from `workbench/index.html` to `workbench/lung.html`, unchanged apart from a masthead link to the explorer. Old links such as `index.html#know` forward to `lung.html#know`. The study explorer is the new main entry and has its own spec in [../study-explorer/requirements.md](../study-explorer/requirements.md). Everything in this spec, including the "Checked here" rule, still applies to the walkthrough and its checker only.

**Update, 3 December 2026 (presentation brief).** The walkthrough gained, without touching its start screen or the checker: the question "What can this public file tell us about the paper's finding?" in the evidence view, a line naming the missing link, a side-by-side made-up demonstration of different-copy and same-copy readings, a return to the real file, and links to the live kidney comparison. The masthead link now reads "Check a claim in a live study". Each demonstration button brings the hypothetical verdict into view and focuses it, offers the other record, and the return line names the verified count of starting positions.

---

## Visitor journey

Revised after first-visit testing of Milestone 2. On a 375x667 phone the earlier opening used most of the screen on a citation, a glossary and a list of what the app cannot do. Its only fully visible choice was already selected, so tapping it appeared to do nothing.

### First screen (start view)

Three things, in order, all visible at 375x667 with no scrolling:

1. **Question.** "What did a real lung cancer study find?"
2. **Short answer.** One sentence: one study of lung cancer cells grown in a lab traced an unexpected place where the cells began copying a gene's instructions. This is where the app's benefit is stated, once.
3. **Two actions.** Large links: "What did they find?" (primary) and "How do we know?".

The first screen has no RNA, DNA, gene symbol, cell-line code, author-year citation, glossary, checksum, number, chart, badge, scope line, subtitle under the actions or list of what the app cannot do. There is no search box, form or free-text input.

### Views

One view shows at a time. The start view is open at load. Each action is a link to a hash (`#find`, `#know`, `#whatif`, `#start`), so a tap, Enter and the browser's Back button all work on the first try. Going to a view moves focus to its heading. Each view has a visible way back. Showing a view never changes the real result.

| Link | View |
|------|------|
| What did they find? | The one finding in ordinary words, as where a cell began copying a gene's instructions. Names such as RNA, AluJb and LIN28B come afterwards, in an optional disclosure. Labelled as the paper's report (Jang et al. 2019) that the app has not confirmed itself. A link leads to "How do we know?". |
| How do we know? | Links to the study and the data file first. Then the question for this view: "What can this public file tell us about the paper's finding?" Then two cards. "Reported by the scientists": what Jang et al. (2019) say about readings from the same piece of RNA, and that this is the same study as the data, not an independent check. "What this app could check itself": the checker's limit sentence, then the verified count of starting places read as positions in one sample, the strip and its caption, and a line naming the missing link (a second reading of the gene part from the same RNA copy). Immediately after that line, still inside the same card and outside the block that waits for the checksum, a visible action "Try made-up examples" with the note that made-up records never change the real result. It therefore works when the saved data cannot load. Then three collapsed views: positions and scores; coordinates, checksums and limits (including the checksum result); the other kind of finding, two pieces joined. A quiet link at the end leads to the live kidney comparison (`index.html?open=kidney`, which needs the local service). |
| Try made-up examples (from the evidence view) | A short side-by-side demonstration of two made-up records: A, whose start reading and LIN28B reading come from different RNA copies, and B, whose two readings come from one copy. Each card says "Hypothetical. Made-up data." Its buttons show the checker's response to the matching made-up example in the always-mounted live result, and bring that verdict into view. Inside the verdict, right under its "Hypothetical example. Made-up data." label and before the title, a link reads "Back to the real evidence (public file)", so the way back is visible on a phone at the moment the verdict appears. Directly under the verdict a block says what flips it (whether the start reading and the LIN28B reading come from the same RNA copy), offers the other record, and links back to the real evidence ("Back to the real evidence: the public file's starting positions"). Below the result, a line returns to the real file, whose starting positions have no gene reading from the same copy, so the real connection stays open, and a second link leads to the live kidney comparison. The seven hypothetical scenarios, the optional record view and Back to the evidence remain. The made-up record B is the only place "Checked here" can appear, and only as a hypothetical result. |

The purpose line shown for the walkthrough on the explorer's first screen is "See what a paper reported and what its data can show". The count, chart and table appear only after the saved data pass their checksum. The start screen is unchanged and links to no other route.

---

## Source facts

| Item | Detail |
|------|--------|
| GEO series / sample | GSE113946 · GSM3124387 · H838 · CAGE |
| Processed file | `GSM3124387_CAGE_CTSS_H838.bedGraph.gz` |
| GEO record | <https://www.ncbi.nlm.nih.gov/geo/query/acc.cgi?acc=GSM3124387>. It links to the file. The 50 is counted from the file's positions and is not shown on that page. |
| AluJb locus | hg19 chr6 `[105,384,699 – 105,384,994)`, zero-based half-open, from the hg19 UCSC RepeatMasker annotation |
| Measured positions | 50 distinct one-base positions with nonzero deposited scores of either sign, one library. Positions, not molecule counts. |
| Score sign | No documented strand meaning |
| File content | Processed start positions. Read pairs and splice junctions are not retained. |
| Jang et al. 2019 | <https://pmc.ncbi.nlm.nih.gov/articles/PMC6443099/>. Results accompanying Fig. 2b report a CAGE peak in the AluJb with mates mapping to LIN28B, in H838 and H1299. |

Jang's reported read-pair result and the local bedGraph measurement have different provenance. A second rendering of this study is not independent replication. This Workbench build does not examine raw reads or junction alignments.

---

## Approved rule (entrant, 3 December 2026)

The Workbench says "Checked here" only when it can trace the start in the repeat and LIN28B to the same RNA copy. One record must hold all of the following itself. No field is borrowed from another record.

- Cell line H838 and genome build hg19.
- A cap-aware paired-end experiment record.
- A start reading on chr6 inside the interval above, with a capped beginning and one clear (unique) placement.
- A LIN28B-specific transcript reading.
- The same copy ID on the record and both readings. A valid copy ID must contain at least one letter or digit and may contain other characters. Placeholder-only values count as missing.
- The same experiment type on both readings.
- Both readings assigned to the plus transcript strand.

An ordinary splice read is described as "two pieces sit together", with the beginning left open. It never produces "Checked here".

### Strand policy

This case requires the `+` transcript strand for both readings. The published AluJb-to-LIN28B transcript runs on the plus strand of hg19 chr6, per Jang et al. 2019, Supplementary Table 5, Sheet1 row 7 (AluJb to LIN28B exon_2, `+`). Table 5 is cited for transcript orientation only. Its numeric interval differs from the hg19 interval used here, and the hg19 interval is not attributed to it.

The hg19 UCSC RepeatMasker annotation places the AluJb element itself at chr6 `[105384699, 105384994)` on the `-` strand. That describes the repeat, not the transcript, and does not change the requirement.

The strand requirement comes from the transcript annotation. It never comes from CTSS score signs, and it does not impose one raw read orientation on every protocol.

### What the check reads

The current checker evaluates pre-structured experiment records. It does not read alignment files. No read-count or alignment-quality cutoff is applied yet. A hypothetical match result says so, and states how many qualifying records matched.

### Still open

Alignment-quality policy and any read-count cutoff. The implementation sets none.

---

## Results and messages

Each result states suitability and finding separately. Unusable records are never ignored silently. When a file mixes usable and unusable records, the suitability line gives the number left out and the first reasons.

| Situation | Result |
|-----------|--------|
| Real selected file (starting places only) | Limit sentence above, shown in the "What this app could check itself" card. "Checked here" never appears. |
| No file open | The Workbench has not checked the connection to LIN28B. |
| No usable records | This file cannot answer the question, with named reasons. |
| Usable, nothing qualifies | No matching pair was found. The question stays open. This does not show the link is absent. |
| Splice read only | Two pieces sit together in RNA. Where that copy began is still open. |
| Different copy IDs inside a linked record, or well-formed, internally consistent start-only and gene-only halves in separate records | The readings are not tied to the same RNA copy. |
| Wrong transcript strand or experiment mix, linked or split, including a split record whose copy IDs also disagree | The readings do not fit the RNA this check expects. A split record's own copy-ID disagreement is added as a plain sentence. |
| A start-only or gene-only record whose record and reading carry different copy IDs, with nothing else wrong | A record gives two different RNA copy IDs for one reading. The finding names only the half that record holds, says it holds no other half, and says it was not compared with any other record. The question stays open. |
| One record meets the approved rule | Checked here. Shows qualifying-record count, that structured records were read, and that no cutoff is applied. Reachable only in hypothetical scenarios. |

---

## Acceptance cases

Cases 2 to 7 use hypothetical inputs. They live in the "What would change the answer?" topic, their result text says "Hypothetical", and they never change the real case.

1. **Real track only.** The selected file is predefined and lacks paired evidence. "How do we know?" shows the limit sentence, the paper's report and the verified starting places side by side, with both links. "Checked here" does not appear.
2. **Unsuitable file.** A record on hg38 with no documented liftover. Result names the build reason.
3. **Suitable file, zero matches.** The only capped start lies just outside the interval. "No matching pair was found. The question stays open."
4. **Splice read only.** A junction from the AluJb-associated exon into a LIN28B exon. "Two pieces sit together." The beginning stays open.
5. **Readings from different RNA copies.** Start and gene readings carry different copy IDs. "Not tied to the same RNA copy."
6. **Same-copy match.** One record meets the rule. "Hypothetical result. Checked here." with one qualifying record.
7. **Mixed file.** One record lacks a cell line and one meets the rule. The result shows "Checked here", and the suitability line says one of two records was left out and why. Counts come from evaluation.

A wrong-strand or wrong-assay record, linked or split, gives "do not fit the RNA this check expects", also when a split record's copy IDs disagree. A split record that only disagrees with itself on copy IDs never describes the missing half as present and is never compared with another record. Only well-formed, internally consistent halves are compared across records, and halves are never joined into "Checked here". Tests cover these cases. They have no separate scenario.

### Proposed first-time-visitor check (not yet run by a human)

After reading only the first screen, a visitor with no biology background is asked to say in their own words what the app is for, that the study used lung cancer cells grown in a lab, and what they would tap next. Then, after "What did they find?", they are asked where the cells began copying. After "How do we know?", they are asked the difference between what the paper reports and what the public file lets the app check. The check passes if they never say the app confirmed the link itself, and never say every start reaches LIN28B.

---

## Scope

In scope: the static local view, its saved data subset, its tests, and the `.kiro/` steering, hook and spec files. Out of scope: file upload, raw H838 molecule data, edits to the Automics library, publication, and the 24 reference judgments, which the entrant supplies independently.
