// Automics handoff. Shared by two pages:
//   - index.html loads this module on first use of the package controls, never on a view switch.
//   - handoff.html boots the importer below. It reads only files the visitor selects.
//
// Rules this file enforces:
//   - A package belongs to one comparison and one set of Grill Me answers. `handoffKey` names them.
//     Any change of study, gene, probe, groups, kind of comparison, data hash, question or Grill Me
//     answer (the rows or the answers the result ran with) withdraws the package, aborts its requests
//     and discards any reply that arrives later. `handoffIsCurrent` is the one test for "still current".
//   - Every string from a service reply or a selected file is drawn with textContent. Links go through
//     safeHref. SVG and reports are never inserted as markup. The package is a record of one
//     comparison and adds no finding.
//   - The importer reads only the File objects the visitor selected. It makes no request.

import { ApiError, safeHref } from './api.js';
import { GRILL_VALUES, compareIsCurrent } from './controller.js';

export const HANDOFF_SCHEMA = 'workbench-handoff/1';
export const MAX_IMPORT_BYTES = 5 * 1024 * 1024;

const MAX_REPLY_CHARS = 8 * 1024 * 1024;
const MAX_ZIP_BYTES = 8 * 1024 * 1024;
const MAX_SCRIPT_CHARS = 1024 * 1024;
const MAX_ROWS = 200;
const REQUEST_TIMEOUT_MS = 90000;
const DEFAULT_ZIP_NAME = 'automics-handoff.zip';
const ZIP_NAME_RE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}\.zip$/;
const SHA_RE = /^[0-9a-f]{64}$/;
const SCRIPT_PATH_RE = /^01_scripts\/[A-Za-z0-9][A-Za-z0-9._-]{0,80}$/;
const GRILL_FIELDS = Object.keys(GRILL_VALUES);
const PROJECT_DIRS = ['00_inputs', '01_scripts', '02_tables', '03_figures', '04_reports'];
const SCRIPT_NAME_RE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,80}\.(py|r|sh)$/i;
const MANIFEST_PATH = '04_reports/handoff.json';
const CONTEXT_PATH = '00_inputs/context.json';

const isObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const str = (v, max = 2000) => (typeof v === 'string' ? v.slice(0, max) : '');
const strList = (v, max = 50) => (Array.isArray(v) ? v.filter((x) => typeof x === 'string' && x).slice(0, max).map((x) => x.slice(0, 300)) : []);
const nonNeg = (v) => (Number.isInteger(v) && v >= 0 ? v : null);
const plural = (n, one, many = `${one}s`) => (n === 1 ? one : many);
const bad = (what) => new ApiError('invalid', `The service sent ${what} this page could not read, so no package is shown.`);
const badFile = (message) => new ApiError('invalid', message);

// ---------- small DOM helpers (text only) ----------

function el(tag, options = {}, children = []) {
  const node = document.createElement(tag);
  if (options.class) node.className = options.class;
  if (options.text !== undefined) node.textContent = options.text;
  for (const [k, v] of Object.entries(options.attrs || {})) node.setAttribute(k, v);
  for (const child of [].concat(children)) if (child) node.append(child);
  return node;
}

function setText(node, text) {
  if (node && node.textContent !== text) node.textContent = text;
}

let uid = 0;
const nextId = (prefix) => `${prefix}-${++uid}`;

function externalLink(href, label) {
  const safe = safeHref(href);
  if (!safe) return null;
  const a = el('a', { text: label, attrs: { href: safe, target: '_blank', rel: 'noopener noreferrer' } });
  a.append(el('span', { class: 'visually-hidden', text: ' (opens in a new tab)' }));
  return a;
}

// ---------- which comparison a package belongs to ----------

export function sameGrill(a, b) {
  return GRILL_FIELDS.every((field) => a?.[field] === b?.[field]);
}

// The flat request body for /api/automics/handoff and /api/automics/export. It is built only from
// the request that produced the comparison on screen (`compare.request`), the data hash of that
// reply, and the Grill Me answers that comparison ran with (`grillAtRun`). It is null whenever
// the comparison on screen is not current, has no data hash, or the Grill Me rows no longer match
// the answers the result ran with.
export function handoffRequest(state) {
  if (!compareIsCurrent(state)) return null;
  const { request, data } = state.compare;
  const sha256 = typeof data?.sha256 === 'string' ? data.sha256 : '';
  if (!SHA_RE.test(sha256)) return null;
  if (!sameGrill(state.grill, state.grillAtRun)) return null;
  const grill = {};
  for (const field of GRILL_FIELDS) {
    const value = state.grillAtRun?.[field];
    if (!GRILL_VALUES[field].includes(value)) return null;
    grill[field] = value;
  }
  const question = String(state.asked || state.question || '').replace(/[\u0000-\u001f\u007f-\u009f]/g, ' ').split(/\s+/).filter(Boolean).join(' ').slice(0, 500);
  return {
    accession: String(request.accession),
    gene: String(request.gene),
    probe: String(request.probe),
    a: String(request.a),
    b: String(request.b),
    design: request.design === 'paired' ? 'paired' : 'unpaired',
    sha256,
    question,
    grill,
  };
}

// Names the comparison and the Grill Me answers a package describes. Null when no package may be
// offered. It includes the rows on screen as well as the answers the result ran with, so changing
// a row and changing it back still withdraws what was shown in between.
export function handoffKey(state) {
  const request = handoffRequest(state);
  return request ? JSON.stringify([request, state.grill, state.grillAtRun]) : null;
}

// `handoff` is a session snapshot: { key, status }.
export function handoffIsCurrent(state, handoff) {
  if (!handoff || handoff.status !== 'done' || !handoff.key) return false;
  return handoff.key === handoffKey(state);
}

// ---------- transport ----------

function transportError(timedOut, signal) {
  if (timedOut) return new ApiError('timeout', 'The service took too long to answer.');
  if (signal?.aborted) return new ApiError('aborted', 'Replaced by a newer request.');
  return new ApiError('offline', 'The page could not reach its local service.');
}

async function postRequest(fetchFn, path, body, { signal, binary = false } = {}) {
  if (signal?.aborted) throw new ApiError('aborted', 'Replaced by a newer request.');
  const controller = new AbortController();
  let timedOut = false;
  const onAbort = () => controller.abort();
  signal?.addEventListener('abort', onAbort, { once: true });
  const timer = setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, REQUEST_TIMEOUT_MS);
  try {
    let response;
    let payload;
    let json = null;
    try {
      // The browser sets Origin and Sec-Fetch-Site. The page sets only these two headers.
      response = await fetchFn(path, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Workbench-Request': '1', Accept: binary ? 'application/zip, application/json' : 'application/json' },
        body: JSON.stringify(body),
        signal: controller.signal,
        credentials: 'same-origin',
        cache: 'no-store',
      });
      const type = (response.headers.get('Content-Type') || '').split(';')[0].trim().toLowerCase();
      if (binary && response.ok) payload = { type, blob: await response.blob() };
      else payload = { type, text: await response.text() };
    } catch {
      throw transportError(timedOut, signal);
    }
    if (payload.text !== undefined) {
      try {
        json = JSON.parse(payload.text);
      } catch {
        json = null;
      }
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
    if (binary) {
      if (payload.type !== 'application/zip' || payload.blob.size === 0 || payload.blob.size > MAX_ZIP_BYTES) {
        throw new ApiError('invalid', 'The service sent a file that is not a package ZIP, so nothing was downloaded.');
      }
      return payload.blob;
    }
    if (!isObject(json) || payload.text.length > MAX_REPLY_CHARS) throw new ApiError('invalid', 'The service sent a reply this page could not read.');
    if (typeof json.error === 'string') throw new ApiError('server', json.error, { code: typeof json.code === 'string' ? json.code : '', status: response.status });
    return json;
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener('abort', onAbort);
  }
}

const NO_RETRY_CODES = ['stale_comparison', 'automics_unavailable', 'package_too_large'];

export function describeFailure(error) {
  if (!(error instanceof ApiError)) return { message: 'Something unexpected went wrong.', retry: true };
  switch (error.kind) {
    case 'no-service':
      return { message: 'This page is not connected to the live service, so it cannot build a package.', retry: false };
    case 'offline':
      return { message: 'The page could not reach its local service. Start it with python3 workbench/server.py --port 8767.', retry: true };
    case 'timeout':
      return { message: 'The service took too long to answer.', retry: true };
    case 'server':
      return { message: error.message, retry: !NO_RETRY_CODES.includes(error.code) };
    default:
      return { message: error.message, retry: true };
  }
}

// ---------- reading a handoff (service reply, saved reply or engine manifest) ----------

async function sha256Hex(bytes) {
  const subtle = globalThis.crypto?.subtle;
  if (!subtle) return '';
  const digest = await subtle.digest('SHA-256', bytes);
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

function parseCheck(raw) {
  if (!isObject(raw)) return null;
  const errors = nonNeg(raw.errors);
  const warnings = nonNeg(raw.warnings);
  if (errors === null || warnings === null) return null;
  return { ok: raw.ok === true, errors, warnings, output: str(raw.output, 8000) };
}

function gapRow(entry) {
  if (typeof entry === 'string') return { source: '', what: str(entry, 300), reason: '', url: null };
  if (!isObject(entry)) return null;
  return {
    source: str(entry.source, 200),
    what: str(entry.what ?? entry.item ?? entry.name, 300),
    reason: str(entry.reason ?? entry.note, 600),
    url: safeHref(entry.url),
  };
}

function gapList(list) {
  return (Array.isArray(list) ? list : []).slice(0, MAX_ROWS).map(gapRow).filter(Boolean);
}

// sources.access_log.gaps of the engine manifest. A manifest that has no such list says nothing,
// and "none listed" is never read as "none".
function manifestGaps(manifest) {
  const log = isObject(manifest?.sources) ? manifest.sources.access_log : undefined;
  if (Array.isArray(log)) return { known: true, gaps: gapList(log.filter((e) => isObject(e) && e.status === 'gap')) };
  if (isObject(log) && Array.isArray(log.gaps)) return { known: true, gaps: gapList(log.gaps) };
  return { known: false, gaps: [] };
}

function parseOutputMap(raw) {
  if (!Array.isArray(raw)) throw bad('an output map');
  const rows = [];
  for (const row of raw.slice(0, MAX_ROWS)) {
    if (!isObject(row) || typeof row.output !== 'string' || typeof row.script !== 'string' || !row.output || !row.script) throw bad('an output map entry');
    rows.push({ output: row.output.slice(0, 200), script: row.script.slice(0, 200), inputs: strList(row.inputs) });
  }
  return rows;
}

function parseScripts(raw) {
  if (!Array.isArray(raw) || raw.length === 0 || raw.length > 20) throw bad('the script list');
  const seen = new Set();
  return raw.map((s) => {
    if (!isObject(s) || typeof s.path !== 'string' || !SCRIPT_PATH_RE.test(s.path) || seen.has(s.path)) throw bad('a script entry');
    seen.add(s.path);
    if (typeof s.text !== 'string' || s.text.length > MAX_SCRIPT_CHARS || typeof s.sha256 !== 'string' || !SHA_RE.test(s.sha256)) throw bad(`the script ${s.path}`);
    return { path: s.path, purpose: str(s.purpose, 300), inputs: strList(s.inputs), outputs: strList(s.outputs), sha256: s.sha256, text: s.text };
  });
}

// The service names exactly what was asked for, or the reply is refused. The question text is a
// note, not a selector, and is not compared.
function checkSelection(json, request) {
  const sel = json.selection;
  if (!isObject(sel)) throw bad('a selection');
  for (const key of ['accession', 'gene', 'probe', 'a', 'b', 'design', 'sha256']) {
    if (sel[key] !== request[key]) throw new ApiError('invalid', 'The service described a different comparison than the one asked for, so no package is shown.');
  }
  if (!isObject(sel.grill) || GRILL_FIELDS.some((f) => sel.grill[f] !== request.grill[f])) {
    throw new ApiError('invalid', 'The service recorded different Grill Me answers than the ones sent, so no package is shown.');
  }
  if (isObject(json.resolved) && json.resolved.sha256 !== request.sha256) {
    throw new ApiError('invalid', 'The service used a different data file than the one shown, so no package is shown.');
  }
}

// Recompute each script hash from the text that will be shown. Where the browser cannot hash,
// the page says the hashes were not rechecked.
async function verifyScripts(scripts) {
  if (!globalThis.crypto?.subtle) return 'The browser could not recompute the script hashes, so they are shown as recorded.';
  const encoder = new TextEncoder();
  for (const script of scripts) {
    if (script.text === null) continue;
    if ((await sha256Hex(encoder.encode(script.text))) !== script.sha256) {
      throw new ApiError('invalid', `The text of ${script.path} does not match its recorded SHA-256, so nothing is shown.`);
    }
  }
  return 'Each script hash was recomputed here from the text shown.';
}

function requestFacts(request) {
  return [
    ['Study', request.accession],
    ['Gene', request.gene],
    ['Probe', request.probe],
    ['First group (a)', request.a],
    ['Second group (b)', request.b],
    ['Kind of comparison', request.design === 'paired' ? 'Matched pairs' : 'Group averages (a minus b)'],
    ['Data SHA-256', request.sha256],
    ['Grill Me answers', GRILL_FIELDS.map((f) => `${f}: ${request.grill[f]}`).join(', ')],
    ['Question', request.question || 'Not given'],
  ];
}

// The service reply (`workbench-handoff/1`). `request` is what was sent, or null for a saved copy.
export async function parseHandoffReply(json, request = null) {
  if (!isObject(json) || json.schema !== HANDOFF_SCHEMA) throw bad('a package in an unknown format');
  if (request) checkSelection(json, request);
  const engine = isObject(json.engine) ? json.engine : {};
  const check = parseCheck(engine.check);
  if (!check) throw bad('a package check result');
  if (!isObject(json.handoff) || !['1.0', '1'].includes(String(json.handoff.schema_version ?? json.handoff.schema))) throw bad('a manifest with an unexpected schema version');
  const scripts = parseScripts(json.scripts);
  const outputMap = parseOutputMap(json.outputMap);
  const hashNote = await verifyScripts(scripts);
  let gaps = gapList(json.accessGaps);
  let gapsKnown = Array.isArray(json.accessGaps);
  if (!gaps.length) {
    const fromManifest = manifestGaps(json.handoff);
    if (fromManifest.known) ({ gaps, known: gapsKnown } = { gaps: fromManifest.gaps, known: true });
  }
  const filename = isObject(json.export) && ZIP_NAME_RE.test(str(json.export.filename, 80)) ? json.export.filename : DEFAULT_ZIP_NAME;
  const sel = isObject(json.selection) ? json.selection : {};
  const facts = request ? requestFacts(request) : [
    ['Study', str(sel.accession, 64)], ['Gene', str(sel.gene, 64)], ['Probe', str(sel.probe, 64)],
    ['First group (a)', str(sel.a, 64)], ['Second group (b)', str(sel.b, 64)], ['Data SHA-256', str(sel.sha256, 64)],
  ];
  return {
    source: request ? 'service' : 'saved',
    heading: request ? 'The Automics package for this comparison' : 'The package in the file you chose',
    check,
    facts,
    schemaVersion: String(json.handoff.schema_version ?? json.handoff.schema),
    engineLine: `Built with ${str(engine.name, 40) || 'automics'} ${str(engine.version, 20)}${engine.ranModel === false ? '. No model was run.' : '.'}`,
    outputMap,
    mapNote: '',
    scripts,
    gaps,
    gapsKnown,
    exportInfo: request ? { filename, zipBytes: nonNeg(json.export?.zipBytes) } : null,
    notes: [hashNote],
  };
}

function firstString(row, keys) {
  for (const key of keys) {
    const v = row[key];
    if (typeof v === 'string' && v) return v.slice(0, 200);
    if (isObject(v)) {
      const inner = firstString(v, ['path', 'name', 'file']);
      if (inner) return inner;
    }
  }
  return '';
}

// The engine writes the output list in its own shape. Rows are read only where an output and the
// script that made it can both be named. Anything else is counted, never guessed.
function manifestMap(manifest) {
  const raw = manifest.outputs;
  let rows = [];
  if (Array.isArray(raw)) rows = raw;
  else if (isObject(raw)) rows = Object.entries(raw).map(([k, v]) => (isObject(v) ? { path: k, ...v } : { path: k, script: typeof v === 'string' ? v : '' }));
  const map = [];
  let unmapped = 0;
  for (const row of rows.slice(0, MAX_ROWS)) {
    if (!isObject(row)) {
      unmapped += 1;
      continue;
    }
    const output = firstString(row, ['output', 'path', 'file', 'name', 'id']);
    const script = firstString(row, ['script', 'script_path', 'produced_by', 'generated_by', 'created_by', 'step', 'source']);
    let inputs = [];
    for (const key of ['inputs', 'depends_on', 'reads']) if (Array.isArray(row[key])) { inputs = strList(row[key]); break; }
    if (output && script && SCRIPT_PATH_RE.test(script)) map.push({ output, script, inputs });
    else unmapped += 1;
  }
  return { map, unmapped, listed: rows.length };
}

function manifestCheck(manifest) {
  const count = (v) => (nonNeg(v) ?? (Array.isArray(v) ? v.length : null));
  for (const holder of [manifest.checks, manifest.check, manifest.summary]) {
    if (!isObject(holder)) continue;
    const errors = count(holder.errors);
    const warnings = count(holder.warnings);
    if (errors !== null && warnings !== null) return { ok: errors === 0 && warnings === 0, errors, warnings, output: '' };
  }
  return null;
}

function headerFields(text) {
  const out = { purpose: '', inputs: [], outputs: [] };
  for (const line of text.split('\n').slice(0, 3)) {
    const m = /^# (Purpose|Inputs|Outputs): ?(.*)$/.exec(line.trim());
    if (!m) continue;
    if (m[1] === 'Purpose') out.purpose = m[2].slice(0, 300);
    else out[m[1].toLowerCase()] = m[2].split(',').map((p) => p.trim()).filter(Boolean).slice(0, 50);
  }
  return out;
}

function contextFacts(ctx) {
  if (!isObject(ctx)) return [];
  const get = (...path) => path.reduce((o, k) => (isObject(o) ? o[k] : undefined), ctx);
  const grill = isObject(ctx.grill) ? GRILL_FIELDS.map((f) => `${f}: ${str(ctx.grill[f], 30)}`).join(', ') : '';
  return [
    ['Study', str(get('study', 'accession'), 64)],
    ['Gene', str(get('comparison', 'gene'), 64)],
    ['Probe', str(get('comparison', 'probe'), 64)],
    ['First group (a)', str(get('groups', 'a', 'label'), 200)],
    ['Second group (b)', str(get('groups', 'b', 'label'), 200)],
    ['Kind of comparison', str(get('comparison', 'design'), 30)],
    ['Data SHA-256', str(get('study', 'sha256'), 64)],
    ['Grill Me answers', grill],
    ['Question', str(ctx.question, 500)],
  ].filter(([, v]) => v);
}

// An engine manifest (schema_version 1.0), with scripts and context when a folder was chosen.
export function parseManifest(manifest, { scripts = null, context = null } = {}) {
  if (!isObject(manifest) || !['1.0', '1'].includes(String(manifest.schema_version ?? manifest.schema))) {
    throw badFile('This file is not an Automics handoff manifest. It must name schema_version 1.0.');
  }
  const check = manifestCheck(manifest);
  const read = manifestMap(manifest);
  let outputMap = read.map;
  let mapNote = '';
  if (outputMap.length) {
    if (read.unmapped) mapNote = `${read.unmapped} of ${read.listed} listed outputs name no script this page can read, so they are not in the map.`;
  } else if (scripts && scripts.length) {
    outputMap = scripts.flatMap((s) => s.outputs.map((output) => ({ output, script: s.path, inputs: s.inputs })));
    mapNote = 'The manifest does not name the script for each output in a form this page can read. This map comes from the Purpose, Inputs and Outputs header lines of the scripts you chose.';
  } else {
    mapNote = 'The manifest does not name the script for each output in a form this page can read, so no map is shown.';
  }
  let scriptRows = scripts;
  const notes = [];
  if (!scriptRows) {
    const paths = [...new Set(outputMap.map((r) => r.script))];
    scriptRows = paths.map((path) => ({ path, purpose: '', inputs: [], outputs: outputMap.filter((r) => r.script === path).map((r) => r.output), sha256: '', text: null }));
    notes.push('This file lists outputs but holds no script text. To read the scripts, choose the extracted project folder with "Choose the project folder".');
  }
  let { known, gaps } = manifestGaps(manifest);
  let gapNote = '';
  if (!known && isObject(context) && isObject(context.sources) && Array.isArray(context.sources.access_log)) {
    gaps = gapList(context.sources.access_log.filter((e) => isObject(e) && e.status === 'gap'));
    known = true;
    gapNote = 'The manifest has no sources.access_log.gaps list, so these gaps come from 00_inputs/context.json.';
  }
  return {
    source: scripts ? 'folder' : 'manifest',
    heading: scripts ? 'The project folder you chose' : 'The manifest you chose',
    check,
    facts: contextFacts(context),
    schemaVersion: String(manifest.schema_version ?? manifest.schema),
    engineLine: 'Recorded in the file you chose. This page did not run the Automics check again.',
    outputMap,
    mapNote,
    scripts: scriptRows,
    gaps,
    gapsKnown: known,
    gapNote,
    exportInfo: null,
    notes,
  };
}

// ---------- the package view (text only) ----------

function facts(pairs) {
  const dl = el('dl', { class: 'facts tech-facts' });
  for (const [term, value] of pairs) {
    if (value === null || value === undefined || value === '') continue;
    dl.append(el('dt', { text: term }), el('dd', { text: String(value) }));
  }
  return dl;
}

function region(label, children, cls = 'table-scroll') {
  return el('div', { class: cls, attrs: { role: 'region', tabindex: '0', 'aria-label': label } }, children);
}

function checkBadge(model) {
  const c = model.check;
  if (!c) return el('p', { class: 'badge badge-unknown', text: 'Automics package check: no result this page can read in this file.' });
  const clean = c.ok && c.errors === 0 && c.warnings === 0;
  return el('p', {
    class: `badge ${clean ? 'badge-ok' : 'badge-warn'}`,
    text: `Automics package check: ${c.errors} ${plural(c.errors, 'error')}, ${c.warnings} ${plural(c.warnings, 'warning')}${clean ? '' : '. Not clean.'}`,
  });
}

// Returns { node, exportButton }. `onExport` adds the ZIP button. `level` is the heading level.
export function renderPackage(model, { onExport = null, level = 3 } = {}) {
  const sub = (text) => el(`h${Math.min(level + 1, 6)}`, { text });
  const root = el('div', { class: 'pkg' });
  const titleId = nextId('pkg-title');
  root.setAttribute('role', 'group');
  root.setAttribute('aria-labelledby', titleId);
  root.append(el(`h${level}`, { text: model.heading, attrs: { id: titleId, tabindex: '-1' } }));

  root.append(checkBadge(model));
  // One scope line right beside the check. The standalone viewer did not run the check, so it says so.
  root.append(el('p', { class: model.source === 'service' ? 'handoff-scope' : 'muted', text: model.source === 'service'
    ? `${model.engineLine} The check covers the package structure, not the biology.`
    : `${model.engineLine} The check covers the package structure. It does not judge the biology. Manifest schema ${model.schemaVersion}.` }));
  for (const note of model.notes || []) root.append(el('p', { class: 'muted', text: note }));
  if (model.check?.output) {
    root.append(el('details', { class: 'pkg-details' }, [
      el('summary', { text: 'Output of the check' }),
      region('Output of the Automics check', el('pre', {}, el('code', { text: model.check.output })), 'pkg-pre'),
    ]));
  }
  const described = model.source === 'service' ? [...(model.facts || []), ['Manifest schema', model.schemaVersion]] : model.facts;
  if (described?.length) root.append(sub('What this package describes'), facts(described));

  // Output to script map.
  const mapId = nextId('pkg-map');
  root.append(sub('Which script makes which output'));
  if (model.outputMap.length) {
    const rows = model.outputMap.map((r) => el('tr', {}, [
      el('td', {}, el('code', { text: r.output })),
      el('td', {}, el('code', { text: r.script })),
      el('td', { text: r.inputs.length ? r.inputs.join(', ') : 'Not listed' }),
    ]));
    root.append(el('div', { class: 'table-scroll', attrs: { role: 'region', tabindex: '0', 'aria-labelledby': mapId } }, el('table', {}, [
      el('caption', { text: 'Each output file, the script that writes it, and what that script reads', attrs: { id: mapId } }),
      el('thead', {}, el('tr', {}, ['Output', 'Written by script', 'Script reads'].map((h) => el('th', { text: h, attrs: { scope: 'col' } })))),
      el('tbody', {}, rows),
    ])));
  }
  if (model.mapNote) root.append(el('p', { class: 'muted', text: model.mapNote }));

  // Scripts, read as static text.
  root.append(sub('Scripts'));
  root.append(el('p', { class: 'muted', text: model.source === 'service'
    ? 'The scripts are fixed text. They read the data files in 00_inputs and contain no study, gene or group name. Reading them runs nothing.'
    : 'This is the script text recorded in the file you chose. This page shows it as text and runs nothing. It did not check what the scripts contain.' }));
  if (!model.scripts.length) root.append(el('p', { class: 'muted', text: 'No scripts are listed.' }));
  for (const s of model.scripts) {
    const body = [facts([
      ['Purpose', s.purpose], ['Reads', s.inputs.join(', ')], ['Writes', s.outputs.join(', ')], ['SHA-256', s.sha256],
    ])];
    if (s.text !== null) {
      body.push(el('div', { class: 'pkg-pre', attrs: { role: 'region', tabindex: '0', 'aria-label': `Text of ${s.path}` } }, el('pre', {}, el('code', { text: s.text }))));
    } else {
      body.push(el('p', { class: 'muted', text: 'The text of this script is not in the file you chose.' }));
    }
    root.append(el('details', { class: 'pkg-details' }, [el('summary', { text: s.path }), ...body]));
  }

  // Gaps.
  root.append(sub('Not accessed: source gaps'));
  if (model.gaps.length) {
    root.append(el('p', { class: 'muted', text: 'Each item is something this package did not look at. A gap is never a biological negative.' }));
    const ul = el('ul', { class: 'pkg-gaps' });
    for (const g of model.gaps) {
      const li = el('li', {}, [
        g.source ? el('strong', { text: `${g.source}: ` }) : null,
        document.createTextNode(g.what || 'Not described'),
        g.reason ? el('span', { class: 'muted', text: ` ${g.reason}` }) : null,
      ]);
      const link = g.url ? externalLink(g.url, ' Source') : null;
      if (link) li.append(document.createTextNode(' '), link);
      ul.append(li);
    }
    root.append(ul);
  } else if (model.gapsKnown) {
    root.append(el('p', { class: 'muted', text: 'The file lists no gaps. That is what the file says. It does not show that nothing was missed.' }));
  } else {
    root.append(el('p', { class: 'muted', text: 'This file has no readable list of source gaps, so none are shown. That does not mean there are none.' }));
  }
  if (model.gapNote) root.append(el('p', { class: 'muted', text: model.gapNote }));

  let exportButton = null;
  if (onExport && model.exportInfo) {
    exportButton = el('button', { class: 'button button-primary', text: 'Download the package as a ZIP', attrs: { type: 'button' } });
    exportButton.addEventListener('click', onExport);
    const size = model.exportInfo.zipBytes ? ` (${Math.max(1, Math.round(model.exportInfo.zipBytes / 1024))} KiB)` : '';
    root.append(sub('Take it with you'));
    root.append(el('div', { class: 'button-row' }, exportButton));
    root.append(el('p', { class: 'hint', text: `The ZIP is named ${model.exportInfo.filename}${size}. It holds the same files, unzipped into a folder called automics-handoff.` }));
  }
  return { node: root, exportButton };
}

// ---------- the package session (index.html) ----------

function blankSession() {
  return { key: '', request: null, status: 'idle', model: null, error: null, withdrawn: false, exportStatus: 'idle', exportError: null, exported: '' };
}

export function createPackageSession({ fetchFn = (...args) => globalThis.fetch(...args), getState, onChange = () => {} }) {
  let s = blankSession();
  let seq = 0;
  let buildCtl = null;
  let exportCtl = null;
  const emit = () => onChange(s);
  const set = (patch) => {
    s = { ...s, ...patch };
    emit();
  };
  const abortAll = () => {
    buildCtl?.abort();
    exportCtl?.abort();
    buildCtl = null;
    exportCtl = null;
  };

  // Call after every page state change. A package that no longer describes the page is withdrawn
  // here: its requests are aborted, its sequence number is retired so a late reply is dropped,
  // and nothing is restored if the inputs change back.
  function sync(state) {
    const key = handoffKey(state) || '';
    if (key === s.key) return;
    const had = s.status !== 'idle' || s.exportStatus === 'loading';
    abortAll();
    seq += 1;
    s = { ...blankSession(), key, withdrawn: s.withdrawn || had };
    emit();
  }

  async function build(state = getState()) {
    sync(state);
    const request = handoffRequest(state);
    if (!request) {
      set({ status: 'error', error: new ApiError('invalid', 'There is no finished comparison for the current choices, so there is nothing to package.') });
      return;
    }
    if (s.status === 'loading' || s.status === 'done') return;
    abortAll();
    seq += 1;
    const id = seq;
    const ctl = new AbortController();
    buildCtl = ctl;
    set({ status: 'loading', request, model: null, error: null, withdrawn: false, exportStatus: 'idle', exportError: null, exported: '' });
    try {
      const json = await postRequest(fetchFn, '/api/automics/handoff', request, { signal: ctl.signal });
      if (id !== seq) return;
      const model = await parseHandoffReply(json, request);
      if (id !== seq) return;
      if (handoffKey(getState()) !== s.key) {
        sync(getState());
        return;
      }
      set({ status: 'done', model });
    } catch (error) {
      if (id !== seq || (error instanceof ApiError && error.kind === 'aborted')) return;
      set({ status: 'error', error });
    }
  }

  // Returns { blob, filename } for a download, or null. Nothing is returned for a package that
  // went out of date while the ZIP was being made.
  async function exportZip() {
    if (s.exportStatus === 'loading' || !handoffIsCurrent(getState(), s)) return null;
    const id = seq;
    const ctl = new AbortController();
    exportCtl = ctl;
    set({ exportStatus: 'loading', exportError: null, exported: '' });
    try {
      const blob = await postRequest(fetchFn, '/api/automics/export', s.request, { signal: ctl.signal, binary: true });
      if (id !== seq) return null;
      if (!handoffIsCurrent(getState(), s)) {
        sync(getState());
        return null;
      }
      const filename = s.model?.exportInfo?.filename || DEFAULT_ZIP_NAME;
      set({ exportStatus: 'done', exported: filename });
      return { blob, filename };
    } catch (error) {
      if (id !== seq || (error instanceof ApiError && error.kind === 'aborted')) return null;
      set({ exportStatus: 'error', exportError: error });
      return null;
    }
  }

  return { sync, build, exportZip, snapshot: () => s };
}

function statusWords(s) {
  if (s.exportStatus === 'loading') return 'Preparing the ZIP of this package. This is not a result.';
  if (s.exportStatus === 'done') return `ZIP downloaded as ${s.exported}.`;
  if (s.exportStatus === 'error') return `The ZIP could not be prepared. ${describeFailure(s.exportError).message} The package on screen is unchanged.`;
  if (s.status === 'loading') return 'Building the Automics package for this comparison. This is not a result yet.';
  if (s.status === 'error') return `The package could not be built. ${describeFailure(s.error).message} This is not a result.`;
  if (s.status === 'done') {
    const c = s.model.check;
    return c.ok && c.errors === 0 && c.warnings === 0
      ? 'Package ready. The Automics check reported 0 errors and 0 warnings.'
      : `Package ready, but the Automics check reported ${c.errors} ${plural(c.errors, 'error')} and ${c.warnings} ${plural(c.warnings, 'warning')}.`;
  }
  if (s.withdrawn) return 'The package shown earlier is out of date, because the comparison or your Grill Me answers changed. It was withdrawn. It is not a result.';
  return '';
}

function triggerDownload({ blob, filename }) {
  const url = URL.createObjectURL(blob);
  const a = el('a', { attrs: { href: url, download: filename } });
  a.style.display = 'none';
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10000);
}

// Draws the session into two elements: a live status line of its own, and the package view.
// `onChange` lets the page refresh its build button.
export function mountPackagePanel({ getState, status, view, onChange = () => {}, fetchFn }) {
  let shown = { status: 'idle', model: null, error: null };
  let exportButton = null;
  let session = null;

  function paintView(s) {
    if (s.status === shown.status && s.model === shown.model && s.error === shown.error) return;
    shown = { status: s.status, model: s.model, error: s.error };
    exportButton = null;
    if (s.status === 'done') {
      const out = renderPackage(s.model, { onExport: onExport });
      exportButton = out.exportButton;
      view.replaceChildren(out.node);
    } else if (s.status === 'error') {
      const info = describeFailure(s.error);
      const box = el('div', { class: 'problem', attrs: { role: 'group', 'aria-label': 'The package could not be built' } }, [
        el('p', { class: 'problem-title', text: 'The package could not be built.' }),
        el('p', { text: info.message }),
        el('p', { class: 'problem-note', text: 'This is not a result, and it says nothing about the biology.' }),
      ]);
      if (info.retry) {
        const retry = el('button', { class: 'button', text: 'Try again', attrs: { type: 'button' } });
        retry.addEventListener('click', () => {
          view.focus({ preventScroll: true });
          session.build(getState());
        });
        box.append(retry);
      }
      view.replaceChildren(box);
    } else {
      view.replaceChildren();
    }
  }

  function paint(s) {
    setText(status, statusWords(s));
    paintView(s);
    if (exportButton) {
      exportButton.disabled = s.exportStatus === 'loading';
      setText(exportButton, s.exportStatus === 'loading' ? 'Preparing the ZIP\u2026' : 'Download the package as a ZIP');
    }
    onChange(s);
  }

  async function onExport() {
    const result = await session.exportZip();
    if (result) triggerDownload(result);
  }

  session = createPackageSession({ fetchFn, getState, onChange: paint });
  return {
    sync: (state) => session.sync(state),
    build: (state) => session.build(state),
    snapshot: () => session.snapshot(),
  };
}

// ---------- copyable commands ----------

export function selectNode(node) {
  const range = document.createRange();
  range.selectNodeContents(node);
  const selection = window.getSelection();
  selection.removeAllRanges();
  selection.addRange(range);
}

function announce(node, text) {
  // Clear first so the same message is announced again.
  node.textContent = '';
  setTimeout(() => {
    node.textContent = text;
  }, 30);
}

export async function copyCommand(codeNode, statusNode) {
  try {
    await navigator.clipboard.writeText(codeNode.textContent);
    announce(statusNode, 'Command copied. Paste it into a terminal in the Automics project folder.');
    return true;
  } catch {
    selectNode(codeNode);
    announce(statusNode, 'Copying was blocked. The command is selected. Press Ctrl+C or Cmd+C to copy it.');
    return false;
  }
}

export function wireCopyButtons(root, statusNode) {
  for (const button of root.querySelectorAll('[data-copy]')) {
    button.addEventListener('click', () => {
      const target = document.getElementById(button.dataset.copy);
      if (target) copyCommand(target, statusNode);
    });
  }
}

// ---------- importing files the visitor selects (handoff.html) ----------

async function readBytes(file, budget) {
  const bytes = await file.arrayBuffer();
  budget.used += bytes.byteLength;
  if (budget.used > MAX_IMPORT_BYTES) throw badFile('The selected files are larger than 5 MiB in total, so nothing was read.');
  return bytes;
}

function decodeUtf8(bytes, name) {
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch {
    throw badFile(`${name} is not UTF-8 text, so it was not read.`);
  }
}

function parseJsonText(text, name) {
  try {
    return JSON.parse(text);
  } catch {
    throw badFile(`${name} is not valid JSON.`);
  }
}

// One file: the engine manifest, or a saved service reply.
export async function importFile(file) {
  if (!file) throw badFile('No file was selected.');
  if (file.size > MAX_IMPORT_BYTES) throw badFile('That file is larger than 5 MiB, so it was not read.');
  const budget = { used: 0 };
  const json = parseJsonText(decodeUtf8(await readBytes(file, budget), 'The file'), 'The file');
  if (isObject(json) && json.schema === HANDOFF_SCHEMA) return parseHandoffReply(json, null);
  // A single engine handoff.json carries its own .context. Use it for facts.
  return parseManifest(json, { context: isObject(json) && isObject(json.context) ? json.context : null });
}

// Maps one selected file to a project path, or null when it is not one of the project files.
// Unsafe or ambiguous names under a project folder are refused, never skipped.
function projectPath(relativePath) {
  const parts = String(relativePath).split('/');
  if (parts.length < 3 || !PROJECT_DIRS.includes(parts[1])) return null;
  if (parts.length > 3) return null;
  const name = parts[2];
  if (!name || name === '.' || name === '..' || /[\\\u0000-\u001f\u007f]/.test(name) || parts.some((p) => p === '..' || p === '.')) {
    throw badFile(`The selected folder holds a file with an unsafe name in ${parts[1]}, so nothing was read.`);
  }
  return `${parts[1]}/${name}`;
}

// A project folder: handoff.json (required), 00_inputs/context.json and the scripts. The size cap
// is checked on the listed sizes before any byte is read.
export async function importFolder(fileList) {
  const files = Array.from(fileList || []);
  if (!files.length) throw badFile('No files were selected.');
  if (files.some((f) => typeof f.webkitRelativePath !== 'string' || !f.webkitRelativePath)) {
    throw badFile('This browser did not give folder paths. Use a browser that can choose a folder, or choose handoff.json instead.');
  }
  const picked = new Map();
  for (const file of files) {
    const path = projectPath(file.webkitRelativePath);
    if (!path) continue;
    const isScript = path.startsWith('01_scripts/') && SCRIPT_NAME_RE.test(path.slice(11));
    if (!isScript && path !== MANIFEST_PATH && path !== CONTEXT_PATH) continue;
    const id = path.toLowerCase();
    if (picked.has(id)) throw badFile(`Two selected files have the path ${path}, so it is unclear which one to read. Nothing was read.`);
    picked.set(id, { path, file });
  }
  if (!picked.has(MANIFEST_PATH.toLowerCase())) {
    throw badFile('This is not the project folder. Choose the extracted automics-handoff folder, the one that holds 00_inputs, 01_scripts and 04_reports/handoff.json.');
  }
  const entries = [...picked.values()];
  if (entries.filter((e) => e.path.startsWith('01_scripts/')).length > 20) throw badFile('The folder holds more than 20 scripts, so nothing was read.');
  if (entries.reduce((sum, e) => sum + e.file.size, 0) > MAX_IMPORT_BYTES) {
    throw badFile('The project files are larger than 5 MiB in total, so nothing was read.');
  }
  const budget = { used: 0 };
  const read = {};
  for (const { path, file } of entries.sort((x, y) => x.path.localeCompare(y.path))) read[path] = decodeUtf8(await readBytes(file, budget), path);
  const manifest = parseJsonText(read[MANIFEST_PATH], MANIFEST_PATH);
  const context = read[CONTEXT_PATH] === undefined ? null : parseJsonText(read[CONTEXT_PATH], CONTEXT_PATH);
  const encoder = new TextEncoder();
  const scripts = [];
  for (const [path, text] of Object.entries(read)) {
    if (!path.startsWith('01_scripts/')) continue;
    scripts.push({ path, ...headerFields(text), sha256: await sha256Hex(encoder.encode(text)), text });
  }
  const model = parseManifest(manifest, { scripts, context });
  if (!scripts.length) model.notes.push('No scripts were found in 01_scripts of this folder.');
  return model;
}

function importProblem(error) {
  const info = describeFailure(error);
  return el('div', { class: 'problem' }, [
    el('p', { class: 'problem-title', text: 'That could not be opened.' }),
    el('p', { text: info.message }),
    el('p', { class: 'problem-note', text: 'Nothing was sent anywhere, and this says nothing about the biology.' }),
  ]);
}

export function mountImporter({ fileInput, folderInput, status, problem, view }) {
  let run = 0;
  async function open(kind, input) {
    const token = ++run;
    const chosen = Array.from(input.files || []);
    input.value = '';
    if (!chosen.length) return;
    problem.replaceChildren();
    view.replaceChildren();
    setText(status, 'Reading the selected files in this page. Nothing is sent to a server.');
    try {
      const model = kind === 'file' ? await importFile(chosen[0]) : await importFolder(chosen);
      if (token !== run) return;
      const out = renderPackage(model, { level: 2 });
      view.replaceChildren(out.node);
      setText(status, `${model.heading} is shown below. Nothing was sent to a server.`);
      out.node.querySelector('[tabindex="-1"]')?.focus();
    } catch (error) {
      if (token !== run) return;
      setText(status, '');
      problem.replaceChildren(importProblem(error));
    }
  }
  fileInput.addEventListener('change', () => open('file', fileInput));
  folderInput.addEventListener('change', () => open('folder', folderInput));
}

function bootStandalone() {
  const $ = (id) => document.getElementById(id);
  mountImporter({ fileInput: $('pick-file'), folderInput: $('pick-folder'), status: $('import-status'), problem: $('import-problem'), view: $('import-view') });
  wireCopyButtons(document, $('copy-status'));
}

// handoff.html marks its body. index.html imports this module lazily and never boots it.
if (typeof document !== 'undefined' && document.body && document.body.dataset.handoffPage === 'import') bootStandalone();
