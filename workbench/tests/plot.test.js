import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

import { INTERVAL } from '../js/config.js';
import { PLOT, intervalLength, plotDescription, plotGeometry, renderPlotSvg, tickX } from '../js/plot.js';
import { verifySubset } from '../js/data.js';

const doc = JSON.parse(readFileSync(new URL('../data/gsm3124387_alujb_subset.json', import.meta.url), 'utf8'));
const subset = await verifySubset(doc);

test('the strip is 295 letters wide', () => {
  assert.equal(intervalLength(), 295);
});

test('one equal line per starting place, in order, inside the strip', () => {
  const ticks = plotGeometry(subset.rows);
  assert.equal(ticks.length, 50);
  ticks.forEach((t, i) => {
    assert.ok(t.x > 0 && t.x < PLOT.width);
    if (i > 0) assert.ok(t.x > ticks[i - 1].x);
  });
  assert.equal(new Set(ticks.map((t) => `${t.y1}:${t.y2}`)).size, 1, 'all lines have the same height');
});

test('edges of the interval map to the ends of the strip', () => {
  assert.ok(tickX(INTERVAL.start) < 2);
  assert.ok(tickX(INTERVAL.end - 1) > PLOT.width - 2);
});

test('markup has 50 tick lines, a label, a description and no route to the gene', () => {
  const svg = renderPlotSvg(subset.rows);
  const tickLines = svg.match(/<g class="plot-ticks">(.*?)<\/g>/s)[1].match(/<line /g);
  assert.equal(tickLines.length, 50);
  assert.match(svg, /role="img"/);
  assert.match(svg, /<title id="plot-title">/);
  assert.match(svg, new RegExp(plotDescription(50).slice(0, 40)));
  assert.ok(!/LIN28B|marker|arrow|<path|<text/i.test(svg));
});

test('the description says the picture does not show where copies go', () => {
  assert.match(plotDescription(50), /does not show where any copy goes next/);
});
