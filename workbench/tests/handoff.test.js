// Offline tests for js/handoff.js: the request a package is built from, when a package is still
// current, a package session that must discard late replies, and the standalone importer.
//
// No network and no browser. The service is a fake `fetchFn`. Files the visitor selects are small
// fake objects with the parts of the File interface that the importer uses. The importer's output
// is drawn into a tiny fake DOM, so a test can look at every element and attribute it creates.
//
// The manifest below uses the fields that js/handoff.js reads from the engine's schema 1.0
// handoff.json: `schema_version`, `outputs` (a list of rows, or an object keyed by path),
// `checks` (counts or lists of `errors` and `warnings`) and `sources.access_log`. The engine
// itself is not in this repository, so these are fixtures shaped like what the reader accepts,
// not a copy of a real engine file.

import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';

import { ApiError } from '../js/api.js';
import { createController } from '../js/controller.js';
import {
  HANDOFF_SCHEMA, MAX_IMPORT_BYTES, createPackageSession, handoffIsCurrent, handoffKey, handoffRequest,
  importFile, importFolder, mountImporter, renderPackage,
} from '../js/handoff.js';

const tick = () => new Promise((r) => setImmediate(r));
const sha256 = (text) => createHash('sha256').update(text).digest('hex');

// ---------- a comparison made by the real controller, with a fake API ----------

const SHA = 'd'.repeat(64);
const OTHER_SHA = 'e'.repeat(64);
const GROUPS = [
  { id: 'tumor', factor: 'disease state', label: 'tumor', n: 2, overlaps: [] },
  { id: 'normal', factor: 'disease state', label: 'normal', n: 2, overlaps: [] },
];

function fakeApi(data = { sha: SHA }) {
  return {
    searchStudies: async () => ({ studies: [], skipped: 0, notes: [] }),
    getStudy: async (accession) => ({ accession, title: 'Renal clear cell carcinoma (synthetic)', groups: GROUPS, sha256: data.sha, notes: [] }),
    getProbes: async (_accession, gene) => ({ probes: [{ id: '222433_at', gene }], skipped: 0, notes: [] }),
    compare: async (request) => ({
      accession: request.accession, gene: request.gene, probe: request.probe, sha256: data.sha, design: 'unpaired',
      a: { id: request.a, label: request.a, samples: [{ id: 'GSM1', value: 5 }] }, b: { id: request.b, label: request.b, samples: [{ id: 'GSM2', value: 2 }] },
      difference: 3, notes: [],
    }),
  };
}

// The worked kidney comparison, run in Nerdy with the given Grill Me rows. The package session is
// wired to every state change, as the page does it.
async function makeWorld({ rows = {}, fetchFn, data = { sha: SHA } } = {}) {
  let session = null;
  const c = createController({ api: fakeApi(data), onChange: (state) => session?.sync(state) });
  c.setMode('nerdy');
  for (const [field, value] of Object.entries(rows)) c.setGrill(field, value);
  await c.runExample('kidney');
  session = createPackageSession({ fetchFn, getState: c.getState });
  return { c, session, data };
}

const ROWS = { organism: 'human', context: 'tissue', claim: 'expression' };

// ---------- service replies and a transport that answers when the test says so ----------

const SCRIPT_TEXT = '# Purpose: Build the sample table.\n# Inputs: 00_inputs/sample_values.tsv\n# Outputs: 02_tables/samples.tsv\nprint("static text")\n';

function serviceReply(request, extra = {}) {
  return {
    schema: HANDOFF_SCHEMA,
    selection: { ...request },
    resolved: { sha256: request.sha256 },
    engine: { name: 'automics', version: '0.4.0', ranModel: false, check: { ok: true, errors: 0, warnings: 0, output: '0 errors, 0 warnings' } },
    handoff: { schema_version: '1.0' },
    scripts: [{
      path: '01_scripts/make_table.py', purpose: 'Build the sample table.', inputs: ['00_inputs/sample_values.tsv'],
      outputs: ['02_tables/samples.tsv'], sha256: sha256(SCRIPT_TEXT), text: SCRIPT_TEXT,
    }],
    outputMap: [{ output: '02_tables/samples.tsv', script: '01_scripts/make_table.py', inputs: ['00_inputs/sample_values.tsv'] }],
    accessGaps: [{ source: 'PubMed', what: 'abstract', reason: 'not fetched', url: 'https://pubmed.ncbi.nlm.nih.gov/1/' }],
    export: { filename: 'automics-handoff.zip', zipBytes: 2048 },
    ...extra,
  };
}

const jsonResponse = (body) => ({
  ok: true, status: 200, headers: { get: (name) => (name.toLowerCase() === 'content-type' ? 'application/json' : null) }, text: async () => JSON.stringify(body),
});
const zipResponse = () => ({
  ok: true, status: 200, headers: { get: () => 'application/zip' }, blob: async () => new Blob([new Uint8Array([80, 75, 3, 4])], { type: 'application/zip' }),
});

// Every request waits for `answer(index, response)`. The transport ignores the abort signal, as a
// reply already on the wire would, so only the session's own checks can discard a late reply.
function lateTransport() {
  const calls = [];
  const resolvers = [];
  return {
    calls,
    fetchFn: (path, init) => new Promise((resolve) => {
      calls.push({ path, init });
      resolvers.push(resolve);
    }),
    answer: (index, response) => resolvers[index](response),
  };
}

// ---------- the request ----------

test('the request carries the Grill Me answers the result ran with and the data hash of the comparison on screen', async () => {
  const { c } = await makeWorld({ rows: ROWS });
  const state = c.getState();
  const request = handoffRequest(state);
  assert.deepEqual(request, {
    accession: 'GDS507', gene: 'EGLN3', probe: '222433_at', a: 'tumor', b: 'normal', design: 'unpaired', sha256: SHA,
    question: 'How does EGLN3 activity differ between kidney tumours and nearby normal tissue?',
    grill: { organism: 'human', context: 'tissue', claim: 'expression' },
  });
  assert.deepEqual(request.grill, state.grillAtRun);
  assert.equal(request.sha256, state.compare.data.sha256);
  assert.deepEqual(Object.keys(request).sort(), ['a', 'accession', 'b', 'design', 'gene', 'grill', 'probe', 'question', 'sha256']);
});

test('no request is made while the rows differ from the answers the result ran with, and the original answers return when they match again', async () => {
  const { c } = await makeWorld({ rows: ROWS });
  const original = handoffRequest(c.getState());
  c.setGrill('claim', 'survival');
  assert.equal(handoffRequest(c.getState()), null, 'the new row is not sent, and the old answers are not sent for it');
  assert.equal(handoffKey(c.getState()), null);
  c.setGrill('claim', 'expression');
  assert.deepEqual(handoffRequest(c.getState()), original);
  assert.equal(original.grill.claim, 'expression');
});

test('a Daily result ran with broad answers, so a package is offered only while the rows are still broad', async () => {
  const c = createController({ api: fakeApi() });
  c.setGrill('organism', 'mouse');
  await c.runExample('kidney');
  assert.deepEqual(c.getState().grillAtRun, { organism: 'unknown', context: 'unknown', claim: 'unknown' });
  assert.equal(handoffRequest(c.getState()), null, 'the rows say mouse, the result ran broad');
  c.setGrill('organism', 'unknown');
  assert.deepEqual(handoffRequest(c.getState()).grill, { organism: 'unknown', context: 'unknown', claim: 'unknown' });
});

test('no request without a finished comparison of the current choices or without a data hash', async () => {
  const { c } = await makeWorld({ rows: ROWS });
  assert.ok(handoffRequest(c.getState()));
  await c.swapGroups();
  const swapped = handoffRequest(c.getState());
  assert.deepEqual([swapped.a, swapped.b], ['normal', 'tumor']);
  c.setGene('VEGFA');
  assert.equal(handoffRequest(c.getState()), null, 'the comparison was cleared');
  const noHash = await makeWorld({ rows: ROWS, data: { sha: '' } });
  assert.equal(handoffRequest(noHash.c.getState()), null);
  const shortHash = await makeWorld({ rows: ROWS, data: { sha: 'abc' } });
  assert.equal(handoffRequest(shortHash.c.getState()), null);
  const upper = await makeWorld({ rows: ROWS, data: { sha: 'D'.repeat(64) } });
  assert.equal(handoffRequest(upper.c.getState()), null, 'only a lower-case SHA-256 is accepted');
});

test('the question in the request is one clean line', async () => {
  const c = createController({ api: fakeApi() });
  c.setMode('nerdy');
  await c.runExample('kidney');
  const state = { ...c.getState(), asked: 'Line one\n\tline\u0000 two   \u0085end ' + 'x'.repeat(600) };
  const { question } = handoffRequest(state);
  assert.ok(!/[\u0000-\u001f\u007f-\u009f]/.test(question));
  assert.match(question, /^Line one line two end x+$/);
  assert.equal(question.length, 500);
});

// ---------- is a package still current ----------

test('a package is current only for the study, gene, probe, groups, hash and Grill Me answers it was built for', async () => {
  const { c } = await makeWorld({ rows: ROWS });
  const key = handoffKey(c.getState());
  const done = { key, status: 'done' };
  assert.ok(key);
  assert.equal(handoffIsCurrent(c.getState(), done), true);
  for (const bad of [null, undefined, {}, { key, status: 'loading' }, { key, status: 'error' }, { key: '', status: 'done' }, { key: 'other', status: 'done' }]) {
    assert.equal(handoffIsCurrent(c.getState(), bad), false, JSON.stringify(bad));
  }
  await c.swapGroups();
  assert.equal(handoffIsCurrent(c.getState(), done), false, 'groups changed');
  await c.swapGroups();
  assert.equal(handoffIsCurrent(c.getState(), done), true, 'a package is current again when everything is again as it was');
  c.setGrill('context', 'cell_line');
  assert.equal(handoffIsCurrent(c.getState(), done), false, 'a Grill Me row changed');
  c.setGrill('context', 'tissue');
  assert.equal(handoffIsCurrent(c.getState(), done), true);
  const rerun = await makeWorld({ rows: ROWS, data: { sha: OTHER_SHA } });
  assert.equal(handoffIsCurrent(rerun.c.getState(), done), false, 'the data file changed');
  const other = await makeWorld({ rows: { ...ROWS, organism: 'mouse' } });
  assert.equal(handoffIsCurrent(other.c.getState(), done), false, 'the result ran with other answers');
});

// ---------- the package session ----------

test('a build posts exactly the request and shows the package only while it is current', async () => {
  const net = lateTransport();
  const { c, session } = await makeWorld({ rows: ROWS, fetchFn: net.fetchFn });
  const request = handoffRequest(c.getState());
  const building = session.build(c.getState());
  await tick();
  assert.equal(session.snapshot().status, 'loading');
  assert.equal(net.calls.length, 1);
  const { path, init } = net.calls[0];
  assert.equal(path, '/api/automics/handoff');
  assert.equal(init.method, 'POST');
  assert.deepEqual(JSON.parse(init.body), request);
  assert.equal(init.headers['X-Workbench-Request'], '1');
  assert.equal(init.headers['Content-Type'], 'application/json');
  assert.equal(init.credentials, 'same-origin');
  net.answer(0, jsonResponse(serviceReply(request)));
  await building;
  const snap = session.snapshot();
  assert.equal(snap.status, 'done');
  assert.equal(snap.model.source, 'service');
  assert.deepEqual(snap.model.check, { ok: true, errors: 0, warnings: 0, output: '0 errors, 0 warnings' });
  assert.equal(snap.model.schemaVersion, '1.0');
  assert.deepEqual(snap.model.facts.find(([term]) => term === 'Grill Me answers'), ['Grill Me answers', 'organism: human, context: tissue, claim: expression']);
  assert.deepEqual(snap.model.facts.find(([term]) => term === 'Data SHA-256'), ['Data SHA-256', SHA]);
  assert.deepEqual(snap.model.gaps.map((g) => g.url), ['https://pubmed.ncbi.nlm.nih.gov/1/']);
  assert.equal(handoffIsCurrent(c.getState(), snap), true);
});

test('a reply that arrives after the comparison changed is discarded, though the transport ignored the abort', async () => {
  const net = lateTransport();
  const { c, session } = await makeWorld({ rows: ROWS, fetchFn: net.fetchFn });
  const request = handoffRequest(c.getState());
  const building = session.build(c.getState());
  await tick();
  assert.equal(session.snapshot().status, 'loading');

  // The groups change while the service is still working.
  await c.swapGroups();
  assert.equal(net.calls[0].init.signal.aborted, true, 'the request was aborted');
  assert.equal(session.snapshot().status, 'idle');
  assert.equal(session.snapshot().withdrawn, true);

  // The old reply arrives anyway.
  net.answer(0, jsonResponse(serviceReply(request)));
  await building;
  const snap = session.snapshot();
  assert.equal(snap.status, 'idle');
  assert.equal(snap.model, null);
  assert.equal(snap.exportStatus, 'idle');
  assert.equal(handoffIsCurrent(c.getState(), snap), false);
  assert.equal(await session.exportZip(), null, 'nothing can be exported');
  assert.equal(net.calls.length, 1, 'and no export request was sent');
});

test('a reply that arrives after a Grill Me row changed is discarded, and changing the row back does not bring it back', async () => {
  const net = lateTransport();
  const { c, session } = await makeWorld({ rows: ROWS, fetchFn: net.fetchFn });
  const request = handoffRequest(c.getState());
  const building = session.build(c.getState());
  await tick();
  c.setGrill('claim', 'causation');
  assert.equal(net.calls[0].init.signal.aborted, true);
  assert.equal(session.snapshot().status, 'idle');
  c.setGrill('claim', 'expression');
  net.answer(0, jsonResponse(serviceReply(request)));
  await building;
  const snap = session.snapshot();
  assert.equal(snap.status, 'idle', 'the earlier request is not restored');
  assert.equal(snap.model, null);
  assert.equal(snap.key, handoffKey(c.getState()), 'the session now describes the state on screen, with no package');
  assert.equal(handoffIsCurrent(c.getState(), snap), false);
  assert.equal(await session.exportZip(), null);
});

test('a reply that arrives after the data file hash changed is discarded', async () => {
  const net = lateTransport();
  const world = await makeWorld({ rows: ROWS, fetchFn: net.fetchFn });
  const { c, session } = world;
  const request = handoffRequest(c.getState());
  const building = session.build(c.getState());
  await tick();
  world.data.sha = OTHER_SHA;
  await c.lookupGene();
  assert.equal(handoffRequest(c.getState()).sha256, OTHER_SHA);
  assert.equal(session.snapshot().status, 'idle');
  const seen = session.snapshot();
  net.answer(0, jsonResponse(serviceReply(request)));
  await building;
  assert.equal(session.snapshot(), seen, 'the late reply did not touch the session');
});

test('a service that describes other Grill Me answers than the ones sent is refused', async () => {
  const net = lateTransport();
  const { c, session } = await makeWorld({ rows: ROWS, fetchFn: net.fetchFn });
  const request = handoffRequest(c.getState());
  const building = session.build(c.getState());
  await tick();
  net.answer(0, jsonResponse(serviceReply(request, { selection: { ...request, grill: { ...request.grill, claim: 'survival' } } })));
  await building;
  const snap = session.snapshot();
  assert.equal(snap.status, 'error');
  assert.ok(snap.error instanceof ApiError);
  assert.match(snap.error.message, /different Grill Me answers than the ones sent/);
  assert.equal(snap.model, null);
  assert.equal(handoffIsCurrent(c.getState(), snap), false);
});

test('a ZIP is made only for the current package, and a ZIP that arrives late is discarded', async () => {
  const net = lateTransport();
  const { c, session } = await makeWorld({ rows: ROWS, fetchFn: net.fetchFn });
  const request = handoffRequest(c.getState());
  const building = session.build(c.getState());
  await tick();
  net.answer(0, jsonResponse(serviceReply(request)));
  await building;

  // A current package exports exactly the request it was built from.
  const first = session.exportZip();
  await tick();
  assert.equal(net.calls[1].path, '/api/automics/export');
  assert.deepEqual(JSON.parse(net.calls[1].init.body), request);
  assert.match(net.calls[1].init.headers.Accept, /^application\/zip/);
  net.answer(1, zipResponse());
  const out = await first;
  assert.equal(out.filename, 'automics-handoff.zip');
  assert.equal(out.blob.size, 4);
  assert.equal(session.snapshot().exportStatus, 'done');

  // A second ZIP is on its way when the comparison changes. Its late reply is dropped.
  const second = session.exportZip();
  await tick();
  assert.equal(net.calls.length, 3);
  await c.swapGroups();
  assert.equal(net.calls[2].init.signal.aborted, true);
  net.answer(2, zipResponse());
  assert.equal(await second, null);
  const snap = session.snapshot();
  assert.equal(snap.status, 'idle');
  assert.equal(snap.exportStatus, 'idle');
  assert.equal(snap.exported, '');
  // The withdrawn package cannot be exported again, and nothing is sent for it.
  assert.equal(await session.exportZip(), null);
  assert.equal(net.calls.length, 3);
});

// ---------- selected files and the importer ----------

// The parts of a File that the importer uses. `reads` shows whether any byte was asked for.
class SelectedFile {
  constructor(content, path = '', { size } = {}) {
    this.data = typeof content === 'string' ? Buffer.from(content, 'utf8') : content;
    this.size = size ?? this.data.length;
    this.name = path.split('/').pop();
    this.webkitRelativePath = path;
    this.reads = 0;
  }

  async arrayBuffer() {
    this.reads += 1;
    return this.data.buffer.slice(this.data.byteOffset, this.data.byteOffset + this.data.byteLength);
  }
}

const readsOf = (files) => files.reduce((sum, f) => sum + f.reads, 0);
const rejectsInvalid = (promise, pattern) => assert.rejects(promise, (e) => e instanceof ApiError && e.kind === 'invalid' && pattern.test(e.message));

// Inert text that looks like markup, and addresses with a scheme that must never become a link.
const MARKUP = '<img src=x onerror=alert(1)>';
const SCRIPT_TAG = '<script>alert(1)</script>';
const REJECTED_URL = 'javascript:alert(1)';
const SAFE_URL = 'https://www.ncbi.nlm.nih.gov/geo/';

const MANIFEST = {
  schema_version: '1.0',
  outputs: [
    { path: '02_tables/samples.tsv', script: '01_scripts/make_table.py', inputs: ['00_inputs/sample_values.tsv'] },
    { path: '03_figures/samples.svg', script: '01_scripts/make_figure.py', inputs: ['02_tables/samples.tsv'] },
    { path: '04_reports/evidence_report.md' },
  ],
  checks: { errors: [], warnings: [] },
  sources: {
    access_log: [
      { source: 'GEO', what: MARKUP, status: 'gap', reason: `${SCRIPT_TAG} was not fetched.`, url: REJECTED_URL },
      { source: 'PubMed', what: 'abstract', status: 'gap', reason: '', url: SAFE_URL },
      { source: 'GEO', what: 'values', status: 'ok', url: SAFE_URL },
    ],
  },
};

const CONTEXT = {
  question: 'How does EGLN3 activity differ between kidney tumours and nearby normal tissue?',
  study: { accession: 'GDS507', sha256: SHA },
  comparison: { gene: 'EGLN3', probe: '222433_at', design: 'unpaired' },
  groups: { a: { label: 'tumor' }, b: { label: 'normal' } },
  grill: { organism: 'human', context: 'tissue', claim: 'expression' },
};

const TABLE_SCRIPT = `# Purpose: Build the table. ${MARKUP}\n# Inputs: 00_inputs/sample_values.tsv, 00_inputs/context.json\n# Outputs: 02_tables/samples.tsv\n# ${SCRIPT_TAG}\nimport csv\n`;
const FIGURE_SCRIPT = '# Purpose: Draw the dots.\n# Inputs: 02_tables/samples.tsv\n# Outputs: 03_figures/samples.svg\nimport csv\n';

function folderFiles(extra = []) {
  return [
    new SelectedFile(JSON.stringify(MANIFEST), 'automics-handoff/04_reports/handoff.json'),
    new SelectedFile(JSON.stringify(CONTEXT), 'automics-handoff/00_inputs/context.json'),
    new SelectedFile(TABLE_SCRIPT, 'automics-handoff/01_scripts/make_table.py'),
    new SelectedFile(FIGURE_SCRIPT, 'automics-handoff/01_scripts/make_figure.py'),
    ...extra,
  ];
}

// Any attempt to reach the network during an import is counted and refused.
function countNetwork() {
  const state = { requests: 0, original: globalThis.fetch };
  globalThis.fetch = () => {
    state.requests += 1;
    throw new Error('the importer must not fetch');
  };
  state.restore = () => {
    if (state.original === undefined) delete globalThis.fetch;
    else globalThis.fetch = state.original;
  };
  return state;
}

test('a standalone manifest shows its outputs, the package check, and the source gaps with only safe links', async () => {
  const net = countNetwork();
  try {
    const model = await importFile(new SelectedFile(JSON.stringify(MANIFEST), 'handoff.json'));
    assert.equal(model.source, 'manifest');
    assert.equal(model.schemaVersion, '1.0');
    assert.deepEqual(model.check, { ok: true, errors: 0, warnings: 0, output: '' }, 'lists of errors and warnings are counted');
    assert.deepEqual(model.outputMap, [
      { output: '02_tables/samples.tsv', script: '01_scripts/make_table.py', inputs: ['00_inputs/sample_values.tsv'] },
      { output: '03_figures/samples.svg', script: '01_scripts/make_figure.py', inputs: ['02_tables/samples.tsv'] },
    ]);
    assert.match(model.mapNote, /^1 of 3 listed outputs name no script this page can read, so they are not in the map\.$/);
    assert.deepEqual(model.scripts.map((s) => [s.path, s.text, s.sha256]), [
      ['01_scripts/make_table.py', null, ''], ['01_scripts/make_figure.py', null, ''],
    ]);
    assert.match(model.notes.join(' '), /holds no script text/);
    // Only gaps are listed. The text that looks like markup is kept as text, and the rejected scheme has no address.
    assert.deepEqual(model.gaps.map((g) => [g.source, g.what, g.url]), [['GEO', MARKUP, null], ['PubMed', 'abstract', SAFE_URL]]);
    assert.equal(model.gaps[0].reason, `${SCRIPT_TAG} was not fetched.`);
    assert.equal(model.gapsKnown, true);
    assert.equal(net.requests, 0);
  } finally {
    net.restore();
  }
});

test('the engine\u2019s other ways of writing outputs and checks are read, and an unclean check is not shown as clean', async () => {
  const keyed = {
    schema_version: '1.0',
    outputs: {
      '02_tables/samples.tsv': { script: '01_scripts/make_table.py', inputs: ['00_inputs/sample_values.tsv'] },
      '03_figures/samples.svg': { produced_by: { path: '01_scripts/make_figure.py' } },
      '04_reports/evidence_report.md': 42,
    },
    summary: { errors: 0, warnings: 2 },
  };
  const model = await importFile(new SelectedFile(JSON.stringify(keyed), 'handoff.json'));
  assert.deepEqual(model.outputMap.map((r) => [r.output, r.script]), [
    ['02_tables/samples.tsv', '01_scripts/make_table.py'], ['03_figures/samples.svg', '01_scripts/make_figure.py'],
  ]);
  assert.deepEqual([model.check.ok, model.check.errors, model.check.warnings], [false, 0, 2]);
  // No check and no access log: both are said to be unknown, never read as zero or as no gaps.
  const bare = await importFile(new SelectedFile(JSON.stringify({ schema_version: 1, outputs: [] }), 'handoff.json'));
  assert.equal(bare.check, null);
  assert.equal(bare.gapsKnown, false);
  assert.deepEqual(bare.gaps, []);
  assert.match(bare.mapNote, /no map is shown/);
});

test('a project folder adds each script\u2019s text and hash and the context, and reads only the files it needs', async () => {
  const net = countNetwork();
  try {
    const skipped = [
      new SelectedFile('# readme', 'automics-handoff/README.md'),
      new SelectedFile('id\tvalue\n', 'automics-handoff/02_tables/samples.tsv'),
      new SelectedFile('<svg onload="alert(1)"></svg>', 'automics-handoff/03_figures/samples.svg'),
      new SelectedFile('print(1)', 'automics-handoff/01_scripts/notes/extra.py'),
      new SelectedFile(Buffer.from([0, 1, 2]), 'automics-handoff/01_scripts/data.bin'),
    ];
    const model = await importFolder([...folderFiles(), ...skipped]);
    assert.equal(model.source, 'folder');
    assert.deepEqual(model.check, { ok: true, errors: 0, warnings: 0, output: '' });
    assert.deepEqual(model.scripts.map((s) => s.path), ['01_scripts/make_figure.py', '01_scripts/make_table.py']);
    const table = model.scripts.find((s) => s.path === '01_scripts/make_table.py');
    assert.equal(table.text, TABLE_SCRIPT);
    assert.equal(table.sha256, sha256(TABLE_SCRIPT));
    assert.equal(table.purpose, `Build the table. ${MARKUP}`);
    assert.deepEqual(table.inputs, ['00_inputs/sample_values.tsv', '00_inputs/context.json']);
    assert.deepEqual(table.outputs, ['02_tables/samples.tsv']);
    assert.deepEqual(model.facts, [
      ['Study', 'GDS507'], ['Gene', 'EGLN3'], ['Probe', '222433_at'], ['First group (a)', 'tumor'], ['Second group (b)', 'normal'],
      ['Kind of comparison', 'unpaired'], ['Data SHA-256', SHA], ['Grill Me answers', 'organism: human, context: tissue, claim: expression'],
      ['Question', CONTEXT.question],
    ]);
    assert.equal(model.outputMap.length, 2);
    assert.equal(readsOf(skipped), 0, 'files outside the three kinds were never read');
    assert.equal(net.requests, 0);
  } finally {
    net.restore();
  }
});

test('a folder whose manifest has no access log takes the gaps from the context file, and says so', async () => {
  const noLog = { ...MANIFEST, sources: undefined };
  const context = { ...CONTEXT, sources: { access_log: [{ source: 'PubMed', what: 'full text', status: 'gap', url: SAFE_URL }] } };
  const model = await importFolder([
    new SelectedFile(JSON.stringify(noLog), 'automics-handoff/04_reports/handoff.json'),
    new SelectedFile(JSON.stringify(context), 'automics-handoff/00_inputs/context.json'),
  ]);
  assert.deepEqual(model.gaps.map((g) => [g.source, g.what, g.url]), [['PubMed', 'full text', SAFE_URL]]);
  assert.match(model.gapNote, /gaps come from 00_inputs\/context\.json/);
  assert.match(model.notes.join(' '), /No scripts were found/);
});

test('a saved service reply is read as a package, and a file in another format is refused', async () => {
  const request = { accession: 'GDS507', gene: 'EGLN3', probe: '222433_at', a: 'tumor', b: 'normal', design: 'unpaired', sha256: SHA, question: '', grill: ROWS };
  const model = await importFile(new SelectedFile(JSON.stringify(serviceReply(request)), 'saved.json'));
  assert.equal(model.source, 'saved');
  assert.equal(model.scripts[0].sha256, sha256(SCRIPT_TEXT));
  assert.deepEqual(model.facts.find(([term]) => term === 'Study'), ['Study', 'GDS507']);
  // A script whose text does not match its recorded hash is refused, not shown.
  const tampered = serviceReply(request);
  tampered.scripts[0].text += '# changed\n';
  await rejectsInvalid(importFile(new SelectedFile(JSON.stringify(tampered), 'saved.json')), /does not match its recorded SHA-256/);
  await rejectsInvalid(importFile(new SelectedFile(JSON.stringify({ schema_version: '2.0' }), 'handoff.json')), /must name schema_version 1\.0/);
  await rejectsInvalid(importFile(new SelectedFile('{not json', 'handoff.json')), /is not valid JSON/);
  await rejectsInvalid(importFile(new SelectedFile(Buffer.from([0xff, 0xfe, 0xfa]), 'handoff.json')), /not UTF-8 text/);
  await rejectsInvalid(importFile(null), /No file was selected/);
});

test('the 5 MiB cap is checked on the listed size before any byte of a selected file is read', async () => {
  assert.equal(MAX_IMPORT_BYTES, 5 * 1024 * 1024);
  const big = new SelectedFile(JSON.stringify(MANIFEST), 'handoff.json', { size: MAX_IMPORT_BYTES + 1 });
  await rejectsInvalid(importFile(big), /larger than 5 MiB/);
  assert.equal(big.reads, 0);

  // A file that claims less than it holds is stopped as it is read.
  const lying = new SelectedFile(Buffer.alloc(MAX_IMPORT_BYTES + 1, 0x20), 'handoff.json', { size: 10 });
  await rejectsInvalid(importFile(lying), /larger than 5 MiB in total/);
  assert.equal(lying.reads, 1);

  // A folder whose chosen files add up to more than the cap reads none of them.
  const files = folderFiles();
  files[0] = new SelectedFile(JSON.stringify(MANIFEST), 'automics-handoff/04_reports/handoff.json', { size: 3 * 1024 * 1024 });
  files[2] = new SelectedFile(TABLE_SCRIPT, 'automics-handoff/01_scripts/make_table.py', { size: 3 * 1024 * 1024 });
  await rejectsInvalid(importFolder(files), /larger than 5 MiB in total, so nothing was read/);
  assert.equal(readsOf(files), 0);

  // A large file the importer would ignore does not count against the cap and is not read.
  const ignored = new SelectedFile('x', 'automics-handoff/03_figures/huge.svg', { size: 50 * 1024 * 1024 });
  const model = await importFolder([...folderFiles(), ignored]);
  assert.equal(model.source, 'folder');
  assert.equal(ignored.reads, 0);
});

test('unsafe, duplicate and misplaced folder files are refused before anything is read', async () => {
  const unsafe = ['automics-handoff/01_scripts/..', 'automics-handoff/01_scripts/a\\b.py', 'automics-handoff/01_scripts/a\u0001b.py'];
  for (const path of unsafe) {
    const files = [...folderFiles(), new SelectedFile('x', path)];
    await rejectsInvalid(importFolder(files), /unsafe name in 01_scripts, so nothing was read/);
    assert.equal(readsOf(files), 0, path);
  }
  const twins = [...folderFiles(), new SelectedFile('print(1)', 'automics-handoff/01_scripts/a.py'), new SelectedFile('print(2)', 'automics-handoff/01_scripts/A.PY')];
  await rejectsInvalid(importFolder(twins), /Two selected files have the path/);
  assert.equal(readsOf(twins), 0);
  const noManifest = folderFiles().slice(1);
  await rejectsInvalid(importFolder(noManifest), /This is not the project folder/);
  assert.equal(readsOf(noManifest), 0);
  await rejectsInvalid(importFolder([new SelectedFile('{}', '')]), /did not give folder paths/);
  await rejectsInvalid(importFolder([]), /No files were selected/);
  const many = [...folderFiles(), ...Array.from({ length: 21 }, (_, i) => new SelectedFile('print(1)', `automics-handoff/01_scripts/s${i}.py`))];
  await rejectsInvalid(importFolder(many), /more than 20 scripts/);
  assert.equal(readsOf(many), 0);
});

test('the importer makes no request of any kind: not in a run, not in its source, not on its page', async () => {
  const net = countNetwork();
  try {
    await importFile(new SelectedFile(JSON.stringify(MANIFEST), 'handoff.json'));
    await importFolder(folderFiles());
    await assert.rejects(importFile(new SelectedFile('{', 'handoff.json')));
    assert.equal(net.requests, 0);
  } finally {
    net.restore();
  }
  const source = readFileSync(new URL('../js/handoff.js', import.meta.url), 'utf8');
  const importer = source.slice(source.indexOf('// ---------- importing files the visitor selects'));
  assert.ok(importer.length > 1000);
  assert.ok(!/fetch|XMLHttpRequest|sendBeacon|WebSocket|EventSource|import\(/.test(importer), 'no way to reach a server in the importer');
  assert.ok(!/innerHTML|insertAdjacentHTML|outerHTML|document\.write|eval\(|new Function/.test(source));
  const page = readFileSync(new URL('../handoff.html', import.meta.url), 'utf8');
  assert.ok(!/\/api\/|fetch\(|<form|action=/.test(page));
  assert.deepEqual([...page.matchAll(/<script\b([^>]*)>/g)].map((m) => m[1].trim()), ['type="module" src="js/handoff.js"'], 'one module and no inline script');
  assert.match(page, /<input id="pick-file" type="file" accept="\.json,application\/json"/);
  assert.match(page, /<input id="pick-folder" type="file" webkitdirectory multiple/);
});

// ---------- what the viewer draws ----------

class FakeText {
  constructor(text) {
    this.text = String(text);
  }

  get textContent() {
    return this.text;
  }
}

// Only what handoff.js uses. innerHTML is a trap: the viewer must build elements and set text.
class FakeElement {
  constructor(tag) {
    this.tagName = tag.toUpperCase();
    this.attributes = {};
    this.children = [];
    this.className = '';
    this.listeners = {};
    this.focused = false;
  }

  setAttribute(name, value) { this.attributes[name] = String(value); }

  append(...nodes) { for (const n of nodes) this.children.push(typeof n === 'string' ? new FakeText(n) : n); }

  replaceChildren(...nodes) {
    this.children = [];
    this.append(...nodes);
  }

  addEventListener(type, fn) { (this.listeners[type] ||= []).push(fn); }

  get textContent() { return this.children.map((c) => c.textContent).join(''); }

  set textContent(value) { this.children = value === '' ? [] : [new FakeText(value)]; }

  get innerHTML() { throw new Error('innerHTML must not be read'); }

  set innerHTML(_value) { throw new Error('innerHTML must not be set'); }

  focus() { this.focused = true; }

  // Every descendant element, depth first.
  all() { return this.children.filter((c) => c instanceof FakeElement).flatMap((c) => [c, ...c.all()]); }

  querySelector(selector) {
    assert.equal(selector, '[tabindex="-1"]', 'the fake supports only the selector the viewer uses');
    return this.all().find((e) => e.attributes.tabindex === '-1') || null;
  }
}

const fakeDocument = { createElement: (tag) => new FakeElement(tag), createTextNode: (text) => new FakeText(text) };

// Runs `body` with the fake document installed, and always removes it.
async function withFakeDocument(body) {
  globalThis.document = fakeDocument;
  try {
    return await body();
  } finally {
    delete globalThis.document;
  }
}

const FORBIDDEN_TAGS = ['SCRIPT', 'IMG', 'IFRAME', 'OBJECT', 'EMBED', 'STYLE', 'LINK', 'SVG', 'FORM', 'INPUT'];

test('a package from a selected folder is drawn as text, with markup-like content inert and one safe link', async () => {
  const model = await importFolder(folderFiles());
  await withFakeDocument(() => {
    const { node } = renderPackage(model);
    const elements = [node, ...node.all()];
    assert.deepEqual(elements.filter((e) => FORBIDDEN_TAGS.includes(e.tagName)).map((e) => e.tagName), []);
    for (const e of elements) {
      for (const [name, value] of Object.entries(e.attributes)) {
        assert.ok(!/^on/i.test(name), `${e.tagName} has the event attribute ${name}`);
        assert.ok(!/javascript:|data:text\/html/i.test(value), `${e.tagName} ${name}=${value}`);
      }
    }
    // The only link is the one gap with an address that passed the scheme check.
    const links = elements.filter((e) => e.tagName === 'A');
    assert.equal(links.length, 1);
    assert.deepEqual([links[0].attributes.href, links[0].attributes.target, links[0].attributes.rel], [SAFE_URL, '_blank', 'noopener noreferrer']);
    assert.equal(links[0].all().find((e) => e.className === 'visually-hidden').textContent, ' (opens in a new tab)');
    assert.ok(!JSON.stringify(elements.map((e) => e.attributes)).includes('alert(1)'));
    // The markup-like strings are on the page as characters.
    const text = node.textContent;
    assert.ok(text.includes(MARKUP));
    assert.ok(text.includes(SCRIPT_TAG));
    const code = elements.filter((e) => e.tagName === 'CODE').map((e) => e.textContent);
    assert.ok(code.includes(TABLE_SCRIPT), 'a script is shown as the exact text read from the file');
    assert.ok(code.includes(FIGURE_SCRIPT));
    // The check, the gaps and the limit of the check are stated.
    assert.match(text, /Automics package check: 0 errors, 0 warnings/);
    assert.match(text, /This page did not run the Automics check again\. The check covers the package structure\. It does not judge the biology\./);
    assert.match(text, /Each item is something this package did not look at\. A gap is never a biological negative\./);
    assert.match(node.attributes['aria-labelledby'], /^pkg-title-\d+$/);
    assert.equal(node.attributes.role, 'group');
    const heading = node.querySelector('[tabindex="-1"]');
    assert.equal(heading.textContent, 'The project folder you chose');
  });
});

test('a failed check is drawn as not clean, and a file with no check says so instead of showing zero', async () => {
  const model = await importFile(new SelectedFile(JSON.stringify(MANIFEST), 'handoff.json'));
  await withFakeDocument(() => {
    const badge = (m) => renderPackage(m).node.all().find((e) => /\bbadge\b/.test(e.className));
    const warned = badge({ ...model, check: { ok: false, errors: 1, warnings: 2, output: '' } });
    assert.equal(warned.className, 'badge badge-warn');
    assert.equal(warned.textContent, 'Automics package check: 1 error, 2 warnings. Not clean.');
    const unknown = badge({ ...model, check: null });
    assert.equal(unknown.className, 'badge badge-unknown');
    assert.match(unknown.textContent, /no result this page can read in this file/);
    const clean = badge(model);
    assert.equal(clean.className, 'badge badge-ok');
    // A manifest with no access log says that the log is unreadable. It does not say there were no gaps.
    const none = renderPackage({ ...model, gaps: [], gapsKnown: false }).node.textContent;
    assert.match(none, /no readable list of source gaps, so none are shown\. That does not mean there are none\./);
    const empty = renderPackage({ ...model, gaps: [], gapsKnown: true }).node.textContent;
    assert.match(empty, /does not show that nothing was missed/);
  });
});

test('choosing a file or a folder draws the package in place, reads only the chosen files and makes no request', async () => {
  const net = countNetwork();
  try {
    await withFakeDocument(async () => {
      const input = (files) => ({
        files, value: 'C:\\fake\\path', listeners: {},
        addEventListener(type, fn) { (this.listeners[type] ||= []).push(fn); },
        fire(type) { return Promise.all((this.listeners[type] || []).map((fn) => fn())); },
      });
      const fileInput = input([]);
      const folderInput = input([]);
      const [status, problem, view] = [new FakeElement('p'), new FakeElement('div'), new FakeElement('div')];
      mountImporter({ fileInput, folderInput, status, problem, view });

      const manifest = new SelectedFile(JSON.stringify(MANIFEST), 'handoff.json');
      fileInput.files = [manifest];
      await fileInput.fire('change');
      assert.equal(fileInput.value, '', 'the chosen path is cleared so the same file can be chosen again');
      assert.equal(status.textContent, 'The manifest you chose is shown below. Nothing was sent to a server.');
      assert.equal(problem.children.length, 0);
      assert.equal(view.children.length, 1);
      assert.equal(view.children[0].querySelector('[tabindex="-1"]').focused, true, 'focus moves to the package heading');
      assert.equal(manifest.reads, 1);

      const files = folderFiles();
      folderInput.files = files;
      await folderInput.fire('change');
      assert.equal(status.textContent, 'The project folder you chose is shown below. Nothing was sent to a server.');
      assert.ok(view.textContent.includes(SCRIPT_TAG));
      assert.equal(files.every((f) => f.reads === 1), true);

      // A file over the cap is refused in words, nothing is drawn and nothing was read.
      const big = new SelectedFile('{}', 'handoff.json', { size: MAX_IMPORT_BYTES + 1 });
      fileInput.files = [big];
      await fileInput.fire('change');
      assert.equal(status.textContent, '');
      assert.equal(view.children.length, 0);
      assert.match(problem.textContent, /That could not be opened\./);
      assert.match(problem.textContent, /larger than 5 MiB/);
      assert.match(problem.textContent, /Nothing was sent anywhere, and this says nothing about the biology\./);
      assert.equal(big.reads, 0);
    });
    assert.equal(net.requests, 0);
  } finally {
    net.restore();
  }
});
