# Purpose: Recompute the descriptive group averages and their difference from the deposited sample values.
# Inputs: 00_inputs/context.json, 00_inputs/sample_values.tsv
# Outputs: 02_tables/group_summary.tsv, 02_tables/comparison.json
"""Static Workbench script. It contains no study, gene, group or user text.

Every dynamic value is read as data from 00_inputs/context.json and
00_inputs/sample_values.tsv. The statistic is descriptive only:

  unpaired: mean of group a minus mean of group b
  paired:   mean of the per-pair differences (a minus b)

Zeros and negative values are ordinary values. The result is compared with the
difference that the service reported, and the comparison is written down.
"""
import csv
import json
import math
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
MAX_ROWS = 20000
COLUMNS = ["group", "sample_id", "value", "pair_id"]


def fail(message):
    sys.stderr.write("01_summarize_groups: %s\n" % message)
    sys.exit(1)


def read_rows(path):
    rows = []
    with open(path, encoding="utf-8", newline="") as handle:
        reader = csv.reader(handle, delimiter="\t")
        header = next(reader, None)
        if header != COLUMNS:
            fail("sample_values.tsv has an unexpected header")
        for number, rec in enumerate(reader, start=1):
            if number > MAX_ROWS:
                fail("too many rows")
            if len(rec) != len(COLUMNS):
                fail("row %d has the wrong number of columns" % number)
            group, sample_id, text, pair_id = rec
            if group not in ("a", "b"):
                fail("row %d has an unknown group" % number)
            try:
                value = float(text)
            except ValueError:
                fail("row %d has a value that is not a number" % number)
            if not math.isfinite(value):
                fail("row %d has a value that is not finite" % number)
            rows.append((group, sample_id, value, pair_id))
    return rows


def mean(values):
    return math.fsum(values) / len(values)


def write_tsv(path, header, records):
    with open(path, "w", encoding="utf-8", newline="") as handle:
        writer = csv.writer(handle, delimiter="\t", lineterminator="\n")
        writer.writerow(header)
        writer.writerows(records)


def main():
    with open(ROOT / "00_inputs" / "context.json", encoding="utf-8") as handle:
        context = json.load(handle)
    rows = read_rows(ROOT / "00_inputs" / "sample_values.tsv")
    values = {"a": [r[2] for r in rows if r[0] == "a"], "b": [r[2] for r in rows if r[0] == "b"]}
    if not values["a"] or not values["b"]:
        fail("each group needs at least one value")
    mean_a, mean_b = mean(values["a"]), mean(values["b"])
    design = (context.get("comparison") or {}).get("design")
    n_pairs = None
    if design == "paired":
        pairs = {}
        for group, _sample, value, pair_id in rows:
            if not pair_id:
                fail("a paired comparison needs a pair_id on every row")
            pairs.setdefault(pair_id, {"a": [], "b": []})[group].append(value)
        diffs = []
        for pair_id in sorted(pairs):
            sides = pairs[pair_id]
            if len(sides["a"]) != 1 or len(sides["b"]) != 1:
                fail("every pair needs exactly one value in each group")
            diffs.append(sides["a"][0] - sides["b"][0])
        n_pairs = len(diffs)
        difference = math.fsum(diffs) / n_pairs
        statistic = "mean of per-pair differences (a minus b)"
    elif design == "unpaired":
        difference = mean_a - mean_b
        statistic = "mean of a minus mean of b"
    else:
        fail("the design must be paired or unpaired")
    if not math.isfinite(difference):
        fail("the difference is not finite")
    reported = (context.get("comparison") or {}).get("difference")
    reported = float(reported) if isinstance(reported, (int, float)) and not isinstance(reported, bool) else None
    agrees = None if reported is None else math.isclose(difference, reported, rel_tol=1e-9, abs_tol=1e-12)
    if difference > 0:
        direction = "a_higher"
    elif difference < 0:
        direction = "a_lower"
    else:
        direction = "equal"

    (ROOT / "02_tables").mkdir(exist_ok=True)
    write_tsv(
        ROOT / "02_tables" / "group_summary.tsv",
        ["group", "n", "mean", "min", "max"],
        [[g, len(values[g]), repr(mean(values[g])), repr(min(values[g])), repr(max(values[g]))] for g in ("a", "b")],
    )
    result = {
        "design": design,
        "statistic": statistic,
        "mean_a": mean_a,
        "mean_b": mean_b,
        "difference": difference,
        "direction": direction,
        "n_a": len(values["a"]),
        "n_b": len(values["b"]),
        "n_pairs": n_pairs,
        "service_difference": reported,
        "agrees_with_service": agrees,
    }
    with open(ROOT / "02_tables" / "comparison.json", "w", encoding="utf-8") as handle:
        json.dump(result, handle, indent=2, sort_keys=True, allow_nan=False)
        handle.write("\n")


if __name__ == "__main__":
    main()
