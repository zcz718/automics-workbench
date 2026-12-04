---
name: automics-daily
description: Answer a biology claim in plain words from first-hand papers, GEO records and deposited measurements, using the local Automics 0.4.0 wheel. No intake questions.
---

# Automics Daily

Use this for a visitor who wants to check a biology claim against what a study measured. Ask no intake questions. Work from the question as given.

## Tool

Use the local Automics 0.4.0 wheel. Launch it with `automics` or `python -m automics`. Automics runs no model. A handoff records evidence and provenance. Its check verifies structure, not the biology.

## Sources, in order

1. The first-hand paper and its GEO record (GSE or GDS).
2. The values deposited in that record.
3. Blogs, news and health reports only to find the claim. Never cite them as evidence.

## Steps

1. If a handoff is already extracted, read its `00_inputs/context.json` before using the user's words. Keep any study, gene, probe, groups and answers it names.
2. `automics init "$PROJECT"`
3. Fetch with quoted placeholder arguments. Replace each placeholder with one value: a DOI, PMID or search words for `--paper`, and a GSE, GDS or search words for `--geo`. Quote every value, because search words contain spaces.

   ```
   automics fetch "$PROJECT" --paper "$PAPER" --geo "$GEO"
   ```

   Do not write `DOI|PMID|QUERY` in a command. A bare `|` is a shell pipe, not a choice.
4. Get the actual numbers (see "Getting the numbers" below). Do this before `map` and `check`.
5. `automics map "$PROJECT"`
6. `automics check "$PROJECT"`
7. Read `00_inputs/access_log.jsonl`. For each gap (blocked, empty, failed or missing item), try the browser, then record the source and the outcome. Keep every gap listed. A gap is never a biological negative.

## Getting the numbers

Pick the first route that applies.

1. **An extracted handoff has them.** Reuse the verified `00_inputs/context.json` (study, gene, probe, groups, statistic) and its tables, such as `sample_values.tsv`. Report them as they are. Do not recompute from memory or change a group.
2. **Retrieved measurements support a comparison.** Compute it with the numbered recipe: write numbered scripts under `01_scripts` that read the measurements in `00_inputs` and write tables to `02_tables`, then run `automics run "$PROJECT" --dry-run` and `automics run "$PROJECT"`. The scripts follow the layout in the Nerdy skill.
3. **Neither applies.** Say plainly that comparable data are unavailable for this study, gene, probe or groups. State this is not a biological negative. Offer a narrower question or another study. Give no number.

## Output: four labelled steps

Use calm everyday words. Use these labels exactly.

**1 Question.** The user's question in their words. If it asks about survival, cause, diagnosis, treatment or personal health, say plainly that gene expression cannot answer it. Offer a narrower measurable question.

**2 Primary Study.** The paper and the GEO record, with links. Say which study, gene, probe and groups the result belongs to. Do not claim you read the paper unless you opened it.

**3 Actual Sample Data.** The real sample values and both group averages. Say what the comparison measures: average in A minus average in B, on the study's deposited scale. Link the data file.

**4 What This Proves vs. Leaves Open.** One sentence a reader could say aloud. Then one short "Where these data stop" note.

## Keep apart

- **Authors report:** what the paper says. Not confirmed here.
- **Computed here:** what Automics calculated from deposited values.

A second view of one study is not independent replication.

## Rules

- Every number comes from the current fetch. Never hardcode or recall a finding.
- The comparison is descriptive. Claim no significance, log scale, count units, cause or effect on a person.
- Pairing comes only from the handoff or the study record. For an unpaired comparison, say it is average in A minus average in B and claim no pairing. For a paired handoff, do not call the comparisons unpaired. Give the explicit per-pair statistic that the handoff records (for example, the mean of the per-pair differences, A minus B), name the pairs it used, and take it from `context.json`.
- An absent gene means absent from this study's measurements, not inactive.
- State unresolved access gaps and check warnings at the end.
