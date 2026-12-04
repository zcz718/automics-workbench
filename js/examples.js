// Made-up teaching inputs. None of this is real H838 molecule data.
// Each builder returns a fresh object so no example can alter another or the real case.
// Visitor-facing labels and summaries use plain words. Technical field names stay in the records.

import { ASSAYS, KINDS } from './checker.js';

const NOTE = 'made-up';

function startReading(copyId, overrides = {}) {
  return {
    copyId,
    assay: ASSAYS.CAP_AWARE_PAIR,
    chrom: 'chr6',
    pos: 105384898,
    transcriptStrand: '+',
    capped: true,
    uniquelyMapped: true,
    ...overrides,
  };
}

function geneReading(copyId, overrides = {}) {
  return {
    copyId,
    assay: ASSAYS.CAP_AWARE_PAIR,
    gene: 'LIN28B',
    transcriptStrand: '+',
    transcriptSpecific: true,
    ...overrides,
  };
}

function linked(copyId, { start = {}, gene = {}, ...rest } = {}) {
  return {
    kind: KINDS.LINKED,
    copyId,
    cellLine: 'H838',
    build: 'hg19',
    assay: ASSAYS.CAP_AWARE_PAIR,
    start: startReading(copyId, start),
    gene: geneReading(copyId, gene),
    ...rest,
  };
}

export const EXAMPLES = Object.freeze([
  {
    id: 'no-file',
    label: 'No file is open',
    summary: 'Nothing has been opened, so there is nothing to check yet.',
    build: () => null,
  },
  {
    id: 'ineligible',
    label: 'A file that uses a different genome map',
    summary: 'The made-up file uses a different genome map (hg38), so its positions cannot be compared with this repeat.',
    build: () => ({
      name: `${NOTE}-hg38.json`,
      records: [linked(`${NOTE}-copy-1`, { build: 'hg38' })],
    }),
  },
  {
    id: 'zero-matches',
    label: 'A usable file with no matches',
    summary: 'The made-up file is usable, but its only start lies just outside this repeat.',
    build: () => ({
      name: `${NOTE}-no-match.json`,
      records: [linked(`${NOTE}-copy-1`, { start: { pos: 105384994 } })],
    }),
  },
  {
    id: 'splice-only',
    label: 'Two pieces joined',
    summary:
      'The made-up file joins a piece of RNA from the region containing this repeat to a piece from LIN28B. That shows the two pieces sit together. It does not show where the copy began.',
    build: () => ({
      name: `${NOTE}-splice.json`,
      records: [
        {
          kind: KINDS.JUNCTION,
          cellLine: 'H838',
          build: 'hg19',
          assay: ASSAYS.JUNCTION,
          junction: {
            chrom: 'chr6',
            donorExon: { id: `${NOTE}-exon-A`, associatedWithAluJb: true },
            targetExon: { id: `${NOTE}-exon-B`, gene: 'LIN28B' },
            uniquelyMapped: true,
            strandCompatible: true,
          },
        },
      ],
    }),
  },
  {
    id: 'different-copies',
    label: 'Readings from different RNA copies',
    summary:
      'In the made-up file, the start reading and the LIN28B reading are labelled as coming from different RNA copies, so they may not belong together.',
    build: () => ({
      name: `${NOTE}-mixed.json`,
      records: [linked(`${NOTE}-copy-1`, { gene: { copyId: `${NOTE}-copy-2` } })],
    }),
  },
  {
    id: 'cap-aware-match',
    label: 'Both readings from one RNA copy',
    summary:
      'In the made-up file, one record holds a capped start inside this repeat and a LIN28B reading. Both are labelled as the same RNA copy, come from the same kind of experiment, and run the way LIN28B is expected to.',
    build: () => ({
      name: `${NOTE}-match.json`,
      records: [linked(`${NOTE}-copy-1`)],
    }),
  },
  {
    id: 'mixed-file',
    label: 'A file with one unusable record and one match',
    summary:
      'The made-up file has two records. The first does not say which cells it came from, so it cannot be used. The second is the same kind of match as the example above. The result counts both.',
    build: () => {
      const unusable = linked(`${NOTE}-copy-9`);
      delete unusable.cellLine;
      return {
        name: `${NOTE}-mixed-records.json`,
        records: [unusable, linked(`${NOTE}-copy-1`)],
      };
    },
  },
]);

export function buildExample(id) {
  const example = EXAMPLES.find((e) => e.id === id);
  return example ? example.build() : undefined;
}
