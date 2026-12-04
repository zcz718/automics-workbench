// The study explorer: the main page. It only draws state from controller.js.
// Daily and Nerdy are both drawn from the same state. The switch toggles a body attribute
// and CSS shows the matching parts, so changing mode never redraws or refetches anything.
//
// Every section draws all of its states, including the idle one before anything is chosen.
// A section never reads data that only exists once its request has finished.

import { ApiError, createApi } from './api.js';
import { compareIsCurrent, createController, designWasChanged, needsHold } from './controller.js';
import {
  MAX_DOTS, allowedGroups, describeComparison, describeError, describeFigure, describeSlide, dotSummary,
  figureGeometry, formatValue, hasComparablePair, hasPairingFactor, statusText, truncate,
} from './present.js';
import { installLegacyBridge } from './legacy-bridge.js';
import { mountGrill } from './grill-window.js';
import { alternativeRouteFor, isFeaturedQuestion, legacyRedirect, workedRouteFor } from './query.js';


const $ = (id) => document.getElementById(id);
// The SVG namespace is an identifier, not an address the page requests.
const SVG_NS = 'http://www.w3.org/2000/svg';

function el(tag, options = {}, children = []) {
  const node = document.createElement(tag);
  if (options.class) node.className = options.class;
  if (options.text !== undefined) node.textContent = options.text;
  for (const [k, v] of Object.entries(options.attrs || {})) node.setAttribute(k, v);
  for (const child of [].concat(children)) if (child) node.append(child);
  return node;
}

function svg(tag, attrs = {}) {
  const node = document.createElementNS(SVG_NS, tag);
  for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, String(v));
  return node;
}

// Only links that passed safeHref in api.js reach here. They always open in a new tab.
function sourceLink(href, label) {
  if (!href) return null;
  const a = el('a', { text: label, attrs: { href, target: '_blank', rel: 'noopener noreferrer' } });
  a.append(el('span', { class: 'visually-hidden', text: ' (opens in a new tab)' }));
  return a;
}

function nerdy(children, tag = 'div') {
  return el(tag, { class: 'nerdy-only' }, children);
}
function daily(children, tag = 'div') {
  return el(tag, { class: 'daily-only' }, children);
}

function facts(pairs) {
  const dl = el('dl', { class: 'facts tech-facts' });
  for (const [term, value] of pairs) {
    if (value === null || value === undefined || value === '') continue;
    dl.append(el('dt', { text: term }));
    const dd = el('dd');
    if (value instanceof Node) dd.append(value);
    else dd.textContent = String(value);
    dl.append(dd);
  }
  return dl;
}

function code(text) {
  return el('code', { text });
}

const plural = (n, one, many = `${one}s`) => (n === 1 ? one : many);

// Ends a short reason with a full stop, unless it already ends with punctuation.
const sentence = (text) => (/[.!?]$/.test(text) ? text : `${text}.`);

// ---------- errors ----------

function errorBox(error, what, retryKind) {
  const info = describeError(error, what);
  const box = el('div', { class: 'problem', attrs: { role: 'group', 'aria-label': info.title } }, [
    el('p', { class: 'problem-title', text: info.title }),
    nerdy([
      el('p', { text: info.body }),
      el('p', { class: 'problem-note', text: info.note }),
      el('p', { class: 'tech', text: `Error kind: ${info.kind}${info.code ? `. Code: ${info.code}` : ''}${info.status ? `. HTTP status: ${info.status}` : ''}.` }),
    ]),
  ]);
  if (retryKind && info.kind !== 'no-service') {
    const button = el('button', { class: 'button', text: 'Try again', attrs: { type: 'button' } });
    button.addEventListener('click', () => controller.retry(retryKind));
    box.append(button);
  }
  box.append(daily(el('details', { class: 'result-disclosure' }, [
    el('summary', { text: 'Details' }),
    el('p', { text: info.body }),
  ])));
  return box;
}

// ---------- the paper ----------

// The paper the service retrieved for a study. Shown in Daily and in Nerdy, from the reply
// already in hand, so switching modes fetches nothing. Kept apart from the calculated result.
function paperContext(data, kind) {
  const pub = data.publication;
  const papers = data.papers || [];
  const section = el('section', { class: `paper-context paper-${kind}`, attrs: { 'aria-label': 'The paper linked to this study' } });
  section.append(el('h3', { text: 'The paper linked to this study' }));
  const href = pub?.url || data.paperUrl;
  if (pub && pub.status !== 'unavailable') {
    section.append(el('p', { class: 'paper-title' }, href ? sourceLink(href, pub.title) : document.createTextNode(pub.title)));
    const meta = [pub.source, pub.year].filter(Boolean).join(', ');
    if (meta) section.append(el('p', { class: 'muted paper-meta', text: meta }));
    if (pub.excerpt) {
      const quote = el('blockquote', { class: 'excerpt' }, [
        el('p', { text: `\u201C${pub.excerpt}\u201D` }),
      ]);
      section.append(quote);
      section.append(el('p', { class: 'muted excerpt-source', text:
        `From the abstract${pub.excerptSection ? `, \u201C${pub.excerptSection.toLowerCase()}\u201D part` : ''}. The authors wrote it. It was retrieved from PubMed.` }));
    } else if (pub.status === 'no_abstract') {
      section.append(el('p', { class: 'muted', text: 'PubMed has no abstract for this paper, so only its title is shown.' }));
    } else {
      section.append(el('p', { class: 'muted', text: 'The abstract could not be quoted here. Open the paper to read it.' }));
    }
    section.append(el('p', { class: 'muted', text: 'The title and excerpt come from PubMed. This page has not read the full paper.' }));
  } else {
    section.append(el('p', { text: 'The paper\u2019s title and abstract are not available here. The measurements below do not depend on them.' }));
    if (href) section.append(el('p', {}, sourceLink(href, 'Open the linked paper')));
    else section.append(el('p', { class: 'muted', text: 'The study record links no paper. That says nothing about the biology.' }));
  }
  if (papers.length > 1) {
    section.append(el('p', { class: 'muted', text:
      `This study links ${papers.length} papers. Only the first is shown, and the record does not say which paper reports which measurement.` }));
  }
  const other = papers.filter((p) => p.pmid !== pub?.pmid);
  const unverified = data.unverifiedPapers || [];
  const list = (items) => {
    const ul = el('ul', { class: 'source-links' });
    for (const p of items) {
      const link = sourceLink(p.url, `PMID ${p.pmid}`);
      ul.append(el('li', {}, link || document.createTextNode(`PMID ${p.pmid}`)));
    }
    return ul;
  };
  const detail = [];
  if (pub?.pmid) detail.push(el('p', { class: 'tech' }, [document.createTextNode('Shown above: PMID '), code(pub.pmid)]));
  if (other.length) detail.push(el('p', { class: 'tech', text: 'Other linked papers:' }), list(other));
  if (unverified.length) detail.push(el('p', { class: 'tech', text: 'Linked by only one of the two sources, so not confirmed:' }), list(unverified));
  if (pub?.message) detail.push(el('p', { class: 'tech', text: `Service message: ${pub.message}` }));
  if (detail.length) section.append(nerdy(detail));
  return section;
}

// The paper context is closed by default in both views. Its content stays in the DOM.
function paperDisclosure(data, kind, label = 'Paper context', extra = []) {
  return el('details', { class: 'paper-disclosure' }, [el('summary', { text: label }), ...extra, paperContext(data, kind)]);
}

// ---------- sections ----------

// Each section is redrawn only when the objects it depends on change. Unchanged sections
// keep their DOM, so focus and scroll position survive unrelated updates.
const drawn = {};
function changed(key, deps) {
  const prev = drawn[key];
  if (prev && prev.length === deps.length && prev.every((d, i) => d === deps[i])) return false;
  drawn[key] = deps;
  return true;
}

function syncValue(id, value) {
  const input = $(id);
  if (input.value !== value) input.value = value;
}

function renderNeeds(state) {
  const box = $('needs');
  const hold = needsHold(state);
  const needs = state.interpretation?.needs || [];
  box.hidden = needs.length === 0;
  // The wording after the buttons depends on whether a comparison for the current study, gene,
  // probe and groups exists, so those are part of the redraw key.
  const answered = compareIsCurrent(state) && state.study.status === 'done';
  const pending = [state.search.status, state.study.status, state.probes.status, state.compare.status];
  if (!changed('needs', [state.interpretation, hold, state.narrowed, answered, ...pending])) return;
  if (needs.length === 0) return;
  const labels = needs.map((n) => n.label);
  // One brief, scoped reason. The longer explanation is in the "Why" disclosure.
  const shorts = needs.map((n, i) => {
    const s = n.short || n.label;
    return i === 0 ? s : s[0].toLowerCase() + s.slice(1);
  });
  const verdict = needs.length === 1 ? 'cannot show that' : needs.length === 2 ? 'can show neither' : 'can show none of these';
  // Nerdy keeps the full reason. Daily shows one case-specific limit, in the same heading.
  const fullReason = `${shorts.join('; ')}. Comparing gene readings between groups ${verdict}.`;
  const LIMIT_VERBS = { survival: 'predict survival', causality: 'show cause' };
  const verbs = needs.map((n) => LIMIT_VERBS[n.kind]);
  const dailyLimit = verbs.every(Boolean)
    ? `Gene readings alone can’t ${verbs.join(' or ')}.`
    : needs.length === 1 ? sentence(needs[0].short || needs[0].label) : 'This question needs more than gene readings.';
  $('needs-title').replaceChildren(
    nerdy(document.createTextNode(fullReason), 'span'),
    document.createTextNode(' '),
    daily(document.createTextNode(dailyLimit), 'span'),
  );
  $('needs-list').replaceChildren(...needs.map((n) => el('li', { text: n.source === 'choice' ? `You chose \u201CClaim: ${n.label === 'cause' ? 'Causation' : 'Survival'}\u201D. ${n.message}` : n.message })));
  const offer = state.interpretation.offer;
  // A known worked route gives a direct way in to one real comparison. Otherwise the narrower
  // question leads to a topic search, as before.
  const route = workedRouteFor(state.interpretation) || alternativeRouteFor(state.interpretation);
  const named = state.interpretation.accession || state.interpretation.series;
  const different = Boolean(route && named && named !== route.accession);
  const worked = $('needs-worked');
  worked.hidden = !route || !hold;
  worked.replaceChildren(...(route ? [
    daily(document.createTextNode(different ? 'See what a different study measured' : 'See what the study measured'), 'span'),
    document.createTextNode(' '),
    nerdy(document.createTextNode(`${different ? 'Open a different study instead' : 'Open the worked comparison'}: ${route.gene} in real study ${route.accession}`), 'span'),
  ] : []));
  const offerButton = $('needs-offer');
  offerButton.hidden = !offer || !hold || Boolean(route);
  // This button starts a topic search. It does not answer the narrower question.
  offerButton.textContent = offer ? `Search topics for: ${offer}` : '';
  $('needs-narrow').hidden = !hold || !(route || offer);
  $('narrow-question').textContent = route ? route.narrower : offer;
  $('narrow-label').textContent = route
    ? 'A narrower question the data can address:'
    : 'A narrower question to search topics for. Nothing has been checked:';
  const browse = named
    ? `The last button opens the study or series you named, ${named}, and does not browse by keyword.`
    : 'Browse topic matches searches topic words only.';
  $('narrow-hint').textContent = route
    ? `${different ? `Your question names ${named}. This narrower question uses a different study, ${route.accession}, and does not look at ${named}. ` : ''}The worked comparison opens real published study ${route.accession} and compares ${route.gene} between its two groups, kidney tumour (RCC) and normal tissue. The numbers come from the study's deposited data. ${browse} A suitable study, gene and groups still have to be chosen and checked before topic matches say anything about a result.`
    : `${named ? `Your question names ${named}, and that study stays the one opened. ` : ''}This asks only how active a gene is in groups of samples. ${browse} A suitable study, gene and groups still have to be chosen and checked before topic matches say anything about a result.`;
  $('needs-continue').hidden = !hold;
  // A button that opens a source the visitor named says so. "Browse topic matches" is for keyword browsing only.
  $('needs-continue').textContent = !named ? 'Browse topic matches'
    : state.interpretation.series && !state.interpretation.accession
      ? `Search for datasets from the named series ${named}`
      : `Open the named study ${named}`;
  const checkedBox = $('needs-checked');
  if (hold) {
    const extra = named ? 'The last button opens the source you named.' : 'Browse topic matches only searches topic words.';
    checkedBox.replaceChildren(document.createTextNode('Nothing has been measured or checked yet.'), nerdy(document.createTextNode(` ${extra}`), 'span'));
  } else {
    checkedBox.replaceChildren();
  }
  const after = $('needs-after');
  after.hidden = hold;
  if (hold) {
    after.textContent = '';
    return;
  }
  const checking = pending.slice(1).some((s) => s === 'loading');
  let text;
  if (state.narrowed && answered) {
    // Only a comparison made for the current study, gene, probe and groups counts as an answer.
    text = `This page is now answering a narrower question: \u201C${state.narrowed}\u201D. Your own question is kept above.`;
  } else if (state.narrowed && state.study.status === 'error') {
    text = `The study for the narrower question \u201C${state.narrowed}\u201D could not be opened. This is not a result.`;
  } else if (state.narrowed && checking) {
    text = `Looking up a measurement for the narrower question \u201C${state.narrowed}\u201D. This is not a result yet.`;
  } else if (state.narrowed && state.study.status === 'done') {
    text = `A study is open, but no comparison of the current gene and groups has been made for \u201C${state.narrowed}\u201D. This is not a result yet.`;
  } else if (state.narrowed) {
    text = `Topic matches for \u201C${state.narrowed}\u201D. Measurements are still unchecked. Matching topic words does not show that any study can answer the part about ${labels.join(' and ')}.`;
  } else {
    text = `Showing topic matches only. Measurements are still unchecked. Matching topic words does not show that any of them can answer the part about ${labels.join(' and ')}.`;
  }
  after.textContent = text;
}

function studyCard(study, index) {
  const titleId = `study-title-${index}`;
  const li = el('li', { class: 'study' });
  const supported = study.analysisSupported !== false;
  const titleParts = [
    daily(document.createTextNode(truncate(study.title, 140)), 'span'),
    nerdy(document.createTextNode(study.title), 'span'),
  ];
  // For a supported study the title is the choose button. An unsupported title stays plain text.
  let heading;
  if (supported) {
    const choose = el('button', { class: 'study-row', attrs: { type: 'button' } }, [
      el('span', { class: 'visually-hidden', text: 'Choose this study: ' }),
      ...titleParts,
    ]);
    choose.addEventListener('click', () => {
      focusAfter = 'step-study-title';
      controller.chooseStudy(study.accession);
    });
    heading = el('h3', { class: 'study-title', attrs: { id: titleId } }, [choose]);
  } else {
    heading = el('h3', { class: 'study-title', attrs: { id: titleId } }, titleParts);
  }
  li.append(heading);
  const meta = [study.organism, study.sampleCount !== null ? `${study.sampleCount} samples` : '', study.accession].filter(Boolean).join(', ');
  if (meta) li.append(el('p', { class: 'study-meta', text: meta }));
  if (!supported) {
    // The service says it cannot compare values here. The paper stays reachable in the details.
    li.append(el('p', { class: 'muted', text: `Values cannot be compared in this study here. ${study.unsupportedReason || 'Its measurements are not in a form this page can compare.'}` }));
  }
  // Summary, paper and record links, and the Nerdy identifiers: one closed disclosure per study.
  const details = [];
  details.push(nerdy(el('p', { class: 'tech' }, [
    document.createTextNode('Dataset ID '), code(study.accession),
    document.createTextNode(`${study.seriesAccession ? `. Series ${study.seriesAccession}` : ''}${study.platform ? `. Platform ${study.platform}` : ''}${study.assay ? `. ${study.assay}` : ''}.`),
  ])));
  if (study.summary) {
    details.push(nerdy(el('p', { class: 'study-summary', text: study.summary })));
    details.push(daily(el('p', { class: 'study-summary', text: truncate(study.summary, 180) })));
  }
  const links = el('p', { class: 'study-links' });
  const paper = sourceLink(study.paperUrl, 'Paper');
  const page = sourceLink(study.studyUrl, 'Study record');
  if (paper) links.append(paper);
  else links.append(el('span', { class: 'muted', text: 'No paper linked in the record' }));
  if (page) links.append(page);
  details.push(links);
  li.append(el('details', { class: 'study-details' }, [el('summary', { text: 'Study details' }), ...details]));
  return li;
}


const OMIT_WORDS = { noPaper: 'no linked paper', notCuratedDataset: 'not a curated dataset', unreadable: 'unreadable record' };

function renderStudies(state) {
  const { search } = state;
  $('step-studies').hidden = search.status === 'idle';
  if (!changed('studies', [search, state.interpretation, state.searchContext])) return;
  $('step-studies-title').textContent = 'Has this been studied?';
  const answer = $('studies-answer');
  const list = $('study-list');
  list.replaceChildren();
  if (search.status === 'idle') {
    answer.replaceChildren();
    return;
  }
  if (search.status === 'loading') {
    answer.replaceChildren(
      daily(el('p', { class: 'muted', text: 'Looking for studies…' })),
      nerdy(el('p', { class: 'muted', text: `Searching published datasets for \u201C${search.query}\u201D\u2026 A search is not an answer.` })),
    );
    return;
  }
  if (search.status === 'error') {
    answer.replaceChildren(errorBox(search.error, 'search', 'search'));
    return;
  }
  const { series, info } = search;
  // A series ID cannot be opened directly. Only datasets that list it as their series are shown.
  const shown = series ? search.studies.filter((s) => (s.seriesAccession || '').toUpperCase() === series) : search.studies;
  const hiddenBySeries = search.studies.length - shown.length;
  const n = shown.length;
  const parts = [];
  const omittedTotal = info ? Object.values(info.omitted).reduce((x, y) => x + y, 0) : 0;
  const fetched = search.studies.length + search.skipped + omittedTotal;
  const truncated = Boolean(info && (info.refine || (info.total !== null && info.total > fetched)));
  // Catalogue omissions and skipped records. They sit in "About this list" when there is a list.
  const scopeNotes = [];
  if (series) {
    scopeNotes.push(el('p', { class: 'muted', text: `${series} is a series ID. This page opens curated datasets (GDS IDs), so it searched for datasets made from that series.` }));
  }
  if (hiddenBySeries > 0) {
    scopeNotes.push(el('p', { class: 'muted', text: `${hiddenBySeries} other result${hiddenBySeries === 1 ? '' : 's'} did not list ${series} as ${hiddenBySeries === 1 ? 'its' : 'their'} series and ${hiddenBySeries === 1 ? 'is' : 'are'} not shown.` }));
  }
  if (omittedTotal > 0) {
    const why = Object.entries(info.omitted).filter(([, v]) => v > 0).map(([k, v]) => `${v} ${OMIT_WORDS[k] || k}`).join(', ');
    scopeNotes.push(el('p', { class: 'muted', text: `${omittedTotal} more match${omittedTotal === 1 ? ' was' : 'es were'} left out: ${why}.` }));
  }
  if (search.skipped) {
    scopeNotes.push(el('p', { class: 'muted', text: `${search.skipped} result${search.skipped === 1 ? ' was' : 's were'} left out because the record could not be read.` }));
  }
  const title = $('step-studies-title');
  if (n === 0) {
    title.replaceChildren(
      daily(document.createTextNode(series ? `No matching studies for ${series}` : 'No matching studies found'), 'span'),
      nerdy(document.createTextNode(series ? `No curated dataset from ${series} found` : 'No published dataset found'), 'span'),
    );
    parts.push(el('p', { class: 'answer-line nerdy-only', text: series
      ? `No curated dataset built from ${series} came back.`
      : 'No published dataset came back for these search words.' }));
    parts.push(
      daily(el('p', { text: series ? 'Try a study ID or search by topic.' : 'Try fewer or broader search words.' })),
      nerdy(el('p', { text: series
        ? 'That does not mean the series has no data. GEO may hold it only as a series, which this page cannot open.'
        : 'That does not mean the topic has not been studied. Try fewer or broader words, or enter a study ID.' })),
    );
  } else {
    const total = !series && truncated ? info.total : null;
    const count = total === null ? n : `${n} of ${total}`;
    const technicalTitle = series
      ? `${n} curated ${plural(n, 'dataset', 'datasets')} from ${series} found`
      : `${count} published ${plural(total ?? n, 'dataset', 'datasets')} found`;
    title.replaceChildren(
      daily(document.createTextNode(`${count} matching ${plural(total ?? n, 'study', 'studies')}`), 'span'),
      nerdy(document.createTextNode(technicalTitle), 'span'),
    );
    let lead;
    if (truncated && !series && info.total !== null) lead = `Yes. Here are the first ${n} of ${info.total} matching datasets.`;
    else if (n === 1) lead = 'Yes. One published dataset matches your search words.';
    else lead = `Yes. ${n} published datasets match your search words.`;
    if (series) lead = n === 1 ? `One curated dataset was built from ${series}.` : `${n} curated datasets were built from ${series}.`;
    // "Yes" answers "has this been studied". It must not read as yes to survival or cause.
    if ((state.interpretation?.needs || []).length) lead = lead.replace(/^Yes\. /, 'Related datasets only. ');
    // The count-repeating lead is for the Nerdy view. The headline above it carries the count.
    parts.push(el('p', { class: 'answer-line nerdy-only', text: lead }));
    parts.push(el('p', { class: 'problem soft topic-only' }, [
      daily(document.createTextNode('Pick a study to see what it measured.'), 'span'),
      nerdy(document.createTextNode('Topic matches only. No measurement has been checked yet. A suitable study, gene and groups still have to be chosen and checked before this says anything about a result.'), 'span'),
    ]));
    parts.push(el('details', { class: 'list-scope' }, [el('summary', { text: 'About this list' }), el('p', { text: truncated
      ? 'This is only the start of the list, and it covers one public catalogue, not every paper on the topic. Add words such as an organism, tissue or condition to narrow it. Matching words is not the same as answering your question.'
      : 'This lists one public catalogue of datasets, not every paper on the topic. Matching words is not the same as answering your question, so check each title. Choose one to see its paper, its data and what it measured.' }), ...scopeNotes]));
  }
  const needs = state.interpretation?.needs || [];
  const sc = state.searchContext;
  if (sc.organism || sc.word) {
    const bits = [];
    if (sc.organism) bits.push(`The search asked the service for ${sc.organism} studies only. Check each study's own organism.`);
    if (sc.word) bits.push(`The word \u201C${sc.word}\u201D was added to the search because of your Context answer. It is a search word. It does not show what kind of samples a study used, so read each study's own sample labels.`);
    parts.push(el('p', { class: 'muted', text: bits.join(' ') }));
  }
  if (needs.length) {
    parts.push(el('p', { class: 'problem soft nerdy-only', text: `These studies match your topic words. The keyword search has not checked whether any of them can answer the part of your question about ${needs.map((x) => x.label).join(' and ')}. Open a study to see what it measured.` }));
  }
  if (n === 0) {
    parts.push(el('details', { class: 'list-scope' }, [
      el('summary', { text: 'About this search' }),
      el('p', { text: series ? 'GEO may list the original series without a dataset Workbench can open.' : 'This search covers one public catalogue of studies.' }),
      ...scopeNotes,
    ]));
  }
  if (info) {
    parts.push(nerdy(el('p', { class: 'tech', text: `Catalogue matches: ${info.total ?? 'not given'}. Returned after checks: ${info.returned ?? 'not given'}.${info.message ? ` Service message: ${info.message}` : ''}` })));
  }
  for (const note of search.notes || []) parts.push(nerdy(el('p', { class: 'tech', text: note })));
  answer.replaceChildren(...parts);
  list.replaceChildren(...shown.map(studyCard));
}

function renderStudy(state) {
  const { study } = state;
  $('step-study').hidden = study.status === 'idle';
  const ready = study.status === 'done';
  const canCompare = ready && hasComparablePair(study.data.groups);
  $('gene-form').hidden = !canCompare;
  $('group-area').hidden = !canCompare;
  if (!changed('study', [study])) return;
  const body = $('study-body');
  const title = $('step-study-title');
  if (study.status === 'idle') {
    title.textContent = 'Study';
    body.replaceChildren();
    return;
  }
  if (study.status === 'loading') {
    title.textContent = `Study ${study.accession}`;
    body.replaceChildren(el('p', { class: 'muted', text: 'Loading the study record\u2026' }));
    return;
  }
  if (study.status === 'error') {
    title.textContent = `Study ${study.accession}`;
    body.replaceChildren(errorBox(study.error, 'study', 'study'));
    return;
  }
  const d = study.data;
  title.textContent = d.title;
  const parts = [];
  const meta = [d.organism, d.sampleCount !== null ? `${d.sampleCount} samples` : ''].filter(Boolean).join(', ');
  if (meta) parts.push(nerdy(el('p', { class: 'study-meta', text: meta })));
  const links = el('ul', { class: 'source-links' });
  for (const [href, label] of [[d.paperUrl, 'Read the paper'], [d.studyUrl, 'Study record on GEO'], [d.dataUrl, 'The data file']]) {
    const a = sourceLink(href, label);
    if (a) links.append(el('li', {}, a));
  }
  if (!canCompare) {
    parts.push(
      daily(el('p', { class: 'answer-line', text: 'Choose another study to compare two groups.' })),
      nerdy([
        el('p', { class: 'answer-line', text: 'This study\u2019s record lists no two groups that can be compared side by side, so this page cannot compare values here.' }),
        el('p', { text: 'That is a limit of the record, not a finding. Try another study.' }),
      ]),
    );
  }
  parts.push(paperDisclosure(d, 'study', 'Paper and study', [
    meta ? daily(el('p', { class: 'study-meta', text: meta })) : null,
    links.childElementCount ? links : null,
    !canCompare ? daily(el('p', { text: 'This record has no two groups we can compare.' })) : null,
  ]));
  if (d.summary) parts.push(nerdy(el('p', { class: 'study-summary', text: d.summary })));
  const groupRows = d.groups.map((g) => el('tr', {}, [
    el('td', { text: g.factor }), el('td', { text: g.label }), el('td', {}, code(g.id)), el('td', { class: 'num-col', text: String(g.n) }),
    el('td', { text: (g.overlaps || []).length ? g.overlaps.join(', ') : 'none' }),
  ]));
  parts.push(nerdy([
    facts([
      ['Dataset ID', code(d.accession)],
      ['Organism', d.organism],
      ['Samples', d.sampleCount],
      ['Series', d.seriesAccession],
      ['Platform', d.platform],
      ['Assay', d.assay],
      ['Value type (GEO\u2019s wording)', d.valueType],
      ['Data file', d.dataUrl ? sourceLink(d.dataUrl, d.dataUrl) : 'Not given'],
      ['Data SHA-256', d.sha256 ? code(d.sha256) : 'Not given'],
      ['Groups left out', d.skippedGroups ? `${d.skippedGroups}, because their record was incomplete` : ''],
      ...(d.notes || []).map((note) => ['Note from the service', note]),
    ]),
    groupRows.length
      ? el('div', { class: 'table-scroll', attrs: { role: 'region', tabindex: '0', 'aria-label': 'Groups in this study' } }, el('table', {}, [
        el('caption', { text: 'Groups recorded in this study, by factor' }),
        el('thead', {}, el('tr', {}, ['Factor', 'Group', 'Group ID', 'Samples', 'Shares samples with'].map((h, i) => el('th', { text: h, class: i === 3 ? 'num-col' : '', attrs: { scope: 'col' } })))),
        el('tbody', {}, groupRows),
      ]))
      : null,
  ]));
  body.replaceChildren(...parts);
}

function renderProbes(state) {
  const { probes } = state;
  const area = $('probe-area');
  if (!changed('probes', [probes])) {
    for (const input of area.querySelectorAll('input[name="probe"]')) input.checked = input.value === state.probe;
    return;
  }
  if (probes.status === 'idle' || probes.status === 'loading') {
    area.replaceChildren();
    return;
  }
  if (probes.status === 'error') {
    area.replaceChildren(errorBox(probes.error, 'probes', 'probes'));
    return;
  }
  const n = probes.list.length;
  const accession = state.study.data?.accession || '';
  if (n === 0) {
    area.replaceChildren(el('div', { class: 'problem soft' }, [
      el('p', { class: 'problem-title', text: `This study has no measurement labelled ${probes.gene}.` }),
      daily(el('p', { text: 'Try another gene or study.' })),
      nerdy(el('p', { text: 'That does not mean the gene is inactive. The study\u2019s equipment may not measure it, or may name it differently. Check the spelling, or try another gene or study.' })),
      nerdy(el('p', { class: 'tech', text: `Exact, case-insensitive match on the gene symbol in the platform annotation of ${accession}. No probes returned.` })),
    ]));
    return;
  }
  const parts = [];
  if (n === 1) {
    const p = probes.list[0];
    parts.push(el('p', { class: 'probe-line nerdy-only' }, [
      document.createTextNode(`This study measures ${probes.gene} with one probe, `),
      code(p.id),
      document.createTextNode('. A probe is one measurement of the gene.'),
    ]));
  } else {
    const fieldset = el('fieldset', { class: 'probe-choice' });
    fieldset.append(el('legend', {}, [
      daily(document.createTextNode(`Choose a reading for ${probes.gene}.`), 'span'),
      nerdy(document.createTextNode(`${probes.gene} is measured by ${n} probes in this study. Choose one.`), 'span'),
    ]));
    fieldset.append(el('p', { class: 'hint nerdy-only', text: 'Each probe is a separate measurement of the gene. They can disagree.' }));
    probes.list.forEach((p, i) => {
      const input = el('input', { attrs: { type: 'radio', name: 'probe', value: p.id, id: `probe-${i}` } });
      input.checked = p.id === state.probe;
      input.addEventListener('change', () => controller.chooseProbe(p.id));
      fieldset.append(el('label', { class: 'choice', attrs: { for: `probe-${i}` } }, [
        input, document.createTextNode(` Probe ${p.id}`), p.gene ? el('span', { class: 'muted', text: ` (labelled ${p.gene})` }) : null,
      ]));
    });
    parts.push(fieldset);
  }
  if (probes.skipped) parts.push(el('p', { class: 'muted', text: `${probes.skipped} probe record${probes.skipped === 1 ? ' was' : 's were'} left out because it could not be read.` }));
  for (const note of probes.notes) parts.push(nerdy(el('p', { class: 'tech', text: note })));
  area.replaceChildren(...parts);
}

function fillSelect(select, groups, value, placeholder) {
  const factors = [...new Set(groups.map((g) => g.factor))];
  const options = [el('option', { text: placeholder, attrs: { value: '' } })];
  for (const factor of factors) {
    const og = el('optgroup', { attrs: { label: factor } });
    for (const g of groups.filter((x) => x.factor === factor)) {
      og.append(el('option', { text: `${g.label} (${g.n} sample${g.n === 1 ? '' : 's'})`, attrs: { value: g.id } }));
    }
    options.push(og);
  }
  select.replaceChildren(...options);
  select.value = value;
}

function renderGroups(state) {
  const { study } = state;
  const area = $('design-area');
  for (const input of document.querySelectorAll('input[name="design"]')) input.checked = input.value === state.design;
  if (study.status !== 'done') {
    area.hidden = true;
    return;
  }
  const groups = study.data.groups;
  area.hidden = !(hasPairingFactor(groups) || state.design === 'paired');
  if (changed('groups', [study, state.a, state.b])) {
    fillSelect($('group-a'), groups, state.a, 'Choose a group');
    fillSelect($('group-b'), state.a ? allowedGroups(groups, state.a) : groups, state.b, 'Choose a group');
  }
  $('swap').disabled = !(state.a && state.b);
  const note = $('groups-note');
  const left = state.a ? groups.length - 1 - allowedGroups(groups, state.a).length : 0;
  if (state.groupsNotice) note.textContent = state.groupsNotice;
  else if (state.suggested && state.a && state.b && state.route) note.textContent = 'These two groups were chosen for the worked comparison. You can change them.';
  else if (state.suggested && state.a && state.b) note.textContent = 'These two groups were picked from the words in your question. You can change them.';
  else if (!state.a || !state.b) note.textContent = 'Choose two groups to compare.';
  else if (left > 0) note.textContent = `${left} other group${left === 1 ? ' is' : 's are'} not offered with the first group, because ${left === 1 ? 'it comes' : 'they come'} from a different factor or ${left === 1 ? 'shares' : 'share'} samples with it.`;
  else note.textContent = '';
}

// ---------- the result ----------

function figure(data, slideInfo, scaleWords) {
  const g = figureGeometry(data);
  const descId = 'figure-desc';
  const root = svg('svg', {
    viewBox: `0 0 ${g.width} ${g.height}`, class: 'figure', role: 'img', 'aria-labelledby': descId,
  });
  for (const bar of g.bars) {
    root.append(svg('rect', { class: `bar bar-${bar.key}`, x: bar.x, y: bar.y, width: bar.width, height: Math.max(bar.height, 0.5) }));
    root.append(svg('line', { class: `mean mean-${bar.key}`, x1: bar.x, x2: bar.x + bar.width, y1: bar.meanY, y2: bar.meanY }));
  }
  root.append(svg('line', { class: 'zero', x1: 0, x2: g.width, y1: g.zeroY, y2: g.zeroY }));
  for (const dot of g.dots) {
    root.append(svg('circle', { class: `dot dot-${dot.group}`, cx: dot.cx, cy: dot.cy, r: 3.2, 'data-sample': dot.id }));
  }
  const legend = el('ul', { class: 'figure-legend', attrs: { 'aria-hidden': 'true' } }, slideInfo.groups.map((group) => el('li', { class: `legend-${group.key}` }, [
    el('span', { class: `swatch swatch-${group.key}` }),
    el('span', { text: group.text }),
  ])));
  const key = el('p', { class: 'figure-key', attrs: { 'aria-hidden': 'true' }, text: 'Each dot is one deposited sample measurement. Each bar ends at its group average.' });
  // The scale stays in the overview, and is read out, because it says what the numbers are in.
  const scale = el('p', { class: 'figure-scale' },
    document.createTextNode(`Vertical scale from ${formatValue(g.min)} to ${formatValue(g.max)}, with zero as the dark line. ${scaleWords}`));
  // The full description is always in the page for screen readers. The detailed view shows it.
  const parts = [root, legend, ...slideInfo.gloss.map((text) => el('p', { class: 'figure-gloss', text })), key, scale,
    el('p', { class: 'caption caption-full', attrs: { id: descId }, text: describeFigure(data) })];
  const dots = dotSummary(data);
  if (dots.notDrawn) parts.push(el('p', { class: 'caption', text: dots.note }));
  return el('figure', { class: 'figure-wrap' }, parts);
}

function sampleTable(data) {
  const rows = [];
  for (const [key, group] of [['First', data.a], ['Second', data.b]]) {
    group.samples.forEach((s, i) => {
      rows.push(el('tr', {}, [
        el('td', { text: `${key}: ${group.label}` }),
        el('td', { class: 'num-col', text: i < MAX_DOTS ? `${i + 1} of ${group.samples.length}` : 'not drawn' }),
        el('td', {}, code(s.id)),
        el('td', { class: 'num-col', text: String(s.value) }),
      ]));
    });
  }
  const notDrawn = dotSummary(data).notDrawn;
  return el('div', { class: 'table-scroll', attrs: { role: 'region', tabindex: '0', 'aria-labelledby': 'samples-caption' } }, el('table', {}, [
    el('caption', { attrs: { id: 'samples-caption' }, text: notDrawn
      ? `Every sample's deposited value for probe ${data.probe}. ${notDrawn} of these samples are not drawn as dots.`
      : `Each dot is one row: the sample's deposited value for probe ${data.probe}` }),
    el('thead', {}, el('tr', {}, ['Group', 'Dot', 'Sample ID', 'Value'].map((h, i) => el('th', { text: h, class: i >= 1 && i !== 2 ? 'num-col' : '', attrs: { scope: 'col' } })))),
    el('tbody', {}, rows),
  ]));
}

function pairsTable(data) {
  const rows = data.paired.pairs.map((p) => el('tr', {}, [
    el('td', { text: p.individual || p.subset }),
    el('td', {}, code(p.a.id)), el('td', { class: 'num-col', text: String(p.a.value) }),
    el('td', {}, code(p.b.id)), el('td', { class: 'num-col', text: String(p.b.value) }),
    el('td', { class: 'num-col', text: String(p.difference) }),
  ]));
  const heads = ['Pair', `${data.a.label}: sample`, 'Value', `${data.b.label}: sample`, 'Value', 'Difference'];
  return el('div', { class: 'table-scroll', attrs: { role: 'region', tabindex: '0', 'aria-labelledby': 'pairs-caption' } }, el('table', {}, [
    el('caption', { attrs: { id: 'pairs-caption' }, text: `The ${data.paired.nPairs} matched pairs used, and each difference (first minus second)` }),
    el('thead', {}, el('tr', {}, heads.map((h, i) => el('th', { text: h, class: i === 2 || i === 4 || i === 5 ? 'num-col' : '', attrs: { scope: 'col' } })))),
    el('tbody', {}, rows),
  ]));
}

// The analysis is not available as a paired result for this study. Offering the ordinary
// comparison is a different analysis, so it is named as one and the visitor chooses it.
function pairedFallback(error) {
  if (!(error instanceof ApiError) || !['not_paired', 'conflicting_pairing'].includes(error.code)) return null;
  const button = el('button', { class: 'button', text: 'Compare group averages instead (not paired)', attrs: { type: 'button' } });
  button.addEventListener('click', () => controller.setDesign('unpaired'));
  return el('div', { class: 'problem soft' }, [
    el('p', { class: 'problem-title', text: 'No matched-pairs result is available for these two groups.' }),
    el('p', { text: 'You can instead compare the average of all samples in each group. That is a different analysis, so it answers a different question than a paired change.' }),
    button,
  ]);
}

function groupFact(label, g) {
  const omitted = g.omitted ? ` ${g.omitted} ${plural(g.omitted, 'sample')} without a number left out${g.omittedSampleIds.length ? ` (${g.omittedSampleIds.join(', ')})` : ''}.` : '';
  return [label, `${g.label}, group ID ${g.id}. n = ${g.n} ${plural(g.n, 'measurement')}, average ${g.mean}.${omitted}`];
}

function exampleAverages(rows, count) {
  const table = el('table', {}, [
    el('caption', { text: 'Average readings from the study for each gene checked' }),
    el('thead', {}, el('tr', {}, ['Gene', 'Tumour', 'Nearby normal', 'Probe'].map((text) => el('th', { text, attrs: { scope: 'col' } })))),
    el('tbody', {}, rows.map((row) => el('tr', {}, [
      el('th', { text: row.gene, attrs: { scope: 'row' } }),
      el('td', { class: 'num-col', text: formatValue(row.a.mean) }),
      el('td', { class: 'num-col', text: formatValue(row.b.mean) }),
      el('td', {}, code(row.probe)),
    ]))),
  ]);
  return el('div', {}, [
    rows.length < count ? el('p', { text: `${rows.length} of ${count} gene comparisons loaded.` }) : null,
    el('div', { class: 'table-scroll', attrs: { role: 'region', tabindex: '0', 'aria-label': 'Gene averages' } }, table),
  ]);
}

// Nerdy shows the chart, methods and controls inline. Remember visitors' custom disclosure
// states during unrelated renders, and keep a focused control available.
function syncResultDisclosures(mode) {
  for (const id of ['comparison-controls', 'result-chart', 'result-methods']) {
    const box = $(id);
    if (!box || box.dataset.mode === mode) continue;
    const nextFocus = focusAfter ? $(focusAfter) : document.activeElement;
    box.open = mode === 'nerdy' || box.contains(nextFocus);
    box.dataset.mode = mode;
  }
}

// After a comparison, Daily can still edit the search or pick a different study.
function placeResultSearch(dailyResult) {
  const box = $('result-search');
  box.hidden = !dailyResult;
  for (const [id, homeId] of [['step-search', 'question-home'], ['step-studies', 'studies-home']]) {
    const section = $(id);
    const target = dailyResult ? box : $(homeId);
    if (section.parentElement !== target) {
      if (dailyResult && section.contains(document.activeElement)) box.open = true;
      moveKeepingFocus(section, () => target.append(section));
    }
  }
  if (!dailyResult) box.open = false;
}

function renderResult(state) {
  const { compare } = state;
  $('step-result').hidden = compare.status === 'idle';
  if (!changed('result', [compare, state.interpretation, state.asked, state.narrowed, state.design])) return;
  // The study controls go back home before the result is replaced, so they never leave the document.
  const controls = $('step-study');
  const home = $('study-home');
  if (controls && home && controls.parentElement !== home) moveKeepingFocus(controls, () => home.append(controls));
  const body = $('result-body');
  if (compare.status === 'idle') {
    body.replaceChildren();
    return;
  }
  if (compare.status === 'loading') {
    body.replaceChildren(el('p', { class: 'muted', text: 'Comparing the two groups…' }));
    return;
  }
  if (compare.status === 'error') {
    const fallback = state.design === 'paired' ? pairedFallback(compare.error) : null;
    body.replaceChildren(...[fallback || errorBox(compare.error, 'compare', 'compare'), fallback ? nerdy(el('p', { class: 'tech', text: `Service message: ${compare.error.message}` })) : null].filter(Boolean));
    return;
  }
  if (!compareIsCurrent(state)) {
    body.replaceChildren();
    return;
  }
  const data = compare.data;
  const words = describeComparison(data);
  const examples = compare.examples ? [data, ...compare.examples.filter(Boolean)] : [];
  const exampleGenes = examples.map((result) => result.gene);
  const higher = examples.filter((result) => result.difference > 0);
  const geneList = new Intl.ListFormat('en-GB', { type: 'conjunction' });
  const exampleHeadline = higher.some((result) => result !== data)
    ? `${geneList.format(higher.map((result) => result.gene))} had higher average readings in tumour samples.`
    : '';
  const parts = [];
  // The paired caveat stays visible, before the comparison it qualifies.
  if (designWasChanged(state)) {
    parts.push(el('p', { class: 'problem soft' }, [
      daily(document.createTextNode('You switched to comparing group averages.'), 'span'),
      nerdy(document.createTextNode('You asked for a paired result. This is not one. It compares the average of all samples in each group, which is a different analysis.'), 'span'),
    ]));
  }
  // Keep both the original question and the measured comparison available.
  const questions = [];
  if (state.asked) {
    questions.push(el('p', { class: 'asked' }, [el('span', { class: 'asked-label', text: 'You asked: ' }), document.createTextNode(state.asked)]));
  }
  if (state.narrowed) {
    questions.push(el('p', { class: 'asked' }, [el('span', { class: 'asked-label', text: 'Answered here as: ' }), document.createTextNode(state.narrowed)]));
  }
  questions.push(el('p', { class: 'compared' }, [
    document.createTextNode('Compared here: '),
    el('strong', { text: examples.length ? geneList.format(exampleGenes) : data.gene }),
    document.createTextNode(` in \u201C${data.a.label}\u201D (first group) and \u201C${data.b.label}\u201D (second group), in study ${data.accession}.`),
  ]));
  const slideInfo = describeSlide(data, words);
  const slideText = el('div', { class: 'slide-text' }, [
    el('p', { class: 'slide-label', text: 'In one sentence' }),
    el('h4', { class: 'headline say-aloud' }, [
      daily(document.createTextNode(exampleHeadline || slideInfo.dailySentence), 'span'),
      nerdy(document.createTextNode(slideInfo.sentence), 'span'),
    ]),
  ]);
  const stop = el('div', { class: 'stop', attrs: { id: 'stop-title', role: 'note', 'aria-label': 'Where these data stop' } }, [
    el('p', { class: 'step-kicker', text: '4 \u00B7 What This Proves vs. Leaves Open' }),
    el('p', { class: 'stop-title', text: 'Where these data stop' }),
    el('p', { class: 'limit-label nerdy-only', text: 'Limit' }),
    el('p', {}, [
      nerdy(document.createTextNode(slideInfo.stop), 'span'),
      daily(document.createTextNode(state.interpretation?.needs?.length
        ? 'These readings cannot show that the gene causes the difference or predicts survival.'
        : exampleHeadline ? 'Compared with nearby normal tissue in one study.' : 'This describes the samples in this study.'), 'span'),
    ]),
  ]);
  const controlsBlock = el('details', { class: 'comparison-controls', attrs: { id: 'comparison-controls' } }, [el('summary', { text: 'Change gene or groups' })]);
  if (controls?.contains(document.activeElement)) controlsBlock.open = true;
  const dataLink = sourceLink(data.dataUrl, 'The data file');
  const chart = el('details', { class: 'result-disclosure result-chart', attrs: { id: 'result-chart' } }, [
    el('summary', { text: 'Chart and averages' }),
    examples.length ? daily([
      exampleAverages(examples, 1 + compare.examples.length),
      el('h4', { text: `${data.gene} sample chart` }),
    ]) : null,
    el('div', { class: 'slide-figure' }, [statStrip(data, slideInfo), figure(data, slideInfo, words.scale)]),
    dataLink ? el('p', {}, dataLink) : null,
  ]);
  parts.push(el('section', { class: 'slide', attrs: { 'aria-labelledby': 'result-slide-title' } }, [
    el('h3', { class: 'result-kind', attrs: { id: 'result-slide-title', tabindex: '-1' }, text: words.title }),
    el('div', { class: 'slide-grid' }, [
      slideText,
      stop,
      chart,
      controlsBlock,
    ]),
  ]));
  const links = el('ul', { class: 'source-links' });
  for (const [href, label] of [[data.paperUrl, 'Read the paper'], [data.studyUrl, 'Study record']]) {
    const a = sourceLink(href, label);
    if (a) links.append(el('li', {}, a));
  }
  parts.push(paperDisclosure(data, 'result', 'Paper and study', [
    links.childElementCount ? links : null,
    el('details', { class: 'result-question-detail' }, [el('summary', { text: 'Questions compared' }), ...questions]),
  ]));
  const toNerdy = el('button', { class: 'button', text: 'Switch to Nerdy', attrs: { type: 'button' } });
  toNerdy.addEventListener('click', () => switchView('nerdy', 'result-detail-title'));
  const mismatch = [data.a, data.b].filter((g) => g.n !== g.samples.length)
    .map((g) => `${g.label}: the group lists ${g.n} samples and ${g.samples.length} have values.`);
  const paired = data.paired;
  const toDaily = el('button', { class: 'button', text: 'Switch to Daily: back to the overview', attrs: { type: 'button' } });
  toDaily.addEventListener('click', () => switchView('daily', 'result-slide-title'));
  parts.push(el('details', { class: 'result-disclosure result-methods', attrs: { id: 'result-methods' } }, [
    el('summary', { text: 'Sample values and methods' }),
    el('h3', { attrs: { id: 'result-detail-title', tabindex: '-1' }, text: 'Behind the dots' }),
    el('p', { text: `Each row below is one sample's deposited value, from probe ${data.probe} of ${data.gene}.${dotSummary(data).notDrawn ? ' Rows marked "not drawn" are not among the dots.' : ' Each row is one dot in the picture.'} The full figure description is shown under the picture.` }),
    nerdy(toDaily),
    daily(toNerdy),
    // The values come first, then where they came from. Metadata and calculation follow.
    sampleTable(data),
    sampleSources(data),
    paired ? pairsTable(data) : null,
    el('h3', { text: 'What was retrieved' }),
    facts([
      ['Dataset ID', code(data.accession)],
      ['Study title', data.title],
      ['Organism', data.organism],
      ['Gene', data.gene],
      ['Probe', code(data.probe)],
      ['Value type (GEO\u2019s wording)', data.valueType || 'Not given'],
      ['Units description', data.units || 'Not given. Values are in the deposited scale.'],
      ['Group factor', data.selectedFactor],
      ['Data file', data.dataUrl ? sourceLink(data.dataUrl, data.dataUrl) : 'Not given'],
      ['Data SHA-256', data.sha256 ? code(data.sha256) : 'Not given'],
      groupFact('First group (a), as deposited', data.a),
      groupFact('Second group (b), as deposited', data.b),
    ]),
    el('h3', { text: 'What this app calculated' }),
    el('p', { class: 'slide-numbers', text: `${words.gap} ${words.scale}` }),
    el('p', { class: 'formula', text: words.formula }),
    el('p', { class: 'calc-note', text: 'The app calculated this from the values the study deposited.' }),
    slideInfo.factors ? el('p', { class: 'muted', text: slideInfo.factors }) : null,
    facts([
      ['Kind of comparison', words.design],
      ['Statistic', data.statistic || 'Not given'],
      paired ? ['Matched pairs used', `${paired.nPairs}${paired.factor ? `, matched by ${paired.factor}` : ''}`] : null,
      paired && (paired.unpairedA.length || paired.unpairedB.length)
        ? ['Left out, not in a pair', `${[...paired.unpairedA, ...paired.unpairedB].join(', ')}`] : null,
      ['Difference', paired
        ? `average of ${paired.nPairs} paired differences (a minus b) = ${data.difference}.`
        : `mean(a) \u2212 mean(b) = ${data.difference}. Descriptive only, in the deposited scale.`],
      ['What n counts', words.nMeaning],
      ['Other factors', words.factorsNerdy],
      ['Not assumed', words.independence],
      ['Not tested', 'No significance test, interval, adjustment or cutoff is applied.'],
      ...mismatch.map((m) => ['Sample count', m]),
      ...(data.notes || []).map((note) => ['Note from the service', note]),
    ].filter(Boolean)),
    data.unitsNote ? el('p', { class: 'tech', text: `About the units: ${data.unitsNote}` }) : null,
  ]));
  body.replaceChildren(...parts);
  // Moved after the result is in the document, so focus can follow the control.
  if (controls && controlsBlock.isConnected && controls.parentElement !== controlsBlock) {
    moveKeepingFocus(controls, () => controlsBlock.append(controls));
  }
}

// The probe and the sources, straight under the table of values.
function sampleSources(data) {
  const links = el('ul', { class: 'source-links' });
  for (const [href, label] of [[data.dataUrl, 'The data file'], [data.studyUrl, 'Study record'], [data.paperUrl, 'Read the paper']]) {
    const a = sourceLink(href, label);
    if (a) links.append(el('li', {}, a));
  }
  return el('div', { class: 'sample-sources' }, [
    el('p', { class: 'tech' }, [document.createTextNode('Probe '), code(data.probe), document.createTextNode(` of ${data.gene}, in study ${data.accession}.`)]),
    links,
  ]);
}

// ---------- the Automics package (Nerdy) ----------
// js/handoff.js is loaded only when the visitor presses a package or copy button. Switching view
// never loads it, never builds a package and never touches the page status line. Once loaded, it
// is told about every state change, so a package that no longer matches is withdrawn at once.

let packagePanel = null;
let packageLoad = null;
let packageModule = null;
let packageLoading = false;

function loadHandoffModule() {
  packageLoad ??= import('./handoff.js').then((mod) => {
    packageModule = mod;
    return mod;
  }, (error) => {
    packageLoad = null;
    throw error;
  });
  return packageLoad;
}

// Why a package cannot be offered now. Empty when it can. The module repeats these tests before it
// sends anything.
function packageGate(state) {
  if (!compareIsCurrent(state)) return 'A package needs a finished comparison of the current study, gene, probe and groups.';
  if (!/^[0-9a-f]{64}$/.test(state.compare.data.sha256 || '')) return 'This comparison carries no data-file hash, so a package cannot be tied to it.';
  const same = ['organism', 'context', 'claim'].every((f) => state.grill[f] === state.grillAtRun[f]);
  if (!same) return 'Your Grill Me answers changed after this result ran. The result used the earlier answers, so no package is offered for it under the new ones. Ask a new question to use them.';
  return '';
}

function updateBuildControl(state) {
  const button = $('package-build');
  const reason = packageGate(state);
  const snap = packagePanel ? packagePanel.snapshot() : null;
  const busy = packageLoading || snap?.status === 'loading';
  const ready = snap?.status === 'done';
  button.disabled = Boolean(reason) || busy || ready;
  // A finished build is a quiet, disabled outline. Only the download stays the filled action.
  button.classList[ready ? 'remove' : 'add']('button-primary');
  button.classList[ready ? 'add' : 'remove']('is-done');
  button.setAttribute('aria-busy', busy ? 'true' : 'false');
  const label = busy ? 'Building the package\u2026' : ready ? 'Package built for this comparison' : 'Build the checked Automics package';
  if (button.textContent !== label) button.textContent = label;
  if ($('package-note').textContent !== reason) $('package-note').textContent = reason;
}

function renderPackageArea(state) {
  $('step-package').hidden = state.compare.status === 'idle';
  // The module withdraws a package that no longer describes this state, including a reply in flight.
  if (packagePanel) packagePanel.sync(state);
  updateBuildControl(state);
}

// Names the comparison and Grill Me choices a click was made for.
function clickIdentity(state) {
  if (packageGate(state)) return null;
  return JSON.stringify([state.compare.request, state.compare.data.sha256, state.grill, state.grillAtRun]);
}

async function buildPackage() {
  const clickIdentityAtClick = clickIdentity(controller.getState());
  packageLoading = true;
  updateBuildControl(controller.getState());
  try {
    await loadHandoffModule();
    if (!packagePanel) {
      packagePanel = packageModule.mountPackagePanel({
        getState: controller.getState,
        status: $('package-status'),
        view: $('package-view'),
        onChange: () => updateBuildControl(controller.getState()),
      });
    }
  } catch {
    packageLoading = false;
    $('package-status').textContent = 'The package viewer could not be loaded. Check that the local app is running, then press the button again. This is not a result.';
    updateBuildControl(controller.getState());
    return;
  }
  packageLoading = false;
  const now = controller.getState();
  // The comparison or Grill Me choices changed while the module loaded. Build nothing for the old click.
  if (!clickIdentityAtClick || clickIdentity(now) !== clickIdentityAtClick) {
    updateBuildControl(now);
    return;
  }
  await packagePanel.build(now);
}

async function copyFixedCommand(button) {
  const target = $(button.dataset.copy);
  const status = $('copy-status');
  if (!target) return;
  try {
    const mod = await loadHandoffModule();
    await mod.copyCommand(target, status);
  } catch {
    const range = document.createRange();
    range.selectNodeContents(target);
    const selection = window.getSelection();
    selection.removeAllRanges();
    selection.addRange(range);
    status.textContent = 'The command is selected. Press Ctrl+C or Cmd+C to copy it.';
  }
}

// ---------- the whole page ----------

let serviceState = 'checking';
let focusAfter = null;

const SERVICE_WORDS = {
  checking: 'Local service: checking\u2026',
  live: 'Local service: connected.',
  'no-service': 'Local service: not connected. This looks like the static preview.',
  offline: 'Local service: not reachable.',
  timeout: 'Local service: did not answer in time.',
};

function anyError(state) {
  return [state.search.error, state.study.error, state.probes.error, state.compare.error].find(Boolean);
}

function renderService(state) {
  const note = $('service-note');
  note.classList.remove('boot-note');
  const err = anyError(state);
  const kind = err instanceof ApiError && (err.kind === 'no-service' || err.kind === 'offline') ? err.kind : serviceState;
  // Only a missing or unreachable service shows the instructions. A slow or failing data
  // source is reported beside the request that failed.
  note.hidden = kind !== 'no-service' && kind !== 'offline';
  if (!note.hidden) {
    $('service-note-reason').textContent = kind === 'no-service'
      ? 'You are looking at the static preview. Searching published studies needs the small local service that comes with this page.'
      : 'The page cannot reach its local service. It may have stopped, or the page was opened straight from a file.';
  }
  document.body.dataset.service = kind;
  const words = SERVICE_WORDS[kind] || SERVICE_WORDS.checking;
  if ($('service-status').textContent !== words) $('service-status').textContent = words;
}

// Moves a node and keeps focus and the caret of the control inside it, when it had them.
function moveKeepingFocus(node, place) {
  const active = document.activeElement;
  const kept = node.contains(active) ? active : null;
  const start = kept && kept.selectionStart !== undefined ? kept.selectionStart : null;
  const end = kept && kept.selectionEnd !== undefined ? kept.selectionEnd : null;
  place();
  if (!kept || !kept.isConnected) return;
  kept.focus({ preventScroll: true });
  if (start !== null && end !== null && kept.selectionStart !== null) kept.setSelectionRange(start, end);
}

// The one question form lives on the home stage, and moves to the docked header once a question
// is active. Clearing the question with no submitted search returns it home.
function placeAskForm(state) {
  const active = state.submitted || (document.body.dataset.stage === 'active' && Boolean((state.question || '').trim()));
  const stage = active ? 'active' : 'home';
  document.body.dataset.stage = stage;
  const form = $('ask-form');
  const target = $(stage === 'active' ? 'search-dock' : 'search-home');
  if (form && target && form.parentElement !== target) moveKeepingFocus(form, () => target.append(form));
}

// The two group averages and the difference, read from the same reply as the figure.
// Nerdy keeps the raw study labels and the calculation wording. Daily uses the short group
// names of the overview (group.short), falling back to the raw label, and says the direction once.
function statStrip(data, slideInfo) {
  const text = (value) => document.createTextNode(value);
  // n counts the values actually used. The deposited total is added when it differs.
  const countOf = (g) => (g.samples.length !== g.n
    ? `n = ${g.samples.length} of ${g.n} listed`
    : `n = ${g.samples.length}`);
  const shortName = (key, g) => (slideInfo?.groups || []).find((x) => x.key === key)?.short || g.label;
  // Each label is written once per view. Daily and Nerdy share one dt and one dd per cell.
  const cell = ({ nerdyNodes, dailyNodes, value }) => el('div', { class: 'stat-val' }, [
    el('dt', {}, [nerdy(nerdyNodes, 'span'), daily(dailyNodes, 'span')]),
    el('dd', { text: value }),
  ]);
  const groupCell = (key, g) => {
    const count = countOf(g);
    return cell({
      nerdyNodes: [text(`${g.label}: average (${count})`)],
      dailyNodes: [text(`${shortName(key, g)} average (${count})`)],
      value: formatValue(g.mean),
    });
  };
  // Daily keeps the third label to one short word so it fits a phone. The calculation and the
  // scale go in the one helper line under the strip.
  const difference = data.paired
    ? cell({
      nerdyNodes: [text(`Average of paired differences, a minus b (${data.paired.nPairs} pairs)`)],
      dailyNodes: [text('Paired difference')],
      value: formatValue(data.difference),
    })
    : cell({
      nerdyNodes: [text('Difference of averages, a minus b (not paired)')],
      dailyNodes: [text('Difference')],
      value: formatValue(data.difference),
    });
  const strip = el('dl', { class: 'stat-strip' }, [groupCell('a', data.a), groupCell('b', data.b), difference]);
  const helper = data.paired
    ? `Paired difference: average of ${data.paired.nPairs} matched-pair differences, first minus second. Values use the study\u2019s original scale.`
    : 'Difference: first average minus second average, not paired. Values use the study\u2019s original scale.';
  // The helper sits right under the numbers. Daily only, because Nerdy has the calculation notes.
  return el('div', { class: 'stat-block' }, [
    strip,
    daily(text(helper), 'p'),
  ]);
}

function dailyOutcome(state, current) {
  const { search, study, probes, compare } = state;
  const slots = [search, study, probes, compare];
  if (slots.some((slot) => slot.status === 'error')) return 'error';
  if (search.status === 'loading' || study.status === 'loading' || compare.status === 'loading') return 'loading';
  const busy = slots.some((slot) => slot.status === 'loading');
  if (busy || state.notice || state.groupsNotice) return '';
  if (current) return 'result';
  if (study.status === 'done' && compare.status === 'idle') return 'study';
  if (search.status === 'done' && study.status === 'idle') return 'search';
  return '';
}

function render(state) {
  document.body.dataset.mode = state.mode;
  const current = compareIsCurrent(state) && state.study.status === 'done' && state.compare.status === 'done';
  if (current && state.mode === 'daily' && document.body.dataset.result !== 'yes' &&
      $('step-study').contains(document.activeElement)) {
    focusAfter = 'step-result-title';
  }
  document.body.dataset.result = current ? 'yes' : 'no';
  // Which outcome Daily shows. CSS hides the duplicate #status line for the outcomes it names.
  document.body.dataset.dailyOutcome = dailyOutcome(state, current);
  placeAskForm(state);
  for (const input of document.querySelectorAll('input[name="mode"]')) input.checked = input.value === state.mode;
  for (const input of document.querySelectorAll('input[data-grill]')) input.checked = state.grill[input.dataset.grill] === input.value;
  grill?.update(state);
  syncValue('question', state.question);
  syncValue('terms', state.terms);
  syncValue('accession', state.accession);
  syncValue('gene', state.gene);

  $('step-search').hidden = !state.submitted;
  $('ctx-question').textContent = state.asked || state.question;
  $('search-query').textContent = state.search.query
    ? `Sent to /api/studies as q=\u201C${state.search.query}\u201D.`
    : state.study.accession && state.search.status === 'idle' ? `Opened study ID ${state.study.accession} directly, with no search.` : '';

  renderNeeds(state);
  renderStudies(state);
  renderStudy(state);
  renderProbes(state);
  renderGroups(state);
  renderResult(state);
  syncResultDisclosures(state.mode);
  placeResultSearch(state.mode === 'daily' && current);
  renderService(state);
  renderPackageArea(state);

  // Assign only when the text differs, so a mode switch never re-announces the status.
  const status = statusText(state);
  if ($('status').textContent !== status) $('status').textContent = status;

  // While the real comparison is on its way, say so near the top of the flow. It is not a result.
  const wantsResult = focusAfter === 'step-result-title';
  const journey = wantsResult ? journeyStep(state) : '';
  const pending = $('pending-note');
  if (Boolean(pending.textContent) !== (journey === 'wait')) {
    pending.replaceChildren(...(journey === 'wait' ? [
      daily(document.createTextNode('Checking the study…'), 'span'),
      nerdy(document.createTextNode('Loading the real comparison from public GEO records. This is not a result yet.'), 'span'),
    ] : []));
  }

  if (wantsResult) {
    // A direct journey survives the idle states between its requests. It ends when the result
    // or a failure is ready, when the visitor must choose something, or when a newer action
    // of theirs cancels it (typing, choosing, searching again).
    if (journey !== 'wait') {
      focusAfter = null;
      moveTo($(journey));
    }
  } else if (focusAfter) {
    const target = $(focusAfter);
    if (target && !target.closest('[hidden]')) {
      focusAfter = null;
      moveTo(target);
    } else if (!isBusy(state)) {
      focusAfter = null;
    }
  }
  $('result-next').hidden = state.compare.status !== 'done';
}

// The controller starts a search synchronously, up to its first network wait. If this click
// mounted one, bring its list to the visitor now. A direct study open leaves search idle.
function showTopicSearch() {
  if (controller.getState().search.status !== 'idle') moveTo($('step-studies-title'));
}

function moveTo(target) {
  if (!target || target.closest('[hidden]')) return;
  target.focus({ preventScroll: true });
  target.scrollIntoView({ block: 'start' });
}

// Where a direct journey (worked route, kidney example, link from the walkthrough) should end.
// 'wait' covers every transient state, including the idle ones the controller publishes
// between clearing and starting the next request.
function journeyStep(state) {
  if (state.compare.status === 'done' || state.compare.status === 'error') return 'step-result-title';
  const { study, probes } = state;
  if (study.status === 'error' || probes.status === 'error') return 'step-study-title';
  if (study.status === 'done') {
    if (!hasComparablePair(study.data.groups) || !state.gene.trim()) return 'step-study-title';
    // An absent gene, several probes or unchosen groups need the visitor to choose.
    if (probes.status === 'done' && (probes.list.length === 0 || !state.probe || !state.a || !state.b)) return 'step-study-title';
  }
  return 'wait';
}

// True while a request runs, and in the instant between two linked steps (the study is in and
// the gene lookup, or the comparison, is about to start). Without the second part the page would
// stop waiting for the result between steps.
function isBusy(state) {
  if ([state.search, state.study, state.probes, state.compare].some((slot) => slot.status === 'loading')) return true;
  if (state.study.status === 'done' && state.gene.trim() && state.probes.status === 'idle') return true;
  return state.probes.status === 'done' && Boolean(state.probe && state.a && state.b) && state.compare.status === 'idle';
}

// A drawing mistake must never stop the page from taking the next question.
function safeRender(state) {
  try {
    render(state);
  } catch (error) {
    console.error('The page could not draw its state.', error);
  }
}

const api = createApi();
const controller = createController({ api, onChange: safeRender });
// Null when the page has no native dialog: the radios then keep their plain change listeners.
const grill = mountGrill({
  getState: () => controller.getState(),
  setAnswer: (field, value) => controller.setGrill(field, value),
});

function readSavedMode() {
  try {
    return window.localStorage.getItem('workbench-mode');
  } catch {
    return null;
  }
}

function saveMode(mode) {
  try {
    window.localStorage.setItem('workbench-mode', mode);
  } catch {
    // Private browsing can block storage. The switch still works for this visit.
  }
}

// A button inside the result changes the view. It only sets the mode, as the radios do, so
// the question, study, groups and result stay exactly as they were. Focus follows the visitor
// to the part of the page that replaces the part they just used.
function switchView(mode, focusId) {
  focusAfter = focusId;
  controller.setMode(mode);
  saveMode(mode);
}

function cancelPendingFocus() {
  focusAfter = null;
  // The loading note belongs to the cancelled journey. Clear it now, whatever order the
  // listeners ran in and whether or not another render follows.
  const note = $('pending-note');
  if (note && note.textContent) note.textContent = '';
}

// Shows the loading note while the real comparison is on its way, so a visitor arriving from
// another page, or tapping an example at the bottom of a phone screen, sees something happen.
// It is not the result. The result takes the viewport when it is ready.
function revealPending() {
  const note = $('pending-note');
  if (note && note.textContent) note.scrollIntoView({ block: 'center' });
}

function wire() {
  for (const input of document.querySelectorAll('input[name="mode"]')) {
    input.addEventListener('change', () => {
      if (!input.checked) return;
      const prior = controller.getState().mode;
      controller.setMode(input.value);
      try {
        window.localStorage.setItem('workbench-mode', input.value);
      } catch {
        // Private browsing can block storage. The switch still works for this visit.
      }
      grill?.onModeChange(prior, input.value);
    });
  }
  if (!grill) {
    for (const input of document.querySelectorAll('input[data-grill]')) {
      input.addEventListener('change', () => {
        if (input.checked) controller.setGrill(input.dataset.grill, input.value);
      });
    }
  }
  $('question').addEventListener('input', (e) => controller.setQuestion(e.target.value));
  $('ask-form').addEventListener('submit', (e) => {
    e.preventDefault();
    focusAfter = isFeaturedQuestion(controller.getState().question) ? 'step-result-title' : 'step-search-title';
    controller.submitQuestion();
    revealPending();
  });
  for (const button of document.querySelectorAll('[data-example]')) {
    button.addEventListener('click', () => {
      // The kidney example is a direct route, so it finishes at the result.
      focusAfter = button.dataset.example === 'kidney' ? 'step-result-title' : 'step-search-title';
      controller.runExample(button.dataset.example);
      revealPending();
    });
  }
  for (const button of document.querySelectorAll('[data-featured]')) {
    button.addEventListener('click', () => {
      focusAfter = 'step-result-title';
      controller.runFeatured();
      revealPending();
    });
  }
  $('needs-worked').addEventListener('click', () => {
    focusAfter = 'step-result-title';
    controller.openWorkedRoute();
    revealPending();
  });
  $('ask-again').addEventListener('click', () => {
    const box = $('question');
    box.focus({ preventScroll: true });
    box.scrollIntoView({ block: 'center' });
  });
  // The View switch is described by the sentence that says what each view adds.
  $('mode-switch').setAttribute('aria-describedby', 'mode-key mode-help');
  // A visitor who changes their mind before the result arrives is not pulled to it.
  for (const id of ['question', 'terms', 'accession', 'gene']) $(id).addEventListener('input', cancelPendingFocus);
  for (const id of ['group-a', 'group-b']) $(id).addEventListener('change', cancelPendingFocus);
  $('swap').addEventListener('click', cancelPendingFocus);
  $('terms-form').addEventListener('submit', cancelPendingFocus);
  $('gene-form').addEventListener('submit', cancelPendingFocus);
  for (const input of document.querySelectorAll('input[name="design"]')) input.addEventListener('change', cancelPendingFocus);
  $('needs-offer').addEventListener('click', () => {
    cancelPendingFocus();
    controller.useOffer();
    showTopicSearch();
  });
  $('needs-continue').addEventListener('click', () => {
    cancelPendingFocus();
    controller.acknowledgeNeeds();
    showTopicSearch();
  });
  $('terms').addEventListener('input', (e) => controller.setTerms(e.target.value));
  $('accession').addEventListener('input', (e) => controller.setAccession(e.target.value));
  $('terms-form').addEventListener('submit', (e) => {
    e.preventDefault();
    controller.searchAgain();
  });
  $('gene').addEventListener('input', (e) => controller.setGene(e.target.value));
  $('gene-form').addEventListener('submit', (e) => {
    e.preventDefault();
    controller.lookupGene();
  });
  $('group-a').addEventListener('change', (e) => controller.setGroup('a', e.target.value));
  $('group-b').addEventListener('change', (e) => controller.setGroup('b', e.target.value));
  $('swap').addEventListener('click', () => controller.swapGroups());
  for (const input of document.querySelectorAll('input[name="design"]')) {
    input.addEventListener('change', () => {
      if (input.checked) controller.setDesign(input.value);
    });
  }
  // The Primary Study link may point at controls inside the collapsed disclosure. Open it first,
  // then let the anchor scroll to the controls as usual.
  document.querySelectorAll('a[href="#step-study-title"]')[0]?.addEventListener('click', () => {
    $('comparison-controls')?.setAttribute('open', '');
  });
  // The package and the copy buttons are the only things that load js/handoff.js.
  $('package-build').addEventListener('click', buildPackage);
  for (const button of document.querySelectorAll('[data-copy]')) button.addEventListener('click', () => copyFixedCommand(button));
}

async function main() {
  // The instructions for starting the service are visible by default, in case this script never
  // runs. Once it runs they are hidden until the service check says they are needed.
  const note = $('service-note');
  note.classList.remove('boot-note');
  note.hidden = true;
  wire();
  const saved = readSavedMode();
  if (saved) controller.setMode(saved);
  safeRender(controller.getState());
  serviceState = await api.checkService();
  safeRender(controller.getState());
  startFromAddress();
}

// Links from the walkthrough open the explorer on a route: ?open=kidney runs the worked
// comparison, ?ask=featured asks the featured question. Anything else is ignored.
function startFromAddress() {
  const search = (window.location && window.location.search) || '';
  const params = new URLSearchParams(search);
  if (serviceState !== 'live') return;
  if (params.get('open') === 'kidney') {
    focusAfter = 'step-result-title';
    controller.runExample('kidney');
    revealPending();
  } else if (params.get('ask') === 'featured') {
    focusAfter = 'step-result-title';
    controller.runFeatured();
    revealPending();
  }
}

// Old walkthrough links (index.html#know) go to lung.html without starting the explorer.
installLegacyBridge({ window, legacyRedirect, boot: main });
