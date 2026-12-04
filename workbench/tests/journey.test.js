// Tests for the guided journey: the featured question, the worked route to the real kidney
// comparison, the overview slide wording and the links between the two routes.
// No network and no browser. The numbers below are made up to fit the reference description
// (9 and 8 measurements, averages near 3,788 and 164.7). They test the wording code, not a finding.

import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

import { FEATURED_QUESTION, WORKED_ROUTES, alternativeRouteFor, interpretQuestion, workedRouteFor } from '../js/query.js';
import {
  MAX_DOTS, describeComparison, describeFigure, describeSlide, dotSummary, formatValue, pinGroups, plainGroup, statusText,
} from '../js/present.js';
import { EXAMPLES, compareIsCurrent, createController, needsHold } from '../js/controller.js';

const read = (name) => readFileSync(new URL(`../${name}`, import.meta.url), 'utf8');

// ---------- stylesheet reader ----------
// Each rule keeps its selectors, its declarations and the @media queries around it. The reader
// does not run the cascade: a test names the rules it checks. Values are checked, not the
// spelling of class or token names, where the value itself can be checked.
const collapse = (text) => text.replace(/\s+/g, ' ').trim();
const normaliseSelector = (text) => collapse(text.replace(/["']/g, ''));
// Length in CSS pixels for "344px" or "2.75rem" (16 px per rem). Other values give NaN.
const px = (value) => {
  const match = /^(-?[\d.]+)(px|rem)$/.exec(String(value).trim());
  return match ? Number(match[1]) * (match[2] === 'rem' ? 16 : 1) : Number.NaN;
};
const atLeastPx = (min) => (value) => px(value) >= min;
// A phone layout is a max-width query between 360 and 900 px.
const isMobile = (rule) => rule.media.some((query) => {
  const match = /max-width:\s*([\d.]+(?:px|rem))/.exec(query);
  return match !== null && px(match[1]) >= 360 && px(match[1]) <= 900;
});
const mobileRules = (rules) => rules.filter(isMobile);

function parseCss(source) {
  const rules = [];
  readBlock(source.replace(/\/\*[\s\S]*?\*\//g, ''), 0, [], rules);
  return rules;
}

// Reads from start to the end of the enclosing block and returns the index after that block.
function readBlock(text, start, media, out) {
  let i = start;
  let prelude = '';
  while (i < text.length) {
    const ch = text[i];
    if (ch === '}') return i + 1;
    if (ch === ';') {
      prelude = '';
      i += 1;
    } else if (ch === '{') {
      const head = collapse(prelude);
      prelude = '';
      if (head.startsWith('@media')) {
        i = readBlock(text, i + 1, [...media, head], out);
      } else if (head.startsWith('@')) {
        i = skipBlock(text, i + 1);
      } else {
        const end = text.indexOf('}', i + 1);
        out.push({
          selectors: head.split(',').map(normaliseSelector).filter(Boolean),
          declarations: text.slice(i + 1, end).split(';').map(parseDeclaration).filter(Boolean),
          media,
        });
        i = end + 1;
      }
    } else {
      prelude += ch;
      i += 1;
    }
  }
  return i;
}

// Skips an at-rule such as @keyframes, which holds blocks of its own.
function skipBlock(text, start) {
  let depth = 1;
  for (let i = start; i < text.length; i += 1) {
    if (text[i] === '{') depth += 1;
    if (text[i] === '}') {
      depth -= 1;
      if (depth === 0) return i + 1;
    }
  }
  return text.length;
}

function parseDeclaration(text) {
  const colon = text.indexOf(':');
  if (colon < 0) return null;
  const prop = text.slice(0, colon).trim().toLowerCase();
  const value = collapse(text.slice(colon + 1).replace(/!\s*important\s*$/i, ''));
  return prop && value ? { prop, value } : null;
}

// Rules with the selector in their selector list. A string must match after quotes and extra
// spaces are removed. A RegExp is tested on each selector.
function rulesFor(rules, selector) {
  return rules.filter((rule) => rule.selectors.some((s) => (
    selector instanceof RegExp ? selector.test(s) : s === normaliseSelector(selector)
  )));
}

function valuesFor(rules, selector, prop) {
  return rulesFor(rules, selector)
    .flatMap((rule) => rule.declarations.filter((d) => d.prop === prop).map((d) => d.value));
}

// True when a rule for the selector sets the property to a value that passes the test: an exact
// string, a RegExp, a function of the value, or nothing (any value).
function hasDecl(rules, selector, prop, test) {
  return valuesFor(rules, selector, prop).some((value) => {
    if (test === undefined) return true;
    if (typeof test === 'function') return test(value);
    return test instanceof RegExp ? test.test(value) : value === test;
  });
}

// A long text box wraps its words, or scrolls inside its own box.
function wrapsLongText(rules, selector) {
  return hasDecl(rules, selector, 'overflow-wrap', /anywhere|break-word/)
    || hasDecl(rules, selector, 'word-break', /break-all|break-word/)
    || hasDecl(rules, selector, 'overflow', /^(auto|scroll)$/);
}

// ---------- fixtures ----------

const RCC_VALUES = [3000, 3500, 3800, 4000, 4200, 3700, 3900, 3500, 4494.6];
const NORMAL_VALUES = [100, 150, 160, 170, 180, 190, 200, 167.6];
const mean = (xs) => xs.reduce((x, y) => x + y, 0) / xs.length;

function side(id, label, values, prefix) {
  return { id, label, factor: 'disease state', n: values.length, mean: mean(values), samples: values.map((value, i) => ({ id: `${prefix}${i + 1}`, value })) };
}

// A comparison reply shaped like the service's, for the wording functions.
function reply({ accession = 'GDS507', a, b, gene = 'EGLN3', otherFactors = [] } = {}) {
  const left = a || side('rcc-id', 'RCC', RCC_VALUES, 'GSM10');
  const right = b || side('normal-id', 'normal', NORMAL_VALUES, 'GSM20');
  return {
    accession, gene, probe: '222433_at', design: 'unpaired', paired: null, a: left, b: right,
    difference: left.mean - right.mean, otherFactors, selectedFactor: 'disease state', units: '', valueType: '',
  };
}

const GROUPS = [
  { id: 'normal-id', factor: 'disease state', label: 'normal', n: 8, overlaps: [] },
  { id: 'rcc-id', factor: 'disease state', label: 'RCC', n: 9, overlaps: [] },
  { id: 'patient-1', factor: 'individual', label: 'patient 1', n: 2, overlaps: [] },
];
const STUDY = {
  accession: 'GDS507', title: 'Renal clear cell carcinoma', summary: '', organism: 'Homo sapiens', sampleCount: 17,
  paperUrl: null, studyUrl: null, dataUrl: null, sha256: '', groups: GROUPS, skippedGroups: 0, notes: [],
};

function fakeApi() {
  const calls = [];
  return {
    calls,
    searchStudies: async (q) => {
      calls.push(['search', q]);
      return { studies: [], skipped: 0, notes: [], info: null };
    },
    getStudy: async (acc) => {
      calls.push(['study', acc]);
      return { ...STUDY, accession: acc };
    },
    getProbes: async (acc, gene) => {
      calls.push(['probes', acc, gene]);
      return { probes: [{ id: '222433_at', gene }], skipped: 0, notes: [] };
    },
    compare: async (req) => {
      calls.push(['compare', { ...req }]);
      const pick = (id) => (id === 'rcc-id' ? side('rcc-id', 'RCC', RCC_VALUES, 'GSM10') : side('normal-id', 'normal', NORMAL_VALUES, 'GSM20'));
      const a = pick(req.a);
      const b = pick(req.b);
      return { ...reply({ a, b }), gene: req.gene, probe: req.probe };
    },
  };
}

// ---------- numbers and wording ----------

test('numbers carry thousands separators and stay at four significant figures', () => {
  assert.equal(formatValue(3788.288), '3,788');
  assert.equal(formatValue(3623.588), '3,624');
  assert.equal(formatValue(164.7), '164.7');
  assert.equal(formatValue(-12345.6), '\u221212,350');
  assert.equal(formatValue(0.00012361), '0.0001236');
  assert.equal(formatValue(3.14159), '3.142');
  assert.equal(formatValue(0), '0');
  assert.equal(formatValue(Number.NaN), '\u2014');
});

test('the kidney slide gives one sentence to say aloud, plain group names and both averages', () => {
  const data = reply();
  const words = describeComparison(data);
  assert.equal(words.direction, 'a-higher');
  assert.match(words.gap, /The gap between the two averages is 3,624\./);
  const slide = describeSlide(data, words);
  assert.equal(slide.sentence, 'In this study, kidney tumour samples had higher average EGLN3 readings than nearby normal tissue.');
  assert.equal(slide.dailySentence, 'Average EGLN3 readings were higher in kidney tumour samples than in nearby normal tissue.');
  assert.deepEqual(slide.groups.map((g) => g.text), [
    'RCC (kidney tumour): 3,788 across 9 measurements',
    'normal (nearby normal tissue): 164.7 across 8 measurements',
  ]);
  assert.deepEqual(slide.groups.map((g) => g.label), ['RCC', 'normal'], 'the study\u2019s own labels are kept');
  assert.equal(slide.gloss.length, 1);
  assert.match(slide.gloss[0], /RCC stands for renal cell carcinoma, a kind of kidney cancer\./);
});

test('swapping the groups keeps the order the visitor chose and the same direction of finding', () => {
  const swapped = reply({ a: side('normal-id', 'normal', NORMAL_VALUES, 'GSM20'), b: side('rcc-id', 'RCC', RCC_VALUES, 'GSM10') });
  const words = describeComparison(swapped);
  assert.equal(words.direction, 'b-higher');
  const slide = describeSlide(swapped, words);
  assert.equal(slide.sentence, 'In this study, kidney tumour samples had higher average EGLN3 readings than nearby normal tissue.');
  assert.deepEqual(slide.groups.map((g) => g.label), ['normal', 'RCC']);
  assert.match(words.formula, /average in \u201Cnormal\u201D minus average in \u201CRCC\u201D = \u2212/);
  assert.match(words.gap, /3,624/);
});

test('the slide takes its direction and numbers from the reply, and plain names only for a known study', () => {
  const lower = reply({ a: side('rcc-id', 'RCC', NORMAL_VALUES, 'GSM10'), b: side('normal-id', 'normal', RCC_VALUES, 'GSM20') });
  assert.equal(describeSlide(lower).sentence, 'In this study, nearby normal tissue had higher average EGLN3 readings than kidney tumour samples.');
  assert.equal(describeSlide(lower).dailySentence, 'Average EGLN3 readings were higher in nearby normal tissue than in kidney tumour samples.');
  // Another study with the same labels gets no kidney wording.
  const other = reply({ accession: 'GDS999', gene: 'TP53' });
  const slide = describeSlide(other);
  assert.equal(slide.sentence, 'In this study, samples in the \u201CRCC\u201D group had higher average TP53 readings than samples in the \u201Cnormal\u201D group.');
  assert.deepEqual(slide.gloss, []);
  assert.ok(!/kidney/.test(JSON.stringify(slide)));
  assert.equal(plainGroup('GDS999', 'RCC'), null);
  assert.equal(plainGroup('gds507', 'rcc').short, 'kidney tumour');
  // Equal averages are said plainly.
  const same = reply({ a: side('a', 'drug', [2, 2], 'S1'), b: side('b', 'control', [2, 2], 'S2'), accession: 'GDS1' });
  assert.match(describeSlide(same).sentence, /exactly the same in samples in the \u201Cdrug\u201D group and samples in the \u201Ccontrol\u201D group/);
  assert.equal(describeSlide(same).dailySentence, 'Average EGLN3 readings were the same in the “drug” group and the “control” group.');
});

test('a matched-pairs result keeps its own sentence', () => {
  const data = reply({ accession: 'GDS1', a: side('a', 'after', [5, 5], 'S1'), b: side('b', 'before', [2, 2], 'S2') });
  data.design = 'paired';
  data.difference = 3;
  data.paired = { factor: 'individual', nPairs: 2, pairs: [], unpairedA: [], unpairedB: [] };
  const slide = describeSlide(data);
  assert.match(slide.sentence, /^Across 2 matched pairs, EGLN3 readings are higher on average in after than in the matched before sample/);
  assert.match(slide.dailySentence, /higher in the “after” group than in the “before” group among matched samples\./);
});

test('the one limit is short, scopes cause and survival to this comparison, and claims nothing statistical', () => {
  const slide = describeSlide(reply({ otherFactors: ['individual'] }));
  assert.match(slide.stop, /This compares average readings in two groups of samples\./);
  assert.match(slide.stop, /cannot show that the gene causes the difference or predicts survival/);
  assert.match(slide.stop, /designed to test cause/);
  assert.match(slide.stop, /patient outcomes followed over time/);
  assert.ok(slide.stop.split(/\s+/).length <= 45, 'one short block');
  assert.ok(!/not adjusted for/.test(slide.stop), 'factors belong to the detailed view');
  assert.match(slide.factors, /not adjusted for/);
  assert.ok(!/is significant|statistically significant|p-value|caused by|p <|p=/i.test(JSON.stringify(slide)));
  assert.equal(describeSlide(reply()).factors, '');
  assert.match(describeFigure(reply()), /Each dot is one deposited sample measurement\./);
});

// ---------- the featured question and its worked route ----------

const CAUSE_OR_SURVIVAL = 'Does EGLN3 cause kidney cancer or predict survival?';

test('a question about cause and survival still needs a narrower worked route', () => {
  const q = interpretQuestion(CAUSE_OR_SURVIVAL);
  assert.deepEqual(q.needs.map((n) => n.kind).sort(), ['causality', 'survival']);
  assert.deepEqual(q.genes, ['EGLN3']);
  assert.deepEqual(q.terms, ['kidney', 'cancer']);
  assert.equal(q.accession, '');
  assert.equal(workedRouteFor(q).id, 'kidney');
  assert.equal(workedRouteFor(q).accession, 'GDS507');
  assert.equal(workedRouteFor(q).narrower, EXAMPLES[0].question);
  // The route is tied to its gene, its topic and its study.
  assert.equal(workedRouteFor(interpretQuestion('Does EGLN3 cause lung cancer survival?')), null);
  assert.equal(workedRouteFor(interpretQuestion('Does VEGFA cause kidney cancer?')), null);
  assert.equal(workedRouteFor(interpretQuestion('Does EGLN3 cause kidney cancer in GDS999?')), null);
  assert.equal(workedRouteFor(null), null);
  for (const route of WORKED_ROUTES) assert.ok(!/\d{3,}/.test(JSON.stringify(route).replace(route.accession, '')), 'no result is stored');
});

test('clicking and typing the featured question load the same three comparisons directly', async () => {
  const clickedApi = fakeApi();
  const clicked = createController({ api: clickedApi });
  await clicked.runFeatured();
  const typedApi = fakeApi();
  const typed = createController({ api: typedApi });
  typed.setQuestion(FEATURED_QUESTION);
  await typed.submitQuestion();
  for (const [api, c] of [[clickedApi, clicked], [typedApi, typed]]) {
    const s = c.getState();
    assert.deepEqual(api.calls, [
      ['study', 'GDS507'],
      ['probes', 'GDS507', 'EGLN3'],
      ['compare', { accession: 'GDS507', gene: 'EGLN3', probe: '222433_at', a: 'rcc-id', b: 'normal-id' }],
      ['compare', { accession: 'GDS507', gene: 'ANGPTL4', probe: '223333_s_at', a: 'rcc-id', b: 'normal-id' }],
      ['compare', { accession: 'GDS507', gene: 'NNMT', probe: '231559_at', a: 'rcc-id', b: 'normal-id' }],
    ]);
    assert.equal(needsHold(s), false);
    assert.equal(s.asked, FEATURED_QUESTION);
    assert.equal(s.question, FEATURED_QUESTION);
    assert.equal(s.narrowed, '');
    assert.equal(s.route, 'kidney');
    assert.ok(compareIsCurrent(s));
    assert.equal(s.search.status, 'idle');
  }
  const a = clicked.getState();
  const b = typed.getState();
  assert.deepEqual(a.interpretation, b.interpretation);
  assert.equal(statusText(a), statusText(b));
  assert.deepEqual(clickedApi.calls, typedApi.calls);
});

test('the worked route opens the real study with the ordered groups and keeps both questions', async () => {
  const api = fakeApi();
  const c = createController({ api });
  c.setQuestion(CAUSE_OR_SURVIVAL);
  await c.submitQuestion();
  assert.ok(needsHold(c.getState()));
  assert.deepEqual(api.calls, []);
  await c.openWorkedRoute();
  const s = c.getState();
  assert.deepEqual(api.calls.map((x) => x[0]), ['study', 'probes', 'compare']);
  assert.deepEqual(api.calls[2][1], { accession: 'GDS507', gene: 'EGLN3', probe: '222433_at', a: 'rcc-id', b: 'normal-id' });
  assert.equal(s.question, CAUSE_OR_SURVIVAL);
  assert.equal(s.asked, CAUSE_OR_SURVIVAL);
  assert.equal(s.narrowed, EXAMPLES[0].question);
  assert.equal(s.route, 'kidney');
  assert.equal(s.suggested, true);
  assert.equal(needsHold(s), false);
  assert.ok(compareIsCurrent(s));
  assert.equal(s.compare.data.a.label, 'RCC');
  assert.equal(s.compare.data.a.samples.length, 9);
  assert.equal(s.compare.data.b.samples.length, 8);
  // The route is not an ordinary study choice. Changing the question or the study drops it.
  c.setQuestion('Has exercise been studied in human muscle?');
  assert.equal(c.getState().route, '');
});

test('the kidney example uses the same route, and swapping or choosing groups still works', async () => {
  const api = fakeApi();
  const c = createController({ api });
  await c.runExample('kidney');
  let s = c.getState();
  assert.equal(s.route, 'kidney');
  assert.deepEqual([s.a, s.b], ['rcc-id', 'normal-id']);
  assert.ok(compareIsCurrent(s));
  await c.swapGroups();
  s = c.getState();
  assert.deepEqual([s.a, s.b], ['normal-id', 'rcc-id']);
  assert.ok(compareIsCurrent(s));
  assert.deepEqual(api.calls.at(-1)[1].a, 'normal-id');
  // A study the visitor picks from a list is their own choice, not the worked route.
  await c.chooseStudy('GDS507');
  assert.equal(c.getState().route, '');
});

test('the worked route does nothing for a question it does not fit', async () => {
  const api = fakeApi();
  const c = createController({ api });
  c.setQuestion('Does EGFR cause lung cancer survival?');
  await c.submitQuestion();
  await c.openWorkedRoute();
  assert.equal(api.calls.length, 0);
  assert.ok(needsHold(c.getState()), 'still waiting for the visitor to choose');
});

test('browse topic matches stays a topic search and no measurement is claimed', async () => {
  const api = fakeApi();
  const c = createController({ api });
  c.setQuestion(CAUSE_OR_SURVIVAL);
  await c.submitQuestion();
  await c.acknowledgeNeeds();
  assert.deepEqual(api.calls, [['search', 'kidney cancer']]);
  const s = c.getState();
  assert.equal(s.narrowed, '');
  assert.equal(s.study.status, 'idle');
  assert.equal(s.compare.status, 'idle');
  assert.match(statusText(s), /No studies were returned for/);
});

test('the status line separates a pending search and topic matches from an answer', () => {
  const base = createController({ api: fakeApi() }).getState();
  const loading = { ...base, search: { ...base.search, status: 'loading', query: 'kidney cancer' } };
  assert.match(statusText(loading), /A search is not an answer\./);
  const done = { ...base, search: { ...base.search, status: 'done', query: 'kidney cancer', studies: [{ seriesAccession: '' }] } };
  assert.match(statusText(done), /Found 1 study for \u201Ckidney cancer\u201D\. These are topic matches\. No measurement has been checked yet\./);
});

// ---------- group pinning ----------

test('pinned groups follow the study\u2019s own labels and obey the usual pairing rules', () => {
  const wanted = WORKED_ROUTES[0].groups;
  assert.deepEqual(pinGroups(GROUPS, wanted), { a: 'rcc-id', b: 'normal-id' });
  assert.deepEqual(pinGroups([...GROUPS].reverse(), wanted), { a: 'rcc-id', b: 'normal-id' }, 'list order does not matter');
  assert.deepEqual(pinGroups(GROUPS.map((g) => ({ ...g, label: g.label.toUpperCase() })), wanted), { a: 'rcc-id', b: 'normal-id' });
  // No match, a different factor, or shared samples: no pair.
  assert.equal(pinGroups([{ id: 'x', factor: 'agent', label: 'drug', n: 2, overlaps: [] }], wanted), null);
  assert.equal(pinGroups([GROUPS[1], { ...GROUPS[0], factor: 'other' }], wanted), null);
  assert.equal(pinGroups([{ ...GROUPS[0], overlaps: ['rcc-id'] }, GROUPS[1]], wanted), null);
});

// ---------- the two pages point at each other ----------

test('the kidney page offers the saved lung route, and the lung page offers a live comparison', () => {
  const index = read('index.html');
  const lung = read('lung.html');
  assert.match(index, /<a [^>]*href="lung\.html"[^>]*>[^<]+<\/a>/);
  assert.match(index, /<div id="result-next"[\s\S]*href="lung\.html"/);
  const links = [...lung.matchAll(/href="(index\.html\?open=kidney)"/g)];
  assert.ok(links.length >= 2, 'from the evidence view and from the made-up demonstration');
  // The start screen of the walkthrough stays free of other routes.
  const start = lung.match(/<section class="view home" id="panel-start"[\s\S]*?<\/section>/)[0];
  assert.ok(!/index\.html|open=kidney/.test(start));
  const explore = read('js/explore.js');
  assert.match(explore, /params\.get\('open'\) === 'kidney'/);
  assert.match(explore, /params\.get\('ask'\) === 'featured'/);
  assert.match(explore, /serviceState !== 'live'/);
});

test('the walkthrough carries the question, the missing link and a side-by-side made-up demonstration', () => {
  const lung = read('lung.html');
  assert.match(lung, /What can this public file tell us about the paper's finding\?/);
  assert.match(lung, /<meta name="description" content="See what a paper reported and what its data can show\./);
  assert.match(lung, /<p class="missing">The missing link:/);
  const whatif = lung.match(/<section class="view topic" id="panel-whatif"[\s\S]*?<\/section>/)[0];
  const demo = whatif.match(/<div class="demo"[\s\S]*?<p class="return-real">/)[0];
  assert.equal((demo.match(/Hypothetical\. Made-up data\./g) || []).length, 0, 'the one hypothetical label is the banner above the records');
  assert.match(whatif, /Hypothetical examples with made-up data\./);
  assert.match(demo, /<h3>Record A<\/h3>/);
  assert.match(demo, /<h3>Record B<\/h3>/);
  assert.match(demo, /from RNA copy 1[\s\S]*from RNA copy 2/);
  assert.match(demo, /id="demo-different"/);
  assert.match(demo, /id="demo-same"/);
  assert.ok(!demo.includes('Checked here'), 'only the checker\u2019s hypothetical result says it');
  // After the demonstration the real file is named again, as still open.
  assert.match(whatif, /<p class="return-real">Back to the real file: <a href="#know">its <span id="return-count"><\/span>starting positions<\/a> have no readings of the gene from the same RNA copy, so the real connection stays open\./);
  const app = read('js/app.js');
  assert.match(app, /showDemo\('different-copies'\)/);
  assert.match(app, /showDemo\('cap-aware-match'\)/);
  // Each button brings the hypothetical verdict into view and focuses it, and offers the other record.
  assert.match(app, /verdict\.focus\(/);
  assert.match(app, /verdict\.scrollIntoView\(/);
  assert.match(app, /\$\('return-count'\)\.textContent = `\$\{subset\.count\} `/);
  assert.match(lung, /<div id="example-result"[^>]*tabindex="-1"/);
  assert.match(lung, /id="demo-again" hidden/);
  assert.ok(!/Checked here/.test(app));
});

// ---------- second pass: observed visitor failures ----------

test('real small and large readings never print as zero, and the real comparison keeps its numbers', () => {
  assert.equal(formatValue(1e-24), '1e-24');
  assert.equal(formatValue(-1e-24), '\u22121e-24');
  assert.equal(formatValue(1.23456e-9), '1.235e-9');
  assert.equal(formatValue(5e-7), '5e-7');
  assert.equal(formatValue(1e-6), '0.000001');
  assert.equal(formatValue(2.5e21), '2.5e+21');
  assert.notEqual(formatValue(1e-24), '0');
  assert.equal(formatValue(0), '0');
  assert.equal(formatValue(3788.288), '3,788');
  assert.equal(formatValue(164.7), '164.7');
  // A tiny positive reading keeps its direction and its place in the sentence.
  const tiny = reply({ accession: 'GDS1', a: side('a', 'drug', [1e-24, 1e-24], 'S1'), b: side('b', 'control', [0, 0], 'S2') });
  const words = describeComparison(tiny);
  assert.equal(words.direction, 'a-higher');
  assert.match(words.gap, /1e-24/);
  assert.match(describeSlide(tiny, words).groups[0].text, /drug: 1e-24 across 2 measurements/);
});

test('the dots drawn and the complete values table are told apart', () => {
  const small = dotSummary(reply());
  assert.equal(small.notDrawn, 0);
  assert.equal(small.note, '');
  const many = Array.from({ length: MAX_DOTS + 7 }, (_, i) => i + 1);
  const big = dotSummary(reply({ a: side('a', 'drug', many, 'S1'), b: side('b', 'control', [1, 2], 'S2'), accession: 'GDS1' }));
  assert.equal(big.notDrawn, 7);
  assert.deepEqual(big.groups.map((g) => [g.drawn, g.total]), [[MAX_DOTS, MAX_DOTS + 7], [2, 2]]);
  assert.match(big.note, new RegExp(`Dots show the first ${MAX_DOTS} samples of each group`));
  assert.match(big.note, /drug has 207, so 7 are not drawn/);
  assert.match(big.note, /complete values table in the detailed view lists them all/);
  assert.ok(!/control has/.test(big.note));
});

test('a named study or series is never swapped for the worked route, and a different study is labelled', async () => {
  const named = interpretQuestion('Does EGLN3 cause kidney cancer in GDS999?');
  assert.equal(workedRouteFor(named), null);
  assert.equal(alternativeRouteFor(named).accession, 'GDS507');
  const series = interpretQuestion('Does EGLN3 cause kidney cancer in GSE781?');
  assert.equal(workedRouteFor(series), null);
  assert.equal(alternativeRouteFor(series).accession, 'GDS507');
  const featured = interpretQuestion(FEATURED_QUESTION);
  assert.equal(alternativeRouteFor(featured), null, 'no other study was named');
  assert.equal(alternativeRouteFor(interpretQuestion('Does EGLN3 cause kidney cancer in GDS507?')), null);
  assert.equal(workedRouteFor(interpretQuestion('Does EGLN3 cause kidney cancer in GDS507?')).id, 'kidney');
  // Accepting the generic narrower question keeps the visitor's own study.
  const api = fakeApi();
  const c = createController({ api });
  c.setQuestion('Does EGFR cause lung cancer survival in GDS999?');
  await c.submitQuestion();
  await c.useOffer();
  assert.deepEqual(api.calls[0], ['study', 'GDS999']);
  assert.equal(c.getState().accession, 'GDS999');
});

test('flagged-question wording does not generalise about all gene-expression studies', () => {
  for (const text of ['Does EGLN3 cause kidney cancer or predict survival?', 'Does metformin cure cancer?', 'How is lupus diagnosed?']) {
    for (const need of interpretQuestion(text).needs) {
      assert.ok(!/gene-expression studies (cannot|measure)|so they cannot/i.test(need.message), need.message);
    }
  }
  const explore = read('js/explore.js');
  assert.ok(!/None of them can answer|They cannot answer the part/.test(explore));
  assert.match(explore, /The keyword search has not checked whether any of them can answer the part of your question about/);
  assert.match(explore, /Matching topic words does not show that any of them can answer/);
});

test('the first view fits the form, both routes and the view key into a phone screen', () => {
  const index = read('index.html');
  const sheet = parseCss(read('styles.css'));
  // The key sits beside the switch in the header, so it is seen with the promise.
  assert.match(index, /<p class="mode-key[^"]*" id="mode-key"><strong>Daily<\/strong> finding first\. <strong>Nerdy<\/strong> technical details open\.<\/p>/);
  // The Check form comes straight after the heading, then the specimen links.
  // Cut by comment markers: the Grill Me section is a <section> inside the ask section.
  const ask = index.slice(index.indexOf('<section class="ask"'), index.indexOf('<!-- One status line'));
  assert.ok(ask.indexOf('<h1') < ask.indexOf('<form id="ask-form"'));
  assert.ok(ask.indexOf('<form id="ask-form"') < ask.indexOf('data-featured'));
  assert.ok(ask.indexOf('data-featured') < ask.indexOf('href="lung.html"'));
  assert.ok(!/needs the local service/i.test(ask), 'the connected visitor is not told to fix anything');
  // On a phone no text is set below 14px.
  const phone = mobileRules(sheet);
  for (const rule of phone) {
    for (const d of rule.declarations) {
      if (d.prop === 'font-size') assert.ok(px(d.value) >= 14, `${d.value} is below 14px`);
    }
  }
});

test('the guardrail puts the reason, the narrower question and both actions together, with detail below them', () => {
  const index = read('index.html');
  const css = read('styles.css');
  const needs = index.match(/<div id="needs"[\s\S]*?<p id="needs-after"/)[0];
  const at = (s) => needs.indexOf(s);
  // The original question sits just above, in "Your question".
  assert.ok(index.indexOf('id="ctx-question"') < index.indexOf('id="needs"'));
  assert.ok(at('id="needs-title"') < at('id="narrow-question"'));
  assert.ok(at('id="narrow-question"') < at('id="needs-worked"'));
  assert.ok(at('id="needs-worked"') < at('id="needs-continue"'));
  assert.ok(at('id="needs-continue"') < at('id="needs-checked"'));
  assert.ok(at('id="needs-checked"') < at('<details class="needs-more"'));
  // Longer explanation, the list of needs and what each button does wait inside the disclosure.
  const more = needs.slice(at('<details class="needs-more"'));
  for (const id of ['needs-list', 'needs-room', 'narrow-hint']) assert.ok(more.includes(`id="${id}"`), id);
  assert.ok(!needs.slice(0, at('<details class="needs-more"')).includes('id="needs-list"'));
  // On a phone the actions fill the width and the card is compact. Type is not shrunk.
  const phone = mobileRules(parseCss(css));
  assert.ok(hasDecl(phone, '.needs-actions .button', 'flex', /100%/), 'the actions fill the width');
  // Typography is checked on the guardrail's own rules, wherever they sit in the file, so
  // unrelated styling elsewhere cannot decide this result.
  const rules = [...css.matchAll(/([^{}@]+)\{([^{}]*)\}/g)].map((m) => ({ selector: m[1].trim(), body: m[2] }));
  const guardrail = rules.filter((r) => /\.needs|#step-search|\.narrow|#needs/.test(r.selector));
  assert.ok(guardrail.length >= 10, 'the guardrail rules were found');
  for (const r of guardrail) {
    assert.ok(!/text-size-adjust|zoom/.test(r.body), r.selector);
    for (const m of r.body.matchAll(/font-size:\s*([\d.]+)rem/g)) assert.ok(Number(m[1]) >= 0.875, `${r.selector} shrinks type to ${m[1]}rem`);
  }
});

test('the guardrail reason is one brief sentence per need, scoped to this comparison', () => {
  for (const [text, expected] of [
    ['Does EGLN3 cause kidney cancer or predict survival?', ['Survival needs patients followed over time', 'Cause needs an experiment built to test it']],
    ['How is lupus diagnosed?', ['Diagnosis needs a clinical test read by a clinician']],
    ['Does metformin cure cancer?', ['Whether a treatment works needs clinical trials']],
  ]) {
    assert.deepEqual(interpretQuestion(text).needs.map((n) => n.short).sort(), expected.sort(), text);
  }
  const explore = read('js/explore.js');
  assert.match(explore, /Comparing gene readings between groups \$\{verdict\}/);
  assert.match(explore, /cannot show that/);
  assert.match(explore, /can show neither/);
});

test('a runnable question never publishes a state with its steps hidden between reset and start', async () => {
  for (const run of [(c) => c.runFeatured(), (c) => c.runExample('discovery'), (c) => c.runExample('kidney')]) {
    const seen = [];
    const c = createController({ api: fakeApi(), onChange: (s) => seen.push({ submitted: s.submitted, question: s.question }) });
    await run(c);
    assert.ok(seen.length > 0);
    assert.ok(seen.every((s) => s.submitted === true), 'every published state already has its steps open');
  }
});

test('beside the made-up verdict the flipping condition and the way back to the public evidence are plain', () => {
  const lung = read('lung.html');
  const whatif = lung.match(/<section class="view topic" id="panel-whatif"[\s\S]*?<\/section>/)[0];
  const again = whatif.match(/<div class="demo-again" id="demo-again" hidden>[\s\S]*?<\/div>/)[0];
  assert.match(again, /What flips the verdict: whether the start reading and the LIN28B reading come from the same RNA copy\./);
  assert.match(again, /<button type="button" class="button" id="demo-other"><\/button>/);
  assert.match(again, /<a href="#know">Back to the real evidence: the public file's starting positions<\/a>/);
  assert.ok(!/Checked here|Hypothetical\. Made-up data\./.test(again));
  // It follows the live verdict directly and comes before the return line.
  assert.ok(whatif.indexOf('id="example-result"') < whatif.indexOf('id="demo-again"'));
  assert.ok(whatif.indexOf('id="demo-again"') < whatif.indexOf('class="return-real"'));
  // Still hidden until a made-up record has been shown, and the live region itself is never hidden.
  assert.match(read('js/app.js'), /again\.hidden = false/);
});

test('the invitation to the made-up records comes before every technical disclosure and needs no data', () => {
  const lung = read('lung.html');
  const know = lung.match(/<section class="view topic" id="panel-know"[\s\S]*?<!-- 3\./)[0];
  const invite = know.indexOf('href="#whatif">Compare two made-up records</a>');
  assert.ok(invite > know.indexOf('class="missing"'));
  assert.ok(invite < know.indexOf('<div class="details">'));
  assert.equal((know.match(/href="#whatif"/g) || []).length, 1, 'one invitation, not a second one after the disclosures');
  const card = know.match(/<article class="card card-data"[\s\S]*?<\/article>/)[0];
  assert.ok(card.indexOf('id="file-body"') < card.indexOf('class="try-demo"'));
  assert.match(card, /See why both readings need to come from the same RNA copy\./);
  assert.ok(!/never change the real result/.test(card), 'the invitation does not repeat the banner');
});

test('the way back to the real evidence sits beside the hypothetical verdict, before its explanation', () => {
  const lung = read('lung.html');
  const css = read('styles.css');
  const region = lung.match(/<div id="example-result"[\s\S]*?<\/div>/)[0];
  assert.ok(region.indexOf('Hypothetical example.') < region.indexOf('href="#know">Back to the real evidence (public file)</a>'));
  assert.ok(region.indexOf('href="#know"') < region.indexOf('id="ex-title"'), 'before the title and the long text');
  assert.ok(!region.includes('Checked here'));
  // The other record and the fuller return line stay below it.
  assert.match(lung, /id="demo-other"/);
  assert.match(lung, /class="return-real"/);
  // Sample IDs stay on one line and scroll inside their own region.
  assert.match(css, /\.table-scroll code \{ white-space: nowrap; word-break: normal; \}/);
});

// ---------- Stage C2: the 375px front door and where the Grill Me rows sit ----------

// Cut by comment markers: the Grill Me section is a <section> inside the ask section.
const askOf = (page) => page.slice(page.indexOf('<section class="ask"'), page.indexOf('<!-- One status line'));
const ruleOf = (css, selector) => {
  const at = css.indexOf(`${selector} {`);
  assert.ok(at >= 0, `rule ${selector} exists`);
  return css.slice(at, css.indexOf('}', at) + 1);
};

test('the Daily first screen at 375px is the promise, both routes and the one question box, with no intake above them', () => {
  const index = read('index.html');
  const css = read('styles.css');
  assert.match(index, /<meta name="viewport" content="width=device-width, initial-scale=1">/);
  const ask = askOf(index);
  // The Grill Me modal is a native dialog, and the Scope bar is a div below the form. Both are Nerdy parts, so both are left out of the Daily screen.
  const grillDialog = ask.match(/<dialog class="grill nerdy-only" id="grill"[\s\S]*?<\/dialog>/)[0];
  const grillBar = ask.match(/<div class="grill-bar nerdy-only" id="grill-bar"[\s\S]*?<\/div>/)[0];
  assert.match(css, /body\[data-mode="daily"\] \.nerdy-only \{ display: none !important; \}/);
  const firstScreen = ask.replace(grillDialog, '').replace(grillBar, '');
  assert.equal((grillBar.match(/<input\b/g) || []).length, 0, 'the Scope bar has no inputs');
  // Order: h1, the one question form, then the specimen links.
  const order = ['<h1', '<form id="ask-form"', 'data-featured', 'href="lung.html"'].map((s) => firstScreen.indexOf(s));
  assert.ok(order.every((i, n) => i >= 0 && (n === 0 || i > order[n - 1])), String(order));
  // Nothing on that screen is a Nerdy part, a radio or a Grill Me row. Daily asks no intake question.
  assert.ok(!/nerdy-only|type="radio"|data-grill|class="grill/.test(firstScreen));
  assert.equal((firstScreen.match(/<input\b/g) || []).length, 1);
  assert.equal((firstScreen.match(/<form\b/g) || []).length, 1);
  // The page above it holds no other form control either: the View switch is the only thing in the header.
  const above = index.slice(index.indexOf('<body'), index.indexOf('<section class="ask"'));
  assert.deepEqual([...above.matchAll(/<input\b[^>]*name="([^"]+)"/g)].map((m) => m[1]), ['mode', 'mode']);
  // The boot instructions are hidden by the script as soon as the service answers, so they take no room.
  assert.match(read('js/explore.js'), /note\.classList\.remove\('boot-note'\);\s*note\.hidden = true;/);

  // Phone rules are found by their media query, not by a comment or a breakpoint value.
  const sheet = parseCss(css);
  const phone = mobileRules(sheet);
  assert.ok(phone.length > 0, 'a phone layout exists');
  // The key and the question label stay for screen readers but take no room. They are clipped, not display:none.
  assert.ok(hasDecl(sheet, /mode-key$/, 'clip-path', 'inset(50%)'));
  assert.ok(hasDecl(sheet, '.composer > .field-label', 'clip-path', 'inset(50%)'));
  assert.ok(hasDecl(sheet, /mode-key$/, 'position', 'absolute'));
  assert.ok(!hasDecl(sheet, /mode-key$/, 'display', 'none'));
  assert.match(index, /<form id="ask-form" class="composer" novalidate>\s*<label for="question" class="field-label">/, 'the label is a direct child of the composer');
  // The box and its button share one row without pushing the page wider than the screen.
  assert.ok(hasDecl(sheet, /composer-row$/, 'flex-wrap', 'nowrap'));
  assert.ok(hasDecl(sheet, /composer-row input$/, 'min-width', '0'));
  assert.ok(hasDecl(sheet, '.route .action', 'overflow-wrap', /anywhere/));
  assert.ok(hasDecl(sheet, '.wrap', 'width', /100%/));
  // Long commands and package text wrap or scroll inside their own box.
  assert.match(ruleOf(css, '.cli-command'), /white-space: pre-wrap; overflow-wrap: anywhere;/);
  assert.match(ruleOf(css, '.pkg-pre'), /overflow: auto;/);
  assert.match(css, /\.badge, \.badge-ok[^{]*\{[^}]*overflow-wrap: anywhere;/);
  assert.match(ruleOf(css, '.pkg-gaps li'), /overflow-wrap: anywhere;/);
  // Daily hides every Nerdy part, so the rows and the package area cost no space there.
  assert.match(css, /body\[data-mode="daily"\] \.nerdy-only \{ display: none !important; \}/);
});

test('the Grill Me modal is a native dialog with three radio rows, after the Check form, and the Scope bar sits outside every form', () => {
  const index = read('index.html');
  const css = read('styles.css');
  const sheet = parseCss(css);
  const ask = askOf(index);
  const grill = ask.match(/<dialog class="grill nerdy-only" id="grill"[\s\S]*?<\/dialog>/)[0];
  const grillBar = ask.match(/<div class="grill-bar nerdy-only" id="grill-bar"[\s\S]*?<\/div>/)[0];
  assert.ok(ask.indexOf('</form>') < ask.indexOf(grillBar), 'the Scope bar sits below the Check form, outside it');
  assert.equal((grillBar.match(/<input\b/g) || []).length, 0, 'the Scope bar has no inputs');
  const barButtons = [...grillBar.matchAll(/<button[^>]*>([\s\S]*?)<\/button>/g)].map((b) => b[1].replace(/<[^>]+>/g, '').replace(/\s+/g, ' ').trim());
  assert.ok(barButtons.length > 0, 'the Scope bar has buttons');
  assert.ok(barButtons.every((t) => t.length > 0), 'every Scope bar button has a full label');
  assert.ok(ask.indexOf('<form id="ask-form"') < ask.indexOf(grill), 'the Check form comes first');
  assert.ok(ask.indexOf(grill) < ask.indexOf('data-featured'), 'the Grill Me rows come before the examples');
  const openTag = grill.match(/^<dialog[^>]*>/)[0];
  assert.ok(!/\sopen[\s>]/.test(openTag), 'the native dialog starts closed');
  assert.match(openTag, /^<dialog class="grill nerdy-only" id="grill" role="dialog" aria-modal="true"/);
  assert.match(openTag, /aria-labelledby="grill-title"/);
  assert.match(openTag, /aria-describedby="grill-hint grill-step-count"/);
  assert.match(grill, /<\/dialog>$/);
  assert.match(grill, /<h2 class="visually-hidden" id="grill-title">Question Window<\/h2>/);
  const rows = [...grill.matchAll(/<fieldset class="grill-row">\s*<legend>(\w+)<\/legend>([\s\S]*?)<\/fieldset>/g)];
  assert.deepEqual(rows.map((r) => r[1]), ['Organism', 'Context', 'Claim']);
  const expected = {
    Organism: [['human', 'Human'], ['mouse', 'Mouse'], ['unknown', "I don't know"]],
    Context: [['tissue', 'Tissue'], ['cell_line', 'Cell line'], ['unknown', "I don't know"]],
    Claim: [['expression', 'Expression'], ['survival', 'Survival'], ['causation', 'Causation'], ['unknown', "I don't know"]],
  };
  for (const [, legend, body] of rows) {
    const options = [...body.matchAll(/<label class="grill-option(?: grill-option-broad)?">\s*<input type="radio" name="(grill-\w+)" data-grill="(\w+)" value="(\w+)"(\s+checked)?\s*>[\s\S]*?<span class="grill-choice-main">([\s\S]*?)<\/span>[\s\S]*?<\/label>/g)];
    assert.equal(options.length, expected[legend].length, legend);
    assert.deepEqual(options.map((o) => [o[3], o[5].replace(/\s+/g, ' ').trim().replace(/ \/ keep broad$/, '')]), expected[legend], legend);
    assert.equal(new Set(options.map((o) => o[1])).size, 1, 'one radio group per row');
    assert.equal(options[0][1], `grill-${legend.toLowerCase()}`);
    assert.ok(options.every((o) => o[2] === legend.toLowerCase()));
    const checked = options.filter((o) => o[4]);
    assert.deepEqual(checked.map((o) => o[3]), ['unknown'], `${legend} starts on the broad answer`);
  }
  // Plain fieldsets: exactly three, each with the class grill-row and nothing else.
  assert.deepEqual([...grill.matchAll(/<fieldset([^>]*)>/g)].map((m) => m[1]), [' class="grill-row"', ' class="grill-row"', ' class="grill-row"']);
  assert.equal((grill.match(/<input\b/g) || []).length, 10, 'ten native inputs');
  // Modal CSS: labels are at least 44px tall, keyboard focus shows, motion is reduced on request, and option hover applies only where hover exists.
  assert.ok(hasDecl(sheet, '.grill-option', 'min-height', atLeastPx(44)));
  assert.ok(hasDecl(sheet, '.grill-option input', 'min-width', atLeastPx(16)));
  assert.ok(hasDecl(sheet, '.grill-option input', 'min-height', atLeastPx(16)));
  assert.match(css, /\.grill[^{}]*:focus-visible[^{}]*\{/, 'keyboard focus is visible on the Grill Me controls');
  const motion = css.indexOf('@media (prefers-reduced-motion: reduce)');
  assert.ok(motion >= 0 && css.indexOf('.grill', motion) > motion, 'the Grill Me modal has reduced-motion rules');
  const hover = css.indexOf('@media (hover: hover)');
  assert.ok(hover >= 0 && /\.grill-option[^{}]*:hover/.test(css.slice(hover)), 'option hover sits inside @media (hover: hover)');
  // Modal colours come from design tokens: at most four distinct ones, and no literal colour.
  const colours = [...css.matchAll(/\.grill[^{}]*\{([^}]*)\}/g)].flatMap((m) => [...m[1].matchAll(/(?:^|[;\s])(?:color|background(?:-color)?|border(?:-color)?|outline-color)\s*:\s*([^;}]+)/g)].map((d) => d[1].trim()));
  assert.ok(colours.length > 0, 'the modal sets colours');
  const modalColour = /^(?:\d+(?:\.\d+)?px solid )?var\(--(?:ink|paper|muted|hairline)\)$/;
  assert.ok(colours.every((v) => v === '0' || v === 'none' || modalColour.test(v)), 'modal colours use only the four tokens: ' + colours);
  // The page never reads the rows as a form: no submit, no name posted anywhere.
  assert.ok(!ask.slice(ask.indexOf('<form id="ask-form"'), ask.indexOf('</form>')).includes('data-grill'));
  assert.ok(!grill.includes('<form'));
});

// ---------- review fixes, 4 December 2026 ----------

test('the landing scope sentence and the saved lung example read as available', () => {
  const index = read('index.html');
  assert.match(index, /<p class="home-note home-lede">Check finds a published study and shows what it measured\.<\/p>/);
  assert.match(index, /<a class="link-button" href="lung\.html">Saved example: [^<]+<\/a>/);
  assert.ok(!/\(offline\)/.test(index), 'the lung example is not described as unavailable');
  assert.ok(index.includes('data-featured'), 'the featured kidney question stays');
});

test('the submitted question stays visible on the guardrail and is labelled apart from the narrower question', () => {
  const index = read('index.html');
  const css = read('styles.css');
  assert.match(index, /<dt>You asked<\/dt>\s*<dd id="ctx-question"><\/dd>/);
  assert.match(index, /id="narrow-label"/);
  // Only the step heading is clipped on the guardrail. The question line is never clipped by that rule.
  const clip = css.match(/#step-search:has\(#needs:not\(\[hidden\]\)\)[^{]*\{/g) || [];
  assert.ok(clip.length > 0);
  for (const selector of clip) assert.ok(!/\.context/.test(selector), `question line is not clipped: ${selector}`);
  assert.match(css, /#step-search > \.context dd \{[^}]*overflow-wrap:\s*anywhere/);
  // The text comes from the submitted question, not from the docked input.
  assert.match(read('js/explore.js'), /\$\('ctx-question'\)\.textContent = state\.asked \|\| state\.question;/);
});

test('the Daily metric strip has a short third label and one helper line', () => {
  const explore = read('js/explore.js');
  assert.match(explore, /dailyNodes: \[text\('Difference'\)\]/);
  assert.match(explore, /dailyNodes: \[text\('Paired difference'\)\]/);
  assert.ok(!/Difference between group averages|Average paired difference/.test(explore), 'the long Daily label is gone');
  assert.match(explore, /first average minus second average, not paired\. Values use the study\\u2019s original scale\./);
  assert.match(explore, /average of \$\{data\.paired\.nPairs\} matched-pair differences, first minus second/);
  // Nerdy keeps its labels.
  assert.match(explore, /Difference of averages, a minus b \(not paired\)/);
  assert.match(explore, /Average of paired differences, a minus b \(\$\{data\.paired\.nPairs\} pairs\)/);
});

test('the in-app handoff states its scope once beside the check, and the download is the filled action', () => {
  const handoff = read('js/handoff.js');
  const index = read('index.html');
  assert.match(handoff, /class: model\.source === 'service' \? 'handoff-scope' : 'muted'/);
  assert.match(handoff, /The check covers the package structure, not the biology\./);
  assert.ok(!/It checks the package, not the biology\./.test(handoff));
  assert.ok(!/engine's check covers the package/.test(index));
  // The standalone viewer keeps its own precise line.
  assert.match(handoff, /This page did not run the Automics check again\./);
  assert.match(read('js/explore.js'), /classList\[ready \? 'remove' : 'add'\]\('button-primary'\)/);
  assert.match(read('styles.css'), /\.button\.is-done/);
});
