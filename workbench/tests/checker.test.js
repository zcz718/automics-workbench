import test from 'node:test';
import assert from 'node:assert/strict';

import { ASSAYS, KINDS, STATES, SELECTED_FILE, checkRecord, evaluateEvidence, inRepeat } from '../js/checker.js';
import { EXPECTED_TRANSCRIPT_STRAND, INTERVAL } from '../js/config.js';

// ---------- helpers ----------

function validRecord(overrides = {}) {
  return {
    kind: KINDS.LINKED,
    copyId: 'copy-1',
    cellLine: 'H838',
    build: 'hg19',
    assay: ASSAYS.CAP_AWARE_PAIR,
    start: {
      copyId: 'copy-1',
      assay: ASSAYS.CAP_AWARE_PAIR,
      chrom: 'chr6',
      pos: 105384898,
      transcriptStrand: '+',
      capped: true,
      uniquelyMapped: true,
    },
    gene: {
      copyId: 'copy-1',
      assay: ASSAYS.CAP_AWARE_PAIR,
      gene: 'LIN28B',
      transcriptStrand: '+',
      transcriptSpecific: true,
    },
    ...overrides,
  };
}

function withStart(changes) {
  const r = validRecord();
  Object.assign(r.start, changes);
  return r;
}
function withGene(changes) {
  const r = validRecord();
  Object.assign(r.gene, changes);
  return r;
}

function junctionRecord(changes = {}) {
  return {
    kind: KINDS.JUNCTION,
    cellLine: 'H838',
    build: 'hg19',
    assay: ASSAYS.JUNCTION,
    junction: {
      chrom: 'chr6',
      donorExon: { id: 'exon-A', associatedWithAluJb: true },
      targetExon: { id: 'exon-B', gene: 'LIN28B' },
      uniquelyMapped: true,
      strandCompatible: true,
      ...changes,
    },
  };
}

const file = (...records) => ({ name: 'made-up.json', records });
const state = (...records) => evaluateEvidence(file(...records)).state;

function deepFreeze(o) {
  if (o && typeof o === 'object' && !Object.isFrozen(o)) {
    Object.freeze(o);
    Object.values(o).forEach(deepFreeze);
  }
  return o;
}

function removePath(obj, path) {
  const parts = path.split('.');
  let target = obj;
  for (const p of parts.slice(0, -1)) target = target[p];
  delete target[parts.at(-1)];
  return obj;
}

// ---------- the real case ----------

test('the real selected file lists starting places only, and the checker says so', () => {
  const r = evaluateEvidence(SELECTED_FILE);
  assert.equal(r.state, STATES.NO_PAIRS);
  assert.equal(r.checkedHere, false);
  assert.equal(r.hypothetical, false);
  assert.equal(
    r.title,
    'The public file here leaves out the pairs of readings that would show this, so the Workbench cannot check the connection itself.',
  );
  assert.ok(!`${r.title} ${r.suitability} ${r.finding}`.includes('Checked here'));
});

test('the start-positions flag adds no evidence; records are judged on their own fields', () => {
  const sneaky = { ...SELECTED_FILE, records: [validRecord()] };
  assert.equal(evaluateEvidence(sneaky).state, STATES.CHECKED, 'records, if present, are judged on their own fields');
  assert.equal(evaluateEvidence({ startPositionsOnly: 'yes' }).state, STATES.INELIGIBLE);
  assert.equal(evaluateEvidence({ startPositionsOnly: false }).state, STATES.INELIGIBLE);
});

test('no file: not checked, never says "Checked here"', () => {
  for (const input of [null, undefined]) {
    const r = evaluateEvidence(input);
    assert.equal(r.state, STATES.NO_FILE);
    assert.equal(r.checkedHere, false);
    assert.equal(r.hypothetical, false);
    const text = [r.title, r.suitability, r.finding].join(' ');
    assert.ok(!text.includes('Checked here'));
    assert.match(r.title, /has not checked/);
  }
});

// ---------- the qualifying match ----------

test('a complete single record on one RNA copy is "Checked here"', () => {
  const r = evaluateEvidence(file(validRecord()));
  assert.equal(r.state, STATES.CHECKED);
  assert.equal(r.checkedHere, true);
  assert.equal(r.beginningOpen, false);
  assert.equal(r.title, 'Checked here.');
});

test('a single qualifying record is enough; no read-count cutoff is applied', () => {
  assert.equal(state(validRecord()), STATES.CHECKED);
  assert.equal(state(validRecord(), validRecord()), STATES.CHECKED);
});

test('hypothetical mode labels both the title and the body, and keeps the same decision', () => {
  const r = evaluateEvidence(file(validRecord()), { hypothetical: true });
  assert.equal(r.state, STATES.CHECKED);
  assert.equal(r.hypothetical, true);
  assert.match(r.title, /^Hypothetical result\./);
  assert.match(r.suitability, /^Hypothetical scenario/);
  assert.match(r.finding, /^Hypothetical scenario/);
  const none = evaluateEvidence(null, { hypothetical: true });
  assert.match(none.title, /^Hypothetical result\./);
});

// ---------- boundaries of the repeat ----------

test('interval is zero-based half-open on chr6', () => {
  assert.equal(INTERVAL.start, 105384699);
  assert.equal(INTERVAL.end, 105384994);
  assert.equal(inRepeat('chr6', 105384699), true);
  assert.equal(inRepeat('chr6', 105384993), true);
  assert.equal(inRepeat('chr6', 105384698), false);
  assert.equal(inRepeat('chr6', 105384994), false);
  assert.equal(inRepeat('chr7', 105384800), false);
  assert.equal(inRepeat('chr6', 105384800.5), false);
});

test('first and last base inside the repeat qualify; neighbours outside do not', () => {
  assert.equal(state(withStart({ pos: 105384699 })), STATES.CHECKED);
  assert.equal(state(withStart({ pos: 105384993 })), STATES.CHECKED);
  assert.equal(state(withStart({ pos: 105384698 })), STATES.ZERO);
  assert.equal(state(withStart({ pos: 105384994 })), STATES.ZERO);
});

// ---------- valid but not matching: zero matches, file stays suitable ----------

test('suitable files can yield zero matches', () => {
  const cases = [
    withStart({ chrom: 'chr7' }),
    withStart({ capped: false }),
    withStart({ uniquelyMapped: false }),
    withGene({ gene: 'LIN28A' }),
    withGene({ transcriptSpecific: false }),
  ];
  for (const rec of cases) {
    const r = evaluateEvidence(file(rec));
    assert.equal(r.state, STATES.ZERO);
    assert.equal(r.checkedHere, false);
    assert.match(r.suitability, /^Suitable/);
    assert.match(r.finding, /does not show that the link is absent/);
  }
});

test('a start-only record on its own is zero matches', () => {
  const startOnly = { kind: KINDS.START, copyId: 'copy-1', cellLine: 'H838', build: 'hg19', assay: ASSAYS.CAP_AWARE_PAIR, start: validRecord().start };
  assert.equal(state(startOnly), STATES.ZERO);
});

// ---------- missing, wrong and unknown fields make the file ineligible ----------

test('every required field is needed, none is borrowed from elsewhere', () => {
  const paths = [
    'kind', 'copyId', 'cellLine', 'build', 'assay', 'start', 'gene',
    'start.copyId', 'start.assay', 'start.chrom', 'start.pos', 'start.transcriptStrand', 'start.capped', 'start.uniquelyMapped',
    'gene.copyId', 'gene.assay', 'gene.gene', 'gene.transcriptStrand', 'gene.transcriptSpecific',
  ];
  for (const path of paths) {
    const r = evaluateEvidence(file(removePath(validRecord(), path)));
    assert.equal(r.state, STATES.INELIGIBLE, `removing ${path}`);
    assert.equal(r.checkedHere, false, `removing ${path}`);
  }
});

test('wrong or unknown values are ineligible, not guessed', () => {
  const bad = [
    validRecord({ cellLine: 'H1299' }),
    validRecord({ cellLine: 'h838' }),
    validRecord({ build: 'hg38' }),
    validRecord({ build: 'unknown' }),
    validRecord({ assay: 'unknown' }),
    validRecord({ assay: ASSAYS.JUNCTION }),
    validRecord({ kind: 'mystery' }),
    validRecord({ copyId: '' }),
    validRecord({ copyId: '   ' }),
    validRecord({ copyId: 'unknown' }),
    withStart({ copyId: '' }),
    withGene({ copyId: null }),
    withStart({ transcriptStrand: 'unknown' }),
    withGene({ transcriptStrand: '.' }),
    withStart({ capped: 'yes' }),
    withStart({ capped: null }),
    withStart({ uniquelyMapped: 'unknown' }),
    withGene({ transcriptSpecific: 1 }),
    withStart({ pos: '105384898' }),
    withStart({ pos: 105384898.5 }),
    'a string',
    42,
    null,
  ];
  for (const rec of bad) {
    assert.equal(state(rec), STATES.INELIGIBLE, JSON.stringify(rec));
  }
});

test('ineligible results name the reason in plain words', () => {
  const r = evaluateEvidence(file(validRecord({ build: 'hg38' })));
  assert.equal(r.state, STATES.INELIGIBLE);
  assert.match(r.suitability, /^Not suitable\./);
  assert.match(r.suitability, /hg38, not hg19/);
});

test('empty or unreadable files are ineligible', () => {
  for (const input of [{}, { records: [] }, { records: 'x' }, [], 'text', 7]) {
    assert.equal(evaluateEvidence(input).state, STATES.INELIGIBLE);
  }
});

test('an unusable record cannot be rescued by a neighbour, but a clean record still counts', () => {
  const broken = removePath(validRecord(), 'start.capped');
  assert.equal(state(broken), STATES.INELIGIBLE);
  const r = evaluateEvidence(file(broken, validRecord()));
  assert.equal(r.state, STATES.CHECKED);
  assert.deepEqual(r.counts, { records: 2, usable: 1, unusable: 1, matched: 1 });
});

// ---------- mixed valid and unusable files ----------

test('a mixed file names and counts the unusable records it left out', () => {
  const broken = removePath(validRecord(), 'cellLine');
  const r = evaluateEvidence(file(broken, validRecord()));
  assert.equal(r.state, STATES.CHECKED);
  assert.match(r.suitability, /^Suitable for this question\. 1 of 2 records could not be used and was left out\./);
  assert.match(r.suitability, /Record 1: cell line is missing/);
  assert.deepEqual([...r.excluded], ['Record 1: cell line is missing']);
});

test('the left-out note uses plural wording and appears for non-match results too', () => {
  const a = removePath(validRecord(), 'build');
  const b = validRecord({ cellLine: 'H1299' });
  const r = evaluateEvidence(file(a, b, junctionRecord()));
  assert.equal(r.state, STATES.SPLICE);
  assert.match(r.suitability, /2 of 3 records could not be used and were left out\./);
  assert.equal(r.counts.unusable, 2);
  const z = evaluateEvidence(file(a, withStart({ capped: false })));
  assert.equal(z.state, STATES.ZERO);
  assert.match(z.suitability, /1 of 2 records could not be used/);
});

test('a clean file has no left-out note', () => {
  const r = evaluateEvidence(file(validRecord()));
  assert.equal(r.suitability, 'Suitable for this question.');
  assert.equal(r.excluded.length, 0);
});

test('counts come from evaluation, including the number of qualifying matches', () => {
  const r = evaluateEvidence(file(validRecord(), validRecord(), removePath(validRecord(), 'gene'), withStart({ capped: false })));
  assert.deepEqual(r.counts, { records: 4, usable: 3, unusable: 1, matched: 2 });
  assert.match(r.finding, /Qualifying records matched: 2\./);
});

test('the match text says what was read and that no cutoff is applied', () => {
  const r = evaluateEvidence(file(validRecord()), { hypothetical: true });
  assert.match(r.finding, /Qualifying record matched: 1\./);
  assert.match(r.finding, /structured experiment records, not raw alignment files/);
  assert.match(r.finding, /No read-count or alignment-quality cutoff is applied/);
});

// ---------- mixed molecules and split records ----------

test('readings with different copy IDs are not tied to one RNA copy', () => {
  assert.equal(state(withGene({ copyId: 'copy-2' })), STATES.DIFFERENT);
  assert.equal(state(withStart({ copyId: 'copy-2' })), STATES.DIFFERENT);
  assert.equal(state(validRecord({ copyId: 'copy-9' })), STATES.DIFFERENT);
});

test('readings from different assays or orientations are not compatible, and are not called different copies', () => {
  assert.equal(state(withGene({ assay: ASSAYS.JUNCTION })), STATES.NOT_COMPATIBLE);
  assert.equal(state(withStart({ assay: ASSAYS.JUNCTION })), STATES.NOT_COMPATIBLE);
  assert.equal(state(withGene({ transcriptStrand: '-' })), STATES.NOT_COMPATIBLE);
  assert.equal(state(withStart({ transcriptStrand: '-' })), STATES.NOT_COMPATIBLE);
  const r = evaluateEvidence(file(withGene({ transcriptStrand: '-' })));
  assert.equal(r.checkedHere, false);
  assert.match(r.title, /do not fit the RNA this check expects/);
  assert.ok(!/different RNA copy|same RNA copy|same piece/i.test(`${r.title} ${r.finding}`));
  assert.ok(!`${r.title} ${r.suitability} ${r.finding}`.includes('Checked here'));
});

test('the expected transcript strand is required on both readings, not just agreement', () => {
  const bothMinus = validRecord();
  bothMinus.start.transcriptStrand = '-';
  bothMinus.gene.transcriptStrand = '-';
  const r = evaluateEvidence(file(bothMinus));
  assert.equal(r.state, STATES.NOT_COMPATIBLE);
  assert.equal(r.checkedHere, false);
  assert.equal(EXPECTED_TRANSCRIPT_STRAND, '+');
  assert.equal(state(validRecord()), STATES.CHECKED);
});

test('the transcript strand never comes from a score sign', () => {
  const rec = validRecord();
  rec.start.score = -7;
  rec.gene.score = -7;
  assert.equal(state(rec), STATES.CHECKED);
  const wrong = validRecord();
  wrong.start.transcriptStrand = '-';
  wrong.gene.transcriptStrand = '-';
  wrong.start.score = 7;
  assert.equal(state(wrong), STATES.NOT_COMPATIBLE);
});

test('different copy IDs take priority over a wrong direction', () => {
  const rec = validRecord();
  rec.gene.copyId = 'copy-2';
  rec.gene.transcriptStrand = '-';
  assert.equal(state(rec), STATES.DIFFERENT);
});

test('placeholder-only IDs count as missing, in every ID field', () => {
  const placeholders = ['*', '.', '?', '-', '--', '___', '!!!', '—', '   ', '\t', '/', '#'];
  for (const p of placeholders) {
    const allThree = validRecord();
    allThree.copyId = p;
    allThree.start.copyId = p;
    allThree.gene.copyId = p;
    const r = evaluateEvidence(file(allThree));
    assert.equal(r.state, STATES.INELIGIBLE, `all three IDs "${p}"`);
    assert.equal(r.checkedHere, false, `all three IDs "${p}"`);

    for (const field of ['record', 'start', 'gene']) {
      const rec = validRecord();
      if (field === 'record') rec.copyId = p;
      else rec[field].copyId = p;
      assert.equal(state(rec), STATES.INELIGIBLE, `${field} ID "${p}"`);
    }
  }
});

test('IDs that contain a letter or digit are still accepted', () => {
  for (const id of ['a', '7', 'copy-1', 'read_0042', 'é']) {
    const rec = validRecord();
    rec.copyId = id;
    rec.start.copyId = id;
    rec.gene.copyId = id;
    assert.equal(state(rec), STATES.CHECKED, id);
  }
});

test('different-copies never says "Checked here"', () => {
  const r = evaluateEvidence(file(withGene({ copyId: 'copy-2' })));
  assert.equal(r.checkedHere, false);
  assert.ok(!`${r.title} ${r.suitability} ${r.finding}`.includes('Checked here'));
  assert.match(r.finding, /not connected to the gene/);
});

test('split records never combine, even with the same copy ID', () => {
  const full = validRecord();
  const startOnly = { kind: KINDS.START, copyId: 'copy-1', cellLine: 'H838', build: 'hg19', assay: ASSAYS.CAP_AWARE_PAIR, start: full.start };
  const geneOnly = { kind: KINDS.GENE, copyId: 'copy-1', cellLine: 'H838', build: 'hg19', assay: ASSAYS.CAP_AWARE_PAIR, gene: full.gene };
  const r = evaluateEvidence(file(startOnly, geneOnly));
  assert.equal(r.state, STATES.DIFFERENT);
  assert.equal(r.checkedHere, false);
  assert.equal(state(geneOnly), STATES.ZERO);
});

function splitPair() {
  const full = validRecord();
  return {
    startOnly: { kind: KINDS.START, copyId: 'copy-1', cellLine: 'H838', build: 'hg19', assay: ASSAYS.CAP_AWARE_PAIR, start: full.start },
    geneOnly: { kind: KINDS.GENE, copyId: 'copy-1', cellLine: 'H838', build: 'hg19', assay: ASSAYS.CAP_AWARE_PAIR, gene: full.gene },
  };
}

test('wrong-strand split records are not compatible, not different copies', () => {
  for (const side of ['startOnly', 'geneOnly']) {
    const p = splitPair();
    const reading = side === 'startOnly' ? p.startOnly.start : p.geneOnly.gene;
    reading.transcriptStrand = '-';
    const r = evaluateEvidence(file(p.startOnly, p.geneOnly));
    assert.equal(r.state, STATES.NOT_COMPATIBLE, side);
    assert.equal(r.checkedHere, false, side);
    assert.equal(checkRecord(p[side]).outcome, 'incompatible', side);
  }
  const both = splitPair();
  both.startOnly.start.transcriptStrand = '-';
  both.geneOnly.gene.transcriptStrand = '-';
  assert.equal(state(both.startOnly, both.geneOnly), STATES.NOT_COMPATIBLE);
});

test('wrong-assay split records are not compatible, not different copies', () => {
  const p = splitPair();
  p.geneOnly.gene.assay = ASSAYS.JUNCTION;
  assert.equal(checkRecord(p.geneOnly).outcome, 'incompatible');
  assert.equal(state(p.startOnly, p.geneOnly), STATES.NOT_COMPATIBLE);
  const q = splitPair();
  q.startOnly.start.assay = 'other-experiment';
  assert.equal(state(q.startOnly, q.geneOnly), STATES.NOT_COMPATIBLE);
});

test('a split record whose own copy IDs disagree is reported as such, and the missing half is never described as present', () => {
  const p = splitPair();
  p.startOnly.start.copyId = 'copy-2';
  const c = checkRecord(p.startOnly);
  assert.equal(c.outcome, 'split-conflict');
  assert.equal(c.half, 'start');
  assert.equal(c.idConflict, true);
  const r = evaluateEvidence(file(p.startOnly));
  assert.equal(r.state, STATES.SPLIT_CONFLICT);
  assert.notEqual(r.state, STATES.DIFFERENT);
  assert.equal(r.checkedHere, false);
  assert.match(r.title, /A record gives two different RNA copy IDs for one reading\./);
  assert.match(r.finding, /One record holds a start in this repeat, but the record and its start reading carry different RNA copy IDs\./);
  assert.match(r.finding, /That record holds no LIN28B reading\./);
  assert.match(r.finding, /not compared with any other record/);
  assert.match(r.finding, /The question stays open\./);
  assert.ok(!/LIN28B reading (also )?appears|both appear/i.test(r.finding), r.finding);
  assert.ok(!`${r.title} ${r.suitability} ${r.finding}`.includes('Checked here'));
});

test('the mirror case: a gene-only record with disagreeing copy IDs never claims a starting place', () => {
  for (const where of ['record', 'reading']) {
    const p = splitPair();
    if (where === 'record') p.geneOnly.copyId = 'copy-2';
    else p.geneOnly.gene.copyId = 'copy-2';
    assert.equal(checkRecord(p.geneOnly).outcome, 'split-conflict', where);
    assert.equal(checkRecord(p.geneOnly).half, 'gene', where);
    const r = evaluateEvidence(file(p.geneOnly));
    assert.equal(r.state, STATES.SPLIT_CONFLICT, where);
    assert.match(r.finding, /One record holds a LIN28B reading, but the record and its LIN28B reading carry different RNA copy IDs\./, where);
    assert.match(r.finding, /That record holds no start in this repeat\./, where);
    assert.ok(!/start in this repeat (also )?appears|both appear|starting place/i.test(r.finding), r.finding);
  }
});

test('several self-contradictory split records are counted and described by the halves they hold', () => {
  const a = splitPair();
  a.startOnly.start.copyId = 'copy-2';
  const b = splitPair();
  b.startOnly.copyId = 'copy-3';
  const starts = evaluateEvidence(file(a.startOnly, b.startOnly));
  assert.equal(starts.state, STATES.SPLIT_CONFLICT);
  assert.match(starts.finding, /^2 records each hold a start in this repeat/);
  assert.match(starts.finding, /None of them holds a LIN28B reading\./);

  const g = splitPair();
  g.geneOnly.gene.copyId = 'copy-4';
  const both = evaluateEvidence(file(a.startOnly, g.geneOnly));
  assert.equal(both.state, STATES.SPLIT_CONFLICT, 'two self-contradictory halves are never compared');
  assert.match(both.finding, /2 records each hold only a start in this repeat or only a LIN28B reading/);
  assert.match(both.finding, /None of them holds both\./);
  assert.equal(both.counts.matched, 0);
});

test('a self-contradictory half is not compared with a well-formed half in another record', () => {
  const p = splitPair();
  p.startOnly.start.copyId = 'copy-2';
  const r = evaluateEvidence(file(p.startOnly, p.geneOnly));
  assert.equal(r.state, STATES.SPLIT_CONFLICT);
  assert.notEqual(r.state, STATES.DIFFERENT);
  assert.equal(r.checkedHere, false);
  const q = splitPair();
  q.geneOnly.copyId = 'copy-2';
  assert.equal(state(q.startOnly, q.geneOnly), STATES.SPLIT_CONFLICT);
});

test('wrong strand or wrong assay on a split record is not compatible even when its copy IDs also disagree', () => {
  const faults = {
    strand: (reading) => { reading.transcriptStrand = '-'; },
    assay: (reading) => { reading.assay = ASSAYS.JUNCTION; },
    both: (reading) => { reading.transcriptStrand = '-'; reading.assay = 'other-experiment'; },
  };
  for (const side of ['startOnly', 'geneOnly']) {
    for (const [name, fault] of Object.entries(faults)) {
      for (const idAt of ['record', 'reading']) {
        const p = splitPair();
        const rec = p[side];
        const reading = side === 'startOnly' ? rec.start : rec.gene;
        fault(reading);
        if (idAt === 'record') rec.copyId = 'copy-2';
        else reading.copyId = 'copy-2';
        const where = `${side} ${name} id-at-${idAt}`;
        const c = checkRecord(rec);
        assert.equal(c.outcome, 'incompatible', where);
        assert.equal(c.idConflict, true, where);
        assert.ok(c.problems.includes('the record and its reading carry different RNA copy IDs'), where);
        for (const records of [[rec], [p.startOnly, p.geneOnly]]) {
          const r = evaluateEvidence(file(...records));
          assert.equal(r.state, STATES.NOT_COMPATIBLE, `${where} (${records.length} records)`);
          assert.notEqual(r.state, STATES.DIFFERENT, where);
          assert.equal(r.checkedHere, false, where);
          assert.match(r.title, /do not fit the RNA this check expects/, where);
          assert.match(r.finding, /One record also carries different RNA copy IDs on the record and its own reading/, where);
        }
      }
    }
  }
});

test('a split record with only a wrong strand gets no copy-ID note', () => {
  const p = splitPair();
  p.startOnly.start.transcriptStrand = '-';
  const c = checkRecord(p.startOnly);
  assert.equal(c.outcome, 'incompatible');
  assert.equal(c.idConflict, false);
  const r = evaluateEvidence(file(p.startOnly, p.geneOnly));
  assert.equal(r.state, STATES.NOT_COMPATIBLE);
  assert.ok(!/copy IDs/.test(r.finding), r.finding);
});

test('well-formed separate halves still give different copies, and gain no copy-ID note', () => {
  const p = splitPair();
  assert.equal(checkRecord(p.startOnly).outcome, 'split-start');
  assert.equal(checkRecord(p.geneOnly).outcome, 'split-gene');
  assert.equal(checkRecord(p.startOnly).idConflict, false);
  const r = evaluateEvidence(file(p.startOnly, p.geneOnly));
  assert.equal(r.state, STATES.DIFFERENT);
  assert.ok(!/carries different RNA copy IDs on the record/.test(r.finding));
  // Separate halves with different copy IDs from each other, each consistent inside itself, are still different copies.
  const q = splitPair();
  q.geneOnly.copyId = 'copy-7';
  q.geneOnly.gene.copyId = 'copy-7';
  assert.equal(state(q.startOnly, q.geneOnly), STATES.DIFFERENT);
});

test('a self-contradictory half beside valid halves is named in the different-copies result', () => {
  const p = splitPair();
  const extra = splitPair().startOnly;
  extra.start.copyId = 'copy-2';
  const r = evaluateEvidence(file(p.startOnly, p.geneOnly, extra));
  assert.equal(r.state, STATES.DIFFERENT);
  assert.match(r.finding, /One record also carries different RNA copy IDs on the record and its own reading, so it was not compared with any other record\./);
});

test('linked records keep their planned outcomes', () => {
  assert.equal(checkRecord(withGene({ copyId: 'copy-2' })).outcome, 'mismatch');
  assert.equal(state(withGene({ copyId: 'copy-2' })), STATES.DIFFERENT);
  assert.equal(state(withStart({ transcriptStrand: '-' })), STATES.NOT_COMPATIBLE);
  assert.equal(state(validRecord()), STATES.CHECKED);
  assert.equal(checkRecord(validRecord()).half, undefined);
});

test('the one-record positive rule is unchanged by split-record handling', () => {
  const p = splitPair();
  const r = evaluateEvidence(file(p.startOnly, p.geneOnly, validRecord()));
  assert.equal(r.state, STATES.CHECKED);
  assert.equal(r.counts.matched, 1);
  const conflicted = splitPair();
  conflicted.startOnly.start.copyId = 'copy-2';
  conflicted.geneOnly.copyId = 'copy-3';
  assert.equal(evaluateEvidence(file(conflicted.startOnly, conflicted.geneOnly)).counts.matched, 0);
});

test('hypothetical labelling covers the self-contradictory split result', () => {
  const p = splitPair();
  p.geneOnly.gene.copyId = 'copy-2';
  const r = evaluateEvidence(file(p.geneOnly), { hypothetical: true });
  assert.match(r.title, /^Hypothetical result\. A record gives two different RNA copy IDs/);
  assert.match(r.suitability, /^Hypothetical scenario with made-up data\. Suitable for this question\./);
  assert.match(r.finding, /^Hypothetical scenario with made-up data\. One record holds a LIN28B reading/);
});

test('compatible split halves are reported as different copies and never as a match', () => {
  const p = splitPair();
  const r = evaluateEvidence(file(p.startOnly, p.geneOnly));
  assert.equal(r.state, STATES.DIFFERENT);
  assert.equal(r.counts.matched, 0);
});

test('a tampered copy of a valid record loses the match', () => {
  const rec = validRecord();
  assert.equal(state(rec), STATES.CHECKED);
  const tampered = structuredClone(rec);
  tampered.gene.copyId = 'copy-1 ';
  assert.equal(state(tampered), STATES.DIFFERENT);
  const tampered2 = structuredClone(rec);
  tampered2.start.pos = 105384994;
  assert.equal(state(tampered2), STATES.ZERO);
});

// ---------- ordinary splices ----------

test('a splice alone says two pieces sit together and leaves the beginning open', () => {
  const r = evaluateEvidence(file(junctionRecord()));
  assert.equal(r.state, STATES.SPLICE);
  assert.equal(r.checkedHere, false);
  assert.equal(r.beginningOpen, true);
  assert.match(r.title, /Two pieces sit together/);
  assert.match(r.finding, /Where that copy began is still open/);
  assert.ok(!`${r.title} ${r.finding}`.includes('Checked here'));
});

test('a splice must identify the donor and target exon', () => {
  const noDonorId = junctionRecord();
  delete noDonorId.junction.donorExon.id;
  const noTargetId = junctionRecord();
  delete noTargetId.junction.targetExon.id;
  const noDonor = junctionRecord();
  delete noDonor.junction.donorExon;
  const noTarget = junctionRecord();
  delete noTarget.junction.targetExon;
  for (const rec of [noDonorId, noTargetId, noDonor, noTarget]) {
    assert.equal(state(rec), STATES.INELIGIBLE);
  }
});

test('proximity is not enough: the donor exon must be the AluJb-associated exon', () => {
  const notAssociated = junctionRecord();
  notAssociated.junction.donorExon.associatedWithAluJb = false;
  assert.equal(state(notAssociated), STATES.ZERO);
  const unknown = junctionRecord();
  unknown.junction.donorExon.associatedWithAluJb = 'unknown';
  assert.equal(state(unknown), STATES.INELIGIBLE);
});

test('other splice mismatches are zero matches or ineligible, never a result', () => {
  assert.equal(state(junctionRecord({ targetExon: { id: 'x', gene: 'LIN28A' } })), STATES.ZERO);
  assert.equal(state(junctionRecord({ strandCompatible: false })), STATES.ZERO);
  assert.equal(state(junctionRecord({ uniquelyMapped: false })), STATES.ZERO);
  assert.equal(state(junctionRecord({ chrom: 'chr7' })), STATES.ZERO);
  assert.equal(state(junctionRecord({ strandCompatible: 'maybe' })), STATES.INELIGIBLE);
});

test('a junction needs a junction assay and a cap-aware record cannot be a junction', () => {
  const wrongAssay = junctionRecord();
  wrongAssay.assay = ASSAYS.CAP_AWARE_PAIR;
  assert.equal(state(wrongAssay), STATES.INELIGIBLE);
});

test('a splice never turns into "Checked here", but a real match beside it still does', () => {
  assert.equal(state(junctionRecord(), junctionRecord()), STATES.SPLICE);
  assert.equal(state(junctionRecord(), validRecord()), STATES.CHECKED);
});

// ---------- record-level detail and determinism ----------

test('checkRecord reports outcomes per record', () => {
  assert.equal(checkRecord(validRecord()).outcome, 'match');
  assert.equal(checkRecord(withGene({ copyId: 'z' })).outcome, 'mismatch');
  assert.equal(checkRecord(withStart({ capped: false })).outcome, 'no-match');
  assert.equal(checkRecord(junctionRecord()).outcome, 'splice');
  assert.equal(checkRecord(null).usable, false);
});

test('the checker is deterministic and does not modify its input', () => {
  const input = deepFreeze(file(validRecord(), junctionRecord(), withGene({ copyId: 'q' })));
  const a = evaluateEvidence(input);
  const b = evaluateEvidence(input);
  assert.deepEqual(a, b);
  assert.equal(a.state, STATES.CHECKED);
});
