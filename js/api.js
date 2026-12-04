// Client for the same-origin local service. It validates every payload before the page
// can show it, and turns every failure into an ApiError with a kind the page can explain.
//
// Error kinds:
//   no-service  the page is served by something that has no /api (the static preview)
//   offline     the request never reached a server (service stopped, or opened from disk)
//   timeout     the service did not answer in time
//   server      the service answered with its own error message (upstream failures too)
//   invalid     the service answered with data this page cannot safely read
//   aborted     the request was replaced by a newer one. Never shown.

export class ApiError extends Error {
  constructor(kind, message, { code = '', status = 0 } = {}) {
    super(message);
    this.name = 'ApiError';
    this.kind = kind;
    this.code = code;
    this.status = status;
  }
}

// ---------- public links ----------

const PRIVATE_SUFFIX = /(^|\.)(localhost|local|internal|lan|home|corp|test|invalid|example|intranet)$/;

// Returns a clean https link to a public host, or null. Study metadata is untrusted text.
// FTP and plain http links to NIH hosts are upgraded to https, which those hosts serve.
export function safeHref(value) {
  if (typeof value !== 'string' || value.length === 0 || value.length > 2048) return null;
  let url;
  try {
    url = new URL(value.trim());
  } catch {
    return null;
  }
  const host = url.hostname.toLowerCase();
  if (url.protocol === 'ftp:' || url.protocol === 'http:') {
    if (!host.endsWith('.nih.gov')) return null;
    url.protocol = 'https:';
    url.port = '';
  }
  if (url.protocol !== 'https:') return null;
  if (url.username || url.password) return null;
  if (url.port && url.port !== '443') return null;
  if (!host.includes('.') || !/^[a-z0-9.-]+$/.test(host)) return null;
  if (/^\d+(\.\d+){3}$/.test(host)) return null;
  if (PRIVATE_SUFFIX.test(host)) return null;
  return url.href;
}

// ---------- payload checks ----------

const ID_RE = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,63}$/;
const isObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const text = (v) => (typeof v === 'string' ? v.trim() : '');
const count = (v) => (Number.isInteger(v) && v >= 0 ? v : null);
const finite = (v) => typeof v === 'number' && Number.isFinite(v);
const invalid = (what) => new ApiError('invalid', `The service sent ${what} this page could not read, so nothing is shown.`);

// The service's fixed notes. A sentence that says what the paper's authors did or did not
// report is not something this page can know, so it is never shown.
const AUTHOR_CLAIM = /\bauthors?\b[^.]*\b(did not|didn't|do not|never|not)\b[^.]*\breport|\bnot reported by\b/i;

function notes(json) {
  const out = [];
  for (const key of ['limits', 'limit', 'note', 'notes', 'caveats']) {
    const v = json[key];
    if (typeof v === 'string' && v.trim()) out.push(v.trim());
    else if (Array.isArray(v)) for (const item of v) if (typeof item === 'string' && item.trim()) out.push(item.trim());
  }
  return out.filter((s) => !AUTHOR_CLAIM.test(s));
}

const PMID_RE = /^[1-9][0-9]{0,9}$/;
const textList = (v) => (Array.isArray(v) ? v.filter((x) => typeof x === 'string' && x.trim()).map((x) => x.trim().slice(0, 200)) : []);

// The paper the service retrieved for a study. The canonical field is `citation`; `publication`
// is accepted too. Excerpts are kept only when the service says the text is available. The
// service's fixed explanatory note is not carried over, because this page words that itself.
export function normalisePublication(json) {
  const raw = isObject(json) ? (isObject(json.publication) ? json.publication : json.citation) : null;
  if (!isObject(raw)) return null;
  const known = ['available', 'no_abstract', 'no_short_excerpt', 'unavailable'];
  const title = text(raw.title);
  let status = known.includes(raw.status) ? raw.status : 'unavailable';
  if (!title) status = 'unavailable';
  const pmid = PMID_RE.test(String(raw.pmid ?? '')) ? String(raw.pmid) : '';
  const year = Number.isInteger(raw.year) && raw.year >= 1500 && raw.year <= 2200 ? raw.year : null;
  return {
    status,
    title: title.slice(0, 600),
    year,
    pmid,
    source: text(raw.source ?? raw.journal).slice(0, 200),
    url: safeHref(raw.url),
    excerpt: status === 'available' ? text(raw.excerpt).slice(0, 900) : '',
    excerptSection: text(raw.excerptSection).slice(0, 80),
    message: text(raw.message).slice(0, 400),
  };
}

function normalisePapers(list) {
  const out = [];
  const seen = new Set();
  for (const p of Array.isArray(list) ? list : []) {
    const pmid = isObject(p) ? String(p.pmid ?? '') : '';
    if (!PMID_RE.test(pmid) || seen.has(pmid)) continue;
    seen.add(pmid);
    out.push({ pmid, url: safeHref(p.url), primary: p.primary === true });
  }
  return out;
}

// Paper fields shared by the study and comparison replies.
function paperFields(json) {
  const pubmedIds = textList(json.pubmedIds).filter((p) => PMID_RE.test(p));
  const papers = normalisePapers(json.papers);
  // A PMID listed without a link keeps no link. The page never builds one itself.
  for (const pmid of pubmedIds) if (!papers.some((p) => p.pmid === pmid)) papers.push({ pmid, url: null, primary: false });
  return {
    publication: normalisePublication(json),
    pubmedIds,
    papers,
    unverifiedPapers: normalisePapers(json.unverifiedPapers),
  };
}

function studyBase(raw) {
  if (!isObject(raw)) return null;
  const accession = text(raw.accession);
  if (!ID_RE.test(accession)) return null;
  return {
    accession,
    title: text(raw.title) || accession,
    summary: text(raw.summary),
    organism: text(raw.organism),
    sampleCount: count(raw.sampleCount),
    paperUrl: safeHref(raw.paperUrl),
    studyUrl: safeHref(raw.studyUrl),
    pubmedIds: textList(raw.pubmedIds).filter((p) => PMID_RE.test(p)),
    assay: text(raw.assay),
    platform: text(raw.platform),
    seriesAccession: text(raw.seriesAccession),
    analysisSupported: typeof raw.analysisSupported === 'boolean' ? raw.analysisSupported : null,
    unsupportedReason: text(raw.unsupportedReason),
  };
}

const OMIT_KEYS = ['noPaper', 'notCuratedDataset', 'unreadable'];

// What the service says about the whole search, so the page never presents the first results
// as everything. Missing numbers stay null and are never guessed.
function searchInfo(json) {
  const omitted = {};
  for (const key of OMIT_KEYS) omitted[key] = count(isObject(json.omitted) ? json.omitted[key] : 0) ?? 0;
  return {
    total: count(json.total),
    returned: count(json.returned),
    omitted,
    refine: json.refine === true,
    message: text(json.message),
  };
}

export function normaliseStudies(json) {
  if (!isObject(json) || !Array.isArray(json.studies)) throw invalid('a study list');
  const studies = [];
  let skipped = 0;
  for (const raw of json.studies) {
    const s = studyBase(raw);
    if (s) studies.push(s);
    else skipped += 1;
  }
  return { studies, skipped, notes: notes(json), info: searchInfo(json) };
}

export function normaliseStudy(json, requested) {
  const base = studyBase(json);
  if (!base) throw invalid('a study record');
  if (requested && base.accession.toLowerCase() !== String(requested).toLowerCase()) {
    throw new ApiError('invalid', 'The service answered for a different study than the one asked for, so nothing is shown.');
  }
  const groups = [];
  let skippedGroups = count(json.omittedGroups) ?? count(json.skippedGroups) ?? 0;
  for (const g of Array.isArray(json.groups) ? json.groups : []) {
    const id = isObject(g) && (typeof g.id === 'string' || typeof g.id === 'number') ? String(g.id) : '';
    if (id && text(g.label) && count(g.n) !== null) {
      groups.push({
        id,
        factor: text(g.factor) || 'Group',
        label: text(g.label),
        n: g.n,
        // Groups from one factor that share samples. They are never offered together.
        overlaps: Array.isArray(g.overlaps) ? g.overlaps.filter((o) => typeof o === 'string' || typeof o === 'number').map(String) : [],
      });
    } else {
      skippedGroups += 1;
    }
  }
  const sha = text(json.sha256);
  return {
    ...base,
    ...paperFields(json),
    dataUrl: safeHref(json.dataUrl),
    sha256: /^[0-9a-f]{64}$/i.test(sha) ? sha.toLowerCase() : '',
    valueType: text(json.valueType),
    units: text(json.units),
    groups,
    skippedGroups,
    notes: notes(json),
  };
}

export function normaliseProbes(json) {
  if (!isObject(json) || !Array.isArray(json.probes)) throw invalid('a probe list');
  const probes = [];
  let skipped = 0;
  for (const p of json.probes) {
    const id = isObject(p) && (typeof p.id === 'string' || typeof p.id === 'number') ? String(p.id).trim() : '';
    if (id) probes.push({ id, gene: text(p.gene) });
    else skipped += 1;
  }
  return { probes, skipped, notes: notes(json) };
}

function normaliseGroup(raw, expectedId, which) {
  if (!isObject(raw)) throw invalid(`group ${which}`);
  const id = typeof raw.id === 'string' || typeof raw.id === 'number' ? String(raw.id) : '';
  if (expectedId !== undefined && id !== String(expectedId)) {
    throw new ApiError('invalid', 'The service answered for different groups than the ones chosen, so nothing is shown.');
  }
  if (!Array.isArray(raw.samples) || raw.samples.length === 0 || !finite(raw.mean)) throw invalid(`values for group ${which}`);
  const samples = [];
  for (const s of raw.samples) {
    const sid = isObject(s) && (typeof s.id === 'string' || typeof s.id === 'number') ? String(s.id) : '';
    if (!sid || !finite(s.value)) throw invalid(`a sample value in group ${which}`);
    samples.push({ id: sid, value: s.value });
  }
  const n = count(raw.n);
  if (n === null) throw invalid(`a sample count in group ${which}`);
  return {
    id,
    label: text(raw.label) || id,
    factor: text(raw.factor),
    n,
    available: count(raw.available),
    omitted: count(raw.omitted) ?? 0,
    omittedSampleIds: textList(raw.omittedSampleIds),
    mean: raw.mean,
    samples,
  };
}

// The matched pairs behind a paired result. Every number is checked, so a reply that claims a
// paired result without its pairs is refused instead of shown.
function normalisePaired(raw) {
  if (!isObject(raw) || !Array.isArray(raw.pairs) || raw.pairs.length === 0) throw invalid('the matched pairs');
  const pairs = [];
  for (const p of raw.pairs) {
    const side = (s) => (isObject(s) && (typeof s.id === 'string' || typeof s.id === 'number') && finite(s.value) ? { id: String(s.id), value: s.value } : null);
    const a = isObject(p) ? side(p.a) : null;
    const b = isObject(p) ? side(p.b) : null;
    if (!a || !b || !finite(p.difference)) throw invalid('a matched pair');
    pairs.push({ individual: text(p.individual), subset: text(p.subset), a, b, difference: p.difference });
  }
  const nPairs = count(raw.nPairs);
  if (nPairs !== pairs.length || !finite(raw.meanOfPairedDifferences)) throw invalid('the matched pairs');
  return {
    factor: text(raw.factor),
    nPairs,
    pairs,
    mean: raw.meanOfPairedDifferences,
    unpairedA: textList(raw.unpairedA),
    unpairedB: textList(raw.unpairedB),
    unusable: count(raw.unusableIndividualSubsets) ?? 0,
  };
}

export function normaliseCompare(json, request) {
  if (!isObject(json)) throw invalid('a comparison');
  const accession = text(json.accession);
  if (request && accession.toLowerCase() !== request.accession.toLowerCase()) {
    throw new ApiError('invalid', 'The service answered for a different study than the one asked for, so nothing is shown.');
  }
  const gene = text(json.gene);
  if (request && gene && gene.toLowerCase() !== request.gene.toLowerCase()) {
    throw new ApiError('invalid', 'The service answered for a different gene than the one asked for, so nothing is shown.');
  }
  const probe = json.probe === undefined ? '' : String(json.probe);
  if (request && probe && probe !== String(request.probe)) {
    throw new ApiError('invalid', 'The service answered for a different probe than the one chosen, so nothing is shown.');
  }
  if (!finite(json.difference)) throw invalid('a difference');
  // An ordinary comparison of group averages is never accepted as the answer to a paired
  // request, and a paired result is never accepted for an ordinary one.
  const design = json.design === undefined ? 'unpaired' : json.design;
  if (design !== 'paired' && design !== 'unpaired') throw invalid('a kind of comparison');
  if (request && design !== (request.design === 'paired' ? 'paired' : 'unpaired')) {
    throw new ApiError('invalid', 'The service answered with a different kind of comparison than the one asked for, so nothing is shown.');
  }
  const paired = design === 'paired' ? normalisePaired(json.paired) : null;
  if (paired && Math.abs(paired.mean - json.difference) > 1e-9 * Math.max(1, Math.abs(json.difference))) {
    throw invalid('a paired difference that disagrees with its pairs');
  }
  return {
    accession: accession || request?.accession || '',
    title: text(json.title),
    organism: text(json.organism),
    paperUrl: safeHref(json.paperUrl),
    studyUrl: safeHref(json.studyUrl),
    dataUrl: safeHref(json.dataUrl),
    sha256: /^[0-9a-f]{64}$/i.test(text(json.sha256)) ? text(json.sha256).toLowerCase() : '',
    ...paperFields(json),
    gene: gene || request?.gene || '',
    probe: probe || String(request?.probe ?? ''),
    design,
    paired,
    statistic: text(json.statistic),
    valueType: text(json.valueType),
    units: text(json.units),
    unitsNote: text(json.unitsNote),
    selectedFactor: text(json.selectedFactor),
    otherFactors: textList(json.otherFactors),
    nMeaning: text(json.nMeaning),
    a: normaliseGroup(json.a, request?.a, 'A'),
    b: normaliseGroup(json.b, request?.b, 'B'),
    difference: json.difference,
    notes: notes(json),
  };
}

// ---------- transport ----------

const DEFAULT_TIMEOUT_MS = 45000;

async function getJson(fetchFn, path, params, { signal, timeoutMs = DEFAULT_TIMEOUT_MS } = {}) {
  if (signal?.aborted) throw new ApiError('aborted', 'Replaced by a newer request.');
  const controller = new AbortController();
  let timedOut = false;
  const onAbort = () => controller.abort();
  signal?.addEventListener('abort', onAbort, { once: true });
  const timer = setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, timeoutMs);
  const query = new URLSearchParams(params).toString();
  try {
    let response;
    let body;
    try {
      response = await fetchFn(`${path}?${query}`, { signal: controller.signal, headers: { Accept: 'application/json' } });
      body = await response.text();
    } catch {
      if (timedOut) throw new ApiError('timeout', 'The service took too long to answer.');
      if (signal?.aborted) throw new ApiError('aborted', 'Replaced by a newer request.');
      throw new ApiError('offline', 'The page could not reach its local service.');
    }
    let json = null;
    try {
      json = JSON.parse(body);
    } catch {
      json = null;
    }
    if (!response.ok) {
      if (isObject(json) && typeof json.error === 'string') {
        throw new ApiError('server', json.error, { code: typeof json.code === 'string' ? json.code : '', status: response.status });
      }
      if (response.status === 404 || response.status === 405 || response.status === 501) {
        throw new ApiError('no-service', 'This page is not connected to the live service.', { status: response.status });
      }
      throw new ApiError('server', `The service answered with status ${response.status}.`, { status: response.status });
    }
    if (!isObject(json)) {
      throw new ApiError(body.trim().startsWith('<') ? 'no-service' : 'invalid', body.trim().startsWith('<')
        ? 'This page is not connected to the live service.'
        : 'The service sent a reply this page could not read.');
    }
    if (typeof json.error === 'string') {
      throw new ApiError('server', json.error, { code: typeof json.code === 'string' ? json.code : '', status: response.status });
    }
    return json;
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener('abort', onAbort);
  }
}

export function createApi(fetchFn = (...args) => globalThis.fetch(...args)) {
  return {
    async searchStudies(q, options) {
      // `organism` is optional. Only human or mouse is sent. Absent means no narrowing.
      const params = { q };
      if (options?.organism === 'human' || options?.organism === 'mouse') params.organism = options.organism;
      return normaliseStudies(await getJson(fetchFn, '/api/studies', params, options));
    },
    async getStudy(accession, options) {
      return normaliseStudy(await getJson(fetchFn, '/api/study', { accession }, options), accession);
    },
    async getProbes(accession, gene, options) {
      return normaliseProbes(await getJson(fetchFn, '/api/probes', { accession, gene }, options));
    },
    async compare(request, options) {
      const { accession, gene, probe, a, b } = request;
      const params = { accession, gene, probe, a, b };
      // Sent only for a paired request, so the ordinary request is exactly what it always was.
      if (request.design === 'paired') params.design = 'paired';
      return normaliseCompare(await getJson(fetchFn, '/api/compare', params, options), request);
    },
    // Is the live service there? A JSON reply of any kind, even an error, says yes.
    async checkService(options) {
      try {
        await getJson(fetchFn, '/api/studies', { q: '' }, { timeoutMs: 8000, ...options });
        return 'live';
      } catch (error) {
        if (error instanceof ApiError && (error.kind === 'server' || error.kind === 'invalid')) return 'live';
        return error instanceof ApiError ? error.kind : 'offline';
      }
    },
  };
}
