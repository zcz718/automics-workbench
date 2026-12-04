// Turns a typed question into editable search hints. Pure functions, no DOM, no network.
//
// The full question is never sent as a literal phrase. The app sends only topic words,
// which the visitor can see and edit. Gene symbols and study IDs are kept separate.

const ACCESSION_RE = /\b(GDS|GSE)\s?(\d{1,7})\b/i;

const STOPWORDS = new Set((
  'a an and are as at be been being but by can could did do does for from had has have how i if in into is it its me my ' +
  'of on or our should so than that the their them then there these they this those to up was we were what when where ' +
  'which who whom why will with would you your about across after against all also among any because before both ' +
  'between during each few more most much near nearby other over same some such too very versus vs via whether while ' +
  'within without differ differs difference different differently compare compared comparing comparison activity ' +
  'expression level levels gene genes studied study studies find found show shows tell look looking published ' +
  'research data dataset datasets effect effects relate related relation group groups ' +
  'take taking use using get getting know please anything something ' +
  'worse worst better best less higher lower ' +
  'showing shown predict predicts predicted predicting predictor associated association linked ' +
  'paired pair pairs matched change changes changed'
).split(/\s+/));

// All-caps words that are not gene symbols.
const NOT_GENES = new Set([
  'DNA', 'RNA', 'MRNA', 'GEO', 'NCBI', 'PCR', 'USA', 'UK', 'EU', 'HIV', 'AIDS', 'COVID', 'COVID-19', 'SARS', 'FAQ',
  'OK', 'TV', 'AI', 'II', 'III', 'IV', 'WHAT', 'HOW', 'WHY', 'DOES', 'HAS', 'HAVE', 'THE', 'AND', 'FOR', 'ARE',
  'TNF-A', 'BMI', 'GDS', 'GSE', 'CAGE', 'GSM',
]);

// "How long can people stay healthy" and "How long is it safe": a duration of health or safety.
// The words between "how long" and the outcome are generic framing, not a topic.
const HEALTH_DURATION_RE = /\bhow long\b[^.!?]*?\b(stay healthy|be healthy|remain healthy|be safe|is it safe)\b/i;

// Only the generic framing at the start of a health-duration question. Anything between "how long"
// and the outcome that names a disease or organism stays, so it still reaches the search words.
const HEALTH_DURATION_PREFIX_RE = /^\s*how long (?:(?:can|could|do|will|would) (?:people|humans|someone|anyone|a person|we|you|i) (?:stay|be|remain) (?:healthy|safe)|is it safe)\b/i;

// Plain wording for lack of sleep. Used only for a health-duration question, where the words sent to
// search use one canonical term. An ordinary question keeps the visitor's own words.
const SLEEP_LOSS_RE = /\b(without sleeping|without sleep|lack of sleep|sleep loss)\b/gi;

// Other kinds of evidence. Gene-expression readings cannot answer these.
const NEED_KINDS = [
  {
    kind: 'survival',
    word: /^(surviv\w*|prognos\w*|mortality|lifespan)$/,
    phrase: /\b(life expectancy|live longer|die from)\b/i,
    label: 'survival',
    short: 'Survival needs patients followed over time',
    message: 'Survival and outcomes need follow-up of patients over time. A comparison of gene readings between groups does not follow patients, so it cannot say how long anyone lives.',
  },
  {
    kind: 'causality',
    word: /^(caus\w*|causal\w*|trigger\w*|responsible)$/,
    phrase: /\b(lead(s|ing)? to|because of|result(s|ing)? in)\b/i,
    label: 'cause',
    short: 'Cause needs an experiment built to test it',
    message: 'Showing that one thing causes another needs experiments built to test it. Comparing gene readings between groups only describes a difference in those samples.',
  },
  {
    kind: 'diagnosis',
    word: /^(diagnos\w*|screening)$/,
    phrase: /\b(do i have|have i got|test for)\b/i,
    label: 'diagnosis',
    short: 'Diagnosis needs a clinical test read by a clinician',
    message: 'Diagnosis needs a clinical test read by a clinician. This page describes published research data and says nothing about any person\'s health.',
  },
  {
    kind: 'treatment',
    // Only wording that claims a treatment works. A drug or treatment named as an exposure
    // ("expression after metformin") is an ordinary measurement question and is not flagged.
    word: /^(treats?|cur(e|es|ed)|heal(s|ed)?)$/,
    phrase: /\b(clinical trials?|should i (take|use)|(best|effective|right|better) (treatment|therapy|drug|medication)s?|(treatments?|therap(y|ies)|drugs?|medications?) (that )?(work|works|helps?|cures?|improves?)|(does|do|will|can|could) [\w-]+ (help|work|cure|heal))\b/i,
    label: 'treatment',
    short: 'Whether a treatment works needs clinical trials',
    message: 'Whether a treatment works needs clinical trials. A comparison of gene readings from a study cannot show that a treatment helps a person.',
  },
  {
    kind: 'personal',
    word: /^$/,
    phrase: /\b(do i have|should i|am i|my (own )?(risk|symptoms?|health|cancer|tumou?r|blood|results?|family))\b/i,
    label: 'personal health',
    short: 'Your own health needs a clinician',
    message: 'This page cannot say anything about your own health or anyone else\'s. It describes published research data only.',
  },
  {
    kind: 'health_duration',
    word: /^$/,
    phrase: HEALTH_DURATION_RE,
    label: 'health duration',
    short: 'How long people can stay healthy needs health outcomes measured over time',
    message: 'A safe or healthy duration needs health outcomes followed over time. A comparison of gene readings between groups cannot give one, and this page does not give a safe duration.',
  },
];

// "Has this been studied?" asks only whether research exists. Treatment, cause and similar
// words in such a question name the topic. They are not the thing being asked.
const DISCOVERY_RE = /\b(has|have|had|been|any|are there|is there)\b[^?]*\b(studied|researched|study|studies|research|data|datasets?)\b/i;

// A discovery question that also ties a variable to an outcome ("are there data showing
// whether X predicts survival") is no longer only asking whether research exists. Finding
// related studies is fine. Presenting a gene-expression difference as the answer is not.
const CLAIM_RE = /\b(predict\w*|associat\w*|correlat\w*|determin\w*|improv\w*|extend\w*|reduc\w*|affect\w*|caus\w*|risk|lead(s|ing)? to|linked to)\b/i;

// "Compare the same individuals" asks for a paired analysis, not for two group averages.
const PAIRED_RE = /\b(paired|pairs?|within[- ](the[- ]same[- ])?(patient|person|individual|subject|donor)s?|same (patient|person|individual|subject|donor)s?|before[- ]and[- ]after|per[- ](patient|person|individual|subject|donor))\b/i;

// GDS is a curated dataset, which the service can open. GSE is a series, which it cannot open
// directly. Both are recognised so the page can handle each one honestly.
export function parseStudyId(value) {
  const m = String(value ?? '').trim().match(/^(GDS|GSE)\s?(\d{1,7})$/i);
  if (!m) return { kind: '', id: '' };
  const prefix = m[1].toUpperCase();
  const id = `${prefix}${m[2]}`;
  if (!/^[A-Z]{3}[1-9]\d{0,6}$/.test(id)) return { kind: '', id: '' };
  return { kind: prefix === 'GDS' ? 'dataset' : 'series', id };
}

// Only a dataset ID that can be opened directly. A series ID returns ''.
export function normaliseAccession(value) {
  const parsed = parseStudyId(value);
  return parsed.kind === 'dataset' ? parsed.id : '';
}

function tokens(text) {
  return text.toLowerCase().match(/[a-z][a-z0-9-]*[a-z0-9]|[a-z]/g) || [];
}

function findGenes(text) {
  const found = [];
  const add = (symbol) => {
    const upper = symbol.toUpperCase();
    if (NOT_GENES.has(upper) || STOPWORDS.has(symbol.toLowerCase())) return;
    if (found.some((g) => g.toUpperCase() === upper)) return;
    found.push(symbol);
  };
  for (const m of text.matchAll(/\bgenes?\s+([A-Za-z][A-Za-z0-9-]{1,11})\b/gi)) add(m[1]);
  // All-caps words count as gene symbols only inside a sentence that also has lower-case text.
  if (/[a-z]/.test(text)) {
    for (const m of text.matchAll(/\b[A-Z][A-Z0-9-]{1,9}\b/g)) add(m[0]);
  }
  return found.slice(0, 3);
}

function findNeeds(text) {
  if (!text) return [];
  const discovery = DISCOVERY_RE.test(text) && !CLAIM_RE.test(text);
  const words = tokens(text);
  const needs = [];
  for (const need of NEED_KINDS) {
    if (discovery && need.kind !== 'personal') continue;
    if (need.phrase.test(text) || words.some((w) => need.word.test(w))) {
      needs.push({ kind: need.kind, label: need.label, short: need.short, message: need.message });
    }
  }
  return needs;
}

function isNeedWord(word) {
  return NEED_KINDS.some((n) => n.word.test(word));
}

function topicTerms(text, genes) {
  const geneSet = new Set(genes.map((g) => g.toLowerCase()));
  const out = [];
  for (const word of tokens(text)) {
    if (STOPWORDS.has(word) || geneSet.has(word)) continue;
    if (word.length < 3 && !/\d/.test(word)) continue;
    if (!out.includes(word)) out.push(word);
  }
  return out.slice(0, 8);
}

function buildOffer(genes, terms) {
  const topic = terms.filter((t) => !isNeedWord(t)).join(' ');
  if (genes.length) {
    return topic
      ? `How does ${genes[0]} activity differ between groups in studies of ${topic}?`
      : `How does ${genes[0]} activity differ between groups in a published study?`;
  }
  return topic ? `Has ${topic} been studied?` : '';
}

export function interpretQuestion(raw) {
  const text = String(raw ?? '').replace(/\s+/g, ' ').trim();
  const ids = [...text.matchAll(new RegExp(ACCESSION_RE.source, 'gi'))].map((m) => parseStudyId(`${m[1]}${m[2]}`));
  const accession = ids.find((p) => p.kind === 'dataset')?.id || '';
  const series = ids.find((p) => p.kind === 'series')?.id || '';
  const withoutAccession = text.replace(new RegExp(ACCESSION_RE.source, 'gi'), ' ');
  const genes = findGenes(withoutAccession);
  const needs = findNeeds(withoutAccession);
  // Only a health-duration question drops its generic opening words and uses the canonical sleep term.
  // Any other question sends its topic words as typed.
  const healthDuration = needs.some((n) => n.kind === 'health_duration');
  const searchText = healthDuration
    ? withoutAccession.replace(HEALTH_DURATION_PREFIX_RE, ' ').replace(SLEEP_LOSS_RE, 'sleep deprivation')
    : withoutAccession;
  // When the question asks for other evidence, words such as "survival" or "cause" describe
  // that evidence, not the topic, so they are left out of the search words.
  const allTerms = topicTerms(searchText, genes);
  const terms = needs.length ? allTerms.filter((t) => !isNeedWord(t)) : allTerms;
  return {
    text,
    accession,
    series,
    design: PAIRED_RE.test(withoutAccession) ? 'paired' : 'unpaired',
    genes,
    terms,
    needs,
    // An answerable measurement question, offered only when other evidence is called for.
    offer: needs.length ? buildOffer(genes, terms) : '',
  };
}

// The Grill Me claim row. Survival and Causation add the matching guardrail to a question whose
// words are neutral. A choice only ever adds a need. It never removes one the question's own
// words raised, and Expression or "I don't know" change nothing.
const CLAIM_KINDS = { survival: 'survival', causation: 'causality' };

export function applyClaim(interpretation, claim) {
  const kind = CLAIM_KINDS[claim];
  if (!kind || !interpretation || interpretation.needs.some((n) => n.kind === kind)) return interpretation;
  const def = NEED_KINDS.find((n) => n.kind === kind);
  const needs = [...interpretation.needs, { kind, label: def.label, short: def.short, message: def.message, source: 'choice' }];
  const terms = interpretation.terms.filter((t) => !isNeedWord(t));
  return { ...interpretation, needs, offer: interpretation.offer || buildOffer(interpretation.genes, terms) };
}

// Old links to the lung cancer walkthrough used the front page with these fragments.
const LEGACY_VIEWS = ['start', 'find', 'know', 'whatif'];

export function legacyRedirect(hash) {
  const name = String(hash ?? '').replace(/^#/, '');
  return LEGACY_VIEWS.includes(name) ? `lung.html#${name}` : null;
}

// ---------- the featured question and its worked route ----------

// The question the front page offers first. Clicking it and typing it take the same path.
export const FEATURED_QUESTION = 'Which genes are more active in kidney tumours?';

export function isFeaturedQuestion(text) {
  const question = text.trim().replace(/\?$/, '').trimEnd().replace(/\s+/g, ' ');
  return /^(?:which|what(?: sort of)?) genes are more active in kidney tumou?rs$/i.test(question);
}

// A known, answerable measurement question tied to one real study. It stores where to look
// (study, gene, group names) and never a result. The numbers always come from the service.
export const KIDNEY_ROUTE = Object.freeze({
  id: 'kidney',
  accession: 'GDS507',
  gene: 'EGLN3',
  topics: ['kidney', 'renal'],
  narrower: 'How does EGLN3 activity differ between kidney tumours and nearby normal tissue?',
  // Group labels as the study may word them, lower case. The first group listed is group A.
  groups: Object.freeze({ a: ['rcc', 'renal clear cell carcinoma', 'tumor', 'tumour'], b: ['normal'] }),
});
export const WORKED_ROUTES = Object.freeze([KIDNEY_ROUTE]);

// The worked route that fits a flagged question, or null. It needs the route's gene and one of
// its topic words in the question. A question that names a different study or any series is
// not answered by this route, so it gets null here. `alternativeRouteFor` offers it separately,
// and says it is a different study.
function routeMatches(interpretation) {
  if (!interpretation || !Array.isArray(interpretation.genes)) return null;
  const genes = interpretation.genes.map((g) => g.toUpperCase());
  const terms = (interpretation.terms || []).map((t) => t.toLowerCase());
  return WORKED_ROUTES.find((r) => genes.includes(r.gene) && r.topics.some((t) => terms.includes(t))) || null;
}

export function workedRouteFor(interpretation) {
  const route = routeMatches(interpretation);
  if (!route || interpretation.series) return null;
  return !interpretation.accession || interpretation.accession === route.accession ? route : null;
}

// The route's study when the visitor named another study or a series. It is never the visitor's
// own choice, so the page labels it as a different, narrower alternative.
export function alternativeRouteFor(interpretation) {
  const route = routeMatches(interpretation);
  if (!route) return null;
  const named = interpretation.accession || interpretation.series;
  return named && named !== route.accession ? route : null;
}
