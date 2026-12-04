import { DATA_URL, EXPECTED_ROWS_SHA256, INTERVAL, SAMPLE } from './config.js';
import { sha256Hex } from './digest.js';

// kind: 'load' (could not fetch or parse), 'shape' (unexpected structure),
// 'integrity' (checksum did not match or could not be computed).
export class DataError extends Error {
  constructor(kind, message) {
    super(message);
    this.name = 'DataError';
    this.kind = kind;
  }
}

function fail(message) {
  throw new DataError('shape', message);
}

export function validateShape(doc) {
  if (doc === null || typeof doc !== 'object' || Array.isArray(doc)) fail('The data file is not an object.');
  if (doc.sample !== SAMPLE.sample) fail('The data file is for a different sample.');
  if (doc.series !== SAMPLE.series) fail('The data file is from a different series.');
  if (doc.sourceFile !== SAMPLE.file) fail('The data file names a different source file.');
  if (doc.cellLine !== SAMPLE.cellLine) fail('The data file is for a different cell line.');
  if (doc.build !== INTERVAL.build) fail('The data file uses a different genome build.');
  if (doc.chrom !== INTERVAL.chrom) fail('The data file is for a different chromosome.');
  if (doc.intervalStart !== INTERVAL.start || doc.intervalEnd !== INTERVAL.end) {
    fail('The data file describes a different interval.');
  }
  if (!Array.isArray(doc.rows) || doc.rows.length === 0) fail('The data file has no rows.');

  let previous = -Infinity;
  for (const row of doc.rows) {
    if (!Array.isArray(row) || row.length !== 2) fail('A row is not a [position, score] pair.');
    const [position, score] = row;
    if (!Number.isSafeInteger(position) || !Number.isSafeInteger(score)) fail('A row holds a value that is not a whole number.');
    if (score === 0) fail('A row has a zero score.');
    if (position < INTERVAL.start || position >= INTERVAL.end) fail('A row lies outside the repeat.');
    if (position <= previous) fail('Rows are not in strictly ascending order.');
    previous = position;
  }
}

// Validates, then checks the digest, and only then returns numbers for display.
export async function verifySubset(doc, sha256 = sha256Hex) {
  validateShape(doc);

  let digest;
  try {
    digest = await sha256(JSON.stringify(doc.rows));
  } catch {
    throw new DataError('integrity', 'The checksum could not be computed here, so the numbers are withheld.');
  }
  if (digest !== EXPECTED_ROWS_SHA256) {
    throw new DataError('integrity', 'The saved positions do not match their recorded checksum.');
  }

  const rows = doc.rows.map(([position, score]) => Object.freeze({ position, score }));
  const count = rows.filter((r) => r.position >= INTERVAL.start && r.position < INTERVAL.end && r.score !== 0).length;
  return Object.freeze({
    rows: Object.freeze(rows),
    count,
    digest,
    meta: Object.freeze({
      title: String(doc.title ?? ''),
      scoreNote: String(doc.scoreNote ?? ''),
      coordinateNote: String(doc.coordinateNote ?? ''),
    }),
  });
}

export async function loadVerifiedSubset({ fetchImpl = globalThis.fetch, url = DATA_URL, sha256 } = {}) {
  let doc;
  try {
    const response = await fetchImpl(url, { cache: 'no-store' });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    doc = await response.json();
  } catch {
    throw new DataError('load', 'The saved data file could not be loaded.');
  }
  return verifySubset(doc, sha256);
}

export function describeDataError(error) {
  const kind = error instanceof DataError ? error.kind : 'load';
  if (kind === 'integrity') {
    return 'The saved data did not pass its integrity check. No counts, pictures or tables are shown.';
  }
  if (kind === 'shape') {
    return 'The saved data file is not in the expected form. No counts, pictures or tables are shown.';
  }
  return 'The saved data file could not be loaded. If you opened this page straight from a folder, start the local server described in the README instead. No counts, pictures or tables are shown.';
}
