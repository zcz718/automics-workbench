# Purpose: Write a short plain-text evidence report: what was compared, what the numbers are, what stays open.
# Inputs: 00_inputs/context.json, 00_inputs/access_log.jsonl, 02_tables/group_summary.tsv, 02_tables/comparison.json, 03_figures/samples.svg
# Outputs: 04_reports/evidence_report.md
"""Static Workbench script. It contains no study, gene, group or user text.
Dynamic text is read as data, cleaned, shortened, HTML-escaped (& < >) and backslash-escaped for Markdown.
"""
import json
import re
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
_SPECIAL = set("\\`*_{}[]()#+|~!")
_URL = re.compile(r"https://[A-Za-z0-9.-]+(?:/[A-Za-z0-9._~:/?#=&%+-]*)?")
_BAD = re.compile(r"[\x00-\x1f\x7f-\x9f\ud800-\udfff\ufffe\uffff]")
_ESC = {"&": "&amp;", "<": "&lt;", ">": "&gt;"}
LIMIT = {
    "survival": "Survival needs patients followed over time. Comparing gene readings between two groups cannot show it.",
    "causation": "A causal claim needs an experiment built to test cause. Comparing gene readings between two groups "
                 "cannot show it.",
}
OTHER = ("An expression comparison here is descriptive. It does not stand in for a claim about survival, cause, "
         "diagnosis, treatment or health.")


def clean(text, limit=300):
    text = " ".join(_BAD.sub(" ", str(text)).split())
    return text[: limit - 1] + "\u2026" if len(text) > limit else text


def md(text, limit=300):
    return "".join(_ESC.get(ch) or ("\\" + ch if ch in _SPECIAL else ch) for ch in clean(text, limit))


def url(value):
    return value if isinstance(value, str) and _URL.fullmatch(value) else "(link not shown)"


def fmt(value):
    text = "%.4g" % float(value)
    return "0" if text in ("-0", "0") else text


def load(*parts):
    with open(ROOT.joinpath(*parts), encoding="utf-8") as handle:
        return json.load(handle)


def main():
    ctx, res = load("00_inputs", "context.json"), load("02_tables", "comparison.json")
    study, comp, grill = ctx.get("study") or {}, ctx.get("comparison") or {}, ctx.get("grill") or {}
    groups, paired = ctx.get("groups") or {}, ctx.get("paired")
    cite = study.get("citation") or {}
    a, b = groups.get("a") or {}, groups.get("b") or {}
    la, lb = md(a.get("label", "A"), 80), md(b.get("label", "B"), 80)

    def say(key):
        value = str(grill.get(key) or "unknown")
        return "I don't know" if value == "unknown" else md(value.replace("_", " "))

    out = ["# Evidence report: one comparison in public GEO data", "",
           "This package records one comparison from published GEO gene-expression data. It adds no new finding. "
           "No model was run to make it.", "",
           "## 1 Question", "",
           "- Your question: %s" % (md(ctx.get("question", ""), 500) or "none given"),
           "- Organism you gave: %s" % say("organism"),
           "- Context you gave: %s" % say("context"),
           "- Claim you gave: %s" % say("claim"), "",
           "## 2 Primary study", "",
           "- Study: %s (%s)" % (md(study.get("title", ""), 300), md(study.get("accession", ""), 20)),
           "- Organism in the record: %s" % md(study.get("organism", ""), 80),
           "- Study record: %s" % url(study.get("studyUrl")),
           "- Paper: %s" % url(study.get("paperUrl"))]
    if cite.get("title"):
        out.append("- Paper title: %s (%s, %s)" % (md(cite.get("title"), 400), md(cite.get("source") or "", 80),
                                                   md(cite.get("year") or "year not given", 10)))
    out.append("- Quoted by PubMed from the authors' abstract: %s" % md(cite["excerpt"], 400) if cite.get("excerpt")
               else "- Missing evidence: the paper's abstract was not available to this package. The paper link still works.")
    out += ["- Data file: %s" % url(study.get("dataUrl")),
            "- SHA-256 of the data file as downloaded: %s" % md(study.get("sha256", ""), 64), "",
            "## 3 Actual sample data", "",
            "- Gene: %s, probe: %s" % (md(comp.get("gene", ""), 80), md(comp.get("probe", ""), 80)),
            "- Comparison: average in A minus average in B (%s)" % ("matched pairs" if res["design"] == "paired" else "all samples"),
            "- Deposited scale: %s" % md(study.get("units", ""), 300),
            "- A is %s, B is %s" % (la, lb), "",
            "| Group | Label | Used | Available | Left out | Average |",
            "| --- | --- | --- | --- | --- | --- |"]
    for key, label, side, n, mean in (("A", la, a, res["n_a"], res["mean_a"]), ("B", lb, b, res["n_b"], res["mean_b"])):
        out.append("| %s | %s | %d | %s | %s | %s |" % (key, label, n, md(side.get("available", "?"), 12),
                                                       md(side.get("omitted", "?"), 12), fmt(mean)))
    if res["direction"] == "equal":
        verdict = "Difference (A minus B): **0**. The averages are the same in A and B."
    else:
        verdict = "Difference (A minus B): **%s**. The deposited values are %s in A than in B." % (
            fmt(res["difference"]), "higher on average" if res["direction"] == "a_higher" else "lower on average")
    out += ["", verdict]
    if res["design"] == "paired" and paired:
        out += ["", "Matched pairs used: %d. The difference is the mean of the per-pair differences. Measurements outside "
                "a pair were left out: %s in A, %s in B (all unpaired measurements, not only those listed)."
                % (res["n_pairs"], md(paired.get("unpairedACount", "?"), 12), md(paired.get("unpairedBCount", "?"), 12))]
    agrees = res.get("agrees_with_service")
    check = ("The service reported no difference to compare against." if agrees is None else
             "This package recomputed the difference from the sample values, and it equals the one the service "
             "reported (%s)." % fmt(res["difference"]) if agrees else
             "Warning: the recomputed difference (%s) does not equal the one the service reported (%s)."
             % (fmt(res["difference"]), fmt(res["service_difference"])))
    out += ["", check, "", "Figure: ../03_figures/samples.svg (each dot is one deposited sample value; bars start at zero).",
            "", "## 4 What this proves vs. leaves open", "",
            "- It shows: the average deposited value of one probe in two groups of one study, and their difference.",
            "- Missing evidence: whether it generalises, because no test was run.",
            "- Missing evidence: whether other differences between the groups explain it. %s" % md(comp.get("factorNote", ""), 500),
            "- Missing evidence: whether n counts independent biological replicates. %s" % md(comp.get("nMeaning", ""), 300),
            "- %s" % LIMIT.get(grill.get("claim"), OTHER), "",
            "## Data access gaps", ""]
    with open(ROOT / "00_inputs" / "access_log.jsonl", encoding="utf-8") as handle:
        log = [json.loads(line) for line in handle if line.strip()]
    out += ["- %s: %s. %s" % (md(e.get("status", ""), 20), md(e.get("what", ""), 200), md(e.get("reason", ""), 300))
            for e in log if isinstance(e, dict)]
    out += ["", "A gap means this package did not look. It does not mean there is nothing there.", "",
            "## Provenance", "",
            "The Automics package check reports on the structure of this folder. It does not judge the biology. "
            "The values come from the GEO data file named above, copied unchanged.", ""]
    (ROOT / "04_reports").mkdir(exist_ok=True)
    with open(ROOT / "04_reports" / "evidence_report.md", "w", encoding="utf-8") as handle:
        handle.write("\n".join(out))


if __name__ == "__main__":
    try:
        main()
    except (KeyError, ValueError, TypeError) as exc:
        sys.exit("03_write_report: input is not in the expected shape (%s)" % type(exc).__name__)
