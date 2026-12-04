// Builds the "starting places" strip as SVG markup. Pure and DOM-free.
// Every start is drawn as an identical line, so the picture shows where, not how many.
// No gene, arrow or direction is drawn because the file shows none.

import { INTERVAL } from './config.js';

export const PLOT = Object.freeze({ width: 700, height: 96, top: 14, baseline: 78 });

export function intervalLength() {
  return INTERVAL.end - INTERVAL.start;
}

// Horizontal centre of the one-base interval that starts at `position`.
export function tickX(position) {
  return ((position - INTERVAL.start + 0.5) / intervalLength()) * PLOT.width;
}

export function plotGeometry(rows) {
  return rows.map((row) => ({
    position: row.position,
    x: Number(tickX(row.position).toFixed(2)),
    y1: PLOT.top + 8,
    y2: PLOT.baseline,
  }));
}

export function plotDescription(count) {
  return `A strip showing the repeated stretch of DNA, ${intervalLength()} DNA letters wide. ${count} equal lines mark the different starting places found inside it in this sample. The picture does not show where any copy goes next.`;
}

export function renderPlotSvg(rows) {
  const ticks = plotGeometry(rows)
    .map((t) => `<line x1="${t.x}" x2="${t.x}" y1="${t.y1}" y2="${t.y2}"/>`)
    .join('');
  const { width, height, top, baseline } = PLOT;
  return (
    `<svg class="plot" viewBox="0 0 ${width} ${height}" preserveAspectRatio="none" role="img" aria-labelledby="plot-title plot-desc">` +
    `<title id="plot-title">Starting places inside the repeat</title>` +
    `<desc id="plot-desc">${plotDescription(rows.length)}</desc>` +
    `<rect class="plot-band" x="0" y="${top}" width="${width}" height="${baseline - top}"/>` +
    `<g class="plot-ticks">${ticks}</g>` +
    `<line class="plot-base" x1="0" x2="${width}" y1="${baseline}" y2="${baseline}"/>` +
    `</svg>`
  );
}
