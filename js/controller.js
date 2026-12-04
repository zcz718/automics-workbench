// All page state and every transition. No DOM. The api object is injected, so tests can
// replace it.
//
// Rules this file enforces:
//   - Changing an input clears everything that depended on it, and cancels its requests.
//   - A reply is used only if its request is still the latest of its kind.
//   - The mode is only a view setting. Changing it never touches results or starts a request.
//   - Three things about the question stay separate: `question` is what the visitor typed in
//     the box, `asked` is the question as submitted, and `narrowed` is a narrower question the
//     visitor accepted. Accepting a narrower question never overwrites the other two.
//   - `design` is the kind of comparison being requested. A paired request is never answered
//     with ordinary group averages unless the visitor explicitly switches `design`.

import { FEATURED_QUESTION, KIDNEY_ROUTE, WORKED_ROUTES, alternativeRouteFor, applyClaim, interpretQuestion, isFeaturedQuestion, parseStudyId, workedRouteFor } from './query.js';
import { allowedGroups, groupsArePair, pinGroups, suggestGroups } from './present.js';

export const MODES = ['daily', 'nerdy'];

// Grill Me: the visitor's own statements before a new question runs (Nerdy only). Each row
// defaults to the broad answer, which narrows nothing.
export const GRILL_VALUES = Object.freeze({
  organism: Object.freeze(['human', 'mouse', 'unknown']),
  context: Object.freeze(['tissue', 'cell_line', 'unknown']),
  claim: Object.freeze(['expression', 'survival', 'causation', 'unknown']),
});
export const BROAD_GRILL = Object.freeze({ organism: 'unknown', context: 'unknown', claim: 'unknown' });

// Context is a search keyword only. It never says what kind of sample a study holds.
export const CONTEXT_WORDS = Object.freeze({ tissue: 'tissue', cell_line: 'cell line' });

export { FEATURED_QUESTION };

export const EXAMPLES = Object.freeze([
  {
    id: 'kidney',
    question: 'How does EGLN3 activity differ between kidney tumours and nearby normal tissue?',
    // Anchored to one real published study. A visitor can reach any other study by searching.
    accession: 'GDS507',
    gene: 'EGLN3',
    // The worked route names the two groups to compare, whatever words the question used.
    route: 'kidney',
  },
  {
    id: 'discovery',
    question: 'Has exercise been studied in human muscle?',
  },
]);

const GENE_RE = /^[A-Za-z0-9][A-Za-z0-9._@-]{0,30}$/;

// Two further examples measured in the same GDS507 deposit. Group averages are retrieved live.
const KIDNEY_EXAMPLES = [
  { gene: 'ANGPTL4', probe: '223333_s_at' },
  { gene: 'NNMT', probe: '231559_at' },
];

const GROUP_REFUSED = 'Those two groups cannot be compared. Choose two different groups from the same factor that share no samples.';

const emptySearch = () => ({ status: 'idle', studies: [], skipped: 0, notes: [], info: null, series: '', error: null, query: '' });
const emptyStudy = () => ({ status: 'idle', accession: '', data: null, error: null });
const emptyProbes = () => ({ status: 'idle', gene: '', list: [], skipped: 0, notes: [], error: null });
const emptyCompare = () => ({ status: 'idle', data: null, error: null, request: null });

export function initialState() {
  return {
    mode: 'daily',
    question: '',
    asked: '',
    narrowed: '',
    scope: null,
    design: 'unpaired',
    route: '',
    terms: '',
    accession: '',
    gene: '',
    notice: '',
    groupsNotice: '',
    submitted: false,
    interpretation: null,
    needsAck: false,
    // `grill` is what the rows show now. `grillAtRun` is what the current question was run with:
    // Daily runs are always broad, and a later change of rows never alters a loaded result.
    grill: { ...BROAD_GRILL },
    grillAtRun: { ...BROAD_GRILL },
    searchContext: { organism: '', word: '' },
    search: emptySearch(),
    study: emptyStudy(),
    probes: emptyProbes(),
    probe: '',
    a: '',
    b: '',
    suggested: false,
    compare: emptyCompare(),
  };
}

// A request is shown only while it still describes the current inputs.
export function compareRequest(state) {
  if (state.study.status !== 'done' || state.probes.status !== 'done' || !state.probe || !state.a || !state.b) return null;
  if (!groupsArePair(state.study.data.groups, state.a, state.b)) return null;
  const request = { accession: state.study.data.accession, gene: state.probes.gene, probe: state.probe, a: state.a, b: state.b };
  // Present only for a paired request, so an ordinary request keeps its original shape.
  if (state.design === 'paired') request.design = 'paired';
  return request;
}

export function compareIsCurrent(state) {
  const want = compareRequest(state);
  const have = state.compare.request;
  return Boolean(want && have && state.compare.status === 'done'
    && want.accession === have.accession && want.gene === have.gene && want.probe === have.probe
    && want.a === have.a && want.b === have.b && want.design === have.design);
}

// True while the question calls for other evidence and the visitor has not chosen how to go on.
export function needsHold(state) {
  return Boolean(state.submitted && state.interpretation && state.interpretation.needs.length > 0
    && !state.needsAck && state.search.status === 'idle' && state.study.status === 'idle');
}

// True when the visitor asked for a paired result and is looking at something else.
export function designWasChanged(state) {
  return Boolean(state.interpretation && state.interpretation.design === 'paired' && state.design !== 'paired');
}

const LEVELS = ['search', 'study', 'probes', 'compare'];

export function createController({ api, onChange = () => {} }) {
  let state = initialState();
  const seq = { search: 0, study: 0, probes: 0, compare: 0 };
  const aborts = {};

  const emit = () => onChange(state);
  const set = (patch) => {
    state = { ...state, ...patch };
    emit();
  };
  const cancel = (kind) => {
    seq[kind] += 1;
    aborts[kind]?.abort();
    aborts[kind] = null;
  };
  const begin = (kind) => {
    cancel(kind);
    const controller = new AbortController();
    aborts[kind] = controller;
    return { id: seq[kind], signal: controller.signal };
  };
  const live = (kind, id) => id === seq[kind];

  // Everything from `level` down is cleared and its requests are cancelled.
  function clearFrom(level) {
    const i = LEVELS.indexOf(level);
    for (const kind of LEVELS.slice(i)) cancel(kind);
    const patch = { compare: emptyCompare() };
    if (i <= 0) patch.search = emptySearch();
    if (i <= 1) Object.assign(patch, { study: emptyStudy(), a: '', b: '', suggested: false, groupsNotice: '' });
    if (i <= 2) Object.assign(patch, { probes: emptyProbes(), probe: '' });
    return patch;
  }

  // ----- search -----

  async function doSearch(series = '') {
    const typed = state.terms.trim();
    if (!typed) {
      set({ ...clearFrom('search'), notice: 'Add a few topic words, such as an organism, tissue or condition, so there is something to search for.' });
      return;
    }
    // Grill Me context adds one keyword to the search. It is a search word, not a sample type.
    const { organism, context } = series ? BROAD_GRILL : state.grillAtRun;
    const word = CONTEXT_WORDS[context] || '';
    const q = word && !typed.toLowerCase().includes(word) ? `${typed} ${word}` : typed;
    const apiOrganism = organism === 'human' || organism === 'mouse' ? organism : '';
    set({ ...clearFrom('search'), notice: '', searchContext: { organism: apiOrganism, word: word && q !== typed ? word : '' }, search: { ...emptySearch(), status: 'loading', query: q, series } });
    const { id, signal } = begin('search');
    try {
      const r = await api.searchStudies(q, apiOrganism ? { signal, organism: apiOrganism } : { signal });
      if (!live('search', id)) return;
      set({ search: { status: 'done', studies: r.studies, skipped: r.skipped, notes: r.notes, info: r.info || null, series, error: null, query: q } });
    } catch (error) {
      if (!live('search', id)) return;
      set({ search: { ...emptySearch(), status: 'error', error, query: q, series } });
    }
  }

  // The service opens curated datasets (GDS). A series ID (GSE) is searched for instead, and the
  // page says so. It is never sent to the service as if it were a dataset ID.
  async function openStudy(accession) {
    const parsed = parseStudyId(accession);
    if (parsed.kind === 'series') {
      set({ ...clearFrom('search'), terms: parsed.id, accession: parsed.id });
      return doSearch(parsed.id);
    }
    if (parsed.kind !== 'dataset') {
      set({ ...clearFrom('study'), notice: 'Dataset IDs look like GDS507. A series ID such as GSE781 searches for the datasets made from it.' });
      return undefined;
    }
    const wanted = parsed.id;
    set({ ...clearFrom('study'), notice: '', study: { status: 'loading', accession: wanted, data: null, error: null } });
    const { id, signal } = begin('study');
    try {
      const data = await api.getStudy(wanted, { signal });
      if (!live('study', id)) return undefined;
      const patch = { study: { status: 'done', accession: wanted, data, error: null } };
      // The worked route names its two groups. Otherwise suggest from the visitor's own words,
      // not from the narrower question, so a suggestion never depends on wording the visitor
      // did not write.
      const route = WORKED_ROUTES.find((r) => r.id === state.route && r.accession === data.accession);
      const pair = (route && pinGroups(data.groups, route.groups)) || suggestGroups(data.groups, state.asked || state.question);
      if (pair) Object.assign(patch, { a: pair.a, b: pair.b, suggested: true });
      set(patch);
      if (state.gene.trim()) await lookupGene();
    } catch (error) {
      if (!live('study', id)) return undefined;
      set({ study: { status: 'error', accession: wanted, data: null, error } });
    }
    return undefined;
  }

  async function lookupGene() {
    const gene = state.gene.trim();
    if (state.study.status !== 'done') return;
    if (!GENE_RE.test(gene)) {
      set({ ...clearFrom('probes'), notice: 'Enter a gene symbol, such as EGLN3.' });
      return;
    }
    const accession = state.study.data.accession;
    set({ ...clearFrom('probes'), notice: '', probes: { ...emptyProbes(), status: 'loading', gene } });
    const { id, signal } = begin('probes');
    try {
      const r = await api.getProbes(accession, gene, { signal });
      if (!live('probes', id)) return;
      const patch = { probes: { status: 'done', gene, list: r.probes, skipped: r.skipped, notes: r.notes, error: null } };
      if (r.probes.length === 1) patch.probe = r.probes[0].id;
      set(patch);
      await maybeCompare();
    } catch (error) {
      if (!live('probes', id)) return;
      set({ probes: { ...emptyProbes(), status: 'error', gene, error } });
    }
  }

  async function maybeCompare() {
    const request = compareRequest(state);
    if (!request) return;
    const featured = state.route === KIDNEY_ROUTE.id && request.accession === KIDNEY_ROUTE.accession
      && request.gene === KIDNEY_ROUTE.gene && !request.design && isFeaturedQuestion(state.asked);
    const pair = featured ? pinGroups(state.study.data.groups, KIDNEY_ROUTE.groups) : null;
    const showExamples = pair?.a === request.a && pair?.b === request.b;
    set({ compare: { status: 'loading', data: null, error: null, request } });
    const { id, signal } = begin('compare');
    try {
      const main = api.compare(request, { signal });
      const examples = showExamples ? KIDNEY_EXAMPLES.map((example) => api.compare({ ...request, ...example }, { signal, timeoutMs: 12000 })) : [];
      const [data, settled] = await Promise.all([main, Promise.allSettled(examples)]);
      if (!live('compare', id)) return;
      const extra = settled.map((result) => result.status === 'fulfilled' && result.value.sha256 === data.sha256 ? result.value : null);
      set({ compare: { status: 'done', data, error: null, request, ...(showExamples ? { examples: extra } : {}) } });
    } catch (error) {
      if (!live('compare', id)) return;
      set({ compare: { status: 'error', data: null, error, request } });
    }
  }

  // ----- question -----

  function startFrom(interpretation, { accession = interpretation.accession || interpretation.series, gene = interpretation.genes[0] || '', route = '', question } = {}) {
    // A new question reads the Grill Me rows once, in Nerdy only. Daily runs are broad. A direct
    // worked route never waits for them and is not given a claim guardrail it did not ask for.
    const grill = state.mode === 'nerdy' ? { ...state.grill } : { ...BROAD_GRILL };
    if (!route) interpretation = applyClaim(interpretation, grill.claim);
    set({
      ...clearFrom('search'),
      grillAtRun: grill,
      // A runnable question is written in the same update that opens its steps, so no
      // intermediate state with the steps hidden is ever published.
      ...(question === undefined ? {} : { question }),
      interpretation,
      asked: interpretation.text,
      narrowed: '',
      scope: null,
      design: interpretation.design,
      route,
      submitted: true,
      needsAck: false,
      notice: '',
      terms: interpretation.terms.join(' ') || interpretation.genes.join(' '),
      accession,
      gene,
    });
    if (interpretation.needs.length) return Promise.resolve();
    return accession ? openStudy(accession) : doSearch();
  }

  function startFeatured(interpretation) {
    return startFrom(interpretation, {
      accession: KIDNEY_ROUTE.accession, gene: KIDNEY_ROUTE.gene, route: KIDNEY_ROUTE.id, question: interpretation.text,
    });
  }

  const actions = {
    setMode(mode) {
      if (MODES.includes(mode) && mode !== state.mode) set({ mode });
    },

    setQuestion(question) {
      if (question === state.question) return;
      set({
        ...clearFrom('search'),
        question,
        asked: '',
        narrowed: '',
        scope: null,
        design: 'unpaired',
        route: '',
        submitted: false,
        interpretation: null,
        needsAck: false,
        grillAtRun: { ...BROAD_GRILL },
        searchContext: { organism: '', word: '' },
        notice: '',
        terms: '',
        accession: '',
        gene: '',
      });
    },

    // Records one Grill Me answer. It applies to the next new question. It never refetches,
    // clears or changes anything already on screen.
    setGrill(field, value) {
      if (!GRILL_VALUES[field]?.includes(value) || state.grill[field] === value) return;
      set({ grill: { ...state.grill, [field]: value } });
    },

    submitQuestion() {
      const interpretation = interpretQuestion(state.question);
      if (!interpretation.text) {
        set({ notice: 'Type a question first.' });
        return Promise.resolve();
      }
      return isFeaturedQuestion(interpretation.text) ? startFeatured(interpretation) : startFrom(interpretation);
    },

    runExample(id) {
      const example = EXAMPLES.find((e) => e.id === id);
      if (!example) return Promise.resolve();
      const interpretation = interpretQuestion(example.question);
      return startFrom(interpretation, { accession: example.accession || '', gene: example.gene || interpretation.genes[0] || '', route: example.route || '', question: example.question });
    },

    runFeatured() {
      return startFeatured(interpretQuestion(FEATURED_QUESTION));
    },

    // The direct route to the real worked comparison for the flagged question. The visitor's
    // own question stays as asked. Only the narrower question is recorded beside it.
    openWorkedRoute() {
      const route = workedRouteFor(state.interpretation) || alternativeRouteFor(state.interpretation);
      if (!route) return Promise.resolve();
      const scope = interpretQuestion(route.narrower);
      set({
        ...clearFrom('search'),
        narrowed: route.narrower,
        scope,
        design: scope.design,
        route: route.id,
        needsAck: true,
        notice: '',
        terms: scope.terms.join(' ') || scope.genes.join(' '),
        accession: route.accession,
        gene: route.gene,
      });
      return openStudy(route.accession);
    },

    // Accept the narrower, answerable question. What the visitor asked stays as it was.
    useOffer() {
      const offer = state.interpretation?.offer;
      if (!offer) return Promise.resolve();
      const scope = interpretQuestion(offer);
      // A study or series the visitor named stays theirs. The offer never swaps it for a search.
      const named = state.interpretation.accession || state.interpretation.series;
      const target = scope.accession || scope.series || named;
      set({
        ...clearFrom('search'),
        narrowed: offer,
        scope,
        design: scope.design,
        needsAck: true,
        notice: '',
        terms: scope.terms.join(' ') || scope.genes.join(' '),
        accession: target,
        gene: scope.genes[0] || '',
      });
      return target ? openStudy(target) : doSearch();
    },

    acknowledgeNeeds() {
      if (!state.interpretation) return Promise.resolve();
      set({ needsAck: true });
      return state.accession ? openStudy(state.accession) : doSearch();
    },

    setTerms(terms) {
      if (terms !== state.terms) set({ ...clearFrom('search'), terms });
    },

    setAccession(accession) {
      if (accession !== state.accession) set({ ...clearFrom('search'), accession });
    },

    searchAgain() {
      const typed = state.accession.trim();
      if (state.route) set({ route: '' });
      if (typed) return openStudy(typed);
      return doSearch();
    },

    chooseStudy(accession) {
      // A study picked from a list is the visitor's own choice, not a worked route.
      if (state.route) set({ route: '' });
      return openStudy(accession);
    },

    // ----- gene, probe, groups -----

    setGene(gene) {
      if (gene !== state.gene) set({ ...clearFrom('probes'), gene });
    },

    lookupGene,

    chooseProbe(probeId) {
      if (state.probes.status !== 'done' || !state.probes.list.some((p) => p.id === probeId)) return Promise.resolve();
      set({ ...clearFrom('compare'), probe: probeId });
      return maybeCompare();
    },

    // The kind of comparison. Paired uses only the matched pairs the study records. Ordinary
    // uses group averages. Switching asks the service again, because the answer is different.
    setDesign(design) {
      if ((design !== 'paired' && design !== 'unpaired') || design === state.design) return Promise.resolve();
      set({ ...clearFrom('compare'), design });
      return maybeCompare();
    },

    setGroup(which, groupId) {
      if (state.study.status !== 'done' || (which !== 'a' && which !== 'b')) return Promise.resolve();
      const groups = state.study.data.groups;
      if (groupId !== '' && !groups.some((g) => g.id === groupId)) return Promise.resolve();
      const other = which === 'a' ? 'b' : 'a';
      const otherId = state[other];
      if (groupId !== '' && otherId) {
        const fits = which === 'a' ? groupsArePair(groups, groupId, otherId) : groupsArePair(groups, otherId, groupId);
        if (!fits) {
          if (which === 'b') {
            // The second menu never offers this group. A direct request is refused, and nothing changes.
            set({ groupsNotice: GROUP_REFUSED });
            return Promise.resolve();
          }
          // A new first group that does not fit the second one drops the second one.
          set({ ...clearFrom('compare'), a: groupId, b: '', groupsNotice: '', suggested: false });
          return Promise.resolve();
        }
      }
      set({ ...clearFrom('compare'), [which]: groupId, groupsNotice: '', suggested: false });
      return maybeCompare();
    },

    swapGroups() {
      if (!state.a || !state.b) return Promise.resolve();
      set({ ...clearFrom('compare'), a: state.b, b: state.a, groupsNotice: '', suggested: false });
      return maybeCompare();
    },

    retry(kind) {
      if (kind === 'search') return actions.searchAgain();
      if (kind === 'study') return openStudy(state.study.accession);
      if (kind === 'probes') return lookupGene();
      if (kind === 'compare') return maybeCompare();
      return Promise.resolve();
    },

    getState: () => state,
  };

  return actions;
}
