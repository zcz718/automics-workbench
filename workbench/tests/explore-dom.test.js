// Offline regression for the explorer page itself. It loads the real js/explore.js against a
// tiny in-memory DOM built from index.html and a fake same-origin service, then drives the page
// through its own event listeners: loading, typing, a routed example, mode switches, a paired
// question, a series ID and clearing the question. No packages and no network.
//
// The DOM below implements only what explore.js uses. It is not a browser. It exists to catch
// errors such as reading a study's title before a study is chosen.

import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const html = readFileSync(new URL('../index.html', import.meta.url), 'utf8');

// ---------- a minimal DOM ----------

class Node {
  constructor() {
    this.parent = null;
    this.childNodes = [];
  }

  get textContent() {
    return this.childNodes.map((c) => c.textContent).join('');
  }

  set textContent(value) {
    this.replaceChildren();
    if (value !== '') this.append(new Text(String(value)));
  }

  // As in a browser, a node has one parent. Reading it returns the element that holds it now.
  get parentNode() {
    return this.parent;
  }

  get parentElement() {
    return this.parent;
  }

  // True when the other node is this node or sits anywhere inside it.
  contains(other) {
    for (let n = other || null; n; n = n.parent) if (n === this) return true;
    return false;
  }

  // True when the node hangs from the document's root element, as in a browser.
  get isConnected() {
    let top = this;
    while (top.parent) top = top.parent;
    return top === globalThis.document.documentElement;
  }

  // Appending a node that already sits elsewhere moves it: the old parent lets go of it first.
  detach() {
    if (!this.parent) return;
    this.parent.childNodes = this.parent.childNodes.filter((c) => c !== this);
    this.parent = null;
  }
}

class Text extends Node {
  constructor(text) {
    super();
    this.text = text;
  }

  get textContent() {
    return this.text;
  }

  set textContent(value) {
    this.text = String(value);
  }
}

class Element extends Node {
  constructor(tag) {
    super();
    this.tagName = tag.toUpperCase();
    this.attributes = {};
    this.listeners = {};
    this.dataset = {};
    this.hidden = false;
    this.value = '';
    this.checked = false;
    this.disabled = false;
    this.className = '';
    this.focused = 0;
    const self = this;
    this.classList = {
      add: (c) => { if (!self.className.split(' ').includes(c)) self.className = `${self.className} ${c}`.trim(); },
      remove: (c) => { self.className = self.className.split(' ').filter((x) => x && x !== c).join(' '); },
      contains: (c) => self.className.split(' ').includes(c),
    };
  }

  get id() { return this.attributes.id || ''; }

  get children() { return this.childNodes.filter((c) => c instanceof Element); }

  get childElementCount() { return this.children.length; }

  setAttribute(name, value) { this.attributes[name] = String(value); }

  getAttribute(name) { return name in this.attributes ? this.attributes[name] : null; }

  append(...nodes) {
    for (const n of nodes) {
      const node = typeof n === 'string' ? new Text(n) : n;
      node.detach();
      node.parent = this;
      this.childNodes.push(node);
    }
  }

  replaceChildren(...nodes) {
    for (const c of this.childNodes) c.parent = null;
    this.childNodes = [];
    this.append(...nodes);
  }

  addEventListener(type, fn) { (this.listeners[type] ||= []).push(fn); }

  fire(type) {
    for (const fn of this.listeners[type] || []) fn({ type, target: this, preventDefault() {} });
  }

  closest(selector) {
    assert.equal(selector, '[hidden]', 'the fake DOM supports only [hidden] here');
    for (let n = this; n; n = n.parent) if (n.hidden) return n;
    return null;
  }

  focus() { this.focused += 1; }

  scrollIntoView() {}

  // A compound selector: an optional tag followed by any number of [attr] or [attr="value"] tests,
  // such as `input[name="mode"]`, `input[data-grill]` or `[data-copy]`.
  matches(selector) {
    const m = selector.match(/^(\w+)?((?:\[[\w-]+(?:="[^"]*")?\])*)$/);
    if (!m || (!m[1] && !m[2])) throw new Error(`Unsupported selector ${selector}`);
    if (m[1] && this.tagName !== m[1].toUpperCase()) return false;
    for (const test of m[2].matchAll(/\[([\w-]+)(?:="([^"]*)")?\]/g)) {
      const [, name, value] = test;
      if (!(name in this.attributes)) return false;
      if (value !== undefined && this.attributes[name] !== value) return false;
    }
    return true;
  }

  querySelectorAll(selector) {
    const out = [];
    const walk = (n) => {
      for (const c of n.children) {
        if (c.matches(selector)) out.push(c);
        walk(c);
      }
    };
    walk(this);
    return out;
  }
}

// Builds the static elements the script reads from index.html: every element with an id, the
// View and design radios and the example buttons. Their nesting is kept, so a hidden section
// hides the heading inside it.
function buildDocument() {
  const root = new Element('html');
  const body = new Element('body');
  root.append(body);
  const byId = new Map();
  const stack = [body];
  const voids = new Set(['input', 'br', 'img', 'meta', 'link', 'hr']);
  const bodyHtml = html.slice(html.indexOf('<body'));
  for (const m of bodyHtml.matchAll(/<(\/?)([a-zA-Z][a-zA-Z0-9]*)([^>]*)>/g)) {
    const [, closing, tagRaw, attrs] = m;
    const tag = tagRaw.toLowerCase();
    if (tag === 'body') {
      if (!closing) body.className = (attrs.match(/class="([^"]*)"/) || [])[1] || '';
      continue;
    }
    if (closing) {
      for (let i = stack.length - 1; i > 0; i -= 1) {
        if (stack[i].tagName === tag.toUpperCase()) {
          stack.length = i;
          break;
        }
      }
      continue;
    }
    const e = new Element(tag);
    for (const a of attrs.matchAll(/([\w-]+)(?:="([^"]*)")?/g)) {
      const [, name, value = ''] = a;
      if (name === 'hidden') e.hidden = true;
      else if (name === 'class') e.className = value;
      else if (name === 'checked') e.checked = true;
      else e.setAttribute(name, value);
      if (name.startsWith('data-')) e.dataset[name.slice(5).replace(/-(\w)/g, (_, c) => c.toUpperCase())] = value;
      if (name === 'value') e.value = value;
    }
    stack.at(-1).append(e);
    if (e.id) byId.set(e.id, e);
    if (!voids.has(tag) && !attrs.trim().endsWith('/')) stack.push(e);
  }
  return {
    body,
    documentElement: root,
    activeElement: null,
    getElementById: (id) => byId.get(id) || body.querySelectorAll(`[id="${id}"]`)[0] || null,
    createElement: (tag) => new Element(tag),
    createElementNS: (_ns, tag) => new Element(tag),
    createTextNode: (text) => new Text(text),
    querySelectorAll: (selector) => body.querySelectorAll(selector),
  };
}

// ---------- a fake same-origin service ----------

const PAPER = {
  status: 'available', title: 'A synthetic paper about kidney tumours', year: 2003, source: 'Synthetic J', pmid: '1000001',
  url: 'https://pubmed.ncbi.nlm.nih.gov/1000001/', excerpt: 'We compared tumour and normal kidney samples.', excerptSection: 'RESULTS',
  message: 'Short quotation from the abstract.', note: 'The authors did NOT report this reanalysis.',
};
const GROUPS = [
  { id: 'GDS507_1', factor: 'disease state', label: 'normal', n: 2, overlaps: [] },
  { id: 'GDS507_2', factor: 'disease state', label: 'tumor', n: 2, overlaps: [] },
  { id: 'GDS507_3', factor: 'individual', label: 'patient 1', n: 2, overlaps: [] },
  { id: 'GDS507_4', factor: 'individual', label: 'patient 2', n: 2, overlaps: [] },
];
const VALUES = { GSM1: 10, GSM2: 14, GSM3: 30, GSM4: 40 };
const MEMBERS = { GDS507_1: ['GSM1', 'GSM2'], GDS507_2: ['GSM3', 'GSM4'] };
const common = {
  accession: 'GDS507', title: 'Renal clear cell carcinoma (synthetic fixture)', organism: 'Homo sapiens', sampleCount: 4,
  paperUrl: PAPER.url, studyUrl: 'https://www.ncbi.nlm.nih.gov/sites/GDSbrowser?acc=GDS507',
  dataUrl: 'https://ftp.ncbi.nlm.nih.gov/geo/datasets/GDS507.soft.gz', sha256: 'b'.repeat(64),
  valueType: 'count', units: 'deposited array signal', citation: PAPER,
  pubmedIds: ['1000001', '1000002'],
  papers: [{ pmid: '1000001', url: PAPER.url, primary: true }, { pmid: '1000002', url: 'https://pubmed.ncbi.nlm.nih.gov/1000002/', primary: false }],
};

function reply(status, body, type = 'json') {
  return { ok: status >= 200 && status < 300, status, text: async () => (type === 'json' ? JSON.stringify(body) : body) };
}

function liveService(calls) {
  return async (url) => {
    calls.push(url);
    const [path, query] = url.split('?');
    const p = new URLSearchParams(query);
    if (path === '/api/studies') {
      const q = p.get('q');
      if (!q) return reply(400, { error: 'Enter a study topic or a GDS accession.', code: 'empty_query' });
      return reply(200, {
        query: q, total: 120, returned: 1, refine: true, omitted: { noPaper: 2, notCuratedDataset: 0, unreadable: 0 },
        studies: [{ ...common, summary: 'Synthetic summary.', seriesAccession: q.toUpperCase() === 'GSE781' ? 'GSE781' : 'GSE1', analysisSupported: true }],
      });
    }
    if (path === '/api/study') {
      if (p.get('accession') !== 'GDS507') return reply(400, { error: 'Accession must look like GDS507.', code: 'bad_accession' });
      return reply(200, { ...common, summary: 'Synthetic summary.', groups: GROUPS, omittedGroups: 0, note: 'Groups are the deposit\'s own sample subsets.' });
    }
    if (path === '/api/probes') return reply(200, { accession: 'GDS507', gene: 'EGLN3', probes: [{ id: '222433_at', gene: 'EGLN3' }] });
    if (path === '/api/compare') {
      const side = (id) => {
        const ids = MEMBERS[id];
        const samples = ids.map((s) => ({ id: s, value: VALUES[s] }));
        const mean = samples.reduce((x, s) => x + s.value, 0) / samples.length;
        return { id, label: GROUPS.find((g) => g.id === id).label, factor: 'disease state', n: samples.length, available: samples.length, omitted: 0, omittedSampleIds: [], mean, samples };
      };
      const a = side(p.get('a'));
      const b = side(p.get('b'));
      const out = {
        ...common, gene: p.get('gene'), probe: p.get('probe'), a, b, selectedFactor: 'disease state', otherFactors: ['individual'],
        nMeaning: 'n counts deposited array measurements in a group.', note: 'Descriptive only.',
      };
      if (p.get('design') === 'paired') {
        const pairs = [0, 1].map((i) => ({
          individual: `patient ${i + 1}`, subset: `GDS507_${i + 3}`,
          a: a.samples[i], b: b.samples[i], difference: a.samples[i].value - b.samples[i].value,
        }));
        const diff = pairs.reduce((x, q) => x + q.difference, 0) / pairs.length;
        return reply(200, {
          ...out, design: 'paired', difference: diff, statistic: 'paired comparison',
          paired: { factor: 'individual', nPairs: 2, pairs, meanOfPairedDifferences: diff, unpairedA: [], unpairedB: [], unusableIndividualSubsets: 0 },
        });
      }
      return reply(200, { ...out, design: 'unpaired', difference: a.mean - b.mean, statistic: 'difference of observed group means' });
    }
    return reply(404, { error: 'Unknown API route.', code: 'not_found' });
  };
}

// ---------- harness ----------

const settle = async () => {
  for (let i = 0; i < 30; i += 1) await new Promise((r) => setImmediate(r));
};

async function loadPage(fetchFn, tag, { search = '' } = {}) {
  const doc = buildDocument();
  const errors = [];
  globalThis.document = doc;
  globalThis.Node = Node;
  const windowListeners = {};
  globalThis.window = {
    // The bridge registers a hashchange listener, as it does in a browser.
    addEventListener(type, fn) { (windowListeners[type] ||= []).push(fn); },
    removeEventListener(type, fn) { windowListeners[type] = (windowListeners[type] || []).filter((f) => f !== fn); },
    location: { hash: '', search, replace() { throw new Error('unexpected redirect'); } },
    localStorage: { getItem: () => null, setItem() {} },
  };
  globalThis.fetch = fetchFn;
  const originalError = console.error;
  console.error = (...args) => errors.push(args);
  const onReject = (e) => errors.push(['unhandled', e]);
  process.on('unhandledRejection', onReject);
  // A fresh module instance per page, so each test gets its own controller.
  await import(`../js/explore.js?${tag}`);
  await settle();
  return {
    doc,
    $: (id) => doc.getElementById(id),
    errors,
    restore() {
      console.error = originalError;
      process.off('unhandledRejection', onReject);
    },
  };
}

function type(page, id, value) {
  const input = page.$(id);
  input.value = value;
  input.fire('input');
}

function submitQuestion(page, question) {
  type(page, 'question', question);
  page.$('ask-form').fire('submit');
}

function chooseMode(page, mode) {
  for (const input of page.doc.querySelectorAll('input[name="mode"]')) input.checked = input.value === mode;
  for (const input of page.doc.querySelectorAll('input[name="mode"]')) input.fire('change');
}

test('the live page loads, answers, switches, routes and clears without a drawing error', async () => {
  const calls = [];
  const page = await loadPage(liveService(calls), 'live');
  const { $ } = page;
  try {
    // Loading: idle panels draw nothing, and a live service hides the start-up steps.
    assert.deepEqual(page.errors, []);
    assert.deepEqual(calls, ['/api/studies?q=']);
    assert.equal($('service-note').hidden, true, 'no start-up instructions on a live service');
    assert.equal($('service-status').textContent, 'Local service: connected.');
    for (const id of ['step-search', 'step-studies', 'step-study', 'step-result']) assert.equal($(id).hidden, true, id);
    assert.equal($('status').textContent, '');

    // Typing changes nothing else and makes no request.
    type(page, 'question', 'Has exercise');
    type(page, 'question', 'Has exercise been studied in human muscle?');
    assert.equal(calls.length, 1);

    // The kidney example: study, gene, groups from the question, then the comparison.
    page.doc.querySelectorAll('[data-example]').find((b) => b.dataset.example === 'kidney').fire('click');
    await settle();
    assert.deepEqual(page.errors, []);
    assert.ok(calls.some((u) => u.startsWith('/api/compare?') && !u.includes('design')));
    const result = $('result-body').textContent;
    assert.equal($('step-result').hidden, false);
    assert.match(result, /You asked: How does EGLN3 activity differ between kidney tumours and nearby normal tissue\?/);
    assert.match(result, /Observed group averages/);
    assert.match(result, /average in “tumor” minus average in “normal” = 23\./);
    assert.match(result, /The app calculated this/);
    assert.match(result, /A synthetic paper about kidney tumours/);
    assert.match(result, /“We compared tumour and normal kidney samples\.”/);
    assert.match(result, /The authors wrote it/);
    assert.match(result, /not adjusted for/);
    assert.ok(!/did NOT report|not reported by/i.test(result), 'no fixed claim about what the authors reported');
    assert.ok(!/is significant|statistically significant|p-value|caused by/i.test(result));
    const status = $('status').textContent;
    assert.match(status, /Showing EGLN3 in GDS507: tumor and normal\./);

    // Switching mode during reading fetches nothing and keeps the status and the result.
    const before = calls.length;
    const drawn = $('result-body').childNodes;
    chooseMode(page, 'nerdy');
    assert.equal(page.doc.body.dataset.mode, 'nerdy');
    chooseMode(page, 'daily');
    chooseMode(page, 'nerdy');
    assert.equal(calls.length, before);
    assert.equal($('status').textContent, status);
    assert.equal($('result-body').childNodes, drawn, 'the result is not redrawn');
    assert.match($('result-body').textContent, /What was retrieved/);
    assert.match($('result-body').textContent, /What this app calculated/);
    assert.match($('result-body').textContent, /PMID 1000002/);

    // A paired question is sent as a paired request once the visitor picks the groups.
    type(page, 'question', 'what is the paired change in EGLN3 in GDS507?');
    page.$('ask-form').fire('submit');
    await settle();
    assert.deepEqual(page.errors, []);
    assert.equal($('step-result').hidden, true, 'no ordinary result is shown for a paired question');
    $('group-a').value = 'GDS507_2';
    $('group-a').fire('change');
    $('group-b').value = 'GDS507_1';
    $('group-b').fire('change');
    await settle();
    assert.match(calls.at(-1), /design=paired$/);
    const paired = $('result-body').textContent;
    assert.match(paired, /Paired change/);
    assert.match(paired, /Across 2 matched pairs/);
    assert.match(paired, /The 2 matched pairs used/);
    assert.ok(!/Observed group averages/.test(paired));

    // A series ID is searched for, never opened as a dataset.
    type(page, 'question', 'What does GSE781 measure?');
    page.$('ask-form').fire('submit');
    await settle();
    assert.ok(calls.includes('/api/studies?q=GSE781'));
    assert.ok(!calls.some((u) => u.includes('accession=GSE')));
    assert.match($('studies-answer').textContent, /GSE781 is a series ID/);
    assert.match($('studies-answer').textContent, /2 more matches were left out: 2 no linked paper/);
    assert.equal($('step-study').hidden, true);

    // Clearing the question returns every panel to its idle state.
    type(page, 'question', '');
    await settle();
    assert.deepEqual(page.errors, []);
    for (const id of ['step-search', 'step-studies', 'step-study', 'step-result']) assert.equal($(id).hidden, true, id);
    assert.equal($('result-body').textContent, '');
    assert.equal($('service-note').hidden, true);
  } finally {
    page.restore();
  }
});

test('a survival question phrased as a data search is held, and related studies say they cannot answer it', async () => {
  const calls = [];
  const page = await loadPage(liveService(calls), 'survival');
  const { $ } = page;
  try {
    type(page, 'question', 'Are there data showing whether EGFR predicts survival in lung cancer?');
    $('ask-form').fire('submit');
    await settle();
    assert.equal(calls.length, 1, 'nothing is fetched before the visitor chooses');
    assert.equal($('needs').hidden, false);
    assert.match($('needs-title').children[0].textContent, /Survival needs patients followed over time\. Comparing gene readings between groups cannot show that\./);
    assert.match($('needs-offer').textContent, /How does EGFR activity differ between groups in studies of lung cancer\?/);
    $('needs-continue').fire('click');
    await settle();
    assert.ok(calls.includes('/api/studies?q=lung%20cancer') || calls.includes('/api/studies?q=lung+cancer'));
    assert.match($('studies-answer').textContent, /The keyword search has not checked whether any of them can answer the part of your question about survival/);
    assert.ok(!/None of them can answer/.test($('studies-answer').textContent));
    assert.match($('studies-answer').textContent, /first 1 of 120/);
    assert.equal($('ctx-question').textContent, 'Are there data showing whether EGFR predicts survival in lung cancer?');
    assert.deepEqual(page.errors, []);
  } finally {
    page.restore();
  }
});

test('Search topics for the narrower question moves focus to the studies heading and leaves no measured result', async () => {
  const calls = [];
  const page = await loadPage(liveService(calls), 'offer-focus');
  const { $ } = page;
  try {
    type(page, 'question', 'how long can people be healthy without sleeping');
    $('ask-form').fire('submit');
    await settle();
    assert.equal($('needs').hidden, false);
    assert.match($('needs-offer').textContent, /^Search topics for: .*sleep/);
    assert.equal($('step-studies-title').focused, 0, 'the guardrail keeps focus until the visitor chooses');
    assert.equal(calls.length, 1, 'nothing is searched before the click');
    $('needs-offer').fire('click');
    assert.equal($('step-studies').hidden, false, 'the list is mounted synchronously, with its loading text');
    assert.equal($('step-studies-title').focused, 1, 'focus moves at the click, not after the reply');
    await settle();
    assert.ok(calls.some((c) => /^\/api\/studies\?q=sleep(\+|%20)deprivation$/.test(c)), calls.join(' '));
    assert.equal($('step-studies-title').focused, 1, 'the reply does not move focus again');
    assert.equal($('step-result').hidden, true);
    assert.equal($('result-body').textContent, '');
    assert.deepEqual(page.errors, []);
  } finally {
    page.restore();
  }
});

test('the Check form starts in the home area, docks after a submit, stays while editing and returns when cleared, with no extra requests', async () => {
  const calls = [];
  const page = await loadPage(liveService(calls), 'dock');
  const { $ } = page;
  try {
    const form = $('ask-form');
    assert.equal(form.parentNode, $('search-home'), 'the form starts in the home area');
    type(page, 'question', 'Has exercise');
    assert.equal(form.parentNode, $('search-home'), 'typing alone does not move the form');
    assert.equal(calls.length, 1, 'only the service check ran');
    form.fire('submit');
    await settle();
    assert.equal(form.parentNode, $('search-dock'), 'a submitted question docks the form');
    assert.equal(calls.length, 2, 'the submit made exactly one study request');
    type(page, 'question', 'Has exercise been studied in human muscle?');
    assert.equal(form.parentNode, $('search-dock'), 'editing keeps the form docked');
    assert.equal(calls.length, 2, 'editing makes no request');
    type(page, 'question', '');
    assert.equal(form.parentNode, $('search-home'), 'clearing the question returns the form home');
    assert.equal(calls.length, 2, 'clearing makes no request');
    assert.deepEqual(page.errors, []);
  } finally {
    page.restore();
  }
});

test('the static preview shows how to start the service, and only then', async () => {
  const page = await loadPage(async () => reply(404, '<!doctype html><title>404</title>', 'html'), 'static');
  try {
    assert.deepEqual(page.errors, []);
    assert.equal(page.$('service-note').hidden, false);
    assert.match(page.$('service-note-reason').textContent, /static preview/);
    assert.match(page.$('service-status').textContent, /not connected/);
  } finally {
    page.restore();
  }
});

test('a stopped service is reported as unreachable', async () => {
  const page = await loadPage(async () => {
    throw new TypeError('Failed to fetch');
  }, 'stopped');
  try {
    assert.deepEqual(page.errors, []);
    assert.equal(page.$('service-note').hidden, false);
    assert.match(page.$('service-note-reason').textContent, /cannot reach its local service/);
  } finally {
    page.restore();
  }
});

// ---------- the guided journey: featured question, worked route, view buttons ----------

const FEATURED = 'Which genes are more active in kidney tumours?';
const FEATURED_ALTERNATE = 'What sort of genes are more active in kidney tumors?';
const CAUSE_OR_SURVIVAL = 'Does EGLN3 cause kidney cancer or predict survival?';
const NARROWER = 'How does EGLN3 activity differ between kidney tumours and nearby normal tissue?';
const findButton = (root, text) => root.querySelectorAll('[type]').find((b) => b.textContent.includes(text));

// The ask section holds the Grill Me section, which is itself a <section>. Cut by comment markers
// instead of by the first closing tag.
const askSection = () => html.slice(html.indexOf('<section class="ask"'), html.indexOf('<!-- One status line'));

test('the first view has the Automics brand, the Check form and three specimen links, with the Grill Me rows apart from the form', () => {
  const ask = askSection();
  assert.match(ask, /<h1 id="ask-title">Check a biology claim\.<\/h1>/);
  assert.match(html, />Automics</, 'the brand is named on the page');
  assert.match(html, /<title>[^<]*Check a biology claim[^<]*<\/title>/);
  assert.match(ask, /<button [^>]*data-featured>Which genes are more active in kidney tumours\?<\/button>/);
  assert.match(ask, /href="lung\.html"/);
  assert.match(ask, /data-example="discovery">/);
  // The optional direct kidney route is kept in the page, outside the three specimen links.
  assert.equal((html.match(/data-example="kidney"/g) || []).length, 1);
  // The promise does not depend on a journal club. Any leftover eyebrow is not part of the h1 or the page metadata.
  for (const promise of [ask.match(/<h1[\s\S]*?<\/h1>/)[0], html.match(/<title>[\s\S]*?<\/title>/)[0], html.match(/<meta name="description"[^>]*>/)[0]]) {
    assert.ok(!/journal club/i.test(promise), promise);
  }
  // The mode help is in #mode-help, and the mode names are exactly Daily and Nerdy.
  const modeHelp = ask.match(/<p[^>]*id="mode-help"[^>]*>([\s\S]*?)<\/p>/)?.[1];
  assert.ok(modeHelp, 'the mode help is in #mode-help');
  assert.match(modeHelp.replace(/<[^>]+>/g, ''), /Daily shows the finding first\. Nerdy opens the technical details/);
  assert.deepEqual([...html.matchAll(/<input[^>]*name="mode"[^>]*>\s*<span>([^<]+)<\/span>/g)].map((m) => m[1]), ['Daily', 'Nerdy']);
  // The Check form comes first, the Grill Me fieldsets after it, and the three specimen links last.
  const form = ask.indexOf('<form id="ask-form"');
  const grill = ask.indexOf('id="grill"');
  const featured = ask.indexOf('data-featured');
  assert.ok(ask.indexOf('<h1') < form && form < grill && grill < featured, 'form, then Grill Me, then the examples');
  // The preview is a collapsed details element under the examples. It promises a kind of outcome, never a number or a direction.
  const preview = html.match(/<details class="preview stage-intro"[\s\S]*?<\/details>/)[0];
  assert.ok(!/<details[^>]*\sopen/.test(preview), 'the preview starts collapsed');
  assert.ok(html.indexOf('data-example="discovery"') < html.indexOf('<details class="preview stage-intro"'), 'the preview sits under the examples');
  // Digit and direction checks apply to the four-step list only. The optional real-study link outside it names GDS507.
  const steps = preview.match(/<ol[\s\S]*?<\/ol>/)[0];
  const previewText = steps.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');
  assert.ok(!/\d/.test(previewText.replace(/\b[1-4]\b\s*·?\s*/g, '')), 'no result is hard-coded into the page');
  assert.ok(!/higher|lower/i.test(steps));
  const order = ['Question', 'Primary Study', 'Actual Sample Data', 'What This Proves vs. Leaves Open'].map((s) => previewText.indexOf(s));
  assert.ok(order.every((i, n) => i >= 0 && (n === 0 || i > order[n - 1])), `the four steps appear in order: ${order}`);
});

test('the featured question opens the same three-gene comparison by button, typed question or link', async () => {
  const entries = [
    { name: 'button', submit: (page) => page.doc.querySelectorAll('[data-featured]')[0].fire('click') },
    { name: 'typed', submit: (page) => submitQuestion(page, FEATURED) },
    { name: 'alternate', question: FEATURED_ALTERNATE, submit: (page) => submitQuestion(page, FEATURED_ALTERNATE) },
    { name: 'link', search: '?ask=featured' },
  ];
  for (const { name, question = FEATURED, submit, search } of entries) {
    const calls = [];
    const page = await loadPage(liveService(calls), 'featured-' + name, { search });
    const { $ } = page;
    try {
      submit?.(page);
      await settle();
      assert.deepEqual(page.errors, [], name);
      assert.equal($('ctx-question').textContent, question, name);
      assert.equal($('needs').hidden, true, name);
      assert.equal($('step-result').hidden, false, name);
      assert.equal($('step-result-title').focused, 1, name);
      const journey = calls.filter((url) => url !== '/api/studies?q=');
      assert.deepEqual(journey.map((url) => url.split('?')[0]), [
        '/api/study', '/api/probes', '/api/compare', '/api/compare', '/api/compare',
      ], name);
      assert.equal(journey[0], '/api/study?accession=GDS507', name);
      const comparisons = journey.slice(2).map((url) => new URLSearchParams(url.split('?')[1]));
      assert.deepEqual(comparisons.map((p) => [p.get('gene'), p.get('probe')]), [
        ['EGLN3', '222433_at'], ['ANGPTL4', '223333_s_at'], ['NNMT', '231559_at'],
      ], name);
      for (const p of comparisons) {
        assert.equal(p.get('accession'), 'GDS507', name);
        assert.equal(p.get('a'), 'GDS507_2', name);
        assert.equal(p.get('b'), 'GDS507_1', name);
      }
      assert.match($('result-body').textContent, /EGLN3, ANGPTL4 and NNMT had higher average readings in tumour samples\./, name);
      assert.match($('result-body').textContent, /Compared with nearby normal tissue in one study\./, name);
      const chart = $('result-chart');
      assert.ok(!chart.open, name);
      for (const gene of ['EGLN3', 'ANGPTL4', 'NNMT']) assert.ok(chart.textContent.includes(gene), name);
    } finally {
      page.restore();
    }
  }
});

test('the featured answer falls back to the main comparison when companion genes add no positive result', async () => {
  const calls = [];
  const service = liveService(calls);
  const page = await loadPage(async (url) => {
    const response = await service(url);
    if (!url.startsWith('/api/compare?')) return response;
    const gene = new URLSearchParams(url.split('?')[1]).get('gene');
    if (gene === 'ANGPTL4') return reply(502, { error: 'GEO did not answer.', code: 'upstream' });
    if (gene !== 'NNMT') return response;
    const payload = JSON.parse(await response.text());
    const { a, b } = payload;
    const samples = a.samples.map((sample) => ({ ...sample, value: b.mean }));
    return reply(200, { ...payload, a: { ...a, mean: b.mean, samples }, difference: 0 });
  }, 'featured-companion-fallback');
  try {
    submitQuestion(page, FEATURED);
    await settle();
    assert.deepEqual(page.errors, []);
    assert.equal(page.$('step-result').hidden, false);
    const result = page.$('result-body').textContent;
    assert.match(result, /Average EGLN3 readings were higher in the “tumor” group than in the “normal” group\./);
    assert.doesNotMatch(result, /had higher average readings in tumour samples/);
    assert.doesNotMatch(result, /GEO did not answer/);
    assert.equal(calls.filter((url) => url.startsWith('/api/compare?')).length, 3);
  } finally {
    page.restore();
  }
});

test('typing the cause or survival question shows the scope check before fetching a comparison', async () => {
  const calls = [];
  const page = await loadPage(liveService(calls), 'cause-or-survival');
  const { $ } = page;
  try {
    submitQuestion(page, CAUSE_OR_SURVIVAL);
    await settle();
    assert.deepEqual(page.errors, []);
    assert.deepEqual(calls, ['/api/studies?q='], 'only the service check ran. No search, study or comparison');
    assert.equal($('step-search').hidden, false);
    assert.equal($('ctx-question').textContent, CAUSE_OR_SURVIVAL);
    assert.equal($('needs').hidden, false);
    assert.equal($('needs-title').children[0].textContent, 'Survival needs patients followed over time; cause needs an experiment built to test it. Comparing gene readings between groups can show neither.');
    assert.equal($('needs-title').children[1].textContent, 'Gene readings alone can’t predict survival or show cause.');
    assert.match($('needs-list').textContent, /follow-up of patients over time/);
    assert.match($('needs-list').textContent, /experiments built to test it/);
    assert.match(html, /<p id="needs-room">[^<]*Other studies may have collected experimental or patient-outcome data\./);
    assert.equal($('narrow-question').textContent, NARROWER);
    assert.equal($('needs-worked').hidden, false);
    assert.equal($('needs-worked').children[0].textContent, 'See what the study measured');
    assert.equal($('needs-worked').children[1].textContent, 'Open the worked comparison: EGLN3 in real study GDS507');
    assert.equal($('needs-offer').hidden, true);
    assert.equal($('needs-continue').hidden, false);
    assert.match(html, /<button type="button" class="button" id="needs-continue">Browse topic matches<\/button>/);
    assert.match($('needs-checked').textContent, /Nothing has been measured or checked yet/);
    assert.equal($('step-result').hidden, true);
  } finally {
    page.restore();
  }
});

test('the worked route opens the real comparison with the ordered groups and keeps both questions', async () => {
  const calls = [];
  const page = await loadPage(liveService(calls), 'worked');
  const { $ } = page;
  try {
    submitQuestion(page, CAUSE_OR_SURVIVAL);
    await settle();
    $('needs-worked').fire('click');
    await settle();
    assert.deepEqual(page.errors, []);
    assert.ok(calls.some((u) => u.startsWith('/api/study?') && u.includes('GDS507')));
    const compare = calls.find((u) => u.startsWith('/api/compare?'));
    assert.ok(compare, 'the comparison was requested');
    assert.match(compare, /a=GDS507_2/);
    assert.match(compare, /b=GDS507_1/);
    assert.ok(!calls.some((u) => u.startsWith('/api/studies?q=') && u !== '/api/studies?q='), 'no topic search ran');
    assert.equal($('step-result').hidden, false);
    assert.equal($('result-next').hidden, false);
    assert.match($('groups-note').textContent, /chosen for the worked comparison/);
    const result = $('result-body').textContent;
    assert.match(result, new RegExp(`You asked: ${CAUSE_OR_SURVIVAL.replace('?', '\\?')}`));
    assert.match(result, new RegExp(`Answered here as: ${NARROWER.replace('?', '\\?')}`));
    assert.match(result, /In this study, samples in the “tumor” group had higher average EGLN3 readings than samples in the “normal” group\./);
    assert.match(result, /tumor: 35 across 2 measurements/);
    assert.match(result, /normal: 12 across 2 measurements/);
    assert.match(result, /Each dot is one deposited sample measurement/);
    assert.match(result, /Where these data stop/);
    assert.match(result, /cannot show that the gene causes the difference or predicts survival/);
    assert.match(result, /patient outcomes followed over time/);
    assert.match(result, /not adjusted for/);
    // One short block carries the limit. The flagged question adds no second warning above the result.
    assert.ok(!/This is a measurement of gene activity/.test(result));
    assert.equal(result.indexOf('Where these data stop') > result.indexOf('In this study,'), true);
    assert.equal((result.match(/Where these data stop/g) || []).length, 1, 'the limit is stated once');
    assert.ok(!/is significant|statistically significant|p-value|caused by/i.test(result));
    // The paper's words stay attributed, and the sources stay in reach.
    assert.match(result, /The authors wrote it/);
    assert.match(result, /Read the paper/);
    assert.match(result, /The data file/);
    // The visitor can go on to the other route.
    assert.match(html, /<div id="result-next" class="next-steps" hidden>[\s\S]*href="lung\.html"/);
  } finally {
    page.restore();
  }
});

test('the view buttons change only the view and keep the result, the question and the status', async () => {
  const calls = [];
  const page = await loadPage(liveService(calls), 'viewbuttons');
  const { $ } = page;
  try {
    submitQuestion(page, CAUSE_OR_SURVIVAL);
    await settle();
    $('needs-worked').fire('click');
    await settle();
    const body = $('result-body');
    const drawn = body.childNodes;
    const status = $('status').textContent;
    const before = calls.length;
    const toNerdy = findButton(body, 'Switch to Nerdy');
    assert.ok(toNerdy, 'the methods panel offers the detailed view');
    toNerdy.fire('click');
    assert.equal(page.doc.body.dataset.mode, 'nerdy');
    assert.equal($('result-chart').open, true);
    assert.equal($('result-methods').open, true);
    assert.equal($('step-search').parentElement, $('question-home'));
    assert.equal($('step-studies').parentElement, $('studies-home'));
    assert.equal(calls.length, before, 'no request');
    assert.equal(body.childNodes, drawn, 'the result is not redrawn');
    assert.equal($('status').textContent, status);
    const text = body.textContent;
    assert.match(text, /Behind the dots/);
    assert.match(text, /1 of 2/);
    assert.match(text, /GSM3/);
    assert.match(text, /GSM4/);
    assert.match(text, /222433_at/);
    assert.match(text, /Two bars drawn from zero/, 'the full figure description is in the page');
    // The values come first, then the probe and sources, then the long metadata and calculation.
    const heading = text.indexOf('Behind the dots');
    const table = text.indexOf("Each dot is one row: the sample's deposited value for probe");
    const sources = text.indexOf('Probe 222433_at of EGLN3, in study GDS507.');
    const metadata = text.indexOf('What was retrieved');
    const calculation = text.indexOf('What this app calculated');
    assert.ok(heading >= 0 && heading < table && table < sources && sources < metadata && metadata < calculation, [heading, table, sources, metadata, calculation].join(','));
    assert.ok(text.indexOf('Switch to Daily') < table, 'the way back is above the values');
    findButton(body, 'Switch to Daily').fire('click');
    assert.equal(page.doc.body.dataset.mode, 'daily');
    assert.equal($('result-chart').open, false);
    assert.equal($('result-methods').open, false);
    assert.equal(body.childNodes, drawn);
    assert.equal($('ctx-question').textContent, CAUSE_OR_SURVIVAL);
    assert.deepEqual(page.errors, []);
  } finally {
    page.restore();
  }
});

test('browse topic matches is a separate search, and says nothing has been checked', async () => {
  const calls = [];
  const page = await loadPage(liveService(calls), 'browse');
  const { $ } = page;
  try {
    submitQuestion(page, CAUSE_OR_SURVIVAL);
    await settle();
    $('needs-continue').fire('click');
    await settle();
    assert.deepEqual(page.errors, []);
    assert.ok(calls.includes('/api/studies?q=kidney%20cancer') || calls.includes('/api/studies?q=kidney+cancer'));
    assert.ok(!calls.some((u) => u.startsWith('/api/compare?')));
    assert.equal($('step-result').hidden, true);
    const answer = $('studies-answer').textContent;
    assert.match(answer, /Topic matches only\. No measurement has been checked yet\./);
    assert.match(answer, /suitable study, gene and groups still have to be chosen and checked/);
    assert.match($('status').textContent, /These are topic matches\. No measurement has been checked yet\./);
    assert.match($('needs-after').textContent, /Showing topic matches only\. Measurements are still unchecked/);
  } finally {
    page.restore();
  }
});

test('a link from the walkthrough opens the worked comparison, and only on a live service', async () => {
  const calls = [];
  const page = await loadPage(liveService(calls), 'open', { search: '?open=kidney' });
  try {
    assert.deepEqual(page.errors, []);
    const compare = calls.find((u) => u.startsWith('/api/compare?'));
    assert.ok(compare);
    assert.match(compare, /a=GDS507_2/);
    assert.equal(page.$('step-result').hidden, false);
    assert.match(page.$('result-body').textContent, /In this study, samples in the “tumor” group had higher average EGLN3 readings/);
  } finally {
    page.restore();
  }
  const stopped = await loadPage(async () => {
    throw new TypeError('Failed to fetch');
  }, 'open-stopped', { search: '?open=kidney' });
  try {
    assert.equal(stopped.$('service-note').hidden, false);
    assert.equal(stopped.$('step-result').hidden, true);
  } finally {
    stopped.restore();
  }
  const other = await loadPage(liveService([]), 'open-other', { search: '?open=anything-else' });
  try {
    assert.equal(other.$('step-search').hidden, true);
  } finally {
    other.restore();
  }
});

// ---------- second pass: the result takes the viewport when it is ready ----------

// A service whose comparison waits until the test lets it go, or fails when asked to.
function gatedService(calls, { fail = false } = {}) {
  const inner = liveService(calls);
  let release;
  const gate = new Promise((resolve) => { release = resolve; });
  return {
    release,
    fetch: async (url) => {
      if (url.startsWith('/api/compare?')) {
        await gate;
        if (fail) return reply(502, { error: 'GEO did not answer.', code: 'upstream' });
      }
      return inner(url);
    },
  };
}

test('the worked-route result takes focus and the viewport only when it arrives', async () => {
  const slow = gatedService([]);
  const page = await loadPage(slow.fetch, 'focus-click');
  const { $ } = page;
  try {
    submitQuestion(page, CAUSE_OR_SURVIVAL);
    await settle();
    $('needs-worked').fire('click');
    await settle();
    // The study is open and the comparison is on its way. Starting the request is too soon.
    assert.equal($('step-result').hidden, false, 'the loading section is mounted');
    assert.match($('result-body').textContent, /Comparing the two groups/);
    assert.equal($('step-result-title').focused, 0, 'no jump to a result that is not there yet');
    assert.equal($('pending-note').children[0].textContent, 'Checking the study…');
    assert.equal($('result-next').hidden, true);
    slow.release();
    await settle();
    assert.deepEqual(page.errors, []);
    assert.equal($('step-result-title').focused, 1, 'focus moves once, to the result heading');
    assert.equal($('pending-note').textContent, '');
    assert.match($('result-body').textContent, /In this study, samples in the “tumor” group had higher average EGLN3 readings/);
    // Later redraws, such as a view switch, do not pull focus back.
    chooseMode(page, 'nerdy');
    assert.equal($('step-result-title').focused, 1);
  } finally {
    slow.release();
    page.restore();
  }
});

test('a visitor who changes their mind before the result arrives is not pulled to it', async () => {
  const slow = gatedService([]);
  const page = await loadPage(slow.fetch, 'focus-mind');
  const { $ } = page;
  try {
    submitQuestion(page, CAUSE_OR_SURVIVAL);
    await settle();
    $('needs-worked').fire('click');
    await settle();
    type(page, 'question', 'Has exercise been studied in human muscle?');
    slow.release();
    await settle();
    assert.equal($('step-result-title').focused, 0);
    assert.equal($('step-result').hidden, true);
    assert.equal($('pending-note').textContent, '');
  } finally {
    slow.release();
    page.restore();
  }
});

test('a failed comparison is shown as a failure at the result, not as a result', async () => {
  const failing = gatedService([], { fail: true });
  const page = await loadPage(failing.fetch, 'focus-fail');
  const { $ } = page;
  try {
    submitQuestion(page, CAUSE_OR_SURVIVAL);
    await settle();
    $('needs-worked').fire('click');
    await settle();
    assert.equal($('step-result-title').focused, 0);
    failing.release();
    await settle();
    assert.equal($('step-result-title').focused, 1, 'the visitor is taken to the message');
    assert.match($('result-body').textContent, /not a result/);
    assert.match($('status').textContent, /not a result/);
    assert.equal($('result-next').hidden, true);
  } finally {
    failing.release();
    page.restore();
  }
});

test('arriving from the walkthrough shows loading first and the result when it is ready', async () => {
  const slow = gatedService([]);
  const page = await loadPage(slow.fetch, 'focus-open', { search: '?open=kidney' });
  const { $ } = page;
  try {
    assert.equal($('step-search').hidden, false);
    assert.match($('pending-note').textContent, /This is not a result yet/);
    assert.equal($('step-result-title').focused, 0);
    slow.release();
    await settle();
    assert.equal($('step-result-title').focused, 1);
    assert.equal($('pending-note').textContent, '');
  } finally {
    slow.release();
    page.restore();
  }
});

test('Daily leads with the finding and limit, with evidence and search available on demand', async () => {
  const calls = [];
  const page = await loadPage(liveService(calls), 'brief');
  const { $ } = page;
  try {
    submitQuestion(page, CAUSE_OR_SURVIVAL);
    await settle();
    $('needs-worked').fire('click');
    await settle();
    const slide = $('result-body').querySelectorAll('[aria-labelledby]').find((n) => n.attributes['aria-labelledby'] === 'result-slide-title');
    assert.ok(slide);
    const overview = slide.textContent;
    assert.match(overview, /In this study, samples in the “tumor” group had higher average EGLN3 readings/);
    assert.match(overview, /tumor: 35 across 2 measurements/);
    assert.match(overview, /Vertical scale from/);
    assert.match(overview, /Where these data stop/);
    assert.ok(overview.indexOf('Where these data stop') < overview.indexOf('Chart and averages'));
    for (const id of ['result-chart', 'result-methods', 'comparison-controls', 'result-search']) {
      assert.equal($(id).tagName, 'DETAILS');
      assert.ok(!$(id).open, `${id} starts closed in Daily`);
    }
    const paper = $('result-body').children.find((node) => node.classList.contains('paper-disclosure'));
    assert.equal(paper.tagName, 'DETAILS');
    assert.ok(!paper.open);
    assert.match(paper.textContent, /Read the paper.*Study record/s);
    assert.match($('result-chart').textContent, /The data file/);
    assert.equal($('step-search').parentElement, $('result-search'));
    assert.equal($('step-studies').parentElement, $('result-search'));
    for (const detail of [/average in “tumor” minus average in “normal”/, /The app calculated this/, /not adjusted for/, /What was retrieved/]) {
      assert.ok(!detail.test(overview), `${detail} belongs to the detailed view`);
      assert.match($('result-body').textContent, detail);
    }
    // Sources stay in reach of the overview.
    assert.match($('result-body').textContent, /Read the paper/);
    assert.match($('result-body').textContent, /The data file/);
  } finally {
    page.restore();
  }
});

test('a button that opens a named study or series says so, and only keyword browsing is called browsing', async () => {
  const calls = [];
  const page = await loadPage(liveService(calls), 'named');
  const { $ } = page;
  try {
    type(page, 'question', 'Does EGFR cause lung cancer survival in GDS999?');
    $('ask-form').fire('submit');
    await settle();
    assert.equal($('needs-continue').textContent, 'Open the named study GDS999');
    assert.match($('narrow-hint').textContent, /opens the study or series you named, GDS999, and does not browse by keyword/);
    assert.ok(!/Browse topic matches/.test($('narrow-hint').textContent));
    $('needs-continue').fire('click');
    await settle();
    assert.ok(calls.some((u) => u.startsWith('/api/study?') && u.includes('GDS999')));
    assert.ok(!calls.some((u) => u.startsWith('/api/studies?q=lung')), 'no keyword search ran');

    type(page, 'question', 'Does EGFR cause lung cancer survival in GSE781?');
    $('ask-form').fire('submit');
    await settle();
    assert.equal($('needs-continue').textContent, 'Search for datasets from the named series GSE781');

    type(page, 'question', 'Does EGFR cause lung cancer survival?');
    $('ask-form').fire('submit');
    await settle();
    assert.equal($('needs-continue').textContent, 'Browse topic matches');
  } finally {
    page.restore();
  }
});

test('the typed cause or survival question and the discovery example both focus the search step', async () => {
  const typed = await loadPage(liveService([]), 'type-cause-or-survival');
  try {
    submitQuestion(typed, CAUSE_OR_SURVIVAL);
    await settle();
    // Focus lands after the scope check is available to read.
    assert.equal(typed.$('step-search').hidden, false);
    assert.equal(typed.$('needs').hidden, false);
    assert.equal(typed.$('needs-worked').hidden, false);
    assert.equal(typed.$('step-search-title').focused, 1);
  } finally {
    typed.restore();
  }
  // The discovery example has no result to wait for, so it shares the same handoff.
  const example = await loadPage(liveService([]), 'tap-discovery');
  try {
    example.doc.querySelectorAll('[data-example]').find((b) => b.dataset.example === 'discovery').fire('click');
    await settle();
    assert.equal(example.$('step-search-title').focused, 1);
  } finally {
    example.restore();
  }
});

// ---------- Grill Me, topic search, mode switch and the package area ----------

const GRILL_FIELDS = ['organism', 'context', 'claim'];
const grillRadios = (page, field) => page.doc.querySelectorAll('input[data-grill]').filter((i) => i.dataset.grill === field);
// What each row currently shows: the values of the checked radios, so a row with none or two is visible.
const grillChecked = (page) => Object.fromEntries(GRILL_FIELDS.map((f) => [f, grillRadios(page, f).filter((i) => i.checked).map((i) => i.value)]));
const BROAD = { organism: ['unknown'], context: ['unknown'], claim: ['unknown'] };

// A native radio group: choosing one unchecks the others, then the browser fires `change` on it.
function chooseGrill(page, field, value) {
  const radios = grillRadios(page, field);
  const picked = radios.find((i) => i.value === value);
  assert.ok(picked, `${field}=${value} is offered`);
  for (const r of radios) r.checked = r === picked;
  picked.fire('change');
}

// Every search request the page made, as parameters.
const searchRequests = (calls) => calls.filter((u) => u.startsWith('/api/studies?q=') && u !== '/api/studies?q=')
  .map((u) => Object.fromEntries(new URLSearchParams(u.split('?')[1])));
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const findIn = (root, text) => root.querySelectorAll('[type]').find((b) => b.textContent.includes(text));

// A service whose topic search waits for the test, so a pending search can be looked at.
function gatedSearchService(calls) {
  const inner = liveService(calls);
  let release;
  const gate = new Promise((resolve) => { release = resolve; });
  return {
    release,
    fetch: async (url) => {
      if (url.startsWith('/api/studies?q=') && url !== '/api/studies?q=') await gate;
      return inner(url);
    },
  };
}

test('the three Grill Me rows are separate from the question box and all start on the broad answer', async () => {
  const page = await loadPage(liveService([]), 'grill-defaults');
  try {
    assert.deepEqual(page.errors, []);
    assert.deepEqual(grillChecked(page), BROAD);
    assert.deepEqual(GRILL_FIELDS.map((f) => grillRadios(page, f).map((i) => i.value)), [
      ['human', 'mouse', 'unknown'], ['tissue', 'cell_line', 'unknown'], ['expression', 'survival', 'causation', 'unknown'],
    ]);
    // None of the rows is inside the one-question form, and the form holds one text box.
    const form = page.$('ask-form');
    assert.deepEqual(form.querySelectorAll('input').map((i) => i.id), ['question']);
    for (const radio of page.doc.querySelectorAll('input[data-grill]')) {
      for (let n = radio; n; n = n.parent) assert.notEqual(n, form, 'a Grill Me row is never inside the question form');
      assert.ok(page.$('grill').querySelectorAll('input').includes(radio));
    }
    assert.ok(page.$('grill').classList.contains('nerdy-only'), 'the rows are a Nerdy part');
    // Choosing a row changes the row only. No request, no status.
    chooseGrill(page, 'organism', 'mouse');
    chooseGrill(page, 'claim', 'survival');
    assert.deepEqual(grillChecked(page), { organism: ['mouse'], context: ['unknown'], claim: ['survival'] });
    assert.equal(page.$('status').textContent, '');
    assert.equal(page.$('step-search').hidden, true);
  } finally {
    page.restore();
  }
});

test('Daily asks nothing: the rows are Nerdy only and a Daily question runs broad whatever the rows say', async () => {
  const calls = [];
  const page = await loadPage(liveService(calls), 'grill-daily');
  const { $ } = page;
  try {
    // Rows chosen in Nerdy, then the visitor goes back to Daily and asks a plain question.
    chooseMode(page, 'nerdy');
    chooseGrill(page, 'organism', 'mouse');
    chooseGrill(page, 'context', 'cell_line');
    chooseGrill(page, 'claim', 'survival');
    chooseMode(page, 'daily');
    assert.equal(page.doc.body.dataset.mode, 'daily');
    assert.equal(page.doc.querySelectorAll('input[name="mode"]').find((i) => i.checked).value, 'daily');
    type(page, 'question', 'Has sleep loss been studied?');
    $('ask-form').fire('submit');
    await settle();
    assert.deepEqual(page.errors, []);
    // It searched at once: no hold, no guardrail, no organism, no added word.
    assert.equal($('needs').hidden, true);
    assert.equal($('needs-title').textContent, '');
    assert.deepEqual(searchRequests(calls), [{ q: 'sleep loss' }]);
    assert.ok(!/Grill Me|you chose/i.test($('studies-answer').textContent));
    assert.ok(!/The search asked the service for/.test($('studies-answer').textContent));
    // A question about survival is held by its own words, with no mention of the rows.
    type(page, 'question', 'Does EGLN3 predict kidney cancer survival?');
    $('ask-form').fire('submit');
    await settle();
    assert.ok(!/You chose/.test($('needs-list').textContent));
    // The four labelled steps are the same in Daily and in Nerdy.
    const kickers = ['1 Question', '2 Primary Study', '3 Actual Sample Data'].map((s) => html.indexOf(`<p class="step-kicker">${s}</p>`));
    assert.ok(kickers.every((i, n) => i > 0 && (n === 0 || i > kickers[n - 1])), String(kickers));
    $('needs-worked').fire('click');
    await settle();
    assert.match($('result-body').textContent, /4\s*(?:·\s*)?What This Proves vs\. Leaves Open/);
    assert.match($('result-body').textContent, /Where these data stop/);
    assert.deepEqual(page.errors, []);
  } finally {
    page.restore();
  }
});

test('switching Daily and Nerdy refetches nothing, rebuilds nothing and leaves every status line as it was', async () => {
  const calls = [];
  const page = await loadPage(liveService(calls), 'switch-status');
  const { $ } = page;
  try {
    page.doc.querySelectorAll('[data-example]').find((b) => b.dataset.example === 'kidney').fire('click');
    await settle();
    const before = {
      calls: calls.length,
      status: $('status').textContent,
      service: $('service-status').textContent,
      packageStatus: $('package-status').textContent,
      copyStatus: $('copy-status').textContent,
      note: $('package-note').textContent,
      build: [$('package-build').disabled, $('package-build').textContent],
      result: $('result-body').childNodes,
      studies: $('studies-answer').childNodes,
    };
    assert.match(before.status, /Showing EGLN3 in GDS507/);
    for (const mode of ['nerdy', 'daily', 'nerdy', 'daily', 'nerdy']) {
      chooseMode(page, mode);
      assert.equal(page.doc.body.dataset.mode, mode);
      assert.equal(calls.length, before.calls, `a switch to ${mode} fetched`);
      assert.equal($('status').textContent, before.status);
      assert.equal($('service-status').textContent, before.service);
      assert.equal($('package-status').textContent, before.packageStatus);
      assert.equal($('copy-status').textContent, before.copyStatus);
      assert.equal($('package-note').textContent, before.note);
      assert.deepEqual([$('package-build').disabled, $('package-build').textContent], before.build);
      assert.equal($('result-body').childNodes, before.result, 'the result is not redrawn');
      assert.equal($('studies-answer').childNodes, before.studies);
    }
    assert.ok(!calls.some((u) => u.includes('/api/automics')), 'no package request came from a switch');
    assert.deepEqual(grillChecked(page), BROAD);
    assert.deepEqual(page.errors, []);
  } finally {
    page.restore();
  }
});

test('Survival and Causation rows hold a plain question before anything is fetched, and a changed row never touches what is on screen', async () => {
  const calls = [];
  const page = await loadPage(liveService(calls), 'grill-guard');
  const { $ } = page;
  try {
    chooseMode(page, 'nerdy');
    chooseGrill(page, 'claim', 'survival');
    type(page, 'question', 'Has exercise been studied in human muscle?');
    $('ask-form').fire('submit');
    await settle();
    assert.deepEqual(page.errors, []);
    assert.deepEqual(calls, ['/api/studies?q='], 'only the service check ran. No search, study or comparison');
    assert.equal($('needs').hidden, false);
    assert.equal($('needs-title').children[0].textContent, 'Survival needs patients followed over time. Comparing gene readings between groups cannot show that.');
    assert.match($('needs-list').textContent, /You chose \u201CClaim: Survival\u201D\./);
    assert.equal($('needs-worked').hidden, true, 'no worked route fits this question');
    assert.equal($('needs-offer').hidden, false);
    assert.match($('needs-offer').textContent, /^Search topics for: /);
    assert.equal($('needs-continue').textContent, 'Browse topic matches');
    assert.match($('needs-checked').textContent, /Nothing has been measured or checked yet/);
    assert.equal($('step-result').hidden, true);
    const shown = ['needs-title', 'needs-list', 'status'].map((id) => $(id).textContent);

    // Changing the row now changes the row only. The guardrail on screen is the one the question ran with.
    chooseGrill(page, 'claim', 'causation');
    chooseGrill(page, 'organism', 'human');
    assert.deepEqual(['needs-title', 'needs-list', 'status'].map((id) => $(id).textContent), shown);
    assert.equal(calls.length, 1);

    // A new submit reads the rows once more. Causation now holds the same question for a different reason.
    $('ask-form').fire('submit');
    await settle();
    assert.equal($('needs-title').children[0].textContent, 'Cause needs an experiment built to test it. Comparing gene readings between groups cannot show that.');
    assert.match($('needs-list').textContent, /You chose \u201CClaim: Causation\u201D\./);
    assert.equal(calls.length, 1, 'still nothing fetched');

    // Expression lifts nothing: a question whose own words ask about survival is still held.
    chooseGrill(page, 'claim', 'expression');
    type(page, 'question', 'Does EGFR predict survival in lung cancer?');
    $('ask-form').fire('submit');
    await settle();
    assert.equal($('needs').hidden, false);
    assert.match($('needs-title').textContent, /^Survival needs patients followed over time\./);
    assert.ok(!/You chose/.test($('needs-list').textContent), 'the hold came from the question, not from a row');
    assert.equal(calls.length, 1);

    // "I don't know" holds nothing for a plain question.
    chooseGrill(page, 'claim', 'unknown');
    type(page, 'question', 'Has exercise been studied in human muscle?');
    $('ask-form').fire('submit');
    await settle();
    assert.equal($('needs').hidden, true);
    assert.equal(searchRequests(calls).length, 1);
    assert.deepEqual(page.errors, []);
  } finally {
    page.restore();
  }
});

test('Human or Mouse and Tissue or Cell line narrow the search the visitor can see, and a row changed later does not refetch', async () => {
  const calls = [];
  const page = await loadPage(liveService(calls), 'grill-search');
  const { $ } = page;
  try {
    chooseMode(page, 'nerdy');
    chooseGrill(page, 'organism', 'mouse');
    chooseGrill(page, 'context', 'cell_line');
    type(page, 'question', 'Has sleep loss been studied?');
    $('ask-form').fire('submit');
    await settle();
    assert.deepEqual(searchRequests(calls), [{ q: 'sleep loss cell line', organism: 'mouse' }]);
    let answer = $('studies-answer').textContent;
    assert.match(answer, /The search asked the service for mouse studies only\. Check each study's own organism\./);
    assert.match(answer, /The word \u201Ccell line\u201D was added to the search because of your Context answer\./);
    assert.match(answer, /read each study's own sample labels/);
    assert.equal($('terms').value, 'sleep loss', 'the editable search words are the visitor\u2019s own');
    assert.match($('status').textContent, /These are topic matches\. No measurement has been checked yet\./);

    // A later row change updates the row. It neither refetches nor redraws the answer on screen.
    const drawn = $('studies-answer').childNodes;
    const status = $('status').textContent;
    chooseGrill(page, 'organism', 'human');
    chooseGrill(page, 'context', 'tissue');
    assert.equal(searchRequests(calls).length, 1);
    assert.equal($('studies-answer').childNodes, drawn);
    assert.equal($('status').textContent, status);

    // A new submit applies the new rows: Human and Tissue.
    $('ask-form').fire('submit');
    await settle();
    assert.deepEqual(searchRequests(calls).at(-1), { q: 'sleep loss tissue', organism: 'human' });
    answer = $('studies-answer').textContent;
    assert.match(answer, /asked the service for human studies only/);
    assert.match(answer, /The word \u201Ctissue\u201D was added/);

    // A word the visitor already typed is not added twice, and the broad answers add nothing.
    type(page, 'question', 'Has sleep loss in tissue been studied?');
    $('ask-form').fire('submit');
    await settle();
    assert.deepEqual(searchRequests(calls).at(-1), { q: 'sleep loss tissue', organism: 'human' });
    assert.ok(!/was added to the search/.test($('studies-answer').textContent));
    chooseGrill(page, 'organism', 'unknown');
    chooseGrill(page, 'context', 'unknown');
    $('ask-form').fire('submit');
    await settle();
    assert.deepEqual(searchRequests(calls).at(-1), { q: 'sleep loss tissue' });
    assert.deepEqual(page.errors, []);
  } finally {
    page.restore();
  }
});

test('the rows never stand in the way of the saved route, the worked kidney comparison or a typed study ID', async () => {
  const calls = [];
  const page = await loadPage(liveService(calls), 'grill-direct');
  const { $ } = page;
  try {
    chooseMode(page, 'nerdy');
    chooseGrill(page, 'organism', 'mouse');
    chooseGrill(page, 'context', 'cell_line');
    chooseGrill(page, 'claim', 'survival');
    // The saved lung walkthrough is a plain link, whatever the rows say.
    const lung = html.match(/<a [^>]*href="lung\.html"[^>]*>/);
    assert.ok(lung);
    // The worked kidney example goes straight to the real comparison with no hold.
    page.doc.querySelectorAll('[data-example]').find((b) => b.dataset.example === 'kidney').fire('click');
    await settle();
    assert.equal($('needs').hidden, true);
    assert.deepEqual(calls.filter((u) => u !== '/api/studies?q=').map((u) => u.split('?')[0]), ['/api/study', '/api/probes', '/api/compare']);
    assert.ok(calls.some((u) => u.includes('accession=GDS507')));
    assert.equal(searchRequests(calls).length, 0, 'no topic search, so no organism or context word');
    assert.match($('result-body').textContent, /In this study, samples in the \u201Ctumor\u201D group had higher average EGLN3 readings/);

    // The typed cause or survival question still opens the scope check before the worked route.
    submitQuestion(page, CAUSE_OR_SURVIVAL);
    await settle();
    assert.equal($('needs-worked').hidden, false);
    assert.equal($('needs-worked').children[0].textContent, 'See what the study measured');
    const before = calls.length;
    $('needs-worked').fire('click');
    await settle();
    const added = calls.slice(before).map((u) => u.split('?')[0]);
    assert.deepEqual(added, ['/api/study', '/api/probes', '/api/compare']);
    assert.equal(searchRequests(calls).length, 0);
    assert.match($('result-body').textContent, /Answered here as: How does EGLN3 activity differ between kidney tumours and nearby normal tissue\?/);

    // A study ID typed by the visitor opens that study directly, with no search.
    chooseGrill(page, 'claim', 'unknown');
    type(page, 'question', 'Has kidney cancer been studied?');
    $('ask-form').fire('submit');
    await settle();
    const requests = searchRequests(calls);
    assert.deepEqual(requests.at(-1), { q: 'kidney cancer cell line', organism: 'mouse' });
    const opened = calls.length;
    type(page, 'accession', 'gds507');
    $('terms-form').fire('submit');
    await settle();
    assert.deepEqual(calls.slice(opened), ['/api/study?accession=GDS507']);
    assert.equal(page.$('step-study').hidden, false);
    assert.equal($('step-study-title').textContent, 'Renal clear cell carcinoma (synthetic fixture)');
    assert.deepEqual(page.errors, []);
  } finally {
    page.restore();
  }
});

test('a flagged question with no worked route offers a topic search, and nothing is a result until a comparison is current', async () => {
  const calls = [];
  const slow = gatedSearchService(calls);
  // The synthetic comparison names EGLN3. Here the visitor's gene is EGFR, so the reply echoes the gene asked for.
  const echoGene = async (url) => {
    const r = await slow.fetch(url);
    if (!url.startsWith('/api/compare?')) return r;
    const body = JSON.parse(await r.text());
    body.gene = new URLSearchParams(url.split('?')[1]).get('gene');
    return reply(200, body);
  };
  const page = await loadPage(echoGene, 'topic-search');
  const { $ } = page;
  const asked = 'Are there data showing whether EGFR predicts survival in lung cancer?';
  const narrower = 'How does EGFR activity differ between groups in studies of lung cancer?';
  try {
    type(page, 'question', asked);
    $('ask-form').fire('submit');
    await settle();
    assert.equal($('needs-worked').hidden, true, 'no worked route fits, so no direct route is offered');
    assert.equal($('needs-offer').hidden, false);
    assert.equal($('needs-offer').textContent, `Search topics for: ${narrower}`);
    assert.equal($('needs-narrow').hidden, false);
    assert.equal($('narrow-label').textContent, 'A narrower question to search topics for. Nothing has been checked:');
    assert.equal($('narrow-question').textContent, narrower);
    assert.match($('needs-checked').textContent, /Nothing has been measured or checked yet/);
    // The old label read as a way to answer. It is gone from the page, the script and the live text.
    assert.ok(!/Ask instead/i.test(`${html} ${$('needs').textContent}`));
    assert.ok(!/Ask instead/i.test(readFileSync(new URL('../js/explore.js', import.meta.url), 'utf8')));

    // The search is on its way. The page says so, and shows no result of any kind.
    $('needs-offer').fire('click');
    await settle();
    assert.match($('status').textContent, /^Searching for studies about \u201Clung cancer\u201D\u2026 A search is not an answer\.$/);
    assert.match($('studies-answer').textContent, /A search is not an answer\./);
    assert.equal($('needs-after').hidden, false);
    assert.match($('needs-after').textContent, /^Topic matches for \u201CHow does EGFR activity differ between groups in studies of lung cancer\?\u201D\. Measurements are still unchecked\./);
    assert.ok(!/now answering a narrower question/.test($('needs-after').textContent));
    assert.equal($('step-result').hidden, true);
    assert.equal($('result-body').textContent, '');

    // The topic matches arrive. They are still not a result.
    slow.release();
    await settle();
    assert.match($('studies-answer').textContent, /Topic matches only\. No measurement has been checked yet\./);
    assert.match($('status').textContent, /These are topic matches\. No measurement has been checked yet\./);
    assert.match($('needs-after').textContent, /Matching topic words does not show that any study can answer the part about survival\./);
    assert.equal($('step-result').hidden, true);
    assert.equal($('result-body').textContent, '');
    assert.ok(!calls.some((u) => /^\/api\/(study|probes|compare)\?/.test(u)), 'no study, gene lookup or comparison yet');
    assert.deepEqual(searchRequests(calls), [{ q: 'lung cancer' }]);

    // Opening a study is still not a comparison.
    findIn($('study-list'), 'Choose this study').fire('click');
    await settle();
    assert.equal($('step-study').hidden, false);
    assert.match($('needs-after').textContent, /^A study is open, but no comparison of the current gene and groups has been made for \u201CHow does EGFR activity differ between groups in studies of lung cancer\?\u201D\. This is not a result yet\.$/);
    assert.equal($('step-result').hidden, true);
    assert.equal($('result-body').textContent, '');

    // Only a finished comparison of the current study, gene, probe and groups is called an answer.
    $('group-a').value = 'GDS507_2';
    $('group-a').fire('change');
    $('group-b').value = 'GDS507_1';
    $('group-b').fire('change');
    await settle();
    assert.deepEqual(page.errors, []);
    assert.match($('needs-after').textContent, /^This page is now answering a narrower question: \u201CHow does EGFR activity differ between groups in studies of lung cancer\?\u201D\. Your own question is kept above\.$/);
    assert.equal($('step-studies').hidden, false, 'the earlier matches are still available');
    assert.equal($('step-studies').parentElement, $('result-search'));
    assert.equal($('result-search').open, false, 'the matches do not precede the finding');
    assert.match($('result-body').textContent, new RegExp(`You asked: ${asked.replace('?', '\\?')}`));
    assert.match($('result-body').textContent, /Answered here as: How does EGFR activity differ between groups in studies of lung cancer\?/);

    // Change the gene and the comparison is gone, and so is every sentence and figure drawn from it.
    type(page, 'gene', 'VEGFA');
    assert.match($('needs-after').textContent, /^A study is open, but no comparison/);
    assert.equal($('step-result').hidden, true);
    assert.equal($('result-body').textContent, '');
    assert.equal($('step-studies').parentElement, $('studies-home'));
    assert.ok(!/Showing/.test($('status').textContent));
  } finally {
    slow.release();
    page.restore();
  }
});

test('the package button follows the comparison and the Grill Me answers that comparison ran with', async () => {
  const page = await loadPage(liveService([]), 'package-gate');
  const { $ } = page;
  try {
    assert.equal($('step-package').hidden, true, 'no package area before a comparison');
    assert.equal($('package-build').disabled, true);
    page.doc.querySelectorAll('[data-example]').find((b) => b.dataset.example === 'kidney').fire('click');
    await settle();
    assert.equal($('step-package').hidden, false);
    assert.equal($('package-build').disabled, false);
    assert.equal($('package-build').textContent, 'Build the checked Automics package');
    assert.equal($('package-note').textContent, '');
    const status = $('status').textContent;
    const result = $('result-body').childNodes;

    // The result ran with broad answers. A row changed afterwards withdraws the offer, not the result.
    chooseMode(page, 'nerdy');
    chooseGrill(page, 'claim', 'survival');
    assert.equal($('package-build').disabled, true);
    assert.match($('package-note').textContent, /Your Grill Me answers changed after this result ran\./);
    assert.equal($('status').textContent, status, 'the page status line is not touched');
    assert.equal($('result-body').childNodes, result);
    chooseGrill(page, 'claim', 'unknown');
    assert.equal($('package-build').disabled, false);
    assert.equal($('package-note').textContent, '');

    // The package and copy messages have their own live regions, apart from the page status line.
    for (const id of ['status', 'package-status', 'copy-status']) assert.equal(page.$(id).attributes.role, 'status', id);
    assert.deepEqual(page.doc.querySelectorAll('[aria-live]').map((n) => n.id).sort(), ['copy-status', 'package-status', 'status']);
    assert.deepEqual(page.errors, []);
  } finally {
    page.restore();
  }
});

test('the copy buttons copy the fixed command beside them, say so in their own live region and leave the page status alone', async () => {
  const written = [];
  const original = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
  Object.defineProperty(globalThis, 'navigator', { value: { clipboard: { writeText: async (text) => { written.push(text); } } }, configurable: true, writable: true });
  const calls = [];
  const page = await loadPage(liveService(calls), 'copy-buttons');
  const { $ } = page;
  const command = (id) => html.match(new RegExp(`<code id="${id}">([^<]*)</code>`))[1];
  try {
    const buttons = page.doc.querySelectorAll('[data-copy]');
    assert.deepEqual(buttons.map((b) => b.dataset.copy), ['cli-nerdy', 'cli-daily']);
    assert.match(command('cli-nerdy'), /skills\/automics-nerdy\/SKILL\.md/);
    assert.match(command('cli-daily'), /skills\/automics-daily\/SKILL\.md/);
    for (const id of ['cli-nerdy', 'cli-daily']) assert.ok(!/GDS\d|GSM\d|EGLN3|probe/i.test(command(id)), 'no study value is typed into a command');
    for (const button of buttons) {
      $(button.dataset.copy).textContent = command(button.dataset.copy);
      button.fire('click');
      await wait(80);
      assert.equal(written.at(-1), command(button.dataset.copy));
      assert.match($('copy-status').textContent, /^Command copied\./);
      assert.equal($('status').textContent, '');
      assert.equal($('package-status').textContent, '');
    }
    assert.equal(written.length, 2);
    assert.deepEqual(calls, ['/api/studies?q='], 'copying asks the service for nothing');

    // A blocked clipboard selects the command and says so, in the same copy region.
    let selected = null;
    page.doc.createRange = () => ({ selectNodeContents(node) { selected = node; } });
    globalThis.window.getSelection = () => ({ removeAllRanges() {}, addRange() {} });
    globalThis.navigator.clipboard.writeText = async () => { throw new Error('blocked'); };
    buttons[1].fire('click');
    await wait(80);
    assert.equal(selected, $('cli-daily'));
    assert.match($('copy-status').textContent, /^Copying was blocked\. The command is selected\./);
    assert.deepEqual(page.errors, []);
  } finally {
    if (original) Object.defineProperty(globalThis, 'navigator', original);
    else delete globalThis.navigator;
    page.restore();
  }
});
