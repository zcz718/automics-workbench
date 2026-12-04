# Purpose: Draw the deposited sample values as dots with each group's average as a bar from zero.
# Inputs: 00_inputs/context.json, 00_inputs/sample_values.tsv, 02_tables/comparison.json
# Outputs: 03_figures/samples.svg
"""Static Workbench script. It contains no study, gene, group or user text.
Labels are read as data, cleaned, shortened and XML-escaped. The SVG has no script, link or image.
Bars start at zero. At most MAX_DOTS dots are drawn per group, and the description says how many are not.
"""
import csv
import json
import math
import re
import sys
from pathlib import Path
from xml.sax.saxutils import escape

ROOT = Path(__file__).resolve().parent.parent
MAX_DOTS = 200
W, H = 640, 420
LEFT, RIGHT, TOP, BOTTOM = 80, 30, 50, 100
BAR_WIDTH = 140
COLORS = {"a": "#1f5f99", "b": "#b35c00"}
_BAD = re.compile(r"[\x00-\x1f\x7f-\x9f\ud800-\udfff\ufffe\uffff]")


def fail(message):
    sys.stderr.write("02_plot_samples: %s\n" % message)
    sys.exit(1)


def clean(text, limit):
    text = " ".join(_BAD.sub(" ", str(text)).split())
    if len(text) > limit:
        text = text[: limit - 1] + "\u2026"
    return escape(text, {'"': "&quot;", "'": "&apos;"})


def fmt(value):
    text = "%.4g" % value
    return "0" if text in ("-0", "0") else text


def load(*parts):
    with open(ROOT.joinpath(*parts), encoding="utf-8") as handle:
        return json.load(handle)


def read_values(path):
    out = {"a": [], "b": []}
    with open(path, encoding="utf-8", newline="") as handle:
        rows = list(csv.reader(handle, delimiter="\t"))
    if not rows or rows[0] != ["group", "sample_id", "value", "pair_id"]:
        fail("sample_values.tsv has an unexpected header")
    for rec in rows[1:]:
        if len(rec) != 4 or rec[0] not in out:
            fail("sample_values.tsv has a bad row")
        try:
            value = float(rec[2])
        except ValueError:
            value = math.nan
        if not math.isfinite(value):
            fail("sample_values.tsv has a value that is not a finite number")
        out[rec[0]].append(value)
    if not out["a"] or not out["b"]:
        fail("each group needs at least one value")
    return out


def main():
    context, result = load("00_inputs", "context.json"), load("02_tables", "comparison.json")
    values = read_values(ROOT / "00_inputs" / "sample_values.tsv")
    groups = context.get("groups") or {}
    labels = {g: clean((groups.get(g) or {}).get("label", g.upper()), 40) for g in ("a", "b")}
    comparison = context.get("comparison") or {}
    means = {"a": float(result["mean_a"]), "b": float(result["mean_b"])}
    everything = values["a"] + values["b"] + list(means.values()) + [0.0]
    low, high = min(everything), max(everything)
    if high == low:
        high = low + 1.0
    pad = (high - low) * 0.05
    top_value = high + (pad if high > 0 else 0.0)
    bottom_value = low - (pad if low < 0 else 0.0)
    plot_height, plot_width = H - TOP - BOTTOM, W - LEFT - RIGHT

    def y_of(value):
        return TOP + (top_value - value) / (top_value - bottom_value) * plot_height

    parts = ['<path d="M%d %.1f V%.1f M%d %.1f H%d" stroke="#333333" fill="none"/>'
             % (LEFT, y_of(top_value), y_of(bottom_value), LEFT, y_of(0.0), W - RIGHT)]
    ticks = [0.0]
    for tick in (low, high):
        if all(abs(tick - other) > (high - low) * 0.04 for other in ticks):
            ticks.append(tick)
    for tick in ticks:
        parts.append('<text x="%d" y="%.1f" font-family="sans-serif" font-size="12" text-anchor="end">%s</text>'
                     % (LEFT - 6, y_of(tick) + 4, fmt(tick)))
    undrawn = 0
    for index, group in enumerate(("a", "b")):
        centre = LEFT + plot_width * (0.25 if index == 0 else 0.75)
        y_zero, y_mean = y_of(0.0), y_of(means[group])
        parts.append('<rect x="%.1f" y="%.1f" width="%d" height="%.1f" fill="%s" fill-opacity="0.25" stroke="%s"/>'
                     % (centre - BAR_WIDTH / 2, min(y_zero, y_mean), BAR_WIDTH, abs(y_zero - y_mean),
                        COLORS[group], COLORS[group]))
        for number, value in enumerate(values[group][:MAX_DOTS]):
            jitter = (((number * 37) % 101) / 100.0 - 0.5) * (BAR_WIDTH - 40)
            parts.append('<circle cx="%.1f" cy="%.1f" r="3.5" fill="%s"/>' % (centre + jitter, y_of(value), COLORS[group]))
        undrawn += max(0, len(values[group]) - MAX_DOTS)
        parts.append('<text x="%.1f" y="%d" font-family="sans-serif" font-size="14" text-anchor="middle">%s</text>'
                     % (centre, H - BOTTOM + 28, labels[group]))
        parts.append('<text x="%.1f" y="%d" font-family="sans-serif" font-size="12" text-anchor="middle">'
                     'average %s, n = %d</text>' % (centre, H - BOTTOM + 48, fmt(means[group]), len(values[group])))
    gene, probe = clean(comparison.get("gene", ""), 40), clean(comparison.get("probe", ""), 40)
    drawn = "%d dots are not drawn." % undrawn if undrawn else "Every value is drawn."
    description = ("Bars from zero show each group's average deposited value. Each dot is one deposited sample value. "
                   "Group A, %s: average %s across %d values. Group B, %s: average %s across %d values. "
                   "Difference, A minus B: %s. %s Descriptive only: no test, no adjustment."
                   % (labels["a"], fmt(means["a"]), len(values["a"]), labels["b"], fmt(means["b"]),
                      len(values["b"]), fmt(float(result["difference"])), drawn))
    svg = ['<?xml version="1.0" encoding="UTF-8"?>',
           '<svg xmlns="http://www.w3.org/2000/svg" width="%d" height="%d" viewBox="0 0 %d %d" role="img" '
           'aria-labelledby="fig-title fig-desc">' % (W, H, W, H),
           '<title id="fig-title">Deposited values of %s (probe %s) in two groups</title>' % (gene, probe),
           '<desc id="fig-desc">%s</desc>' % description,
           '<rect width="%d" height="%d" fill="#ffffff"/>' % (W, H)] + parts + ["</svg>", ""]
    (ROOT / "03_figures").mkdir(exist_ok=True)
    with open(ROOT / "03_figures" / "samples.svg", "w", encoding="utf-8") as handle:
        handle.write("\n".join(svg))


if __name__ == "__main__":
    main()
