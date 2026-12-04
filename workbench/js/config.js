// Fixed facts for this case. Taken from the feature spec, not from the data file,
// so a tampered data file cannot change what the app expects.

// hg19 chr6, zero-based half-open interval of the AluJb repeat: [start, end).
export const INTERVAL = Object.freeze({
  chrom: 'chr6',
  start: 105384699,
  end: 105384994,
  build: 'hg19',
});

export const SAMPLE = Object.freeze({
  series: 'GSE113946',
  sample: 'GSM3124387',
  cellLine: 'H838',
  file: 'GSM3124387_CAGE_CTSS_H838.bedGraph.gz',
});

// Transcript strand for this case.
//
// The published AluJb-to-LIN28B transcript runs on the plus strand. Source:
// Jang et al. 2019, Supplementary Table 5, Sheet1 row 7 (AluJb -> LIN28B exon_2, "+").
// Table 5 is cited for transcript orientation only. Its numeric interval differs
// from the hg19 interval used here and is not the source of that interval.
//
// The repeat element is a separate fact. The hg19 UCSC RepeatMasker annotation of
// the AluJb at chr6 [105384699, 105384994) is on the minus strand. That annotation
// describes the repeat, not the transcript, and does not change the requirement.
//
// Both readings must be assigned to the plus transcript strand. This comes from the
// transcript annotation. It never comes from the sign of a CTSS score or from a
// universal raw read orientation.
export const EXPECTED_TRANSCRIPT_STRAND = '+';
export const REPEAT_ANNOTATION_STRAND = '-';
export const STRAND_SOURCE = Object.freeze({
  transcript: 'Jang et al. 2019, Supplementary Table 5, Sheet1 row 7 (AluJb to LIN28B exon_2, plus strand)',
  repeat: 'hg19 UCSC RepeatMasker, AluJb at chr6 [105384699, 105384994), minus strand',
});

export const LINKS = Object.freeze({
  geoRecord: 'https://www.ncbi.nlm.nih.gov/geo/query/acc.cgi?acc=GSM3124387',
  paper: 'https://pmc.ncbi.nlm.nih.gov/articles/PMC6443099/',
});

// SHA-256 of JSON.stringify(rows), where rows is the ascending array of
// [zero-based start, signed score] pairs with no whitespace.
export const EXPECTED_ROWS_SHA256 =
  '535cb2fbab25c1125f5f18c23c6b7e2fb9dbc0440c608ef40af40d55ebbf3206';

// Provenance, shown for reference only. The app does not recompute these.
export const SOURCE_GZIP_SHA256 =
  '5cbe3ed8b6e340a9a2d02d737cdc4ecf21e49a902877593da49489b1193790cd';
export const AUTOMICS_SEAL_SHA256 =
  'f070bf152a3ac4c51aa324e7578b4fa38c1bc7ae54cee76a4a029b9b90ef85ca';

export const DATA_URL = 'data/gsm3124387_alujb_subset.json';
