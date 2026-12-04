---
name: automics-nerdy
description: Run a scripted, checkable two-group expression comparison with the local Automics 0.4.0 wheel after the three Grill Me rows.
---

# Automics Nerdy

Use this when the visitor wants the full method: intake answers, numbered scripts, tables, figures and a checked project.

## Tool

Use the local Automics 0.4.0 wheel. Launch it with `automics` or `python -m automics`. Automics runs no model. A handoff records evidence and provenance. Its check verifies structure, not the biology.

If a handoff is already extracted, read its `00_inputs/context.json` before using the user's words.

## Grill Me: ask these three rows

Ask the three rows below. You may add at most one more intake question if it clearly helps pick the study. Every row has a last option, "I don't know / keep broad", which narrows nothing and is the default.

| Row | Options | Stored value |
|---|---|---|
| Organism | Human, Mouse, I don't know / keep broad | `human`, `mouse`, `unknown` |
| Context | Tissue, Cell line, I don't know / keep broad | `tissue`, `cell_line`, `unknown` |
| Claim | Expression, Survival, Causation, I don't know / keep broad | `expression`, `survival`, `causation`, `unknown` |

Record the answers in `00_inputs/context.json` under the `grill` object, as `grill.organism`, `grill.context` and `grill.claim`, the same place the Workbench bridge writes them. Use only these values. Do not skip the rows for a new question.

## Apply the answers

- Organism may narrow the study search. Context informs which study to pick. It never replaces the study's own sample labels.
- Claim selects the guardrail. `survival` and `causation` keep it on. `expression` does not lift it for other claims. `unknown` narrows nothing.
- Guardrail: a descriptive two-group expression result gives no causation, survival, pairing or significance. Say why, and offer the narrower measurable question.

## Steps

1. `automics init "$PROJECT"`
2. Fetch with quoted placeholder arguments. Replace each with one value: a DOI, PMID or search words for `--paper`, and a GSE, GDS or search words for `--geo`. Quote every value. Do not write `DOI|PMID|QUERY` in a command, because a bare `|` is a shell pipe.

   ```
   automics fetch "$PROJECT" --paper "$PAPER" --geo "$GEO"
   ```
3. Read `00_inputs/access_log.jsonl`. For each gap, use the browser, then record the source and outcome. Keep gaps explicit. A gap is never a biological negative.
4. Read the design and assay from the study record. Follow them. Do not infer conditions, pairing or replication from a title.
5. Write the scripts below under `01_scripts`.
6. `automics run "$PROJECT" --dry-run`
7. `automics run "$PROJECT"`
8. `automics map "$PROJECT"`
9. `automics check "$PROJECT"`. Require 0 errors and 0 warnings. If not, fix them or record them as unresolved.

## Layout

```
PROJECT/
  00_inputs/    context.json, access_log.jsonl, downloaded data
  01_scripts/   01_load.py, 02_compare.py, 03_plot.py, ...
  02_tables/    outputs
  03_figures/   outputs
  04_reports/   outputs
```

Number scripts `01` to `0N` in run order. Each starts with a header:

```
# Purpose: one line
# Inputs: files under 00_inputs, or outputs of earlier numbered steps
# Outputs: files under 02_tables, 03_figures or 04_reports
```

Read from `00_inputs`. A later script may also read outputs of earlier numbered scripts (for example a table in `02_tables`), but only if its `Inputs:` header declares that file and the earlier script's `Outputs:` header lists it. Write only to the three output folders. Put no GEO text, gene or group name in script source. Read them from `context.json` and the data files.

## Tool breadcrumbs

From the wheel's `automics/env/environment.yml`:

- R/Bioconductor: DESeq2 and edgeR for count data, limma for log-scale arrays, ggplot2 for figures.
- Python: pandas, scipy, matplotlib, scanpy.

Pick the tool that fits the deposited data type. A deposited scale may be counts, log values or intensities. Do not assume which. To locate the environment file, use `importlib.resources.files("automics") / "env" / "environment.yml"`.

## Rules

- A comparison is mean(a) minus mean(b) on the deposited scale. It is descriptive.
- Claim no significance, pairing, causation, survival or personal effect from it unless the design and assay support it and you ran a method that fits them.
- Every number comes from the current fetch. Never hardcode a finding.
- Keep the authors' report apart from what you computed.
- Link the paper, the record and the data file.
- Finish by listing unresolved issues: access gaps, check messages and anything not run.
