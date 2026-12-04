// Deterministic evidence checker. Pure functions, no DOM, no network, no clock.
//
// Rule (approved 3 Dec 2026): say "Checked here" only when one record shows,
// on its own, a uniquely placed capped beginning inside this repeat AND a
// LIN28B-specific transcript reading, both tied to the same RNA copy, from the
// same kind of experiment, on the transcript strand expected for LIN28B.
// Fields are never borrowed from another record. No read-count or
// alignment-quality cutoff is applied.

import { EXPECTED_TRANSCRIPT_STRAND, INTERVAL, SAMPLE } from './config.js';

export const ASSAYS = Object.freeze({
  CAP_AWARE_PAIR: 'cap-aware-paired-end',
  JUNCTION: 'rna-seq-junction',
});

export const KINDS = Object.freeze({
  LINKED: 'linked-fragment', // start reading and gene reading together in one record
  START: 'start-anchor', // start reading only
  GENE: 'gene-anchor', // gene reading only
  JUNCTION: 'junction', // ordinary splice read
});

export const STATES = Object.freeze({
  NO_FILE: 'no-file', // nothing is open
  NO_PAIRS: 'no-pairs', // the selected file lists starting places only
  INELIGIBLE: 'ineligible',
  ZERO: 'zero-matches',
  SPLICE: 'splice-only',
  DIFFERENT: 'different-copies', // a linked record's readings carry different RNA copy IDs, or well-formed halves sit in separate records
  NOT_COMPATIBLE: 'not-compatible', // wrong experiment mix or wrong transcript direction, linked or split
  SPLIT_CONFLICT: 'split-record-conflict', // a start-only or gene-only record disagrees with itself about the RNA copy ID
  CHECKED: 'checked-here',
});

// The real selected file: public start positions. It keeps no pairs or junctions.
export const SELECTED_FILE = Object.freeze({ name: SAMPLE.file, startPositionsOnly: true });

const TARGET_GENE = 'LIN28B';
const STRANDS = ['+', '-'];
const UNKNOWN_WORDS = ['unknown', 'n/a', 'na', 'none', 'null', 'undefined', 'tbd'];

const KIND_ASSAY = Object.freeze({
  [KINDS.LINKED]: ASSAYS.CAP_AWARE_PAIR,
  [KINDS.START]: ASSAYS.CAP_AWARE_PAIR,
  [KINDS.GENE]: ASSAYS.CAP_AWARE_PAIR,
  [KINDS.JUNCTION]: ASSAYS.JUNCTION,
});

const isObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
// An identifier needs at least one letter or digit. Placeholders such as "*", ".", "?" or "-" are missing.
const isId = (v) => typeof v === 'string' && /[\p{L}\p{N}]/u.test(v) && !UNKNOWN_WORDS.includes(v.trim().toLowerCase());
const shown = (v) => String(v).slice(0, 40);

export function inRepeat(chrom, pos) {
  return chrom === INTERVAL.chrom && Number.isSafeInteger(pos) && pos >= INTERVAL.start && pos < INTERVAL.end;
}

// ---------- per-record checks ----------

function makeNeed(problems, label) {
  return (cond, message) => {
    if (!cond) problems.push(`${label}: ${message}`);
  };
}

function readStart(a, problems) {
  if (!isObject(a)) {
    problems.push('start reading is missing');
    return;
  }
  const need = makeNeed(problems, 'start reading');
  need(isId(a.copyId), 'RNA copy ID is missing');
  need(isId(a.assay), 'experiment type is missing');
  need(isId(a.chrom), 'chromosome is missing');
  need(Number.isSafeInteger(a.pos) && a.pos >= 0, 'position is missing or not a whole number');
  need(STRANDS.includes(a.transcriptStrand), 'direction of the RNA is missing or unknown');
  need(typeof a.capped === 'boolean', 'whether the start is capped is missing or unknown');
  need(typeof a.uniquelyMapped === 'boolean', 'whether the reading has one clear place is missing or unknown');
}

function readGene(a, problems) {
  if (!isObject(a)) {
    problems.push('gene reading is missing');
    return;
  }
  const need = makeNeed(problems, 'gene reading');
  need(isId(a.copyId), 'RNA copy ID is missing');
  need(isId(a.assay), 'experiment type is missing');
  need(isId(a.gene), 'gene name is missing');
  need(STRANDS.includes(a.transcriptStrand), 'direction of the RNA is missing or unknown');
  need(typeof a.transcriptSpecific === 'boolean', 'whether the reading is specific to LIN28B is missing or unknown');
}

function readJunction(j, problems) {
  if (!isObject(j)) {
    problems.push('join details are missing');
    return;
  }
  const need = makeNeed(problems, 'join');
  need(isId(j.chrom), 'chromosome is missing');
  need(isObject(j.donorExon) && isId(j.donorExon.id), 'the RNA piece from the repeat region is not identified');
  need(
    isObject(j.donorExon) && typeof j.donorExon.associatedWithAluJb === 'boolean',
    'it is not stated whether that piece belongs to the repeat region',
  );
  need(isObject(j.targetExon) && isId(j.targetExon.id), 'the RNA piece from LIN28B is not identified');
  need(isObject(j.targetExon) && isId(j.targetExon.gene), 'the gene of that piece is missing');
  need(typeof j.uniquelyMapped === 'boolean', 'whether the join has one clear place is missing or unknown');
  need(typeof j.strandCompatible === 'boolean', 'whether the direction fits is missing or unknown');
}

const startQualifies = (a) => inRepeat(a.chrom, a.pos) && a.capped === true && a.uniquelyMapped === true;
const geneQualifies = (a) => a.gene === TARGET_GENE && a.transcriptSpecific === true;
const spliceQualifies = (j) =>
  j.chrom === INTERVAL.chrom &&
  j.donorExon.associatedWithAluJb === true &&
  j.targetExon.gene === TARGET_GENE &&
  j.uniquelyMapped === true &&
  j.strandCompatible === true;

// Outcome is one of: 'unusable', 'no-match', 'match', 'mismatch' (a linked record with different copies),
// 'incompatible' (wrong experiment mix or wrong transcript direction),
// 'split-conflict' (a start-only or gene-only record whose own copy IDs disagree),
// 'split-start', 'split-gene' (a well-formed, internally consistent half in its own record), 'splice'.
// Split records also carry `half` ('start' or 'gene') and `idConflict` (its own copy IDs disagree).
export function checkRecord(rec) {
  if (!isObject(rec)) return { usable: false, outcome: 'unusable', problems: ['the record is not an object'] };

  const problems = [];
  if (rec.cellLine !== SAMPLE.cellLine) {
    problems.push(isId(rec.cellLine) ? `cell line is ${shown(rec.cellLine)}, not ${SAMPLE.cellLine}` : 'cell line is missing');
  }
  if (rec.build !== INTERVAL.build) {
    problems.push(isId(rec.build) ? `genome build is ${shown(rec.build)}, not ${INTERVAL.build}` : 'genome build is missing');
  }

  const kind = rec.kind;
  const knownKind = typeof kind === 'string' && Object.hasOwn(KIND_ASSAY, kind);
  if (!knownKind) {
    problems.push('the record type is missing or unknown');
  } else if (rec.assay !== KIND_ASSAY[kind]) {
    problems.push(isId(rec.assay) ? `experiment type ${shown(rec.assay)} cannot be used for this record` : 'experiment type is missing');
  }

  if (knownKind) {
    if (kind !== KINDS.JUNCTION && !isId(rec.copyId)) problems.push('RNA copy ID is missing');
    if (kind === KINDS.LINKED || kind === KINDS.START) readStart(rec.start, problems);
    if (kind === KINDS.LINKED || kind === KINDS.GENE) readGene(rec.gene, problems);
    if (kind === KINDS.JUNCTION) readJunction(rec.junction, problems);
  }

  if (problems.length > 0) return { usable: false, outcome: 'unusable', problems };

  if (kind === KINDS.JUNCTION) {
    return { usable: true, outcome: spliceQualifies(rec.junction) ? 'splice' : 'no-match', problems: [] };
  }
  if (kind === KINDS.START || kind === KINDS.GENE) {
    const reading = kind === KINDS.START ? rec.start : rec.gene;
    const qualifies = kind === KINDS.START ? startQualifies(reading) : geneQualifies(reading);
    if (!qualifies) return { usable: true, outcome: 'no-match', problems: [] };
    // A split record must agree with its own reading before it can count as half of a pair.
    // A wrong experiment type or direction is reported as such, even when the copy IDs also disagree.
    // A record that only contradicts itself on copy IDs is reported on its own and never compared.
    const half = kind === KINDS.START ? 'start' : 'gene';
    const idConflict = rec.copyId !== reading.copyId;
    const misfits = [];
    if (rec.assay !== reading.assay) misfits.push('the record and its reading come from different experiment types');
    if (reading.transcriptStrand !== EXPECTED_TRANSCRIPT_STRAND) misfits.push('the reading does not run in the direction expected for LIN28B');
    const idProblem = 'the record and its reading carry different RNA copy IDs';
    if (misfits.length) {
      return { usable: true, outcome: 'incompatible', half, idConflict, problems: idConflict ? [...misfits, idProblem] : misfits };
    }
    if (idConflict) return { usable: true, outcome: 'split-conflict', half, idConflict, problems: [idProblem] };
    return { usable: true, outcome: `split-${half}`, half, idConflict, problems: [] };
  }

  // Linked fragment: both readings must qualify on their own, then belong together.
  const { start, gene } = rec;
  if (!(startQualifies(start) && geneQualifies(gene))) return { usable: true, outcome: 'no-match', problems: [] };

  // Different copy IDs: the readings may come from different pieces of RNA.
  if (!(rec.copyId === start.copyId && start.copyId === gene.copyId)) {
    return { usable: true, outcome: 'mismatch', problems: ['the readings carry different RNA copy IDs'] };
  }

  // Same copy, but the readings do not fit the expected experiment or transcript direction.
  const misfits = [];
  if (!(rec.assay === start.assay && start.assay === gene.assay)) misfits.push('the readings come from different experiment types');
  if (start.transcriptStrand !== EXPECTED_TRANSCRIPT_STRAND || gene.transcriptStrand !== EXPECTED_TRANSCRIPT_STRAND) {
    misfits.push('the readings do not run in the direction expected for LIN28B');
  }
  return { usable: true, outcome: misfits.length ? 'incompatible' : 'match', problems: misfits };
}

// ---------- whole-input evaluation ----------

const TEXT = {
  [STATES.NO_FILE]: {
    title: 'The Workbench has not checked the connection to LIN28B.',
    suitability: 'Nothing to check yet. No file with paired readings is open.',
    finding: 'The paper reports a connection, but the Workbench has not examined those readings.',
  },
  [STATES.NO_PAIRS]: {
    title:
      'The public file here leaves out the pairs of readings that would show this, so the Workbench cannot check the connection itself.',
    suitability: 'This file lists starting places only.',
    finding: 'The paper reports the connection. The Workbench has not examined those readings.',
  },
  [STATES.INELIGIBLE]: {
    title: 'This file cannot answer the question.',
    suitability: 'Not suitable.',
    finding: 'Nothing can be said about the connection from this file.',
  },
  [STATES.ZERO]: {
    title: 'No matching pair was found.',
    suitability: 'Suitable for this question.',
    finding:
      'No single RNA copy in this file shows both a capped beginning inside this repeat and a LIN28B reading. The question stays open. This does not show that the link is absent.',
  },
  [STATES.SPLICE]: {
    title: 'Two pieces sit together in RNA.',
    suitability: 'Suitable for this question.',
    finding:
      'One piece comes from the region containing this repeat. The other comes from LIN28B. Where that copy began is still open.',
  },
  [STATES.DIFFERENT]: {
    title: 'The readings are not tied to the same RNA copy.',
    suitability: 'Suitable for this question.',
    finding:
      'A start in this repeat and a LIN28B reading both appear, but the file does not show they came from one piece of RNA. The beginning is not connected to the gene. The question stays open.',
  },
  [STATES.NOT_COMPATIBLE]: {
    title: 'The readings do not fit the RNA this check expects.',
    suitability: 'Suitable for this question.',
    finding:
      'A start in this repeat or a LIN28B reading appears, but the readings come from different kinds of experiment or do not run in the direction expected for LIN28B. They do not count. The question stays open.',
  },
  [STATES.SPLIT_CONFLICT]: {
    title: 'A record gives two different RNA copy IDs for one reading.',
    suitability: 'Suitable for this question.',
    finding: '', // built from the halves actually present, see conflictFinding()
  },
  [STATES.CHECKED]: {
    title: 'Checked here.',
    suitability: 'Suitable for this question.',
    finding:
      'A record in this file shows a capped beginning inside this repeat and a LIN28B reading, both from the same piece of RNA, in H838.',
  },
};

const plural = (n, one, many) => (n === 1 ? one : many);

function excludedNote(counts, excluded) {
  if (!counts.unusable) return '';
  const n = counts.unusable;
  const head = ` ${n} of ${counts.records} ${plural(counts.records, 'record', 'records')} could not be used and ${plural(n, 'was', 'were')} left out.`;
  return excluded.length ? `${head} ${excluded.join('; ')}.` : head;
}

function checkedNote(counts) {
  const m = counts.matched;
  return ` Qualifying ${plural(m, 'record', 'records')} matched: ${m}. The check read structured experiment records, not raw alignment files. No read-count or alignment-quality cutoff is applied.`;
}

// Describes only the half each self-contradictory record actually holds. Never says the other half appears.
function conflictFinding({ start, gene }) {
  const n = start + gene;
  let what;
  if (gene === 0) {
    what =
      n === 1
        ? 'One record holds a start in this repeat, but the record and its start reading carry different RNA copy IDs. That record holds no LIN28B reading.'
        : `${n} records each hold a start in this repeat, but each carries one RNA copy ID on the record and a different one on its start reading. None of them holds a LIN28B reading.`;
  } else if (start === 0) {
    what =
      n === 1
        ? 'One record holds a LIN28B reading, but the record and its LIN28B reading carry different RNA copy IDs. That record holds no start in this repeat.'
        : `${n} records each hold a LIN28B reading, but each carries one RNA copy ID on the record and a different one on its LIN28B reading. None of them holds a start in this repeat.`;
  } else {
    what = `${n} records each hold only a start in this repeat or only a LIN28B reading, and each carries one RNA copy ID on the record and a different one on its own reading. None of them holds both.`;
  }
  return `${what} ${plural(n, 'It was', 'They were')} not compared with any other record. The question stays open.`;
}

function conflictNote(n) {
  if (!n) return '';
  return n === 1
    ? ' One record also carries different RNA copy IDs on the record and its own reading, so it was not compared with any other record.'
    : ` ${n} records also carry different RNA copy IDs on the record and their own reading, so they were not compared with any other record.`;
}

function build(
  state,
  { hypothetical, reasons = [], excluded = [], conflict = { start: 0, gene: 0 }, counts = { records: 0, usable: 0, unusable: 0, matched: 0 } },
) {
  const t = TEXT[state];
  const prefixTitle = hypothetical ? 'Hypothetical result. ' : '';
  const prefixBody = hypothetical ? 'Hypothetical scenario with made-up data. ' : '';
  let suitability = prefixBody + t.suitability;
  if (state === STATES.INELIGIBLE && reasons.length > 0) {
    suitability = `${prefixBody}Not suitable. ${reasons.join('; ')}.`;
  } else if (state !== STATES.INELIGIBLE) {
    suitability += excludedNote(counts, excluded);
  }
  let finding = prefixBody + (state === STATES.SPLIT_CONFLICT ? conflictFinding(conflict) : t.finding);
  if (state === STATES.CHECKED) finding += checkedNote(counts);
  if ([STATES.SPLICE, STATES.DIFFERENT, STATES.NOT_COMPATIBLE].includes(state)) finding += conflictNote(conflict.start + conflict.gene);
  return Object.freeze({
    state,
    checkedHere: state === STATES.CHECKED,
    beginningOpen: state !== STATES.CHECKED,
    hypothetical: Boolean(hypothetical),
    title: prefixTitle + t.title,
    suitability,
    finding,
    reasons: Object.freeze([...reasons]),
    excluded: Object.freeze([...excluded]),
    counts: Object.freeze({ ...counts }),
  });
}

function problemLines(checks, limit = 3) {
  const lines = [];
  checks.forEach((c, i) => {
    if (c.usable) return;
    c.problems.forEach((p) => {
      const line = `Record ${i + 1}: ${p}`;
      if (!lines.includes(line)) lines.push(line);
    });
  });
  return lines.slice(0, limit);
}

export function evaluateEvidence(input, { hypothetical = false } = {}) {
  if (input === null || input === undefined) return build(STATES.NO_FILE, { hypothetical });

  const hasRecords = isObject(input) && Array.isArray(input.records) && input.records.length > 0;
  if (isObject(input) && input.startPositionsOnly === true && !hasRecords) {
    return build(STATES.NO_PAIRS, { hypothetical });
  }

  if (!hasRecords) {
    return build(STATES.INELIGIBLE, {
      hypothetical,
      reasons: ['The file has no readable records'],
      counts: { records: Array.isArray(input?.records) ? input.records.length : 0, usable: 0, unusable: 0, matched: 0 },
    });
  }

  const checks = input.records.map(checkRecord);
  const usable = checks.filter((c) => c.usable);
  const counts = {
    records: checks.length,
    usable: usable.length,
    unusable: checks.length - usable.length,
    matched: usable.filter((c) => c.outcome === 'match').length,
  };

  if (usable.length === 0) {
    return build(STATES.INELIGIBLE, { hypothetical, reasons: problemLines(checks), counts });
  }

  // Unusable records are never ignored silently. They are counted and named.
  const excluded = problemLines(checks);
  const outcomes = new Set(usable.map((c) => c.outcome));
  // Split records whose own copy IDs disagree, whatever else is wrong with them. They are named, never compared.
  const conflicted = usable.filter((c) => c.idConflict === true);
  const conflict = {
    start: conflicted.filter((c) => c.half === 'start').length,
    gene: conflicted.filter((c) => c.half === 'gene').length,
  };
  const done = (s) => build(s, { hypothetical, excluded, conflict, counts });
  if (outcomes.has('match')) return done(STATES.CHECKED);
  if (outcomes.has('splice')) return done(STATES.SPLICE);
  // Only well-formed, internally consistent halves are considered across separate records.
  if (outcomes.has('mismatch') || (outcomes.has('split-start') && outcomes.has('split-gene'))) return done(STATES.DIFFERENT);
  if (outcomes.has('incompatible')) return done(STATES.NOT_COMPATIBLE);
  if (outcomes.has('split-conflict')) return done(STATES.SPLIT_CONFLICT);
  return done(STATES.ZERO);
}
