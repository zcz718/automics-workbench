// Seeded property checks for the evidence checker. Zero dependencies.
// Each run uses fixed seeds, so a failure reproduces exactly. Change SEEDS to explore further.

import test from 'node:test';
import assert from 'node:assert/strict';

import { ASSAYS, KINDS, STATES, evaluateEvidence } from '../js/checker.js';
import { EXPECTED_TRANSCRIPT_STRAND, INTERVAL } from '../js/config.js';

const SEEDS = [1, 7, 42, 2026, 838];
const RUNS_PER_SEED = 120; // 600 valid records and 600 mutated records per property

// mulberry32: small, fast, deterministic PRNG.
function rng(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const pick = (r, list) => list[Math.floor(r() * list.length)];
const int = (r, lo, hiExclusive) => lo + Math.floor(r() * (hiExclusive - lo));

const ID_CHARS = 'abcdefghijklmnopqrstuvwxyz0123456789-_.:';
// Starts with "r" and a digit, so it always holds a letter or digit and can never
// spell a reserved unknown word such as "na", "none" or "null".
function randomId(r) {
  let s = `r${int(r, 0, 10)}`;
  const extra = int(r, 0, 8);
  for (let i = 0; i < extra; i++) s += pick(r, ID_CHARS);
  return s;
}

const PLACEHOLDERS = ['', ' ', '*', '.', '?', '-', '--', '—', '_', '#', '/', '!!', 'unknown', 'N/A', 'none', 'null', 'TBD'];

function validRecord(r) {
  const id = randomId(r);
  return {
    kind: KINDS.LINKED,
    copyId: id,
    cellLine: 'H838',
    build: 'hg19',
    assay: ASSAYS.CAP_AWARE_PAIR,
    start: {
      copyId: id,
      assay: ASSAYS.CAP_AWARE_PAIR,
      chrom: 'chr6',
      pos: int(r, INTERVAL.start, INTERVAL.end),
      transcriptStrand: EXPECTED_TRANSCRIPT_STRAND,
      capped: true,
      uniquelyMapped: true,
    },
    gene: {
      copyId: id,
      assay: ASSAYS.CAP_AWARE_PAIR,
      gene: 'LIN28B',
      transcriptStrand: EXPECTED_TRANSCRIPT_STRAND,
      transcriptSpecific: true,
    },
  };
}

// Each mutation breaks exactly one requirement of the approved rule.
const MUTATIONS = {
  cellLine: (rec, r) => { rec.cellLine = pick(r, ['H1299', 'h838', 'H 838', '', undefined, null, 838]); },
  build: (rec, r) => { rec.build = pick(r, ['hg38', 'HG19', 'hg18', '', undefined, null]); },
  chromosome: (rec, r) => { rec.start.chrom = pick(r, ['chr7', '6', 'chr6_alt', 'chrX', 'Chr6']); },
  belowInterval: (rec, r) => { rec.start.pos = INTERVAL.start - int(r, 1, 5000); },
  atOrAboveEnd: (rec, r) => { rec.start.pos = INTERVAL.end + int(r, 0, 5000); },
  nonIntegerPos: (rec, r) => { rec.start.pos = pick(r, [INTERVAL.start + 0.5, String(INTERVAL.start + 10), NaN, null]); },
  capped: (rec, r) => { rec.start.capped = pick(r, [false, 'true', 1, null, undefined]); },
  uniquelyMapped: (rec, r) => { rec.start.uniquelyMapped = pick(r, [false, 'yes', 1, null]); },
  transcriptSpecific: (rec, r) => { rec.gene.transcriptSpecific = pick(r, [false, 'yes', 1, null]); },
  geneName: (rec, r) => { rec.gene.gene = pick(r, ['LIN28A', 'lin28b', 'LIN28', '', 'unknown']); },
  placeholderAllIds: (rec, r) => { const p = pick(r, PLACEHOLDERS); rec.copyId = p; rec.start.copyId = p; rec.gene.copyId = p; },
  placeholderOneId: (rec, r) => {
    const p = pick(r, PLACEHOLDERS);
    const where = pick(r, ['record', 'start', 'gene']);
    if (where === 'record') rec.copyId = p; else rec[where].copyId = p;
  },
  differentId: (rec, r) => { rec[pick(r, ['start', 'gene'])].copyId = `${rec.copyId}x`; },
  recordAssay: (rec, r) => { rec.assay = pick(r, [ASSAYS.JUNCTION, 'unknown', 'cap-aware', '']); },
  readingAssay: (rec, r) => { rec[pick(r, ['start', 'gene'])].assay = pick(r, [ASSAYS.JUNCTION, 'other-experiment']); },
  minusStrandOne: (rec, r) => { rec[pick(r, ['start', 'gene'])].transcriptStrand = '-'; },
  minusStrandBoth: (rec) => { rec.start.transcriptStrand = '-'; rec.gene.transcriptStrand = '-'; },
  unknownStrand: (rec, r) => { rec[pick(r, ['start', 'gene'])].transcriptStrand = pick(r, ['.', '?', '', undefined, '+-', 1]); },
  scoreSignDoesNotSetStrand: (rec, r) => {
    rec.start.transcriptStrand = '-';
    rec.gene.transcriptStrand = '-';
    rec.start.score = int(r, 1, 100); // a positive score must not rescue the wrong strand
  },
  removeReading: (rec, r) => { delete rec[pick(r, ['start', 'gene'])]; },
  kind: (rec, r) => { rec.kind = pick(r, ['linked', 'mystery', '', undefined, KINDS.JUNCTION]); },
};

function deepFreeze(o) {
  if (o && typeof o === 'object' && !Object.isFrozen(o)) {
    Object.freeze(o);
    Object.values(o).forEach(deepFreeze);
  }
  return o;
}

const file = (...records) => ({ name: 'generated.json', records });
const says = (res) => `${res.title} ${res.suitability} ${res.finding}`.includes('Checked here');

function forEachRun(fn) {
  for (const seed of SEEDS) {
    const r = rng(seed);
    for (let i = 0; i < RUNS_PER_SEED; i++) fn(r, `seed ${seed} run ${i}`);
  }
}

test('property: every generated valid record is "Checked here"', () => {
  forEachRun((r, where) => {
    const res = evaluateEvidence(file(validRecord(r)));
    assert.equal(res.state, STATES.CHECKED, where);
    assert.equal(res.counts.matched, 1, where);
  });
});

test('property: breaking any single requirement never yields "Checked here"', () => {
  const names = Object.keys(MUTATIONS);
  const seen = new Set();
  forEachRun((r, where) => {
    const name = pick(r, names);
    seen.add(name);
    const rec = validRecord(r);
    MUTATIONS[name](rec, r);
    for (const hypothetical of [false, true]) {
      const res = evaluateEvidence(file(rec), { hypothetical });
      assert.notEqual(res.state, STATES.CHECKED, `${where}: ${name}`);
      assert.equal(res.checkedHere, false, `${where}: ${name}`);
      assert.equal(says(res), false, `${where}: ${name}`);
      assert.equal(res.counts.matched, 0, `${where}: ${name}`);
    }
  });
  assert.deepEqual([...seen].sort(), [...names].sort(), 'every mutation was exercised');
});

test('property: every mutation, applied deliberately, fails the rule', () => {
  const r = rng(99);
  for (const [name, mutate] of Object.entries(MUTATIONS)) {
    for (let i = 0; i < 25; i++) {
      const rec = validRecord(r);
      mutate(rec, r);
      assert.notEqual(evaluateEvidence(file(rec)).state, STATES.CHECKED, name);
    }
  }
});

test('property: splice-only files never yield "Checked here" and leave the start open', () => {
  forEachRun((r, where) => {
    const records = Array.from({ length: int(r, 1, 4) }, () => ({
      kind: KINDS.JUNCTION,
      cellLine: 'H838',
      build: 'hg19',
      assay: ASSAYS.JUNCTION,
      junction: {
        chrom: pick(r, ['chr6', 'chr6', 'chr7']),
        donorExon: { id: randomId(r), associatedWithAluJb: pick(r, [true, true, false]) },
        targetExon: { id: randomId(r), gene: pick(r, ['LIN28B', 'LIN28B', 'LIN28A']) },
        uniquelyMapped: pick(r, [true, true, false]),
        strandCompatible: pick(r, [true, true, false]),
      },
    }));
    const res = evaluateEvidence(file(...records));
    assert.notEqual(res.state, STATES.CHECKED, where);
    assert.equal(res.beginningOpen, true, where);
    assert.equal(says(res), false, where);
  });
});

test('property: split start-only and gene-only records never combine into "Checked here"', () => {
  forEachRun((r, where) => {
    const base = validRecord(r);
    const sameId = pick(r, [true, false]);
    const startOnly = { kind: KINDS.START, copyId: base.copyId, cellLine: 'H838', build: 'hg19', assay: ASSAYS.CAP_AWARE_PAIR, start: base.start };
    const geneId = sameId ? base.copyId : `${base.copyId}y`;
    const geneOnly = {
      kind: KINDS.GENE, copyId: geneId, cellLine: 'H838', build: 'hg19', assay: ASSAYS.CAP_AWARE_PAIR,
      gene: { ...base.gene, copyId: geneId },
    };
    if (r() < 0.3) startOnly.start.transcriptStrand = '-';
    if (r() < 0.3) geneOnly.gene.assay = ASSAYS.JUNCTION;
    const records = r() < 0.5 ? [startOnly, geneOnly] : [geneOnly, startOnly];
    const res = evaluateEvidence(file(...records));
    assert.notEqual(res.state, STATES.CHECKED, where);
    assert.equal(says(res), false, where);
    // Wrong strand or wrong assay on a split half is never misreported as "different copies".
    const misfit = startOnly.start.transcriptStrand !== EXPECTED_TRANSCRIPT_STRAND || geneOnly.gene.assay !== ASSAYS.CAP_AWARE_PAIR;
    if (misfit) assert.equal(res.state, STATES.NOT_COMPATIBLE, where);
    else assert.equal(res.state, STATES.DIFFERENT, where);
  });
});

test('property: unusable records are always counted and never silently dropped', () => {
  const names = ['cellLine', 'build', 'removeReading', 'placeholderAllIds', 'kind'];
  forEachRun((r, where) => {
    const junk = Array.from({ length: int(r, 1, 4) }, () => {
      const rec = validRecord(r);
      // Use only mutations that always make a record unusable.
      const name = pick(r, names);
      MUTATIONS[name](rec, r);
      if (name === 'kind' && rec.kind === KINDS.JUNCTION) rec.kind = 'mystery';
      return rec;
    });
    const good = validRecord(r);
    const records = [...junk];
    records.splice(int(r, 0, records.length + 1), 0, good);
    const res = evaluateEvidence(file(...records));
    assert.equal(res.state, STATES.CHECKED, where);
    assert.equal(res.counts.unusable, junk.length, where);
    assert.equal(res.counts.records, junk.length + 1, where);
    assert.equal(res.counts.matched, 1, where);
    assert.match(res.suitability, new RegExp(`${junk.length} of ${junk.length + 1} records could not be used`), where);
    assert.ok(res.excluded.length >= 1, where);
  });
});

test('property: evaluateEvidence is pure, deterministic and never mutates its input', () => {
  const names = Object.keys(MUTATIONS);
  forEachRun((r, where) => {
    const records = Array.from({ length: int(r, 1, 5) }, () => {
      const rec = validRecord(r);
      if (r() < 0.6) MUTATIONS[pick(r, names)](rec, r);
      return rec;
    });
    const input = file(...records);
    const snapshot = JSON.stringify(input);
    deepFreeze(input); // any write attempt would throw in this strict-mode module
    const a = evaluateEvidence(input, { hypothetical: r() < 0.5 });
    const b = evaluateEvidence(input, { hypothetical: a.hypothetical });
    assert.deepEqual(a, b, where);
    assert.equal(JSON.stringify(input), snapshot, where);
    assert.ok(Object.isFrozen(a) && Object.isFrozen(a.counts), where);
    // Evaluating other inputs in between does not change the answer for this one.
    evaluateEvidence(file(validRecord(r)));
    assert.deepEqual(evaluateEvidence(input, { hypothetical: a.hypothetical }), a, where);
  });
});
