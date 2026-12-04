import { describeDataError, loadVerifiedSubset } from './data.js';
import { SELECTED_FILE, evaluateEvidence } from './checker.js';
import { EXAMPLES, buildExample } from './examples.js';
import { renderPlotSvg } from './plot.js';

const $ = (id) => document.getElementById(id);
const fmt = (n) => n.toLocaleString('en-US');

// ---------- the real case ----------
// The selected file lists starting places only. The sentence below the answer is
// the checker's own result for that file.

function renderRealResult() {
  $('limit').textContent = evaluateEvidence(SELECTED_FILE).title;
}

// ---------- data-dependent parts, shown only after the checksum passes ----------

function renderSubset(subset) {
  $('count').textContent = String(subset.count);
  $('plot').innerHTML = renderPlotSvg(subset.rows);

  const body = $('table-body');
  body.replaceChildren(
    ...subset.rows.map((row, i) => {
      const tr = document.createElement('tr');
      for (const value of [i + 1, fmt(row.position), String(row.score)]) {
        const td = document.createElement('td');
        td.className = 'num-col';
        td.textContent = String(value);
        tr.append(td);
      }
      return tr;
    }),
  );

  $('file-status').hidden = true;
  $('file-body').hidden = false;
  $('return-count').textContent = `${subset.count} `;
  $('table-status').hidden = true;
  $('table-wrap').hidden = false;
  $('integrity-note').textContent = `Its checksum matched before anything was shown (SHA-256 ${subset.digest.slice(0, 12)}…).`;
}

function renderLoadError(error) {
  const message = describeDataError(error);
  for (const id of ['file-status', 'table-status']) {
    const el = $(id);
    el.textContent = message;
    el.classList.add('error');
    el.setAttribute('role', 'alert');
    el.hidden = false;
  }
  $('file-body').hidden = true;
  $('table-wrap').hidden = true;
  $('integrity-note').textContent = 'Its checksum was not confirmed, so no numbers are shown.';
}

// ---------- hypothetical examples (never touch the real case) ----------

function setupExamples() {
  const fieldset = $('example-choices');
  EXAMPLES.forEach((example) => {
    const id = `example-${example.id}`;
    const label = document.createElement('label');
    label.className = 'choice';
    label.htmlFor = id;
    const input = document.createElement('input');
    input.type = 'radio';
    input.name = 'example';
    input.id = id;
    input.value = example.id;
    input.addEventListener('change', () => showExample(example.id));
    label.append(input, ' ', example.label);
    fieldset.append(label);
  });
}

// The live region (#example-result) is always mounted and never hidden, so screen
// readers announce the first choice. Only its text changes.
function countsLine(input, result) {
  if (input === null || input === undefined) return '';
  const c = result.counts;
  const parts = [
    `Records in this file: ${c.records}.`,
    `Used: ${c.usable}.`,
    `Left out: ${c.unusable}.`,
  ];
  if (result.checkedHere) parts.push(`Qualifying matches: ${c.matched}.`);
  return parts.join(' ');
}

// The decisive comparison for the two side-by-side made-up records. Only these two
// example IDs get a line; every other example hides it.
const SAME_COPY_LINE = {
  'different-copies': 'Same RNA copy? No.',
  'cap-aware-match': 'Same RNA copy? Yes.',
};

function showExample(id) {
  const example = EXAMPLES.find((e) => e.id === id);
  const input = buildExample(id);
  const result = evaluateEvidence(input, { hypothetical: true });
  $('ex-placeholder').textContent = '';
  $('ex-title').textContent = result.title;
  const sameCopy = SAME_COPY_LINE[id] ?? '';
  $('ex-same-copy').textContent = sameCopy;
  $('ex-same-copy').hidden = sameCopy === '';
  $('ex-summary').textContent = example.summary;
  $('ex-suitability').textContent = result.suitability;
  $('ex-finding').textContent = result.finding;
  $('ex-counts').textContent = countsLine(input, result);
  $('ex-records').textContent = input === null ? 'No file is open.' : JSON.stringify(input, null, 2);
  $('ex-records-wrap').hidden = false;
  // Keep the list of examples in step with the side-by-side buttons.
  const radio = $(`example-${id}`);
  if (radio) radio.checked = true;
}

// The two side-by-side records are the made-up examples "different-copies" and
// "cap-aware-match". The buttons only choose an example. They never touch the real case.
// The verdict sits below both records, so each button brings it into view and moves focus to
// it. A second button offers the other record, so the contrast is easy to repeat.
const DEMOS = {
  'different-copies': { name: 'record A', other: 'cap-aware-match' },
  'cap-aware-match': { name: 'record B', other: 'different-copies' },
};

function showDemo(id) {
  showExample(id);
  const other = DEMOS[id].other;
  const again = $('demo-again');
  $('demo-other').textContent = `Now show the checker's response to ${DEMOS[other].name}`;
  $('demo-other').onclick = () => showDemo(other);
  again.hidden = false;
  const verdict = $('example-result');
  verdict.focus({ preventScroll: true });
  verdict.scrollIntoView({ block: 'start' });
}

function setupDemo() {
  $('demo-different').addEventListener('click', () => showDemo('different-copies'));
  $('demo-same').addEventListener('click', () => showDemo('cap-aware-match'));
}

// ---------- views: the start screen and three sections, one shown at a time ----------
// Actions are ordinary links to #find, #know and #whatif. The address bar and the
// browser's Back button follow along. Showing a view only toggles `hidden`. It never
// changes the real result or the checker.

const VIEWS = ['start', 'find', 'know', 'whatif'];
const HEADINGS = { start: 'question', find: 'panel-find-title', know: 'panel-know-title', whatif: 'panel-whatif-title' };

function currentView() {
  const name = window.location.hash.slice(1);
  return VIEWS.includes(name) ? name : 'start';
}

// The link that was used hides with its view, so focus moves to the new view's heading.
function showView(name, { moveFocus }) {
  for (const view of VIEWS) $(`panel-${view}`).hidden = view !== name;
  if (moveFocus) {
    window.scrollTo(0, 0);
    $(HEADINGS[name]).focus({ preventScroll: true });
  }
}

function setupViews() {
  showView(currentView(), { moveFocus: false });
  window.addEventListener('hashchange', () => {
    // Other fragments, such as the skip link's #main, leave the current view alone.
    const name = window.location.hash.slice(1);
    if (name !== '' && !VIEWS.includes(name)) return;
    showView(currentView(), { moveFocus: true });
  });
}

// ---------- start ----------

async function main() {
  setupViews();
  renderRealResult();
  setupExamples();
  setupDemo();
  try {
    renderSubset(await loadVerifiedSubset());
  } catch (error) {
    renderLoadError(error);
  }
}

main();
