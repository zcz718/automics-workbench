// Wording and numbers for the page. Pure functions: no DOM, no network.
// Daily and Nerdy are two views of the same objects, so nothing here fetches anything.

export const SOURCE_SCOPE =
  'This looks only at published GEO gene-expression datasets, and only where comparable measured values are available.';

export const NOT_A_FINDING =
  'A failed or empty request is not a result. It does not show that the topic, the gene or a difference is absent.';

// ---------- numbers ----------

// Four significant figures, with thousands separators so a large reading such as 3788 is
// easy to say aloud (3,788). Nothing is rescaled.
export function formatValue(n) {
  if (typeof n !== 'number' || !Number.isFinite(n)) return '\u2014';
  if (n === 0) return '0';
  const rounded = Number(n.toPrecision(4));
  const abs = Math.abs(rounded);
  // Very small or very large readings use scientific notation, so a real nonzero value is
  // never printed as 0 and a huge one never fills the line with digits.
  const s = abs < 1e-6 || abs >= 1e15
    ? abs.toExponential()
    : abs.toLocaleString('en-US', { maximumFractionDigits: 20 });
  return rounded < 0 ? `\u2212${s}` : s;
}

export function truncate(value, max) {
  const s = String(value ?? '').replace(/\s+/g, ' ').trim();
  if (s.length <= max) return s;
  const cut = s.slice(0, max);
  const at = cut.lastIndexOf(' ');
  return `${(at > max * 0.6 ? cut.slice(0, at) : cut).replace(/[\s,;:.]+$/, '')}\u2026`;
}

// ---------- groups ----------

// Two groups can be compared only when they share a factor, differ, and share no samples.
// The service reports overlaps from either side, so both directions are checked.
function overlap(a, b) {
  return (a.overlaps || []).includes(b.id) || (b.overlaps || []).includes(a.id);
}

// Groups that may be paired with `otherId`.
export function allowedGroups(groups, otherId) {
  const other = groups.find((g) => g.id === otherId);
  if (!other) return groups;
  return groups.filter((g) => g.factor === other.factor && g.id !== other.id && !overlap(g, other));
}

export function groupsArePair(groups, aId, bId) {
  const a = groups.find((g) => g.id === aId);
  const b = groups.find((g) => g.id === bId);
  return Boolean(a && b && a.id !== b.id && a.factor === b.factor && !overlap(a, b));
}

// Whether the study lists any two groups that could be compared at all.
export function hasComparablePair(groups) {
  return groups.some((g) => allowedGroups(groups, g.id).length > 0);
}

// The deposit's person-level factors. A paired analysis can only be offered where one exists.
export function hasPairingFactor(groups) {
  return groups.some((g) => ['individual', 'patient', 'subject', 'donor'].includes(g.factor.trim().toLowerCase()));
}

// The worked route needs two named groups, whatever the study's own labels are. A label is
// matched case-insensitively against each wanted name, and the pair must pass the same rules
// as any other pair: one factor, different groups, no shared samples. Returns null otherwise,
// and the caller falls back to ordinary suggestions.
export function pinGroups(groups, wanted) {
  const norm = (s) => String(s).trim().toLowerCase();
  for (const a of groups) {
    if (!wanted.a.includes(norm(a.label))) continue;
    const b = groups.find((g) => wanted.b.includes(norm(g.label)) && groupsArePair(groups, a.id, g.id));
    if (b) return { a: a.id, b: b.id };
  }
  return null;
}

const words = (s) => String(s).toLowerCase().match(/[a-z]{3,}/g) || [];
const stem = (w) => w.slice(0, 4);

// Suggests a pair only when the question's own words single out exactly two groups of one
// factor. The first one named in the question becomes the first group. Visitors can change it.
export function suggestGroups(groups, question) {
  const position = new Map();
  words(question).forEach((w, i) => {
    if (!position.has(stem(w))) position.set(stem(w), i);
  });
  if (position.size === 0) return null;
  const byFactor = new Map();
  for (const g of groups) byFactor.set(g.factor, [...(byFactor.get(g.factor) || []), g]);
  let best = null;
  for (const list of byFactor.values()) {
    if (list.length < 2) continue;
    const stems = list.map((g) => new Set(words(g.label).map(stem)));
    const seen = new Map();
    for (const set of stems) for (const s of set) seen.set(s, (seen.get(s) || 0) + 1);
    const scored = [];
    list.forEach((g, i) => {
      let score = 0;
      let first = Infinity;
      for (const s of stems[i]) {
        if (seen.get(s) === list.length || !position.has(s)) continue;
        score += 1;
        first = Math.min(first, position.get(s));
      }
      if (score > 0) scored.push({ g, score, first });
    });
    if (scored.length !== 2) continue;
    scored.sort((x, y) => x.first - y.first);
    // Two groups that share samples are not a pair, even when the question names both.
    if (overlap(scored[0].g, scored[1].g)) continue;
    const total = scored[0].score + scored[1].score;
    if (!best || total > best.total) best = { a: scored[0].g.id, b: scored[1].g.id, total };
  }
  return best ? { a: best.a, b: best.b } : null;
}

// ---------- the comparison ----------

export function describeComparison(data) {
  const { a, b, gene } = data;
  const d = data.difference;
  const pairs = data.design === 'paired' && data.paired ? data.paired.nPairs : 0;
  const direction = d > 0 ? 'a-higher' : d < 0 ? 'b-higher' : 'equal';
  const higher = direction === 'a-higher' ? a : b;
  const lower = direction === 'a-higher' ? b : a;
  const others = Array.isArray(data.otherFactors) ? data.otherFactors : [];
  const own = data.units
    ? `Values are in the study's own units: ${data.units}.`
    : 'Values are on the study\'s own scale.';
  const type = data.valueType ? ` GEO describes them as \u201C${data.valueType}\u201D.` : '';
  const out = {
    direction,
    paired: pairs > 0,
    title: pairs > 0 ? 'Paired change' : 'Observed group averages',
    design: pairs > 0
      ? `Paired result. It uses only the ${pairs} matched pair${pairs === 1 ? '' : 's'} the study records.`
      : 'Ordinary comparison of group averages. It does not use matched pairs.',
    headline: direction === 'equal'
      ? `The average ${gene} reading is exactly the same in ${a.label} and ${b.label}.`
      : `${gene} readings are higher on average in ${higher.label} than in ${lower.label}.`,
    gap: direction === 'equal'
      ? 'There is no gap between the two averages.'
      : `The gap between the two averages is ${formatValue(Math.abs(d))}.`,
    formula: `Difference = average in \u201C${a.label}\u201D minus average in \u201C${b.label}\u201D = ${formatValue(d)}.`,
    scale: `${own}${type} This page has not rescaled them.`,
    nMeaning: 'n counts measurements in the deposit. It is not a number of people.',
    // Daily gives the idea. Nerdy adds the names.
    factorsDaily: others.length
      ? 'The study recorded other factors as well. They are not adjusted for here, so they may differ between the two groups.'
      : '',
    factorsNerdy: others.length
      ? `These averages group by \u201C${data.selectedFactor || 'the chosen factor'}\u201D only. Not adjusted for: ${others.join(', ')}. They may differ between the groups.`
      : 'The study labels no other factor.',
    caution: 'This describes the samples in this study. It does not test whether the difference is reliable, is not adjusted for anything else, and says nothing about any person or cause.',
    independence: 'It does not assume the samples are independent or paired, or that the values are log-scaled or counts.',
  };
  if (pairs > 0) {
    out.headline = direction === 'equal'
      ? `Across ${pairs} matched pair${pairs === 1 ? '' : 's'}, the average ${gene} difference between ${a.label} and ${b.label} is exactly zero.`
      : `Across ${pairs} matched pair${pairs === 1 ? '' : 's'}, ${gene} readings are higher on average in ${higher.label} than in the matched ${lower.label} sample.`;
    out.gap = direction === 'equal'
      ? 'The average of the within-pair differences is zero.'
      : `The average within-pair difference is ${formatValue(Math.abs(d))}.`;
    out.formula = `Paired difference = average of the ${pairs} differences (\u201C${a.label}\u201D minus \u201C${b.label}\u201D, pair by pair) = ${formatValue(d)}.`;
    out.independence = 'It uses the pairs exactly as the deposit labels them. It does not test them, and does not assume log scale or counts.';
  }
  return out;
}

export const MAX_DOTS = 200;

// How many of each group's samples are drawn as dots. The complete values table always lists
// every sample, so a group with more than MAX_DOTS samples has some rows that are not drawn.
export function dotSummary(data) {
  const groups = [data.a, data.b].map((g) => ({
    label: g.label,
    total: g.samples.length,
    drawn: Math.min(g.samples.length, MAX_DOTS),
    notDrawn: Math.max(0, g.samples.length - MAX_DOTS),
  }));
  const notDrawn = groups.reduce((x, g) => x + g.notDrawn, 0);
  const note = notDrawn === 0 ? '' : `Dots show the first ${MAX_DOTS} samples of each group. ${groups
    .filter((g) => g.notDrawn > 0)
    .map((g) => `${g.label} has ${g.total}, so ${g.notDrawn} are not drawn`).join('; ')}. The averages use every sample, and the complete values table in the detailed view lists them all.`;
  return { groups, notDrawn, note };
}

// Geometry for a bar-and-dots figure. Bars run from zero to each group's mean, so zero and
// negative values are drawn honestly. No text is drawn in the SVG, so nothing shrinks.
export function figureGeometry(data, { width = 420, height = 240 } = {}) {
  const groups = [data.a, data.b];
  const values = [0];
  for (const g of groups) values.push(g.mean, ...g.samples.map((s) => s.value));
  let min = Math.min(...values);
  let max = Math.max(...values);
  if (min === max) {
    min -= 1;
    max += 1;
  }
  const margin = (max - min) * 0.06;
  min = min < 0 ? min - margin : min;
  max = max > 0 ? max + margin : max;
  const top = 12;
  const bottom = 12;
  const plotHeight = height - top - bottom;
  const y = (v) => top + ((max - v) / (max - min)) * plotHeight;
  const slot = width / 2;
  const barWidth = Math.min(slot * 0.5, 120);
  const bars = [];
  const dots = [];
  let hiddenDots = 0;
  groups.forEach((g, i) => {
    const centre = slot * i + slot / 2;
    const meanY = y(g.mean);
    bars.push({
      key: i === 0 ? 'a' : 'b',
      label: g.label,
      mean: g.mean,
      x: centre - barWidth / 2,
      width: barWidth,
      y: Math.min(meanY, y(0)),
      height: Math.abs(meanY - y(0)),
      meanY,
      negative: g.mean < 0,
    });
    g.samples.slice(0, MAX_DOTS).forEach((s, k) => {
      const jitter = ((((k * 37) % 11) - 5) / 5) * barWidth * 0.35;
      dots.push({ group: i === 0 ? 'a' : 'b', id: s.id, value: s.value, cx: centre + jitter, cy: y(s.value) });
    });
    hiddenDots += Math.max(0, g.samples.length - MAX_DOTS);
  });
  return { width, height, min, max, zeroY: y(0), bars, dots, hiddenDots };
}

export function describeFigure(data) {
  const { a, b } = data;
  const lines = [
    `Two bars drawn from zero. The left bar is the average for ${a.label}: ${formatValue(a.mean)}, from ${a.samples.length} sample${a.samples.length === 1 ? '' : 's'}.`,
    `The right bar is the average for ${b.label}: ${formatValue(b.mean)}, from ${b.samples.length} sample${b.samples.length === 1 ? '' : 's'}.`,
    'Each dot is one deposited sample measurement. Bars below the line are negative.',
    'The picture shows these values only. It does not show how likely the gap is to repeat.',
  ];
  return lines.join(' ');
}

// Plain names for the groups of a known worked study. Only the wording of a label is added.
// The study's own label is always kept beside it, and no number or direction is stored here.
const PLAIN_GROUPS = Object.freeze({
  GDS507: [
    {
      test: /^rcc$/i,
      short: 'kidney tumour',
      phrase: 'kidney tumour samples',
      gloss: 'RCC stands for renal cell carcinoma, a kind of kidney cancer.',
    },
    { test: /^normal$/i, short: 'nearby normal tissue', phrase: 'nearby normal tissue', gloss: '' },
  ],
});

export function plainGroup(accession, label) {
  const list = PLAIN_GROUPS[String(accession || '').toUpperCase()] || [];
  return list.find((g) => g.test.test(String(label || '').trim())) || null;
}

const plural = (n, one, many = `${one}s`) => (n === 1 ? one : many);

// The overview "slide": one sentence a reader could say aloud, and a line per group. Every
// number and the direction come from the reply. Only the wording around them is fixed.
export function describeSlide(data, w = describeComparison(data)) {
  // Plain names are used only when both groups have one, so a sentence never mixes the two styles.
  const plainA = plainGroup(data.accession, data.a.label);
  const plainB = plainGroup(data.accession, data.b.label);
  const useWords = Boolean(plainA && plainB);
  const side = (g, key, plain) => {
    const n = g.samples.length;
    return {
      key,
      label: g.label,
      short: useWords ? plain.short : '',
      phrase: useWords ? plain.phrase : `samples in the \u201C${g.label}\u201D group`,
      gloss: useWords ? plain.gloss : '',
      mean: formatValue(g.mean),
      n,
      text: `${g.label}${useWords ? ` (${plain.short})` : ''}: ${formatValue(g.mean)} across ${n} ${plural(n, 'measurement')}`,
    };
  };
  const a = side(data.a, 'a', plainA);
  const b = side(data.b, 'b', plainB);
  const high = w.direction === 'a-higher' ? a : b;
  const low = w.direction === 'a-higher' ? b : a;
  let sentence;
  if (w.paired) sentence = w.headline;
  else if (w.direction === 'equal') sentence = `In this study, the average ${data.gene} reading was exactly the same in ${a.phrase} and ${b.phrase}.`;
  else sentence = `In this study, ${high.phrase} had higher average ${data.gene} readings than ${low.phrase}.`;
  const groupName = (group) => useWords ? group.phrase : `the “${group.label}” group`;
  const comparison = w.direction === 'equal'
    ? `the same in ${groupName(a)} and ${groupName(b)}`
    : `higher in ${groupName(high)} than in ${groupName(low)}`;
  const dailySentence = `Average ${data.gene} readings were ${comparison}${w.paired ? ' among matched samples' : ''}.`;
  // One short block for the overview. Factors, calculation and method stay in the detailed view.
  const stop = 'This compares average readings in two groups of samples. It cannot show that the gene causes the difference or predicts survival. That needs a study designed to test cause, or patient outcomes followed over time.';
  return { sentence, dailySentence, groups: [a, b], gloss: [...new Set([a.gloss, b.gloss].filter(Boolean))], stop, factors: w.factorsDaily };
}

// ---------- errors ----------

const TASKS = {
  search: 'search for studies',
  study: 'load the study',
  probes: 'look up the gene',
  compare: 'load the values',
};

export function describeError(error, what) {
  const kind = error?.kind || 'unknown';
  const base = { kind, code: error?.code || '', status: error?.status || 0, note: NOT_A_FINDING };
  switch (kind) {
    case 'no-service':
      return { ...base, title: 'This page is not connected to the live service', body: 'Start the local app using the steps at the top of the page, then try again.' };
    case 'offline':
      return { ...base, title: 'The page could not reach its local service', body: 'Check that the service is still running, then try again.' };
    case 'timeout':
      return { ...base, title: 'The service took too long to answer', body: 'The public data source may be slow or down. Try again in a moment.' };
    case 'server':
      return { ...base, title: `The data service could not ${TASKS[what] || 'finish'}`, body: error.message };
    case 'invalid':
      return { ...base, title: 'The reply could not be read', body: error.message };
    default:
      return { ...base, title: 'Something went wrong', body: error?.message || 'Try again.' };
  }
}

// ---------- status line ----------
// Built only from request state, never from the mode, so switching modes cannot change it.

export function statusText(state) {
  const { search, study, probes, compare } = state;
  if (compare.status === 'loading') return `Loading ${probes.gene} values for the two groups\u2026`;
  if (probes.status === 'loading') return `Looking for ${probes.gene} measurements in ${study.accession}\u2026`;
  if (study.status === 'loading') return `Loading study ${study.accession}\u2026`;
  if (search.status === 'loading') return `Searching for studies about \u201C${search.query}\u201D\u2026 A search is not an answer.`;
  if (compare.status === 'error') return 'The values could not be loaded. This is not a result.';
  if (state.groupsNotice) return state.groupsNotice;
  if (compare.status === 'done') {
    const kind = compare.data.design === 'paired' ? ', matched pairs' : '';
    return `Showing ${compare.data.gene} in ${compare.data.accession}: ${compare.data.a.label} and ${compare.data.b.label}${kind}.`;
  }
  if (probes.status === 'error') return 'The gene lookup failed. This is not a result.';
  if (probes.status === 'done') {
    const n = probes.list.length;
    if (n === 0) return `No measurement named ${probes.gene} was found in ${study.accession}.`;
    return n === 1 ? `Found one measurement of ${probes.gene}.` : `Found ${n} measurements of ${probes.gene}. Choose one.`;
  }
  if (study.status === 'error') return 'The study could not be loaded. This is not a result.';
  if (study.status === 'done') return `Study ${study.data.accession} loaded.`;
  if (search.status === 'error') return 'The search failed. This is not a result.';
  if (search.status === 'done') {
    const n = search.studies.length;
    const shown = search.series ? search.studies.filter((s) => s.seriesAccession === search.series).length : n;
    if (search.series) {
      return shown === 0
        ? `No curated dataset built from ${search.series} was found. This is not a finding about the series.`
        : `Found ${shown} dataset${shown === 1 ? '' : 's'} built from ${search.series}.`;
    }
    return n === 0
      ? `No studies were returned for \u201C${search.query}\u201D.`
      : `Found ${n} stud${n === 1 ? 'y' : 'ies'} for \u201C${search.query}\u201D. These are topic matches. No measurement has been checked yet.`;
  }
  const needs = state.interpretation?.needs || [];
  if (state.submitted && needs.length && !state.needsAck) {
    return `Your question asks about ${needs.map((n) => n.label).join(' and ')}. Choose how to continue.`;
  }
  return state.notice || '';
}
