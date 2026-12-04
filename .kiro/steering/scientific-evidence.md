---
inclusion: always
---

# Scientific evidence rules

Apply these rules to every change to the H838 / LIN28B view (`workbench/lung.html`), its checker, its copy and its tests. The study explorer (`workbench/index.html`) follows the section "Study explorer comparisons" at the end. "Checked here" belongs only to the H838 checker.

## Suitability and findings

- Report whether a file is suitable separately from what was found in it. A suitable file can yield zero matches.
- Zero matches leaves the question open. It never shows the link is absent.
- Never drop unusable records silently. Say how many were left out and why.

## What start-site and coverage tracks cannot show

- Never claim transcript linkage or causation from start-site (CTSS) tracks or coverage alone. Starts show where RNA begins, not where it continues.
- Gene proximity, expression in the same sample, and a generic pair somewhere in the repeat and somewhere in the gene do not connect a start to the gene.
- An ordinary splice read shows that two RNA pieces sit together. It leaves the start open and never produces "Checked here".

## Strand

- Never infer strand from the sign of a score. The sign has no documented strand meaning in this file.
- This case requires the plus transcript strand on both readings. That comes from the published transcript annotation (Jang et al. 2019, Supplementary Table 5, cited for orientation only). The repeat element's minus-strand RepeatMasker annotation is a separate fact and does not change the requirement.
- Do not impose one raw read orientation on every protocol.

## Records

- Never borrow a field from another record. A positive result needs one record that carries every required field itself.
- Require explicit cell line, genome build, chromosome, experiment type and provenance on the record that carries the connection.
- Reject unknown and placeholder values. A copy ID must contain at least one letter or digit.

## Reported versus checked

- Keep the published paper's report visibly separate from what the Workbench checked itself. A second rendering of one study is not independent replication.
- Disclose when a check reads pre-structured experiment records and not raw alignment files.
- Disclose when no read-count or alignment-quality cutoff is applied. Do not invent cutoffs.
- Label every simulated scenario as hypothetical, including its result text. Simulations never change the real case.

## Boundaries

- Do not generate the entrant's 24 reference judgments.
- Do not change the saved 50 rows or their SHA-256 checksum.
- Do not modify the frozen Automics library.

## Study explorer comparisons

- A comparison is mean(a) minus mean(b) in the study's deposited scale. It is descriptive. Do not claim significance, paired or independent samples, log scale, count units, causation or any effect on a person.
- Never hardcode a finding. Every number comes from the service reply for the current study, gene, probe and groups. Refuse a reply that names a different one.
- A probe is one measurement of a gene. Show a choice when there are several. An absent gene means absent from this study's measurements, not inactive.
- Offer only groups that share a factor. The server validates overlaps.
- A missing paper, missing measurement, empty search or upstream failure is never a biological negative.
- Do not present gene expression as the answer to questions about survival, cause, diagnosis, treatment or personal health.
- The study record supplies the paper link. Do not claim the app read the paper.
- The Grill Me answers (organism, context, claim) are the visitor's own statements, stored in `context.json`. Organism may narrow the study search through the optional `organism` parameter of `/api/studies`. Context informs which study to pick and never replaces the study's own sample labels. Claim selects the evidence guardrail: Survival and Causation keep the existing guardrail, Expression does not lift it for other claims. "I don't know" is the broad default and narrows nothing.
- A handoff package is a record of one comparison. It adds no finding. Every dynamic value (accession, gene, probe, groups, sample IDs, deposited values, statistic) lives in `context.json` and `sample_values.tsv`, copied from the current service reply. The three Python scripts are static bytes that read those files, and no GEO text, gene or group name is ever placed in script source, a shell string or a generated command. A handoff is current only while study, gene, probe, groups and Grill Me answers are unchanged (`handoffIsCurrent`), and a late reply for an older state is discarded.
- The package check badge reports the Automics package check (`automics check`) on that package only. It is never labelled "Checked here", and it does not judge the biology. List `access_log` gaps as gaps, not as negatives. Say that the Workbench runs the frozen local Automics 0.4.0 engine and no model.
- Handoff files a visitor loads in `handoff.html` are untrusted data. Read them client-side only, bound them at 5 MiB, render with `textContent`, pass every link through `safeHref`, and make zero server path reads.
