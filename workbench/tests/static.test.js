import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

import { EXPECTED_ROWS_SHA256, LINKS, SOURCE_GZIP_SHA256 } from '../js/config.js';

const root = fileURLToPath(new URL('../', import.meta.url));
const read = (name) => readFileSync(path.join(root, name), 'utf8');
// The lung cancer walkthrough moved from index.html to lung.html when the study explorer
// became the main entry. These tests keep checking the walkthrough and its evidence.
const html = read('lung.html');
const css = read('styles.css');

// The start screen: the first view, before any panel.
const startView = html.match(/<section class="view home" id="panel-start"[\s\S]*?<\/section>/)[0];
// The panel that answers "How do we know?".
const knowPanel = html.match(/<section class="view topic" id="panel-know"[\s\S]*?<!-- 3\./)[0];
const findPanel = html.match(/<section class="view topic" id="panel-find"[\s\S]*?<\/section>/)[0];
const whatifPanel = html.match(/<section class="view topic" id="panel-whatif"[\s\S]*?<\/section>/)[0];
const text = (fragment) => fragment.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();

test('the only outside links are the two source links', () => {
  const hrefs = [...html.matchAll(/href="(https?:[^"]+)"/g)].map((m) => m[1]);
  const allowed = new Set([LINKS.geoRecord, LINKS.paper]);
  assert.ok(hrefs.length >= 2);
  for (const href of hrefs) assert.ok(allowed.has(href), href);
  assert.ok(hrefs.includes(LINKS.geoRecord));
  assert.ok(hrefs.includes(LINKS.paper));
});

test('no outside scripts, styles, fonts, images or imports', () => {
  assert.ok(!/<(script|link|img|iframe|source)[^>]+(src|href)="https?:/i.test(html));
  assert.ok(!/(src)="\/\//.test(html));
  assert.ok(!/https?:|@import|url\(/i.test(css));
  for (const f of readdirSync(path.join(root, 'js'))) {
    // The SVG namespace is an identifier, not a request.
    const src = read(`js/${f}`).replaceAll("'http://www.w3.org/2000/svg'", "''");
    assert.ok(!/https?:\/\/(?!www\.ncbi\.nlm\.nih\.gov|pmc\.ncbi\.nlm\.nih\.gov)/.test(src), f);
    assert.ok(!/\b(XMLHttpRequest|WebSocket|sendBeacon|eval\()/.test(src), f);
  }
});

test('every local import resolves to a file', () => {
  for (const f of readdirSync(path.join(root, 'js'))) {
    const src = read(`js/${f}`);
    for (const m of src.matchAll(/from '(\.[^']+)'/g)) {
      assert.ok(existsSync(path.join(root, 'js', m[1])), `${f} imports ${m[1]}`);
    }
  }
  assert.match(html, /<script type="module" src="js\/app\.js">/);
  assert.ok(existsSync(path.join(root, 'styles.css')));
});

test('data-dependent numbers are not in the static page', () => {
  assert.ok(!/\b50\b/.test(html), 'the count of 50 must come from the verified data');
});

// ---------- the visitor journey ----------

test('the start screen is a short human question, a short answer and two working actions', () => {
  assert.match(html, /<h1 id="question" tabindex="-1">What did a real lung cancer study find\?<\/h1>/);
  const answer = text(startView.match(/<p class="answer">([\s\S]*?)<\/p>/)[1]);
  assert.match(answer, /lung cancer cells grown in a lab/);
  assert.match(answer, /began copying a gene's instructions/);
  assert.ok(answer.split(/\s+/).length <= 30, 'the answer stays very short');
  const links = [...startView.matchAll(/<a class="action ([^"]+)" href="#([a-z]+)">([^<]+)<\/a>/g)];
  assert.deepEqual(links.map((m) => [m[2], m[3]]), [['find', 'What did they find?'], ['know', 'How do we know?']]);
  assert.match(links[0][1], /action-primary/);
  assert.match(html, /name="viewport"/);
  assert.match(html, /<html lang="en">/);
});

test('the start screen has no molecular words, gene symbols, citations, glossary, numbers or defensive list', () => {
  const words = text(startView);
  for (const jargon of [/\bRNA\b/, /\bDNA\b/, /\bgenes\b/i, /LIN28B/, /H838/, /\bAluJb\b/, /\bCAGE\b/, /\bCTSS\b/, /\bhg19\b/, /\bchr6\b/, /\bassay\b/i, /\bexon\b/i, /\bjunction\b/i, /\btranscript\b/i, /\bJang\b/, /et al/, /SHA|checksum/i, /\bcannot\b|\bcan't\b|\bnot\b/i, /\d/]) {
    assert.ok(!jargon.test(words), String(jargon));
  }
  assert.ok(!/<svg|<table|<canvas|<dl\b|<details/.test(startView));
  // One badge, scope line, glossary or subtitle would repeat the answer or the actions.
  assert.ok(!/scope|gloss|scope-tag|pick-desc/.test(startView));
  assert.ok(!/<input[^>]+type="(search|text)"/.test(html), 'no free-text or search box');
  assert.ok(!/<form\b/.test(html));
  assert.ok(!/disclaimer|not medical advice/i.test(html), 'no medical disclaimer wall');
});

test('the start view is the only one open at load, and every view is a link target', () => {
  assert.ok(!/<section[^>]*id="panel-start"[^>]*\shidden/.test(html));
  for (const id of ['find', 'know', 'whatif']) assert.match(html, new RegExp(`<section[^>]*id="panel-${id}"[^>]*\\shidden`));
  assert.match(css, /\[hidden\]\s*\{\s*display:\s*none\s*!important/);
  // Every link between views points at a real view name, and each view has a way back.
  const hashes = new Set([...html.matchAll(/href="#([a-z]+)"/g)].map((m) => m[1]));
  for (const h of hashes) assert.ok(['main', 'start', 'find', 'know', 'whatif'].includes(h), h);
  for (const panel of [findPanel, knowPanel, whatifPanel]) assert.match(panel, /<p class="back"><a href="#(start|know)">Back to/);
});

test('the finding explains where copying began in ordinary words before any scientific name', () => {
  assert.match(findPanel, /<h2 id="panel-find-title" tabindex="-1">What they found<\/h2>/);
  const body = text(findPanel.slice(0, findPanel.indexOf('<div class="details">')));
  assert.match(body, /working copy of that gene's instructions/);
  assert.match(body, /some copies began inside a repeated stretch/);
  assert.match(body, /also included part of a nearby gene/);
  assert.ok(!/\bshort\b|not at the gene|\bnormally\b|\balways\b|patients?/i.test(body), 'no unneeded generalisation');
  assert.equal((findPanel.match(/Jang et al/g) || []).length, 1, 'the paper is credited once');
  assert.ok(!/\bRNA\b|\bDNA\b|LIN28B|AluJb|H838/.test(body), 'names come only after the plain explanation');
  assert.match(findPanel, /<strong>This is the paper's report<\/strong> \(Jang et al\. 2019\)\. This app has not confirmed it itself\./);
  // Scientific names are optional depth, collapsed.
  const depth = findPanel.slice(findPanel.indexOf('<div class="details">'));
  assert.match(depth, /The scientific names/);
  assert.match(depth, /LIN28B/);
  assert.ok(!findPanel.includes('Checked here'));
  assert.ok(!/<svg|<table/.test(findPanel));
  assert.match(findPanel, /<a class="action action-primary" href="#know">How do we know\?<\/a>/);
});

test('"How do we know?" keeps the paper\'s report and the app\'s own check visibly separate', () => {
  assert.match(knowPanel, /<p class="tag">Reported by the scientists<\/p>/);
  assert.match(knowPanel, /<p class="tag">What this app could check itself<\/p>/);
  assert.ok(knowPanel.indexOf('card-paper') < knowPanel.indexOf('card-data'));
  const paper = knowPanel.match(/<article class="card card-paper"[\s\S]*?<\/article>/)[0];
  assert.match(paper, /Jang et al\. \(2019\)/);
  assert.match(paper, /same piece of RNA/);
  // Entering here directly must not leave RNA, the repeat or LIN28B unexplained.
  const lead = text(knowPanel.match(/<p class="lead">([\s\S]*?)<\/p>/)[1]);
  assert.match(lead, /working message called RNA/);
  assert.match(lead, /repeated stretch of DNA/);
  assert.match(lead, /gene named LIN28B/);
  assert.match(lead, /two readings of one message/);
  assert.match(lead, /shows beginnings only/);
  assert.ok(knowPanel.indexOf('class="lead"') < knowPanel.indexOf('id="limit"'));
  assert.ok(knowPanel.indexOf('class="lead"') < knowPanel.indexOf('card-paper'));
  assert.match(paper, /same study as the public data, so it is not an independent check/);
  const data = knowPanel.match(/<article class="card card-data"[\s\S]*?<\/article>/)[0];
  // The limit sentence is filled in by the checker, so the page holds no hand-written copy of it.
  assert.match(data, /<p class="limit" id="limit"><\/p>/);
  assert.ok(data.indexOf('id="limit"') < data.indexOf('id="count"'));
  // Paper and data cards are separate ruled regions with no nested card background.
  assert.match(css, /\.card, [^{]*\{[^}]*border-top:\s*1px solid/);
  assert.match(css, /\.card-paper, \.card-data \{[^}]*background:\s*none/);
  // Stage W is black and white: white, near black, one secondary grey and one hairline grey.
  const stageW = { white: '#fff', nearBlack: '#0a0a0a', secondary: '#666', hairline: '#e5e5e5' };
  for (const value of Object.values(stageW)) assert.ok(css.toLowerCase().includes(value), value);
  const colours = [...css.toLowerCase().matchAll(/#[0-9a-f]{3,6}\b/g)].map((m) => m[0]);
  assert.ok(colours.length >= 4, 'the stylesheet names its greys');
  // Every colour is a grey: the red, green and blue digits are equal.
  for (const c of colours) {
    const hex = c.length === 4 ? c.slice(1).split('').map((d) => d + d) : [c.slice(1, 3), c.slice(3, 5), c.slice(5, 7)];
    assert.ok(hex[0] === hex[1] && hex[1] === hex[2], `colour ${c} is not grey`);
  }
  assert.ok(!/\b(rgba?|hsla?)\(/i.test(css), 'colours are written as hex greys only');
  for (const color of ['#fbf7ee', '#0f766e', '#0b4f4a']) {
    assert.ok(!css.toLowerCase().includes(color), `no old palette color ${color}`);
  }
  // Square controls: no border radius other than zero.
  for (const m of css.matchAll(/border-radius\s*:\s*([^;}]*)/gi)) {
    assert.match(m[1].trim(), /^0(px)?$/, `no rounded corners: ${m[0]}`);
  }
  // A box-shadow may appear only as "none"; any real shadow fails.
  for (const m of css.matchAll(/box-shadow\s*:\s*([^;}]*)/gi)) {
    assert.equal(m[1].trim().toLowerCase(), 'none', `no box shadows: ${m[0]}`);
  }
  assert.ok(!/text-transform:\s*uppercase/.test(css), 'no uppercase transform');
  assert.ok(!/content:\s*["'][^"']*[→›»]/.test(css), 'no arrow pseudo-content');
});

test('the study and the data file are the first things on the evidence path, and details come after', () => {
  assert.match(knowPanel, /Read the study<span class="visually-hidden"> \(opens in a new tab\)<\/span>/);
  assert.match(knowPanel, /Find the data file<span class="visually-hidden"> \(opens in a new tab\)<\/span>/);
  assert.ok(knowPanel.indexOf('source-links') < knowPanel.indexOf('card-paper'));
  assert.equal((knowPanel.match(/<details>/g) || []).length, 3);
  assert.ok(!/<details[^>]*\sopen/.test(html), 'no details element opens by default');
  for (const title of ['Positions and scores', 'Coordinates, checksums and limits', 'The other kind of finding: two pieces joined']) {
    assert.ok(knowPanel.includes(`<span class="summary-title">${title}</span>`), title);
  }
});

test('coordinates and checksums appear only inside the evidence details, never in the start or finding views', () => {
  for (const part of [startView, findPanel, whatifPanel]) {
    assert.ok(!/105,384|chr6|hg19|SHA-256|GSE113946|bedGraph/.test(part));
  }
  const outsideDetails = knowPanel.replace(/<div class="details">[\s\S]*<\/div>\s*<p class="aside">/, '');
  assert.ok(!/SHA-256|checksum|bedGraph|GSE113946/i.test(outsideDetails.replace(/<table[\s\S]*<\/table>/, '')));
  assert.ok(!/<footer/.test(html), 'no integrity footer');
  assert.match(knowPanel, /id="integrity-note"/);
  assert.ok(html.includes(EXPECTED_ROWS_SHA256));
  assert.ok(html.includes(SOURCE_GZIP_SHA256));
});

test('made-up examples are invited right after the missing link, before the disclosures, and stay labelled and closed by default', () => {
  assert.ok(!startView.includes('whatif'), 'not offered on the start screen');
  const card = knowPanel.match(/<article class="card card-data"[\s\S]*?<\/article>/)[0];
  const invite = '<a class="action action-secondary" href="#whatif">Compare two made-up records</a>';
  assert.ok(card.includes(invite));
  assert.ok(card.indexOf('class="missing"') < card.indexOf(invite), 'the invitation follows the missing link');
  assert.ok(knowPanel.indexOf(invite) < knowPanel.indexOf('<div class="details">'), 'and comes before every technical disclosure');
  // It sits outside the block that waits for the checksum, so it works when the data cannot load.
  const fileBody = card.match(/<div id="file-body" hidden>[\s\S]*?<\/div>\s*<p class="try-demo">/);
  assert.ok(fileBody, 'the invitation is outside #file-body');
  assert.ok(!/never change the real result/.test(card));
  assert.match(whatifPanel, /Hypothetical examples with made-up data\./);
  assert.match(whatifPanel, /Nothing here changes the real result\./);
  assert.match(whatifPanel, /<fieldset id="example-choices">/);
  assert.ok(!whatifPanel.includes('Checked here'));
});

test('the question gets balanced lines', () => {
  const h1 = css.match(/\nh1\s*\{([^}]*)\}/)[1];
  assert.match(h1, /text-wrap:\s*balance/);
});

test('the actions are large links that stack on a phone and show keyboard focus', () => {
  const action = css.match(/\n\.action\s*\{([^}]*)\}/)[1];
  const minHeight = Number(action.match(/min-height:\s*([\d.]+)rem/)[1]);
  assert.ok(minHeight * 16 >= 44, 'the action is at least 44px tall, a touch target');
  assert.match(css, /\.actions\s*\{[^}]*grid-template-columns:\s*1fr;/);
  assert.match(css, /:focus-visible\s*\{[^}]*outline/);
  const sized = css.replace(/\/\*[\s\S]*?\*\//g, '');
  for (const m of sized.matchAll(/font-size:\s*([\d.]+)(px|rem)/g)) {
    const pixels = Number(m[1]) * (m[2] === 'rem' ? 16 : 1);
    assert.ok(pixels >= 14, `text is at least 14px: ${m[0]}`);
  }
});

test('the scrollable table region is keyboard reachable and labelled', () => {
  assert.match(html, /class="table-scroll" role="region" aria-labelledby="table-caption" tabindex="0"/);
  assert.match(html, /<caption id="table-caption">/);
  assert.match(html, /<pre id="ex-records" tabindex="0" role="region" aria-label="[^"]+">/);
});

test('going to a view moves focus to its heading, and the real case stays safe', () => {
  const app = read('js/app.js');
  assert.match(app, /addEventListener\('hashchange'/);
  assert.match(app, /\.focus\(/);
  assert.match(app, /window\.scrollTo\(0, 0\)/);
  // The skip link's #main must not switch views.
  assert.match(app, /!VIEWS\.includes\(name\)\) return/);
  for (const id of ['find', 'know', 'whatif']) assert.match(html, new RegExp(`id="panel-${id}-title" tabindex="-1"`));
  assert.ok(!/<input[^>]+name="topic"/.test(html), 'the old radio choice is gone');
  // Only the real-case evaluation writes to #limit. Examples write to their own elements.
  const limitWrites = app.match(/\$\('limit'\)\.textContent = [^\n]+/g) || [];
  assert.deepEqual(limitWrites, ["$('limit').textContent = evaluateEvidence(SELECTED_FILE).title;"]);
});

test('README gives run, test and provenance instructions', () => {
  const readme = read('README.md');
  assert.match(readme, /python3 -m http\.server 8000 --bind 127\.0\.0\.1 --directory workbench/);
  assert.match(readme, /node --test/);
  assert.match(readme, /535cb2fbab25c1125f5f18c23c6b7e2fb9dbc0440c608ef40af40d55ebbf3206/);
  assert.match(readme, /5cbe3ed8b6e340a9a2d02d737cdc4ecf21e49a902877593da49489b1193790cd/);
  assert.match(readme, /f070bf152a3ac4c51aa324e7578b4fa38c1bc7ae54cee76a4a029b9b90ef85ca/);
  assert.match(readme, /0\.3\.2\.dev1/);
  assert.match(readme, /What did a real lung cancer study find\?/);
});

// ---------- safeguards kept from earlier reviews ----------

test('the chart caption cannot be read as "matches LIN28B" and says what the picture leaves out', () => {
  assert.match(html, /All lines are drawn the same height, so this shows where copies start, not how many\./);
  assert.match(html, /It does not show where any copy goes next\./);
  assert.ok(!/All lines match/.test(html));
});

test('the score-sign note does not claim the table ignores the sign', () => {
  assert.ok(!/neither the picture nor the table uses it/.test(html));
  assert.match(html, /neither the picture nor the table treats the sign as a strand/);
});

test('the strand provenance is documented in the collapsed limits section and in config', () => {
  const details = html.slice(html.indexOf('Coordinates, checksums and limits'));
  assert.match(details, /Supplementary Table 5, Sheet1 row 7/);
  assert.match(details, /RepeatMasker/);
  assert.match(details, /minus strand/);
  assert.match(details, /never comes from a score sign/);
  assert.match(details, /structured experiment records, not raw alignment files/);
  assert.match(details, /No read-count or alignment-quality cutoff is applied yet/);
  const config = read('js/config.js');
  assert.match(config, /Supplementary Table 5, Sheet1 row 7/);
  assert.match(config, /REPEAT_ANNOTATION_STRAND = '-'/);
  assert.match(config, /EXPECTED_TRANSCRIPT_STRAND = '\+'/);
});

test('the example live region is always mounted and never hidden', () => {
  const live = html.match(/<div id="example-result"[^>]*>/)[0];
  assert.match(live, /aria-live="polite"/);
  assert.match(live, /role="status"/);
  assert.ok(!/\bhidden\b/.test(live), 'the live region itself must not start hidden');
  const app = read('js/app.js');
  assert.ok(!/\$\('example-result'\)\.hidden/.test(app), 'app.js must not toggle hidden on the live region');
  assert.match(html, /<p class="result-title" id="ex-title"><\/p>/);
  assert.match(html, /<p id="ex-counts" class="counts"><\/p>/);
  // The technical record dump sits outside the live region, so it is not read aloud on every change.
  const liveBlock = html.match(/<div id="example-result"[\s\S]*?<\/div>/)[0];
  assert.ok(!liveBlock.includes('ex-records'));
});

test('every new-tab source link carries a screen-reader cue', () => {
  const links = [...html.matchAll(/<a [^>]*target="_blank"[^>]*>([\s\S]*?)<\/a>/g)];
  assert.ok(links.length >= 4);
  for (const [, inner] of links) {
    assert.match(inner, /<span class="visually-hidden"> \(opens in a new tab\)<\/span>/);
  }
  assert.match(css, /\.visually-hidden\s*\{/);
});

test('summary chevrons keep long titles beside them at narrow widths', () => {
  const summary = css.match(/\.details summary, [^{]*\{([^}]*)\}/)[1];
  assert.match(summary, /display:\s*flex/);
  assert.match(summary, /flex-wrap:\s*nowrap/);
  assert.match(summary, /align-items:\s*flex-start/);
  assert.match(css, /\.details summary::before\s*\{[^}]*flex:\s*none/);
  const text = css.match(/\.summary-text\s*\{([^}]*)\}/)[1];
  assert.match(text, /flex:\s*1 1 auto/);
  assert.match(text, /min-width:\s*0/);
  // Every summary wraps its words in .summary-text, so wrapping happens beside the chevron.
  const summaries = [...html.matchAll(/<summary>([\s\S]*?)<\/summary>/g)].map((m) => m[1]);
  assert.equal(summaries.length, 5);
  for (const s of summaries) assert.match(s, /^<span class="summary-text">/);
  // The chevron rules are scoped to .details, so there must be at least one wrapper.
  assert.ok((html.match(/<div class="details">/g) || []).length >= 2);
});
