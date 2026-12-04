// Tests for the study explorer: question hints, the API client, wording, the figure and
// every state transition. No network: the API is a fake.

import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

import { interpretQuestion, legacyRedirect, normaliseAccession, parseStudyId, applyClaim } from '../js/query.js';
import {
  ApiError, createApi, normaliseCompare, normalisePublication, normaliseStudies, normaliseStudy, safeHref,
} from '../js/api.js';
import {
  allowedGroups, describeComparison, describeError, describeFigure, figureGeometry, formatValue, groupsArePair, hasComparablePair,
  statusText, suggestGroups,
} from '../js/present.js';
import {
  EXAMPLES, GRILL_VALUES, compareIsCurrent, compareRequest, createController, designWasChanged, needsHold,
} from '../js/controller.js';

const read = (name) => readFileSync(new URL(`../${name}`, import.meta.url), 'utf8');

// ---------- fixtures ----------

const STUDY = {
  accession: 'GDS507', title: 'Renal clear cell carcinoma (HG-U133B)', summary: 'Tumour and matched normal kidney.',
  organism: 'Homo sapiens', sampleCount: 17, paperUrl: 'https://pubmed.ncbi.nlm.nih.gov/1/', studyUrl: 'https://www.ncbi.nlm.nih.gov/sites/GDSbrowser?acc=GDS507',
  dataUrl: 'https://ftp.ncbi.nlm.nih.gov/geo/datasets/GDS507.soft.gz', sha256: 'a'.repeat(64),
  groups: [
    { id: 'normal', factor: 'disease state', label: 'normal', n: 8 },
    { id: 'tumor', factor: 'disease state', label: 'tumor', n: 9 },
    { id: 'p1', factor: 'individual', label: 'patient 1', n: 2 },
    { id: 'p2', factor: 'individual', label: 'patient 2', n: 2 },
  ],
  skippedGroups: 0, notes: [],
};

function compareResult(req, { meanA = 5, meanB = 2 } = {}) {
  const label = (id) => STUDY.groups.find((g) => g.id === id).label;
  return {
    accession: req.accession, title: STUDY.title, organism: STUDY.organism, paperUrl: STUDY.paperUrl, studyUrl: STUDY.studyUrl,
    dataUrl: STUDY.dataUrl, sha256: STUDY.sha256, gene: req.gene, probe: req.probe, statistic: 'mean', units: 'deposited value',
    // Always an unpaired payload. A paired request answered with this is the wrong-reply case.
    design: 'unpaired',
    a: { id: req.a, label: label(req.a), n: 2, mean: meanA, samples: [{ id: 'GSM1', value: meanA }, { id: 'GSM2', value: meanA }] },
    b: { id: req.b, label: label(req.b), n: 2, mean: meanB, samples: [{ id: 'GSM3', value: meanB }, { id: 'GSM4', value: meanB }] },
    difference: meanA - meanB, notes: [],
  };
}

function deferred() {
  let resolve;
  let reject;
  const promise = new Promise((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

// A fake API that records every call. Each method can be given a custom handler.
function fakeApi(overrides = {}) {
  const calls = [];
  const api = {
    calls,
    searchStudies: async (q) => {
      calls.push(['search', q]);
      return overrides.search ? overrides.search(q) : { studies: [{ ...STUDY }], skipped: 0, notes: [] };
    },
    getStudy: async (acc) => {
      calls.push(['study', acc]);
      return overrides.study ? overrides.study(acc) : { ...STUDY, accession: acc };
    },
    getProbes: async (acc, gene) => {
      calls.push(['probes', acc, gene]);
      return overrides.probes ? overrides.probes(acc, gene) : { probes: [{ id: '222433_at', gene }], skipped: 0, notes: [] };
    },
    compare: async (req, options) => {
      calls.push(['compare', { ...req }]);
      return overrides.compare ? overrides.compare(req, options) : compareResult(req);
    },
  };
  return api;
}

const settle = () => new Promise((r) => setTimeout(r, 0));

// ---------- question hints ----------

test('a question becomes editable topic words and gene hints, never a literal phrase', () => {
  const q = interpretQuestion('How does EGLN3 activity differ between kidney tumours and nearby normal tissue?');
  assert.deepEqual(q.genes, ['EGLN3']);
  assert.deepEqual(q.terms, ['kidney', 'tumours', 'normal', 'tissue']);
  assert.ok(!q.terms.join(' ').includes('how does'));
  assert.deepEqual(q.needs, []);
});

test('a plain "has this been studied" question needs no gene and asks for nothing else', () => {
  const q = interpretQuestion('Has exercise been studied in human muscle?');
  assert.deepEqual(q.genes, []);
  assert.deepEqual(q.terms, ['exercise', 'human', 'muscle']);
  assert.deepEqual(q.needs, []);
  // "treatment" names the topic in a discovery question. It is not what is being asked.
  assert.deepEqual(interpretQuestion('Has asthma treatment been studied?').needs, []);
});

test('survival, cause, diagnosis, treatment and personal questions are flagged and get an answerable offer', () => {
  const q = interpretQuestion('Does EGLN3 cause worse kidney cancer survival?');
  assert.deepEqual(q.needs.map((n) => n.kind).sort(), ['causality', 'survival']);
  assert.equal(q.offer, 'How does EGLN3 activity differ between groups in studies of kidney cancer?');
  assert.deepEqual(interpretQuestion('Should I take metformin?').needs.map((n) => n.kind).sort(), ['personal', 'treatment']);
  assert.equal(interpretQuestion('Should I take metformin?').offer, 'Has metformin been studied?');
  assert.ok(interpretQuestion('How is lupus diagnosed?').needs.some((n) => n.kind === 'diagnosis'));
  assert.ok(interpretQuestion('Do I have a high risk? My blood results look odd').needs.some((n) => n.kind === 'personal'));
});

test('a "has this been studied" question that asks whether a gene predicts survival is still flagged', () => {
  const q = interpretQuestion('Are there data showing whether EGFR predicts survival in lung cancer?');
  assert.deepEqual(q.needs.map((n) => n.kind), ['survival']);
  assert.deepEqual(q.genes, ['EGFR']);
  assert.deepEqual(q.terms, ['lung', 'cancer']);
  assert.equal(q.offer, 'How does EGFR activity differ between groups in studies of lung cancer?');
  // A topic that only names survival or treatment, with no outcome claim, is still discovery.
  assert.deepEqual(interpretQuestion('Has survival in lung cancer been studied?').needs, []);
  assert.deepEqual(interpretQuestion('Are there datasets about asthma treatment?').needs, []);
});

test('gene expression after a drug is an ordinary measurement question, not an efficacy claim', () => {
  for (const text of [
    'How does EGLN3 expression differ in cells after metformin exposure?',
    'What happens to VEGFA in mice given a drug?',
    'Does expression of TP53 change after treatment with cisplatin?',
  ]) {
    assert.deepEqual(interpretQuestion(text).needs, [], text);
  }
  assert.ok(interpretQuestion('Does metformin cure cancer?').needs.some((n) => n.kind === 'treatment'));
  assert.ok(interpretQuestion('What is the best treatment for asthma?').needs.some((n) => n.kind === 'treatment'));
});

test('a paired question is recognised, and an ordinary one is not', () => {
  const paired = interpretQuestion('what is the paired change in EGLN3 in GDS507?');
  assert.equal(paired.design, 'paired');
  assert.equal(paired.accession, 'GDS507');
  assert.deepEqual(paired.genes, ['EGLN3']);
  assert.deepEqual(paired.terms, []);
  assert.deepEqual(paired.needs, []);
  assert.equal(interpretQuestion('How does EGLN3 differ within the same patient?').design, 'paired');
  assert.equal(interpretQuestion(EXAMPLES[0].question).design, 'unpaired');
});

test('study IDs are read from the question and normalised', () => {
  assert.equal(interpretQuestion('What does gds 507 show for VEGFA?').accession, 'GDS507');
  assert.equal(normaliseAccession(' gds507 '), 'GDS507');
  assert.equal(normaliseAccession('GDS507; drop'), '');
  assert.equal(normaliseAccession(''), '');
});

test('a series ID is never treated as a dataset ID the service can open directly', () => {
  assert.equal(normaliseAccession(' gse1234 '), '', 'not openable as a dataset');
  assert.deepEqual(parseStudyId(' gse781 '), { kind: 'series', id: 'GSE781' });
  assert.deepEqual(parseStudyId('GDS507'), { kind: 'dataset', id: 'GDS507' });
  assert.deepEqual(parseStudyId('GSM1'), { kind: '', id: '' });
  assert.deepEqual(parseStudyId('GDS0'), { kind: '', id: '' });
  const q = interpretQuestion('What does GSE781 measure?');
  assert.equal(q.accession, '');
  assert.equal(q.series, 'GSE781');
});

test('ordinary all-caps words are not taken as gene symbols', () => {
  assert.deepEqual(interpretQuestion('Has DNA damage in HIV been studied?').genes, []);
  assert.deepEqual(interpretQuestion('What about gene tp53 in mice?').genes, ['tp53']);
});

test('old walkthrough links are sent to the walkthrough page', () => {
  for (const h of ['#start', '#find', '#know', '#whatif']) assert.equal(legacyRedirect(h), `lung.html${h}`);
  assert.equal(legacyRedirect('#main'), null);
  assert.equal(legacyRedirect(''), null);
});

// ---------- links and payloads ----------

test('research links must be public https addresses', () => {
  assert.equal(safeHref('https://pubmed.ncbi.nlm.nih.gov/123/'), 'https://pubmed.ncbi.nlm.nih.gov/123/');
  assert.equal(safeHref('ftp://ftp.ncbi.nlm.nih.gov/geo/x.gz'), 'https://ftp.ncbi.nlm.nih.gov/geo/x.gz');
  assert.equal(safeHref('http://www.ncbi.nlm.nih.gov/geo/'), 'https://www.ncbi.nlm.nih.gov/geo/');
  for (const bad of [
    'javascript:alert(1)', 'data:text/html,hi', 'http://example.org/', 'https://localhost/x', 'https://127.0.0.1/',
    'https://user:pw@doi.org/x', 'https://doi.org:8443/x', 'https://intranet/x', 'vbscript:x', '', null, 42, '/api/study',
  ]) {
    assert.equal(safeHref(bad), null, String(bad));
  }
});

test('unreadable study records are counted, never dropped silently', () => {
  const r = normaliseStudies({ studies: [{ accession: 'GDS1', title: 'A' }, { accession: '<script>' }, null] });
  assert.equal(r.studies.length, 1);
  assert.equal(r.skipped, 2);
  assert.throws(() => normaliseStudies({}), (e) => e instanceof ApiError && e.kind === 'invalid');
});

test('a study reply for a different accession is refused', () => {
  assert.throws(() => normaliseStudy({ ...STUDY, accession: 'GDS999' }, 'GDS507'), /different study/);
  const s = normaliseStudy({ ...STUDY, paperUrl: 'javascript:alert(1)' }, 'GDS507');
  assert.equal(s.paperUrl, null);
});

test('a comparison reply for different groups, gene or probe is refused', () => {
  const req = { accession: 'GDS507', gene: 'EGLN3', probe: '222433_at', a: 'tumor', b: 'normal' };
  const ok = compareResult(req);
  assert.equal(normaliseCompare(ok, req).difference, 3);
  assert.throws(() => normaliseCompare({ ...ok, a: { ...ok.a, id: 'normal' } }, req), /different groups/);
  assert.throws(() => normaliseCompare({ ...ok, gene: 'VEGFA' }, req), /different gene/);
  assert.throws(() => normaliseCompare({ ...ok, probe: 'other' }, req), /different probe/);
  assert.throws(() => normaliseCompare({ ...ok, difference: 'big' }, req), /could not read/);
  assert.throws(() => normaliseCompare({ ...ok, a: { ...ok.a, samples: [{ id: 'x', value: null }] } }, req), /could not read/);
});

function response(status, body) {
  return { ok: status >= 200 && status < 300, status, text: async () => body };
}

test('service errors keep their message and code, and are never a finding', async () => {
  const api = createApi(async () => response(502, JSON.stringify({ error: 'GEO did not answer.', code: 'upstream' })));
  await assert.rejects(api.searchStudies('x'), (e) => e.kind === 'server' && e.code === 'upstream' && e.status === 502 && e.message === 'GEO did not answer.');
  const info = describeError(new ApiError('server', 'GEO did not answer.', { code: 'upstream' }), 'search');
  assert.match(info.note, /not a result/);
  assert.match(info.note, /does not show that the topic, the gene or a difference is absent/);
});

test('the static preview and a stopped service are told apart', async () => {
  const staticServer = createApi(async () => response(404, '<!doctype html><title>404</title>'));
  await assert.rejects(staticServer.searchStudies('x'), (e) => e.kind === 'no-service');
  assert.equal(await staticServer.checkService(), 'no-service');
  const stopped = createApi(async () => {
    throw new TypeError('Failed to fetch');
  });
  await assert.rejects(stopped.getStudy('GDS507'), (e) => e.kind === 'offline');
  assert.equal(await stopped.checkService(), 'offline');
  const live = createApi(async () => response(400, JSON.stringify({ error: 'Empty query.' })));
  assert.equal(await live.checkService(), 'live');
});

test('requests use same-origin paths and encode every parameter', async () => {
  const urls = [];
  const api = createApi(async (url) => {
    urls.push(url);
    return response(200, JSON.stringify({ probes: [] }));
  });
  await api.getProbes('GDS507', 'A&B=c');
  assert.equal(urls[0], '/api/probes?accession=GDS507&gene=A%26B%3Dc');
});

// ---------- wording and figure ----------

test('the difference is described with the actual group names and direction', () => {
  const req = { accession: 'GDS507', gene: 'EGLN3', probe: 'p', a: 'tumor', b: 'normal' };
  const up = describeComparison(compareResult(req, { meanA: 5, meanB: 2 }));
  assert.equal(up.direction, 'a-higher');
  assert.equal(up.headline, 'EGLN3 readings are higher on average in tumor than in normal.');
  assert.match(up.formula, /average in “tumor” minus average in “normal” = 3\./);
  const down = describeComparison(compareResult(req, { meanA: -1, meanB: 2 }));
  assert.equal(down.headline, 'EGLN3 readings are higher on average in normal than in tumor.');
  assert.match(down.formula, /= −3\./);
  const same = describeComparison(compareResult(req, { meanA: 2, meanB: 2 }));
  assert.equal(same.direction, 'equal');
  for (const d of [up, down, same]) {
    assert.ok(!/significan|cause|patient|diagnos|log2|fold/i.test(`${d.headline} ${d.gap} ${d.scale}`));
    assert.match(d.caution, /says nothing about any person/);
  }
});

test('the figure draws bars from zero, so negative and zero means are honest', () => {
  const req = { accession: 'GDS507', gene: 'EGLN3', probe: 'p', a: 'tumor', b: 'normal' };
  const g = figureGeometry(compareResult(req, { meanA: -4, meanB: 0 }));
  const [a, b] = g.bars;
  assert.ok(a.negative);
  assert.ok(Math.abs(a.y - g.zeroY) < 1e-9, 'a negative bar hangs down from zero');
  assert.ok(a.height > 0);
  assert.equal(b.height, 0);
  assert.ok(g.min < -4 && g.max >= 0);
  const allZero = figureGeometry(compareResult(req, { meanA: 0, meanB: 0 }));
  for (const v of [allZero.min, allZero.max, allZero.zeroY, ...allZero.dots.map((d) => d.cy)]) assert.ok(Number.isFinite(v));
  // Taller bar means larger mean.
  const pos = figureGeometry(compareResult(req, { meanA: 10, meanB: 5 }));
  assert.ok(Math.abs(pos.bars[0].height - 2 * pos.bars[1].height) < 1e-9);
  assert.match(describeFigure(compareResult(req)), /does not show how likely the gap is to repeat/);
});

test('numbers are printed without false precision', () => {
  assert.equal(formatValue(3.14159), '3.142');
  assert.equal(formatValue(-0.5), '−0.5');
  assert.equal(formatValue(0), '0');
  assert.equal(formatValue(NaN), '—');
});

test('groups are offered together only within one factor', () => {
  assert.deepEqual(allowedGroups(STUDY.groups, 'tumor').map((g) => g.id), ['normal']);
  assert.deepEqual(allowedGroups(STUDY.groups, 'p1').map((g) => g.id), ['p2']);
  assert.equal(allowedGroups(STUDY.groups, '').length, 4);
  assert.deepEqual(suggestGroups(STUDY.groups, EXAMPLES[0].question), { a: 'tumor', b: 'normal' });
  assert.deepEqual(suggestGroups(STUDY.groups, 'normal kidney versus tumours'), { a: 'normal', b: 'tumor' });
  assert.equal(suggestGroups(STUDY.groups, 'Has kidney been studied?'), null);
});

// ---------- state transitions ----------

test('the runnable example opens GDS507, finds EGLN3, picks the named groups and compares them', async () => {
  const api = fakeApi();
  const c = createController({ api });
  await c.runExample('kidney');
  const s = c.getState();
  assert.equal(s.question, EXAMPLES[0].question);
  assert.deepEqual(api.calls.map((x) => x[0]), ['study', 'probes', 'compare']);
  assert.deepEqual(api.calls[2][1], { accession: 'GDS507', gene: 'EGLN3', probe: '222433_at', a: 'tumor', b: 'normal' });
  assert.ok(compareIsCurrent(s));
  assert.match(statusText(s), /Showing EGLN3 in GDS507: tumor and normal/);
});

test('switching between Daily and Nerdy keeps everything and fetches nothing', async () => {
  const api = fakeApi();
  const c = createController({ api });
  await c.runExample('kidney');
  const before = c.getState();
  const calls = api.calls.length;
  c.setMode('nerdy');
  const after = c.getState();
  assert.equal(after.mode, 'nerdy');
  assert.equal(api.calls.length, calls);
  for (const key of ['question', 'terms', 'gene', 'probe', 'a', 'b', 'search', 'study', 'probes', 'compare']) {
    assert.equal(after[key], before[key], key);
  }
  assert.equal(statusText(after), statusText(before));
  c.setMode('daily');
  c.setMode('nonsense');
  assert.equal(c.getState().mode, 'daily');
  assert.equal(c.getState().compare, before.compare);
});

test('switching mode during a request keeps the status and the pending request', async () => {
  const d = deferred();
  const api = fakeApi({ compare: () => d.promise });
  const c = createController({ api });
  const done = c.runExample('kidney');
  await settle();
  assert.equal(c.getState().compare.status, 'loading');
  const status = statusText(c.getState());
  c.setMode('nerdy');
  assert.equal(statusText(c.getState()), status);
  d.resolve(compareResult(c.getState().compare.request));
  await done;
  assert.equal(c.getState().compare.status, 'done');
  assert.equal(c.getState().mode, 'nerdy');
});

test('a reply for groups that were changed meanwhile is never shown', async () => {
  const pending = [];
  const api = fakeApi({
    compare: (req) => {
      const d = deferred();
      pending.push({ d, req });
      return d.promise;
    },
  });
  const c = createController({ api });
  c.runExample('kidney');
  await settle();
  assert.equal(pending.length, 1);
  const swapped = c.swapGroups();
  await settle();
  assert.equal(pending.length, 2);
  assert.deepEqual([pending[1].req.a, pending[1].req.b], ['normal', 'tumor']);
  // The superseded reply arrives last-but-one, and must be ignored.
  pending[0].d.resolve(compareResult(pending[0].req));
  await settle();
  assert.equal(c.getState().compare.status, 'loading');
  pending[1].d.resolve(compareResult(pending[1].req, { meanA: 2, meanB: 5 }));
  await swapped;
  const s = c.getState();
  assert.equal(s.compare.data.a.id, 'normal');
  assert.equal(s.compare.data.difference, -3);
  assert.ok(compareIsCurrent(s));
});

test('changing the featured groups cancels the companion comparisons and keeps the new result', async () => {
  const pending = [];
  let mainSignal;
  const api = fakeApi({
    compare: (req, { signal }) => {
      if (req.a !== 'tumor') return compareResult(req);
      if (req.gene === 'EGLN3') {
        mainSignal = signal;
        return compareResult(req);
      }
      const d = deferred();
      pending.push({ d, req, signal });
      return d.promise;
    },
  });
  const c = createController({ api });
  const featured = c.runFeatured();
  try {
    await settle();
    assert.deepEqual(pending.map(({ req }) => req.gene), ['ANGPTL4', 'NNMT']);
    assert.ok(mainSignal);
    assert.ok(pending.every(({ signal }) => signal === mainSignal && !signal.aborted));
    const before = api.calls.length;
    await c.swapGroups();
    assert.ok(mainSignal.aborted);
    assert.deepEqual(api.calls.slice(before), [
      ['compare', { accession: 'GDS507', gene: 'EGLN3', probe: '222433_at', a: 'normal', b: 'tumor' }],
    ]);
    const swapped = c.getState().compare;
    assert.ok(compareIsCurrent(c.getState()));
    for (const { d, req } of pending) d.resolve(compareResult(req));
    await featured;
    assert.equal(c.getState().compare, swapped);
  } finally {
    for (const { d, req } of pending) d.resolve(compareResult(req));
    await featured;
  }
});

test('a personal kidney-tumour question does not open the featured comparison', async () => {
  const api = fakeApi();
  const c = createController({ api });
  const asked = 'Which genes are more active in my kidney tumour?';
  c.setQuestion(asked);
  await c.submitQuestion();
  assert.equal(c.getState().asked, asked);
  assert.equal(c.getState().route, '');
  assert.equal(c.getState().compare.status, 'idle');
  assert.ok(api.calls.every(([action]) => action === 'search'));
});

test('an older search reply never replaces a newer one', async () => {
  const replies = {};
  const api = fakeApi({
    search: (q) => {
      replies[q] = deferred();
      return replies[q].promise;
    },
  });
  const c = createController({ api });
  c.setQuestion('Has sleep loss been studied in mice?');
  const first = c.submitQuestion();
  await settle();
  c.setTerms('sleep mice brain');
  const second = c.searchAgain();
  await settle();
  replies['sleep mice brain'].resolve({ studies: [{ ...STUDY, accession: 'GDS2' }], skipped: 0, notes: [] });
  await second;
  replies['sleep loss mice'].resolve({ studies: [{ ...STUDY, accession: 'GDS1' }], skipped: 0, notes: [] });
  await first;
  const s = c.getState();
  assert.equal(s.search.query, 'sleep mice brain');
  assert.equal(s.search.studies[0].accession, 'GDS2');
});

test('changing the question clears every result that came from the old one', async () => {
  const c = createController({ api: fakeApi() });
  await c.runExample('kidney');
  c.setQuestion('Has exercise been studied in human muscle?');
  const s = c.getState();
  for (const key of ['search', 'study', 'probes', 'compare']) assert.equal(s[key].status, 'idle', key);
  assert.equal(s.a, '');
  assert.equal(s.probe, '');
  assert.equal(s.submitted, false);
  assert.equal(compareRequest(s), null);
});

test('changing the gene clears the comparison but keeps the study', async () => {
  const c = createController({ api: fakeApi() });
  await c.runExample('kidney');
  c.setGene('VEGF');
  const s = c.getState();
  assert.equal(s.study.status, 'done');
  assert.equal(s.compare.status, 'idle');
  assert.equal(s.probes.status, 'idle');
  assert.equal(s.a, 'tumor');
});

test('clearing a group removes the comparison, and choosing it again recomputes', async () => {
  const api = fakeApi();
  const c = createController({ api });
  await c.runExample('kidney');
  await c.setGroup('b', '');
  assert.equal(c.getState().compare.status, 'idle');
  assert.equal(compareRequest(c.getState()), null);
  await c.setGroup('b', 'normal');
  assert.equal(c.getState().compare.status, 'done');
  assert.equal(api.calls.filter((x) => x[0] === 'compare').length, 2);
});

test('a group from a different factor cannot be paired', async () => {
  const api = fakeApi();
  const c = createController({ api });
  await c.runExample('kidney');
  await c.setGroup('a', 'p1');
  let s = c.getState();
  assert.equal(s.a, 'p1');
  assert.equal(s.b, '', 'the tumour/normal partner is dropped');
  assert.equal(s.compare.status, 'idle');
  await c.setGroup('b', 'tumor');
  s = c.getState();
  // The conflicting pair is disallowed. Nothing changes, and the visitor is told why.
  assert.equal(s.a, 'p1');
  assert.equal(s.b, '');
  assert.match(s.groupsNotice, /cannot be compared/);
  assert.match(statusText(s), /cannot be compared/);
  assert.equal(api.calls.filter((x) => x[0] === 'compare').length, 1);
  await c.setGroup('b', 'unknown-group');
  assert.equal(c.getState().b, '', 'a group the study does not list is ignored');
  await c.setGroup('b', 'p2');
  assert.equal(c.getState().b, 'p2');
  assert.equal(c.getState().groupsNotice, '');
  assert.equal(api.calls.filter((x) => x[0] === 'compare').length, 2);
});

// ---------- overlapping groups ----------

const OVERLAP_GROUPS = [
  { id: 'g1', factor: 'agent', label: 'drug', n: 3, overlaps: ['g3'] },
  { id: 'g2', factor: 'agent', label: 'control', n: 3, overlaps: [] },
  { id: 'g3', factor: 'agent', label: 'mixed', n: 2, overlaps: ['g1', 'g2'] },
];

test('groups of one factor that share samples are never offered or accepted together', async () => {
  assert.deepEqual(allowedGroups(OVERLAP_GROUPS, 'g1').map((g) => g.id), ['g2']);
  assert.deepEqual(allowedGroups(OVERLAP_GROUPS, 'g3').map((g) => g.id), [], 'the service lists overlaps from either side');
  assert.deepEqual(allowedGroups(OVERLAP_GROUPS, 'g2').map((g) => g.id), ['g1']);
  assert.equal(groupsArePair(OVERLAP_GROUPS, 'g1', 'g3'), false);
  assert.equal(groupsArePair(OVERLAP_GROUPS, 'g3', 'g1'), false);
  assert.equal(groupsArePair(OVERLAP_GROUPS, 'g1', 'g2'), true);
  assert.equal(hasComparablePair([OVERLAP_GROUPS[0], OVERLAP_GROUPS[2]]), false);
  // The question names both overlapping groups, yet no pair is suggested.
  assert.equal(suggestGroups([OVERLAP_GROUPS[0], OVERLAP_GROUPS[2]], 'drug versus mixed'), null);
  const s = normaliseStudy({ ...STUDY, groups: OVERLAP_GROUPS }, 'GDS507');
  assert.deepEqual(s.groups.map((g) => g.overlaps), [['g3'], [], ['g1', 'g2']]);
  const api = fakeApi({ study: (acc) => ({ ...STUDY, accession: acc, groups: OVERLAP_GROUPS }) });
  const c = createController({ api });
  await c.runExample('kidney');
  await c.setGroup('a', 'g1');
  await c.setGroup('b', 'g3');
  assert.equal(c.getState().b, '');
  assert.match(c.getState().groupsNotice, /share no samples/);
  assert.equal(api.calls.filter((x) => x[0] === 'compare').length, 0);
});

test('several probes for one gene are offered as a choice before anything is compared', async () => {
  const api = fakeApi({ probes: (acc, gene) => ({ probes: [{ id: 'p_1', gene }, { id: 'p_2', gene }], skipped: 0, notes: [] }) });
  const c = createController({ api });
  await c.runExample('kidney');
  let s = c.getState();
  assert.equal(s.probe, '');
  assert.equal(s.compare.status, 'idle');
  assert.match(statusText(s), /Found 2 measurements of EGLN3\. Choose one\./);
  await c.chooseProbe('p_2');
  s = c.getState();
  assert.equal(s.compare.data.probe, 'p_2');
  await c.chooseProbe('not-offered');
  assert.equal(c.getState().probe, 'p_2');
});

test('a gene the study does not measure is explained, not compared', async () => {
  const api = fakeApi({ probes: () => ({ probes: [], skipped: 0, notes: [] }) });
  const c = createController({ api });
  await c.runExample('kidney');
  const s = c.getState();
  assert.equal(s.compare.status, 'idle');
  assert.equal(statusText(s), 'No measurement named EGLN3 was found in GDS507.');
});

test('a failed comparison is an error state, never a result', async () => {
  const api = fakeApi({ compare: async () => { throw new ApiError('server', 'Groups overlap.', { code: 'overlap' }); } });
  const c = createController({ api });
  await c.runExample('kidney');
  const s = c.getState();
  assert.equal(s.compare.status, 'error');
  assert.equal(s.compare.data, null);
  assert.match(statusText(s), /not a result/);
  assert.equal(compareIsCurrent(s), false);
});

test('a question that needs other evidence holds before any request and offers a measurable question', async () => {
  const api = fakeApi();
  const c = createController({ api });
  const original = 'Does EGLN3 cause worse kidney cancer survival?';
  c.setQuestion(original);
  await c.submitQuestion();
  let s = c.getState();
  assert.equal(api.calls.length, 0);
  assert.ok(needsHold(s));
  assert.match(statusText(s), /asks about survival and cause|asks about cause and survival/);
  await c.useOffer();
  s = c.getState();
  // What was typed, what was asked and the narrower question are three separate things.
  assert.equal(s.question, original);
  assert.equal(s.asked, original);
  assert.equal(s.narrowed, 'How does EGLN3 activity differ between groups in studies of kidney cancer?');
  assert.equal(s.scope.genes[0], 'EGLN3');
  assert.equal(s.interpretation.text, original);
  assert.equal(needsHold(s), false);
  assert.deepEqual(api.calls[0], ['search', 'kidney cancer']);
  assert.equal(s.gene, 'EGLN3');
});

test('a survival question phrased as a data search is held, and the visitor can still see related studies', async () => {
  const api = fakeApi();
  const c = createController({ api });
  const original = 'Are there data showing whether EGFR predicts survival in lung cancer?';
  c.setQuestion(original);
  await c.submitQuestion();
  assert.equal(api.calls.length, 0);
  assert.ok(needsHold(c.getState()));
  await c.acknowledgeNeeds();
  const s = c.getState();
  assert.deepEqual(api.calls[0], ['search', 'lung cancer']);
  assert.equal(s.narrowed, '', 'no narrower question was chosen');
  assert.equal(s.asked, original);
  assert.equal(s.interpretation.needs[0].kind, 'survival');
});

test('accepting a narrower question keeps the visitor\'s own question, and typing again resets both', async () => {
  const c = createController({ api: fakeApi() });
  c.setQuestion('Does EGLN3 cause worse kidney cancer survival?');
  await c.submitQuestion();
  await c.useOffer();
  c.setQuestion('Has exercise been studied in human muscle?');
  const s = c.getState();
  assert.equal(s.narrowed, '');
  assert.equal(s.scope, null);
  assert.equal(s.asked, '');
});

test('a visitor can still look for related studies after being told what they cannot show', async () => {
  const api = fakeApi();
  const c = createController({ api });
  c.setQuestion('How is lupus diagnosed?');
  await c.submitQuestion();
  assert.equal(api.calls.length, 0);
  await c.acknowledgeNeeds();
  assert.equal(api.calls[0][0], 'search');
  assert.equal(c.getState().interpretation.needs[0].kind, 'diagnosis');
});

test('a non-cancer discovery question goes through ordinary search', async () => {
  const api = fakeApi();
  const c = createController({ api });
  await c.runExample('discovery');
  assert.deepEqual(api.calls, [['search', 'exercise human muscle']]);
  assert.match(statusText(c.getState()), /Found 1 study for “exercise human muscle”/);
});

test('a typed study ID skips the search, and a bad one is refused before any request', async () => {
  const api = fakeApi();
  const c = createController({ api });
  c.setQuestion('Kidney tumours');
  await c.submitQuestion();
  c.setAccession('not an id');
  await c.searchAgain();
  assert.equal(c.getState().study.status, 'idle');
  assert.match(c.getState().notice, /GDS507/);
  c.setAccession('gds507');
  await c.searchAgain();
  assert.equal(c.getState().study.data.accession, 'GDS507');
  assert.deepEqual(api.calls.at(-1), ['study', 'GDS507']);
});

test('empty search words ask for topic words instead of searching', async () => {
  const api = fakeApi();
  const c = createController({ api });
  c.setQuestion('Has this been studied?');
  await c.submitQuestion();
  assert.equal(api.calls.length, 0);
  assert.match(statusText(c.getState()), /topic words/);
});

test('"How long can people be healthy without sleeping?" is held as a health-duration question, then searches once for sleep deprivation', async () => {
  const api = fakeApi();
  const c = createController({ api });
  const original = 'How long can people be healthy without sleeping?';
  c.setQuestion(original);
  await c.submitQuestion();
  assert.equal(api.calls.length, 0, 'nothing is fetched before the offer is used');
  let s = c.getState();
  assert.ok(needsHold(s));
  assert.deepEqual(s.interpretation.needs.map((n) => n.kind), ['health_duration']);
  assert.equal(s.interpretation.offer, 'Has sleep deprivation been studied?');
  await c.useOffer();
  s = c.getState();
  assert.deepEqual(api.calls, [['search', 'sleep deprivation']]);
  assert.equal(s.asked, original);
  assert.equal(s.question, original);
  assert.equal(s.interpretation.text, original);
  assert.deepEqual(s.interpretation.genes, []);
  assert.equal(needsHold(s), false);
  assert.equal(s.compare.status, 'idle', 'no comparison is made');
  assert.equal(compareRequest(s), null);
  assert.deepEqual(interpretQuestion('How long is it safe to fast?').needs.map((n) => n.kind), ['health_duration']);
  // Ordinary discovery and measurement questions get no new guardrail.
  assert.deepEqual(interpretQuestion('Has sleep deprivation been studied in human muscle?').needs, []);
  assert.deepEqual(interpretQuestion('How does EGLN3 activity differ between kidney tumours and nearby normal tissue?').needs, []);
  // An ordinary sleep-loss question keeps the visitor's words, and a qualified duration question keeps its disease.
  assert.deepEqual(interpretQuestion('Has sleep loss been studied?').terms, ['sleep', 'loss']);
  assert.ok(interpretQuestion('How long can people with asthma stay healthy without sleeping?').terms.includes('asthma'));
});

// ---------- the page ----------

const html = read('index.html');
const explore = read('js/explore.js');

test('the main page offers a clearly labelled Daily / Nerdy switch', () => {
  assert.match(html, /<fieldset class="mode-switch" id="mode-switch">\s*<legend>View<\/legend>/);
  assert.match(html, /<input type="radio" name="mode" value="daily" checked> <span>Daily<\/span>/);
  assert.match(html, /<input type="radio" name="mode" value="nerdy"> <span>Nerdy<\/span>/);
  assert.match(html, /<body class="explore[^"]*"[^>]*data-mode="daily">/);
  const css = read('styles.css');
  assert.match(css, /body\[data-mode="daily"\] \.nerdy-only \{ display: none !important; \}/);
  assert.match(css, /body\[data-mode="nerdy"\] \.daily-only \{ display: none !important; \}/);
});

// The ask section holds the Grill Me section, itself a <section>, so it is cut by comment markers.
const askSection = html.slice(html.indexOf('<section class="ask"'), html.indexOf('<!-- One status line'));

test('the first view is one question box with the Grill Me rows apart from it, and three specimen links', () => {
  const ask = askSection;
  const form = ask.match(/<form id="ask-form"[\s\S]*?<\/form>/)[0];
  assert.equal((form.match(/<input\b/g) || []).length, 1, 'the question form holds one text box');
  assert.equal((form.match(/type="radio"/g) || []).length, 0);
  assert.match(form, /<label for="question" class="field-label">Your question<\/label>/);
  // The Grill Me rows sit in a native dialog after the Check form. The Scope bar below the form has no inputs.
  const grill = ask.match(/<dialog class="grill nerdy-only" id="grill"[\s\S]*?<\/dialog>/)[0];
  assert.ok(ask.indexOf(form) < ask.indexOf(grill));
  assert.equal((grill.match(/<input type="radio"/g) || []).length, 10);
  assert.equal((grill.match(/<input /g) || []).length, 10, 'only radios');
  assert.ok(!grill.includes('<form'));
  assert.equal((ask.match(/<input\b/g) || []).length, 11, 'one text box and ten Grill Me radios');
  // Three specimen links: the featured question, the saved lung route and the discovery example.
  assert.match(ask, /data-featured>Which genes are more active in kidney tumours\?<\/button>/);
  assert.match(ask, /href="lung\.html"/);
  assert.match(ask, /data-example="discovery">/);
  // The optional direct kidney route is kept, but it is not one of the three specimen links.
  assert.equal((html.match(/data-example="kidney"/g) || []).length, 1);
  assert.match(ask, /published GEO gene-expression datasets, and only where comparable measured values are available/);
  for (const id of ['step-search', 'step-studies', 'step-study', 'step-result']) {
    assert.match(html, new RegExp(`<section class="step" id="${id}"[^>]*hidden>`), id);
  }
  assert.ok(!/badge|spinner|chat-bubble/i.test(html));
});

test('the status line is mounted from load and never hidden, and the package and copy messages have their own live regions', () => {
  assert.match(html, /<p id="status" class="status-line" role="status" aria-live="polite"><\/p>/);
  assert.match(html, /<p id="package-status" class="status-line nerdy-only" role="status" aria-live="polite"><\/p>/);
  assert.match(html, /<p id="copy-status" class="hint" role="status" aria-live="polite"><\/p>/);
  assert.equal((html.match(/aria-live/g) || []).length, 3, 'status, package-status and copy-status, and nothing else');
  // A live element is never hidden by attribute. The copy region sits inside the package step, which is hidden until a comparison exists.
  for (const id of ['status', 'package-status', 'copy-status']) {
    assert.ok(!new RegExp(`<[^>]*id="${id}"[^>]*\\bhidden\\b`).test(html), id);
    assert.ok(!new RegExp(`\\$\\('${id}'\\)\\.hidden`).test(explore), id);
  }
  assert.ok(html.indexOf('id="step-package"') < html.indexOf('id="copy-status"'));
  assert.match(explore, /\$\('status'\)\.textContent = status/);
  assert.match(explore, /if \(\$\('status'\)\.textContent !== status\)/, 'assigned only when it differs, so a view switch never re-announces it');
  // The page status line is never written by the package or copy code.
  assert.ok(!/\$\('status'\)\.textContent = (?!status)/.test(explore));
});

test('the static preview explains how to start the live app', () => {
  const note = html.match(/<section class="service-note boot-note"[\s\S]*?<\/section>/)[0];
  assert.match(note, /python3 workbench\/server\.py --port 8767/);
  assert.match(note, /href="http:\/\/127\.0\.0\.1:8767\/"/);
  assert.match(note, /href="lung\.html"/);
});

test('research text is written with textContent and links only after a scheme check', () => {
  assert.ok(!/innerHTML|insertAdjacentHTML|outerHTML|document\.write/.test(explore));
  assert.match(explore, /rel: 'noopener noreferrer'/);
  assert.match(explore, /' \(opens in a new tab\)'/);
  // Every link the explorer builds goes through sourceLink, which receives safeHref output only.
  assert.equal((explore.match(/el\('a'/g) || []).length, 1);
  assert.ok(!/fetch\(/.test(explore), 'only api.js talks to the network');
});

test('scrollable tables in the explorer are keyboard reachable and named', () => {
  const regions = explore.match(/class: 'table-scroll', attrs: \{[^}]*\}/g) || [];
  assert.equal(regions.length, 4, 'groups, matched pairs, samples and gene averages');
  for (const r of regions) {
    assert.match(r, /role: 'region'/);
    assert.match(r, /tabindex: '0'/);
    assert.match(r, /aria-label/);
  }
});

test('mode changes only toggle visibility, so nothing is refetched or redrawn', () => {
  const handler = explore.match(/input\.addEventListener\('change', \(\) => \{[\s\S]*?\n {4}\}\);/)[0];
  assert.match(handler, /controller\.setMode\(input\.value\)/);
  assert.ok(!/api\.|search|retry/.test(handler));
});

// ---------- paper context, paired results and series IDs ----------

const PAPER = {
  status: 'available', title: 'Gene expression in renal clear cell carcinoma', year: 2005, source: 'Cancer Res', pmid: '15000001',
  url: 'https://pubmed.ncbi.nlm.nih.gov/15000001/', excerpt: 'We profiled tumours and matched normal kidney.', excerptSection: 'RESULTS',
  message: 'Short quotation from the abstract as published in PubMed (PMID 15000001).',
  note: 'Published context, taken from PubMed. The selected comparison was computed by this app.',
};

test('the retrieved paper is read from citation or publication, and the fixed service note is not carried over', () => {
  for (const key of ['citation', 'publication']) {
    const p = normalisePublication({ [key]: PAPER });
    assert.equal(p.status, 'available');
    assert.equal(p.title, PAPER.title);
    assert.equal(p.year, 2005);
    assert.equal(p.pmid, '15000001');
    assert.equal(p.url, PAPER.url);
    assert.equal(p.excerpt, PAPER.excerpt);
    assert.equal(p.excerptSection, 'RESULTS');
    assert.ok(!('note' in p), 'the page words the provenance itself');
  }
  assert.equal(normalisePublication({}), null);
  assert.equal(normalisePublication({ citation: 'text' }), null);
  // An excerpt is kept only when the service says the abstract text is available.
  assert.equal(normalisePublication({ citation: { ...PAPER, status: 'no_abstract' } }).excerpt, '');
  assert.equal(normalisePublication({ citation: { ...PAPER, status: 'no_short_excerpt' } }).status, 'no_short_excerpt');
  assert.equal(normalisePublication({ citation: { ...PAPER, status: 'surprise' } }).status, 'unavailable');
  assert.equal(normalisePublication({ citation: { ...PAPER, title: '' } }).status, 'unavailable');
  assert.equal(normalisePublication({ citation: { ...PAPER, url: 'javascript:alert(1)' } }).url, null);
  assert.equal(normalisePublication({ citation: { ...PAPER, pmid: '12x' } }).pmid, '');
  assert.equal(normalisePublication({ publication: PAPER, citation: { ...PAPER, title: 'Other' } }).title, PAPER.title);
});

test('a study keeps its verified and unverified papers, and a measurement stays usable without any paper detail', () => {
  const s = normaliseStudy({
    ...STUDY,
    citation: PAPER,
    pubmedIds: ['15000001', '15000002'],
    papers: [{ pmid: '15000001', url: PAPER.url, primary: true }, { pmid: '15000002', url: 'https://pubmed.ncbi.nlm.nih.gov/15000002/' }, { pmid: 'bad' }],
    unverifiedPapers: [{ pmid: '15000009', url: 'https://pubmed.ncbi.nlm.nih.gov/15000009/' }],
    omittedGroups: 2,
  }, 'GDS507');
  assert.equal(s.publication.title, PAPER.title);
  assert.deepEqual(s.papers.map((p) => [p.pmid, p.primary]), [['15000001', true], ['15000002', false]]);
  assert.deepEqual(s.unverifiedPapers.map((p) => p.pmid), ['15000009']);
  assert.equal(s.skippedGroups, 2);
  const bare = normaliseStudy({ ...STUDY }, 'GDS507');
  assert.equal(bare.publication, null);
  assert.deepEqual(bare.papers, []);
  assert.equal(bare.groups.length, 4, 'the groups are still usable');
});

test('a fixed service sentence about what the authors did not report is never shown', () => {
  const s = normaliseStudy({ ...STUDY, note: 'The authors did NOT report this reanalysis.', notes: ['Groups are the deposit\'s own sample subsets.'] }, 'GDS507');
  assert.deepEqual(s.notes, ['Groups are the deposit\'s own sample subsets.']);
  const c = normaliseCompare({ ...compareResult({ accession: 'GDS507', gene: 'EGLN3', probe: 'p', a: 'tumor', b: 'normal' }), note: 'Not reported by the authors.' });
  assert.deepEqual(c.notes, []);
});

test('a comparison keeps units, value type, other factors and what n means', () => {
  const req = { accession: 'GDS507', gene: 'EGLN3', probe: 'p', a: 'tumor', b: 'normal' };
  const c = normaliseCompare({
    ...compareResult(req), citation: PAPER, valueType: 'value', units: 'deposited array signal', unitsNote: 'Not a physical unit.',
    selectedFactor: 'disease state', otherFactors: ['individual', 'time'], nMeaning: 'n counts deposited array measurements.',
    papers: [{ pmid: '15000001', url: PAPER.url, primary: true }],
  }, req);
  assert.equal(c.publication.excerpt, PAPER.excerpt);
  assert.deepEqual(c.otherFactors, ['individual', 'time']);
  assert.equal(c.valueType, 'value');
  assert.equal(c.design, 'unpaired');
  assert.equal(c.paired, null);
  const w = describeComparison(c);
  assert.match(w.scale, /deposited array signal/);
  assert.match(w.scale, /GEO describes them as “value”/);
  assert.match(w.nMeaning, /not a number of people/);
  assert.ok(!/individual|time/.test(w.factorsDaily), 'Daily does not list the names');
  assert.match(w.factorsDaily, /not adjusted for/);
  assert.match(w.factorsNerdy, /disease state/);
  assert.match(w.factorsNerdy, /individual, time/);
  assert.equal(w.title, 'Observed group averages');
  assert.match(w.caution, /not adjusted/);
  const none = describeComparison(compareResult(req));
  assert.equal(none.factorsDaily, '');
});

function pairedResult(req) {
  const base = compareResult(req, { meanA: 5, meanB: 2 });
  const pair = (individual, a, b, av, bv) => ({ individual, subset: individual, a: { id: a, value: av }, b: { id: b, value: bv }, difference: av - bv });
  return {
    ...base, design: 'paired', difference: 3, statistic: 'paired comparison',
    paired: {
      factor: 'individual', nPairs: 2, meanOfPairedDifferences: 3, unpairedA: [], unpairedB: [], unusableIndividualSubsets: 0,
      pairs: [pair('patient 1', 'GSM1', 'GSM3', 5, 2), pair('patient 2', 'GSM2', 'GSM4', 5, 2)],
    },
  };
}

test('a paired reply is accepted only for a paired request, and only with consistent pairs', () => {
  const ordinary = { accession: 'GDS507', gene: 'EGLN3', probe: 'p', a: 'tumor', b: 'normal' };
  const paired = { ...ordinary, design: 'paired' };
  const ok = normaliseCompare(pairedResult(paired), paired);
  assert.equal(ok.design, 'paired');
  assert.equal(ok.paired.nPairs, 2);
  assert.equal(ok.paired.pairs[0].individual, 'patient 1');
  // Ordinary means are never accepted as the answer to a paired request, or the reverse.
  assert.throws(() => normaliseCompare(compareResult(paired), paired), /different kind of comparison/);
  assert.throws(() => normaliseCompare(pairedResult(ordinary), ordinary), /different kind of comparison/);
  // A paired claim needs its pairs, and its number must agree with them.
  assert.throws(() => normaliseCompare({ ...pairedResult(paired), paired: undefined }, paired), /could not read/);
  assert.throws(() => normaliseCompare({ ...pairedResult(paired), difference: 4 }, paired), /could not read/);
  assert.throws(() => normaliseCompare({ ...pairedResult(paired), design: 'other' }, paired), /could not read/);
  const w = describeComparison(ok);
  assert.equal(w.title, 'Paired change');
  assert.match(w.headline, /^Across 2 matched pairs, EGLN3 readings are higher on average in tumor than in the matched normal sample/);
  assert.match(w.formula, /Paired difference = average of the 2 differences/);
  assert.match(w.design, /Paired result/);
  assert.equal(describeComparison(compareResult(ordinary)).paired, false);
});

test('the paired design is sent to the service only for a paired request', async () => {
  const urls = [];
  const api = createApi(async (url) => {
    urls.push(url);
    return response(200, JSON.stringify(url.includes('design=paired')
      ? pairedResult({ accession: 'GDS507', gene: 'EGLN3', probe: 'p', a: 'tumor', b: 'normal' })
      : compareResult({ accession: 'GDS507', gene: 'EGLN3', probe: 'p', a: 'tumor', b: 'normal' })));
  });
  const base = { accession: 'GDS507', gene: 'EGLN3', probe: 'p', a: 'tumor', b: 'normal' };
  await api.compare(base);
  await api.compare({ ...base, design: 'paired' });
  assert.ok(!urls[0].includes('design'));
  assert.match(urls[1], /&design=paired$/);
});

test('a paired question is answered as a paired request, never as ordinary means', async () => {
  const api = fakeApi({ compare: (req) => (req.design === 'paired' ? pairedResult(req) : compareResult(req)) });
  const c = createController({ api });
  const asked = 'what is the paired change in EGLN3 in GDS507?';
  c.setQuestion(asked);
  await c.submitQuestion();
  assert.equal(c.getState().design, 'paired');
  assert.equal(c.getState().compare.status, 'idle', 'no groups are guessed');
  await c.setGroup('a', 'tumor');
  await c.setGroup('b', 'normal');
  const s = c.getState();
  assert.equal(s.compare.request.design, 'paired');
  assert.equal(s.compare.data.design, 'paired');
  assert.ok(compareIsCurrent(s));
  assert.match(statusText(s), /matched pairs/);
  assert.equal(designWasChanged(s), false);
  assert.deepEqual(api.calls.filter((x) => x[0] === 'compare').map((x) => x[1].design), ['paired']);
});

test('when pairs are not available the visitor chooses a different analysis, and their question is kept', async () => {
  const api = fakeApi({
    compare: (req) => {
      if (req.design === 'paired') throw new ApiError('server', 'This deposit does not label matched individuals.', { code: 'not_paired', status: 422 });
      return compareResult(req);
    },
  });
  const c = createController({ api });
  const asked = 'what is the paired change in EGLN3 in GDS507?';
  c.setQuestion(asked);
  await c.submitQuestion();
  await c.setGroup('a', 'tumor');
  await c.setGroup('b', 'normal');
  let s = c.getState();
  assert.equal(s.compare.status, 'error');
  assert.equal(s.compare.data, null, 'ordinary means were not shown as the answer');
  await c.setDesign('unpaired');
  s = c.getState();
  assert.equal(s.compare.status, 'done');
  assert.equal(s.compare.data.design, 'unpaired');
  assert.equal(s.asked, asked);
  assert.equal(s.question, asked);
  assert.ok(designWasChanged(s), 'the page can say the analysis differs from what was asked');
  await c.setDesign('nonsense');
  assert.equal(c.getState().design, 'unpaired');
});

test('a series ID is searched for datasets, never opened as if it were a dataset', async () => {
  const api = fakeApi({ search: () => ({ studies: [{ ...STUDY, accession: 'GDS1', seriesAccession: 'GSE781' }, { ...STUDY, accession: 'GDS2', seriesAccession: 'GSE9' }], skipped: 0, notes: [] }) });
  const c = createController({ api });
  c.setQuestion('What does GSE781 measure?');
  await c.submitQuestion();
  assert.deepEqual(api.calls, [['search', 'GSE781']]);
  const s = c.getState();
  assert.equal(s.search.series, 'GSE781');
  assert.equal(s.study.status, 'idle');
  assert.match(statusText(s), /Found 1 dataset built from GSE781/);
  c.setAccession('gse55');
  await c.searchAgain();
  assert.deepEqual(api.calls.at(-1), ['search', 'GSE55']);
  assert.ok(!api.calls.some((x) => x[0] === 'study'));
  assert.match(statusText(c.getState()), /No curated dataset built from GSE55 was found/);
});

test('search results keep the service\'s totals, omissions and unsupported reasons', () => {
  const r = normaliseStudies({
    studies: [
      { accession: 'GDS1', title: 'A', pubmedIds: ['11'], analysisSupported: false, unsupportedReason: 'Sequencing assay.', seriesAccession: 'GSE5', assay: 'Expression profiling by high throughput sequencing' },
      { accession: 'GDS2', title: 'B', analysisSupported: true },
    ],
    total: 214, returned: 2, omitted: { noPaper: 3, notCuratedDataset: 1, unreadable: 0 }, refine: true, message: 'Showing the first 30 of 214.',
  });
  assert.equal(r.info.total, 214);
  assert.deepEqual(r.info.omitted, { noPaper: 3, notCuratedDataset: 1, unreadable: 0 });
  assert.equal(r.info.refine, true);
  assert.equal(r.studies[0].analysisSupported, false);
  assert.equal(r.studies[0].unsupportedReason, 'Sequencing assay.');
  assert.equal(r.studies[0].seriesAccession, 'GSE5');
  assert.equal(r.studies[1].analysisSupported, true);
  assert.equal(normaliseStudies({ studies: [] }).info.total, null);
});

test('the service check does not need a data request and tells the static preview from a live service', async () => {
  const urls = [];
  const live = createApi(async (url) => {
    urls.push(url);
    return response(400, JSON.stringify({ error: 'Enter a search.', code: 'bad_parameter' }));
  });
  assert.equal(await live.checkService(), 'live');
  assert.equal(urls[0], '/api/studies?q=');
});

// ---------- Grill Me: the controller side ----------

const BROAD_ROWS = { organism: 'unknown', context: 'unknown', claim: 'unknown' };

// A fake API that also records the options each search was sent with.
function searchRecordingApi() {
  const api = fakeApi();
  api.searches = [];
  const plain = api.searchStudies;
  api.searchStudies = async (q, options) => {
    api.searches.push({ q, organism: options?.organism });
    return plain(q);
  };
  return api;
}

test('the Grill Me rows start broad, accept only listed answers and change nothing else', () => {
  const seen = [];
  const c = createController({ api: fakeApi(), onChange: (s) => seen.push(s) });
  assert.deepEqual(c.getState().grill, BROAD_ROWS);
  assert.deepEqual(c.getState().grillAtRun, BROAD_ROWS);
  assert.deepEqual(GRILL_VALUES, {
    organism: ['human', 'mouse', 'unknown'], context: ['tissue', 'cell_line', 'unknown'], claim: ['expression', 'survival', 'causation', 'unknown'],
  });
  c.setGrill('organism', 'mouse');
  assert.equal(c.getState().grill.organism, 'mouse');
  assert.equal(seen.length, 1);
  // Unknown fields, unlisted values and a repeated answer are ignored without a state change.
  for (const [field, value] of [['organism', 'rat'], ['species', 'human'], ['claim', 'cure'], ['organism', 'mouse'], ['context', undefined]]) {
    c.setGrill(field, value);
  }
  assert.equal(seen.length, 1);
  assert.deepEqual(c.getState().grill, { ...BROAD_ROWS, organism: 'mouse' });
  assert.deepEqual(c.getState().grillAtRun, BROAD_ROWS, 'the rows apply to the next question, not to the current state');
});

test('a Daily question runs broad, a Nerdy question runs with the rows, and a later row change never alters a result', async () => {
  const api = fakeApi();
  const c = createController({ api });
  c.setGrill('organism', 'human');
  c.setGrill('context', 'tissue');
  c.setQuestion('Has sleep loss been studied?');
  await c.submitQuestion();
  assert.deepEqual(c.getState().grillAtRun, BROAD_ROWS, 'Daily ignores the rows');
  assert.deepEqual(api.calls, [['search', 'sleep loss']]);

  c.setMode('nerdy');
  await c.submitQuestion();
  assert.deepEqual(c.getState().grillAtRun, { organism: 'human', context: 'tissue', claim: 'unknown' });
  assert.deepEqual(api.calls.at(-1), ['search', 'sleep loss tissue']);

  const done = c.getState();
  const calls = api.calls.length;
  c.setGrill('claim', 'survival');
  c.setGrill('organism', 'mouse');
  const after = c.getState();
  assert.equal(api.calls.length, calls);
  for (const key of ['search', 'study', 'probes', 'compare', 'interpretation', 'asked', 'terms', 'grillAtRun']) assert.equal(after[key], done[key], key);
  assert.equal(statusText(after), statusText(done));

  // Typing a new question forgets what the old one ran with.
  c.setQuestion('Has exercise been studied in human muscle?');
  assert.deepEqual(c.getState().grillAtRun, BROAD_ROWS);
  assert.deepEqual(c.getState().searchContext, { organism: '', word: '' });
});

test('Human and Mouse become the organism option of the search, and Tissue and Cell line become one visible search word', async () => {
  const api = searchRecordingApi();
  const c = createController({ api });
  c.setMode('nerdy');
  c.setGrill('organism', 'human');
  c.setGrill('context', 'tissue');
  c.setQuestion('Has sleep loss been studied?');
  await c.submitQuestion();
  assert.deepEqual(api.searches.at(-1), { q: 'sleep loss tissue', organism: 'human' });
  assert.deepEqual(c.getState().searchContext, { organism: 'human', word: 'tissue' });
  assert.equal(c.getState().terms, 'sleep loss', 'the editable words are the visitor\u2019s own');

  c.setGrill('organism', 'mouse');
  c.setGrill('context', 'cell_line');
  await c.submitQuestion();
  assert.deepEqual(api.searches.at(-1), { q: 'sleep loss cell line', organism: 'mouse' });

  // A context word already in the typed words is not added twice, and "I don't know" narrows nothing.
  c.setQuestion('Has sleep loss in tissue been studied?');
  c.setGrill('context', 'tissue');
  c.setGrill('organism', 'unknown');
  await c.submitQuestion();
  assert.deepEqual(api.searches.at(-1), { q: 'sleep loss tissue', organism: undefined });
  assert.deepEqual(c.getState().searchContext, { organism: '', word: '' });
  // A series search never uses the rows.
  c.setGrill('organism', 'human');
  c.setQuestion('What does GSE781 measure?');
  await c.submitQuestion();
  assert.deepEqual(api.searches.at(-1), { q: 'GSE781', organism: undefined });
});

test('Survival and Causation hold a neutral question before any request, and nothing else removes or adds a hold', async () => {
  for (const [claim, kind] of [['survival', 'survival'], ['causation', 'causality']]) {
    const api = fakeApi();
    const c = createController({ api });
    c.setMode('nerdy');
    c.setGrill('claim', claim);
    c.setQuestion('Has exercise been studied in human muscle?');
    await c.submitQuestion();
    const s = c.getState();
    assert.equal(api.calls.length, 0, `${claim}: nothing fetched`);
    assert.ok(needsHold(s));
    assert.deepEqual(s.interpretation.needs.map((n) => [n.kind, n.source]), [[kind, 'choice']]);
    assert.ok(s.interpretation.offer, 'a narrower question is still offered');
  }
  // Expression and "I don't know" add nothing, and neither lifts a hold the question's own words raised.
  for (const claim of ['expression', 'unknown']) {
    const api = fakeApi();
    const c = createController({ api });
    c.setMode('nerdy');
    c.setGrill('claim', claim);
    c.setQuestion('Has exercise been studied in human muscle?');
    await c.submitQuestion();
    assert.equal(needsHold(c.getState()), false, claim);
    assert.equal(api.calls.length, 1);
    c.setQuestion('Does EGFR predict survival in lung cancer?');
    await c.submitQuestion();
    assert.ok(needsHold(c.getState()), `${claim} lifts nothing`);
    assert.deepEqual(c.getState().interpretation.needs.map((n) => n.source), [undefined]);
  }
  // A claim never doubles a need the words already raised, and never touches a missing question.
  const raised = interpretQuestion('Does EGFR predict survival in lung cancer?');
  assert.equal(applyClaim(raised, 'survival'), raised);
  assert.deepEqual(applyClaim(raised, 'causation').needs.map((n) => n.kind), ['survival', 'causality']);
  assert.equal(applyClaim(null, 'survival'), null);
  assert.equal(applyClaim(raised, 'expression'), raised);
});

test('the worked kidney route and a typed study ID are never held by a Grill Me row', async () => {
  const api = fakeApi();
  const c = createController({ api });
  c.setMode('nerdy');
  c.setGrill('claim', 'survival');
  c.setGrill('organism', 'mouse');
  await c.runExample('kidney');
  let s = c.getState();
  assert.equal(needsHold(s), false);
  assert.deepEqual(s.interpretation.needs, [], 'a direct route is not given a guardrail it did not ask for');
  assert.deepEqual(api.calls.map((x) => x[0]), ['study', 'probes', 'compare']);
  assert.ok(compareIsCurrent(s));
  assert.deepEqual(s.grillAtRun, { organism: 'mouse', context: 'unknown', claim: 'survival' });
  // A study ID in the question is opened directly, with no search that could carry the organism.
  c.setQuestion('How does EGLN3 differ between tumor and normal in GDS507?');
  c.setGrill('claim', 'unknown');
  await c.submitQuestion();
  s = c.getState();
  assert.deepEqual(api.calls.slice(3).map((x) => x[0]), ['study', 'probes', 'compare']);
  assert.ok(!api.calls.some((x) => x[0] === 'search'));
  assert.equal(s.study.data.accession, 'GDS507');
});
