import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

import { STATES, SELECTED_FILE, evaluateEvidence } from '../js/checker.js';
import { EXAMPLES, buildExample } from '../js/examples.js';

const expected = {
  'no-file': STATES.NO_FILE,
  ineligible: STATES.INELIGIBLE,
  'zero-matches': STATES.ZERO,
  'splice-only': STATES.SPLICE,
  'different-copies': STATES.DIFFERENT,
  'cap-aware-match': STATES.CHECKED,
  'mixed-file': STATES.CHECKED,
};

// Only examples whose records really contain a qualifying same-copy match may say it.
const QUALIFYING = new Set(['cap-aware-match', 'mixed-file']);

test('each teaching example reaches the intended state through the real checker', () => {
  assert.deepEqual(EXAMPLES.map((e) => e.id), Object.keys(expected));
  for (const example of EXAMPLES) {
    const r = evaluateEvidence(buildExample(example.id), { hypothetical: true });
    assert.equal(r.state, expected[example.id], example.id);
  }
});

test('every example result is labelled hypothetical in its title and text', () => {
  for (const example of EXAMPLES) {
    const r = evaluateEvidence(buildExample(example.id), { hypothetical: true });
    assert.equal(r.hypothetical, true);
    assert.match(r.title, /^Hypothetical result\./);
    assert.match(r.suitability, /Hypothetical scenario/);
    assert.match(r.finding, /^Hypothetical scenario/);
  }
});

test('only examples with a qualifying same-copy record say "Checked here"', () => {
  for (const example of EXAMPLES) {
    const r = evaluateEvidence(buildExample(example.id), { hypothetical: true });
    const says = `${r.title} ${r.suitability} ${r.finding}`.includes('Checked here');
    assert.equal(says, QUALIFYING.has(example.id), example.id);
    assert.equal(r.checkedHere, QUALIFYING.has(example.id), example.id);
    assert.equal(r.counts.matched > 0, QUALIFYING.has(example.id), example.id);
  }
});

test('the mixed example shows its left-out and qualifying counts from real evaluation', () => {
  const input = buildExample('mixed-file');
  const r = evaluateEvidence(input, { hypothetical: true });
  assert.deepEqual(r.counts, { records: 2, usable: 1, unusable: 1, matched: 1 });
  assert.match(r.suitability, /^Hypothetical scenario with made-up data\. Suitable for this question\. 1 of 2 records could not be used and was left out\./);
  assert.match(r.suitability, /Record 1: cell line is missing/);
  assert.match(r.finding, /Qualifying record matched: 1\./);
  // The count follows the records, not the label: drop the unusable record and the note disappears.
  input.records.shift();
  const clean = evaluateEvidence(input, { hypothetical: true });
  assert.equal(clean.counts.unusable, 0);
  assert.ok(!/left out/.test(clean.suitability));
});

test('the splice example leaves the beginning open', () => {
  const r = evaluateEvidence(buildExample('splice-only'), { hypothetical: true });
  assert.equal(r.beginningOpen, true);
  assert.match(r.finding, /Where that copy began is still open/);
});

test('examples are fresh objects and made-up IDs are visible', () => {
  const a = buildExample('cap-aware-match');
  const b = buildExample('cap-aware-match');
  assert.notEqual(a, b);
  a.records[0].copyId = 'changed';
  assert.equal(buildExample('cap-aware-match').records[0].copyId, 'made-up-copy-1');
  assert.equal(buildExample('unknown-id'), undefined);
});

test('running every example leaves the real case unchanged', () => {
  const before = evaluateEvidence(null);
  for (const example of EXAMPLES) evaluateEvidence(buildExample(example.id), { hypothetical: true });
  const after = evaluateEvidence(null);
  assert.deepEqual(after, before);
  assert.equal(after.state, STATES.NO_FILE);
  assert.equal(after.checkedHere, false);
  assert.equal(after.hypothetical, false);
});

test('visitor-facing simulation copy avoids jargon', () => {
  for (const example of EXAMPLES) {
    const r = evaluateEvidence(buildExample(example.id), { hypothetical: true });
    const text = [example.label, example.summary, r.title, r.suitability, r.finding].join(' ');
    assert.ok(!/\b(exon|assay|transcript|junction|CTSS)\b/i.test(text), `${example.id}: ${text}`);
  }
});

test('"Checked here" appears only in the hypothetical qualifying result', () => {
  const qualifying = evaluateEvidence(buildExample('cap-aware-match'), { hypothetical: true });
  assert.match(qualifying.title, /^Hypothetical result\. Checked here\.$/);

  // Real-case results never contain the phrase.
  for (const input of [null, SELECTED_FILE]) {
    const r = evaluateEvidence(input);
    assert.ok(!`${r.title} ${r.suitability} ${r.finding}`.includes('Checked here'));
  }

  // Neither does any permanent page text or example label.
  const html = readFileSync(new URL('../lung.html', import.meta.url), 'utf8');
  assert.ok(!html.includes('Checked here'));
  // The study explorer never uses the checker's phrase.
  const explorer = readFileSync(new URL('../index.html', import.meta.url), 'utf8');
  assert.ok(!explorer.includes('Checked here'));
  for (const f of ['explore.js', 'present.js', 'controller.js', 'api.js', 'query.js']) {
    assert.ok(!readFileSync(new URL(`../js/${f}`, import.meta.url), 'utf8').includes('Checked here'), f);
  }
  for (const example of EXAMPLES) {
    assert.ok(!`${example.label} ${example.summary}`.includes('Checked here'));
  }
  const appJs = readFileSync(new URL('../js/app.js', import.meta.url), 'utf8');
  assert.ok(!appJs.includes('Checked here'));
});

test('a wrong-direction record is its own result, not a different-copies result', () => {
  const input = buildExample('cap-aware-match');
  input.records[0].start.transcriptStrand = '-';
  input.records[0].gene.transcriptStrand = '-';
  const r = evaluateEvidence(input, { hypothetical: true });
  assert.equal(r.state, STATES.NOT_COMPATIBLE);
  assert.equal(r.checkedHere, false);
});
