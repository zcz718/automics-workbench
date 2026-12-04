import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';

import { DataError, describeDataError, loadVerifiedSubset, validateShape, verifySubset } from '../js/data.js';
import { DATA_URL, EXPECTED_ROWS_SHA256, INTERVAL } from '../js/config.js';
import { sha256Hex } from '../js/digest.js';

const dataPath = new URL('../data/gsm3124387_alujb_subset.json', import.meta.url);
const loadDoc = () => JSON.parse(readFileSync(dataPath, 'utf8'));

async function rejectsWith(promise, kind) {
  await assert.rejects(promise, (e) => e instanceof DataError && e.kind === kind);
}

test('digest helper matches the standard SHA-256 test vector', async () => {
  assert.equal(await sha256Hex('abc'), 'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad');
});

test('expected checksum is the one supplied with the extract', () => {
  assert.equal(EXPECTED_ROWS_SHA256, '535cb2fbab25c1125f5f18c23c6b7e2fb9dbc0440c608ef40af40d55ebbf3206');
});

test('the saved rows hash to the expected checksum (independent Node hash)', () => {
  const doc = loadDoc();
  const hex = createHash('sha256').update(JSON.stringify(doc.rows)).digest('hex');
  assert.equal(hex, EXPECTED_ROWS_SHA256);
});

test('the saved subset verifies and counts 50 positions inside the repeat', async () => {
  const subset = await verifySubset(loadDoc());
  assert.equal(subset.count, 50);
  assert.equal(subset.rows.length, 50);
  assert.equal(subset.digest, EXPECTED_ROWS_SHA256);
  assert.ok(subset.rows.every((r) => r.position >= INTERVAL.start && r.position < INTERVAL.end && r.score !== 0));
  assert.ok(subset.rows.some((r) => r.score < 0), 'scores of either sign are kept');
  assert.equal(subset.rows[0].position, 105384755);
  assert.equal(subset.rows.at(-1).position, 105384974);
});

test('a changed score fails the integrity check and returns nothing', async () => {
  const doc = loadDoc();
  doc.rows[3][1] += 1;
  await rejectsWith(verifySubset(doc), 'integrity');
});

test('a changed position, a dropped row or an added row fails the integrity check', async () => {
  const moved = loadDoc();
  moved.rows[10][0] += 1;
  await rejectsWith(verifySubset(moved), 'integrity');

  const dropped = loadDoc();
  dropped.rows.pop();
  await rejectsWith(verifySubset(dropped), 'integrity');

  const added = loadDoc();
  added.rows.push([105384980, 1]);
  await rejectsWith(verifySubset(added), 'integrity');
});

test('a checksum that cannot be computed withholds the numbers', async () => {
  await rejectsWith(verifySubset(loadDoc(), async () => { throw new Error('no crypto'); }), 'integrity');
});

test('malformed documents fail the shape check before any hashing', async () => {
  let hashed = false;
  const spy = async (t) => { hashed = true; return sha256Hex(t); };
  const cases = [
    null,
    [],
    { ...loadDoc(), sample: 'GSM0000000' },
    { ...loadDoc(), series: 'GSE000000' },
    (() => { const d = loadDoc(); delete d.series; return d; })(),
    { ...loadDoc(), sourceFile: 'GSM3124387_CAGE_CTSS_H1299.bedGraph.gz' },
    (() => { const d = loadDoc(); delete d.sourceFile; return d; })(),
    { ...loadDoc(), cellLine: 'H1299' },
    { ...loadDoc(), build: 'hg38' },
    { ...loadDoc(), chrom: 'chr7' },
    { ...loadDoc(), intervalStart: 1 },
    { ...loadDoc(), rows: [] },
    { ...loadDoc(), rows: 'x' },
  ];
  const mutate = (fn) => { const d = loadDoc(); fn(d); return d; };
  cases.push(
    mutate((d) => { d.rows[0] = [105384755]; }),
    mutate((d) => { d.rows[0] = [105384755, 1.5]; }),
    mutate((d) => { d.rows[0] = ['105384755', 1]; }),
    mutate((d) => { d.rows[0] = [105384755, 0]; }),
    mutate((d) => { d.rows[0] = [INTERVAL.start - 1, 1]; }),
    mutate((d) => { d.rows[49] = [INTERVAL.end, 1]; }),
    mutate((d) => { d.rows[5] = d.rows[4]; }),
    mutate((d) => { [d.rows[1], d.rows[2]] = [d.rows[2], d.rows[1]]; }),
  );
  for (const doc of cases) await rejectsWith(verifySubset(doc, spy), 'shape');
  assert.equal(hashed, false);
  assert.throws(() => validateShape(null), DataError);
});

test('the interval boundaries are inclusive at the start and exclusive at the end', () => {
  const edge = (pos) => { const d = loadDoc(); d.rows = [[pos, 1]]; return d; };
  assert.doesNotThrow(() => validateShape(edge(INTERVAL.start)));
  assert.doesNotThrow(() => validateShape(edge(INTERVAL.end - 1)));
  assert.throws(() => validateShape(edge(INTERVAL.end)), DataError);
  assert.throws(() => validateShape(edge(INTERVAL.start - 1)), DataError);
});

test('loading: a good fetch verifies, a failed or unreadable fetch is a load error', async () => {
  const doc = loadDoc();
  const good = async (url) => {
    assert.equal(url, DATA_URL);
    return { ok: true, json: async () => structuredClone(doc) };
  };
  const subset = await loadVerifiedSubset({ fetchImpl: good });
  assert.equal(subset.count, 50);

  await rejectsWith(loadVerifiedSubset({ fetchImpl: async () => ({ ok: false, status: 404, json: async () => ({}) }) }), 'load');
  await rejectsWith(loadVerifiedSubset({ fetchImpl: async () => { throw new TypeError('network'); } }), 'load');
  await rejectsWith(loadVerifiedSubset({ fetchImpl: async () => ({ ok: true, json: async () => { throw new SyntaxError('bad json'); } }) }), 'load');

  const tampered = structuredClone(doc);
  tampered.rows[0][1] = 99;
  await rejectsWith(loadVerifiedSubset({ fetchImpl: async () => ({ ok: true, json: async () => tampered }) }), 'integrity');
});

test('error messages are plain and say that nothing is shown', () => {
  for (const kind of ['load', 'shape', 'integrity']) {
    const text = describeDataError(new DataError(kind, 'x'));
    assert.match(text, /No counts, pictures or tables are shown/);
  }
  assert.match(describeDataError(new Error('other')), /could not be loaded/);
});
